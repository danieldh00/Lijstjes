// Integratie-API (routes/integration.js): notatie, winkel, dubbel/heropenen,
// validatie, auth en idempotentie. Draait een echte Express-app op een vrije
// poort met een nagebootste Home Assistant (geen HA nodig). Faalt hard (exit
// 1) bij een afwijking, en logt per controle "ja" of "NEE".
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lijstjes-integratie-'));

const ROOT = path.join(__dirname, '..', '..', 'lijstjes');
const SRC = path.join(ROOT, 'backend', 'src');
const express = require(path.join(ROOT, 'backend', 'node_modules', 'express'));
const { createIntegrationRouter } = require(path.join(SRC, 'routes', 'integration'));
const { STORE_PREFIX, buildDescription } = require(path.join(SRC, 'itemMeta'));
const { formatQuantity } = require(path.join(SRC, 'format'));
const { rememberItemStore } = require(path.join(SRC, 'itemStoreMemory'));
const { createStore } = require(path.join(SRC, 'stores'));

const TOKEN = 'geheim-test-token-123';

// --- Nagebootste HA ---------------------------------------------------------
function fakeHa() {
  const ha = {
    lists: [{ entity_id: 'todo.boodschappen', name: 'Boodschappen', count: 0 }],
    items: { 'todo.boodschappen': [] },
    calls: [],
    failOn: null, // itemtekst waarop addItem faalt
    down: false,
    uid: 0,
  };
  ha.todo = {
    async listTodoLists() {
      ha.calls.push('listTodoLists');
      if (ha.down) throw new Error('HA onbereikbaar');
      return ha.lists.map((l) => ({
        ...l,
        count: (ha.items[l.entity_id] || []).filter((i) => i.status !== 'completed').length,
      }));
    },
    async getItems(entityId) {
      ha.calls.push('getItems');
      return JSON.parse(JSON.stringify(ha.items[entityId] || []));
    },
    async addItem(entityId, { summary, description }) {
      ha.calls.push(`add:${summary}`);
      if (ha.failOn === summary) throw new Error('Home Assistant API-fout (500 op /services/todo/add_item).');
      ha.items[entityId].push({ uid: `u${++ha.uid}`, summary, status: 'needs_action', ...(description ? { description } : {}) });
    },
    async updateItem(entityId, uid, changes) {
      ha.calls.push(`update:${uid}`);
      const item = ha.items[entityId].find((i) => i.uid === uid);
      if (changes.summary !== undefined) item.summary = changes.summary;
      if (changes.status !== undefined) item.status = changes.status;
      if (changes.description !== undefined) item.description = changes.description;
    },
  };
  return ha;
}

const logs = [];
const log = { log: (m) => logs.push(m), error: (m) => logs.push(m) };

