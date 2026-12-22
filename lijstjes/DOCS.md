# Lijstjes

Offline-first lijstjes-app (boodschappen, klussen, taken) die rechtstreeks
synchroniseert met je bestaande Home Assistant to-do-lijsten. Geen eigen
account of inlogscherm: de app hergebruikt je Home Assistant-instantie als
enige bron van waarheid.

## Installatie

1. Start de add-on. Er is geen configuratie verplicht.
2. Open de webinterface via het **Lijstjes**-paneel in het HA-zijmenu
   (ingress — automatisch ingelogd als de HA-gebruiker die het paneel opent),
   of via poort 3100 op het IP-adres van je Home Assistant-instantie voor de
   losse, installeerbare PWA.
3. Open je bij die laatste route voor het eerst, dan vraagt de app één keer
   om een **Long-Lived Access Token**: Home Assistant → je profiel (linksonder,
   klik op je naam) → tabblad **Beveiliging** → **Long-Lived Access Tokens** →
   **Token aanmaken**. Plak die in de app. Vanaf dat moment onthoudt dit
   toestel de koppeling en hoef je 'm niet opnieuw in te voeren.

## Lijstjes en items

- Lijstjes die je in de app aanmaakt, verschijnen automatisch ook als nieuwe
  to-do-lijst in Home Assistant (via een nieuwe `local_todo`-integratie) en
  andersom: lijstjes die je in HA aanmaakt, verschijnen in de app.
- Items toevoegen, afvinken, verwijderen, herordenen en (optioneel) een
  einddatum/omschrijving instellen — dit synchroniseert beide kanten op:
  wijzig je iets via Assist/voice, de HA-app of het dashboard, dan zie je dat
  ook in Lijstjes en omgekeerd.
- Staan er afgevinkte items in een lijstje, dan verschijnt boven die sectie
  een **Legen**-knop: met één tik (en een bevestiging) verwijder je alle
  afgevinkte items tegelijk, ook in Home Assistant.
- Elk lijstje krijgt automatisch een icoon en kleur op basis van zijn naam:
  een winkelwagen bij Boodschappen, gereedschap bij Klussen, een koffer bij
  de Inpaklijst, een cadeau bij een verjaardag. Dit werkt ook voor nieuwe
  lijstjes — terwijl je de naam typt, zie je het icoon al meebewegen. Kent
  de app de naam niet, dan krijgt het lijstje een neutraal lijstpictogram
  met een vaste eigen kleur. Je hoeft dus nooit zelf een icoon te kiezen.
- De naam van een lijstje aanpassen kan via het ⚙-icoontje boven aan dat
  lijstje. De nieuwe naam wordt ook in Home Assistant zelf doorgevoerd (zowel
  de integratie als de entiteit), en het icoon past zich automatisch aan. Je
  items blijven staan en het entity_id verandert niet, dus automatiseringen
  die naar die lijst verwijzen blijven werken.
- Een lijstje verwijderen (✕ op het overzicht, met bevestiging) verwijdert
  ook echt de onderliggende `local_todo`-integratie in Home Assistant, inclusief
  alle items erin — dit kun je niet ongedaan maken.
- Lijstjes herordenen (↑/↓ op het overzicht) is puur een weergavevoorkeur
  van de app zelf: dit wijzigt niets in Home Assistant en heeft geen
  HA-equivalent, maar de volgorde wordt wel bewaard op de add-on (niet per
  toestel) zodat 'm op al je gekoppelde toestellen hetzelfde is.

## Sjablonen en winkels aanzetten per lijstje

Niet elk lijstje heeft hier iets aan — bij Klussen wil je geen "Snel
toevoegen" of winkel-indeling zien. Daarom staan Sjablonen en Winkels per
lijstje aan of uit, in te stellen via het ⚙-icoontje boven aan een lijstje.
Standaard staan ze uit, **behalve** als je er al sjablonen/winkels voor had
aangemaakt vóór deze instelling bestond — dan blijft dat gewoon zichtbaar
zonder dat je iets hoeft te doen.

## Sjablonen: snel meerdere items in één keer toevoegen

Onder "Snel toevoegen" bij elk lijstje kun je een sjabloon opslaan: een naam
plus een lijst van items, bijvoorbeeld een maaltijd ("Pasta-avond" →
spaghetti, gehakt, tomatenblokjes, ui) of iets anders dat je vaak in één
keer toevoegt. Een tik op het sjabloon voegt alle items er meteen bij —
werkt ook offline, net als losse items toevoegen. Sjablonen horen bij één
specifiek lijstje (aangemaakt vanuit dat lijstje) en zijn geen
Home Assistant-concept: ze staan alleen in de eigen opslag van deze add-on,
niet in HA zelf. Aanmaken en verwijderen van een sjabloon vereist wel
online te zijn.

