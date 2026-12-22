const crypto = require('crypto');
const express = require('express');

const { createRateLimiter } = require('../rateLimit');
const { remoteIp } = require('../middleware');
const { formatQuantity, formatListItem } = require('../format');
const { buildDescription, parseItemMeta, productKey } = require('../itemMeta');
const { matchProduct, defaultStore } = require('../productMatch');

// Integratie-API voor andere toepassingen van de gebruiker (bv. de
// receptenbibliotheek met de knop "Naar lijstje"). Staat volledig los van de
// app zelf: geen cookie-sessie, geen ingress, geen offline-outbox, alleen een
// vast token uit de add-on-opties (integration_token). Is dat token leeg, dan
// bestaat deze API niet (404).
//
// Deze add-on blijft de enige die de lijstconventies kent ("Naam (500 g)",
// winkel in de omschrijving) en de enige die met Home Assistant praat; de
// afzender stuurt alleen naam, hoeveelheid en eenheid.

const LIMITS = {
  items: 100,
  name: 100,
  unit: 20,
  source: 100,
  idempotencyKey: 100,
  productId: 100,
  products: 5000,
};
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;

// Geen HTML en geen regeleinden/stuurtekens in tekst die op een lijstje komt.
const FORBIDDEN_TEXT = /[<>\u0000-\u001f\u007f]/;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

// Vergelijking in constante tijd. Over de hashes, zodat ook de lengte van het
// token niet via de responstijd uitlekt (timingSafeEqual eist gelijke lengte).
function tokenMatches(presented, expected) {
  return crypto.timingSafeEqual(sha256(presented), sha256(expected));
}

class ValidationError extends Error {
  constructor(field) {
    super(`Ongeldig veld: ${field}`);
    this.field = field;
  }
}

function validText(value, max) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || FORBIDDEN_TEXT.test(trimmed)) return null;
  return trimmed;
}

// Controleert alleen de vorm; of de lijst echt bestaat volgt daarna via HA.
function validateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ValidationError('body');

  const list = typeof body.list === 'string' ? body.list.trim() : '';
  if (!/^todo\.[a-z0-9_]+$/.test(list)) throw new ValidationError('list');

  let source = null;
  if (body.source !== undefined && body.source !== null) {
    if (typeof body.source !== 'string' || body.source.length > LIMITS.source) throw new ValidationError('source');
    source = body.source.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  }

  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > LIMITS.items) {
    throw new ValidationError('items');
  }

  const items = body.items.map((raw, i) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError(`items[${i}]`);

    const name = validText(raw.name, LIMITS.name);
    if (!name) throw new ValidationError(`items[${i}].name`);

    let quantity = null;
    if (raw.quantity !== undefined && raw.quantity !== null) {
      if (typeof raw.quantity !== 'number' || !Number.isFinite(raw.quantity) || raw.quantity <= 0) {
        throw new ValidationError(`items[${i}].quantity`);
      }
      quantity = raw.quantity;
    }

    let unit = null;
    if (raw.unit !== undefined && raw.unit !== null && raw.unit !== '') {
      unit = validText(raw.unit, LIMITS.unit);
      if (!unit) throw new ValidationError(`items[${i}].unit`);
    }

    let productId = null;
    if (raw.product_id !== undefined && raw.product_id !== null) {
      if (typeof raw.product_id !== 'string' || !raw.product_id.trim() || raw.product_id.length > LIMITS.productId) {
        throw new ValidationError(`items[${i}].product_id`);
      }
      productId = raw.product_id.trim();
    }

    return { name, quantity, unit, productId };
  });

  return { list, source, items };
}

// "Varkensschouder (2,4 kg)", "Zout". Eenheid zonder hoeveelheid ("snufje")
// komt er ook tussen haakjes achter; de eenheid zelf blijft zoals ontvangen.
function formatItem({ name, quantity, unit }) {
  const hoeveelheid = [formatQuantity(quantity), unit].filter(Boolean).join(' ');
  return formatListItem(name, hoeveelheid);
}

