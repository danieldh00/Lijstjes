const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./config');

// Alle gegevens van de app voor de overstap naar het dashboard (zie
// docs/OVERDRACHT-DASHBOARD.md). Zelfde vorm als docs/overdracht/export-
// lijstjes.js, maar via de integratie-API (GET /api/integration/v1/export):
// het dashboard haalt het zelf op, de gebruiker hoeft niets op de server te
// draaien. Wat er bewust NIET in zit: pairing.json (HA-token),
// session-secret.txt, revoked-sessions.json, vapid.json en
// push-subscriptions.json.

function readData(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8'));
  } catch (err) {
    return fallback;
  }
}

async function buildExport({ todo = require('./ha/todo') } = {}) {
  const lists = await todo.listTodoLists();
  const items = {};
  for (const list of lists) {
    items[list.entity_id] = await todo.getItems(list.entity_id);
  }
  return {
    meta: { soort: 'lijstjes-export', formaat: 1, gemaakt: new Date().toISOString(), anoniem: false },
    ha: {
      lists: lists.map((l) => ({ entity_id: l.entity_id, name: l.name, open_count: l.count })),
      items,
    },
    data: {
      stores: readData('stores.json', []),
      templates: readData('templates.json', []),
      listSettings: readData('list-settings.json', {}),
      listOrder: readData('list-order.json', []),
      itemStoreMemory: readData('item-store-memory.json', []),
      itemHistory: readData('item-history.json', []),
    },
  };
}

module.exports = { buildExport };
