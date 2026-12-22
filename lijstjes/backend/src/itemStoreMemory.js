const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./config');
const { sameProduct } = require('./productMatch');

const FILE = path.join(DATA_DIR, 'item-store-memory.json');

// De productcatalogus van Lijstjes. Begon als winkel-geheugen: per lijst
// welke winkel bij een itemnaam hoort ("Melk" -> "Albert Heijn"), zodat je
// die niet elke keer opnieuw hoeft te kiezen. Net als stores.js en
// templates.js een puur app-eigen concept, niets van Home Assistant -- de
// koppeling van een concreet, huidig item aan een winkel staat wél gewoon in
// HA (zie STORE_PREFIX in frontend/js/app.js).
//
// Sinds de integratie-API is elk geheugen-item een product:
//   { id, entity_id, name, itemKey, aliases, store, pack, updatedAt }
// - name: vaste naam zonder hoeveelheid ("Wortel 3" -> "Wortel");
// - itemKey: de oorspronkelijk getypte naam, kleine letters (voor de app);
// - aliases: andere namen voor hetzelfde product. Groeien vanzelf: typ je
//   in de app "kwark?" terwijl "Kwark" al bestaat, of kiest het dashboard
//   een product voor een receptnaam, dan komt die naam erbij;
// - pack: koopeenheid ({ quantity, unit }) of null.
// Oude regels (alleen entity_id/itemKey/store) worden bij het lezen omgezet
// en getypte varianten van hetzelfde product samengevoegd.
//
// De app (frontend) ziet via listItemStores() nog precies het oude formaat:
// één regel per bekende naam (naam én elke alias) met de winkel.

function normalize(name) {
  return String(name || '').trim().toLowerCase();
}

const UNIT_WORDS = /^(g|gr|gram|kg|kilo|ml|cl|dl|l|liter|el|tl|stuk|stuks|st|blik|blikje|blikjes|pak|pakje|zak|zakje)$/i;

// Vaste productnaam uit een getypte naam: zonder hoeveelheid ervoor of erachter,
// zonder tekst tussen haakjes. "500 ml slagroom" -> "Slagroom".
function cleanName(raw) {
  const tokens = String(raw || '')
    .replace(/\([^()]*\)/g, ' ')
    .replace(/[?!.]+$/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const isQty = (t) => /^[\d.,/]+$/.test(t) || UNIT_WORDS.test(t);
  while (tokens.length > 1 && isQty(tokens[0])) tokens.shift();
  while (tokens.length > 1 && isQty(tokens[tokens.length - 1])) tokens.pop();
  const name = tokens.join(' ').replace(/[?!.]+$/g, '').trim() || String(raw || '').trim();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function isKnownName(product, name) {
  const key = normalize(name);
  return (
    normalize(product.name) === key ||
    normalize(product.itemKey) === key ||
    product.aliases.some((a) => normalize(a) === key)
  );
}

function addAliasTo(product, name) {
  const alias = String(name || '').trim();
  if (!alias || isKnownName(product, alias)) return false;
  product.aliases.push(alias);
  return true;
}

// Oude regels omzetten en getypte varianten van hetzelfde product per lijst
// samenvoegen (meest recent bijgewerkte regel bepaalt de winkel).
function migrate(entries) {
  // Al omgezet: niets te doen (de samenvoeg-stap is alleen nodig bij oude regels).
  const isCurrent = (e) =>
    e && e.id && e.entity_id && e.name && typeof e.itemKey === 'string' && Array.isArray(e.aliases) && 'pack' in e;
  if (entries.every(isCurrent)) return { products: entries, changed: false };

  let changed = false;
  const products = [];
  const sorted = [...entries].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  for (const e of sorted) {
    if (!e || !e.entity_id || !(e.itemKey || e.name)) {
      changed = true;
      continue;
    }
    const p = {
      id: e.id || crypto.randomUUID(),
      entity_id: e.entity_id,
      name: e.name || cleanName(e.itemKey),
      itemKey: e.itemKey || normalize(e.name),
      aliases: Array.isArray(e.aliases) ? e.aliases.filter((a) => typeof a === 'string') : [],
      store: e.store || null,
      pack: e.pack || null,
      updatedAt: e.updatedAt || new Date().toISOString(),
    };
    if (!e.id || !e.name || !Array.isArray(e.aliases) || e.pack === undefined) changed = true;

    const same = products.find((q) => q.entity_id === p.entity_id && sameProduct(q.name, p.name));
    if (same) {
      // Ouder: wordt alias van het recentere product.
      addAliasTo(same, p.itemKey);
      for (const a of p.aliases) addAliasTo(same, a);
      if (!same.store && p.store) same.store = p.store;
      if (!same.pack && p.pack) same.pack = p.pack;
      changed = true;
      continue;
    }
    products.push(p);
  }
  return { products, changed };
}

function writeAll(entries) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(entries, null, 2), { mode: 0o600 });
}