function createIntegrationRouter({
  token,
  todo = require('../ha/todo'),
  // Productcatalogus (itemStoreMemory.js) en de winkels van een lijst (stores.js).
  catalog = require('../itemStoreMemory'),
  listStoreNames = (list) => require('../stores').listStores(list).map((s) => s.name),
  exportData = require('../exportData'),
  rateLimit = { windowMs: 60 * 1000, max: 30 },
  log = console,
} = {}) {
  const router = express.Router();
  const expected = typeof token === 'string' ? token.trim() : '';

  // Leeg of ontbrekend token: integratie staat uit, alle routes bestaan niet.
  if (!expected) {
    router.use((req, res) => res.status(404).json({ error: 'not_found' }));
    return router;
  }

  // Vóór de auth, zodat ook het raden van tokens begrensd wordt.
  router.use(
    createRateLimiter({
      windowMs: rateLimit.windowMs,
      max: rateLimit.max,
      keyFn: (req) => `integration:${remoteIp(req)}`,
      message: 'Te veel verzoeken.',
    })
  );

  router.use((req, res, next) => {
    const header = req.headers.authorization || '';
    const match = /^Bearer (.+)$/.exec(header);
    if (!match || !tokenMatches(match[1].trim(), expected)) {
      return res.status(401).json({ error: 'unauthorized' });
    }
    next();
  });

  router.use(express.json({ limit: '64kb' }));

  router.get('/v1/lists', async (req, res) => {
    try {
      const lists = await todo.listTodoLists();
      res.json(lists.map((l) => ({ entity_id: l.entity_id, name: l.name, open_count: l.count })));
    } catch (err) {
      log.error(`Integratie-API: lijsten ophalen mislukt: ${err.message}`);
      res.status(502).json({ error: 'ha_error' });
    }
  });

  // Alle gegevens in één keer (lijsten, items, winkels, sjablonen, instellingen,
  // volgorde, productcatalogus, geschiedenis), voor de eenmalige overstap naar
  // het dashboard. Alleen lezen.
  router.get('/v1/export', async (req, res) => {
    try {
      res.json(await exportData.buildExport({ todo }));
    } catch (err) {
      log.error(`Integratie-API: export mislukt: ${err.message}`);
      res.status(502).json({ error: 'ha_error' });
    }
  });

  // De productcatalogus, voor het dashboard om vooraf te matchen en de
  // winkel te tonen. version verandert alleen als de inhoud verandert; als
  // ETag meegestuurd geeft If-None-Match een goedkope 304.
  router.get('/v1/products', (req, res) => {
    let list = null;
    if (req.query.list !== undefined) {
      list = typeof req.query.list === 'string' ? req.query.list.trim() : '';
      if (!/^todo\.[a-z0-9_]+$/.test(list)) return res.status(400).json({ error: 'invalid_request', field: 'list' });
    }
    const all = catalog.listProducts(list);
    const products = all.slice(0, LIMITS.products).map((p) => ({
      id: p.id,
      name: p.name,
      aliases: p.aliases,
      store: p.store,
      pack: p.pack,
      list: p.list,
    }));
    const version = crypto.createHash('sha256').update(JSON.stringify(products)).digest('hex').slice(0, 16);
    const etag = `"${version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    const ifNoneMatch = String(req.headers['if-none-match'] || '');
    const tags = ifNoneMatch.split(',').map((t) => t.trim().replace(/^W\//, ''));
    if (tags.includes(etag) || tags.includes(version) || tags.includes('*')) return res.status(304).end();
    const body = { version, products };
    if (all.length > LIMITS.products) body.truncated = true;
    res.json(body);
  });

  // Idempotency-Key -> { expires, promise }. Alleen geslaagde antwoorden
  // (200) blijven bewaard; na een 502 mag dezelfde sleutel opnieuw proberen
  // (wat al was toegevoegd wordt dan als dubbel overgeslagen).
  const idempotency = new Map();

  function pruneIdempotency(now) {
    for (const [key, entry] of idempotency) {
      if (entry.expires <= now) idempotency.delete(key);
    }
  }

  async function addItems({ list, source, items }) {
    let lists;
    try {
      lists = await todo.listTodoLists();
    } catch (err) {
      log.error(`Integratie-API: lijsten ophalen mislukt: ${err.message}`);
      return {
        status: 502,
        body: { error: 'ha_error', list, added: [], reopened: [], skipped: [], stores: {}, matches: {} },
      };
    }
    if (!lists.some((l) => l.entity_id === list)) throw new ValidationError('list');

    // Een opgegeven product_id moet bestaan; dat staat vast vóór er iets op
    // de lijst komt.
    const byId = new Map();
    items.forEach((item, i) => {
      if (!item.productId) return;
      const product = catalog.getProduct(item.productId);
      if (!product) throw new ValidationError(`items[${i}].product_id`);
      byId.set(item.productId, product);
    });

    // Extra velden, de overige zijn ongewijzigd. Per toegevoegd of heropend item:
    // stores: de winkel die erbij staat (alleen items mét winkel);
    // matches: { product_id, store } -- het herkende product (of null) en de winkel.
    const result = { list, added: [], reopened: [], skipped: [], stores: {}, matches: {} };

    let existing;
    try {
      existing = await todo.getItems(list);
    } catch (err) {
      log.error(`Integratie-API: items van ${list} ophalen mislukt: ${err.message}`);
      return { status: 502, body: { error: 'ha_error', ...result } };
    }

    const products = catalog.listProducts(list);
    const storeNames = listStoreNames(list);

    // Met product_id: vaste naam en winkel van dat product. Zonder: naam
    // matchen op de catalogus van deze lijst. Een product zonder winkel en
    // geen match krijgen de standaardwinkel.
    function resolve(item) {
      const product = item.productId ? byId.get(item.productId) : matchProduct(item.name, products).product;
      const name = item.productId ? product.name : item.name;
      const store = (product && product.store) || defaultStore(name, storeNames);
      return { name, productId: product ? product.id : null, store };
    }

    const open = new Map();
    const completed = new Map();
    for (const item of existing) {
      const key = productKey(item.summary);
      if (!key) continue;
      if (item.status === 'completed') completed.set(key, item); // laatste wint
      else if (!open.has(key)) open.set(key, item);
    }

    // Eén voor één, zodat bij een fout precies te zien is wat al gelukt is.
    for (const item of items) {
      const match = resolve(item);
      const text = formatItem({ ...item, name: match.name });
      const key = productKey(text);

      if (open.has(key)) {
        result.skipped.push({ name: text, existing: open.get(key).summary });
        continue;
      }

      try {
        const old = completed.get(key);
        if (old) {
          const changes = { summary: text, status: 'needs_action' };
          // Een heropend item houdt zijn winkel; alleen zonder winkel kiezen we er een.
          const meta = parseItemMeta(old.description);
          let store = meta.store;
          if (!store) {
            store = match.store;
            if (store) changes.description = buildDescription(store, meta.note);
          }
          await todo.updateItem(list, old.uid, changes);
          completed.delete(key);
          result.reopened.push(text);
          if (store) result.stores[text] = store;
          result.matches[text] = { product_id: match.productId, store: store || null };
        } else {
          const store = match.store;
          await todo.addItem(list, { summary: text, description: store ? buildDescription(store, '') : undefined });
          result.added.push(text);
          if (store) result.stores[text] = store;
          result.matches[text] = { product_id: match.productId, store: store || null };
        }
        // Het dashboard koos dit product voor deze receptnaam: als alias onthouden.
        if (item.productId) catalog.addProductAlias(item.productId, item.name);
        open.set(key, { summary: text });
      } catch (err) {
        log.error(`Integratie-API: "${text}" op ${list} zetten mislukt: ${err.message}`);
        return { status: 502, body: { error: 'ha_error', ...result } };
      }
    }

    log.log(
      `Integratie-API: ${source ? `"${source}" ` : ''}naar ${list}: ` +
        `${result.added.length} toegevoegd, ${result.reopened.length} heropend, ${result.skipped.length} al aanwezig.`
    );
    return { status: 200, body: result };
  }

  router.post('/v1/items', async (req, res) => {
    const rawKey = req.headers['idempotency-key'];
    let key = null;
    if (rawKey !== undefined) {
      key = String(rawKey).trim();
      if (!key || key.length > LIMITS.idempotencyKey) {
        return res.status(400).json({ error: 'invalid_request', field: 'Idempotency-Key' });
      }
    }

    let input;
    try {
      input = validateBody(req.body);
    } catch (err) {
      if (err instanceof ValidationError) return res.status(400).json({ error: 'invalid_request', field: err.field });
      throw err;
    }

    const now = Date.now();
    pruneIdempotency(now);

    let promise;
    const cached = key && idempotency.get(key);
    if (cached) {
      promise = cached.promise;
    } else {
      promise = addItems(input);
      if (key) {
        // Meteen vastleggen: een tweede verzoek met dezelfde sleutel dat
        // binnenkomt terwijl het eerste nog loopt, wacht op hetzelfde resultaat.
        idempotency.set(key, { expires: now + IDEMPOTENCY_TTL_MS, promise });
        promise.then(
          (r) => r.status !== 200 && idempotency.delete(key),
          () => idempotency.delete(key)
        );
      }
    }

    try {
      const { status, body } = await promise;
      res.status(status).json(body);
    } catch (err) {
      if (err instanceof ValidationError) return res.status(400).json({ error: 'invalid_request', field: err.field });
      log.error(`Integratie-API: onverwachte fout: ${err.message}`);
      res.status(500).json({ error: 'internal_error' });
    }
  });

  router.use((req, res) => res.status(404).json({ error: 'not_found' }));

  // Eigen foutafhandeling (o.a. ongeldige JSON, te grote body), zodat er
  // nooit details of headers in een foutmelding of de log terechtkomen.
  // eslint-disable-next-line no-unused-vars
  router.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_request', field: 'body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
    log.error(`Integratie-API: onverwachte fout: ${err.message}`);
    res.status(500).json({ error: 'internal_error' });
  });

  return router;
}

module.exports = { createIntegrationRouter, validateBody, formatItem };