## Winkels: items groeperen op waar je ze moet halen

Handig voor een boodschappenlijstje met meerdere vaste winkels. Voeg bij een
lijstje via "+ Winkel" een of meer winkels toe (bv. Albert Heijn, Jumbo, de
bakker); wijs bij het toevoegen of bewerken van een item een winkel toe. De
lijst groepeert open items dan automatisch per winkel, zodat je overzichtelijk
per winkel kunt afvinken. Gebruik je geen winkels, dan blijft de lijst gewoon
plat zoals altijd.

De app **onthoudt welke winkel bij welke itemnaam hoort**: typ je een item
dat je eerder al een winkel gaf (bv. "Melk"), dan staat die winkel er meteen
bij — ook als het oude item allang afgevinkt en opgeruimd is. Je hoeft de
winkel dus alleen de eerste keer te kiezen; klopt de suggestie een keer niet,
dan kies je gewoon een andere en onthoudt de app voortaan die.

Net als sjablonen is dit geen apart HA-concept — welke winkels er per lijst
bestaan staat in de eigen opslag van de add-on. De koppeling van een *item*
aan een winkel staat wél gewoon in Home Assistant zelf (in het
omschrijving-veld van het item, als eerste regel met een 🏪-icoontje ervoor),
dus die blijft ook zichtbaar en bruikbaar als je het lijstje via de HA-app of
Assist bekijkt.

## Voorspellende suggesties bij het toevoegen van een item

Terwijl je een itemnaam typt, toont de app suggesties op basis van wat er in
dat lijstje ooit eerder is getypt — ook items die inmiddels afgevinkt en
opgeruimd zijn. Tik of klik een suggestie aan, of selecteer 'm met de
pijltjestoetsen + Tab/Enter; staat er bij die naam een winkel onthouden (zie
hierboven), dan wordt die meteen ingevuld.

Suggesties werken voor iedereen die deze add-on gebruikt, niet alleen op het
toestel waarmee een item ooit is getypt: wat je typt wordt — net als de
winkel-koppeling hierboven — gedeeld opgeslagen in de eigen opslag van de
add-on, los van Home Assistant. Elk toestel houdt daarnaast ook een eigen,
lokale kopie bij, zodat suggesties direct werken, ook offline en vóórdat de
gedeelde lijst voor het eerst is opgehaald.

## Offline gebruik & synchronisatie

De app is *local-first*: eenmaal geopend (via de directe poort-3100-route,
niet ingress) staat de volledige inhoud van je lijstjes lokaal op het
toestel. Vanaf dat moment werkt alles zonder netwerk: een lijstje openen,
een item afvinken of toevoegen — allemaal lokaal, direct zichtbaar. Elke
wijziging komt in een lokale wachtrij en wordt naar Home Assistant gestuurd
zodra er weer verbinding is (idempotent, dus een herhaalde poging na een
onderbroken verbinding veroorzaakt geen dubbele items). Handig voor de
supermarkt zonder bereik: je boodschappenlijst blijft gewoon bruikbaar.

**Bewuste grens:** de eerste keer op een toestel moet online zijn (de app
moet de inhoud ergens vandaan halen); daarna werkt dat toestel altijd
offline totdat er weer verbinding is om te synchroniseren.

**Verversen terwijl de app niet open staat.** Een webapp kan normaal alleen
data ophalen terwijl 'ie open is. Met **meldingen aangezet** (zie hieronder)
gebeurt dat ook zonder: elke keer dat de add-on op de achtergrond een
wijziging in Home Assistant detecteert en een pushmelding stuurt, ververst
de service worker op je toestel tegelijk ook stilletjes de offline-kopie —
nog vóórdat je de melding aantikt of de app opent. Kom je later zonder
bereik in de winkel en open je de app, dan staat de nieuwste stand er dus al
in, ook al heb je de app zelf niet geopend sinds de wijziging. Zonder
meldingen aan blijft de offline-kopie op de stand van de laatste keer dat je
de app zelf open had staan.

**Bijwerken naar een nieuwe versie van de app zelf.** Een webapp op je
beginscherm wordt bij het openen meestal *hervat* in plaats van opnieuw
geladen. Er is dan geen navigatie, dus de browser merkt uit zichzelf niet dat
er een nieuwe versie klaarstaat — en zonder adresbalk kun je ook niet even
verversen. Daarom controleert de app dat nu zelf elke keer dat hij in beeld
komt. Staat er een nieuwe versie klaar, dan wordt die pas doorgevoerd op het
moment dat je de app wegklikt — ongezien, zodat je nooit een verversing in
beeld krijgt. De volgende keer dat je 'm opent draait de nieuwe versie. Al je
lijstjes en wachtende wijzigingen staan lokaal opgeslagen en blijven daarbij
gewoon staan.

## Pushmeldingen bij wijzigingen vanuit Home Assistant

