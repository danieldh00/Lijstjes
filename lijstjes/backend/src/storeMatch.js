// Welke winkel hoort bij een product dat via de integratie-API binnenkomt?
//
// Het winkel-geheugen (itemStoreMemory.js) onthoudt de naam precies zoals hij
// in de app getypt of bewerkt werd: "Wortel 3", "500 ml slagroom",
// "Kastanjechampignons (150 g)". Een recept stuurt een net iets andere naam
// ("Kastanjechampignons", "Stevige droge rode wijn", "Verse tijm"). Exact
// vergelijken mist dan bijna alles. Deze module vergelijkt daarom op een
// genormaliseerde productnaam en, als dat niets oplevert, op het hoofdwoord.
//
// Volgorde per product:
//   1. onthouden winkel uit het geheugen van deze lijst (wint altijd);
//   2. geen match: vlees, gevogelte en vleeswaren naar de slager;
//   3. al het andere naar de supermarkt.
// Een match telt alleen als hij eenduidig is: wijzen de gevonden producten
// naar verschillende winkels, dan geen winkel (en ook geen standaardwinkel).
// De standaardwinkels worden alleen gebruikt als ze als winkel op die lijst
// bestaan; de schrijfwijze komt dan van de winkellijst.

// Standaardwinkels, op één plek. Vergelijking met de winkellijst is
// hoofdletterongevoelig ("slager" op de lijst telt als "Slager").
const DEFAULT_STORES = { meat: 'Slager', other: 'Nettorama' };

// Woorden die niets zeggen over welk product het is.
const FILLER_WORDS = new Set([
  'vers', 'verse', 'versgemalen', 'stevig', 'stevige', 'droog', 'droge', 'koud', 'koude',
  'fijn', 'fijne', 'grof', 'grove', 'groot', 'grote', 'klein', 'kleine', 'gedroogd', 'gedroogde',
  'biologisch', 'biologische', 'bio', 'plat', 'platte', 'gezouten', 'ongezouten', 'bevroren',
  'diepvries', 'vastkokend', 'vastkokende', 'kruimig', 'kruimige', 'extra', 'vierge', 'oid',
  'ofzo', 'ca', 'circa', 'half', 'halve', 'heel', 'hele', 'gesneden', 'goede',
]);

// Hoeveelheden en eenheden die in getypte namen staan ("Wortel 3", "500 ml slagroom").
const UNIT_WORDS = new Set([
  'g', 'gr', 'gram', 'kg', 'kilo', 'ml', 'cl', 'dl', 'l', 'liter', 'el', 'tl', 'stuk', 'stuks',
  'st', 'plakje', 'plakjes', 'teen', 'tenen', 'takje', 'takjes', 'snufje', 'blik', 'blikje',
  'blikjes', 'pak', 'pakje', 'zak', 'zakje', 'bos', 'bosje',
]);

// Vlees, gevogelte en vleeswaren: een woord dat hiermee begint of eindigt
// ("varkensschouder", "rookworst", "speklappen", "runderwangen").
const MEAT_WORDS = [
  'rund', 'runder', 'rundvlees', 'varken', 'varkens', 'kip', 'kippen', 'kalkoen', 'eend', 'kwartel',
  'spek', 'bacon', 'worst', 'gehakt', 'schouder', 'ribben', 'spareribs', 'biefstuk', 'bavette',
  'entrecote', 'ossenhaas', 'ossenstaart', 'sucade', 'sukade', 'riblap', 'riblappen', 'braadlap',
  'braadlappen', 'procureur', 'picanha', 'hamburger', 'burger', 'lam', 'lams', 'kalf', 'kalfs',
  'vlees', 'ham', 'karbonade', 'schenkel', 'schenkels', 'gehaktbal', 'tartaar',
];
// Wel een vleeswoord in de naam, maar gewoon uit de supermarkt.
const NOT_MEAT = ['bouillon', 'fond', 'kruid', 'saus', 'blokje', 'poeder', 'jus'];

const SUFFIX_MIN = 4; // kortste hoofdwoord dat als achterkant van een samenstelling telt

