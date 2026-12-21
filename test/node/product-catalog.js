// Productcatalogus voor de integratie-API: catalogus in itemStoreMemory.js
// (omzetten van oude regels, aliassen), GET /v1/products (auth, ETag/304,
// max 5000), de matcher (productMatch.js), product_id, matches en de
// standaardwinkels. Echte Express-app op een vrije poort, nagebootste HA.
// Faalt hard (exit 1) bij een afwijking.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lijstjes-catalogus-'));
const DATA = process.env.DATA_DIR;

const ROOT = path.join(__dirname, '..', '..', 'lijstjes');
const SRC = path.join(ROOT, 'backend', 'src');
const express = require(path.join(ROOT, 'backend', 'node_modules', 'express'));
const { createIntegrationRouter } = require(path.join(SRC, 'routes', 'integration'));
const catalog = require(path.join(SRC, 'itemStoreMemory'));
const { createStore } = require(path.join(SRC, 'stores'));
const { matchProduct, defaultStore, productCategory, DEFAULT_STORES } = require(path.join(SRC, 'productMatch'));
const { STORE_PREFIX } = require(path.join(SRC, 'itemMeta'));

const TOKEN = 'catalogus-test-token';
const L = 'todo.boodschappen';

let fouten = 0;
function check(omschrijving, fn) {
  try {
    fn();
    console.log(`${omschrijving.padEnd(70)} ja`);
  } catch (err) {
    fouten++;
    console.log(`${omschrijving.padEnd(70)} NEE (${err.message})`);
  }
}

function fakeHa(items = []) {
  const ha = { items: { [L]: items }, calls: [], uid: 0 };
  ha.todo = {
    async listTodoLists() {
      return [{ entity_id: L, name: 'Boodschappen', count: 0 }];
    },
    async getItems(entityId) {
      return JSON.parse(JSON.stringify(ha.items[entityId] || []));
    },
    async addItem(entityId, { summary, description }) {
      ha.calls.push(`add:${summary}`);
      ha.items[entityId].push({ uid: `n${++ha.uid}`, summary, status: 'needs_action', ...(description ? { description } : {}) });
    },
    async updateItem(entityId, uid, changes) {
      ha.calls.push(`update:${uid}`);
      const item = ha.items[entityId].find((i) => i.uid === uid);
      Object.assign(item, changes.summary !== undefined ? { summary: changes.summary } : {});
      if (changes.status !== undefined) item.status = changes.status;
      if (changes.description !== undefined) item.description = changes.description;
    },
  };
  return ha;
}

const log = { log: () => {}, error: () => {} };
async function startApp(opts) {
  const app = express();
  app.use('/api/integration', createIntegrationRouter({ log, ...opts }));
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}
async function call(base, method, p, { body, token = TOKEN, headers = {} } = {}) {
  const h = { ...headers };
  if (token !== null) h.Authorization = `Bearer ${token}`;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(`${base}/api/integration${p}`, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, headers: res.headers };
}

