// Herkent welk product uit de catalogus (catalog.js) bij een naam hoort, en
// kiest een standaardwinkel als er geen product is.
//
// Recepten sturen andere namen dan je in Lijstjes typt: "Kastanjechampignons"
// tegenover "Champignons", "Stevige droge rode wijn" tegenover "Rode wijn",
// "Verse tijm" tegenover "Tijm". Exact vergelijken mist dan bijna alles.
// Daarom vergelijken we op een genormaliseerde naam: kleine letters, zonder
// accenten, hoeveelheden, eenheden en bijvoeglijke vulwoorden, en met
// enkelvoud gelijk aan meervoud.
//
// Volgorde (matchProduct), per stap alleen een eenduidige uitkomst:
//   1. exacte naam van een product;
//   2. exacte alias van een product;
//   3. kernwoord: het hoofdwoord (laatste woord) is gelijk, of het ene is de
//      achterkant van een samenstelling van het andere, en de overige woorden
//      van de kortste naam staan ook in de langste.
// Meerdere kandidaten op een stap: geen match (twijfel).
//
// Het dashboard gebruikt dezelfde regels om vooraf te tonen wat er gebeurt;
// wijzig je hier iets, meld het dan daar (zie DOCS.md, "Integratie-API").

// Standaardwinkels bij geen match, op één plek. Opzoeken in de winkellijst
// van de lijst gebeurt hoofdletterongevoelig ("slager" telt als "Slager");
// bestaat de winkel daar niet, dan geen winkel.
const DEFAULT_STORES = { poultry: 'Saleh', meat: 'Slager', other: 'Nettorama' };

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
  'blikjes', 'pak', 'pakje', 'zak', 'zakje', 'bos', 'bosje', 'fles', 'flessen',
]);

// Gevogelte (naar DEFAULT_STORES.poultry) en overig vlees en vleeswaren
// (naar DEFAULT_STORES.meat): een woord dat hiermee begint of eindigt
// ("kipdijen", "varkensschouder", "rookworst", "speklappen").
const POULTRY_WORDS = ['kip', 'kippen', 'kalkoen', 'eend', 'kwartel', 'gevogelte', 'haan', 'parelhoen', 'duif'];
const MEAT_WORDS = [
  'rund', 'runder', 'rundvlees', 'varken', 'varkens', 'spek', 'bacon', 'worst', 'gehakt',
  'schouder', 'ribben', 'spareribs', 'biefstuk', 'bavette', 'entrecote', 'ossenhaas',
  'ossenstaart', 'sucade', 'sukade', 'riblap', 'riblappen', 'braadlap', 'braadlappen',
  'procureur', 'picanha', 'hamburger', 'burger', 'lam', 'lams', 'kalf', 'kalfs', 'vlees', 'ham',
  'karbonade', 'schenkel', 'schenkels', 'gehaktbal', 'tartaar',
];
// Wel een vleeswoord in de naam, maar gewoon uit de supermarkt.
const NOT_MEAT = ['bouillon', 'fond', 'kruid', 'saus', 'blokje', 'poeder', 'jus'];

const SUFFIX_MIN = 4; // kortste kernwoord dat als achterkant van een samenstelling telt
const KLINKERS = 'aeiou';

function stripAccents(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// "Stevige droge rode wijn (300 ml)" -> ["rode", "wijn"].
function productTokens(name) {
  let text = stripAccents(String(name || '').toLowerCase());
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
// van de andere (Nederlandse samenstellingen hebben het kernwoord achteraan).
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
  return a.length > 0 && a.length === b.length && a.every((t, i) => sameWord(t, b[i]));
}

// Kernwoord gelijk of samenstelling ervan, en de overige woorden van de
// kortste naam staan ook in de langste: "rode wijn" ~ "wijn", maar niet
// "rode peper" ~ "zwarte peper" en niet "rode wijnazijn" ~ "rode wijn".
function headMatch(a, b) {
  if (!a.length || !b.length) return false;
  if (!sameHead(a[a.length - 1], b[b.length - 1])) return false;
  const [kort, lang] = a.length <= b.length ? [a, b] : [b, a];
  const rest = lang.slice(0, -1);
  return kort.slice(0, -1).every((t) => rest.some((r) => sameWord(t, r)));
}

// Zelfde product? Gebruikt door de catalogus om getypte varianten ("kwark?",
// "Kwark") samen te nemen.
function sameProduct(nameA, nameB) {
  return sameTokens(productTokens(nameA), productTokens(nameB));
}

// products: [{ id, name, aliases }]. Geeft { product, how } terug; product is
// null bij geen of geen eenduidige match. how: 'name' | 'alias' | 'core' |
// 'ambiguous' | 'none'.
function matchProduct(name, products) {
  const tokens = productTokens(name);
  if (!tokens.length) return { product: null, how: 'none' };

  const prepared = products.map((p) => ({
    product: p,
    name: productTokens(p.name),
    aliases: (p.aliases || []).map(productTokens).filter((t) => t.length),
  }));

  const steps = [
    ['name', (p) => sameTokens(tokens, p.name)],
    ['alias', (p) => p.aliases.some((a) => sameTokens(tokens, a))],
    ['core', (p) => headMatch(tokens, p.name) || p.aliases.some((a) => headMatch(tokens, a))],
  ];
  for (const [how, test] of steps) {
    const hits = prepared.filter(test);
    if (hits.length === 1) return { product: hits[0].product, how };
    if (hits.length > 1) return { product: null, how: 'ambiguous' };
  }
  return { product: null, how: 'none' };
}

function hasWord(tokens, words) {
  return tokens.some((token) => {
    if (NOT_MEAT.some((w) => token.includes(w))) return false;
    for (const vorm of wordForms(token)) {
      if (words.some((w) => vorm === w || vorm.startsWith(w) || (w.length >= SUFFIX_MIN && vorm.endsWith(w)))) {
        return true;
      }
    }
    return false;
  });
}

// 'poultry' | 'meat' | 'other'
function productCategory(name) {
  const tokens = productTokens(name);
  if (hasWord(tokens, POULTRY_WORDS)) return 'poultry';
  if (hasWord(tokens, MEAT_WORDS)) return 'meat';
  return 'other';
}

function resolveStoreName(wanted, storeNames) {
  if (!wanted) return null;
  const target = wanted.trim().toLowerCase();
  return storeNames.find((n) => String(n).trim().toLowerCase() === target) || null;
}

// Standaardwinkel voor een naam zonder product, in de schrijfwijze van de
// winkellijst; null als die winkel op de lijst niet bestaat.
function defaultStore(name, storeNames, defaults = DEFAULT_STORES) {
  return resolveStoreName(defaults[productCategory(name)], storeNames);
}

module.exports = {
  DEFAULT_STORES,
  productTokens,
  sameProduct,
  matchProduct,
  productCategory,
  defaultStore,
};
