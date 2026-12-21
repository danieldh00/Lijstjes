# Overdrachtsdossier: Lijstjes onderbrengen in het dashboard

Status: onderzoek en documentatie. Er is niets gebouwd en niets aan productiecode gewijzigd.
Peildatum: 21-12-2026. Basis: branch `develop` van deze repo (add-on 0.14.0), plus PR #6 en #7
(winkel-matching en productcatalogus). Die zijn op 21-12-2026 naar `develop` gemerged, maar nog niet
uitgerold naar `master`. Waar dit dossier gedrag uit die PR's beschrijft staat "PR #7" erbij.

Doel: het dashboard (Laravel 13 JSON-API + Vue 3 SPA + PWA, PostgreSQL) moet Lijstjes kunnen vervangen
met **volledige featurepariteit**. Dit dossier beschrijft wat er is, hoe het zich gedraagt, waar dat in de
code staat en hoe je het test. Onzekerheid staat er als **Onzeker** bij; wat alleen Daniël kan beantwoorden
staat als **Vraag Daniël**.

Er staan bewust geen geheimen, tokens, hostnamen, IP-adressen of persoonlijke gegevens in dit document.
De screenshots in `docs/overdracht/` zijn gemaakt met nepdata (zie §10).

---

## 0. In het kort: wat dit dossier zegt

1. Lijstjes is een **offline-first** PWA. Je kunt in een winkel zonder bereik afvinken en toevoegen.
   Wijzigingen staan in een outbox in `localStorage` en gaan later idempotent naar de server.
2. **Home Assistant is nu de enige bron van waarheid** voor lijsten en items (HA's `todo`-domein,
   `local_todo`-integraties). De add-on bewaart zelf alleen app-eigen extra's: winkels, sjablonen,
   instellingen per lijst, volgorde, het winkelgeheugen of de productcatalogus, en de itemgeschiedenis.
3. Het dashboard botst op **drie punten** met de huidige Lijstjes-aanpak. Die moeten eerst besloten
   worden, voordat er iets gebouwd wordt:
   - **Offline schrijven.** ADR 0053 van het dashboard zegt: "Schrijven staat offline uit en wordt nooit in
     een wachtrij gezet". Lijstjes draait juist om offline schrijven. Pariteit vraagt een nieuwe ADR met een
     idempotente outbox voor dit onderdeel (§4).
   - **Geen egress vanuit de app-container.** Volgens ADR 0063 mag alleen de queue-worker naar buiten.
     Blijft HA (tijdelijk) de bron, dan loopt elke sync via de worker. Dat geeft latency en complexiteit
     (§7, §9).
   - **Andere consumenten van de HA-lijsten.** Het HA-dashboard "todo-lijsten" toont alle vier de lijsten.
     De HA-app en Assist kunnen ze ook bewerken. Verhuist de data naar Postgres, dan zien die consumenten
     niets meer (§2). **Vraag Daniël** of dat mag.
4. De bedrijfsregels staan in §8, met de test die elke regel bewaakt. Een flink deel van de frontendregels
   heeft **geen** geautomatiseerde test. Die staan als gat gemarkeerd.

---

## 1. Wat de app doet: features

Gebruiksfrequentie meet de app niet zelf; er is geen analytics. Wat hieronder staat over gebruik komt uit
de huidige inhoud van de HA-lijsten en de add-on-log van december 2026. Voor de rest: **Vraag Daniël**.

