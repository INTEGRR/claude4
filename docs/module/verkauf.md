# Modul Verkauf

Referenzverhalten: [docs/odoo-referenz/verkauf.md](../odoo-referenz/verkauf.md)

## Zweck

Verkaufsaufträge verwalten — bei uns entstehen sie fast ausschließlich **automatisch aus Shopify** (bereits bezahlt, direkt im Status „Verkaufsauftrag"). Manuelles Anlegen muss trotzdem möglich sein (B2B, Sonderfälle).

## Status-Maschine (`sales_orders.state`)

```
draft ──(Per E-Mail senden)──▶ sent
draft/sent ──(Bestätigen)──▶ sale ──(Stornieren — nur manuelle Aufträge)──▶ cancel
Shop-Auftrag ──(Storno/Erstattung in Shopify → Webhook)──▶ cancel
cancel/sent ──(Auf Angebot zurücksetzen — nur manuelle Aufträge)──▶ draft
sale: Sperren/Entsperren über Flag `locked` (kein eigener Status — Odoo-18-Verhalten)
```

- **Bestätigen** (`confirm_sales_order`):
  1. Nummer aus Sequenz (falls noch keine), Status → `sale`.
  2. **Lieferauftrag anlegen**: ein Picking (Vorgangsart Warenausgang, `WH/Stock → Partner/Kunden`) mit einem Move je lagergeführter Position; Status `confirmed`, Reservierung gemäß Vorgangsart.
  3. **Fertigung anlegen (MTO)**: für jede Position, deren Produkt `route_manufacture + route_mto` hat und eine aktive Stückliste besitzt → ein Fertigungsauftrag je Position (Variante, Menge, `sales_order_id` als Quellbeleg), Status direkt `confirmed`. Odoo-Verhalten: MTO beschafft auch bei vorhandenem Bestand.
  4. Produkte ohne Fertigungsroute werden nur über den Lieferauftrag bedient (ab Lager).
- **Stornieren** (`cancel_sales_order`, Stand 0110): offene Lieferungen samt Reservierung → `cancel`; nicht begonnene Fertigungsaufträge werden storniert (seit 0029), angebrochene bleiben mit Hinweis; offene Druckaufträge und wartende Shop-Rückmeldungen werden zurückgezogen; danach storniert der Nachlauf DHL-Labels nicht übergebener Sendungen (ausgebucht, aber nicht übergeben → Aufgabe fürs Lager). **Shop-Aufträge storniert Shopify** (Entscheidungslog 2026-10-02): kein Knopf, sondern der Link „In Shopify stornieren"; KRNL meldet keinen Storno an Shopify.
- **Sperren**: `locked = true` → Beleg schreibgeschützt (UI + DB-Check in Update-Funktionen).

## Ohne Berechnung: kostenfreies Muster oder Leihgabe (Migration 0166, seit 2026-12-11)

Für Ware, die ohne Berechnung rausgeht: Muster an Presse, Influencer und
Ähnliches, oder eine Leihgabe. Der Ablauf ist derselbe wie bei jedem
Auftrag — Bestätigen, Fertigung, Lieferung, Versand —, nur berechnet wird
nichts.

- **Setzen:** am Auftrag unter „Details" im Feld **Abrechnung**
  „Kostenfreies Muster" oder „Leihgabe" wählen und speichern (Registry
  `verkauf.ohne_berechnung_setzen`, auch über `verkauf.kopf_aendern`). Geht
  im Angebot und am bestätigten Auftrag, solange noch nichts geliefert oder
  berechnet ist. Nicht bei Shop-Bestellungen — die rechnet der Shop ab.
- **Keine Rechnung:** die Automatik überspringt den Auftrag bei der
  Lieferung, „Rechnung erstellen" von Hand lehnt die Datenbank mit Grund
  ab. Also auch keine Fälligkeit, keine Mahnung, kein DATEV-Satz. In der
  Statusleiste des Auftrags fehlt die Stufe „Berechnet".
- **Positionen:** alle bekommen 100 % Rabatt
  (`sales_order_ohne_berechnung_setzen`), jede später hinzugefügte
  ebenfalls (Trigger). Der **Preis der Position bleibt stehen** — er ist
  der Warenwert. Zurück auf „Normal" = der Rabatt von vorher kommt zurück
  (`sales_order_lines.rabatt_vor_ohne_berechnung`).
- **Auswertungen:** 0 € Umsatz; Stückzahlen, Teilebedarf (Abverkauf) und
  Wareneinsatz zählen normal — die Marge sinkt um die Kosten.
- **Zoll (Drittland):** das Zolldokument nimmt den Preis der Position als
  Warenwert, nicht den rabattierten Betrag; Art der Sendung „Handelsware".
- **Leihgabe:** vorerst nur die Kennzeichnung. Rückgabe, Frist und Bestand
  beim Entleiher verfolgt KRNL nicht; kommt das Gerät zurück, wird es wie
  bisher von Hand eingebucht.
- **Finden:** Schild „Muster" bzw. „Leihgabe" in der Auftragsliste, Hinweis
  am Auftrag, Filterfeld „Muster oder Leihgabe" in der Filterleiste.
- **Wenn das Feld grau ist:** der Tooltip nennt den Grund
  (`sales_order_ohne_berechnung_aenderbar`) — gesperrt, storniert oder
  schon geliefert/berechnet. Danach hilft nur ein neuer Auftrag.

Tests: `tests/prozesse/ohne-berechnung.test.ts`.

## Auftragspositionen

Produkt-Auswahl auf **Varianten-Ebene** (Suche über SKU/Name inkl. Attributwerte). Felder: Variante, Beschreibung, Menge, Maßeinheit, Einzelpreis, Rabatt %, Steuersatz, berechnete Spalten **Geliefert** und **Abgerechnet**. Strukturzeilen `section`/`note` für Gliederung.

## Berechnete Status

- **Lieferstatus** (`delivery_status`): `pending` → `partial` → `full`, abgeleitet aus den Pickings (siehe Datenmodell). Anzeige als Badge in Liste + Formular.
- **Abrechnungsstatus** (`invoice_status`): `no` / `to_invoice` / `invoiced` gemäß Abrechnungspolitik des Produkts (Standard: nach bestellter Menge). Kundenrechnungen selbst sind im ersten Ausbau **nicht** enthalten (Shopify rechnet ab); das Feld hält den Weg frei.

## Shopify-Aufträge (siehe auch Modul Integrationen)

- `source = 'shopify'`, `shopify_order_id`/`shopify_order_name` gesetzt, Kunde per `shopify_customer_id`-Upsert.
- Bezahlte Shopify-Orders entstehen direkt in `sale` (Bestätigungslogik läuft identisch durch — Lieferung + MOs).
- Auf dem Formular: Link zur Order im Shopify-Admin, Anzeige der gesetzten Tags, Fulfillment-/Zahlungsstatus aus Shopify (read-only Info).
- Stornierte oder voll erstattete Shopify-Orders (`orders/cancelled`-Webhook) stornieren den Verkaufsauftrag samt allem Nachgelagerten (siehe Stornieren). Das ist der einzige Storno-Weg für Shop-Aufträge — Shopify führt. Gab es schon eine Rechnung (Ware versandt), bekommt jede gültige Rechnung ihre Storno-Gutschrift — bezahlt, weil der Shop erstattet hat (0115).
- **Positionen entfernen** (seit 0120): nur solange die Zeile weder geliefert noch abgerechnet noch in einer Retoure ist — sonst Korrektur über Retoure bzw. Gutschrift (`sales_order_line_entfernbar` liefert den Grund, das Formular blendet „Entfernen" dann aus). Seit 2026-10-17 ziehen Hinzufügen und Entfernen am bestätigten Auftrag Lieferung und Fertigung nach (`sales_order_lieferung_angleichen`, derselbe Weg wie eine Shop-Änderung). Wie Aufträge nach der Bestätigung geändert werden, regelt seit 0129 **Option (c)** ([Entscheidungsvorlage](../vorlagen/auftragsaenderung.md), Entscheidungslog 2026-10-17).
- **Positionen ändern nach Option (c)** (seit 0129): Shop-Aufträge ändert nur Shopify (Shopify-Admin „Bestellung bearbeiten“); KRNL lehnt Hinzufügen/Entfernen ab und zeigt am Auftrag den Link „In Shopify bearbeiten ↗“. Aufträge in KRNL (B2B) bleiben änderbar, solange keine Zeile geliefert ist; danach Korrektur über Retoure oder einen neuen Auftrag. Eine Quelle für den Grund: `sales_order_positionen_aenderbar` (Seite), `sales_order_guard_positionen` (Aktionen). Der Shop-Import schreibt Positionen direkt und ist nicht betroffen. Der Kopf (Verantwortlicher, Referenz, Termine) bleibt änderbar, solange der Auftrag weder gesperrt noch storniert ist.
- **Bestellung im Shop geändert** (seit 0115): Shopify-Bestelländerungen (anderes Case, Switches getauscht, Artikel dazu, Menge weniger) kommen über `orders/updated` an. Soll je Variante ist `currentQuantity`; Positionen, Lieferung und Fertigung folgen vor dem Versand ohne Beleg, nach der Rechnung entsteht die Gutschrift automatisch — Details unter **Kundenrechnungen** und im Modul Integrationen.
- **Versand außerhalb von KRNL** (seit 2026-10-15): meldet Shopify die Order als erfüllt, ohne dass KRNL eine Sendung dazu hat (Sendcloud läuft parallel), bucht KRNL den Warenausgang der offenen Lieferungen nach — der Auftrag ist geliefert, die Lieferung trägt die Trackingdaten des Shops („extern · DHL …" in der Lieferungsliste). Ein noch offener Fertigungsauftrag bleibt stehen und wird zur Nachfrage ans Team Fertigung (Aufgabe): Fertig melden (Material verbrauchen, Erzeugnis buchen) oder stornieren und den Bestand korrigieren — die Nachfragen stehen als Karte auf `/fertigung` und haken sich mit der Entscheidung von selbst ab. Vor der Umstellung versendete Aufträge holt der Versand-Abgleich offener Shop-Aufträge nach (Monitor, Cron). Details im Modul Integrationen (Order-Import).

## Kundenrechnungen (Migration 0115, seit 2026-10-16)

**Suche in der Rechnungsliste** (2026-12-06, `q`): Nummer, Kunde (Anschrift oder Partner), Auftrag, Shop-Nummer, Kundenreferenz; jedes Wort muss vorkommen, `%`/`_` wörtlich, Blättern behält die Suche ([filterleiste.md](filterleiste.md#schritt-5-schnellsuche-der-übrigen-listen)).

Rechnungen an Kunden kommen aus KRNL, nicht mehr aus Shopify
(Entscheidungslog 2026-10-16). Tabellen `kundenrechnungen` (RE-/GU-Nummern
aus eigenen Nummernkreisen, Enum `kundenrechnung_status` offen → bezahlt /
storniert) und `kundenrechnung_positionen`; Prozess `kundenrechnung`
(Schritte rechnung → zahlen → ende, stornieren jederzeit).

**Die Rechnung entsteht mit der Lieferung.** Der Trigger auf
`stock_pickings` ruft beim Buchen eines Warenausgangs zu einem
Verkaufsauftrag `kundenrechnung_aus_lieferung` (Einstellung
`rechnung.automatisch`, Standard an; sonst Knopf „Rechnung erstellen" an
der gebuchten Lieferung, Registry `verkauf.rechnung_erstellen`):

- **Positionen** = gelieferte Menge je Variante (mehrere Bewegungen einer
  Variante werden eine Zeile) × Netto-Stückpreis der Auftragszeile, Steuer
  je Position gerundet; Bezeichnung mit Variantenname („NATIVE 75 -
  Standard / FR4 / Silent Red"), Rabatt als Listenpreis vor Rabatt
  (`sales_order_lines.listenpreis`, nur wenn der Shop einen Rabatt gab).
- **Versand** einmal je Auftrag auf der ersten gültigen Rechnung
  (`sales_orders.versandkosten` netto, Steuer zum Satz der Positionen).
- **Shop-Aufträge sind sofort bezahlt** — die Zahlung lief im Shop.
  **Ausnahme seit 0130:** meldet Shopify einen offenen Betrag (Aufpreis
  nach Bestelländerung, `PARTIALLY_PAID`), bleibt die Rechnung offen mit
  dem Restbetrag (`kundenrechnungen.shop_offen`, reguläres Zahlungsziel,
  steht in Forderungen und Mahnliste; das PDF nennt den Rest und verweist
  auf die Zahlungsaufforderung des Shops). Der Import speichert
  `sales_orders.shopify_zahlstatus`/`shopify_offen` bei jedem
  `orders/updated` — seit 2026-11-28 den Zahlstatus auch am schon
  stornierten Auftrag (der Shop meldet eine Erstattung oft erst nach dem
  Storno als „erstattet"); `kundenrechnung_shop_abgleich` verteilt den offenen
  Betrag auf die offenen Shop-Rechnungen (neueste zuerst) und schließt sie,
  sobald Shopify nichts mehr offen meldet. Ohne Angabe von Shopify gilt
  das alte „bezahlt". Zahlungsart aus `paymentGatewayNames` („Shopify Payments", „PayPal",
  „Klarna" …), Rechnungsanschrift aus `billingAddress`. **Firmenkunden
  (manuelle Aufträge)** sind offen: Zahlungsart „Überweisung", fällig nach
  Zahlungsbedingung des Kunden, sonst `rechnung.zahlungsziel_tage` (14).
- Kopf: Rechnungs- und Leistungsdatum (Buchung der Lieferung),
  Kundennummer (Kontakt-Ref, sonst Shopify-Kundennummer), Kundenreferenz
  (Shop-Bestellnummer, sonst Auftragsnummer), Ansprechpartner.

**Korrekturen nur per Gutschrift — nie durch Ändern.** Eine ausgestellte
Rechnung wird nicht editiert (GoBD). `kundenrechnung_gutschrift(rechnung,
positionen, grund)` erzeugt die GU-Nummer mit Bezug zur Rechnung
(`storno_von_id`) und senkt `qty_invoiced` der Auftragszeilen:

- **Teilgutschrift** (Registry `verkauf.gutschrift_erstellen`, Positionen
  mit Menge wählen): die Rechnung bleibt gültig.
- **Storno** (`verkauf.rechnung_stornieren`) = volle Gutschrift, die
  Rechnung wird `storniert`. Bei Shop-Zahlung ist die Gutschrift sofort
  bezahlt (der Shop erstattet); bei bezahlter Überweisungsrechnung ist sie
  **offen** und steht als Erstattung (Auszahlung) in `finanz_faellig`.
- **Änderung im Shop nach der Rechnung:** der Import ruft
  `kundenrechnung_aenderung_gutschreiben(auftrag, variante, menge)` — die
  Gutschrift über die zurückgenommene Menge entsteht auf der jüngsten
  gültigen Rechnung, ohne Zutun. Kommt Ware dazu, entsteht die zweite
  Lieferung und mit ihr die zweite Rechnung (ohne Versand). Das war der
  Fehler des alten Weges: Gutschrift ohne neue Rechnung.

**Zahlung, Mahnung, Forderungen.** `verkauf.rechnung_zahlen` bucht die
Einzahlung ins Zahlungsregister (`zahlungen.quelle = 'kundenrechnung'`,
mit Bankkonto und Betrag — Teilzahlungen erlaubt) oder markiert ohne Konto
als bezahlt (Bar, Shop). `kundenrechnung_offen(id)` = brutto (bei Shop-Rechnungen mit Rest: `shop_offen`) − Zahlungen;
bei 0 kippt der Status auf `bezahlt`. Eine Rechnung über 0,00 € (Garantie,
Ersatz zum Nulltarif) entsteht seit 0124 gleich als `bezahlt` —
ausgeglichen, nie offen, nie gemahnt. Offene Rechnungen (Forderung, `ein`)
und offene Gutschriften (Erstattung, `aus`) stehen in `finanz_faellig`
und damit in der Cashflow-Sicht. **Mahnstufen 1–3** (`verkauf.rechnung_mahnen`,
nur nach Fälligkeit und mit offenem Betrag): Zahlungserinnerung, 1. Mahnung, 2. Mahnung — je als
PDF mit Frist `rechnung.mahnfrist_tage`; überfällige Rechnungen zählt die
Navigation (`/verkauf/rechnungen`, rot).

**PDF** (`/api/verkauf/rechnung/<id>`, `?art=mahnung`; `@react-pdf`,
`src/modules/verkauf/rechnung-pdf.ts`): Shop-Rechnungen zeigen Bruttopreise
mit „inkl. 19 % MwSt." wie die bisherigen Shopify-Belege, B2B-Rechnungen
netto mit Steuerblock; Fuß mit Pflichtangaben der GmbH (Registergericht,
HRB, Steuernummer/USt-IdNr., Geschäftsführung, Bank) aus
`settings.company` (Einstellungen → Firma).

**DATEV** (`/api/verkauf/datev?von&bis`, Finanzen-Recht): Buchungsstapel
EXTF 700 — Rechnung im Soll Debitor (Kundennummer, sonst
`rechnung.debitorenkonto`) gegen Erlöskonto je Steuersatz
(`rechnung.erloeskonto_19/7/0`, SKR03 8400/8300/8120 oder SKR04
4400/4300/4120), Gutschrift im Haben, Umlaute ASCII-sicher
(`src/modules/verkauf/datev-export.ts`, reine Logik). „Zeitraum als übergeben
markieren" (`verkauf.datev_uebergeben`) setzt `datev_uebergeben_am`.

**Einstellungen** (Einstellungen → Belege): Automatik, Zahlungsziel,
Mahnfrist, Kontenrahmen und Konten (`einstellungen.rechnungen_setzen`,
`settings.rechnung`); **Nummernkreise** jetzt setzbar
(`einstellungen.nummernkreis_setzen` → `sequence_setzen`, Prefix und
nächste Nummer — z. B. RE- ab 7813, damit die Nummern nach Shopify
lückenlos weitergehen).

**UI:** `/verkauf/rechnungen` (Filter offen/überfällig/bezahlt/Gutschriften/
storniert, Kacheln offene Forderungen, überfällig, Umsatz des Monats,
DATEV-Karte), `/verkauf/rechnungen/<id>` (Positionen, Zahlungen,
Gutschriften, Knöpfe aus dem Prozess, PDF, Mahnung, Notizen); am Auftrag
die Karte **Rechnungen**.

**Tests:** `tests/kundenrechnungen.test.ts` (reine Bausteine: Felder aus
der Shop-Bestellung, DATEV-Zeilen), `tests/prozesse/kundenrechnungen.test.ts`
(Shop-Änderung vor dem Versand, Rechnung aus Fertigung + Label,
Teilerstattung → Gutschrift, Artikel dazu → zweite Rechnung, Firmenkunde
mit Mahnung und Teilzahlung, Storno, DATEV), Fixture `kundenrechnung`
(drei Läufe), Abnahmetest (Rechnungen je Status, Rechnungssumme,
Forderungen in `finanz_faellig`).

### Beträge: vom Bruttopreis des Shops herunter (Migration 0156, seit 2026-12-01)

Der Shop führt **Bruttopreise**. Die Auftragszeile trägt deshalb zwei Preise:
`price_unit` (netto, zwei Stellen — für Umsatz und Auswertungen) und
`preis_brutto` (der Stückpreis nach Rabatt, wie ihn der Shop berechnet);
der Auftrag trägt neben `versandkosten` (netto) auch `versand_brutto`.

| Zeile | Rechnung rechnet |
|---|---|
| mit `preis_brutto` (Shop) | Brutto = Menge × Bruttopreis · USt = Brutto × Satz / (100 + Satz) · Netto = Brutto − USt |
| ohne (eigener Auftrag, netto) | Netto = Menge × Nettopreis · USt = Netto × Satz / 100 · Brutto = Netto + USt |

Warum: aus dem gerundeten Netto lässt sich ein Bruttopreis nicht immer
zurückrechnen. Switch Tester 9,99 € → 8,39 netto → 8,39 + 1,59 = **9,98 €**.
Im Probelauf wichen 164 von 400 Bestellungen um einen Cent ab, bei Mengen
mehr (10 × 0,60 € = 6,00 € im Shop, 5,95 € auf der Rechnung).

- Die Rechnungsposition merkt den Bruttopreis (`einzelpreis_brutto`); das
  PDF zeigt ihn statt „Netto × 1,19".
- **Gutschrift:** die ganze Position übernimmt die Beträge der Rechnung
  unverändert (hebt sie auf den Cent auf); eine Teilmenge rechnet wie die
  Rechnung vom Brutto herunter.
- **Aufträge von vor der Umstellung** haben nur das Netto. Für offene
  Shop-Aufträge liest KRNL den Bruttopreis einmal aus dem Shop nach
  (`integrationen/brutto-nachziehen.ts`, nur lesend, fünf je Minute); passt
  er nicht zum gespeicherten Netto, bleibt die Zeile, wie sie ist.
- **Grenze:** der Shop liefert den Stückpreis nach Rabatt auf zwei Stellen.
  Verteilt er einen Bestellrabatt auf eine Position mit mehreren Stück,
  kann Menge × Stückpreis um einen Cent von seiner Zeilensumme abweichen —
  der Vergleich im Probelauf zeigt solche Fälle.

### Probelauf (Migration 0117, seit 2026-10-16)

Die Rechnung aus KRNL ist ein heikles Thema: Nummernkreise sind lückenlos,
DATEV bekommt, was einmal da ist. Deshalb hat die Kundenrechnung einen
**Modus** (`settings.rechnung.modus`, Einstellungen → Belege; `automatisch`
bleibt als Spiegel `modus <> 'aus'` für ältere Leser):

| Modus | Verhalten |
|---|---|
| `test` (Vorgabe jeder Instanz) | **Probelauf**: mit jeder gebuchten Lieferung entsteht eine *Testrechnung* mit `probe = true` und eigenem Nummernkreis `PROBE-RE-`/`PROBE-GU-`. Sie verhält sich wie eine echte (bezahlt bei Shop-Aufträgen, offen bei Firmenkunden, Gutschrift bei Shop-Änderung, berechnete Mengen, Zahlung, Mahnstufe), zählt aber nirgends: nicht im DATEV-Stapel, nicht in `finanz_faellig`, nicht im Umsatz der Rechnungsliste, nicht im Zähler der Navigation. PDF mit rotem Banner „TESTBELEG". |
| `scharf` | Echte Rechnungen `RE-`/`GU-` mit jeder Lieferung. Nur einstellbar, wenn **kein** Testbeleg mehr in der Datenbank steht. |
| `aus` | Keine Automatik; Rechnung nur von Hand aus der Lieferung (`verkauf.rechnung_erstellen`) — im Modus `test` ergibt auch der Knopf einen Testbeleg. |

Die eine Leseweise des Modus ist `rechnung_modus()` (SQL), der Trigger und
die Seiten fragen sie. **Vergleich** mit dem Shop: Verkauf → Rechnungen →
Filter „Probelauf" zeigt je Bestellung die Summe der Testbelege (Rechnungen
minus Gutschriften) gegen `sales_orders.shopify_brutto` — den Gesamtbetrag
laut Shop (`currentTotalPriceSet`, brutto inkl. Versand), den der Import
beim Anlegen und jeder Abgleich nachführt. Abweichungen sind rot, Bestellungen
ohne Shop-Betrag (vor 0117 importiert, noch kein Abgleich) stehen als „kein
Shop-Betrag".

**Beenden:** `verkauf.rechnung_probelauf_loeschen` (Administrator,
Einstellungen → Belege → „Probelauf löschen") ruft
`kundenrechnung_probelauf_loeschen()`: löscht alle Testbelege samt ihrer
Zahlungen im Register, rechnet `qty_invoiced` der betroffenen Auftragszeilen
aus den verbliebenen echten Belegen neu, bestimmt den Auftragsstatus neu und
setzt die Probe-Nummernkreise auf 1. Echte Belege bleiben unberührt. Danach:
Nummernkreise `RE-`/`GU-` und Firmendaten prüfen, Modus `scharf`,
sevDesk-Rechnungsausgang abschalten (Einrichtungsaufgabe `rechnung_probelauf`; Korrektur 0118: die heutigen Rechnungen kommen aus sevDesk, nicht aus einer Shopify-App).

Nachweis: `tests/prozesse/kundenrechnungen.test.ts` („Rechnungs-Probelauf
(0117)"): Testrechnung und -gutschrift mit PROBE-Nummern, berechnete Mengen
wie im Ernstfall, nicht in Fälligkeiten und DATEV, PDF mit Probe, Sperre
beim Scharfschalten, Löschen mit Rückrechnung, danach nahtlose RE-Nummer.

## Abverkauf — Command Center (seit 2026-11-27, Migration 0144)

**Verkauf → Abverkauf** (`/verkauf/abverkauf`) ist der Bildschirm für den
Release-Tag. Er fragt alle vier Sekunden nach (`GET /api/abverkauf`).

- **Oben:** verkaufte Tastaturen und Bestellungen im Zeitfenster, Tempo
  (Tastaturen je Stunde, aus den letzten 15 Minuten) mit Verlauf der
  letzten Stunde, und das Teil, das als Nächstes ausgeht.
- **Was zuerst ausgeht:** eine Zeile je Teil aus den Stücklisten der
  verkaufbaren, gefertigten Produkte. „Reicht für" ist der für den Shop
  nutzbare Bestand in Tastaturen (`shop_frei()` ÷ Stück je Tastatur), der
  Balken zeigt den Rest gegen das im Zeitfenster Verkaufte, „leer in …"
  rechnet mit dem Tempo der letzten 15 Minuten (sonst der letzten Stunde).
  Reihenfolge: überverkauft, dann Minuten bis leer, dann Reichweite.
- **„Ausverkauft setzen"** an jeder Zeile: das Teil zählt für den Shop als
  0 — und damit jede Variante jedes Produkts, das es in der Stückliste hat
  (`verkauf.shop_variante_setzen` mit `zurueckhalten`, dieselbe Regel wie
  „Für den Shop sperren" in der Shop-Verfügbarkeit). „Freigeben" nimmt es
  zurück. Steht Shopify nicht auf „schreiben", sagt die Seite das.
- **Rechts:** Stand der nummerierten Auflagen, die meistverkauften
  Produkte und Optionen.
- Zeitfenster (15 Min, 1 Std, 3 Std, heute) und Shop-Projekt stehen in der
  Adresse; „Vollbild" für den Wandbildschirm.

### Rückblick: 7 Tage, 4 Wochen, 2, 3 und 6 Monate (seit 2026-11-30)

Neben den Live-Fenstern stehen die Rückblick-Fenster. Dasselbe Brett,
andere Rechnung — für die Frage „wie viel haben wir verbraucht und wie
lange reicht es":

- **Gezählt wird wie live nach Bestelldatum:** was die Bestellungen des
  Fensters an Teilen ziehen — auch, was bestellt, aber noch nicht gebaut
  ist. (Der freie Bestand sinkt ebenfalls schon mit der Bestellung, beides
  passt also zusammen.)
- **Tempo ist der Schnitt je Woche** (verkauft ÷ Tage × 7) statt je Stunde;
  „reicht …" ist die Reichweite bei diesem Schnitt in Tagen, Wochen oder
  Monaten. Kritisch unter zwei, knapp unter acht Wochen Reichweite. Oben
  steht weiter, was zuerst ausgeht.
- **Je Teil auch in Stück:** „N Stück" (im Fenster bestellt) und „N Stück
  frei" — bei Switches sind das die Zahlen für den Einkauf.
- **Nie über Tage ohne Daten:** reicht das Fenster weiter zurück als die
  erste Bestellung in KRNL, läuft der Schnitt ab dieser Bestellung; der
  Kopf nennt die Tage und „Bestellungen in KRNL seit …". Importierte
  Alt-Bestellungen (`historisch`) zählen wie im Live-Betrieb nicht — sie
  haben keine Fertigungsaufträge und damit keinen Teilebedarf.
- **Alt-Artikel zählen mit:** ein Artikel, der in keiner Stückliste mehr
  steht, aber die Artikelnummer eines Teils trägt (im Feld oder vorn im
  Namen: „[SW-CH-LSR-001] Cherry Linear Silent Red"), zählt bei diesem
  Teil — sonst fehlte der Verbrauch aus der Zeit vor dem Artikelwechsel.
  Die Zeile sagt „mit Alt-Artikel".
- **Verlauf:** Balken je Tag (7 Tage) bzw. je Woche; ein Verkaufsstart ist
  als Spitze zu sehen — der Schnitt eines Fensters mit Verkaufsstart liegt
  über dem Alltag.
- Der Rückblick fragt alle 30 Sekunden nach (live: alle vier).

Rechenlogik: `src/modules/verkauf/abverkauf-logik.ts`, Daten:
`src/modules/verkauf/abverkauf.ts`; Tests `tests/abverkauf.test.ts`,
`tests/prozesse/abverkauf.test.ts`.

## Nummerierte Auflage (seit 2026-11-27, Migration 0144)

Für limitierte Stücke wie die Founders Edition (Nr. 1–96).

1. **Anlegen:** Stammdaten → Produkte, die Produkte anhaken, „Nummerierte
   Auflage" aufklappen, Name und Nummernbereich setzen
   (`produkte.auflage_setzen`). Produkte mit demselben Auflagennamen
   teilen sich die Nummern. Name leer = aus der Auflage nehmen.
2. **Vergeben:** automatisch, je verkauftem Stück eine Nummer, in der
   Reihenfolge der Bestellzeit; die Nummer kommt ein bis zwei Minuten nach
   der Bestellung (60 Sekunden Ruhezeit, damit sich gleichzeitige
   Bestellungen sortieren, dann der Minutentakt).
3. **Storno** gibt die Nummer frei; das nächste Stück ohne Nummer bekommt
   sie. Ist die Auflage voll, bleibt ein weiteres Stück ohne Nummer und
   wird gemeldet.
4. **Sehen:** an der Auftragsposition; am Fertigungsauftrag groß in der
   Werkstattanzeige, in der Fertigungsliste, auf dem Montagezettel
   („Nummer: Founders Edition Nr. 17") und vorn in der Detailzeile des
   Fertigungsetiketts; als Liste unter `/verkauf/auflagen`
   (Nummer → Bestellung, Kunde, Artikel, Fertigung).

Tabellen: `auflagen`, `auflage_nummern`; Funktionen
`auflage_nummern_vergeben()`, `auflage_nummern_text()`,
`auflage_nummern_fertigung()`, `auflage_ohne_nummer()`.

## UI

- **Liste**: Nummer, Shopify-Name, Kunde, Datum, Status-Badges (Status/Liefer-/Abrechnungsstatus), Summe; Filter nach Status/Quelle; Volltextsuche.
- **Filterleiste** (2026-12-06, Schalter `settings.filterleiste.verkauf`, Standard aus): Ansichten (Alle, Angebote, Aufträge, Storniert, Offen zu liefern, Heute eingegangen), Schnellsuche wortweise über Nummer, Shop-Nummer, Kunde, Empfänger, Firma, E-Mail, Kundenreferenz; Felder Kunde, Status, Lieferstatus, Bestelldatum, Produkt (mit „nur Gewähltes"), Lieferland, Herkunft, Shop-Projekt, Positionen, Auftrag, Tag, SKU, Fertigung offen, Im Shop angehalten, Gesperrt, Summe (nur mit Recht „kosten"). Gefiltert in der Datenbank vor `limit/offset`; alte Links (`status=…`, `q=…`, `seite`/`pro`) behalten ihre Bedeutung ([filterleiste.md](filterleiste.md)). Aus: die Seite wie bisher mit Status-Schildern und Zählern.
- **Formular**: Kopf (Kunde, Datum, Quelle), Positionstabelle, Buttons je Status (Bestätigen, Per E-Mail senden, Stornieren, Sperren), Smart-Buttons **Lieferungen (n)** und **Fertigungsaufträge (n)** mit Verknüpfung, Aktivitäten-/Notiz-Verlauf (einfacher Chatter: Statuswechsel + Notizen protokolliert in `audit_log`).
- **Querverweise (2026-10-01, „Status sind Wege")**: Kunde → Kontakt (`/kontakte/<id>`), Status-Schild → Auftrag. Das **Lieferstatus-Schild** führt bei genau einer offenen (oder überhaupt nur einer) Lieferung direkt zu ihr, sonst zur Transferliste des Auftrags (`/lager?auftrag=<id>`, bei nur erledigten mit `&offen=0`). „**N offen**" (Fertigung) führt zu `/fertigung?auftrag=<id>`. Im Formular sind zusätzlich Positionen → Variante, MO-Produkt → Produkt, Sendungen → Lieferung sowie die Herkunft (Reparatur, aus der das Angebot entstand; Vorgang über `origin`) verlinkt.

## Abnahmekriterien

1. Manuell angelegter Auftrag mit Tastatur-Variante (route_manufacture+mto): Bestätigen erzeugt genau 1 Lieferung + 1 MO mit korrekt gefilterten BoM-Komponenten; beide per Smart-Button erreichbar; MO trägt den Auftrag als Quelle.
2. Auftrag mit Lagerprodukt ohne Fertigungsroute: nur Lieferung, kein MO.
3. Stornieren storniert die offene Lieferung, MO bleibt mit Warnhinweis bestehen.
4. Gesperrter Auftrag lässt sich weder in UI noch per API ändern, bis entsperrt.
5. Validierte Teillieferung setzt `qty_delivered` der Positionen und `delivery_status = partial`.
6. Gebuchte Lieferung eines Shop-Auftrags erzeugt genau eine bezahlte Rechnung (Positionen mit Variantenname, Versand einmal) — offen mit Restbetrag, solange Shopify einen Aufpreis offen meldet; die eines Firmenauftrags eine offene mit Fälligkeit — sie steht in `finanz_faellig`.
7. Shop-Änderung vor dem Versand ändert Auftrag, Lieferung und Fertigung, aber keinen Beleg; nach der Rechnung entsteht die Gutschrift (Menge weniger) bzw. die zweite Rechnung (Ware dazu) von selbst.
8. Storno = volle Gutschrift mit Bezug, Rechnung `storniert`; Teilgutschrift lässt die Rechnung bestehen; keine Rechnung wird je editiert.
