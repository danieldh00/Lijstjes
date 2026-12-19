// Gedeelde notatie van hoeveelheden en productnamen op een lijstje. Gebruikt
// door de Mealie-functie (ha/mealie.js) én de integratie-API
// (routes/integration.js), zodat een ingrediënt er via beide routes precies
// hetzelfde uitziet: "Ui (2 stuks)", "Varkensschouder (2,4 kg)".

// Op een boodschappenlijst wil je "2" zien en niet "2.0", en "1/2" leest
// prettiger dan "0.5". Overige decimalen met een komma, zoals in het
// Nederlands gebruikelijk: "2,4", niet "2.4".
const BREUKEN = { 0.25: '1/4', 0.5: '1/2', 0.75: '3/4', 0.33: '1/3', 0.67: '2/3' };

function formatQuantity(quantity) {
  if (!quantity) return '';
  if (Number.isInteger(quantity)) return String(quantity);
  const afgerond = Math.round(quantity * 100) / 100;
  if (BREUKEN[afgerond]) return BREUKEN[afgerond];
  const heel = Math.floor(afgerond);
  const rest = Math.round((afgerond - heel) * 100) / 100;
  if (heel > 0 && BREUKEN[rest]) return `${heel} ${BREUKEN[rest]}`;
  return String(afgerond).replace('.', ',');
}

function capitalize(text) {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

// Het product vooraan, de hoeveelheid tussen haakjes erachter. Zo blijft de
// lijst leesbaar en op productnaam te sorteren of te groeperen per winkel,
// terwijl je in de winkel toch ziet hoeveel je nodig hebt.
function formatListItem(product, hoeveelheid) {
  const naam = String(product || '').trim();
  if (!naam) return null;
  return capitalize(naam) + (hoeveelheid ? ` (${hoeveelheid})` : '');
}

module.exports = { formatQuantity, capitalize, formatListItem };
