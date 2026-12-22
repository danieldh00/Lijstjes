# Regressietests

```bash
node test/run.js              # alles
node test/run.js integration  # alleen bestanden met "integration" in de naam
```

Er is **geen backend en geen Home Assistant** voor nodig. `run.js` serveert
`lijstjes/frontend/` op poort 8791; de browsertests mocken `window.fetch` in de
pagina zelf, de node-tests mocken de modules van de backend.

De tests **loggen hun bevindingen** in plaats van hard te falen — lees de
uitvoer, een exit-code van 0 zegt niet alles. Regels als `NEE (...)` of
`console errors: [...]` zijn wat je zoekt.

Playwright staat globaal in deze omgeving; de runner zet `NODE_PATH` zelf. Voor
een ander pad naar Chromium: `CHROMIUM_PATH=/pad/naar/chromium node test/run.js`.

## Wat er gedekt is

| Test | Bewaakt |
|---|---|
| `node/product-catalog` | Productcatalogus: oude geheugenregels omzetten/samenvoegen, aliassen, `GET /v1/products` (auth, ETag/304, `?list`, max 5000), matcher (naam/alias/voorvoegsel/meervoud/accent/kernwoord/dubbelzinnig), `product_id`, `matches`, standaardwinkels (Saleh/slager/Nettorama), onthouden winkel wint, heropend behoudt winkel |
| `node/integration-api` | Integratie-API: token/404/401/429, validatie (400 + veld), notatie "Naam (2,4 kg)", winkel uit geheugen, dubbel/heropenen, idempotentie, 502 bij HA-fout; STORE_PREFIX gelijk aan de frontend |
| `node/watcher-notifications` | Eén melding per lijst: meteen bij de eerste wijziging, daarna pas de eindstand |
| `browser/render` | Achtergrondsync hertekent niet zonder wijziging; scrollpositie, focus en ingetypte tekst blijven |
| `browser/status` + `status-error` | Statusbalk blijft onzichtbaar bij normale sync; toont wél offline en mislukte sync mét wachtende wijzigingen |
| `browser/icons` | Icoon volgt de lijstnaam, voorbeeld beweegt mee tijdens typen en overleeft een her-render |
| `browser/rename` | Hernoemen online en offline; icoon volgt de nieuwe naam |
| `browser/clear-completed` | "Legen" verwijdert alle afgevinkte items |
| `browser/pwa-update` | Nieuwe versie wordt opgepikt bij hervatten en herlaadt pas als de app uit beeld is |