(async () => {
  // --- Catalogus: oude regels omzetten ----------------------------------------
  console.log('== catalogus ==');
  fs.writeFileSync(
    path.join(DATA, 'item-store-memory.json'),
    JSON.stringify([
      { entity_id: L, itemKey: 'wortel 3', store: 'Nettorama', updatedAt: '2026-12-01T00:00:00Z' },
      { entity_id: L, itemKey: '500 ml slagroom', store: 'Nettorama', updatedAt: '2026-12-01T00:00:00Z' },
      { entity_id: L, itemKey: 'kastanjechampignons (150 g)', store: 'Albert Heijn', updatedAt: '2026-12-02T00:00:00Z' },
      { entity_id: L, itemKey: 'kwark?', store: 'Albert Heijn', updatedAt: '2026-12-01T00:00:00Z' },
      { entity_id: L, itemKey: 'kwark', store: 'Nettorama', updatedAt: '2026-12-03T00:00:00Z' },
      { entity_id: L, itemKey: 'rookworst', store: 'Nettorama', updatedAt: '2026-12-03T00:00:00Z' },
      { entity_id: 'todo.andere', itemKey: 'kwark', store: 'Jumbo', updatedAt: '2026-12-03T00:00:00Z' },
    ])
  );
  const products = catalog.listProducts(L);
  const byName = (n) => products.find((p) => p.name === n);
  check('oude regels krijgen id, vaste naam, aliases en pack', () => {
    assert.deepStrictEqual(products.map((p) => p.name), ['Kastanjechampignons', 'Kwark', 'Rookworst', 'Slagroom', 'Wortel']);
    for (const p of products) {
      assert.ok(p.id && typeof p.id === 'string');
      assert.ok(Array.isArray(p.aliases));
      assert.strictEqual(p.pack, null);
      assert.strictEqual(p.list, L);
    }
  });
  check('getypte varianten samengevoegd, recentste winkel wint, oude naam wordt alias', () => {
    assert.strictEqual(byName('Kwark').store, 'Nettorama');
    assert.deepStrictEqual(byName('Kwark').aliases, ['kwark?']);
  });
  check('id blijft stabiel na opnieuw lezen', () =>
    assert.deepStrictEqual(catalog.listProducts(L).map((p) => p.id), products.map((p) => p.id)));
  check('app ziet nog het oude formaat, één regel per naam (ook aliassen)', () => {
    const rows = catalog.listItemStores(L).map((r) => `${r.itemKey}=${r.store}`).sort();
    assert.deepStrictEqual(rows, [
      'kastanjechampignons (150 g)=Albert Heijn', 'kwark=Nettorama', 'kwark?=Nettorama', 'rookworst=Nettorama',
      'slagroom 500 ml=Nettorama'.replace('slagroom 500 ml', '500 ml slagroom'), 'wortel 3=Nettorama',
    ].sort());
  });
  catalog.rememberItemStore(L, 'Wortels', 'Albert Heijn');
  check('app onthoudt variant: zelfde product krijgt winkel en alias', () => {
    const w = catalog.listProducts(L).find((p) => p.name === 'Wortel');
    assert.strictEqual(w.store, 'Albert Heijn');
    assert.deepStrictEqual(w.aliases, ['wortels']);
    assert.strictEqual(catalog.listProducts(L).length, 5);
  });
  catalog.rememberItemStore(L, 'Wortel 3', 'Nettorama');

  // --- Matcher -------------------------------------------------------------------
  console.log('\n== matcher ==');
  const P = [
    { id: 'p-tijm', name: 'Tijm', aliases: [] },
    { id: 'p-wijn', name: 'Rode wijn', aliases: [] },
    { id: 'p-champ', name: 'Champignons', aliases: [] },
    { id: 'p-tomaat', name: 'Tomaat', aliases: [] },
    { id: 'p-creme', name: 'Crème fraîche', aliases: [] },
    { id: 'p-room', name: 'Slagroom', aliases: ['kookroom'] },
    { id: 'p-rpeper', name: 'Rode peper', aliases: [] },
    { id: 'p-zpeper', name: 'Zwarte peper', aliases: [] },
  ];
  const m = (n) => {
    const r = matchProduct(n, P);
    return [r.product ? r.product.id : null, r.how];
  };
  check('exacte naam (hoofdletters, hoeveelheid tussen haakjes)', () => assert.deepStrictEqual(m('TIJM (5 g)'), ['p-tijm', 'name']));
  check('exacte alias', () => assert.deepStrictEqual(m('Kookroom'), ['p-room', 'alias']));
  check('voorvoegsels weg: Verse tijm, Stevige droge rode wijn', () => {
    assert.deepStrictEqual(m('Verse tijm'), ['p-tijm', 'name']);
    assert.deepStrictEqual(m('Stevige droge rode wijn'), ['p-wijn', 'name']);
  });
  check('enkelvoud/meervoud: tomaten -> Tomaat', () => assert.deepStrictEqual(m('tomaten'), ['p-tomaat', 'name']));
  check('accenten weg: creme fraiche -> Crème fraîche', () => assert.deepStrictEqual(m('creme fraiche'), ['p-creme', 'name']));
  check('kernwoord eenduidig: Kastanjechampignons -> Champignons', () =>
    assert.deepStrictEqual(m('Kastanjechampignons'), ['p-champ', 'core']));
  check('dubbelzinnig kernwoord: Peper (rode én zwarte) -> geen match', () => assert.deepStrictEqual(m('Peper'), [null, 'ambiguous']));
  check('geen match: Rode wijnazijn, Witte wijn', () => {
    assert.deepStrictEqual(m('Rode wijnazijn'), [null, 'none']);
    assert.deepStrictEqual(m('Witte wijn'), [null, 'none']);
  });

  // --- Standaardwinkels -------------------------------------------------------------
  console.log('\n== standaardwinkels ==');
  const winkels = ['Nettorama', 'slager', 'Saleh', 'Albert Heijn'];
  check('standaarden op één plek', () => assert.deepStrictEqual(DEFAULT_STORES, { poultry: 'Saleh', meat: 'Slager', other: 'Nettorama' }));
  check('kip en gevogelte naar Saleh', () => {
    for (const n of ['Kipdijen', 'kipfilet', 'Hele kip', 'kalkoenfilet', 'Kwartels', 'eendenborst']) {
      assert.strictEqual(defaultStore(n, winkels), 'Saleh', n);
    }
  });
  check('ander vlees naar de slager (schrijfwijze van de lijst: "slager")', () => {
    for (const n of ['Runderwangen', 'varkensschouder', 'Spek', 'rookworsten', 'gehakt', 'spareribs', 'Bavette']) {
      assert.strictEqual(defaultStore(n, winkels), 'slager', n);
    }
  });
  check('de rest naar Nettorama (ook bouillon en kruiden)', () => {
    for (const n of ['Winterpeen', 'Kippenbouillon', 'Gehaktkruiden', 'pangasiusfilets', 'Olijfolie extra vierge']) {
      assert.strictEqual(defaultStore(n, winkels), 'Nettorama', n);
    }
  });
  check('winkel bestaat niet op de lijst: geen winkel', () => {
    assert.strictEqual(defaultStore('Kipdijen', ['Nettorama', 'slager']), null);
    assert.strictEqual(defaultStore('Winterpeen', []), null);
  });
  check('categorie', () => assert.deepStrictEqual(
    ['kipdijen', 'spek', 'melk'].map(productCategory), ['poultry', 'meat', 'other']));

  // --- GET /v1/products ------------------------------------------------------------
  console.log('\n== GET /v1/products ==');
  {
    const uit = await startApp({ token: '', todo: fakeHa().todo });
    const r404 = await call(uit.base, 'GET', '/v1/products');
    check('leeg token: 404', () => assert.strictEqual(r404.status, 404));
    uit.server.close();

    const { server, base } = await startApp({ token: TOKEN, todo: fakeHa().todo });
    const geen = await call(base, 'GET', '/v1/products', { token: null });
    const fout = await call(base, 'GET', '/v1/products', { token: 'fout' });
    check('geen of verkeerd token: 401', () => assert.deepStrictEqual([geen.status, fout.status], [401, 401]));

    const r = await call(base, 'GET', '/v1/products');
    check('200 met version en products { id, name, aliases, store, pack, list }', () => {
      assert.strictEqual(r.status, 200);
      assert.match(r.json.version, /^[0-9a-f]{16}$/);
      assert.strictEqual(r.json.products.length, 6);
      const kwark = r.json.products.find((p) => p.name === 'Kwark' && p.list === L);
      assert.deepStrictEqual(Object.keys(kwark).sort(), ['aliases', 'id', 'list', 'name', 'pack', 'store']);
      assert.strictEqual(r.headers.get('etag'), `"${r.json.version}"`);
    });
    const gefilterd = await call(base, 'GET', `/v1/products?list=${L}`);
    check('?list= filtert op lijst', () => assert.strictEqual(gefilterd.json.products.length, 5));
    const ongeldig = await call(base, 'GET', '/v1/products?list=light.x');
    check('?list= ongeldig: 400 list', () => assert.deepStrictEqual([ongeldig.status, ongeldig.json.field], [400, 'list']));

    const v = r.json.version;
    const n1 = await call(base, 'GET', '/v1/products', { headers: { 'If-None-Match': `"${v}"` } });
    const n2 = await call(base, 'GET', '/v1/products', { headers: { 'If-None-Match': `W/"${v}"` } });
    const n3 = await call(base, 'GET', '/v1/products', { headers: { 'If-None-Match': v } });
    check('If-None-Match met version: 304 zonder body (ook W/ en zonder quotes)', () => {
      assert.deepStrictEqual([n1.status, n2.status, n3.status], [304, 304, 304]);
      assert.strictEqual(n1.json, null);
    });
    catalog.rememberItemStore(L, 'Melk', 'Nettorama');
    const na = await call(base, 'GET', '/v1/products', { headers: { 'If-None-Match': `"${v}"` } });
    check('catalogus gewijzigd: nieuwe version, 200', () => {
      assert.strictEqual(na.status, 200);
      assert.notStrictEqual(na.json.version, v);
    });
    server.close();
  }

  // --- POST /v1/items met product_id, matches, standaardwinkels ------------------------
  console.log('\n== POST /v1/items ==');
  for (const naam of ['Nettorama', 'slager', 'Saleh']) createStore({ name: naam, entity_id: L });
  {
    const ha = fakeHa([
      { uid: 'o-spek', summary: 'Spek (200 g)', status: 'completed', description: `${STORE_PREFIX}Markt` },
      { uid: 'o-room', summary: 'Slagroom', status: 'completed' },
    ]);
    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const champ = catalog.listProducts(L).find((p) => p.name === 'Kastanjechampignons');

    const onbekend = await call(base, 'POST', '/v1/items', { body: { list: L, items: [{ name: 'x', product_id: 'bestaat-niet' }] } });
    const geenTekst = await call(base, 'POST', '/v1/items', { body: { list: L, items: [{ name: 'x', product_id: 5 }] } });
    check('onbekend of ongeldig product_id: 400, niets toegevoegd', () => {
      assert.deepStrictEqual([onbekend.status, onbekend.json.field], [400, 'items[0].product_id']);
      assert.deepStrictEqual([geenTekst.status, geenTekst.json.field], [400, 'items[0].product_id']);
      assert.strictEqual(ha.calls.length, 0);
    });

    const r = await call(base, 'POST', '/v1/items', {
      body: {
        list: L,
        items: [
          { name: 'Paddenstoelen', quantity: 150, unit: 'g', product_id: champ.id },
          { name: 'Rookworsten', quantity: 2, unit: 'stuks' },
          { name: 'Kipdijen', quantity: 600, unit: 'g' },
          { name: 'Runderwangen', quantity: 500, unit: 'g' },
          { name: 'Winterpeen', quantity: 2, unit: 'stuks' },
          { name: 'spek', quantity: 100, unit: 'g' },
          { name: 'Slagroom', quantity: 200, unit: 'ml' },
        ],
      },
    });
    const desc = (s) => (ha.items[L].find((i) => i.summary === s) || {}).description;
    check('200; bestaande velden ongewijzigd, matches per item', () => {
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.json.added, [
        'Kastanjechampignons (150 g)', 'Rookworsten (2 stuks)', 'Kipdijen (600 g)', 'Runderwangen (500 g)', 'Winterpeen (2 stuks)',
      ]);
      assert.deepStrictEqual(r.json.reopened, ['Spek (100 g)', 'Slagroom (200 ml)']);
      assert.deepStrictEqual(r.json.skipped, []);
      const room = catalog.listProducts(L).find((p) => p.name === 'Slagroom');
      const rook = catalog.listProducts(L).find((p) => p.name === 'Rookworst');
      assert.deepStrictEqual(r.json.matches, {
        'Kastanjechampignons (150 g)': { product_id: champ.id, store: 'Albert Heijn' },
        'Rookworsten (2 stuks)': { product_id: rook.id, store: 'Nettorama' },
        'Kipdijen (600 g)': { product_id: null, store: 'Saleh' },
        'Runderwangen (500 g)': { product_id: null, store: 'slager' },
        'Winterpeen (2 stuks)': { product_id: null, store: 'Nettorama' },
        'Spek (100 g)': { product_id: null, store: 'Markt' },
        'Slagroom (200 ml)': { product_id: room.id, store: 'Nettorama' },
      });
    });
    check('product_id: vaste naam en winkel van het product', () =>
      assert.strictEqual(desc('Kastanjechampignons (150 g)'), `${STORE_PREFIX}Albert Heijn`));
    check('product_id: receptnaam wordt alias', () =>
      assert.deepStrictEqual(catalog.getProduct(champ.id).aliases, ['Paddenstoelen']));
    check('onthouden winkel wint van vlees-standaard (rookworst -> Nettorama)', () =>
      assert.strictEqual(desc('Rookworsten (2 stuks)'), `${STORE_PREFIX}Nettorama`));
    check('kip naar Saleh, vlees naar slager, rest naar Nettorama', () => {
      assert.strictEqual(desc('Kipdijen (600 g)'), `${STORE_PREFIX}Saleh`);
      assert.strictEqual(desc('Runderwangen (500 g)'), `${STORE_PREFIX}slager`);
      assert.strictEqual(desc('Winterpeen (2 stuks)'), `${STORE_PREFIX}Nettorama`);
    });
    check('heropend item behoudt zijn winkel (spek blijft Markt)', () =>
      assert.strictEqual(ha.items[L].find((i) => i.uid === 'o-spek').description, `${STORE_PREFIX}Markt`));
    check('heropend item zonder winkel krijgt die van het product', () =>
      assert.strictEqual(ha.items[L].find((i) => i.uid === 'o-room').description, `${STORE_PREFIX}Nettorama`));
    server.close();
  }

  // --- Maximaal 5000 producten -------------------------------------------------------
  console.log('\n== limiet ==');
  {
    const veel = Array.from({ length: 5003 }, (_, i) => ({
      id: `id-${i}`, entity_id: 'todo.groot', name: `Product ${String(i).padStart(5, '0')}`, itemKey: `product ${i}`,
      aliases: [], store: null, pack: null, updatedAt: '2026-12-01T00:00:00Z',
    }));
    fs.writeFileSync(path.join(DATA, 'item-store-memory.json'), JSON.stringify(veel));
    const { server, base } = await startApp({ token: TOKEN, todo: fakeHa().todo });
    const r = await call(base, 'GET', '/v1/products?list=todo.groot');
    check('max 5000 producten, truncated: true', () => {
      assert.strictEqual(r.json.products.length, 5000);
      assert.strictEqual(r.json.truncated, true);
    });
    server.close();
  }

  console.log(fouten ? `\n${fouten} controle(s) mislukt` : '\nalle controles geslaagd');
  process.exit(fouten ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