| # | Feature | Wat het doet | Code | Gebruik (waargenomen) |
|---|---|---|---|---|
| F1 | Overzicht van lijstjes | Alle `todo.*`-entiteiten, met icoon (afgeleid van de naam), "X open · Y afgevinkt", omhoog/omlaag en verwijderen | `frontend/js/app.js` `renderOverview`, `bindListActions`, `moveList` | 4 lijsten: Boodschappen, To-do, Klussen, Inpaklijst |
| F2 | Lijstje aanmaken | Nieuw lijstje met icoonvoorbeeld tijdens het typen; werkt offline (tijdelijke id `local-list:…`) | `app.js` `renderOverview`; `storage.js` `addListLocal`; `backend/src/ha/lists.js` `createTodoList` | Zelden; **Vraag Daniël** |
| F3 | Lijstje hernoemen | Via de instellingen van de lijst; werkt offline; past in HA de titel én de entiteitsnaam aan | `app.js` `renderListSettings`; `storage.js` `renameListLocal`; `ha/lists.js` `renameTodoList`; `ha/websocket.js` | Zelden |
| F4 | Lijstje verwijderen | Bevestiging; verwijdert de `local_todo`-integratie en alle items in HA permanent | `app.js` `bindListActions`; `storage.js` `removeListLocal`; `ha/lists.js` `deleteTodoList` | Zelden |
| F5 | Volgorde van lijstjes | Omhoog/omlaag op het overzicht; gedeeld tussen toestellen | `app.js` `moveList`; `backend/src/listOrder.js`; `/api/list-order` | **Vraag Daniël** |
| F6 | Item toevoegen | Invoerveld met suggesties (F7) en optioneel een winkel (F9); werkt offline | `app.js` `renderListDetail`; `storage.js` `addItemLocal` | Dagelijks op Boodschappen (30 items, waarvan 15 open) |
| F7 | Voorspellende suggesties | Tijdens het typen max. 5 eerder gebruikte namen van díe lijst; pijltjes, Tab, Enter, Esc | `app.js` `bindItemNameSuggestions`; `storage.js` `getItemSuggestions`, `bumpItemHistory`; `backend/src/itemHistory.js` | **Vraag Daniël** |
| F8 | Afvinken / heropenen | Tik op het rondje; werkt offline | `app.js` `bindItemActions`; `storage.js` `updateItemLocal` | Dagelijks |
| F9 | Winkels per lijst | Winkels aanmaken/verwijderen (chips); item krijgt een winkel; open items gegroepeerd per winkel | `app.js` `renderStoreManagement`, `renderGroupedItems`; `backend/src/stores.js` | Aan op Boodschappen; winkels in gebruik: een supermarkt en een slager |
| F10 | Winkelsuggestie | Typ je een bekende naam, dan staat de winkel al goed | `app.js` `suggestStoreForItem`; `storage.js` `getItemStoreMemory`; `backend/src/itemStoreMemory.js` | Bij elk toegevoegd boodschappen-item |
| F11 | Item bewerken | Tekst, winkel, omschrijving en einddatum (alleen datum) | `app.js` `renderItemEdit` | **Vraag Daniël** |
| F12 | Item verwijderen | Bevestiging | `app.js` `bindItemActions`; `storage.js` `removeItemLocal` | |
| F13 | Item verplaatsen | Omhoog/omlaag binnen de lijst (HA `move_item`) | `storage.js` `moveItemLocal` | **Vraag Daniël** |
| F14 | Afgevinkt legen | "Legen" boven de sectie Afgevinkt, met bevestiging | `app.js` `renderListDetail`; `storage.js` `clearCompletedLocal` | Ja: 15 afgevinkte items staan nu op Boodschappen |
| F15 | Sjablonen | Benoemd setje items ("Pasta-avond"); één tik zet alles op de lijst, met winkelsuggestie | `app.js` `renderQuickAdd`, `renderTemplateChips`, `renderTemplateNew`; `backend/src/templates.js` | **Vraag Daniël** |
| F16 | Instellingen per lijst | Naam; Sjablonen aan/uit; Winkels aan/uit | `app.js` `renderListSettings`; `backend/src/listSettings.js` | Boodschappen: aan |
| F17 | Pushmeldingen | Melding als er in HA iets wijzigt dat niet door dit toestel kwam; ververst ook de offline-kopie | `backend/src/watcher.js`, `push.js`; `frontend/sw.js`; `frontend/js/push.js` | **Vraag Daniël** hoeveel toestellen |
| F18 | Koppelen / ontkoppelen | Toestel koppelen met een HA Long-Lived Access Token; ontkoppelen wist alle lokale data | `app.js` `renderPairing`, `renderSettings`; `backend/src/routes/auth.js` | Eenmalig per toestel |
| F19 | HA-zijpaneel (ingress) | Dezelfde app in HA's zijbalk, zonder koppelen; zonder tandwiel en pushbanner | `backend/src/middleware.js`; `app.js` (`viaIngress`) | **Vraag Daniël** |
| F20 | Integratie-API | Dashboard zet receptingrediënten op een lijst ("Naar lijstje") | `backend/src/routes/integration.js` | Ja: in de log stonden in december twee recepten (5 en 4 items) |
| F21 | Productcatalogus (PR #7) | Producten met aliassen, winkel en koopeenheid; `GET /v1/products`; `product_id`; matcher; standaardwinkels | `backend/src/productMatch.js`, `itemStoreMemory.js` (PR #7) | Nog niet uitgerold |
| F22 | Offline-statusbalk | Alleen zichtbaar bij offline, of bij een mislukte sync mét wachtende wijzigingen | `app.js` `renderStatus` | Altijd actief |
| F23 | Stille app-updates | Nieuwe versie wordt bij hervatten opgehaald en herlaadt pas als de app uit beeld is | `app.js` (onderaan); `server.js` `/sw.js` | Altijd actief |

Wat de app **niet** kan (geen pariteit nodig, wel goed om te weten): geen tijd bij een einddatum invoeren,
geen slepen, geen vegen, geen zoeken over lijsten heen, geen gebruikers of rechten per lijst, geen
geschiedenis of ongedaan maken.

---

## 2. Home Assistant als bron van waarheid

### 2.1 Welke HA-API's worden gebruikt

Alle aanroepen lopen in de add-on via de REST-proxy van Supervisor met het Supervisor-token (`config.js`
`getOperatingCredential`). In de standalone modus loopt het rechtstreeks met een LLAT (Long-Lived Access
Token). Wrapper: `backend/src/ha/client.js` `haFetch`.

| Doel | HA-aanroep | Code |
|---|---|---|
| Lijsten + aantal open | `GET /api/states`, gefilterd op `todo.*`; `state` = aantal open, `friendly_name` = naam | `ha/todo.js` `listTodoLists` |
| Items van een lijst | `POST /api/services/todo/get_items?return_response` met `{entity_id}` | `ha/todo.js` `getItems` |
| Toevoegen | `todo.add_item` `{entity_id, item, description?, due_date?, due_datetime?}` | `ha/todo.js` `addItem` |
| Wijzigen | `todo.update_item` `{entity_id, item: uid, rename?, status?, description?, due_date?, due_datetime?}` | `ha/todo.js` `updateItem` |
| Verwijderen | `todo.remove_item` `{entity_id, item: [uid]}` | `ha/todo.js` `removeItem` |
| Verplaatsen | `todo.move_item` `{entity_id, uid, previous_uid?}` | `ha/todo.js` `moveItem` |
| Lijst aanmaken | Config-flow `local_todo`: `POST /api/config/config_entries/flow`, daarna de stap met de naam; dan max. 10× per 300 ms `/api/states` pollen tot de entiteit er is | `ha/lists.js` `createTodoList`, `waitForListEntity` |
| Lijst verwijderen | `DELETE /api/config/config_entries/entry/{entry_id}` (config entry gezocht op titel = `friendly_name`) | `ha/lists.js` `deleteTodoList`, `findListEntry` |
| Lijst hernoemen | WebSocket: `config_entries/update` (titel) + `config/entity_registry/update` (naam) | `ha/lists.js` `renameTodoList`; `ha/websocket.js` |
| Wijzigingen volgen | WebSocket `subscribe_events` `state_changed`, plus een poll van de volledige inhoud elke 20 s | `watcher.js` |
| Token van een toestel checken | `GET /api/` met de LLAT, tegen het interne HA-adres (niet de Supervisor-proxy, die relayt geen gebruikerstokens) | `ha/client.js` `validateToken`; `routes/auth.js` |

### 2.2 Velden van een HA-todo-item

HA geeft `asdict()`-velden terug, in snake_case (valkuil 9 in `CLAUDE.md`): `uid`, `summary`, `status`
(`needs_action` | `completed`), `description?`, `due?` (in `get_items`; de app gebruikt `due_date` en
`due_datetime` bij schrijven), en `completed?` (ISO-tijdstip, door HA gezet). Er zijn **geen** velden voor
hoeveelheid, winkel, product of positie. De volgorde is de volgorde in de array.

`supported_features` = 127 op alle vier de lijsten: aanmaken, verwijderen, wijzigen, verplaatsen,
einddatum, einddatum-tijd en omschrijving worden allemaal ondersteund.

### 2.3 Omschrijving als winkelveld

HA kent geen winkel. De app zet de winkel daarom als **eerste regel van `description`** met een vaste
prefix `🏪 ` (emoji + spatie). De rest van de omschrijving is de vrije notitie.

```
🏪 Supermarkt
kastanje als ze er zijn
```

- Lezen: `parseItemMeta` geeft `{store, note}`. Staat de prefix er niet, dan is alles notitie.
- Schrijven: `buildDescription(store, note)`. Zonder winkel en zonder notitie wordt het `''`.
- De code staat twee keer: `frontend/js/app.js` en `backend/src/itemMeta.js` (valkuil 18). Test:
  `test/node/integration-api.js` controleert dat de prefix gelijk is.
- Gevolg: in de HA-app en in Assist is de winkel gewoon tekst. Een winkelnaam is niet genormaliseerd: op
  de echte lijst staat zowel "slager" (klein) als een supermarkt met hoofdletter. De groepering in de app is
  hoofdlettergevoelig (§8 R5).

### 2.4 Andere consumenten van de todo-entiteiten

Op 21-12-2026 nagelopen via de HA-API:

| Consument | Gevonden | Gevolg bij verhuizen naar Postgres |
|---|---|---|
| Automations | Geen enkele automation verwijst naar `todo.*` | Geen |
| Scripts / scènes / helpers | Geen | Geen |
| Lovelace-dashboard `todo-lijsten` | Badges voor alle vier de lijsten + een `todo-list`-kaart per lijst (5 views) | Toont oude of lege lijsten. Weghalen, of de data terug naar HA spiegelen |
| HA-companion-app / HA-zijbalk "To-do-lijsten" | Altijd beschikbaar voor `todo`-entiteiten | Idem |
| Assist / spraak ("zet melk op boodschappen") | **Onzeker**: niet nagekeken of de entiteiten aan Assist zijn blootgesteld. De code verwijst ernaar (`storage.js` `recordItemHistoryFromSnapshot`: "items die via Assist/voice … zijn toegevoegd") | Stopt met werken. **Vraag Daniël** of dit gebruikt wordt |
| Lijstjes-ingress-paneel | Ja (F19) | Vervalt |
| Dashboard-integratie (ADR 0063) | `POST /api/integration/v1/items` en `GET /v1/lists` | Wordt in-process (§7) |

Andere HA-installaties (bijvoorbeeld een tweede HA) zijn hier niet bekeken; Lijstjes praat alleen met de
eigen HA.

---

## 3. Datamodel

### 3.1 Alle opgeslagen toestand

**A. In Home Assistant** (via `local_todo`, opslag in HA zelf: één `.ics`-bestand per lijst onder HA's
`.storage`; **Onzeker**: exact pad niet gecontroleerd).

| Wat | Schema | Volume (21-12-2026) | Schrijffrequentie |
|---|---|---|---|
| Lijsten | `local_todo` config entry (titel) + `todo.<slug>`-entiteit (`friendly_name`) | 4 | Zelden |
| Items | zie §2.2 | Boodschappen 30 (15 open), To-do 6 open, Klussen 2 open, Inpaklijst 0 open. Afgevinkte items blijven staan tot "Legen" | Boodschappen: tientallen per week; de rest: **Vraag Daniël** |

Echt voorbeeld (Boodschappen, item uit de integratie-API, uid weggelaten):

```json
{ "summary": "Kastanjechampignons (150 g)", "status": "needs_action", "description": "🏪 <supermarkt>" }
```

**B. In `/data` van de add-on** (JSON-bestanden, mode 0600). Het volume op de echte installatie is van
hieruit niet te zien: draai daarvoor het exportscript (§9). Bij elk bestand staat een synthetisch voorbeeld.

| Bestand | Schema | Voorbeeld | Schrijfmoment |
|---|---|---|---|
| `stores.json` | `[{id: uuid, name, entity_id, createdAt: ISO}]` | `{"id":"…","name":"Slager","entity_id":"todo.boodschappen","createdAt":"2026-06-01T10:00:00Z"}` | Bij winkel toevoegen/verwijderen |
| `templates.json` | `[{id: uuid, name, entity_id, items: string[], createdAt}]` | `{"name":"Pasta-avond","items":["Spaghetti","Gehakt","Tomatenblokjes","Ui"]}` | Bij sjabloon toevoegen/verwijderen |
| `list-settings.json` | `{[entity_id]: {templatesEnabled: bool, storesEnabled: bool}}` | `{"todo.boodschappen":{"templatesEnabled":true,"storesEnabled":true}}` | Bij opslaan lijstinstellingen |
| `list-order.json` | `string[]` (entity_ids) | `["todo.boodschappen","todo.to_do"]` | Bij omhoog/omlaag |
| `item-store-memory.json` (develop) | `[{entity_id, itemKey (trim+lowercase), store, updatedAt}]` | `{"entity_id":"todo.boodschappen","itemKey":"wortel 3","store":"Supermarkt"}` | Bij elk item met winkel (toevoegen of bewerken) |
| `item-store-memory.json` (PR #7) | `[{id, entity_id, name, itemKey, aliases: string[], store, pack, updatedAt}]`; oude regels worden bij lezen gemigreerd en varianten samengevoegd | `{"name":"Wortel","aliases":["wortel 3","winterpeen"],"store":"Supermarkt","pack":null}` | Idem, plus een alias bij `product_id` via de integratie-API |
| `item-history.json` | `[{entity_id, itemKey, summary, count, lastUsed: epoch-ms}]` | `{"itemKey":"melk","summary":"Melk","count":12,"lastUsed":1766300000000}` | Bij elk toegevoegd item (app; niet via de integratie-API) |
| `vapid.json` | `{publicKey, privateKey}` | **geheim** | Eén keer (eerste start) |
| `push-subscriptions.json` | `[{deviceId: sessie-cookie, subscription: {endpoint, keys}, createdAt}]` | **geheim/toestelgebonden** | Bij meldingen aanzetten en bij elke start van de app (stil opnieuw abonneren) |
| `session-secret.txt` | hex, 32 bytes | **geheim** | Eén keer |
| `revoked-sessions.json` | `string[]`, max. 500 | **geheim** | Bij ontkoppelen |
| `pairing.json` | `{ha_url, ha_token}` (alleen standalone) | **geheim** | Bij eerste koppeling |
| `options.json` | add-on-opties van Supervisor: `public_url?` (**ongebruikt** in de code), `integration_token?` | **geheim** | Door Supervisor |

**C. In het geheugen van het serverproces** (gaat verloren bij een herstart):

| Wat | Waar | Inhoud / limiet |
|---|---|---|
| Verwerkte sync-mutaties | `routes/sync.js` `processedMutations` | `clientMutationId → resultaat`, laatste 500 |
| Recente actoren | `recentActors.js` | `deviceId → tijdstip`, 25 s |
| Idempotentie integratie-API | `routes/integration.js` | `Idempotency-Key → promise`, 10 min, alleen 200 |
| Watcher-basis en bursts | `watcher.js` `lastKnown`, `bursts` | Vorige snapshot + lopende meldingreeks per lijst |
| Rate limiters | `rateLimit.js` | Tellers per sleutel |

**D. Per toestel in de browser** (`localStorage`, prefix `lijstjes:`, en de Cache API)

| Sleutel | Inhoud |
|---|---|
| `snapshot` | `{lists:[{entity_id,name,count,pending?}], items:{entity_id:[item…]}, syncedAt}`; lokale items hebben `uid`/`clientItemId` = `local:<uuid>` en `pending: true` |
| `outbox` | `[mutatie]` (§4.2) |
| `templates`, `stores`, `list-settings`, `list-order`, `item-stores`, `item-history-remote` | Caches van B |
| `item-history` | Lokale geschiedenis per toestel: `{[entity_id]: {[key]: {summary, count, lastUsed, seenUids[≤50]}}}` |
| Cache `lijstjes-data-v1` → `/__offline-snapshot__` | Snapshot die de service worker bij een push ophaalde |
| Cache `lijstjes-shell-<hash>` | App-shell |

### 3.2 Voorstel Postgres-schema

Uitgangspunten, in lijn met het dashboard: `uuid` als primaire sleutel (het dashboard gebruikt
`Str::uuid7()`), `timestamptz` in UTC, `deleted_at` alleen waar herstel zinvol is, en een eigenaar of
huishouden als scope. Over die scope: recepten en wijnen zijn per account (ADR 0069), maar Lijstjes kent
geen gebruikers. Alle gekoppelde toestellen zien alles.

**Advies hoeveelheden:** sla de tekst zoals getypt op als waarheid (`name`). Zet daarnaast optioneel
gestructureerde velden `quantity numeric(12,3)` + `unit text` als ze bekend zijn (integratie-API, recepten).
Reden: de echte data is vrije tekst ("Wortel 3", "500 ml slagroom", "3 tomaten", "Kwark?") en laat zich niet
betrouwbaar parsen. Weergave blijft "Naam (2,4 kg)" met decimale komma en breuken ¼ ½ ¾ ⅓ ⅔ als tekst
`1/4` (`backend/src/format.js`). Gebruik geen `float` voor hoeveelheden.

```sql
-- Scope: één huishouden. Vraag Daniël: per account (zoals recepten) of gedeeld?
create table shopping_lists (
  id               uuid primary key,
  name             text not null,
  position         integer not null default 0,          -- list-order.json
  templates_enabled boolean not null default false,     -- list-settings.json
  stores_enabled   boolean not null default false,
  ha_entity_id     text unique,                         -- alleen voor migratie/brug, bv. 'todo.boodschappen'
  created_at timestamptz not null, updated_at timestamptz not null, deleted_at timestamptz
);

create table shopping_stores (
  id uuid primary key,
  list_id uuid not null references shopping_lists on delete cascade,
  name text not null,
  position integer not null default 0,                  -- volgorde = volgorde van de groepen
  created_at timestamptz not null
);
create unique index on shopping_stores (list_id, lower(name));  -- let op: nu bestaan "slager" en "Slager" naast elkaar mogelijk

create table shopping_products (                         -- catalogus (PR #7)
  id uuid primary key,
  list_id uuid not null references shopping_lists on delete cascade,
  name text not null,                                    -- vaste weergavenaam
  name_key text not null,                                -- genormaliseerd (zie productMatch.js)
  store_id uuid references shopping_stores on delete set null,
  store_name text,                                       -- winkelnaam als tekst: geheugen kan naar een verwijderde winkel wijzen
  pack text,                                             -- koopeenheid, vrije tekst ("1 l", "750 ml")
  updated_at timestamptz not null,
  unique (list_id, name_key)
);
create table shopping_product_aliases (
  product_id uuid not null references shopping_products on delete cascade,
  alias text not null, alias_key text not null,
  primary key (product_id, alias_key)
);

create table shopping_items (
  id uuid primary key,                                   -- = clientItemId van het toestel (zie §4): geen uid-resolutie nodig
  list_id uuid not null references shopping_lists on delete cascade,
  name text not null,                                    -- zoals getypt, incl. hoeveelheid
  quantity numeric(12,3), unit text,                     -- optioneel, alleen als bekend
  note text not null default '',                         -- vrije omschrijving (zonder winkelregel)
  store_id uuid references shopping_stores on delete set null,
  store_name text,                                       -- bewaren: item houdt label van verwijderde winkel (R5)
  product_id uuid references shopping_products on delete set null,
  status text not null check (status in ('open','done')),
  position numeric not null,                             -- fractioneel: verplaatsen zonder alles te hernummeren
  due_date date, due_at timestamptz,                     -- HA kent beide
  completed_at timestamptz,
  source text,                                           -- 'app', 'recept:<naam>', ...
  ha_uid text,                                           -- migratie/brug
  version integer not null default 1,                    -- optimistische concurrency (§4.4)
  created_at timestamptz not null, updated_at timestamptz not null
);
create index on shopping_items (list_id, status, position);

create table shopping_templates (
  id uuid primary key, list_id uuid not null references shopping_lists on delete cascade,
  name text not null, created_at timestamptz not null
);
create table shopping_template_items (
  template_id uuid not null references shopping_templates on delete cascade,
  position integer not null, name text not null, primary key (template_id, position)
);

create table shopping_item_history (                     -- gedeelde suggesties (item-history.json)
  list_id uuid not null references shopping_lists on delete cascade,
  item_key text not null, summary text not null,
  use_count integer not null, last_used_at timestamptz not null,
  primary key (list_id, item_key)
);

create table shopping_mutations (                        -- idempotentie, nu in-memory (500) -> persistent
  client_mutation_id uuid primary key,
  user_id uuid not null, result jsonb not null, created_at timestamptz not null
);                                                       -- opruimen na bv. 30 dagen
```

Push-abonnementen: hergebruik `push_subscriptions` van het dashboard (ADR 0053). Sessies, koppelen en
VAPID: vervallen, want het dashboard heeft eigen auth en een eigen VAPID-sleutel.

---

## 4. Offline, outbox en synchronisatie

### 4.1 Opbouw

- **Alles optimistisch lokaal** (`storage.js`): elke actie past eerst de `snapshot` aan, zet daarna een
  mutatie in de `outbox` en bewaart beide meteen in `localStorage`. Dan volgt `sync.mutateAndSync` →
  `scheduleFlush(400 ms)`.
- **Flush** (`sync.js` `flush`):
  - Offline: niets doen, status `offline`.
  - Outbox niet leeg: `POST /api/sync {mutations}`; de server voert de mutaties **sequentieel** uit en geeft
    `results` + een volledige nieuwe snapshot terug.
  - Outbox leeg: `GET /api/content`.
- **Triggers voor een flush:** elke 15 s, `online`, `visibilitychange→visible`, `pageshow`, `focus`, en 400 ms
  na elke lokale wijziging.
- **Niet-HA-data** (sjablonen, winkels, instellingen, volgorde, winkelgeheugen, itemgeschiedenis) gaat
  **niet** via de outbox:
  - Ophalen bij de start, daarna cachen.
  - Schrijven met een directe API-aanroep.
  - Winkelgeheugen en itemgeschiedenis: fire-and-forget; mislukt = genegeerd.
  - Winkel/sjabloon aanmaken en instellingen opslaan: werkt **niet offline** (alert met de fout).
  - Lijstvolgorde: lokaal meteen, op de server best effort.

### 4.2 Mutaties

| type | velden | server |
|---|---|---|
| `create_list` | `name`, `tempListId` | config-flow; antwoord `entity_id` (of `pending`) |
| `rename_list` | `entity_id`, `name` | WebSocket |
| `delete_list` | `entity_id` | config entry verwijderen |
| `add_item` | `entity_id`, `clientItemId`, `summary`, `description?`, `due_date?`, `due_datetime?` | `add_item`, daarna `get_items` en het **laatste** item met precies die `summary` is de uid |
| `update_item` | `entity_id`, `uid` of `clientItemId`, gewijzigde velden | `update_item` |
| `remove_item` | `entity_id`, `uid` of `clientItemId` | `remove_item` |
| `move_item` | `entity_id`, `uid` of `clientItemId`, `previous_uid` | `move_item` |

Elke mutatie heeft een `clientMutationId` (uuid). Bij een herhaling geeft de server het eerder opgeslagen
resultaat terug (in-memory, max. 500).

### 4.3 Verwerken van het antwoord (`storage.js` `applySyncResult`)

1. Alleen geslaagde mutaties verdwijnen uit de outbox. Een mislukte blijft staan voor de volgende poging, en
   de statusbalk toont "Synchroniseren mislukt — N wijzigingen wachten".
2. De serversnapshot wordt leidend, **behalve** voor:
   - lijsten met een `local-list:`-id die nog niet zijn opgelost;
   - items met een uid waarvoor nog een mutatie wacht (de lokale versie wint);
   - items met een `local:`-uid (nog nooit verzonden). Die worden achteraan toegevoegd.
3. Daarna wordt de itemgeschiedenis bijgewerkt uit de snapshot, ook voor items die van HA, Assist of andere
   toestellen komen.

### 4.4 Conflicten: twee telefoons tegelijk

Er is **geen conflictdetectie**: HA kent geen versies, dus de laatste schrijver wint per veld.

| Scenario | Wat er nu gebeurt |
|---|---|
| A en B vinken hetzelfde item af | Allebei `completed`; geen probleem |
| A vinkt af, B vinkt (offline) weer aan | Wie het laatst synct wint |
| A bewerkt de tekst, B de winkel | `update_item` stuurt `rename` **en** `description` mee bij een bewerking (het formulier stuurt alles). B overschrijft de tekst van A met de oude tekst als B later synct. **Dataverlies mogelijk** |
| A en B voegen allebei "Melk" toe | Twee items "Melk" (de app zelf ontdubbelt niet; alleen de integratie-API doet dat) |
| A verwijdert, B bewerkt hetzelfde item | B's `update_item` faalt bij HA, blijft in de outbox en blijft falen. **Onzeker**: geen uitweg in de code; zo'n mutatie blijft voor altijd staan en houdt de statusbalk rood |
| A verplaatst, B verplaatst | Laatste wint; `previous_uid` kan naar een verwijderd item wijzen → fout → blijft staan (zelfde probleem) |
| Lijst hernoemd op A, B stuurt mutaties naar de oude naam | Niets aan de hand: het `entity_id` blijft gelijk bij hernoemen |
| Lijst verwijderd op A, B heeft wachtende mutaties | Server weigert (onbekende lijst) → blijven staan (zelfde probleem) |

Voor het dashboard: `version` per item plus veldniveau-merge (alleen gewijzigde velden sturen; dat doet de
outbox nu al, behalve het bewerkformulier). Mutaties op verwijderde items moeten als "vervallen" eindigen,
niet als eeuwige fout.

### 4.5 Edge cases die al zijn opgelost (niet opnieuw ontdekken)

| # | Geval | Oplossing | Waar |
|---|---|---|---|
| E1 | Een trage poll komt binnen ná een lokale wijziging en zet het item terug ("springt terug na opslaan") | Snapshot alleen overnemen als de outbox na de `await` nog leeg is | `sync.js` `flush`; valkuil 14 |
| E2 | Een mislukte mutatie verdween stil | Blijft in de outbox; de lokale versie wint | `applySyncResult` |
| E3 | Bewerken mislukte bij items zonder einddatum (HA 400) | Lege `due_date` weglaten | `ha/todo.js` `updateItem`; valkuil 15; `test/node/ha-todo-update-item.js` |
| E4 | Hernoemen van een lijst die nog niet in HA bestaat | Naam in de `create_list`-mutatie aanpassen | `renameListLocal` |
| E5 | Verwijderen van een lijst die nog niet in HA bestaat | Uit de outbox halen, niets naar HA | `removeListLocal` |
| E6 | Een item bewerken/afvinken/verwijderen vóór het naar HA is | Mutatie verwijst naar `clientItemId`; de server vertaalt dat binnen dezelfde batch naar de uid | `routes/sync.js` `resolveUid` |
| E7 | Elke 15 s volledig hertekenen (scroll weg, tekst weg) | Signature-vergelijking zonder `syncedAt`; scroll/focus/selectie bewaren | `app.js` `render`; valkuil 4; `test/browser/render.js` |
| E8 | Nooit online geweest + nu offline | Uitlegscherm in plaats van een lege app | `renderView` |
| E9 | Status-check faalt offline | Gekoppeld aannemen als er lokale inhoud is | `checkStatusAndStart` |
| E10 | Ontkoppelen zonder netwerk | Toch lokaal alles wissen | `renderSettings` |
| E11 | Oude outbox wordt na herkoppelen alsnog verstuurd | `clearAll` bij ontkoppelen | `storage.js` |
| E12 | Data verouderd als de app dicht stond | De service worker haalt bij elke push `/api/content` op; de app neemt dat over als het nieuwer is én de outbox leeg is | `sw.js` `refreshOfflineSnapshot`; `adoptBackgroundSnapshot` |
| E13 | iOS-PWA wordt hervat, niet herladen | `pageshow` + `focus` + `visibilitychange` triggeren sync en update-check | `sync.js` `init`; valkuil 6 |
| E14 | Een geïnstalleerde PWA bleef op een oude versie hangen | Cache-naam = hash van de app-shell; `/sw.js` no-store; navigatie netwerk-eerst; overige bestanden stale-while-revalidate | `server.js`; `sw.js`; valkuil 5 |
| E15 | Zichtbaar herladen na een update | Alleen herladen als `visibilityState === 'hidden'` | `app.js`; valkuil 7; `test/browser/pwa-update.js` |
| E16 | Synchroniseren-ruis in beeld | Statusbalk alleen bij offline of fout + wachtend | `renderStatus`; valkuil 8; `test/browser/status*.js` |
| E17 | Dubbel tellen in de suggesties door herhaalde polls | `seenUids` per item | `storage.js` `bumpItemHistory` |
| E18 | Eigen-toestel-suggestie telt dubbel (lokaal + server) | `max` in plaats van optellen | `getItemSuggestions` |
| E19 | `localStorage` vol / privévenster | Schrijffout negeren; de app werkt die sessie door | `writeJSON` |

### 4.6 Bekende zwakke plekken (voor het dashboard niet overnemen)

- **uid-resolutie op naam** na `add_item`: bij twee items met dezelfde naam kan de verkeerde uid gekozen
  worden. In het dashboard verdwijnt dit als het toestel de id zelf kiest (uuid) en de server die aanneemt.
- **Idempotentie in het geheugen:** herstart de add-on tussen verwerken en antwoorden, dan kan een
  herhaalde `add_item` een dubbel item geven. In Postgres: tabel `shopping_mutations`.
- **Eeuwig falende mutaties** (§4.4).
- Een sessie-cookie die server-side is ingetrokken geeft `401` op de API. De frontend toont dat niet als
  "opnieuw koppelen", alleen als een sync-fout (en alleen als er iets wacht). **Onzeker** of dat in de
  praktijk voorkomt.
- **Verloop van het HA-token:** in de add-on-modus rouleert Supervisor het eigen token zelf. In de
  standalone modus geeft een ingetrokken LLAT in `pairing.json` HA-401's, die als 401 naar de client gaan
  (`server.js`-errorhandler laat statussen <500 door). Er is geen herstelpad behalve `pairing.json` wissen.
  De sessie-cookie loopt na 365 dagen af. Dan volgt het koppelscherm, maar pas na een geslaagde status-check.

---

## 5. Watcher en pushmeldingen

- **Polling** (`watcher.js`): elke 20 s een volledige snapshot. Dat is `GET /states` + één `get_items` per
  lijst, dus nu 5 HA-aanroepen per 20 s, ook als niemand meldingen heeft. Het verschil met de vorige
  snapshot wordt per lijst geteld: `added`, `removed`, `completed`, `reopened`, `edited` (tekst, omschrijving
  of datum).
- **WebSocket** (latency-optimalisatie, geen vervanging):
  - `state_changed` op een `todo.*`-entiteit start een extra poll na 800 ms (debounce).
  - Herverbinden met backoff: 4, 8, 16, 32, 60 s.
  - `auth_invalid` → terugvallen op polling.
- **Melding** `{title: lijstnaam, body: "3 toegevoegd, 1 afgevinkt", entityId}`:
  - **Burst:** bij de eerste poll met wijzigingen gaat er meteen een melding uit. Daarna wordt er opgeteld
    tot een poll zonder wijzigingen; dan gaat de eindstand als tweede melding uit (alleen als die afwijkt).
  - In de service worker: `tag = entityId`, `renotify: false`. De tweede melding vervangt de eerste stil.
  - Test: `test/node/watcher-notifications.js`.
- **Uitsluiten van het eigen toestel:** een toestel dat via `/api/sync` iets wijzigde, krijgt 25 s geen
  meldingen (`recentActors.js`). Bijwerking: in die 25 s mist het óók meldingen over wijzigingen van ánderen.
  Ingress-gebruikers hebben geen `deviceId` en worden nooit uitgesloten (ze krijgen ook geen push).
- **Wijzigingen via de integratie-API** markeren geen actor, dus alle toestellen krijgen een melding.
- **Geen melding** voor een nieuwe lijst, en niet bij de eerste poll na een herstart (geen basis).
- **Abonnementen opruimen:** bij 401, 403, 404 en 410 van de pushdienst (valkuil 16). Andere fouten worden
  gelogd en blijven bestaan.
- **Klik op een melding:** opent of focust de app op `#/list/<entity_id>`.
- **Melding = offline-verversing:** bij elke push haalt de service worker `/api/content` op en zet die in
  de datacache (E12). Dat is de reden dat de banner zegt "zet meldingen aan om lijstjes ook op de
  achtergrond bij te werken".
- **VAPID:** de sleutel wordt bij de eerste start zelf gemaakt. Het subject is een vast, niet-persoonlijk
  mailto. Wordt `vapid.json` vervangen, dan zijn alle abonnementen ongeldig.

Dashboard: heeft eigen Web Push (ADR 0053, eigen RFC 8291-implementatie, `push_subscriptions`). Er is
nieuw nodig: de burst-logica, tag per lijst, uitsluiten van de actor (per abonnement of sessie in plaats
van per cookie) en het verversen van de offline-kopie in de service worker.

---

## 6. Toegang en authenticatie

| Pad | Hoe | Code | Test |
|---|---|---|---|
| HA-zijpaneel (ingress) | Vertrouwd als header `X-Ingress-Path` aanwezig is **en** het TCP-bronadres het vaste Supervisor-adres is. Beide, nooit los (valkuil 11) | `middleware.js` `requireAccess` | `backend/test/middleware.test.js` |
| Directe poort / PWA | Eenmalig koppelen met een HA-LLAT. Het token wordt alleen gevalideerd tegen HA, **niet** bewaard (behalve in standalone als operationele credential). Daarna een ondertekende cookie `lijstjes_session` (HMAC-SHA256, random 24 bytes, httpOnly, SameSite=Lax, 365 dagen) | `routes/auth.js`; `auth/session.js` | `backend/test/session.test.js` |
| Ontkoppelen | Cookie op de intrekkingslijst (max. 500, FIFO) | `auth/revocations.js` | `session.test.js` |
| Integratie-API | Bearer-token uit de add-on-optie `integration_token`, timing-safe vergelijking; leeg = 404 op alles | `routes/integration.js` | `test/node/integration-api.js` |
| Rate limits | API: 60 per 10 s per toestel/IP; koppelen: 10 per 5 min per IP; integratie: 30/min per IP | `rateLimit.js`; `server.js` | `backend/test/rateLimit.test.js` |

- **Geen gebruikers, geen rollen.** Elk gekoppeld toestel ziet en wijzigt alles. Er is geen audit-log.
- **Deelbehoefte:** de lijsten worden in één huishouden gedeeld; er zijn meerdere toestellen gekoppeld.
  **Vraag Daniël:**
  - Wie moeten er in het dashboard bij (owner + member, of ook een receptenaccount, ADR 0062)?
  - Mag een lid alle lijsten zien, of per lijst delen?
  - Moet de partner dan een dashboard-account krijgen?
- **Publieke bereikbaarheid:** de directe poort is via een tunnel publiek bereikbaar (valkuil 19; de
  integratie-API gaat mee). Achter de tunnel is het bron-IP altijd gelijk, dus elke rate limit per IP is één
  gedeelde emmer.

---

## 7. Integratie-API en het dashboard

### 7.1 Contract zoals gebouwd

Alle routes onder `/api/integration`, header `Authorization: Bearer <token>`. Fouten:
`{error, field?}`.

| Route | Request | Response |
|---|---|---|
| `GET /v1/lists` | – | `[{entity_id, name, open_count}]`; HA-fout → 502 `ha_error` |
| `POST /v1/items` | Header `Idempotency-Key?` (≤100 tekens). Body `{list: "todo.x", source?: ≤100, items: [1..100 × {name: 1..100 tekens, zonder < > of control chars; quantity?: number > 0; unit?: ≤20; product_id?: ≤100 (PR #7)}]}`, max. 64 kB | `{list, added: [tekst], reopened: [tekst], skipped: [{name, existing}], stores: {tekst: winkel}, matches: {tekst: {product_id, store}}}` (`matches` alleen PR #7) |
| `GET /v1/products` (PR #7) | `?list=todo.x` optioneel | `{version, products: [{id, name, aliases, store, pack, list}], truncated?}`; `ETag: "<version>"`, `If-None-Match` → 304; max. 5000 |

Gedrag van `POST /v1/items`:

1. **Valideren**, dan bestaat de lijst? Anders 400 met `field: "list"`. Een onbekend `product_id` geeft 400
   met `items[i].product_id` en er wordt niets toegevoegd.
2. **Tekst** = `"Naam (hoeveelheid eenheid)"`, bijvoorbeeld "Gehakt (500 g)" of "Rode peper (1/2 stuks)".
   Getal met decimale komma, breuken als `1/4`, `1/2`, `3/4`, `1/3`, `2/3`. Met `product_id` wordt de naam de
   vaste productnaam (PR #7).
3. **Ontdubbelen** op `productKey`: de tekst zonder het laatste "(…)", in kleine letters.
   - Staat het item al open → `skipped`.
   - Staat het afgevinkt → heropenen met de nieuwe tekst (`reopened`). Een bestaande winkel blijft; zonder
     winkel komt die van het product of de standaard erbij.
   - Ook binnen één verzoek wordt ontdubbeld.
4. **Winkel:**
   - develop: exact winkelgeheugen op naam.
   - PR #7: product (via `product_id` of matcher naam → alias → kernwoord; meerdere treffers = geen match),
     anders de standaard: gevogelte → Saleh, ander vlees → Slager, rest → Nettorama. De standaard alleen als
     die winkel op de lijst bestaat (hoofdletterongevoelig); anders geen winkel.
5. **Idempotency-Key:**
   - Gelijke sleutel binnen 10 min → hetzelfde antwoord, ook als het eerste verzoek nog loopt.
   - Alleen een 200 wordt bewaard.
6. **HA-fout halverwege** → 502 `ha_error` met wat tot dan gelukt was.
7. **Log:** één regel per verzoek: bron, lijst en aantallen.

### 7.2 Wat het dashboard er nu mee doet (Basisproject, alleen gelezen)

- **Bestanden:**
  - `backend/app/Domains/ShoppingList/*`: client, job, controller, connection, requests, routes.
  - `frontend/src/api/shoppingList.ts`.
  - `frontend/src/components/koppelingen/ShoppingListPanel.vue` (Instellingen → Koppelingen → Boodschappenlijst).
  - `frontend/src/pwa/components/ShoppingSheet.vue` ("Naar lijstje" op een recept).
  - ADR 0063 en `docs/features/shopping-list.md`.
- **Opslag:** adres + token versleuteld in `app_settings` (sleutel `shopping_list`). Alleen de laatste 4
  tekens gaan naar de browser.
- **Geen egress vanuit de app-container:**
  - `POST /api/shopping-list/lists|items` zet een `ShoppingListCallJob` in de queue (202 + token).
  - `GET /api/shopping-list/results/{token}` leest de uitkomst uit de cache (5 min).
  - De job doet 1 poging met timeout 40 s. HTTP: connect 5 s, totaal 15 s.
- **Alleen de eigenaar** mag dit. Adres of token wijzigen vraagt een wachtwoordbevestiging.
- **Verstuurt:**
  - `list`, `source`, en `items` met `{name, quantity, unit}`.
  - Een `Idempotency-Key`.
  - Hoeveelheden worden eerst omgerekend naar iets dat je koopt (`frontend/src/pwa/recipes/purchase.ts`):
    lepels → 1 fles/pot, breuken van stuks naar boven afgerond.
  - Basisvoorraad en "naar smaak" staan standaard uit.
- **Gebruikt van het antwoord:**
  - `added` / `reopened`: telt ze (array of int).
  - `skipped[].name`.
  - `stores`: telt per winkel.
- **Gebruikt niet:** `matches`, `product_id` en `/v1/products`. De PR #7-uitbreidingen zijn er nog niet in
  verwerkt.

### 7.3 Wat in-process kan worden

Komt Lijstjes in het dashboard, dan wordt de hele integratie een interne service-aanroep:

- **Vervalt:**
  - `ShoppingListClient`, `ShoppingListCallJob`, de cache-polling en `ShoppingListConnection`.
  - Het token, de koppelingsinstelling en de rate limit per IP.
  - Idempotentie via HTTP-header. Wel bewaren: een dubbele tik op "Naar lijstje" mag niet dubbel
    toevoegen.
- **Blijft als domeinlogica:**
  - notatie (`format.js`);
  - ontdubbelen/heropenen (§8 R26);
  - productmatch + standaardwinkels (PR #7);
  - de antwoordvorm voor het sheet (`added` / `reopened` / `skipped` / `stores` / `matches`).
- **Synchroon antwoord:** dat kan alleen als de data in Postgres staat. Blijft HA de bron, dan moet het nog
  steeds via de worker, want de app-container heeft geen egress.
- **De ingrediëntencatalogus-opdracht** (aparte opdracht, PR #7) past hierop:
  - `shopping_products` + `shopping_product_aliases` (§3.2) zijn de catalogus.
  - `product_id` wordt een echte foreign key.
  - `/v1/products` wordt een gewone dashboard-query, met ETag als je het nog cachet in de PWA.

---

## 8. Bedrijfsregels (met bewijs)

Legenda testkolom:

| Pad | Draaien met |
|---|---|
| `test/node/*`, `test/browser/*` | `node test/run.js` |
| `backend/test/*` | `cd lijstjes/backend && npm test` |

"**geen**" = alleen door code-inspectie vastgesteld. Dat zijn de regels waar het dashboard zelf een test
voor moet schrijven.

| # | Regel | Code | Test |
|---|---|---|---|
| R1 | Winkel = eerste regel van de omschrijving met prefix `🏪 `; rest = notitie; prefix in frontend en backend gelijk | `app.js` `parseItemMeta`/`buildDescription`; `itemMeta.js` | `test/node/integration-api.js` (prefix-gelijkheid) |
| R2 | Item zonder winkel en notitie → lege omschrijving; bij bewerken zonder winkelkeuze (winkels uit) blijft de bestaande winkel staan | `buildDescription`; `renderItemEdit` | geen |
| R3 | Lege einddatum wordt nooit naar HA gestuurd | `ha/todo.js` | `test/node/ha-todo-update-item.js` |
| R4 | Het bewerkformulier kent alleen een datum; opslaan van een item met `due_datetime` stuurt alleen `due_date` → **de tijd gaat verloren** (huidig gedrag, waarschijnlijk niet bedoeld: **Vraag Daniël**) | `renderItemEdit` | geen |
| R5 | Groeperen per winkel: open items, groepen in de volgorde van de winkellijst, dan winkels die niet (meer) bestaan maar nog op items staan, dan "Zonder winkel" als laatste; alleen items zonder winkel → platte lijst. Exacte (hoofdlettergevoelige) naamvergelijking. Afgevinkte items in één eigen sectie, niet gegroepeerd, mét winkellabel | `renderGroupedItems`, `renderItemList` | geen (screenshot 02) |
| R6 | Winkelsuggestie in de app: exact op genormaliseerde naam (trim + lowercase); eerst het onthouden geheugen, anders het laatste item met dezelfde naam op de lijst. Bewust niet fuzzy (valkuil 12) | `suggestStoreForItem` | geen |
| R7 | Winkel onthouden: bij toevoegen en bij bewerken met een winkel; de naam inclusief eventuele hoeveelheid is de sleutel (develop). PR #7 voegt varianten samen tot één product met aliassen | `sync.rememberItemStore`; `itemStoreMemory.js` | PR #7: `test/node/product-catalog.js` |
| R8 | Suggesties: eerst voorvoegsel-, dan deeltreffers; sortering op aantal, dan recentheid; max. 5; exact getypte naam niet tonen; lokaal + server samengevoegd met `max`. Toetsen ↓/↑ kiezen, Tab neemt (eerste of actieve) over, Enter alleen als er een actieve is, Esc sluit | `getItemSuggestions`; `bindItemNameSuggestions` | geen (screenshot 03) |
| R9 | Instellingen per lijst staan standaard uit; zonder expliciete instelling aan als er al sjablonen/winkels bestaan; opslaan vervangt beide velden (valkuil 13) | `listSettings.js` | geen |
| R10 | Lijstvolgorde: eerst de opgeslagen volgorde, onbekende lijsten achteraan in HA-volgorde | `getSortedLists` | geen |
| R11 | Icoon en kleur volgen de lijstnaam (trefwoordregels, MDI); valt terug op een kleur uit een hash van de naam | `icons.js` | `test/browser/icons.js` |
| R12 | Ondertitel: "Wordt aangemaakt…", "Leeg", "Alles afgevinkt", "N open · M afgevinkt", "N open" | `listSubtitle` | geen |
| R13 | Bevestigingen: lijst verwijderen (meldt permanent, ook in HA), item verwijderen, "Legen" (met aantal), winkel verwijderen (items houden het label), sjabloon verwijderen, ontkoppelen | `app.js` | `test/browser/clear-completed.js` (Legen) |
| R14 | Statusbalk alleen bij offline ("Offline — lokaal werken" / "… N wijzigingen wachten") of bij een fout met wachtende wijzigingen | `renderStatus` | `test/browser/status.js`, `status-error.js` |
| R15 | Geen hertekening zonder inhoudelijke wijziging; scroll, focus, selectie en getypte tekst blijven | `render` | `test/browser/render.js` |
| R16 | Nieuwe versie: controleren bij elke hervatting (drempel 3 s), herladen alleen als de app verborgen is | `app.js` onderaan | `test/browser/pwa-update.js` |
| R17 | Outbox: alleen geslaagde mutaties eruit; lokale versie van wachtende items wint; `local:`-items blijven | `applySyncResult` | geen (gat) |
| R18 | Snapshot pas overnemen als de outbox na de netwerkaanroep nog leeg is | `flush` | geen (gat) |
| R19 | Server accepteert alleen mutaties op bestaande `todo.*`-lijsten (behalve `create_list`) | `routes/sync.js` `isAllowedMutation` | `backend/test/sync.test.js` |
| R20 | Mutaties idempotent op `clientMutationId` (laatste 500, in het geheugen) | `routes/sync.js` | geen |
| R21 | Item-uid na toevoegen = laatste HA-item met exact dezelfde tekst | `routes/sync.js` | geen |
| R22 | Pushmelding per lijst, meteen + eindstand, tag per lijst | `watcher.js`; `sw.js` | `test/node/watcher-notifications.js` |
| R23 | Toestel dat net zelf wijzigde: 25 s geen meldingen | `recentActors.js` | geen |
| R24 | Kapotte abonnementen (401/403/404/410) worden verwijderd | `push.js` | geen |
| R25 | Ingress alleen met header én Supervisor-bronadres | `middleware.js` | `backend/test/middleware.test.js` |
| R26 | Integratie-API: notatie, ontdubbelen/heropenen op `productKey`, winkel, idempotentie, validatie, 404 zonder token, 401, 429, 502 met deelresultaat | `routes/integration.js` | `test/node/integration-api.js` |
| R27 | Productcatalogus: migratie oude regels, samenvoegen varianten, match naam→alias→kernwoord, dubbelzinnig = geen match, standaardwinkels, `product_id` → vaste naam + alias, ETag/304, max. 5000 | PR #7 `productMatch.js`, `itemStoreMemory.js` | PR #7 `test/node/product-catalog.js` |
| R28 | Nieuwe lijst: wachten tot de entiteit bestaat (10 × 300 ms), anders `pending`; tijdelijke lijst blijft zichtbaar als "Wordt aangemaakt…" | `ha/lists.js`; `applySyncResult` | geen |
| R29 | Hernoemen zet titel én entiteitsnaam (anders breekt verwijderen) | `ha/lists.js` | `test/browser/rename.js` (alleen frontend) |
| R30 | Ontkoppelen wist alle lokale gegevens, ook offline | `renderSettings`; `clearAll` | geen |
| R31 | Sjabloon toepassen: elk item met winkelsuggestie + geschiedenis-bump, alles in één flush | `renderTemplateChips` | geen |
| R32 | Sjabloon/winkel/lijstinstellingen opslaan werkt niet offline (melding), hernoemen wel | `app.js` | geen |
| R33 | Via ingress: geen tandwiel (geen ontkoppelen), geen pushbanner, `#/instellingen` → overzicht | `renderOverview`, `renderSettings`, `renderPushBanner` | geen |

---

## 9. Export, voorbeelddata, import en terugvalroute

### 9.1 Export

Script: [`docs/overdracht/export-lijstjes.js`](overdracht/export-lijstjes.js). Dit is documentatie: het
hoort niet bij de add-on. Het leest `/data` en HA (via het Supervisor-token in de container) en schrijft één
JSON naar stdout. Geheimen en toestelgebonden bestanden gaan er bewust niet in.

Stappen:

1. Op de HA-host (SSH-add-on met Docker-toegang of de host-shell): zoek de container met `docker ps`; de naam
   is `addon_<slug>_lijstjes`.
2. Kopieer het script erin:
   `docker cp docs/overdracht/export-lijstjes.js addon_<slug>_lijstjes:/tmp/`
3. Maak de volledige export (blijft privé):
   `docker exec addon_<slug>_lijstjes node /tmp/export-lijstjes.js > lijstjes-export.json`
4. Optioneel een geanonimiseerde versie:
   `… node /tmp/export-lijstjes.js --anoniem > voorbeelddata.json`
   Die heeft nieuwe uid's/id's, relatieve tijden, en geen notities. **Controleer item- en winkelnamen zelf**
   voor je die deelt.

Alternatief zonder shell: maak een HA-back-up van de add-on (bevat `/data`) en lees de JSON-bestanden daaruit.
**Onzeker**: niet geprobeerd.

Getest in dit onderzoek: `--zonder-ha` op een nep-`/data`, en de foutmelding zonder Supervisor-token. Tegen
de echte HA is het script **niet** gedraaid (geen toegang tot de container vanuit dit onderzoek).

### 9.2 Geanonimiseerde dataset

- **Pad:** `/mnt/project-files/lijstjes/voorbeelddata.json`.
- **Formaat:** synthetisch, in het formaat van de export: 53 items over 4 lijsten, 3 winkels, 3 sjablonen,
  12 catalogusproducten (PR #7-formaat), itemgeschiedenis en lijstinstellingen.
- **Inhoud:** de namen lijken op echt gebruik, maar uid's, id's, tijden en de winkelnamen zijn verzonnen of
  vervangen. Geen toestel-, token- of push-gegevens.

### 9.3 Eenmalige import in het dashboard (voorstel)

Idempotent te maken met `ha_entity_id`/`ha_uid` als natuurlijke sleutel. Zo kun je de import herhalen tot de
omschakeling.

1. **Lijsten** → `shopping_lists`.
   - `position` uit `listOrder`.
   - Instellingen uit `listSettings`, met de auto-detect van R9 toegepast.
2. **Winkels** → `shopping_stores`.
   - `position` = volgorde in `stores.json`.
   - **Let op:** hoofdletterverschillen ("slager" / "Slager") eerst samenvoegen. **Vraag Daniël** welke
     schrijfwijze wint.
3. **Items** → `shopping_items`.
   - `name` = `summary`.
   - `store_name` = winkelregel uit de omschrijving; koppel `store_id` op naam (hoofdletterongevoelig).
   - `note` = de rest van de omschrijving.
   - `status`, `completed_at`, `due_*`.
   - `position` = index × 1000.
   - `ha_uid` = HA-uid.
   - Hoeveelheid alleen parsen als de tekst exact "Naam (getal eenheid)" is (integratie-items). Anders
     `quantity` leeg laten.
4. **Catalogus** → `shopping_products` + aliassen. Gebruik eerst de PR #7-migratie (lezen = migreren), zodat
   je het nieuwe formaat importeert.
5. **Sjablonen** en **itemgeschiedenis** → hun tabellen.
6. **Push:** niet importeren. Toestellen abonneren opnieuw in de dashboard-PWA.
7. **Controle:**
   - Aantallen per lijst en open/afgevinkt gelijk aan HA.
   - Steekproef op winkel en notitie.
   - Elke winkelnaam op een item bestaat als winkel, of staat bewust als `store_name` zonder `store_id`.

### 9.4 Terugvalroute: HA tijdelijk als bron

Optie "brug". Het dashboard leest en schrijft HA zoals de add-on nu doet, en bewaart in Postgres alleen de
app-eigen data (winkels, sjablonen, catalogus, geschiedenis, instellingen).

| | Brug (HA blijft bron) | Postgres is bron |
|---|---|---|
| HA-dashboard, Assist, HA-app | Blijven werken | Stoppen (tenzij je terug-spiegelt) |
| Egress | Alle sync via de queue-worker (ADR 0063); latency + polling per verzoek | Niet nodig |
| Offline-outbox | Nodig in de PWA, en de server vertaalt naar HA-services | Nodig in de PWA, de server schrijft Postgres |
| Conflicten | Zoals nu (§4.4) | Op te lossen met `version` |
| Watcher/push | Watcher moet in de worker draaien (WebSocket naar HA) | Push direct bij elke schrijfactie |
| Hoeveelheid/product/positie | Blijft in de omschrijvingshack | Echte kolommen |

Advies: de brug alleen als overgang, en de add-on parallel laten draaien tot de pariteitschecklist (§12)
groen is. Terug naar de add-on blijft dan altijd mogelijk, want HA blijft de bron. Pas daarna omschakelen
naar Postgres met de eenmalige import (§9.3). **Vraag Daniël**, zie open vragen.

---

## 10. UI: schermen, gebaren en toetsen

Screenshots (390 × 844, nepdata, geen backend) in `docs/overdracht/`:

| Bestand | Scherm |
|---|---|
| `01-overzicht.png` | Overzicht: lijstkaarten met icoon, ondertitel, ↑ ↓ ✕; invoer "Nieuw lijstje…"; tandwiel |
| `02-lijst-winkels-sjablonen.png` | Lijst met winkelchips, invoer + winkelkeuze, "Snel toevoegen" met sjablonen, groepen per winkel, "Afgevinkt" + "Legen" |
| `03-suggesties-tijdens-typen.png` | Suggestielijst onder het invoerveld |
| `04-item-bewerken.png` | Tekst, winkel, omschrijving, einddatum |
| `05-lijst-instellingen.png` | Naam, Sjablonen aan/uit, Winkels aan/uit |
| `06-nieuw-sjabloon.png` | Naam + items (één per regel) |
| `07-offline-statusbalk.png` | Grijze balk "Offline — lokaal werken" |
| `08-app-instellingen-ontkoppelen.png` | Toestel ontkoppelen |
| `09-koppelen.png` | Koppelen met een Long-Lived Access Token |
| `10-lijst-zonder-winkels.png` | Gewone lijst met einddatum |

Routes (hash-router): `#/`, `#/list/<id>`, `#/list/<id>/item/<uid>`, `#/list/<id>/settings`,
`#/list/<id>/new-template`, `#/instellingen`.

**Gebaren:** er zijn er geen. Alles is tikken: rondje = afvinken; tekst = bewerken; ↑/↓ = verplaatsen;
✕ = verwijderen met bevestiging. Geen vegen, geen slepen, geen lang indrukken. Bevestigingen zijn native
`confirm()`, en winkel toevoegen is native `prompt()`.

**Toetsenbord:**
- Enter verstuurt het toevoegformulier.
- In de suggesties: ↓ / ↑ / Tab / Enter / Esc (R8).
- Het invoerveld wordt meteen geleegd en houdt de focus, zodat je snel achter elkaar kunt typen.

**In de winkel:**
- Offline werkt alles behalve winkels/sjablonen beheren en instellingen opslaan.
- Afvinken springt niet terug (E1).
- Afgevinkte items blijven onderaan zichtbaar met hun winkel, tot "Legen". Zo zie je wat je al hebt.
- Groepen per winkel. Er is geen sortering op schap of looproute.

**Wat beter is dan HA's eigen todo-UI en moet blijven** (oordeel uit de code en commentaren; **Vraag
Daniël** om te bevestigen):

1. Echt offline, met onzichtbare sync.
2. Winkelgroepen + winkelsuggestie.
3. Voorspellende suggesties uit de hele geschiedenis.
4. Sjablonen.
5. Geen knipperen of herladen in beeld; scroll en tekst blijven.
6. Icoon per lijst.
7. Één melding per lijst in plaats van een stortvloed.
8. "Legen" in één tik.

---

## 11. Ops, afhankelijkheden en tests

- **Runtime:** Node 20 (`node:20-alpine`), één proces `node src/server.js`, poort 3100. Add-on-opties:
  `public_url` (in het schema, **niet gebruikt** in de code) en `integration_token`. Ingress aan, AppArmor-
  profiel (`apparmor.txt`), `homeassistant_api` + `hassio_api`, startup `application`, boot `auto`.
- **Afhankelijkheden (backend):** `express` 4, `cookie-parser`, `web-push`, `ws`. **Frontend:** geen
  (vanilla ES-modules, MDI-paden ingebakken in `icons.js`).
- **Achtergrondtaken:** watcher (poll 20 s + WebSocket), anders niets. Er zijn geen cron-taken en geen
  opruimtaak: afgevinkte items blijven in HA tot "Legen", en itemgeschiedenis en geheugen groeien onbeperkt.
- **Bij het opstarten:**
  - De app-shell-hash wordt berekend.
  - `vapid.json` en `session-secret.txt` worden zo nodig aangemaakt.
  - De watcher start. De eerste poll legt de basis en stuurt geen melding.
  - `options.json` wordt één keer gelezen; een opslag in Supervisor herstart de add-on.
- **Logging:** HA-fouten (max. 500 tekens) en integratieverzoeken naar stdout (Supervisor-log). Geen
  metrics.
- **Tests:**
  - `node test/run.js`: Playwright + node, zie `test/README.md`. Logt bevindingen; een exit-code 0 zegt niet
    alles.
  - `cd lijstjes/backend && npm test`: 17 unit-tests.
- **Coverage:** er is geen coveragetool ingesteld. Gemeten met `node --test --experimental-test-coverage` op
  de backend-unit-tests: 57 % regels **van de geladen bestanden** (o.a. `ha/*`, `routes/sync.js` en
  `watcher.js` grotendeels niet). Bestanden die de unit-tests niet laden tellen niet mee. De werkelijke
  dekking is dus lager.
- **CI** (`.github/workflows/ci.yml`): `npm ci`, `npm test`, `npm audit --audit-level=high` op pull
  requests. **Let op:** de `push`-trigger staat op `main` en een oude feature-branch, niet op `develop` of
  `master`. Een directe push daarheen draait dus geen CI. `addon-version.yml` bewaakt de versie-bump richting
  `master`. De browsertests (`test/run.js`) draaien **niet** in CI.
- **Uitrol:** merge naar `master` → HA werkt de add-on zelf bij (auto_update aan). Versie in `config.yaml`
  moet hoger zijn dan wat er geïnstalleerd staat (zie `CLAUDE.md`).

**Wat breekt er als de add-on verdwijnt?**

| Verdwijnt | Gevolg |
|---|---|
| PWA op de telefoons | Geen offline lijstjes meer; de HA-app werkt wel (online) |
| Winkels, sjablonen, geheugen, catalogus, geschiedenis, instellingen, volgorde | Weg (staan alleen in `/data`); winkels op items blijven als tekst in HA |
| "Naar lijstje" in het dashboard | Faalt met "niet bereikbaar" |
| Pushmeldingen over lijstjes | Stoppen |
| HA-lijsten en -items | **Blijven**: HA is de bron |
| Publieke route via de tunnel | Geeft een fout (bij herinstallatie ook: slug wijzigt, zie valkuil 17) |

---

## 12. Pariteitschecklist, migratieplan en open vragen

### 12.1 Pariteitschecklist

Status in het dashboard is voor alles "nieuw bouwen". Uitzondering: punten die het dashboard al heeft (push,
auth, PWA-shell) staan als "nieuw bouwen (hergebruik …)". Testverwijzingen zoals in §8.

| Feature | Waar in de code | Hoe te testen | Status in dashboard |
|---|---|---|---|
| Overzicht met tellingen en ondertitel | `app.js` `renderOverview`, `listSubtitle` | 4 lijsten met open/afgevinkt; teksten R12 | nieuw bouwen |
| Lijst aanmaken (offline) | `addListLocal`, `ha/lists.js` | Offline aanmaken → "Wordt aangemaakt…" → online → echte lijst | nieuw bouwen |
| Lijst hernoemen (offline) | `renameListLocal`, `renameTodoList` | `test/browser/rename.js`; ook vóór aanmaak (E4) | nieuw bouwen |
| Lijst verwijderen | `removeListLocal`, `deleteTodoList` | Bevestiging; items weg; pending lijst alleen uit outbox (E5) | nieuw bouwen |
| Lijstvolgorde gedeeld | `moveList`, `listOrder.js` | Verplaats op A, zie op B | nieuw bouwen |
| Icoon per lijstnaam | `icons.js` | `test/browser/icons.js` | nieuw bouwen |
| Item toevoegen (offline) | `addItemLocal` | Vliegtuigmodus, 3 items, online → in DB, geen dubbelen | nieuw bouwen |
| Suggesties tijdens typen | `getItemSuggestions`, `bindItemNameSuggestions` | R8 incl. toetsen; suggestie van ander toestel | nieuw bouwen |
| Afvinken/heropenen (offline) | `updateItemLocal` | Offline afvinken, terug online, geen terugspringen | nieuw bouwen |
| Item bewerken (tekst/winkel/notitie/datum) | `renderItemEdit` | R2, R4 (besluit over tijd) | nieuw bouwen |
| Item verwijderen | `removeItemLocal` | Bevestiging; offline | nieuw bouwen |
| Item verplaatsen | `moveItemLocal` | ↑/↓; volgorde gelijk op ander toestel | nieuw bouwen |
| Afgevinkt legen | `clearCompletedLocal` | `test/browser/clear-completed.js` | nieuw bouwen |
| Winkels beheren per lijst | `renderStoreManagement`, `stores.js` | Toevoegen/verwijderen; items houden label | nieuw bouwen |
| Groeperen per winkel | `renderGroupedItems` | R5 met verwijderde winkel en zonder winkel | nieuw bouwen |
| Winkelsuggestie + geheugen | `suggestStoreForItem`, `itemStoreMemory.js` | R6, R7 | nieuw bouwen |
| Productcatalogus (PR #7) | `productMatch.js`, `itemStoreMemory.js` | `test/node/product-catalog.js` overzetten | nieuw bouwen |
| Sjablonen | `renderQuickAdd`, `renderTemplateNew`, `templates.js` | Aanmaken, toepassen (R31), verwijderen | nieuw bouwen |
| Instellingen per lijst | `renderListSettings`, `listSettings.js` | R9 incl. auto-detect en vervangend opslaan | nieuw bouwen |
| Outbox + idempotente sync | `storage.js`, `sync.js`, `routes/sync.js` | R17–R21; herhaal batch → geen dubbelen; herstart server midden in batch | nieuw bouwen (botst met ADR 0053) |
| Geen terugspringen na opslaan | `flush` | R18: trage `GET` + lokale wijziging | nieuw bouwen |
| Conflictgedrag twee toestellen | – | §4.4-tabel als testscenario's; besluit per regel | nieuw bouwen |
| Onzichtbare sync / statusbalk | `renderStatus` | `test/browser/status*.js` | nieuw bouwen |
| Geen hertekening, scroll/focus blijft | `render` | `test/browser/render.js` | nieuw bouwen |
| Stille update, alleen herladen uit beeld | `app.js`, `sw.js`, `server.js` | `test/browser/pwa-update.js` | nieuw bouwen (ADR 0053 herlaadt bij start/terugkeer, anders) |
| Eerste keer offline-uitleg | `renderView` | Leeg toestel offline openen | nieuw bouwen |
| Pushmelding per lijst (burst, tag) | `watcher.js`, `sw.js` | `test/node/watcher-notifications.js` | nieuw bouwen (hergebruik dashboard-push) |
| Eigen toestel geen melding | `recentActors.js` | Wijzig op A → geen melding op A, wel op B | nieuw bouwen |
| Melding ververst offline-kopie | `sw.js`, `adoptBackgroundSnapshot` | App dicht, wijzig op B, push → vliegtuigmodus → open A → actueel | nieuw bouwen |
| Klik op melding → lijst | `sw.js` | Klik → juiste lijst | nieuw bouwen |
| Koppelen / ontkoppelen / wissen | `routes/auth.js`, `clearAll` | Vervangt dashboard-login; uitloggen wist lokale data (R30) | nieuw bouwen (hergebruik dashboard-auth) |
| Integratie "Naar lijstje" | `routes/integration.js` | `test/node/integration-api.js` als domeintest | nieuw bouwen (in-process) |
| Toegang/rollen | – | Na besluit §12.3 | nieuw bouwen |
| Export/import | `docs/overdracht/export-lijstjes.js` | §9.3 stap 7 | nieuw bouwen |

### 12.2 Migratieplan

| Stap | Wat | Omvang |
|---|---|---|
| 0 | Besluiten nemen (§12.3), vooral: bron van waarheid, offline schrijven (nieuwe ADR naast 0053), scope/rollen, HA-consumenten | klein |
| 1 | Datamodel + migraties (§3.2) en domeinlogica zonder UI: notatie, winkelregel, ontdubbelen/heropenen, productmatch, standaardwinkels; tests overgezet uit `integration-api.js` en `product-catalog.js` | middel |
| 2 | Eenmalige import (§9.3) als artisan-commando, herhaalbaar; draaien op een echte export | middel |
| 3 | API voor lijsten/items/winkels/sjablonen/instellingen/geschiedenis + idempotente batch-sync (`shopping_mutations`, `version`) | middel |
| 4 | PWA-onderdeel "Lijstjes": schermen §10, outbox in IndexedDB/localStorage, flush-regels §4, statusbalk, geen hertekening | groot |
| 5 | Push: burst-logica, tag per lijst, actor uitsluiten, offline-kopie verversen in de service worker | middel |
| 6 | "Naar lijstje" in-process maken (vervangt `ShoppingListClient`/job); `matches` en de catalogus in het sheet | klein |
| 7 | Parallel draaien: add-on blijft, dashboard leest een verse import (of de brug, §9.4); pariteitschecklist aflopen op twee echte telefoons, ook in een winkel zonder bereik | middel |
| 8 | Omschakelen: laatste import, telefoons naar de dashboard-PWA, HA-lovelace-kaarten weghalen of spiegelen, `integration_token` leeg, add-on uit (niet verwijderen tot er een back-up van `/data` is) | klein |
| 9 | Opruimen: add-on verwijderen, tunnelroute weg, deze repo archiveren | klein |

### 12.3 Open vragen voor Daniël

1. **Bron van waarheid:** Postgres (HA-lijsten verdwijnen uit HA's dashboard, de app en Assist) of HA
   blijvend/tijdelijk (§9.4)? Wordt Assist/spraak voor lijstjes gebruikt?
2. **Offline schrijven:** akkoord met een nieuwe ADR die voor Lijstjes afwijkt van ADR 0053 (offline
   wachtrij, idempotent)?
3. **Wie ziet wat:** gedeeld huishouden of per account (zoals recepten, ADR 0069)? Moet de partner een
   lid-account krijgen? Delen per lijst nodig?
4. **HA-zijpaneel (ingress):** gebruikt? Mag het verdwijnen?
5. **Einddatum met tijd** (R4): moet een tijd blijven bestaan of alleen een datum?
6. **Winkelnamen** "slager" vs. "Slager": samenvoegen bij import, welke schrijfwijze?
7. **Standaardwinkels** (Saleh/Slager/Nettorama) vast in code laten of instelbaar maken per lijst?
8. **Conflictregels** (§4.4): is "laatste wint" acceptabel, of per veld samenvoegen?
9. **Opruimen:** afgevinkte items automatisch na X dagen weg, of handmatig blijven legen?
10. **Updategedrag:** de PWA mag nooit zichtbaar herladen (valkuil 7). Geldt dat ook voor de dashboard-PWA, of
    accepteer je de balk "Update beschikbaar" van ADR 0053?
11. **Gebruiksfrequentie** van F5, F7, F11, F13, F15, F19: wat gebruik je echt? Wat mag in een eerste versie
    ontbreken?
12. Moet de **ingrediëntencatalogus** (PR #7) eerst live in de add-on, of direct in het dashboard?

### 12.4 Niet (volledig) te beantwoorden in dit onderzoek

| Punt | Waarom |
|---|---|
| Volumes en schrijffrequentie van `/data` (§3) | Geen toegang tot de add-on-container; het exportscript geeft dit |
| Exacte opslaglocatie van `local_todo` in HA (§3) | Niet nagekeken; niet nodig voor de migratie |
| Assist-blootstelling van de todo-entiteiten (§2.4) | Niet nagekeken |
| Gebruiksfrequentie per feature (§1) | De app meet niets |
| Exportscript tegen de echte installatie (§9.1) | Alleen lokaal getest |
| Testdekking van de hele codebase (§11) | Geen coveragetool; alleen een deelmeting |
