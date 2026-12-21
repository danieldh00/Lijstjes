#!/usr/bin/env node
// Eenmalige export van alle Lijstjes-gegevens voor de overstap naar het
// dashboard (zie docs/OVERDRACHT-DASHBOARD.md, punt 9). Documentatie, geen
// productiecode: het script hoort niet bij de add-on en wordt niet
// meegebouwd in de container.
//
// Draait IN de add-on-container (daar staan /data en SUPERVISOR_TOKEN):
//
//   docker cp export-lijstjes.js addon_<slug>_lijstjes:/tmp/
//   docker exec addon_<slug>_lijstjes node /tmp/export-lijstjes.js > lijstjes-export.json
//   docker exec addon_<slug>_lijstjes node /tmp/export-lijstjes.js --anoniem > voorbeelddata.json
//
// Alleen Node 20-ingebouwde modules. Leest, schrijft niets terug.
//
// Wat er bewust NIET in zit (geheimen en toestelgebonden gegevens):
// pairing.json (HA-token), session-secret.txt, revoked-sessions.json,
// vapid.json (privésleutel push) en push-subscriptions.json (endpoints per
// toestel). Die zijn in het dashboard niet over te nemen: toestellen moeten
// daar opnieuw inloggen en opnieuw meldingen aanzetten.
//
// --anoniem: vervangt alle uid's/id's door nieuwe UUID's (consistent binnen
// één export), verschuift tijdstempels naar "dagen geleden" t.o.v. de export
// en laat vrije omschrijvingen (de notitie onder de winkelregel) weg. Item-
// en winkelnamen blijven staan: controleer de uitvoer zelf vóór je 'm deelt.
// --zonder-ha: slaat de Home Assistant-aanroepen over (alleen /data).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || '/data';
const ANONIEM = process.argv.includes('--anoniem');
const ZONDER_HA = process.argv.includes('--zonder-ha');
const STORE_PREFIX = '🏪 ';

function lees(naam, standaard) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, naam), 'utf8'));
  } catch (err) {
    return standaard;
  }
}

async function ha(pad, opties = {}) {
  const token = process.env.SUPERVISOR_TOKEN;
  if (!token) throw new Error('SUPERVISOR_TOKEN ontbreekt: draai dit script in de add-on-container, of gebruik --zonder-ha.');
  const res = await fetch(`http://supervisor/core/api${pad}`, {
    method: opties.method || 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: opties.body ? JSON.stringify(opties.body) : undefined,
  });
  if (!res.ok) throw new Error(`Home Assistant ${res.status} op ${pad}`);
  return res.json();
}

async function haalHaOp() {
  const states = await ha('/states');
  const lists = states
    .filter((s) => s.entity_id.startsWith('todo.'))
    .map((s) => ({ entity_id: s.entity_id, name: s.attributes.friendly_name || s.entity_id, open_count: Number(s.state) || 0 }));
  const items = {};
  for (const list of lists) {
    const r = await ha('/services/todo/get_items?return_response', { method: 'POST', body: { entity_id: list.entity_id } });
    items[list.entity_id] = r?.service_response?.[list.entity_id]?.items || [];
  }
  return { lists, items };
}

// ---------- anonimiseren ----------

const idMap = new Map();
function nieuwId(oud) {
  if (oud === null || oud === undefined) return oud;
  if (!idMap.has(oud)) idMap.set(oud, crypto.randomUUID());
  return idMap.get(oud);
}
const nu = Date.now();
function dagenGeleden(waarde) {
  if (!waarde) return waarde;
  const t = typeof waarde === 'number' ? waarde : Date.parse(waarde);
  if (!Number.isFinite(t)) return null;
  return `-${Math.max(0, Math.round((nu - t) / 86400000))}d`;
}
function alleenWinkel(description) {
  if (!description) return description;
  const eerste = description.split('\n')[0];
  return eerste.startsWith(STORE_PREFIX) ? eerste : undefined;
}

function anonimiseer(exp) {
  if (exp.ha) {
    for (const [entityId, items] of Object.entries(exp.ha.items)) {
      exp.ha.items[entityId] = items.map((i) => ({
        uid: nieuwId(i.uid),
        summary: i.summary,
        status: i.status,
        description: alleenWinkel(i.description),
        due: i.due ? dagenGeleden(i.due) : undefined,
        completed: dagenGeleden(i.completed),
      }));
    }
  }
  const d = exp.data;
  d.stores = d.stores.map((s) => ({ ...s, id: nieuwId(s.id), createdAt: dagenGeleden(s.createdAt) }));
  d.templates = d.templates.map((t) => ({ ...t, id: nieuwId(t.id), createdAt: dagenGeleden(t.createdAt) }));
  d.itemStoreMemory = d.itemStoreMemory.map((e) => ({ ...e, ...(e.id ? { id: nieuwId(e.id) } : {}), updatedAt: dagenGeleden(e.updatedAt) }));
  d.itemHistory = d.itemHistory.map((e) => ({ ...e, lastUsed: dagenGeleden(e.lastUsed) }));
  return exp;
}

(async () => {
  const exp = {
    meta: {
      soort: 'lijstjes-export',
      formaat: 1,
      gemaakt: new Date().toISOString(),
      anoniem: ANONIEM,
      bestanden: fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).sort() : [],
    },
    ha: null,
    data: {
      stores: lees('stores.json', []),
      templates: lees('templates.json', []),
      listSettings: lees('list-settings.json', {}),
      listOrder: lees('list-order.json', []),
      itemStoreMemory: lees('item-store-memory.json', []),
      itemHistory: lees('item-history.json', []),
    },
    nietGeexporteerd: ['pairing.json', 'session-secret.txt', 'revoked-sessions.json', 'vapid.json', 'push-subscriptions.json', 'options.json'],
  };
  exp.meta.aantalPushAbonnementen = lees('push-subscriptions.json', []).length;

  if (!ZONDER_HA) exp.ha = await haalHaOp();
  process.stdout.write(JSON.stringify(ANONIEM ? anonimiseer(exp) : exp, null, 2) + '\n');
})().catch((err) => {
  console.error(`Export mislukt: ${err.message}`);
  process.exit(1);
});