function readAll() {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (err) {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const { products, changed } = migrate(raw);
  if (changed) writeAll(products);
  return products;
}

// Voor de app, in het oude formaat: zonder entityId alles in één keer (de
// frontend haalt dit één keer voor alle lijstjes op en filtert zelf per
// lijst), met entityId alleen die lijst. Eén regel per bekende naam.
function listItemStores(entityId) {
  const rows = [];
  for (const p of readAll()) {
    if (entityId && p.entity_id !== entityId) continue;
    if (!p.store) continue;
    const keys = new Set([normalize(p.itemKey), ...p.aliases.map(normalize)]);
    for (const itemKey of keys) {
      if (itemKey) rows.push({ entity_id: p.entity_id, itemKey, store: p.store, updatedAt: p.updatedAt });
    }
  }
  return rows;
}

// Vanuit de app: bij toevoegen of bewerken met een gekozen winkel. Bestaat
// het product al (zelfde naam, alias, of getypte variant), dan krijgt dat
// product de winkel en de getypte naam als alias.
function rememberItemStore(entityId, itemName, store) {
  const itemKey = normalize(itemName);
  if (!itemKey || !store) return;
  const all = readAll();
  const existing =
    all.find((p) => p.entity_id === entityId && isKnownName(p, itemKey)) ||
    all.find((p) => p.entity_id === entityId && sameProduct(p.name, itemName));
  const now = new Date().toISOString();
  if (existing) {
    existing.store = store;
    existing.updatedAt = now;
    addAliasTo(existing, itemKey);
  } else {
    all.push({
      id: crypto.randomUUID(),
      entity_id: entityId,
      name: cleanName(itemName),
      itemKey,
      aliases: [],
      store,
      pack: null,
      updatedAt: now,
    });
  }
  writeAll(all);
}

function toProduct(p) {
  return { id: p.id, list: p.entity_id, name: p.name, aliases: [...p.aliases], store: p.store, pack: p.pack };
}

// Catalogus voor de integratie-API, op naam gesorteerd.
function listProducts(entityId) {
  return readAll()
    .filter((p) => !entityId || p.entity_id === entityId)
    .map(toProduct)
    .sort((a, b) => a.name.localeCompare(b.name, 'nl') || a.id.localeCompare(b.id));
}

function getProduct(id) {
  const p = readAll().find((q) => q.id === id);
  return p ? toProduct(p) : null;
}

// Het dashboard koos dit product bij een receptnaam: die naam als alias
// onthouden, zodat de volgende keer al de naam of alias matcht.
function addProductAlias(id, alias) {
  const all = readAll();
  const p = all.find((q) => q.id === id);
  if (!p || sameProduct(p.name, alias) || p.aliases.some((a) => sameProduct(a, alias))) return false;
  if (!addAliasTo(p, alias)) return false;
  p.updatedAt = new Date().toISOString();
  writeAll(all);
  return true;
}

module.exports = { listItemStores, rememberItemStore, listProducts, getProduct, addProductAlias, cleanName };
