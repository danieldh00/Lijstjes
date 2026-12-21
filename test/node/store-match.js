// Winkelkeuze voor de integratie-API (backend/src/storeMatch.js): onthouden
// winkel, versoepelde match (voorvoegsels, enkelvoud/meervoud, hoofdwoord),
// dubbelzinnig, en de standaardwinkels (vlees naar de slager, de rest naar
// Nettorama). Faalt hard (exit 1) bij een afwijking.
const assert = require('assert');
const path = require('path');

const { chooseStore, productTokens, isMeat, DEFAULT_STORES } = require(
  path.join(__dirname, '..', '..', 'lijstjes', 'backend', 'src', 'storeMatch')
);

// Zoals in de echte add-on: winkelnamen zoals ze op de lijst staan.
const storeNames = ['Nettorama', 'slager', 'Albert Heijn'];
const mem = (pairs) => Object.entries(pairs).map(([itemKey, store]) => ({ itemKey, store }));

let fouten = 0;
function check(omschrijving, fn) {
  try {
    fn();
    console.log(`${omschrijving.padEnd(66)} ja`);
  } catch (err) {
    fouten++;
    console.log(`${omschrijving.padEnd(66)} NEE (${err.message})`);
  }
}
const kies = (name, memory = [], names = storeNames) => chooseStore(name, { memory, storeNames: names });
const verwacht = (name, memory, store, source, names) => {
  const r = kies(name, memory, names);
  assert.deepStrictEqual(r, { store, source }, `${name}: ${JSON.stringify(r)}`);
};

console.log('== standaardwinkels ==');
check('standaardwinkels staan op één plek', () =>
  assert.deepStrictEqual(DEFAULT_STORES, { meat: 'Slager', other: 'Nettorama' }));
check('geen match: Nettorama (winterpeen, olijfolie, stokbrood)', () => {
  for (const n of ['Winterpeen', 'Olijfolie extra vierge', 'Stokbrood', 'Runderbouillon', 'Gehaktkruiden']) {
    verwacht(n, [], 'Nettorama', 'default');
  }
});
check('vlees naar de slager, schrijfwijze van de winkellijst ("slager")', () => {
  for (const n of [
    'varkensschouder', 'Runderwangen', 'kipdijen', 'Spek', 'speklappen', 'rookworsten', 'gehakt',
    'Rundergehakt', 'spareribs', 'Bavette', 'schouderkarbonade', 'varkensschenkels (kniegewrichten)',
    'Sucade', 'procureur', 'ontbijtspek', 'kippendijen',
  ]) {
    verwacht(n, [], 'slager', 'default_meat');
  }
});
check('geen vlees: bouillon, kruiden, vis, rode peper', () => {
  for (const n of ['Runderbouillon', 'Gehaktkruiden', 'pangasiusfilets', 'Rode peper', 'salami-saus', 'champignons']) {
    assert.strictEqual(isMeat(productTokens(n)), false, n);
  }
});
check('standaardwinkel bestaat niet op de lijst: geen winkel', () => {
  verwacht('Winterpeen', [], null, 'none', ['Albert Heijn']);
  verwacht('Runderwangen', [], null, 'none', ['Nettorama']);
  verwacht('Winterpeen', [], null, 'none', []);
});

console.log('\n== geheugen ==');
check('onthouden winkel wint altijd van de standaard', () => {
  verwacht('Spek', mem({ spek: 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('Winterpeen', mem({ winterpeen: 'Albert Heijn' }), 'Albert Heijn', 'memory');
});
check('gevonden: geheugen met hoeveelheid in de naam ("wortel 3", "500 ml slagroom")', () => {
  verwacht('Wortel', mem({ 'wortel 3': 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('Slagroom', mem({ '500 ml slagroom': 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('Kastanjechampignons', mem({ 'kastanjechampignons (150 g)': 'Albert Heijn' }), 'Albert Heijn', 'memory');
});
check('gevonden via hoofdwoord: Kastanjechampignons ~ Champignons', () =>
  verwacht('Kastanjechampignons', mem({ champignons: 'Albert Heijn' }), 'Albert Heijn', 'memory'));
check('voorvoegsels weg: Verse tijm ~ Tijm, Stevige droge rode wijn ~ Rode wijn', () => {
  verwacht('Verse tijm', mem({ tijm: 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('Stevige droge rode wijn', mem({ 'rode wijn': 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('Koude roomboter', mem({ roomboter: 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('Fijne kristalsuiker', mem({ kristalsuiker: 'Albert Heijn' }), 'Albert Heijn', 'memory');
});
check('enkelvoud/meervoud: tomaten, uien, peren, paprika\'s, eieren', () => {
  verwacht('tomaten', mem({ tomaat: 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('Ui', mem({ uien: 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('stoofpeer', mem({ '6 stoofperen': 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht("paprika's", mem({ paprika: 'Albert Heijn' }), 'Albert Heijn', 'memory');
  verwacht('eieren', mem({ ei: 'Albert Heijn' }), 'Albert Heijn', 'memory');
});
check('niet gevonden: ander product valt terug op standaard', () => {
  verwacht('Witte wijn', mem({ 'rode wijn': 'Albert Heijn' }), 'Nettorama', 'default');
  verwacht('Rode wijnazijn', mem({ 'rode wijn': 'Albert Heijn' }), 'Nettorama', 'default');
  verwacht('Zwarte peper', mem({ 'rode peper': 'Albert Heijn' }), 'Nettorama', 'default');
});
check('dubbelzinnig: twee winkels, geen omschrijving en geen standaard', () => {
  verwacht('Peper', mem({ 'rode peper': 'Albert Heijn', 'zwarte peper': 'Nettorama' }), null, 'ambiguous');
  verwacht('Champignons', mem({ kastanjechampignons: 'Albert Heijn', 'witte champignons': 'Nettorama' }), null, 'ambiguous');
});
check('exacte match gaat voor hoofdwoord (geen schijn-dubbelzinnigheid)', () =>
  verwacht('Melk', mem({ melk: 'Nettorama', karnemelk: 'Albert Heijn' }), 'Nettorama', 'memory'));
check('eenduidig over meerdere geheugenregels met dezelfde winkel', () =>
  verwacht('Peper', mem({ 'rode peper': 'Nettorama', 'zwarte peper': 'Nettorama' }), 'Nettorama', 'memory'));

console.log(fouten ? `\n${fouten} controle(s) mislukt` : '\nalle controles geslaagd');
process.exit(fouten ? 1 : 0);
