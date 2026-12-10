# Modul Integrationen (Shopify, E-Mail)

API-Referenz: [docs/api-referenz/shopify.md](../api-referenz/shopify.md) · Versand/DHL: [docs/module/versand.md](versand.md)

## Shopify — Lese-/Schreibmodus (Staging-Schalter)

Die Anbindung hat einen Betreiber-Schalter `settings.shopify.modus`
(Einstellungen → Schnittstellen, Registry-Aktion
`einstellungen.shopify_modus_setzen`, nur Admin, auditiert):

- **lesen** (Standard, auch ohne Eintrag): KRNL hängt am Live-Shop und
  holt Bestellungen, Kunden und Produkte — Webhook-Empfang, 15-Minuten-
  Abgleich, Importe. Aber **nichts geht hinaus**: keine Fulfillments,
  kein Tracking, keine Bestände, keine Produktänderungen, keine
  Webhook-Registrierung. Das ist der Parallelbetrieb neben Odoo.
- **schreiben**: alle Rückmeldungen scharf. Ab dem Stichtag.

Durchgesetzt wird das an **einer** Naht: `shopifyGraphQL()` weist jede
GraphQL-Mutation mit `ShopifyNurLesen` ab (Erkennung in
`shopify-modus.ts`) — vor der Konfigurationsprüfung, hinter dem Fake
(der Fake hat keinen Shop zu schützen). Die Outbox hakt einen so
abgewiesenen Job als **erledigt mit „Übersprungen: …"** ab — nicht als
fehlgeschlagen, und er läuft nach dem Umschalten **nicht nach**: Eine
Bestellung aus der Lesezeit ist bis dahin im Altsystem erledigt, ein
verspätetes Fulfillment würde den Kunden doppelt benachrichtigen. Am
Beleg steht ein Info-Ereignis, im Job-Monitor das Ergebnis, im
Transaktionsprotokoll ein Eintrag mit `ok = false`. Nach dem
Scharfschalten: einmal „Mit Shopify abgleichen" (Bestand) und Webhooks
registrieren. Der Wächter hängt am Dokumentanfang (`mutation …`); der
Token-Tausch (Client-Credentials) ist keine Mutation und läuft immer.
Entscheidungslog 2026-09-18.

## Shopify — Order-Import

**Setup (einmalig, manuell):** Custom App im Shopify Dev Dashboard mit Scopes `read_orders`, `write_orders`, `write_merchant_managed_fulfillment_orders`; Admin-API-Token (`shpat_…`) + Webhook-Secret als Env-Vars. Webhook-Subscriptions per `webhookSubscriptionCreate` auf: `orders/create`, `orders/paid`, `orders/updated`, `orders/cancelled` → `https://<app>/api/webhooks/shopify`.

**Empfang (Route Handler):**
1. Raw Body lesen, HMAC (`X-Shopify-Hmac-Sha256`, Schlüssel = Client Secret) timing-sicher prüfen; Mismatch ⇒ 401.
2. Event in `shopify_webhook_events` speichern — idempotent über `X-Shopify-Webhook-Id` (Duplikat ⇒ 200, skip).
3. Sofort **200** antworten (Shopify-Timeout: 5 s); Verarbeitung asynchron.