Een wijziging die rechtstreeks in Home Assistant wordt gemaakt — via het
dashboard, Assist/voice, of een automatisering — komt ook als pushmelding
binnen op je gekoppelde toestellen, **zonder dat je de app hoeft te
openen**. De add-on luistert hiervoor op de achtergrond mee via Home
Assistants WebSocket-API (near-instant); lukt die verbinding niet (bv. een
oudere HA-versie of een netwerkbeperking), dan valt de add-on automatisch
terug op periodiek controleren (elke 20 seconden, zolang de add-on draait).
In beide gevallen krijg je een melding met de lijstnaam en wat er veranderd
is; een tik op de melding opent de app direct op dat lijstje. Het toestel
waarop de wijziging zelf gemaakt is, krijgt daar geen dubbele melding over.

Je krijgt hooguit **één melding per lijstje**, ook als je in één keer een hele
boodschappenlijst vult. Zodra een reeks wijzigingen begint gaat er meteen een
melding uit (zodat een losse wijziging niet onnodig blijft liggen); loopt die
reeks door, dan wordt er alleen nog opgeteld, en zodra het rustig is vervangt
de eindstand ("20 toegevoegd") stilletjes die eerste melding in plaats van er
een nieuwe naast te zetten.

Dit is meteen ook de enige manier waarop een webapp data mag ophalen
terwijl hij niet open staat: elke pushmelding is voor de service worker op
je toestel de kans om de offline-kopie op de achtergrond te verversen (zie
"Verversen terwijl de app niet open staat" hierboven). Meldingen aanzetten
is dus niet alleen handig, maar de manier waarop de app up-to-date blijft
zonder dat je 'm zelf hoeft te openen.

Zet dit aan via de knop **"Meldingen aanzetten"** boven aan het
lijstjes-overzicht (alleen zichtbaar op de directe poort-3100-route, niet in
het ingress-paneel). Je browser vraagt daarna eenmalig om toestemming.

- Op iPhone/iPad werkt dit alleen vanuit de **geïnstalleerde app**
  (Safari → Delen → "Zet op beginscherm", iOS 16.4 of nieuwer) — precies
  dezelfde beperking als bij de dagelijkse herinnering van Russisch Leren.
- Vereist een `https://`-verbinding buiten je eigen netwerk (net als de
  service worker) — binnen je eigen wifi werkt `http://` ook.
- Zet je browser-meldingen voor deze site later uit, dan stopt de app
  vanzelf met pushen naar dat toestel (de browser meldt dat aan de add-on).

## Integratie-API (voor andere toepassingen)

Een andere toepassing van jezelf (bijvoorbeeld een receptenbibliotheek met
een knop "Naar lijstje") kan via een kleine API items op een lijstje zetten.
De add-on past daarbij dezelfde notatie toe als elders in de app
("Varkensschouder (2,4 kg)"), zet de onthouden winkel erbij en voegt een
product dat al open op de lijst staat niet nogmaals toe. Standaard staat de
API **uit**.

**Aanzetten**

1. Maak een lang, willekeurig token aan, bijvoorbeeld met
   `openssl rand -hex 32`.
2. Home Assistant → **Instellingen → Add-ons → Lijstjes → Configuratie** →
   vul het bij **integration_token** in en sla op. De add-on herstart.
3. Geef hetzelfde token aan de andere toepassing. Die stuurt het mee als
   header `Authorization: Bearer <token>`.

Leeg je het veld weer, dan staat de API uit (alle adressen geven 404). Een
nieuw token invullen maakt het oude meteen ongeldig.

**Eindpunten** (op poort 3100, bv. `http://<ip-van-home-assistant>:3100`)

- `GET /api/integration/v1/lists` — de to-do-lijsten:
  `[{ "entity_id": "todo.boodschappen", "name": "Boodschappen", "open_count": 14 }]`
- `POST /api/integration/v1/items` — items toevoegen:

  ```json
  {
    "list": "todo.boodschappen",
    "source": "Pulled pork",
    "items": [ { "name": "varkensschouder", "quantity": 2.4, "unit": "kg" }, { "name": "zout" } ]
  }
  ```

  Per item mag ook `"product_id"` mee (zie hieronder).

  Antwoord: `{ "list": …, "added": [...], "reopened": [...], "skipped": [{ "name": …, "existing": … }], "stores": { "<item>": "<winkel>" }, "matches": { "<item>": { "product_id", "store" } } }`.
  `stores` noemt per toegevoegd of heropend item de winkel die erbij is
  gezet (items zonder winkel staan er niet in); `matches` ook het product.
  Staat het product al open op de lijst, dan komt het in `skipped`; staat het
  afgevinkt op de lijst, dan wordt het met de nieuwe hoeveelheid teruggezet
  (`reopened`). Met een header `Idempotency-Key` geeft hetzelfde verzoek
  binnen 10 minuten hetzelfde antwoord zonder iets dubbel toe te voegen.
  Fouten: `400` met het foute veld, `401` bij een ontbrekend of verkeerd
  token, `429` bij meer dan 30 verzoeken per minuut, `502` als Home
  Assistant niet bereikbaar is (wat al wel was toegevoegd staat dan in
  `added`).

