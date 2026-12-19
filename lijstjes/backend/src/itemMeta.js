// Home Assistant's todo-items hebben geen eigen "winkel"-veld. De winkel staat
// daarom als eerste regel van het description-veld, met een vaste
// emoji-prefix, zodat 'ie betrouwbaar terug te lezen is; de rest van de tekst
// is de gewone, vrije omschrijving.
//
// Dit is de backend-kant van dezelfde conventie als STORE_PREFIX,
// parseItemMeta() en buildDescription() in frontend/js/app.js. De frontend
// draait offline in de browser en kan deze CommonJS-module niet laden; de
// test test/node/integration-api.js bewaakt dat beide kopieën gelijk blijven.
// Wijzig je de notatie, doe dat dan op beide plekken.
const STORE_PREFIX = '🏪 ';

function parseItemMeta(description) {
  if (!description) return { store: null, note: '' };
  const [firstLine, ...rest] = description.split('\n');
  if (firstLine.startsWith(STORE_PREFIX)) {
    return { store: firstLine.slice(STORE_PREFIX.length).trim(), note: rest.join('\n').trim() };
  }
  return { store: null, note: description };
}

function buildDescription(store, note) {
  const parts = [];
  if (store) parts.push(`${STORE_PREFIX}${store}`);
  if (note) parts.push(note);
  return parts.length ? parts.join('\n') : '';
}

// De productnaam zonder de hoeveelheid tussen haakjes, genormaliseerd zoals
// het winkel-geheugen dat doet (trim + lowercase): "Gehakt (500 g)" -> "gehakt".
// Hiermee herkennen we hetzelfde product op een lijst, ongeacht hoeveelheid.
function productKey(summary) {
  return String(summary || '')
    .replace(/\s*\([^()]*\)\s*$/, '')
    .trim()
    .toLowerCase();
}

module.exports = { STORE_PREFIX, parseItemMeta, buildDescription, productKey };