**Verarbeitung (Job-Runner, Vercel Cron im Minutentakt):**
- `orders/create` / `orders/paid`:
  1. Kunde per `shopify_customer_id` anlegen bzw. **nur Lücken füllen** (seit 0089 — im ERP Gepflegtes bleibt; die Lieferadresse steht eingefroren am Auftrag). **Straße/Hausnummer beim Import trennen**, DHL braucht sie getrennt.
  2. Positionen mappen: Shopify-`sku` bzw. `variant_id` → `product_variants` (Felder `sku`, `shopify_variant_id`). **Kein Treffer ⇒ Zeile in `shopify_unmatched_lines`**, Order wird mit Hinweis-Status angelegt, manuelle Zuordnung in der UI (lernt: Mapping wird an der Variante gespeichert). **Gesammelt (seit 2026-11-23):** Karte „Klärfälle je Shop-Artikel" im Monitor — eine Zuordnung je Shop-Artikel (gleiche Shop-Variante, sonst SKU + Titel) löst alle offenen Positionen (`integrationen.klaerfaelle_aufloesen`); je betroffener Bestellung zieht der Job `shopify_bestellung_nachziehen` die Position nach und bestätigt bei Bezahlung (rund 20 Bestellungen je Minute). Kennt KRNL die Shop-Variante inzwischen (Produktübernahme), ist die Variante als „erkannt" vorgewählt.
  3. Verkaufsauftrag anlegen (`source = 'shopify'`, `shopify_order_id` unique ⇒ Upsert statt Duplikat). Bezahlte Order (`financial_status = paid`) ⇒ direkt `confirm_sales_order` (Status `sale`, Lieferung + Fertigungsaufträge entstehen automatisch). In Shopify bereits versandte Orders werden **historisch** übernommen (`historisch = true`, geliefert, ohne Lieferung/Fertigung).
  4. **Preise netto (seit 0089):** An der Position steht der Netto-Stückpreis **nach allen Rabatten** (`discountedUnitPriceAfterAllDiscountsSet`, bei `taxesIncluded` mit herausgerechneter Steuer) und der Steuersatz aus den `taxLines`; die Versandkosten netto am Auftrag (`sales_orders.versandkosten`, nicht Teil von `sales_order_total` = Warenumsatz). Bis 0089 stand dort der Brutto-Listenpreis vor Rabatt — Umsätze waren um Steuer und Rabatte zu hoch. Alt-Aufträge korrigiert die Aktion `integrationen.shopify_preise_nachziehen` (Integrationen → Historie aus Shopify, je Klick 30, liest nur).
  5. **Rechnungsfelder (seit 0115):** Positionsname mit Variantentitel (`variantTitle`, „Default Title" entfällt), Listenpreis vor Rabatt netto (`originalUnitPriceSet`, nur bei echtem Rabatt), Zahlungsart lesbar aus `paymentGatewayNames` (`sales_orders.zahlungsart`), Rechnungsanschrift aus `billingAddress` (`sales_orders.rechnungsanschrift`, JSON) — reine Logik in `src/modules/integrationen/bestellung-felder.ts`.
- `orders/cancelled` (bzw. voll erstattet): zugehörigen Auftrag stornieren — der **einzige** Storno-Weg für Shop-Aufträge, Shopify führt (0110). Mit storniert werden offene Lieferungen, nicht begonnene Fertigung, offene Druckaufträge, wartende Fulfillment-Meldungen und nicht übergebene DHL-Labels; ist eine Lieferung schon ausgebucht, aber nicht übergeben, entsteht eine Aufgabe fürs Lager. KRNL schreibt **keinen** Storno an Shopify (der Job `shopify_order_cancel` ist entfernt). Gibt es schon Kundenrechnungen (Ware versandt), bekommt jede gültige ihre Storno-Gutschrift — bezahlt, der Shop hat erstattet (0115).
- `orders/updated` — **Bestellung im Shop geändert** (seit 0115, `bestellaenderungNachziehen` in `import.ts`): Soll je Variante ist die Summe der `currentQuantity` der Shop-Zeilen (Bestelländerungen und Erstattungen senken sie; `quantity` bleibt die ursprüngliche Menge). Je Auftragszeile: Menge auf Soll (nie unter das Gelieferte), Preis und Listenpreis nachziehen; Varianten ohne Shop-Zeile werden entfernt (geliefert: Menge = geliefert); neue Varianten werden neue Zeilen; Versandkosten nachziehen. Dann `sales_order_lieferung_angleichen(auftrag)`: offene Lieferbewegungen auf den Bedarf bringen (mehr → Bewegung dazu, weniger → Bewegungen kürzen/stornieren, Reservierung angepasst), Fertigungsaufträge dazu — nicht begonnene stornieren, angebrochene bleiben mit Notiz, fehlende neu anlegen und bestätigen. Ist schon berechnet, was der Shop zurücknimmt, ruft der Import `kundenrechnung_aenderung_gutschreiben` — die Gutschrift entsteht auf der jüngsten gültigen Rechnung; Ware dazu nach der Rechnung → zweite Lieferung → zweite Rechnung ohne Versand (siehe [Verkauf → Kundenrechnungen](verkauf.md)). Alles steht als Notiz am Auftrag („Bestellung im Shop geändert: …"). Nicht zuordenbare Zeilen bleiben Klärfälle, Historie-Aufträge werden nicht angefasst.
- `orders/updated` mit `displayFulfillmentStatus = FULFILLED` **ohne eigene Sendung** (seit 2026-10-15, Sendcloud läuft parallel): KRNL zieht den Versand nach — offene Lieferungen des Auftrags werden als Warenausgang gebucht (`picking_validate`, kein Rückstand), die Trackingdaten aus dem Shop-Fulfillment stehen an der Lieferung (`stock_pickings.extern_versand`), offene Druckaufträge dazu werden zurückgezogen, es entsteht **keine** eigene Shop-Rückmeldung. Ein noch offener Fertigungsauftrag wird zur **Nachfrage ans Team Fertigung** (Aufgabe, Rolle `fertigung`, eine je Auftrag): bauen inkl. Materialverbrauch (Fertig melden) oder stornieren und den Bestand korrigieren — bis dahin steht das Erzeugnis sichtbar im Minus. Hat KRNL selbst eine Sendung (Label), meldet Shopify nur unsere Rückmeldung zurück, und es passiert nichts (`src/modules/verkauf/extern-versand.ts`, pure Logik in `extern-versand-logik.ts`). Der Abgleich alle 15 Minuten fängt verlorene Webhooks ab — und prüft zusätzlich reihum zehn **offene Shop-Aufträge ohne eigene Sendung** einzeln gegen den Shop (`versandAbgleichen`, Cursor `shopify_sync_state.versand_abgleich_cursor`): das holt alles nach, was vor der Umstellung versendet wurde und sich seitdem im Shop nicht mehr geändert hat. Im Monitor: **„Versand offener Shop-Aufträge prüfen"** (Registry `integrationen.versand_abgleichen`, alle auf einmal).

**Kunden-Erstübernahme** (Monitor → „Kunden (mit Bestellung) und Bestellungen"): holt nur
Shopify-Kunden mit mindestens einer Bestellung (`customers(query: "orders_count:>0")`,
`KUNDEN_MIT_BESTELLUNG`). Shopify führt auch Newsletter-, SMS-Gateway- und Bot-Anmeldungen als
Kunden — beim ersten ANVIL-Import waren 7.464 von 7.567 Kontakten ohne Bestellung
(Entscheidungslog 2026-09-29). Kunden aus Bestellungen entstehen ohnehin beim Order-Import.

**Reihenfolge der Erstübernahme (erzwungen seit 2026-09-30):** Die Karte auf dem Monitor
nummeriert die Schritte: **1 · Produkte** („Produkte aus Shopify verknüpfen/übernehmen"),
dazwischen am besten die Stücklisten aus Odoo (Einstellungen → Odoo-Übernahme), dann
**2 · Kunden und Bestellungen**. Bestellungen lassen sich erst übernehmen, wenn mindestens
eine Variante mit Shopify verknüpft ist und keine Produktübernahme mehr in der Outbox steht.
Ohne Artikel landete jede Position in der Klärliste, und bereits versandte Bestellungen
würden als Historie **ohne Positionen** übernommen (ein zweiter Lauf füllt sie nicht nach).
„Nur Kunden" geht jederzeit.

**Reconciliation (Sicherheitsnetz, Cron alle 15 min):** GraphQL `orders(query: "updated_at:>{last_sync}", sortKey: UPDATED_AT)` paginiert abholen (bis 500 je Lauf) und mit `shopify_order_id` abgleichen — fängt verlorene Webhooks ab (Shopify garantiert keine Zustellung). `last_reconciliation_at` in `shopify_sync_state` rückt bei weiteren Seiten nur bis zur letzten gelesenen Änderung vor (bis 0089 las der Abgleich nur 50 und übersprang den Rest).

**Historie aus dem CSV-Export (seit 0089, Integrationen → Historie aus Shopify):** Die Schnittstelle liefert ohne den geschützten Scope `read_all_orders` nur die **letzten 60 Tage** — die Erstübernahme endete deshalb bei rund 100 Bestellungen. Die ältere Historie kommt aus dem Export des Shop-Admins (Bestellungen → Exportieren → „Alle Bestellungen", CSV):

- Der Browser liest die Datei (`src/modules/integrationen/shopify-csv.ts`, RFC 4180, Zeilen je Bestellung gruppiert), zeigt eine Vorschau (Zeitraum, Anzahl, Warenumsatz netto, unbekannte SKUs — `integrationen.historie_pruefen`) und überträgt in Paketen zu 100 (`integrationen.historie_importieren`, nur Admin; anhalten und fortsetzen gefahrlos).
- **Netto-Preise:** Steuer inklusive oder nicht wird aus Zwischensumme, Versand, Steuern und Gesamt abgeleitet; Zeilen- und Auftragsrabatte werden anteilig verteilt (`exportPositionenNetto`, Summe trifft die Zwischensumme). Steuersatz aus „Tax 1 Name".
- **Übernommen werden** erfüllte und stornierte/erstattete Bestellungen sowie offene, die älter als 60 Tage sind; offene der letzten 60 Tage bleiben dem Live-Import (Lieferung, Fertigung).
- **Als Historie:** `historisch = true`, Nummer = Shopify-Name (`#38690`, schont den Nummernkreis), `sale`/`full` bzw. `cancel`, `qty_delivered` = Menge — keine Lieferung, Reservierung oder Fertigung (`confirm_sales_order` tut für `sale` nichts). Zählt in Abverkauf, Umsatz und Deckungsbeitrag am Bestelldatum.
- **Doppel-Schutz** über Shopify-ID und Bestellname; ein zweiter Lauf legt nichts doppelt an.
- **Kontakte** per E-Mail zugeordnet, sonst mit Name, E-Mail und Land angelegt — bestehende werden nie geändert.
- **Unbekannte SKUs** (gelöschte Produkte) werden archivierte Historie-Artikel (`product_templates.zusatz.historie = 'artikel'`, inaktiv, nicht verkäuflich); Positionen ohne SKU (Gutschein, Trinkgeld) laufen auf einen Sammelartikel, der Text bleibt an der Position. Kein Klärfall, kein Dashboard-Alarm.
- „Betriebsdaten löschen" löscht auch die Historie.

*Vergleich: Sendcloud hätte Shopify nur alle ~5 Minuten gepollt und nur ein 30-Tage-Fenster synchronisiert — unser Webhook+Reconciliation-Ansatz ist schneller und lückenlos.*

## Shopify — Versand-Rückmeldung (Fulfillment + Tracking)

Die Rückmeldung, die bei Sendcloud die Integration übernommen hätte, machen wir selbst — Details und Trigger im [Versand-Modul](versand.md):

- Nach **Validierung der Lieferung** (DHL-Label existiert): Outbox-Job `shopify_fulfillment_create` → `fulfillmentCreate` mit `trackingInfo { company: "DHL", number, url }` und `notifyCustomer: true` — die Order wird „fulfilled", **Shopify verschickt die Versandbestätigung an den Kunden**.
- Teillieferungen ⇒ Teil-Fulfillments über die Line-Item-Zuordnung.
- **Zuordnung gelieferter Artikel zu Shop-Positionen** (seit 2026-12-01,
  `fulfillment-zuordnung.ts`) — dieselbe Reihenfolge wie beim Import:
  1. die **Verknüpfung** (Shop-Variante des Artikels, auch Zweitangebote und
     von Hand aufgelöste Klärfälle der Bestellung),
  2. die **Artikelnummer** (ohne Groß/Klein),
  3. der **Titel** einer eigenen Shop-Position ohne Variante und
     Artikelnummer (aufgelöster Klärfall).

  Vorher verband nur die Artikelnummer: eine Shop-Position ohne sie blieb
  „unfulfilled", der Kunde ohne Versandmail (Bestellung #45270).
- **Nicht zuzuordnen** — ein Artikel, der im Shop läuft, findet in der
  Bestellung keine Position (anderer Artikel geliefert als bestellt,
  falsche Verknüpfung): der Job meldet das Zuordenbare, **scheitert dann
  sichtbar** („Nur teilweise gemeldet — im Shop nicht zuzuordnen: …") und
  reiht eine Benachrichtigung ein. Er versucht es von selbst erneut; unter
  Integrationen lässt er sich neu einreihen. Eine reine KRNL-Beigabe ohne
  Shop-Verknüpfung ist kein Fehler und steht nur im Ergebnis.
- **Nichts gemeldet ist kein Erfolg** (seit 2026-12-03): hat der Shop
  offene Fulfillment-Aufträge, die erste Meldung meldet aber nichts (und
  nichts ist „nicht zuzuordnen"), **scheitert der Job** („Nichts im Shop
  gemeldet, obwohl dort Positionen offen sind — …") und reiht eine
  Benachrichtigung ein (`versand-nichts-gemeldet:<Sendung>`) — es sei denn,
  die Lieferung enthält **nur reine KRNL-Artikel** (ohne Verknüpfung, zu
  keiner Shop-Position passend): dann ist „Nichts zu melden — ohne
  Shop-Verknüpfung, nicht gemeldet: …" richtig. Ein Fehler ist es, wenn die
  Lieferung keinen gebuchten Artikel enthält oder ein gelieferter Artikel
  im Shop bekannt ist, seine Position aber keine offene Menge mehr hat
  (`nichtsGemeldetBefund` in `fulfillment-zuordnung.ts`). Vorher endete das
  „erledigt" mit „Keine passenden Positionen zum Fulfillment gefunden" —
  die Fehlerklasse vom 2026-12-01. Ist im Shop **gar nichts** mehr offen
  („Shopify hat keine offenen Fulfillments - übersprungen"), bleibt es ein
  Erfolg; das prüft der Versand-Wächter.
- **Wiederholte Meldung reicht nur den Rest nach:** hat die Sendung schon
  ein Fulfillment, liest KRNL die Fulfillments der Bestellung, zieht ab,
  was der Shop zu dieser Sendung kennt (gleiche Fulfillment-ID oder
  Sendungsnummer), und meldet nur Fehlendes — mit ausdrücklicher
  Positionsliste. Eine unveränderte Sendungsnummer wird nicht erneut
  gesendet (keine zweite Versandmail).
- Korrekturen (Label neu erstellt) ⇒ `fulfillmentTrackingInfoUpdate`.
- **Versand-Wächter** (seit 2026-12-01, Migration 0155,
  `versand-waechter.ts`): die unabhängige Gegenprobe. Jede Minute sucht er
  Sendungen von Shop-Bestellungen, die seit mindestens 15 Minuten
  ausgebucht sind, und fragt den Shop (nur lesend, ein kleiner Aufruf je
  Sendung), ob die Bestellung dort als **versendet** steht. Geprüft wird,
  - was **keine Meldung** an der Sendung trägt, und
  - was gemeldet ist, sobald der Auftrag in KRNL **vollständig geliefert**
    ist (eine Teillieferung wartet auf den Rest).

  Zeigt der Shop etwas anderes als „versendet", geht eine Benachrichtigung
  hinaus: „Versendet, aber nicht im Shop gemeldet" bzw. „Versand im Shop
  unvollständig" — mit Bestellung, Sendungsnummer, Shop-Status und dem
  letzten Stand der Meldung. Jede Sendung wird genau einmal geprüft
  (`shipments.shop_meldung_geprueft_at`); ist der Shop nicht erreichbar,
  bleibt sie offen. Der Wächter verlässt sich bewusst nicht auf das
  Ergebnis des Meldejobs. Im Probelauf und bei „lesen" ruht er (es wird
  nichts gemeldet), im Peak-Modus ebenfalls — er holt bis zu drei Tage nach.

  **Nichts fällt still heraus** (seit 2026-12-03): eine Sendung, die das
  Drei-Tage-Fenster ungeprüft verlässt (der Shop antwortete nie
  auswertbar), meldet der Wächter danach einmal per Benachrichtigung
  (`versand-ungeprueft:<Sendung>`: „konnte 3 Tage lang nicht im Shop
  gegengeprüft werden — bitte in Shopify nachsehen") und hakt sie ab.
  Dieselbe Auswahl wie die Prüfung, nur jenseits des Fensters, höchstens
  14 Tage alt und erst für Sendungen ab 2026-12-01 (Einführung des
  Wächters) — Altbestand wird nicht nachgemeldet. Nur im Modus „schreiben".
- Fehlerbilder (Out-of-Stock `nonFulfillableQuantity`, fehlende Location, Rate-Limits) ⇒ Retry mit Backoff, nach 10 Versuchen Fehler-Aktivität am Auftrag.
- Der frühere `ready-to-ship`-Tag entfällt als Trigger (war nur für Sendcloud nötig); optional konfigurierbarer Info-Tag, Default aus.

## Shopify — Fulfillment-Halt („on hold", 0134)

Im Shop-Admin wird das Fulfillment einer Bestellung ab und zu angehalten —
etwas muss noch ins Paket („Kabel beilegen"), oder der Kunde möchte warten.
KRNL **spiegelt** den Halt und sperrt so lange Versand und — seit
2026-11-29 — auch die Fertigung; gesetzt und aufgehoben wird **nur in
Shopify** (Entscheidungslog 2026-11-24, 2026-11-29).

**Wie der Halt ankommt** — drei Wege, jeder fängt den Ausfall der anderen:

1. Webhooks `fulfillment_orders/placed_on_hold` und
   `fulfillment_orders/hold_released`. Sie nennen nur den
   Fulfillment-Auftrag; KRNL holt die Bestellung dazu frisch.
2. Jeder Bestell-Import (`orders/updated`, Abgleich): meldet die Bestellung
   `ON_HOLD` oder kennt KRNL einen Halt, werden die Einzelheiten gelesen.
   Der Normalfall kostet keinen zusätzlichen Shop-Aufruf.
3. **Unmittelbar vor jedem Label** fragt KRNL den Shop frisch
   (`versandHaltPruefen`). Ein eben gesetzter Halt hält das Paket auf, ein
   eben aufgehobener gibt es frei — auch wenn ein Webhook verloren ging.
   Ist der Shop nicht erreichbar, gilt der gespeicherte Stand.

**Was am Auftrag steht:** `shopify_halt`, Grund (Shopifys Grund in
Betriebsdeutsch: Sonstiges, Adresse falsch, Betrugsverdacht …), Notiz (der
Freitext aus dem Shop) und Beginn. Setzen, Ändern und Aufheben stehen im
Verlauf. Angehalten ist die Bestellung, sobald **ein** Fulfillment-Auftrag
auf `ON_HOLD` steht — auch ein Teil-Halt sperrt die ganze Lieferung.

**Was die Sperre bewirkt:**

- Die Lieferung fehlt in `shipping_ready` — also in der Sammelliste, unter
  „Versandbereit", im Massendruck und in den Zählern. Versand zeigt sie in
  der Karte **„In Shopify angehalten"** mit Grund, Notiz und Beginn.
- Packtisch und Label verweigern mit Grund und Notiz.
- **Sichtbar in den Listen** (seit 2026-12-06): `/verkauf` (Auftrag nicht
  storniert), `/lager` (offene Lieferungen) und `/fertigung` (offene
  Fertigungsaufträge) tragen in der Statusspalte die rote Marke
  „angehalten · Grund" (`HaltMarke`, Tooltip mit Grund und Notiz); die
  Statusmarke derselben Zeile ist dann neutral statt grün — der Text bleibt
  der Belegstatus. Gilt im alten Listenpfad und mit Filterleiste, am Handy
  in der Karte. `/kommissionieren` braucht sie nicht: angehaltene fehlen dort.
- Letzte Sicherung in der Datenbank: ein Trigger an `stock_pickings` lässt
  das Ausbuchen der Lieferung auf keinem Weg zu.
- Die Reservierung läuft weiter — die Ware bleibt der Bestellung
  vorbehalten.
- **Die Fertigung ruht** (seit 2026-11-29; vorher lief sie weiter): eine
  angehaltene Bestellung ist oft eine offene Supportanfrage, gebaut würde
  womöglich das Falsche.
  - Im Moment des Halts: Vermerk an jedem offenen Fertigungsauftrag und
    Meldung ans Team („Bestellung angehalten — nicht bauen", Telegram);
    bei der Freigabe „Halt aufgehoben — weiterbauen".
  - Scan des Fertigungsetiketts: öffnet die Fertigmeldung nicht, sondern
    nennt Halt, Grund und Notiz.
  - „Fertigung starten" verweigert; „Produktion starten (Auswahl)",
    „Etiketten drucken" und „Zettel drucken" lassen Angehaltenes aus und
    sagen es. In der Auftragsliste ist die Zeile nicht wählbar; der
    Fertigungsauftrag zeigt den Halt rot.
  - Die Montage-Übersicht zählt Angehaltenes nicht mit und nennt die
    Stückzahl daneben („+ 3 angehalten im Shop").
  - Regel und Texte: `fertigung/bestellaenderung.ts` (`fertigungHalt`).

**Nach dem Aufheben** ist die Lieferung wieder versandbereit. Grund und
Notiz bleiben stehen: Packtisch, Sammelansicht, Lieferung und Auftrag
zeigen die Notiz als „Hinweis aus Shopify" — wer packt, sieht „Kabel
beilegen" auch dann noch.

**Versendet und trotzdem angehalten** (Halt entstand nach dem Label): die
Versand-Rückmeldung wird nicht mehr still übersprungen. Der Job meldet per
Telegram und wiederholt mit Backoff; nach dem Aufheben geht die
Versandmeldung an den Shop.

**Recht:** Grund und Notiz brauchen das Leserecht auf Fulfillment-Aufträge
(in `write_merchant_managed_fulfillment_orders` enthalten). Fehlt es,
entscheidet der Anzeige-Status der Bestellung — der Halt sperrt trotzdem,
nur ohne Grund und Notiz. Die beiden Webhooks legt „Webhooks registrieren"
mit an; nach dem Update einmal erneut ausführen.

Umsetzung: `integrationen/shop-halt.ts` (+ `shop-halt-logik.ts`),
`versand/angehalten.ts`, Migration 0134; Tests
`tests/prozesse/shop-halt.test.ts`, `tests/shop-halt.test.ts`,
`tests/prozesse/bestellaenderung-fertigung.test.ts` (Halt in der Fertigung).

## 17TRACK — Zulauf-Sendungsverfolgung (seit 2026-10-15)

Eingehende Sendungen des Einkaufs (Tracking-Nummer der Bestellung, HBL/AWB
der Eingangssendung) verfolgt KRNL über 17TRACK, einen Dienst für alle
Carrier — Fachlogik und Oberfläche im [Einkauf](einkauf.md#sendungsverfolgung-im-zulauf-17track-seit-2026-10-15).

- **Zugang:** `TRACK17_API_KEY` = Security Key aus dem 17TRACK-API-Dashboard
  (api.17track.net/admin → Settings). Derselbe Schlüssel signiert die
  Webhooks. Attrappe `TRACK17_FAKE=1`.
- **Webhook:** im Dashboard unter Settings → Webhook die Adresse
  `<ERP_PUBLIC_URL>/api/webhooks/17track` eintragen (die Schnittstellen-
  Seite zeigt sie fertig). Signatur: Header `sign` = SHA-256 hex von
  „`<Rohtext>/<Security Key>`"; nur HTTP 200 gilt als zugestellt, sonst
  wiederholt 17TRACK dreimal (10, 30, 60 Minuten). Ereignisse
  `TRACKING_UPDATED` (Stand) und `TRACKING_STOPPED` (Verfolgung beendet).
  Die Route prüft die Signatur, antwortet **sofort** mit 200 und
  verarbeitet danach (`after()`, wie der Shopify-Webhook) — 17TRACK wartet
  nur kurz, ein Kaltstart plus Datenbankarbeit vor der Antwort endet sonst
  im Zeitüberlauf (Webhook-Test: 504). Jeder Push steht im
  Transaktionsprotokoll (System `track17`, Art `webhook`); scheitert die
  Verarbeitung, holt der stündliche Abruf den Stand nach.
- **Erreichbarkeit (Befund 2026-10-15):** 17TRACK pusht aus China, und
  `*.vercel.app` wird dort per DNS gefälscht (chinesische Resolver liefern
  eine fremde IP) — der Webhook-Test endet dann mit 504, ohne dass ein
  Request bei Vercel ankommt. Die Webhook-Adresse braucht eine **eigene
  Domain** des ERP (Vercel → Domains, danach `ERP_PUBLIC_URL` umstellen).
  Die Schnittstellen-Seite zeigt „Letzter Webhook-Eingang"; solange dort
  „noch keiner" steht, kommen alle Stände über den stündlichen Abruf
  (seit 2026-12-03 jede aktive Sendung jede Stunde; vorher je Sendung
  höchstens alle sechs Stunden) — die Verfolgung funktioniert, nur
  langsamer. Stand 2026-12-03: der Webhook kommt wegen der
  Vercel-Firewall noch nicht an; die Regel dafür ist Sache des Betreibers.
- **API-Aufrufe** (v2.2, Header `17token`): `register` (bis 40 Nummern,
  kostet je Nummer einmalig Kontingent — das Kontingent zählt angemeldete
  Sendungen, nicht Abfragen; den Stand zeigt die Schnittstellen-Seite),
  `gettrackinfo` (Stapel bis 40, stündlich für jede aktive, angemeldete
  Sendung — Abstand 50 Minuten, damit der stündliche Lauf sie jedes Mal
  trifft; kostet kein Kontingent), `getquota` (Dienste-Wächter,
  höchstens stündlich: erschöpftes Kontingent = Störung). Rate-Limit 3
  Aufrufe je Sekunde.
- **Kontingent (0113):** zählt angemeldete Sendungen, nicht Abfragen —
  Free-Plan 200 (laut `getquota`, Stand auf der Schnittstellen-Seite).
  Standard ist deshalb **Anmeldung von Hand** („Verfolgen" am Beleg,
  Sendungen sonst nur vorgemerkt); die Automatik (`settings track17
  {automatisch, reserve}`, Formular auf der Schnittstellen-Seite) meldet
  jede Nummer an, solange mehr als die Reserve frei ist. Der zuletzt
  gelesene Stand liegt in `settings track17_kontingent` (nach jeder
  Anmeldung, vom Wächter, von der Schnittstellen-Seite höchstens stündlich).
- **Aufrufbudget (bewusst sparsam):** je Sendung eine Anmeldung plus bis
  zu drei Nachfass-Abrufe (5/15/45 Minuten, solange 17TRACK noch sammelt);
  der stündliche Abruf stellt einen Aufruf je 40 aktive Sendungen und
  fragt seit 2026-12-03 jede Sendung jede Stunde (zehn offene Sendungen ≈
  24 Aufrufe am Tag; Abfragen kosten kein Kontingent, nur das Anmelden;
  mehr als 40 aktive Sendungen verteilen sich, älteste zuerst); Webhooks
  kosten nichts; der Wächter fragt das Kontingent nur, wenn in der letzten
  Stunde kein anderer erfolgreicher Aufruf lief; „Jetzt abfragen" ist ein
  Aufruf je Klick.
- **Jobs:** `track17_registrieren` (Fähigkeit `tracking:anmelden`) —
  Anmeldung mit erstem Stand; Limit-Ablehnungen werfen und laufen mit
  Backoff erneut, endgültige Ablehnungen enden als „nicht verfolgbar".
  Liegengebliebene Anmeldungen (Job endgültig gescheitert) reiht der
  Tracking-Cron nach einer Stunde erneut ein.

## Shopify — Bestandsabgleich (Inventar-Push)

Das ERP ist die Quelle der Wahrheit für Bestände; der Shop bekommt
`shopify_soll_menge()` (0100) gemeldet: für normale Artikel die frei
verfügbare Menge (`free_to_use`: Bestand minus Reservierungen an internen
Orten, abgerundet auf ganze Stücke), für **Made-to-Order** die baubare Menge
(Abschnitt darunter).

**Zwei Arten zu melden** (Einstellungen → Anbindungen → „Made-to-Order an
Shopify"; seit 2026-11-28 sauber getrennt):

- **aufgeteilt** (Standard): geteilte Teile werden als Kontingent auf die
  Angebote verteilt (0136) — die Summe übersteigt nie den freien Bestand,
  Shopify stoppt von selbst bei 0. Bei vielen Varianten je Teil stehen nur
  wenige Stück je Variante.
- **feste Menge** („wie früher in Odoo"): keine Aufteilung. Jedes Angebot
  bekommt den Deckel (z. B. 999), solange mehr als der Puffer baubar ist und
  jedes Teil über seiner Schwelle liegt („ausverkauft unter N" am Teil).
  Darunter gehen alle Angebote mit diesem Teil auf 0. Der Puffer ist damit
  die Regel „so viele Stück bleiben je Teil zurück": Puffer 2 heißt, ein
  Teil mit 107 Stück je Tastatur sperrt unter 321 — 214 bleiben. Gerechnet
  wird je Angebot mit dessen eigener Stückliste; am Teil ist nichts zu
  pflegen.

**Vollständige Liste** (seit 2026-11-28): Integrationen →
„Bestandsabgleich mit Shopify" → „Vollständige Liste"
(`/integrationen/bestandsabgleich`, auch aus der Shop-Verfügbarkeit
verlinkt). Jede verknüpfte Variante und jedes Zweitangebot mit „Shop zeigt",
„KRNL meldet", dem Vergleich und dem Grund der Menge (Engpass-Teil, freier
Bestand, „aus", Sperre). Die Karte auf der Integrationen-Seite zeigt weiter
nur Abweichungen, höchstens 50. Einordnung
(`bestandsliste-logik.ts`): bei Tastaturen zählt nur kaufbar oder nicht (die
feste Menge ist keine Bestandszahl), bei Lagerartikeln auch die Zahl;
Entwürfe und archivierte Shop-Produkte gelten nicht als Abweichung. Die
Liste ist nach dem Status des Shop-Produkts gruppiert (Aktiv, Nur per Link,
Entwurf, Archiviert), darin nach Produkt; Zweitangebote tragen den Status
seit 0148 (`shopify_zweitangebote.shop_status`, gefüllt beim Lesen des
Shop-Stands). Ein Angebot, das beim Lesen des Shop-Stands nicht mehr
vorkommt (im Shop gelöscht, in KRNL noch verknüpft), steht im Abschnitt „Im
Shop nicht mehr gefunden" und zählt nicht als Abweichung. Nur lesend.

**Schnellstopp (feste Menge, seit 2026-11-28).** Der Stopp hängt an der
Bestellung selbst, nicht am vollen Abgleich:

- `importShopifyOrder` ruft nach dem Anlegen und Reservieren
  `schnellStoppNachBestellung` (inventar.ts). Die Datenbank beantwortet
  eine einzige Frage (`shop_stopp_kandidaten`, 0147): Haben die Artikel
  dieser Bestellung ein Teil auf die Schwelle gebracht — und welche
  Angebote, die laut Buch noch im Shop stehen, bekämen jetzt 0? Im
  Regelfall (nichts knapp) sind das ein paar Millisekunden und kein
  Shop-Aufruf.
- Ist ein Teil knapp, gehen alle Angebote mit diesem Teil in **einem**
  Aufruf **absolut** auf 0 (`inventorySetQuantities`). 0 kann nichts
  überverkaufen: kein Lesen des Shop-Stands, kein Vergleichswert, keine
  Ablehnung wegen eines Kaufs dazwischen, kein Warten auf die Sperre des
  vollen Abgleichs. Das Buch steht danach auf 0.
- Dieselbe Abkürzung nach einer Shop-Regel von Hand („für den Shop
  sperren", Schwelle, „aus", Options-Sperre, Verkauf stoppen): die Aktion
  sperrt sofort, der Abgleich-Job muss nicht erst laufen.
- **Kein Auffüllen nach jedem Verkauf.** Der volle Abgleich hebt ein
  Angebot erst wieder auf die feste Menge, wenn es unter die Hälfte gefallen
  ist oder wieder aufmacht (Nachschub, Storno, Sperre weg). Eine Bestellung
  ohne knappes Teil kostet damit keinen Mengen-Aufruf — vorher einen je
  Bestellung, und im Ansturm das Abruf-Kontingent, das der Stopp braucht.
- Der volle Abgleich sperrt im Modus „fest" ebenfalls absolut und zuerst;
  wird er gedrosselt, kommt er nach fünf Sekunden wieder (vorher eine
  Minute, dann fünf). Wieder aufgemacht wird nur von ihm.
- **Was bleibt:** Shopify meldet eine Bestellung erst nach dem Kauf (in der
  Produktion gemessen: 2,5 bis 3 Sekunden). Was in dieser Zeit mit demselben
  Teil gekauft wird, sieht KRNL zu spät — dafür bleibt der Puffer zurück.
  In Millisekunden stoppt nur der Shop selbst (Modus „aufgeteilt").
  Messwerte: [release-neue-produkte.md](../release-neue-produkte.md)
  („Lasttest feste Menge").

- **Push**: Outbox-Job `shopify_inventory_push`, angestoßen über
  `inventar_abgleich_anstossen()` — **nach jeder importierten
  Shopify-Bestellung (auch Storno) sofort** (der Webhook arbeitet den Job
  direkt nach der Antwort ab: Sekunden), **jede Minute** im Job-Cron
  (Änderungen in KRNL: Wareneingang, Inventur, Fertigmeldung — beides nur im
  Modus „schreiben"), viertelstündlich vom Reconcile-Cron, von Hand über die
  Monitor-Karte und bei Abweichung. Der Dedupe-Schlüssel `inventar-abgleich`
  bündelt beliebig viele Auslöser. Übertragen wird nur, was sich seit der
  letzten Meldung geändert hat (`shopify_inventory_state.pushed_qty`) — ein
  leerer Durchlauf kostet keinen API-Aufruf.
- **Ein Abgleich zur Zeit, nichts geht verloren**: Sperre mit Ablauf
  (`shopify_sync_state.inventar_sperre`, 90 s). Läuft ein Abgleich, verpufft
  ein neues Einreihen (Schlüssel belegt) — darum zählt jeder Anstoß einen
  Zähler hoch (`inventar_anstoss`), und der laufende Abgleich rechnet eine
  weitere Runde, wenn sich der Zähler währenddessen bewegt hat (höchstens
  fünf). Wichtig bei Releases mit vielen Bestellungen in kurzer Zeit.
- **Mechanik (seit 0136)**: gemeldet wird das **Kontingent** je Angebot, und
  zwar als **Differenz** zum Buch (`inventoryAdjustQuantities`, name
  `available`, reason `correction`, `@idempotent`) — siehe „Kontingent und
  Buch" unten. Absolut (`inventorySetQuantities`) wird nur gesetzt, was noch
  nie gemeldet wurde, und alles beim Not-Aus. Höchstens 200 Positionen je
  Aufruf. Adressiert wird das InventoryItem der Variante; die Zuordnung wird
  einmal über `nodes(ids:…)` erfragt und an der Variante gespeichert
  (`shopify_inventory_item_gid`). Der Standort ist der erste aktive des
  Shops und wird in `shopify_sync_state` festgehalten.
- **Abweichungserkennung (seit 0136)**: Webhook `inventory_levels/update`
  schreibt den Shop-Stand nach `shopify_inventory_state.shop_qty`; die Sicht
  `shopify_inventory_drift` zeigt Differenzen zum Kontingent auf der
  Monitor-Seite. Zeigt der Shop **weniger** als das Buch, ist das der
  Normalfall (ein Kauf ist unterwegs) — nichts passiert. Zeigt er **mehr**,
  übernimmt das Buch den Shop-Stand und der Abgleich senkt auf das
  Kontingent. Meldungen, die älter sind als die letzte eigene Buchung,
  zählen nicht.
- **Scopes**: zusätzlich `write_inventory` und `read_locations`;
  `write_products` für die Made-to-Order-Einrichtung.

### Kontingent und Buch — nie mehr angeboten, als Teile da sind (0136)

Der Schutz gegen Überverkauf (Entscheidungslog 2026-11-27). Das Prinzip:

> Für jedes Teil gilt: Σ (im Shop angebotene Menge × Bedarf je Stück) ≤
> freier Bestand. Dann zählt Shopify selbst herunter, und es kann auch dann
> nichts überverkauft werden, wenn KRNL langsam ist oder steht.

**Kontingent.** Bisher bekam jede Variante die Menge, die sie *allein* bauen
könnte — 30 Varianten mit demselben Gehäuse boten zusammen das Dreißigfache
an. Jetzt verteilt `kontingentVerteilen` (`kontingent-logik.ts`, ohne
Datenbank) den freien Bestand jedes Teils auf die Angebote, die es
brauchen:

- **Abnehmer** sind alle Shop-Angebote: auftragsgefertigte Varianten (Bedarf
  = Teile der Stückliste, eine Ebene, `shop_bedarf`), Lagerartikel im
  Einzelverkauf (Bedarf = sie selbst; Rückhalt und Höchstmenge aus 0133
  bleiben als Deckel), und **Zweitangebote** — die teilen sich den Bestand
  mit dem Hauptangebot, statt ihn doppelt anzubieten.
- **Deckel** je Angebot ist die bisherige Soll-Menge
  (`shopify_soll_menge`: baubar − Puffer, höchstens der Deckel; „aus",
  gesperrte Option → 0). „Immer verfügbar" hängt an keinem Bestand.
- **Pool** je Teil ist `shop_pool` (frei nach den Shop-Regeln, plus was sich
  aus eigener Stückliste nachbauen ließe), abzüglich der Teile für
  Shop-Bestellungen im Entwurf (`shop_entwurf_bedarf` — im Shop schon
  abgezogen, in KRNL noch nicht reserviert).
- **Gewicht** (erwartete Nachfrage): Artikel × alle Optionswerte der
  Variante (`shop_gewicht`, leer = 1), mal (1 + Stück der letzten sechs
  Stunden) — was sich verkauft, bekommt von selbst mehr. Gepflegt in der
  Shop-Verfügbarkeit je Artikel und je Optionswert
  (`verkauf.shop_gewicht_setzen`, „alle Farben" wie beim Sperren).
- **Verfahren**: Wasserfüllen — alle wachsen im Verhältnis ihrer Gewichte,
  bis ein Teil aufgebraucht oder ein Deckel erreicht ist; abgerundet wird
  nie auf, der Rest geht in ganzen Stücken nach Gewicht. Die Garantie ist
  an 500 zufälligen Sortimenten getestet (`tests/kontingent.test.ts`).

**Buch.** Eine absolute Menge an den Shop überschreibt, was Shopify gerade
selbst abgezogen hat: Kauf um 12:00:00, KRNL setzt um 12:00:01 „3" — der
Kauf ist weg, das Stück wird zweimal verkauft. Deshalb führt KRNL je Angebot
Buch (`pushed_qty`: was der Shop zeigt, wenn alle Bestellungen bekannt
sind) und sendet nur die **Differenz** zwischen Kontingent und Buch:

- Jede eingelesene Bestellung zieht ihre Menge vom Buch ab — genau einmal,
  beim Anlegen (`shop_buch_bestellung`); ein Storno zählt sie wieder dazu.
  Gezählt werden nur Bestellungen, die nach der letzten absoluten Meldung
  angelegt wurden (`buch_ab`; bei eigener Uhr mit fünf Sekunden Abstand).
  `buch_bestellt_bis` (0139) merkt die jüngste gezählte Bestellung: eine
  Shop-Meldung, die nicht jünger ist, gilt als überholt.
- **Reihenfolge**: erst senken, dann erstmalig setzen, zuletzt erhöhen.
- **Gesättigt senken, mit Vergleichswert**: KRNL liest, was der Shop gerade
  zeigt, und senkt höchstens um das, was wirklich noch dasteht — was schon
  verkauft ist (unbekannter Kauf), lässt sich nicht mehr senken. Der
  Vergleichswert (`changeFromQuantity` = gelesener Stand) sichert die Zeit
  zwischen Lesen und Schreiben: kauft jemand dazwischen, lehnt der Shop ab,
  die nächste Runde versucht es neu.
- **Erhöhen nur aus gedecktem Budget** (`erhoehungenImBudget`): Pool minus
  dem, was die Angebote laut Buch halten. Ein Angebot, das nicht gesenkt
  werden konnte, bindet seine Teile weiter — genau so viel weniger wird
  anderswo erhöht. Erhöht wird ohne Vergleichswert: die Differenz gilt, was
  immer der Shop zeigt.
- **Abbruchsicher**: gesenkt wird erst im Shop, dann im Buch; erhöht erst
  im Buch, dann im Shop. Reißt die Verbindung dazwischen, zeigt der Shop zu
  wenig, nie zu viel.
- **Scharfschalten** (Modus → „schreiben") leert das Buch: die erste
  Meldung setzt jedes Angebot einmal absolut.

**Heilen (S7).** Der Viertelstunden-Abgleich liest den Shop-Stand und
gleicht das Buch ab (`buchAbgleichen`): zeigt der Shop mehr, übernimmt das
Buch sofort (Telegram); zeigt er weniger, nur in ruhiger Zeit (keine
offenen Bestell-Ereignisse, seit drei Minuten keine neue Bestellung).
„Nicht weiterverkaufen" und Mengenverfolgung der auftragsgefertigten
Angebote werden dabei erneut geprüft und bei Abweichung neu eingerichtet.

**Wächter (S5).** Nach jeder bestätigten Shop-Bestellung prüft der Import,
ob sie voll gedeckt ist (Teile der Fertigungsaufträge, Lagerware der
Lieferung). Fehlt etwas: Vermerk am Auftrag und Telegram (Art
`ueberverkauf`, einmal je Bestellung). Nur im Modus „schreiben".

**Not-Aus (S6).** Shop-Verfügbarkeit → „Not-Aus"
(`verkauf.shop_not_aus`): setzt jedes Angebot sofort absolut auf 0 und hält
es dort; Aufheben verteilt die Kontingente neu. Beides geht per Telegram
hinaus.

**Grenzen.** Stücklisten werden eine Ebene tief verteilt (Unterbaugruppen
gelten als ein Pool). Bestelländerungen im Shop zählen nicht gegen das Buch
— die Abweichung fängt der Webhook bzw. der Abgleich. Der Shop muss für
alle Angebote „nicht weiterverkaufen" führen; für auftragsgefertigte
stellt KRNL das selbst ein, für Lagerartikel der Betreiber.

Tests: `tests/prozesse/release-schutz.test.ts` (u. a. 300 Schritte kaufen /
verspätet einlesen / melden in zufälliger Folge — in jedem Augenblick gilt
„verkauft + angeboten ≤ Bestand"), `tests/kontingent.test.ts`, und der
Lasttest gegen einen eigenständigen Shop-Nachbau
([lasttest/README.md](../../lasttest/README.md), Ergebnisse in
[release-neue-produkte.md](../release-neue-produkte.md)).

### Webhook-Verarbeitung unter Last (S4, 0135)

- **Exklusiv greifen**: jeder Lauf nimmt sich seine Ereignisse
  (`for update skip locked`) und setzt eine Frist von zwei Minuten;
  parallele Läufe überspringen sie, ein abgestürzter Lauf gibt sie nach der
  Frist von selbst zurück.
- **Bestellungen vor Bestands-Echos**; mehrere Ereignisse derselben
  Bestellung in einem Lauf werden einmal eingelesen.
- **Eine Bestellung zur Zeit** (Advisory-Lock je Bestellung): Shopify
  schickt `create` und `updated` gleichzeitig — das zweite sieht den
  fertigen Auftrag statt an der Eindeutigkeit zu scheitern. Zwei
  gleichzeitige Erstbestellungen desselben Kunden legen ihn nicht doppelt
  an.
- **Drosselung**: bei `THROTTLED`/429 wartet der Aufruf 0,7 / 1,5 / 3 s und
  wiederholt; reicht das nicht, kommt das Ereignis nach fünf Sekunden
  wieder, ohne einen Versuch zu verbrauchen.
- **Abrufe sparen**: alle Bestellungen eines Stapels kommen in einem Aufruf
  (`fetchOrders`). Ein Ereignis, dessen Stand (`updated_at`) KRNL schon
  eingelesen hat (`sales_orders.shopify_stand_at`, 0138), wird ohne Abruf
  erledigt — Shopify schickt zu jedem Kauf `create` und `updated`.
- **Payload als Objekt** (seit 27.11.): der Eingang speicherte den Inhalt
  doppelt verpackt, Bestands- und Produkt-Webhooks galten dadurch als
  „nicht verwertbar". Alte Zeilen werden beim Verarbeiten ausgepackt.
- **Reservierung mit Sperre** (`move_reserve … for update`): gleichzeitige
  Bestellungen reservieren dieselbe Ware nie doppelt.
- **Reservieren beim Eingang**: Shop-Bestellungen werden sofort bestätigt
  und reserviert, auch unbezahlt (Shopify hat da schon heruntergezählt).
  Unbezahltes (`PENDING`, `AUTHORIZED`, `VOIDED`, `EXPIRED`) ist nicht
  versandbereit, Packtisch und Label verweigern, die Datenbank lässt das
  Ausbuchen nicht zu — bis Shopify die Zahlung meldet.

### Zweitangebote — eigene Meldung je Angebot der SKU (0106)

*Seit 0136 teilen sich Hauptangebot und Zweitangebote den Bestand
(Kontingent) — vorher bekam jedes die volle Menge.*

Eine SKU ist genau ein Artikel (Abschnitt „Produkt-Sync" unten), im Shop
kann sie aber in mehreren Angeboten stecken: in der Bestandteil-Liste eines
Bundles aus Shopifys Bundles-App („ANVIL NATIVE 75 - Black Week Editions")
oder in einer Aktions-Edition. Die Bundles-App rechnet die
Bundle-Verfügbarkeit aus den Bestandteilen — bis 2026-10-01 bekam aber nur
das verknüpfte Angebot (`product_variants.shopify_variant_id`) den Bestand
(Entscheidungslog 2026-10-01, „Adresse prüfen (DHL validate) und Bestand an
Zweitangebote").

- **Gemerkt** in `shopify_zweitangebote`: je weiterem Angebot der Artikel
  (`variant_id`), die eigene Shop-Variante, ihr InventoryItem, der Titel
  des Shop-Produkts und der gemeldete Stand.
- **Gefunden** beim Produktimport (Varianten, deren SKU schon einem Artikel
  gehört — auch die doppelte SKU im selben Produkt; der Webhook
  `products/update` meldet so eine Variante als Zweitangebot statt als
  Klärfall) und beim Lesen des Shop-Stands (viertelstündlich im Reconcile
  und „Shop-Stand holen": unverknüpfte Shop-Variante, deren SKU — sonst der
  Barcode — ein aktiver Artikel trägt). **Bundles** selbst
  (`hasVariantsThatRequiresComponents`) sind nie Zweitangebote.
- **Gemeldet** wird jedem Zweitangebot `shopify_soll_menge_zweitangebot()`:
  je Angebot steuerbar — auto (Standard) = dieselbe Menge wie der Artikel
  mit allen Regeln aus 0101, immer = Deckel, aus = 0. So lässt sich eine
  abgelaufene Aktion („Black Week Editions") abschalten, ohne den Artikel
  abzuschalten (Registry-Aktion `verkauf.shop_zweitangebot_setzen`, Karte
  „Zweitangebote" in der Shop-Verfügbarkeit).
- **Eigene Mutation** nach der Hauptmeldung, gleiche Mechanik
  (`inventorySetQuantities`, nur Änderungen gegenüber `pushed_qty`). Lehnt
  Shopify ein Angebot ab (z. B. am Standort nicht geführt), kommen Artikel
  und übrige Angebote trotzdem an: das Angebot trägt den Grund
  (`push_fehler`, in der Shop-Verfügbarkeit rot) und wird erst bei einer
  neuen Menge wieder versucht. Das Job-Ergebnis nennt „Zweitangebote: x von
  y gemeldet".
- **Made-to-Order**: Zweitangebote einer Tastatur werden wie die Tastatur
  einmal auf „Menge verfolgen / nicht ohne Bestand verkaufen" gestellt —
  sonst verkaufte das Bundle weiter, obwohl die Tastatur bei 0 steht.
  Der Webhook `inventory_levels/update` behandelt ihr InventoryItem wie das
  eines Artikels (zu viel → sofort korrigieren, zu wenig → nur merken).
- **Modi unverändert**: „nur lesen" sendet nichts; im **Probelauf** steht
  ein eigener Eintrag „Bestand an Zweitangebote" mit Artikel und Shop-Angebot
  in der Debug-Box, gegen einen eigenen Probe-Stand (`probe_qty`);
  „schreiben" sendet.

### Made-to-Order (Tastaturen) — baubare Menge statt Bestand (0100)

Tastaturen werden auf Auftrag gefertigt (Route Fertigen + Auf Auftrag,
aktive Stückliste): ihr Lagerbestand ist immer 0, verkauft werden sie
trotzdem. Früher hatte Shopify für sie gar keinen Bestandsabgleich.

- **Rechnung** `baubar(variante)`: über die gefilterte Stückliste je Teil
  freier Bestand ÷ Menge je Stück, das Minimum ist die baubare Menge, das
  Teil der Engpass. Halbfabrikate mit eigener Stückliste zählen ihren
  freien Bestand plus das daraus Baubare (bis Tiefe 3). Offene Aufträge sind
  eingerechnet: ihre Fertigungsaufträge reservieren die Teile.
- **Meldung** `shopify_soll_menge()` je Einstellung
  (`settings.shopify.mto`, Einstellungen → Schnittstellen, Karte
  „Made-to-Order an Shopify"): „baubar" (Standard) = baubare Menge + freier
  Bestand des Fertigprodukts − Puffer (Standard 2), höchstens Deckel (99);
  „fest" = der Deckel, solange mehr als der Puffer baubar ist, sonst 0.
  „baubar" ist sicherer: Shopify zieht bei jeder Bestellung selbst ab und
  stoppt bei 0, auch bevor KRNL neu gemeldet hat.
- **Geteilte Teile** (Clicky Blue in 36 Varianten): jede Variante zeigt die
  volle baubare Menge; nach jeder Bestellung sinken alle sofort (Anstoß),
  der Puffer fängt die Sekunden dazwischen ab — für Releases gern höher.
- **Einrichtung in Shopify**: beim ersten Abgleich stellt KRNL jede
  Made-to-Order-Variante auf „Menge verfolgen" und „nicht ohne Bestand
  verkaufen" (`productVariantsBulkUpdate`, `inventoryPolicy: DENY`,
  `inventoryItem.tracked`), gemerkt in
  `shopify_inventory_state.mto_eingerichtet_at`.
- **Vorschau** auf derselben Karte: Varianten, ausverkauft, knapp, Engpässe
  und je Variante baubar / Engpass / an Shopify / zuletzt gemeldet — auch im
  Modus „nur lesen", vor dem Scharfschalten.

### Probelauf vor dem Scharfschalten (0102)

Dritter Modus neben „nur lesen" und „schreiben" (Einstellungen →
Schnittstellen → Shopify): **Probelauf**. KRNL arbeitet, als wäre es scharf
— Bestandsabgleich, Versandmeldungen, Made-to-Order-Einrichtung,
Produkt-Push —, sendet aber **nichts**:

- **Einzige Ausnahme (seit 2026-11-27): Webhook-Abos.** „Webhooks
  registrieren" geht auch im Probelauf wirklich an den Shop
  (`imProbelaufErlaubt` in `shopify-modus.ts`): ein Abo ändert im Shop
  nichts, richtet aber den Eingang ein — Bestellungen, Stornos,
  Bestands- und Produktänderungen und der Fulfillment-Halt kommen dann in
  Sekunden statt über den viertelstündlichen Abgleich. In „nur lesen"
  bleibt die Registrierung gesperrt.
- **Eine Naht**: `shopifyGraphQL()` sendet im Probelauf keine Mutation,
  sondern protokolliert sie als „würde senden" (`api_transactions`, kind
  `probe:<operation>`, mit allen Variablen) und wirft `ShopifyProbelauf`;
  der Job-Runner hakt den Job als erledigt ab (wie „nur lesen", kein
  Nachlauf nach dem Umschalten).
- **Bestandsabgleich** rechnet wie scharf, protokolliert aber je Runde nur
  die Änderungen mit Artikelnamen („Tastatur Blau: 5 → 4") gegen einen
  eigenen Probe-Stand (`probe_qty`, `probe_eingerichtet_at`). `pushed_qty`
  und `mto_eingerichtet_at` bleiben unberührt — beim Scharfschalten wird
  alles einmal wirklich gemeldet und eingerichtet.
- **Auslöser** wie scharf: nach jeder importierten Bestellung, jede Minute,
  und **nach jeder KRNL-Aktion** (Torwächter stößt an, die Server-Aktion
  arbeitet den Job direkt nach der Antwort ab) — auch im Schreibmodus, damit
  Änderungen in KRNL (Inventur, Wareneingang, Regeln) in Sekunden im Shop
  sind.
- **Debug-Box** unten rechts auf jeder Seite (nur Admins, nur im
  Probelauf): live alle drei Sekunden, was an Shopify gegangen wäre, je
  Eintrag aufklappbar; „Jetzt neu berechnen" rechnet sofort in KRNL neu, was
  gemeldet würde (sendet nichts), „Leeren" blendet
  Älteres aus. Quelle: `/api/shopify/probe`, Anzeige `probe-anzeige.ts`.

### Shop-Verfügbarkeit: Regeln und Ansicht (0101)

**Verkauf → Shop-Verfügbarkeit** (`/verkauf/shop-verfuegbarkeit`) zeigt, was
Shopify bekommt — aufgebaut wie die Produktseite im Shop.

**Drei Ansichten statt Listen untereinander** (seit 2026-11-27, Umschalter
oben, `?ansicht=`): **Tastaturen** (Projekte mit Farb-Pills, Standard),
**Teile und Artikel** und **Zweitangebote**. „Teile und Artikel" ist EINE
Liste aus den früheren Karten „Teile-Regeln" und „Weitere Shop-Artikel":
jeder Artikel, der in der Stückliste einer Shop-Tastatur steckt, selbst im
Shop angeboten wird oder beides — mit den Filtern **Stücklistenartikel
ja/nein** (`?stl=`) und **Shopartikel ja/nein** (`?shop=`), Suche über Name
und Artikelnummer (`?q=`) und Seiten (10/25/100). Die Regel-Felder je Zeile
richten sich nach dem Artikel: „aus unter" und „zurückhalten" immer,
Steuerung, Rückhalt und Höchstmenge nur bei Shopartikeln. Zusammenführen und
Filtern rein in `shop-artikel-liste.ts` (Test `tests/shop-artikel-liste.test.ts`).

- **Projekte mit Farb-Pills**: Shopify erlaubt je Produkt nur begrenzt viele
  Varianten, darum ist jede Gehäusefarbe der NATIVE 75 ein eigenes
  Shopify-Produkt (Phoenix Gold, Cosmic Purple …). `product_templates.projekt`
  fasst sie wie im Shop zusammen; je Pill Ampel und „aktiv x/y · bis N".
- **Kompakt seit 2026-11-27:** die Karte eines Projekts trägt „Verkauf
  starten/stoppen" in der Kopfzeile; der gewählte Artikel hat eine
  Einstellzeile (an Shopify, Shop-Projekt, Gewicht), die Teile, die in jeder
  Variante des Artikels verbaut sind („In jeder Variante verbaut", seit
  2026-11-28 mit dem Hinweis, mit wie vielen weiteren Artikeln ein Teil
  seinen Bestand teilt), stehen als eine aufklappbare Zeile mit dem Engpass, und die Optionen
  stehen nebeneinander als dichte Zeilen — je Wert Zustand, Gewicht und
  „Sperren". Teile-Details eines Werts stehen im Tooltip; im Text steht nur
  der Engpass, wenn der Wert ausverkauft ist. Ob Sperren und Gewichte für
  „nur diese Farbe" oder „alle Farben" gelten, ist ein Umschalter über den
  Optionen (`?alle=1`) statt eines Häkchens je Zeile. Die Beschreibung der
  Inhalte darunter gilt weiter:
- **Optionen als Chips** (Keycap Set, Mounting Plate, Switches) für die
  gewählte Farbe: unter jedem Wert die Teile, die er laut Stückliste braucht
  (aus den Variantenfiltern), ihr freier Bestand, die Regel und „reicht für
  N", der Zustand (aktiv bis N / ausverkauft · Material / gesperrt) und der
  gelesene Shop-Stand („im Shop jetzt: x von y verkaufbar"). Gemeinsame
  Teile (ohne Filter, z. B. das Farb-Gehäuse) stehen darüber.
- **Regeln** (alle über Registry-Aktionen `verkauf.shop_*`, jede stößt sofort
  einen Abgleich an; wirken nur für den Shop, die Fertigung sieht weiter
  den echten Bestand):
  - **Teil**: Schwelle „ausverkauft unter N" (`shop_oos_unter`: nur was
    darüber liegt, zählt — Blue Cases unter 2 → alles mit Blue Case weg) und
    zwei getrennte Schalter (seit 2026-11-27, 0142 — vorher ein Häkchen
    „zurückhalten" mit zwei möglichen Bedeutungen):
    **„Für den Shop sperren"** (`shop_zurueckhalten`: das Teil zählt als 0 —
    auch jede Tastatur, die es braucht, ist ausverkauft; Yellow Cases) und
    **„Nicht einzeln verkaufen"** (`shop_nicht_einzeln`, nur Shopartikel:
    der eigene Shop-Eintrag bekommt 0, Tastaturen mit dem Teil rechnen mit
    dem vollen Bestand). Dieselben Felder stehen mit ausgeschriebener
    Erklärung auch am Produkt bzw. an der Variante (Karte
    „Shop-Verfügbarkeit", `components/shop-regel-karte.tsx`).
    Weil die Sperre damit ganze Tastaturen aus dem Verkauf nimmt, steht seit
    2026-11-28 an beiden Stellen, an denen sie gesetzt wird, ein sichtbarer
    Hinweis mit der Zahl der betroffenen Tastaturen; wer nur den
    Einzelartikel meint, nimmt „Nicht einzeln verkaufen".
  - **Artikel / Variante**: `shop_modus` auto (berechnet), **immer**
    (Deckel — Switch-Tester; der 3D-Druck ist schnell nachgebaut), **aus**
    (0 — Black Week Editions); die Variante überstimmt den Artikel.
  - **Verkauf starten / stoppen** (seit 2026-11-27, Knöpfe an jeder Karte
    der Ansicht „Tastaturen", `verkauf.shop_verkauf_schalten`): stellt alle
    Artikel der Karte — also des Shop-Projekts — in einem Schritt auf
    „berechnet" bzw. „aus" und stößt einen Abgleich an. So gehen neue
    Tastaturen, deren Shop-Seiten schon mit Bestand 0 stehen, per Knopfdruck
    in den Verkauf. Das Shop-Projekt lässt sich für mehrere Produkte auf
    einmal in der Produktliste setzen (`produkte.shop_projekt_setzen`).
  - **Optionswert** deaktivieren (`shop_option_sperren`), wahlweise in allen
    Farben des Projekts (gleicher Options- und Wertname).
  - Lagerware (Zubehör, einzeln verkaufte Switches) in „Teile und
    Artikel" (Filter Shopartikel: ja): dieselben Regeln auf den eigenen Bestand.
  - **Einzelverkauf eines Teils** (0133, dieselbe Tabelle): **Rückhalt**
    (`shop_rueckhalt`: so viele Stück bleiben der Fertigung — einzeln
    verkaufbar ist nur, was darüber liegt) und **Höchstmenge**
    (`shop_hoechstmenge`: nie mehr gleichzeitig anbieten). Gilt nur für den
    Shop-Eintrag des Teils selbst; Tastaturen mit diesem Teil rechnen
    weiter mit dem vollen freien Bestand. Ein Teil bleibt damit EIN Artikel
    mit EINEM Bestand, auch wenn es einzeln verkauft wird.
  - **Zweitangebote** (0106, Karte „Zweitangebote"): je weiterem
    Shop-Angebot derselben SKU wie der Artikel / immer / aus, mit Soll,
    zuletzt gemeldet, Shop-Stand und einer Ablehnung durch Shopify.
- **Shop-Stand holen** (`verkauf.shop_stand_holen`, nur lesend — auch im
  Modus „nur lesen"; zusätzlich viertelstündlich im Reconcile): je Variante
  Menge, availableForSale, Mengenverfolgung, inventoryPolicy und
  Produktstatus nach `shopify_inventory_state` — so steht Ist neben Soll,
  bevor Shopify scharfgeschaltet wird. Nebenbei findet er Zweitangebote
  (unverknüpfte Shop-Varianten mit der SKU eines Artikels, 0106).
- Rechnung: `shopify_soll_menge()` prüft in dieser Reihenfolge aus → 0,
  immer → Deckel, gesperrter Optionswert → 0, Lagerware →
  `shop_einzelverkauf` (`shop_frei` − Rückhalt, höchstens Höchstmenge),
  Made-to-Order → `baubar(…, 0, true)` (Teile mit Schwelle/zurückhalten) +
  eigener nutzbarer Bestand, minus Puffer, höchstens Deckel.

## Shopify — Produkt-Sync (beide Richtungen, laufend)

- **ERP → Shop**: „In Shopify anlegen" am Produkt legt Produkt samt Varianten
  an (Attribute → Optionen, Preis = Listenpreis + Aufpreis, SKU/Barcode,
  Beschreibung) und verknüpft über die SKU — ein ausdrücklicher Knopf, der
  Schreibrecht auf Produkte braucht. **Einen laufenden Abgleich gibt es nicht
  mehr (seit 2026-12-01):** Speichern am Produkt überträgt nichts an den
  Shop. Titel, Beschreibung, Preise, Artikelnummer und Barcode führt im Shop
  der Shop. KRNL schreibt an Shopify nur Bestand (baubare Menge),
  Fulfillment/Tracking und die Webhook-Anmeldung; die geschlossene Liste der
  Schreibzugriffe hält `tests/shopify-schreibzugriffe.test.ts` fest.
- **Shop → ERP**: Webhooks `products/create` und `products/update` gleichen
  sofort ab (`aktualisiereProduktAusShopify`): verknüpfte Produkte folgen dem
  Shop bei Titel und Preisen. **Artikelnummer und Barcode führt KRNL**
  (seit 2026-11-28): der Shop füllt nur, was in KRNL leer ist — er
  überschreibt und leert nichts. Shop-Zählnummern der Form `SH` + Ziffern
  gelten dabei nicht als Artikelnummer und werden nie übernommen. Die Variantennamen ziehen bei einer
  Umbenennung von selbst nach (Migration 0145). Neue Shop-Varianten werden per
  SKU/Barcode angekoppelt, Unzuordenbares steht als Klärfall am Produkt;
  unbekannte Produkte laufen durch Verknüpfen/Anlegen wie die Erstübernahme.
- **Erstübernahme**: Knopf auf dem Monitor holt den kompletten Shop-Katalog
  in Häppchen (verknüpfen per SKU/Barcode, sonst anlegen inkl. Attributen).
- **Eine SKU, ein Artikel — Bundles und Zweitangebote** (Entscheidungslog
  2026-09-29): Führen zwei Shop-Angebote dieselbe SKU (typisch: die
  Bestandteil-Liste eines Bundles aus Shopifys Bundles-App trägt die SKUs
  der eigentlichen Tastaturen), wird die SKU nur **einmal** Artikel. Das
  weitere Angebot ist ein *Zweitangebot*: seine Variante wird nicht angelegt
  bzw. am neuen Produkt archiviert, Bestellungen finden den Artikel über die
  SKU (`matchVariant`). Früher scheiterte daran das ganze Produkt am
  Eindeutigkeits-Index — samt seiner eindeutigen Varianten.
  - Die Erstübernahme läuft in **zwei Durchgängen**: erst eigenständige
    Produkte, dann Bundle-Bestandteile (`productParents` nicht leer). So
    gehört der Artikel dem normalen Produkt, nicht der Bundle-Liste.
  - **Bundles selbst** (`hasVariantsThatRequiresComponents`) werden nie
    angelegt: Shopify liefert in Bestellungen die Bestandteile als eigene
    Positionen (`LineItem.lineItemGroup`), das Bundle ist kein Lagerartikel.
  - Doppelte SKUs **innerhalb** eines Produkts: die erste Variante wird
    Artikel, die weitere archiviert. Varianten ohne SKU sind nie Duplikate.
  - Das Ergebnis (Monitor-Karte, Job-Protokoll) nennt Zweitangebote und
    Bundles; am angelegten Produkt steht ein Protokolleintrag mit den SKUs.
  - **Seit 0106 gemerkt und im Bestand:** Zweitangebote stehen in
    `shopify_zweitangebote` und bekommen bei jedem Abgleich dieselbe Menge
    wie ihr Artikel (Abschnitt „Zweitangebote" oben). Bis dahin meldete der
    Bestands-Push nur an das verknüpfte Angebot.

## E-Mail (Einkauf)

Resend + React-Email-Vorlage „Bestellung": Betreff `Bestellung {number} — {Firmenname}`, Bestell-PDF als Anhang, Empfänger = Lieferanten-E-Mail, Reply-To = Einkaufs-Postfach. Versand als Outbox-Job (Retry bei Fehlern), Protokoll am Beleg. Ebenfalls über diesen Kanal: DHL-Retourenlabel-Mail an Kunden (siehe Versand-Modul).

## Mailverlauf — was das System verschickt (seit 2026-12-10, 0163)

Jede E-Mail, die KRNL über `sendMail` (Resend) verschickt, steht mit
Empfänger, Betreff, Inhalt, Anlass und Beleg in `system_mails`. Geschrieben
wird an genau einer Stelle (`modules/integrationen/mail.ts` ruft
`mailProtokollieren`), ein Fehler beim Protokollieren bricht den Versand
nicht. Status: `gesendet`, `nicht_versendet` (kein `RESEND_API_KEY` — die
Mail ist nie beim Empfänger angekommen), `fehler` (Maildienst hat
abgelehnt; der Outbox-Job wiederholt, jeder Versuch ist eine Zeile).

| Anlass | Empfänger | Beleg |
| --- | --- | --- |
| Eingangsbestätigung Reparaturanfrage | Kunde | Vorgang |
| Retourenlabel | Kunde | Reparaturauftrag bzw. Rücksendung |
| Eingangsbestätigung / Ablehnung Rücksendeanfrage | Kunde | Rücksendung |
| Bestellung an Lieferant | Lieferant | Bestellung |
| Hinweis an den Service (neue Reparaturanfrage) | intern | Vorgang |
| Hinweis neue Registrierung | intern | — |

Anzeige: Karte „E-Mails vom System" (`components/mail-verlauf.tsx`) an
Vorgang, Reparaturauftrag, Verkaufsauftrag, Lieferung und Rücksendung —
jeweils mit den Mails der fachlich zugehörigen Belege — und gesammelt im
Kunden-Cockpit. Eine neue System-Mail braucht einen Eintrag in
`MAIL_ANLAESSE` (`modules/shared/mail-verlauf.ts`) und nennt ihn im
`bezug` des Aufrufs; ohne ihn baut der Code nicht.

Nicht im Verlauf: Bestell- und Versandbestätigungen (verschickt Shopify),
die Lieferantenpost des Einkaufspostfachs (`mail_*`) und die Kundenpost
des Supports.

## Peak-Modus (seit 2026-11-29)

Für Produktstarts und Aktionen: ein geplantes Zeitfenster, in dem der
Shop-Weg (Bestellung → Reservierung → Sperre → Bestandsmeldung) Vorrang hat.
Bedient wird er über den Knopf **Peak** oben rechts in der Kopfzeile (nur
Administratoren; alle anderen sehen „Peak bis 18:00").

**Ablauf:** Beginn und Ende wählen (ein Beginn in der Vergangenheit heißt:
ab sofort; höchstens 12 Stunden) → „Check starten und einschalten" → der
Vorab-Check läuft → bei grünem oder gelbem Licht ist der Peak aktiv bzw.
geplant. Bei Rot bleibt er aus; „Trotzdem einschalten" übersteuert das
bewusst. Ein geplanter Peak prüft sich zum Beginn noch einmal selbst und
meldet das Ergebnis per Telegram. Das Fenster endet von selbst; „Peak
beenden" kürzt es sofort.

**Vorab-Check** (`src/modules/einstellungen/peak-check.ts`):

| Punkt | Rot, wenn | Gelb, wenn |
|---|---|---|
| Datenbank | antwortet nicht | langsam, viele Verbindungen, Abfrage über 10 s |
| Shopify-Verbindung | nicht angebunden oder nicht erreichbar | — |
| Schreibmodus | „lesen" oder „Probelauf" — eine Sperre käme im Shop nicht an | — |
| Webhooks des Shops | Abos für Bestellungen fehlen oder zeigen woandershin | andere Abos fehlen |
| Eingang | — | Meldungen liegen über 2 Minuten oder sind gescheitert |
| Warteschlange | — | Aufgaben warten über 2 Minuten, hängen oder Shop-Aufgaben scheiterten |
| Zeitplaner | Minutentakt steht seit über 3 Minuten | noch kein Lauf gesehen, Viertelstunden-Abgleich überfällig |
| Bestandsabgleich | — | letzte Meldung oder letzter Shop-Stand älter als 20 Minuten |
| Sperre knapper Varianten | — | Not-Aus ist aktiv |
| Shop und KRNL | Angebote im Shop kaufbar, obwohl KRNL 0 meldet | im Shop ausverkauft, obwohl KRNL eine Menge meldet |
| DHL, Druck, Telegram | — | nicht erreichbar (Telegram auch: nicht eingerichtet) |

**Im Fenster:**

- **Zuerst** (gilt immer, auch ohne Peak): die Jobs `shopify_inventory_push`,
  `shopify_bestellung_nachziehen`, `shopify_fulfillment_create`.
- **Ruht und wird nachgeholt:** die geplanten Aufgaben `mail`, `ki`,
  `tracking` und alle Jobs mit `peak: 'pause'` im Job-Katalog.
- **Ruht ohne Nachholen:** der Produktabgleich bei der Shop-Meldung
  „Produkt geändert" (`products/update`). Der Shop schickt sie bei jedem
  Verkauf, und jeder Abgleich holt das ganze Produkt mit allen Varianten —
  im Ansturm etwa die Hälfte des Shop-Kontingents je Bestellung. Die
  Meldung wird als übersprungen abgeschlossen (nichts staut sich); die
  nächste Produktmeldung nach dem Peak gleicht das Produkt wieder ab. Neue
  Produkte (`products/create`) werden weiter angelegt.
- **Gesperrt** (Meldung „Peak-Modus bis …"): Aktionen mit `imPeak:
  'gesperrt'` — Historien-Import, Odoo-Übernahmen, Preise nachziehen,
  Postfach- und Versandabgleich von Hand, Demodaten, Betriebsdaten
  löschen, Werkszustand — und der KI-Chat. Die Seiten
  „Kennzahlen" und „Bestandsabgleich — alle Shop-Varianten" laden nur über
  „trotzdem jetzt laden".
- **Läuft unverändert:** Nachholer, Abgleich mit dem Shop, Shop-Stand-Abruf,
  Dienste-Wächter, Verkauf, Versand, Fertigung, Shop-Verfügbarkeit, Not-Aus,
  „Verkauf stoppen", „Shop-Stand lesen".

Neue Jobs müssen im Katalog `peak` setzen (Pflichtfeld, sonst bricht der
Typecheck); neue schwere Aktionen bekommen `imPeak: 'gesperrt'` — die Liste
ist in `tests/peak-modus.test.ts` geschlossen festgehalten.

**Peak-Probe** (`npm run test:peak`): lässt die Prozess-Tests in einem
aktiven Peak-Fenster laufen und belegt, dass der Peak am Tagesgeschäft
nichts abstellt. Was bewusst ruht oder gesperrt ist, steht mit Grund in
`scripts/peak-probe.mjs`.

**Bestände im Peak:** einen Artikel anpassen geht immer — auf der
Produktseite („Bestand anpassen") oder unter Lager → Inventur (Zählung
erfassen, Differenz buchen), ebenso Wareneingang und Ausschuss. Ist ein Teil
knapper als gedacht, ist das der Weg, den Verkauf zu bremsen; die
Bestandsmeldung an den Shop läuft danach mit Vorrang. Gesperrt sind nur die
Massenwege: Bestandsübernahme und „Fertigbestand zurücknehmen" aus Odoo
sowie eine Sprach-Sammlung mit mehreren Buchungen auf einen Schlag.

## Einrichtung und Monitoring

**Einrichtung** steht unter Einstellungen → Schnittstellen
(`/einstellungen/anbindungen`, seit 2026-09-26): je Anbindung, welche
Umgebungsvariablen gesetzt sind (nur Namen, nie Werte), was der
Dienste-Wächter zuletzt gesehen hat, der Shopify-Modus lesen/schreiben, die
**Webhook-Registrierung** (Registry-Aktion `integrationen.webhooks_registrieren`,
nur https, im Lesemodus gesperrt) und die Einrichtungshinweise der App.

**Betrieb** zeigt der Ereignis-Monitor (`/integrationen`): letzte Webhooks
(Status, Fehler), offene/fehlgeschlagene Jobs mit Retry-Button, nicht
zugeordnete Shopify-Zeilen, letzter Reconciliation-Lauf, Bestandsabgleich,
Erstübernahme, Dienste-Wächter, DHL-Sendungsfehler. Die Kacheln Shopify und DHL
verlinken auf die Schnittstellen. Jeder endgültig fehlgeschlagene Job und jede
unzugeordnete Shopify-Zeile zählt in den Header-Status („n Vorgänge brauchen
Aufmerksamkeit") und ins Navigations-Badge.

### Querverweise im Monitor (seit 2026-10-01)

Webhook-Ereignisse und nicht zugeordnete Positionen führen zum Auftrag, der
aus der Shopify-Order entstand (`sales_orders.shopify_order_id`); Abweichungen
im Bestandsabgleich zur Variante; im Shopify-Import der Kunde zum Kontakt,
sobald der Auftrag im ERP ist. Im Transaktionsprotokoll wird die Referenz
zum Beleg aufgelöst (Auftrag, RMA, Lieferung, Bestellung — ein Query für die
ganze Seite).

### Telegram-Benachrichtigungen (seit 0084)

Ein Telegram-Bot des Betreibers bekommt Push-Nachrichten — der einzige Kanal
nach außen. Zugangsdaten als Umgebungsvariablen `TELEGRAM_BOT_TOKEN` und
`TELEGRAM_CHAT_ID` (Chat-ID über Einstellungen → Benachrichtigungen →
„Chat-IDs ermitteln", nachdem man dem Bot einmal geschrieben hat);
`TELEGRAM_FAKE=1` sendet nichts und meldet Erfolg (Tests, lokal).

| Ereignis | Schlüssel | Wann |
|---|---|---|
| Anmeldung (Name, Rolle, Zeit, IP, Browser · System, Methode) | `login:<sitzung>` | sofort nach der Anmeldung (`after()`), spätestens mit dem nächsten Cron |
| Fehlversuche je Konto (Passwort oder Code falsch) | `fehlversuch:<konto>:<Viertelstunde>` | gebündelt: zwei Minuten nach dem letzten Versuch, eine Nachricht je Konto und Viertelstunde mit Endstand |
| Kontosperre (Drossel erreicht) | `sperre:<konto>:<Viertelstunde>` | sofort |
| Job endgültig fehlgeschlagen | `job:<id>:<versuch>` | mit dem Cron `jobs`, genau einmal je Versuchszähler |
| Dienststörung / Entstörung | `dienst:<name>:<zustand>:<seit>` | Dienste-Wächter (0085) |
| Zulauf-Sendung abholbereit, zugestellt, Zustellung fehlgeschlagen, Problem, abgelaufen (Sendung, Bestellung/Eingangssendung, Lieferant, letztes Ereignis, Link) | `zulauf:<verfolgung>:<status>` | Zulauf-Sendungsverfolgung (0112/0114), bei jedem Zustandswechsel genau einmal |
| Sicherheits-Check: Lücken ab „hoch" in den ausgelieferten Abhängigkeiten, fehlendes Betriebs-Geheimnis, aktives Startkonto, Admins ohne zweiten Faktor, ab 30 Fehlanmeldungen oder 60 Portal-Fehlsuchen in 24 Stunden | `sicherheit:<Tag>` | täglich morgens (Cron `sicherheit`, Job `sicherheits_check`, 0132) — **nur bei Befunden**, einmal je Tag, solange ein Punkt offen ist |

| Fällige Aufgabe der Verwaltung (Rolle `admin` oder einem Admin zugeteilt): Titel, Beschreibung, Link | `aufgabe:<ID>:<Tag>` | am Fälligkeitstag zur Uhrzeit der Aufgabe, ohne Uhrzeit um 8 Uhr (Cron `jobs`, `faelligeAufgabenMelden`, 0140) — einmal je Aufgabe und Termin; nur was in den letzten 24 Stunden fällig wurde |

Die Meldungen liegen in der Outbox `benachrichtigungen` (Status offen /
gesendet / übersprungen / fehlgeschlagen, 30 Tage, KI-Sperrliste); der Cron
`jobs` sendet jede Minute, Sendefehler wiederholen mit Backoff bis fünf
Versuche. Schalter je Ereignisart unter Einstellungen → Benachrichtigungen
gelten beim Senden. Jeder Versand steht im Transaktionslog (System
`telegram`). Testnachricht: Knopf auf derselben Karte.

### Dienste-Wächter (seit 0085)

Der Cron `wache` (alle fünf Minuten, `/api/cron?task=wache`) prüft jeden
konfigurierten Dienst aktiv — DHL (Token), Shopify (`{ shop { name } }`,
läuft auch im Lesemodus), Resend, Anthropic, OpenAI, Telegram (`getMe`),
Druckbrücke (Agent-Heartbeat jünger als 15 Minuten) — parallel mit 8 s
Zeitlimit und hält den Zustand in `dienst_status`. **Gestört** gilt ein
Dienst ab dem zweiten Fehlschlag in Folge (ein Aussetzer flattert nicht),
**erreichbar** wieder beim ersten Erfolg; beides geht genau einmal als
Telegram-Meldung hinaus (Schlüssel `dienst:<name>:gestoert|ok:<seit>`),
die Entstörung mit Dauer. Nicht konfigurierte Dienste stehen als „nicht
konfiguriert" und melden nie.

Sichtbar: Header-Status („Störung: DHL, …" vor jeder Zählerei) und die Karte
„Dienste" auf dieser Seite mit „Jetzt prüfen". Fällt die Datenbank selbst
aus, sendet der Cron direkt an Telegram — höchstens viermal je Stunde.
Kosten: DHL-Token und Shopify-Abfrage stehen je Lauf im Transaktionslog.

## Abnahmekriterien

1. Webhook mit gültiger HMAC wird gespeichert und verarbeitet; ungültige Signatur ⇒ 401, kein Event; Duplikat (gleiche Webhook-Id) ⇒ genau ein Auftrag.
2. Bezahlte Shopify-Order mit 1 Tastatur-Variante ⇒ Auftrag in `sale`, Lieferung + MO existieren, Kunde angelegt/aktualisiert, Adresse mit getrennter Hausnummer.
3. Order mit unbekannter SKU ⇒ Eintrag in `shopify_unmatched_lines`, sichtbar in der Monitoring-UI; nach manueller Zuordnung läuft der Import durch und die Zuordnung ist dauerhaft gespeichert.
4. Reconciliation legt eine Order an, deren Webhook absichtlich verworfen wurde.
5. `orders/cancelled` storniert den Auftrag samt offener Lieferung, nicht begonnener Fertigung und nicht übergebener DHL-Sendung; ein Storno aus KRNL heraus ist für Shop-Aufträge nicht möglich.
6. (Fulfillment-Rückmeldung: siehe Abnahmekriterien im Versand-Modul.)