**Productcatalogus.** Lijstjes houdt per lijst een catalogus van producten
bij: elke keer dat je in de app een winkel bij een item kiest, komt dat
product erin (of krijgt het bestaande product de nieuwe winkel). Een product
heeft een vaste `id`, een vaste `name` zonder hoeveelheid ("Wortel 3" wordt
"Wortel"), `aliases` (andere namen voor hetzelfde product), een `store` en
een `pack` (koopeenheid, bv. `{ "quantity": 1, "unit": "fles" }`, of `null`).
Aliassen groeien vanzelf: typ je in de app een variant van een bestaand
product ("kwark?" naast "Kwark"), of kiest het dashboard een product voor een
receptnaam (`product_id`), dan komt die naam er als alias bij.

- `GET /api/integration/v1/products` (optioneel `?list=todo.boodschappen`):

  ```json
  { "version": "3f9c0a1b2d4e5f60",
    "products": [ { "id": "…", "name": "Kastanjechampignons", "aliases": ["Paddenstoelen"],
                    "store": "Nettorama", "pack": null, "list": "todo.boodschappen" } ] }
  ```

  Maximaal 5000 producten (anders ook `"truncated": true`). De `version`
  staat ook in de `ETag`-header; stuur die mee als `If-None-Match` en je
  krijgt `304` zolang er niets veranderd is.

- `GET /api/integration/v1/export`: alle gegevens in één keer (lijsten en
  items uit Home Assistant, winkels, sjablonen, instellingen, volgorde,
  productcatalogus en geschiedenis), alleen lezen. Bedoeld voor de eenmalige
  overstap naar het dashboard; geheimen (koppel-token, sessiesleutel,
  pushsleutels) zitten er niet in. `502 ha_error` als Home Assistant niet
  antwoordt.

**Welk product en welke winkel krijgt een item?**

- Met `product_id`: de vaste naam en de winkel van dat product. Een
  onbekend `product_id` geeft `400`.
- Zonder: de add-on zoekt de naam op in de catalogus van die lijst. Bij het
  vergelijken tellen hoofdletters, accenten, hoeveelheden en bijvoeglijke
  woorden ("verse", "stevige droge", "koude", "fijne") niet mee, en
  enkelvoud is gelijk aan meervoud. Volgorde: exacte naam, exacte alias, en
  dan het kernwoord ("Kastanjechampignons" vindt "Champignons"; "Rode
  wijnazijn" vindt "Rode wijn" niet). Vindt een stap meer dan één product,
  dan is er geen match.
- De winkel van een gevonden product wint altijd. Geen product (of een
  product zonder winkel): kip en ander gevogelte naar **Saleh**, ander
  vlees en vleeswaren naar de **Slager**, al het andere naar **Nettorama**.
  Dat werkt alleen als die winkel op die lijst bestaat (hoofdletters maken
  niet uit); anders blijft de omschrijving leeg.
- Een heropend item houdt de winkel die het al had.

Het antwoord van `POST /items` heeft per toegevoegd of heropend item ook
`matches: { "<tekst op lijst>": { "product_id": "…" | null, "store": "…" | null } }`.

> **Let op:** wie het token heeft, kan op al je to-do-lijsten schrijven.
> Poort 3100 hoort alleen op je thuisnetwerk bereikbaar te zijn. Maak je de
> app via een tunnel of reverse proxy (bv. Cloudflare Tunnel) van buitenaf
> bereikbaar, dan is ook deze API van buitenaf bereikbaar: blokkeer daar dan
> het pad `/api/integration/` of laat de API uit staan.

## Installeren als app op iPhone/iPad

Net als andere PWA's: open de directe URL (poort 3100, niet het
ingress-paneel) in **Safari**, tik op het deelicoon → **"Zet op
beginscherm"**. Voor volledige service-worker-ondersteuning (offline-caching
van de app zelf) is een `https://`-verbinding nodig — zie de sectie
"Bereikbaar maken van buiten je netwerk" in de hoofd-README voor een
Cloudflare Tunnel-voorbeeld.

## Data

De koppeling met je Home Assistant-instantie (server-side) staat in de
persistente opslag van deze add-on (`/data`) en blijft dus behouden bij
herstarts en updates. Je lijstjes zelf staan niet dubbel opgeslagen op de
server — Home Assistant blijft de enige bron van waarheid; de add-on is een
dunne, offline-vriendelijke laag ervoorheen.