async function startApp(opts) {
  const app = express();
  app.use('/api/integration', createIntegrationRouter({ log, ...opts }));
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function call(base, method, p, { body, token = TOKEN, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token !== null) h.Authorization = `Bearer ${token}`;
  if (body !== undefined || raw !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(`${base}/api/integration${p}`, {
    method,
    headers: h,
    body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch (e) {
    /* geen JSON */
  }
  return { status: res.status, json, headers: res.headers };
}

// Antwoord zonder het veld matches (dat heeft eigen tests in product-catalog.js).
const zonderMatches = ({ matches, ...rest }) => rest;

let fouten = 0;
function check(omschrijving, fn) {
  try {
    fn();
    console.log(`${omschrijving.padEnd(64)} ja`);
  } catch (err) {
    fouten++;
    console.log(`${omschrijving.padEnd(64)} NEE (${err.message})`);
  }
}

(async () => {
  // --- Gedeelde notatie --------------------------------------------------------
  console.log('== notatie ==');
  check('2.4 -> "2,4"', () => assert.strictEqual(formatQuantity(2.4), '2,4'));
  check('2 -> "2", 0.5 -> "1/2", 1.5 -> "1 1/2"', () => {
    assert.strictEqual(formatQuantity(2), '2');
    assert.strictEqual(formatQuantity(0.5), '1/2');
    assert.strictEqual(formatQuantity(1.5), '1 1/2');
  });
  const appJs = fs.readFileSync(path.join(ROOT, 'frontend', 'js', 'app.js'), 'utf8');
  check('STORE_PREFIX gelijk aan frontend/js/app.js', () => {
    const m = /const STORE_PREFIX = '([^']*)';/.exec(appJs);
    assert.ok(m, 'STORE_PREFIX niet gevonden in app.js');
    assert.strictEqual(m[1], STORE_PREFIX);
  });
  check('buildDescription gelijk opgebouwd als frontend', () => {
    assert.ok(appJs.includes("if (store) parts.push(`${STORE_PREFIX}${store}`);"));
    assert.ok(appJs.includes("return parts.length ? parts.join('\\n') : '';"));
    assert.strictEqual(buildDescription('Lidl', 'bio'), `${STORE_PREFIX}Lidl\nbio`);
  });

  // --- Auth -------------------------------------------------------------------
  console.log('\n== auth ==');
  for (const leeg of ['', '   ', undefined]) {
    const ha = fakeHa();
    const { server, base } = await startApp({ token: leeg, todo: ha.todo });
    const r1 = await call(base, 'GET', '/v1/lists');
    const r2 = await call(base, 'POST', '/v1/items', { body: {}, token: null });
    check(`leeg token (${JSON.stringify(leeg)}): 404 op alle routes`, () => {
      assert.strictEqual(r1.status, 404);
      assert.strictEqual(r2.status, 404);
      assert.strictEqual(ha.calls.length, 0);
    });
    server.close();
  }

  {
    const ha = fakeHa();
    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const geen = await call(base, 'GET', '/v1/lists', { token: null });
    const fout = await call(base, 'GET', '/v1/lists', { token: 'fout' });
    const basic = await call(base, 'GET', '/v1/lists', { token: null, headers: { Authorization: `Basic ${TOKEN}` } });
    const goed = await call(base, 'GET', '/v1/lists');
    check('geen token: 401 zonder uitleg', () => {
      assert.strictEqual(geen.status, 401);
      assert.deepStrictEqual(geen.json, { error: 'unauthorized' });
    });
    check('verkeerd token: 401', () => assert.strictEqual(fout.status, 401));
    check('geen Bearer-schema: 401', () => assert.strictEqual(basic.status, 401));
    check('geen HA-aanroep zonder geldig token', () => assert.strictEqual(ha.calls.length, 1));
    check('geen CORS-headers en geen cookie', () => {
      assert.strictEqual(goed.headers.get('access-control-allow-origin'), null);
      assert.strictEqual(goed.headers.get('set-cookie'), null);
    });
    check('GET /v1/lists geeft entity_id, name, open_count', () => {
      assert.strictEqual(goed.status, 200);
      assert.deepStrictEqual(goed.json, [{ entity_id: 'todo.boodschappen', name: 'Boodschappen', open_count: 0 }]);
    });
    const onbekend = await call(base, 'GET', '/v1/bestaat-niet');
    check('onbekende route met token: 404', () => assert.strictEqual(onbekend.status, 404));
    server.close();
  }

  {
    const ha = fakeHa();
    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo, rateLimit: { windowMs: 60000, max: 3 } });
    const statussen = [];
    for (let i = 0; i < 4; i++) statussen.push((await call(base, 'GET', '/v1/lists', { token: 'fout' })).status);
    check('rate limiter: 4e verzoek binnen het venster 429', () => assert.deepStrictEqual(statussen, [401, 401, 401, 429]));
    server.close();
  }

  // --- Validatie --------------------------------------------------------------
  console.log('\n== validatie ==');
  {
    const ha = fakeHa();
    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const lang = (n) => 'x'.repeat(n);
    const gevallen = [
      ['list ontbreekt', { items: [{ name: 'a' }] }, 'list'],
      ['list geen todo.*', { list: 'light.keuken', items: [{ name: 'a' }] }, 'list'],
      ['list bestaat niet', { list: 'todo.bestaat_niet', items: [{ name: 'a' }] }, 'list'],
      ['source te lang', { list: 'todo.boodschappen', source: lang(101), items: [{ name: 'a' }] }, 'source'],
      ['items ontbreekt', { list: 'todo.boodschappen' }, 'items'],
      ['items leeg', { list: 'todo.boodschappen', items: [] }, 'items'],
      ['101 items', { list: 'todo.boodschappen', items: Array.from({ length: 101 }, () => ({ name: 'a' })) }, 'items'],
      ['name leeg na trimmen', { list: 'todo.boodschappen', items: [{ name: 'ok' }, { name: '   ' }] }, 'items[1].name'],
      ['name te lang', { list: 'todo.boodschappen', items: [{ name: lang(101) }] }, 'items[0].name'],
      ['name met regeleinde', { list: 'todo.boodschappen', items: [{ name: 'a\nb' }] }, 'items[0].name'],
      ['name met HTML', { list: 'todo.boodschappen', items: [{ name: '<b>zout</b>' }] }, 'items[0].name'],
      ['name geen tekst', { list: 'todo.boodschappen', items: [{ name: 5 }] }, 'items[0].name'],
      ['quantity 0', { list: 'todo.boodschappen', items: [{ name: 'a', quantity: 0 }] }, 'items[0].quantity'],
      ['quantity negatief', { list: 'todo.boodschappen', items: [{ name: 'a', quantity: -1 }] }, 'items[0].quantity'],
      ['quantity als tekst', { list: 'todo.boodschappen', items: [{ name: 'a', quantity: '2' }] }, 'items[0].quantity'],
      ['unit te lang', { list: 'todo.boodschappen', items: [{ name: 'a', unit: lang(21) }] }, 'items[0].unit'],
    ];
    for (const [omschrijving, body, veld] of gevallen) {
      const r = await call(base, 'POST', '/v1/items', { body });
      check(`400 ${omschrijving} -> ${veld}`, () => {
        assert.strictEqual(r.status, 400);
        assert.deepStrictEqual(r.json, { error: 'invalid_request', field: veld });
      });
    }
    const kapot = await call(base, 'POST', '/v1/items', { raw: '{kapot' });
    check('400 ongeldige JSON -> body', () => assert.deepStrictEqual([kapot.status, kapot.json.field], [400, 'body']));
    const sleutel = await call(base, 'POST', '/v1/items', {
      body: { list: 'todo.boodschappen', items: [{ name: 'a' }] },
      headers: { 'Idempotency-Key': lang(101) },
    });
    check('400 Idempotency-Key te lang', () => assert.deepStrictEqual([sleutel.status, sleutel.json.field], [400, 'Idempotency-Key']));
    check('niets toegevoegd bij validatiefouten', () => assert.strictEqual(ha.items['todo.boodschappen'].length, 0));
    server.close();
  }

  // --- Toevoegen, winkel, dubbel, heropenen -------------------------------------
  console.log('\n== toevoegen ==');
  {
    const ha = fakeHa();
    ha.items['todo.boodschappen'] = [
      { uid: 'z1', summary: 'Zout', status: 'needs_action' },
      { uid: 'u-ui', summary: 'Ui (1 stuks)', status: 'completed', description: `${STORE_PREFIX}Markt\nrode` },
      { uid: 'u-peper', summary: 'peper', status: 'completed' },
    ];
    rememberItemStore('todo.boodschappen', 'Varkensschouder', 'Slager');
    rememberItemStore('todo.boodschappen', 'peper', 'Lidl');
    rememberItemStore('todo.andere', 'knoflook', 'Jumbo');
    // Geen winkels op deze lijst: dus ook geen standaardwinkel (zie product-catalog.js).

    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const r = await call(base, 'POST', '/v1/items', {
      body: {
        list: 'todo.boodschappen',
        source: 'Pulled pork',
        onbekendVeld: true,
        items: [
          { name: 'varkensschouder', quantity: 2.4, unit: 'kg', extra: 1 },
          { name: 'zout' },
          { name: '  ui ', quantity: 2, unit: 'stuks' },
          { name: 'peper', quantity: 1, unit: 'tl' },
          { name: 'knoflook', quantity: 0.5, unit: 'el' },
          { name: 'Varkensschouder', quantity: 1, unit: 'kg' },
        ],
      },
    });
    check('200 met het afgesproken antwoord', () => {
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(zonderMatches(r.json), {
        list: 'todo.boodschappen',
        added: ['Varkensschouder (2,4 kg)', 'Knoflook (1/2 el)'],
        reopened: ['Ui (2 stuks)', 'Peper (1 tl)'],
        skipped: [
          { name: 'Zout', existing: 'Zout' },
          { name: 'Varkensschouder (1 kg)', existing: 'Varkensschouder (2,4 kg)' },
        ],
        stores: { 'Varkensschouder (2,4 kg)': 'Slager', 'Ui (2 stuks)': 'Markt', 'Peper (1 tl)': 'Lidl' },
      });
    });
    const items = ha.items['todo.boodschappen'];
    const vind = (s) => items.find((i) => i.summary === s);
    check('winkel uit het geheugen in de omschrijving', () =>
      assert.strictEqual(vind('Varkensschouder (2,4 kg)').description, `${STORE_PREFIX}Slager`));
    check('onbekende winkel (andere lijst telt niet): geen omschrijving', () =>
      assert.strictEqual(vind('Knoflook (1/2 el)').description, undefined));
    check('heropend: status needs_action, nieuwe tekst, bestaande winkel behouden', () => {
      const ui = items.find((i) => i.uid === 'u-ui');
      assert.deepStrictEqual([ui.summary, ui.status, ui.description], ['Ui (2 stuks)', 'needs_action', `${STORE_PREFIX}Markt\nrode`]);
    });
    check('heropend zonder winkel: winkel uit geheugen toegevoegd', () => {
      const peper = items.find((i) => i.uid === 'u-peper');
      assert.deepStrictEqual([peper.status, peper.description], ['needs_action', `${STORE_PREFIX}Lidl`]);
    });
    check('Zout niet nogmaals toegevoegd', () => assert.strictEqual(items.filter((i) => /^zout/i.test(i.summary)).length, 1));
    check('source wel in de log, token nergens in de log', () => {
      assert.ok(logs.some((l) => l.includes('Pulled pork')));
      assert.ok(!logs.some((l) => l.includes(TOKEN)));
    });
    server.close();
  }

  // --- Winkelkeuze end-to-end (geheugen, versoepelde match, standaardwinkels) ----
  console.log('\n== winkelkeuze ==');
  {
    const ha = fakeHa();
    const L = 'todo.recepten';
    ha.lists.push({ entity_id: L, name: 'Recepten', count: 0 });
    ha.items[L] = [
      { uid: 'r-spek', summary: 'Spek (200 g)', status: 'completed', description: `${STORE_PREFIX}Markt` },
      { uid: 'r-tijm', summary: 'Tijm', status: 'completed' },
    ];
    createStore({ name: 'Nettorama', entity_id: L });
    createStore({ name: 'slager', entity_id: L });
    createStore({ name: 'Albert Heijn', entity_id: L });
    // Zoals de app het onthoudt: de getypte of bewerkte naam, mét hoeveelheid.
    rememberItemStore(L, 'Champignons (250 g)', 'Albert Heijn');
    rememberItemStore(L, 'tijm', 'Albert Heijn');
    rememberItemStore(L, 'Rode wijn', 'Albert Heijn');
    rememberItemStore(L, 'Rookworst', 'Nettorama');

    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const r = await call(base, 'POST', '/v1/items', {
      body: {
        list: L,
        items: [
          { name: 'Kastanjechampignons', quantity: 150, unit: 'g' },
          { name: 'Stevige droge rode wijn', quantity: 300, unit: 'ml' },
          { name: 'Runderwangen', quantity: 500, unit: 'g' },
          { name: 'Rookworsten', quantity: 2, unit: 'stuks' },
          { name: 'Winterpeen', quantity: 2, unit: 'stuks' },
          { name: 'spek', quantity: 100, unit: 'g' },
          { name: 'tijm' },
        ],
      },
    });
    const items = ha.items[L];
    const desc = (s) => (items.find((i) => i.summary === s) || {}).description;
    check('200 met stores per toegevoegd/heropend item', () => {
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.json.added, [
        'Kastanjechampignons (150 g)',
        'Stevige droge rode wijn (300 ml)',
        'Runderwangen (500 g)',
        'Rookworsten (2 stuks)',
        'Winterpeen (2 stuks)',
      ]);
      assert.deepStrictEqual(r.json.reopened, ['Spek (100 g)', 'Tijm']);
      assert.deepStrictEqual(r.json.stores, {
        'Kastanjechampignons (150 g)': 'Albert Heijn',
        'Stevige droge rode wijn (300 ml)': 'Albert Heijn',
        'Runderwangen (500 g)': 'slager',
        'Rookworsten (2 stuks)': 'Nettorama',
        'Winterpeen (2 stuks)': 'Nettorama',
        'Spek (100 g)': 'Markt',
        Tijm: 'Albert Heijn',
      });
    });
    check('geheugen via hoofdwoord: Kastanjechampignons -> Albert Heijn', () =>
      assert.strictEqual(desc('Kastanjechampignons (150 g)'), `${STORE_PREFIX}Albert Heijn`));
    check('vlees zonder geheugen naar slager (schrijfwijze van de winkellijst)', () =>
      assert.strictEqual(desc('Runderwangen (500 g)'), `${STORE_PREFIX}slager`));
    check('onthouden winkel wint van vlees-standaard (rookworst)', () =>
      assert.strictEqual(desc('Rookworsten (2 stuks)'), `${STORE_PREFIX}Nettorama`));
    check('heropend item behoudt zijn winkel (spek blijft Markt)', () =>
      assert.strictEqual(items.find((i) => i.uid === 'r-spek').description, `${STORE_PREFIX}Markt`));
    check('heropend item zonder winkel krijgt er een (tijm)', () =>
      assert.strictEqual(items.find((i) => i.uid === 'r-tijm').description, `${STORE_PREFIX}Albert Heijn`));
    server.close();
  }

  // --- Idempotentie -----------------------------------------------------------
  console.log('\n== idempotentie ==');
  {
    const ha = fakeHa();
    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const body = { list: 'todo.boodschappen', items: [{ name: 'melk', quantity: 1, unit: 'l' }] };
    const k = { 'Idempotency-Key': 'recept-42-abc' };
    const [a, b] = await Promise.all([
      call(base, 'POST', '/v1/items', { body, headers: k }),
      call(base, 'POST', '/v1/items', { body, headers: k }),
    ]);
    const c = await call(base, 'POST', '/v1/items', { body, headers: k });
    check('zelfde sleutel (ook gelijktijdig): zelfde antwoord', () => {
      assert.deepStrictEqual(zonderMatches(a.json), { list: 'todo.boodschappen', added: ['Melk (1 l)'], reopened: [], skipped: [], stores: {} });
      assert.deepStrictEqual(b.json, a.json);
      assert.deepStrictEqual(c.json, a.json);
    });
    check('maar één keer toegevoegd', () => assert.strictEqual(ha.calls.filter((x) => x.startsWith('add:')).length, 1));
    const d = await call(base, 'POST', '/v1/items', { body, headers: { 'Idempotency-Key': 'andere-sleutel' } });
    check('andere sleutel: als dubbel overgeslagen', () =>
      assert.deepStrictEqual(d.json.skipped, [{ name: 'Melk (1 l)', existing: 'Melk (1 l)' }]));
    server.close();
  }

  // --- HA-fouten --------------------------------------------------------------
  console.log('\n== HA-fouten ==');
  {
    const ha = fakeHa();
    ha.failOn = 'Bloem (500 g)';
    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const body = {
      list: 'todo.boodschappen',
      items: [{ name: 'eieren', quantity: 6, unit: 'stuks' }, { name: 'bloem', quantity: 500, unit: 'g' }, { name: 'suiker' }],
    };
    const r = await call(base, 'POST', '/v1/items', { body, headers: { 'Idempotency-Key': 'taart' } });
    check('fout bij één item: 502 ha_error, eerdere items in added', () => {
      assert.strictEqual(r.status, 502);
      assert.deepStrictEqual(zonderMatches(r.json), { error: 'ha_error', list: 'todo.boodschappen', added: ['Eieren (6 stuks)'], reopened: [], skipped: [], stores: {} });
    });
    check('stopt na de fout (suiker niet geprobeerd)', () => assert.ok(!ha.calls.includes('add:Suiker')));
    ha.failOn = null;
    const retry = await call(base, 'POST', '/v1/items', { body, headers: { 'Idempotency-Key': 'taart' } });
    check('502 niet onthouden: zelfde sleutel probeert opnieuw', () => {
      assert.strictEqual(retry.status, 200);
      assert.deepStrictEqual(retry.json.added, ['Bloem (500 g)', 'Suiker']);
      assert.deepStrictEqual(retry.json.skipped, [{ name: 'Eieren (6 stuks)', existing: 'Eieren (6 stuks)' }]);
    });
    ha.down = true;
    const down = await call(base, 'POST', '/v1/items', { body });
    const downLists = await call(base, 'GET', '/v1/lists');
    check('HA onbereikbaar: 502 ha_error', () => {
      assert.deepStrictEqual([down.status, down.json.error], [502, 'ha_error']);
      assert.deepStrictEqual([downLists.status, downLists.json], [502, { error: 'ha_error' }]);
    });
    server.close();
  }

  // --- Export voor het dashboard ----------------------------------------------
  console.log('\n== export ==');
  {
    const ha = fakeHa();
    ha.items['todo.boodschappen'].push({ uid: 'u9', summary: 'Melk', status: 'needs_action', description: '\u{1F3EA} Nettorama' });
    fs.writeFileSync(path.join(process.env.DATA_DIR, 'list-order.json'), JSON.stringify(['todo.boodschappen']));
    fs.writeFileSync(path.join(process.env.DATA_DIR, 'pairing.json'), JSON.stringify({ token: 'geheim' }));
    const { server, base } = await startApp({ token: TOKEN, todo: ha.todo });
    const zonder = await call(base, 'GET', '/v1/export', { token: null });
    const exp = await call(base, 'GET', '/v1/export');
    check('export zonder token: 401', () => assert.strictEqual(zonder.status, 401));
    check('export: lijsten, items en app-gegevens in de vorm van export-lijstjes.js', () => {
      assert.strictEqual(exp.status, 200);
      assert.strictEqual(exp.json.meta.soort, 'lijstjes-export');
      assert.deepStrictEqual(exp.json.ha.lists, [{ entity_id: 'todo.boodschappen', name: 'Boodschappen', open_count: 1 }]);
      assert.strictEqual(exp.json.ha.items['todo.boodschappen'][0].summary, 'Melk');
      assert.deepStrictEqual(exp.json.data.listOrder, ['todo.boodschappen']);
      assert.deepStrictEqual(Object.keys(exp.json.data).sort(), ['itemHistory', 'itemStoreMemory', 'listOrder', 'listSettings', 'stores', 'templates']);
    });
    check('export bevat geen geheimen', () => assert.ok(!JSON.stringify(exp.json).includes('geheim')));
    ha.down = true;
    const down = await call(base, 'GET', '/v1/export');
    check('export bij HA onbereikbaar: 502 ha_error', () => assert.deepStrictEqual([down.status, down.json], [502, { error: 'ha_error' }]));
    server.close();
  }

  console.log(fouten ? `\n${fouten} controle(s) mislukt` : '\nalle controles geslaagd');
  process.exit(fouten ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