// "Stevige droge rode wijn (300 ml)" -> ["rode", "wijn"].
function productTokens(name) {
  let text = String(name || '').toLowerCase();
  text = text.replace(/\([^()]*\)/g, ' '); // hoeveelheid of toelichting tussen haakjes
  text = text.split(/\s+of\s+/)[0]; // "rundertallow of zonnebloemolie" -> eerste keuze
  text = text.replace(/[^\p{L}\p{N}'\s]/gu, ' ');
  const tokens = text
    .split(/\s+/)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter(Boolean)
    .filter((t) => !/^[\d.,/]+$/.test(t) && !UNIT_WORDS.has(t));
  const zonderVulwoorden = tokens.filter((t) => !FILLER_WORDS.has(t));
  return zonderVulwoorden.length ? zonderVulwoorden : tokens;
}

const KLINKERS = 'aeiou';

// Enkelvoud/meervoud: alle vormen waarin een woord voorkomt.
// "tomaten" -> tomaat, "peren" -> peer, "uien" -> ui, "champignons" ->
// champignon, "paprika's" -> paprika, "kippen" -> kip, "eieren" -> ei.
function wordForms(word) {
  const forms = new Set([word]);
  if (word.endsWith("'s")) forms.add(word.slice(0, -2));
  if (word.endsWith('s') && word.length > 3) forms.add(word.slice(0, -1));
  if (word.endsWith('eren') && word.length > 5) forms.add(word.slice(0, -4));
  if (word.endsWith('en') && word.length >= 4) {
    const stam = word.slice(0, -2);
    forms.add(stam);
    const a = stam[stam.length - 1];
    const b = stam[stam.length - 2];
    const c = stam[stam.length - 3];
    if (a === b && !KLINKERS.includes(a)) forms.add(stam.slice(0, -1)); // kippen -> kip
    if (!KLINKERS.includes(a) && KLINKERS.includes(b) && c && !KLINKERS.includes(c)) {
      forms.add(stam.slice(0, -1) + b + a); // tomat -> tomaat, per -> peer
    }
  }
  return forms;
}

function sameWord(a, b) {
  const fa = wordForms(a);
  for (const f of wordForms(b)) if (fa.has(f)) return true;
  return false;
}

// "kastanjechampignons" is een soort "champignons": de ene is de achterkant
// van de andere (Nederlandse samenstellingen hebben het hoofdwoord achteraan).
function sameHead(a, b) {
  if (sameWord(a, b)) return true;
  for (const x of wordForms(a)) {
    for (const y of wordForms(b)) {
      if (y.length >= SUFFIX_MIN && x.length > y.length && x.endsWith(y)) return true;
      if (x.length >= SUFFIX_MIN && y.length > x.length && y.endsWith(x)) return true;
    }
  }
  return false;
}

function sameTokens(a, b) {
  return a.length === b.length && a.every((t, i) => sameWord(t, b[i]));
}

// Hoofdwoord (laatste woord) gelijk of samenstelling ervan, en de overige
// woorden van de kortste naam staan ook in de langste: "rode wijn" ~ "wijn",
// maar niet "rode peper" ~ "zwarte peper".
function headMatch(a, b) {
  if (!a.length || !b.length) return false;
  if (!sameHead(a[a.length - 1], b[b.length - 1])) return false;
  const [kort, lang] = a.length <= b.length ? [a, b] : [b, a];
  const rest = lang.slice(0, -1);
  return kort.slice(0, -1).every((t) => rest.some((r) => sameWord(t, r)));
}

function isMeat(tokens) {
  return tokens.some((token) => {
    if (NOT_MEAT.some((w) => token.includes(w))) return false;
    for (const vorm of wordForms(token)) {
      if (MEAT_WORDS.some((w) => vorm === w || vorm.startsWith(w) || (w.length >= SUFFIX_MIN && vorm.endsWith(w)))) {
        return true;
      }
    }
    return false;
  });
}

function resolveStoreName(wanted, storeNames) {
  const target = wanted.toLowerCase();
  return storeNames.find((n) => String(n).trim().toLowerCase() === target) || null;
}

// name: productnaam zoals ontvangen. memory: [{ itemKey, store }] van deze
// lijst (itemStoreMemory.js). storeNames: de winkels van deze lijst
// (stores.js). Geeft { store, source } terug; store is null als er geen
// (eenduidige) winkel is. source: 'memory' | 'default_meat' | 'default' |
// 'ambiguous' | 'none'.
function chooseStore(name, { memory = [], storeNames = [], defaults = DEFAULT_STORES } = {}) {
  const tokens = productTokens(name);
  if (!tokens.length) return { store: null, source: 'none' };

  const entries = memory
    .filter((e) => e && e.store)
    .map((e) => ({ store: e.store, tokens: productTokens(e.itemKey) }))
    .filter((e) => e.tokens.length);

  for (const matches of [(e) => sameTokens(tokens, e.tokens), (e) => headMatch(tokens, e.tokens)]) {
    const stores = new Set(entries.filter(matches).map((e) => e.store));
    if (stores.size === 1) return { store: [...stores][0], source: 'memory' };
    if (stores.size > 1) return { store: null, source: 'ambiguous' };
  }

  if (isMeat(tokens)) {
    const store = resolveStoreName(defaults.meat, storeNames);
    return store ? { store, source: 'default_meat' } : { store: null, source: 'none' };
  }
  const store = resolveStoreName(defaults.other, storeNames);
  return store ? { store, source: 'default' } : { store: null, source: 'none' };
}

module.exports = { chooseStore, productTokens, isMeat, DEFAULT_STORES };
