# Modul Fertigung

Referenzverhalten: [docs/odoo-referenz/fertigung.md](../odoo-referenz/fertigung.md)

## Zweck

Tastaturen (und künftig weitere Produkte) anhand von Stücklisten fertigen. Kernanforderungen: Stücklisten mit ~20 Positionen (Menge + Maßeinheit je Position), **variantenabhängige Komponenten** („Auf Varianten anwenden"), Fertigungsaufträge mit Bestandswirkung, **druckbare Fertigungsaufträge mit Barcode**, Demontage.

## Stücklisten (BoM)

**Aus Odoo übernommen** (seit 0090, Einstellungen → Odoo-Übernahme):
Stücklisten mit `herkunft = 'odoo'` stammen aus dem laufenden Odoo — je
KRNL-Vorlage eine, oder je Variante, wo die Varianten verschiedene Listen
brauchen ([migration-odoo.md](../migration-odoo.md) „Stücklisten per API").
Von Hand angelegte (`herkunft` leer) fasst die Übernahme nie an. Eine
Varianten-Stückliste gilt nur für ihre Variante (`resolve_bom`, korrigiert
in 0090).

- Kopf: Produkt (Vorlage), optionale exklusive Variante, Referenzmenge + Maßeinheit, Typ (`manufacture` oder `kit`/Phantom), Verbrauchsregel (`blocked`/`allowed`/`warning`).
- Positionen: Komponente (Variante), Menge, Maßeinheit, Verbrauchsart (`backflush` = wird bei der Fertigmeldung automatisch verbraucht, `manual` = muss erfasst werden).
- **„Auf Varianten anwenden"** (Kernfeature, Odoo-18-Semantik):
  - Pro Position können 0..n Attributwerte des Endprodukts hinterlegt werden (`bom_line_variant_filters` → `product_template_attribute_values`).
  - Leere Liste ⇒ Position gilt für **alle** Varianten.
  - Nicht leer ⇒ Position gilt nur für Varianten, die **je Attribut, das im Filter vorkommt, einen** der Werte dieses Attributs tragen (innerhalb eines Attributs ODER, über Attribute UND): `Farbe: Weiß, Layout: DE` gilt nur für Weiß-DE; `Layout: DE, Layout: US` gilt für beide Layouts. Seit 0098 genau wie Odoo — vorher reichte irgendein Wert, was bei Filtern über mehrere Attribute zu viel traf (Entscheidungslog 2026-09-30).
  - Beispiel: BoM „Tastatur" enthält Zeile „Gehäuse weiß" mit Filter `Farbe: Weiß` und Zeile „Gehäuse schwarz" mit Filter `Farbe: Schwarz`. Ein MO für die Variante „Tastatur – Weiß" übernimmt nur die weiße Gehäuse-Zeile.
- Liste `/fertigung/stuecklisten` zeigt nur **aktive** Stücklisten; abgelöste (deaktiviert, z. B. die früheren Varianten-Stücklisten der Odoo-Übernahme) bleiben als Historie für Fertigungsaufträge erhalten und sind über „Auch N inaktive zeigen" erreichbar.
- **Position ändern** (seit 2026-11-27, Knopf „Ändern" in der Zeile, `fertigung.stueckliste_position_aendern`): Menge, „Auf Varianten anwenden" (leer = alle) und wahlweise eine andere Komponente — in einer Transaktion, die Position steht nie ohne ihre Zuordnung da. Zuordnungen eines fremden Produkts und das Produkt selbst als Komponente werden abgelehnt. Laufende Fertigungsaufträge behalten ihren Stand.
- **Teil beim Stücklistenbau anlegen** (Kurzanlage im Komponentenfeld, seit 2026-11-27 mit Einheit, Einstandspreis und „Kaufen"/„Selbst fertigen"): das Teil entsteht über `produkte.produkt_anlegen` und ist sofort gewählt. Das Komponentenfeld lädt 500 Varianten vor; Tippen sucht in allen.
- **EK-Preise je Stückliste** (seit 2026-11-30): der Knopf „EK-Preise" an der Stückliste öffnet alle Teile in einer Liste mit einem Preisfeld je Artikel — speichern in einem Zug, Preisliste einfügbar; vorhandener Bestand wird zum neuen Preis bewertet. Details: [prozesse.md](../prozesse.md) (Einkaufsplanung im Cashflow + EK-Preise je Stückliste).
- **Über die KI** (seit 2026-11-27): der KI-Chat kann Stücklisten vorschlagen — ausgeführt wird wie immer erst nach Bestätigung. `fertigung.stueckliste_erfassen` legt eine **komplette Stückliste in einem Schritt** an (Produkt per Name, Komponenten per SKU, „gilt nur für …" per Attribut + Wert; alles oder nichts, ein Fehler nennt die Position); dazu `…_kopieren`, `…_position_hinzufuegen` (Komponente auch per SKU), `…_position_aendern`, `…_position_entfernen`. Typischer Ablauf: Teileliste einfügen → „leg die Stückliste für X an" → „kopiere sie auf Y und Z".
- **Stückliste kopieren** (seit 2026-11-23, Knopf „Kopieren" an der Stückliste, `fertigung.stueckliste_kopieren`): alle Positionen mit Menge und Verbrauchsart, Arbeitsgänge und Kuppelprodukte auf ein anderes Produkt ohne aktive Stückliste. Die „gilt nur für …"-Zuordnungen hängen an den Attributwerten des jeweiligen Produkts; die Kopie hängt sie über Attribut + Wert um (gleicher Wert, sonst gleicher Name). Fehlt ein Wert am Ziel, entfällt er; eine Position, deren Zuordnung ganz fehlt, wird **nicht** übernommen und steht in der Meldung — nie stillschweigend „gilt für alle". Die Meldung warnt, wenn dem Zielprodukt die Routen „Fertigen"/„Auf Bestellung" fehlen.
- **Anzeige seit 2026-11-28:** Die Spalte heißt „Wird verbaut, wenn …" und schreibt die Bedingung als Satz — zwischen Merkmalen „und", innerhalb eines Merkmals „oder", ohne Bedingung „immer". „Ändern" und „Hinzufügen" zeigen je Merkmal eine Zeile mit Häkchen (nichts angehakt = egal).
- UI: Positionstabelle mit einblendbarer Spalte „Auf Varianten anwenden" (Multi-Select der Attributwerte des Produkts); Vorschau-Funktion „BoM für Variante X anzeigen" (gefilterte Ansicht + Verfügbarkeits-Ampel je Komponente).
- Eine Vorlage kann mehrere BoMs haben (aktiv/inaktiv, Variantenexklusiv); Auflösung bei MO-Anlage: exakte Varianten-BoM vor Vorlagen-BoM.

## Fertigungsaufträge (MO)

Status-Maschine (Odoo 18): `draft → confirmed → progress → to_close → done`, jederzeit vorher `cancel`.

- **Anlage**: Variante wählen → BoM wird automatisch aufgelöst → Komponentenbedarf wird **eingefroren** (Snapshot der gefilterten BoM-Zeilen als `stock_moves` mit `production_id`), Menge skaliert proportional (`qty_to_produce / bom.qty`). Komponenten manuell ergänzbar. MOs aus Verkaufsauftrag (MTO) entstehen direkt in `confirmed`.
- **Bestätigen**: Komponenten-Moves → `confirmed`, Reservierung versuchen (`assigned` bei Verfügbarkeit); Verfügbarkeits-Ampel je Komponente (on_hand/reserviert/fehlt), Button „Verfügbarkeit prüfen".
  Fehlende Komponenten werden **live** reserviert, sobald Ware frei wird (Wareneingang, Inventur, Storno — Migration 0086, ältester Termin zuerst, gemeinsam mit den Lieferungen); die Ampel veraltet nicht mehr. Siehe [lager.md](lager.md), „Live-Reservierung".
- **Starten**: Status `progress` (Zeitstempel). Arbeitsgänge werden einzeln gestartet und beendet — das Starten des ersten Arbeitsgangs startet auch den Auftrag.
- **Produzieren** (`produce_mo`): produzierte Menge erfassen (Default = Sollmenge).
  - Bucht Komponentenverbrauch `WH/Stock → Virtuell/Produktion` (anteilig zur produzierten Menge) und Fertigprodukt-Zugang `Virtuell/Produktion → WH/Stock`.
  - Abweichender Ist-Verbrauch je Komponente editierbar; Verhalten gemäß BoM-Verbrauchsregel (blockieren/erlauben/warnen).
  - Teilmenge ⇒ Backorder-Dialog: Rest-MO (`backorder_of_id`) oder Rest verwerfen.
  - Danach `done`; wenn `sales_order_id` gesetzt und alle MOs des Auftrags `done` ⇒ zugehörige Lieferung reservieren — der Auftrag erscheint damit in der „Versandbereit"-Liste des Versand-Moduls (DHL-Label + Shopify-Fulfillment, siehe [versand.md](versand.md)).
- **Stornieren**: offene Komponenten-Moves → `cancel`, Reservierungen freigeben.
- **Rückläufer zuerst (seit 0119)**: Bei der Auftragsbestätigung rechnet `confirm_sales_order` verkaufsfähig geprüfte, noch nicht wiederverwendete Retouren-Mengen (`ruecklaeufer_frei`, gedeckelt durch den freien Bestand am Ausgangsort) gegen die Made-to-Order-Menge — gefertigt wird nur der Rest; die Lieferung reserviert den Rückläufer, am Auftrag steht „… aus Rückläufer (Retoure) bedient — dafür keine Fertigung". Gewöhnlicher Fertigbestand ersetzt weiterhin keine Fertigung (MTO beschafft auftragsbezogen, auch bei Bestand). Und beim Abschluss einer Retoure entfallen nicht begonnene Fertigungsaufträge, deren Lieferung der Rückläufer schon deckt (Aufgabe fürs Team Fertigung). Siehe [retouren.md](retouren.md).
- **Extern versendet — Fertigung noch durchführen? (2026-10-15)**: Hat der Shop einen Auftrag versendet (Sendcloud), bevor der Fertigungsauftrag fertig war, steht die Nachfrage ans Team Fertigung (Aufgabe) als Karte oben auf `/fertigung`: Fertigungsauftrag, Status, Verkaufsauftrag, Datum. Die Antwort ist die Buchung: **„Ja, gebaut → fertig melden"** (Sollmengen, kein Rückstand; bei Komponenten mit manueller Verbrauchsart stattdessen der Weg zum Auftrag, weil Ist-Mengen nötig sind) oder **„Nein, nicht gebaut → stornieren"** (Bestand per Inventur korrigieren). Beides hakt die Nachfrage von selbst ab (`fertigungsNachfrageAbhaken`, sobald alle im Titel genannten Aufträge fertig oder storniert sind). Abhaken allein stellt nichts fertig — `aufgaben.erledigen` verweigert die Nachfrage, solange ein genannter Auftrag offen ist, und verweist auf `/fertigung`. Die Nachfrage ist eine **Projektion aus den Belegen** (versendete Lieferung + offener Fertigungsauftrag): wurde sie ohne Buchung geschlossen, legt der Versand-Abgleich (alle 15 Minuten, Monitor-Knopf) sie wieder an (`fertigungsNachfragenNachziehen`). **Seit 2026-10-17 auch bei von Hand gebuchter Lieferung**: Bucht jemand in KRNL (Lager oder Packtisch) die letzte offene Lieferung eines Auftrags, dessen Fertigungsauftrag noch offen ist, entsteht sofort die Nachfrage „Versendet ohne Fertigmeldung: Fertigung … noch durchführen?" (`fertigungsNachfrageNachLieferung`) — nicht bei einer Teillieferung mit offener Restlieferung (dann gehört der Fertigungsauftrag zu ihr) und nicht rückwirkend für Lieferungen vor dem Stichtag. Die Karte heißt jetzt „Versendet — Fertigung noch durchführen?".
- **Querverweise (2026-10-01)**: Liste und Formular verlinken Produkt (→ Produktvorlage), Komponenten, Stückliste, Verkaufsauftrag samt Kunde und dessen Lieferung, Rückstand in beide Richtungen; das Material-Schild „N fehlt" springt zu den Komponenten des Auftrags. Filter **`/fertigung?auftrag=<Verkaufsauftrag>`** (Ziel von „N offen" im Verkauf) zeigt die Aufträge eines Verkaufsauftrags mit Hinweisleiste und „Filter aufheben"; Status-, Produkt- und Materialfilter bleiben kombinierbar.
- **Filterleiste (seit 2026-12-06, per Einstellung, Standard aus)**: Mit `settings.filterleiste.fertigung` (Einstellungen → Versand → „Filterleiste (Listen)") zeigt `/fertigung` statt Status-Schildern, Produkt-Auswahl und „nur startbare" die gemeinsame Filterleiste ([filterleiste.md](filterleiste.md)): Ansichten (Alle, Bestätigt, In Bearbeitung, Startbar, Material fehlt, Überfällig, Erledigt), Schnellsuche (Nummer, Auftrag, Shop-Nummer, Kunde, Artikel, Variante, SKU, Barcode) und 17 Felder — Produkt (Baum Artikel → Varianten, eine Variante je Auftrag, deshalb ohne „nur"), Status (Belegstatus, nur gelesen), Termin (Datum mit Schnellwahl), Material, Auftrag (Auftrags- oder Shop-Nummer) als Standard; Überfällig, Startbar, Kunde/Empfänger, Lieferland (Label-Formel, ohne Verkaufsauftrag „ohne"), Dringend, Verantwortlich, SKU, Im Shop angehalten, Menge, Bestelldatum, Verkaufsauftrag, Lieferung. Keine Betragsfelder. Gefiltert und sortiert wird **in der Datenbank vor `limit/offset`** (SQL-Baustein, `modules/fertigung/auftragsliste.ts`), Seitenleiste und „N von M" stimmen überein; Blättern behält die Filter, eine Filteränderung beginnt auf Seite 1. Spaltenköpfe sortieren, am Handy Karten. Alte Links behalten ihre Bedeutung (`status=…`, `status=ueberfaellig` → Überfällig, `material=bereit` → Startbar, `produkt=<Variante>`, `auftrag=<Verkaufsauftrag>` → Chip „Verkaufsauftrag S00811 · #1234"; Prozesstest alt gegen neu). „Startbar" ist genau der alte Filter (bestätigt, Material vollständig); im Shop angehaltene zählen mit, anhaken lassen sie sich wie bisher nicht. „Überfällig" rechnet die Tagesgrenze jetzt sommerzeitsicher nach deutscher Zeit. Die Sammelaktionen (Zettel, Etiketten, Produktion starten) arbeiten weiter mit den ausdrücklich angehakten Aufträgen; ändert sich die Adresse (Filter, Sortierung, Seite), sind Haken und Druckstufe leer — auch die Sitzungsablage gilt nur für dieselbe Adresse. Die Karte „Versendet — Fertigung noch durchführen?" wird nie mitgefiltert.

## Phantom-Baugruppen (Ausbau 3, Migration 0021)

Eine Baugruppe mit `bom_type = 'kit'` existiert nur auf dem Papier — sie liegt nie im Regal. Überall, wo eine Stückliste aufgelöst wird, treten ihre Bestandteile an ihre Stelle:

- `bom_explode(bom_id, variant_id, menge)` löst **rekursiv** auf (Baugruppe in Baugruppe, maximal 8 Stufen; darüber bricht die Funktion mit klarer Meldung ab statt endlos zu laufen). Der Variantenfilter „Auf Varianten anwenden" gilt auf jeder Stufe.
- Rückgabe je Zeile: Komponente, Menge, Maßeinheit, Verbrauchsart, Stufe und `phantom_path` („Gehäuse-Set / Schraubensatz") — die Herkunft bleibt am Fertigungsauftrag sichtbar (`stock_moves.phantom_path`).
- Verwendet in: `create_manufacturing_order` (Komponentenbedarf), `unbuild_apply` (Demontage), `confirm_sales_order` (Kit-Lieferung), `valuation_initialize` (Stücklistenwert).

## Arbeitsplätze und Arbeitsgänge (Ausbau 3, Migration 0021)

- **`work_centers`** (mrp.workcenter): Kürzel, Name, **Stundensatz**, Plätze, Leistung in Prozent (80 % = braucht 25 % länger). Gepflegt unter *Fertigung → Arbeitsplätze*. Seit 0087 mit **Art** (Fertigung, Versand, Lager, Sonstiges) — Packtische und Montagetische stehen in derselben Liste und tragen die Drucker (*Einstellungen → Arbeitsplätze & Drucker*, docs/module/versand.md).
- **`bom_operations`** (mrp.routing.workcenter): Arbeitsgänge der Stückliste mit Zeit je Referenzmenge und einmaliger Rüstzeit je Auftrag.
- **`mo_operations`** (mrp.workorder): Kopie am Auftrag mit **eingefrorenem Stundensatz**. Vorgabezeit = (Rüstzeit + Zeit × Menge) ÷ Leistung.
- Erfassung: „Starten" setzt die Uhr, „Fertig" beendet den Gang — mit Minutenangabe oder automatisch aus der gelaufenen Zeit. Bei der Fertigmeldung werden noch offene Gänge mit ihrer anteiligen Vorgabezeit geschlossen (`mo_operations_finalize`), damit auch eine Teilfertigung ihre Lohnkosten trägt.

## Backflush (Ausbau 3, Migration 0021)

Billige Massenteile (Schrauben, Schaumstoff, Gummifüße) laufen bei der Fertigmeldung automatisch im Sollverhältnis mit. Positionen mit Verbrauchsart `manual` verlangen dagegen eine Eingabe — ohne sie bricht `mo_produce` mit einer klaren Meldung ab. Umstellbar direkt in der Positionstabelle der Stückliste.

## Herstellkosten (Ausbau 3, Migration 0021)

Das Fertigprodukt wird **nicht** mehr zum gepflegten Standardpreis eingebucht, sondern zu dem, was es gekostet hat:

```
Material = Summe der Wertschichten der verbrauchten Komponenten (AVCO, Migration 0018)
Lohn     = Summe (erfasste Minuten ÷ 60 × Stundensatz) über alle Arbeitsgänge
Einstand je Stück = (Material + Lohn) ÷ gefertigte Menge
```

Der Wert steht als `unit_cost` auf der Fertigmeldungs-Bewegung und geht damit in den gleitenden Durchschnittspreis der Variante ein. `manufacturing_orders.material_cost/labor_cost/unit_cost` und die View `production_cost` halten das Ergebnis für Auswertungen fest.

## Demontage (Unbuild)

Formular: Variante, BoM (auto), Menge, optionaler Ursprungs-MO, Quell-/Ziellagerort. Aktion **Demontieren**: Fertigprodukt −Menge, Komponenten +Mengen laut (gefilterter) BoM, proportional. Warnung bei resultierendem Negativbestand mit explizitem Bestätigen (Odoo-Verhalten). Defekte Teile anschließend über Ausschuss-Buchung (Lager-Modul) ausbuchen.

## Drucken

**Fertigungszettel auf DIN A4** (seit 2026-11-29 im Aussehen des großen
Etiketts, siehe unten „Fertigungszettel auf großem Etikett"): der Knopf
**„Drucken"** am Auftrag und der Bulk-Druck laufen über
`fertigung.zettel_drucken` — auf dem Fertigungszettel-Drucker des
Arbeitsplatzes (A4), sonst auf dem Ersatzdrucker, sonst als PDF im Browser
(`/api/etikett/fertigung?ids=…&a4=1`; die alten Adressen
`/fertigung/<id>/druck` und `/fertigung/druck?ids=…` leiten dorthin).
Es ist DERSELBE Zettel wie auf dem Etikett, auf die Seite gezogen
(Maßstab 1,95): Barcode `FERTIGUNG` oben, Kacheln für Gehäuse, Plate,
Switches, Keycaps, Hinweis zum Auftrag, weitere Artikel, „Gebaut von /
Geprüft von", Barcode `VERSAND` unten. Eine Datenquelle für Etikett und
A4: `src/modules/druck/etiketten.ts`; der Beleg entsteht bei jedem Aufruf
frisch, keine Datei-Ablage.

Die frühere A4-Seite (ganze Stückliste zum Abhaken, Artikel-Code des
Erzeugnisses) war in der Werkstatt zu überladen und ist entfallen: die
Komponenten stehen am Fertigungsauftrag, der Artikel wird am Packtisch vom
**Packzettel** gegengescannt (`/lager/<id>/druck`, docs/module/versand.md).

**Fertigungsetikett** (Entscheidungslog 2026-10-01): der Knopf **„Etikett
drucken"** am Auftrag und **„Etiketten drucken"** in der Auswahl der
Auftragsliste laufen über `fertigung.etikett_drucken` (prozessfrei) — auf
dem Etikettendrucker des Arbeitsplatzes (Druckart `fertigungsetikett`, z. B.
der Label-Ident), sonst auf dem Ersatzdrucker, sonst als PDF im Browser
(`/api/etikett/fertigung?ids=…`, 100 × 50 mm). Das Etikett hat die Größe
des Zieldruckers und trägt die **MO-Nummer als großen Code 128** (im
Scanfeld scannbar, auch mit US-Tastaturbelegung), Nummer und Menge groß,
Produkt/Variante, SKU · Termin · Zahl der Komponenten, Verkaufsauftrag und
Kunde. **Kein Autodruck beim Bestätigen** — bestätigt wird auf vielen Wegen
(Knopf, KI, Auftragsfertigung, Shopify), und das Etikett gehört zum
Arbeitsbeginn; ein automatischer Druck käme später als Prozessschritt.
Aufbau und Druckweg: docs/module/versand.md „Etiketten".

**Fertigungszettel auf großem Etikett** (seit 2026-11-29): ist das Etikett
des Zieldruckers mindestens 90 × 130 mm groß (Brother QL-1110 mit
103 × 164 oder 102 × 152 mm, Zebra 4 × 6 Zoll), druckt dieselbe Aktion
statt des kompakten Etiketts den Fertigungszettel:

| Bereich | Inhalt |
|---|---|
| ganz oben | Barcode **Fertigung** (MO-Nummer) |
| Kopf | Modell, Ausführung, Menge, **„für <Vorname>"** des Kunden (seit 2026-12-08: Feld Vorname am Kontakt, sonst das erste Wort des Namens; nicht bei Firmen und Lagerfertigung — derselbe Vorname steht als Marke „für <Vorname>" am Kopf des Fertigungsauftrags und in der Scanner-Station unter der Belegnummer, `src/modules/shared/vorname.ts`); **Nr.** groß — nur bei nummerierten Auflagen |
| Kacheln (bis zu vier, je mit Kästchen zum Abhaken) | Gehäuse (aus dem Gehäuse-Teil der Stückliste), dann je Merkmal der Variante eine Kachel: großer Kurzcode (FR4, JGA, FSP …) und Klartext |
| schwarzer Balken | Hinweis zum Auftrag (Notiz am Verkaufsauftrag und am Fertigungsauftrag) — entfällt ohne Hinweis |
| gestrichelter Kasten | weitere Artikel derselben Bestellung — entfällt, wenn es keine gibt |
| Fuß | „Gebaut von / Geprüft von", Auftrag und Termin |
| ganz unten | Barcode **Versand** (Nummer der Lieferung) — entfällt bei Lagerfertigung |

Die beiden Barcodes stehen bewusst an den entgegengesetzten Enden. Die
Kurzcodes sind dieselben wie in der Artikelnummer der Tastatur. Vorschau
ohne Drucker: `/api/etikett/fertigung?ids=…&zettel=1`. Sonderwünsche aus
Shopify stehen noch nicht darauf — der Import übernimmt sie bisher nicht.

## Bulk: Zettel drucken → Produktion starten (BUG/00003)

Serienfertigung ohne Einzelklicks: `/fertigung` filtert nach Status,
**Produkt** und „**nur startbare**" (bestätigt + Material vollständig
reserviert); startbare Aufträge sind anhakbar, „Alle auswählen" nimmt die
gefilterte Liste. Zwei Knöpfe, **beide jederzeit frei** (seit 2026-12-11;
vorher war der Start bis zum Druck gesperrt — ob gedruckt ist,
entscheidet, wer druckt):

- **Zettel drucken** (`fertigung.zettel_drucken`): schickt die
  Fertigungszettel an den Drucker des Arbeitsplatzes bzw. den
  Ersatzdrucker — seit 0164 als **Sammeldruck in Stapeln von 10** (ein
  Auftrag, ein PDF je Stapel; idempotent je Stapel und Drucker). Die
  Meldung sagt „An <Drucker> geschickt" und warnt, wenn der Drucker
  gerade nicht druckt. Vor dem ersten angelegten Drucker über das
  Alt-Ziel „zetteldrucker" (ein Auftrag je Zettel). Ohne Drucker öffnet
  stattdessen der Sammeldruck `/fertigung/druck?ids=…` im Tab.
- **Produktion starten** (`fertigung.massenstart`): gestartet wird je
  Auftrag einzeln (`mo_start`); was inzwischen nicht mehr startbar ist
  (Status verändert, Material nicht mehr vollständig reserviert), wird
  übersprungen und **namentlich gemeldet** — ein Einzelfehler bricht den
  Lauf nicht ab.

Beides sind prozessfreie Registry-Werkzeuge durch den Torwächter (wie der
Label-Massendruck im Versand): Bulk ist Bedienkomfort über den
bestehenden Einzelaktionen, kein zweiter Statusweg.

## Montage-Übersicht (seit 2026-11-27, Migration 0141)

**Fertigung → Montage-Übersicht** (`/fertigung/montage`) ist das Brett für
die Werkbank am Release-Tag: was noch zu bauen ist, live und gruppiert,
damit die Montage Gleiches am Stück vorbereitet („10 × HE · FR4 · Jade
Max" — Switches in die Plate).

- **Quelle ist der Belegstatus:** bestätigte und laufende
  Fertigungsaufträge, je Variante Soll − gebaut. Entwürfe, erledigte und
  stornierte Aufträge zählen nicht. Dazu „Heute fertig" (heute fertig
  gemeldete Stück). Ohne Routen „Fertigen"/„Auf Bestellung" und ohne
  Stückliste entsteht aus einer Bestellung kein Auftrag — dann bleibt das
  Brett leer (Hinweis „Anlage unvollständig" am Produkt).
- **Gruppierung als Einstellung** (`settings.montage`, Aktion
  `fertigung.montage_ebenen_setzen`, auf der Seite unter „Gruppierung
  ändern"): zuerst Stichwörter im Produktnamen (Standard `HE`, `MX` — als
  eigenes Wort, sonst „Sonstige"), dann Attribute in dieser Reihenfolge
  (Standard `Mounting Plate`, `Switches`). Farben und Keycaps zählen
  zusammen, solange sie keine Ebene sind. Heißt ein Attribut je Produkt
  anders („Gateron Switches" statt „Switches"), greift die Ebene trotzdem:
  genauer Name, dann mit `|` genannte Alternativen (`Switches | Typ`), dann
  ein Attribut, das den Namen als Wort enthält. Aufpreise aus dem Shop
  („PC (+20€)") werden aus dem Gruppennamen entfernt.
- **Darstellung:** je Stichwort eine Spalte mit Summe, darin je Plate ein
  Kasten, darin je Switch ein Balken; darüber die größten Bündel. Alle vier
  Sekunden fragt die Seite `GET /api/montage` ab (nur lesend, Zugriff
  Fertigung): Zahlen laufen auf den neuen Wert, Balken wachsen, Geändertes
  leuchtet kurz (mehr = orange, weniger = grün). „Live" wird zur Warnung,
  wenn der Stand älter als 20 Sekunden ist. Vollbild-Knopf für den
  Bildschirm an der Werkbank.
- **Case-Farbe als Merkmal (seit 2026-11-29):** die Farbe steckt nicht in
  den Shop-Optionen, sondern im Gehäuse-Teil der Stückliste (Artikelnummer
  `CS-…` oder „Case/Gehäuse" im Namen — dieselbe Regel wie auf dem
  Fertigungszettel). Die Übersicht führt sie als Merkmal `Case` („Native
  1800 Case Black" → „Black"); sie ist damit Filter und kann als Ebene der
  Gruppierung eingetragen werden (`Case, Mounting Plate, Switches`).
- **Filter oben (seit 2026-11-29):** klickbare Chips je Gruppe — Typ
  (Stichwort im Namen), Case, die eingestellten Ebenen und alle übrigen
  Merkmale der offenen Aufträge (z. B. Keycaps). In einer Gruppe gilt ODER,
  zwischen Gruppen UND. Die Zahl am Chip ist, was unter den Filtern der
  anderen Gruppen übrig bleibt; Baum, Bündel und „Noch zu bauen" rechnen aus
  dem Rest („gefiltert · von N gesamt"). Die Auswahl merkt sich der Browser
  des Geräts (Werkbank-Bildschirm bleibt auf „Black"). Gefiltert wird im
  Brett aus den mitgelieferten Zeilen (`MontageStand.zeilen`), mit denselben
  reinen Funktionen wie auf dem Server.
- Rein und getestet: `fertigung/montage-logik.ts` (`tests/montage.test.ts`),
  Abfrage `fertigung/montage.ts` (`tests/prozesse/montage.test.ts`).

### Zählliste zum Ausdrucken (seit 2026-11-30)

Knopf **„Zählliste drucken"** in der Montage-Übersicht
(`/fertigung/montage/zaehlliste`): die Strichliste für die Werkbank, DIN A4
quer. Sie zählt dieselben offenen Fertigungsaufträge wie das Brett
(bestätigt oder in Arbeit, Soll − gebaut, im Shop Angehaltenes nicht) —
immer alle, ohne die Filter des Bretts. Nur lesend.

- **Liste 1 · Plates mit Switches:** je Plate eine Tabelle, darin je Switch
  eine Zeile mit dem Soll („davon N mit Split Space" steht klein dabei).
- **Liste 2 · Units:** eine Unit ist PCB + Plate + Switches; je PCB und
  Plate eine Tabelle, darin je Switch eine Zeile **ohne** und eine **mit
  Split Space**. Beginnt auf einer neuen Seite.
- **Spalten:** Name, **Soll**, dahinter die **Strichfelder** — je Feld zehn
  Striche (feine Mitte für fünf und fünf), so viele Felder wie das Soll
  braucht; die kleine Zahl im Feld ist der Stand am Feldende (10, 20, …,
  zuletzt das Soll). Je Reihe fünf bis acht Felder, je nach größtem Soll;
  mehr bricht in die nächste Reihe um. Jede Tabelle bleibt auf einer Seite
  zusammen, solange sie darauf passt.
- **Gezählt werden die Teile, nicht die Shop-Optionen:** Plate, PCB und
  Switches kommen aus dem Komponentenverbrauch des Auftrags. Die Rolle
  bestimmt die Artikelnummer (`MP-…` Plate, `SW-…` Switch, `PCB-…` Platine
  — das „Daughter Board" ausgenommen), ohne Nummer der Name (Dämmung,
  Pads und Werkzeug zählen nicht). So steht derselbe Switch in einer Zeile,
  auch wenn er im Shop je Produkt anders heißt, und die PC-Plate der 1800
  getrennt von der der NATIVE 75. **Split Space** kommt aus dem Merkmal der
  Variante (ein Wert, der „Split Space" enthält).
- Aufträge ohne Plate, PCB und Switches (keine Tastatur-Unit) stehen in
  keiner Liste; ihre Stückzahl nennt der Kopf. Fehlt nur ein Teil, steht
  dort „ohne Plate", „ohne PCB" oder „ohne Switches" — diese Gruppen
  stehen hinter den vollständigen.
- Rein und getestet: `fertigung/zaehlliste-logik.ts`
  (`tests/zaehlliste.test.ts`), Abfrage `fertigung/zaehlliste.ts`
  (`tests/prozesse/zaehlliste.test.ts`).

## Abnahmekriterien

1. BoM „Tastatur" mit 20 Positionen, davon Gehäuse-Zeilen je Farbe gefiltert: MO für „Weiß" enthält genau die weiße Gehäuse-Zeile + alle ungefilterten Zeilen; MO für „Schwarz" entsprechend.
2. `produce_mo` mit voller Menge: Komponentenbestände sinken exakt um Soll×Menge, Fertigbestand steigt; alle Moves `done` und im Bewegungsprotokoll sichtbar.
3. Teilproduktion 3 von 5: Backorder-MO über 2 entsteht, Originol-MO `done` mit `qty_produced = 3`.
4. Unbuild von 1 Tastatur stellt die Komponentenmengen der passenden Variante wieder her.
5. MO-PDF enthält scanbare MO-Nummer (Code 128) und die korrekte gefilterte Komponentenliste.
6. Nach Abschluss des letzten MOs eines Shopify-Auftrags ist dessen Lieferung reserviert und erscheint in der „Versandbereit"-Liste.
7. Eine Stückliste mit Phantom-Baugruppe erzeugt Komponentenbewegungen für deren **Bestandteile**, nicht für die Baugruppe; die Herkunft steht am Auftrag.
8. Eine Position mit Verbrauchsart `manual` blockiert die Fertigmeldung, bis sie erfasst ist; `backflush`-Positionen laufen automatisch mit.
9. Nach der Fertigmeldung entspricht der Bestandswert des Fertigprodukts Material + Lohn — nachvollziehbar über die Wertschichten und die Karte „Herstellkosten".

## Bestellung nach dem Druck geändert oder storniert (seit 2026-11-29)

Fertigungsetiketten werden im Stapel gedruckt. Ändert der Kunde danach seine
Bestellung im Shop (anderes Plate, andere Switches) oder storniert er, zieht
KRNL die Belege nach — das gedruckte Etikett des alten Fertigungsauftrags
liegt aber weiter in der Werkstatt. Damit niemand danach baut oder packt:

| Wo | Was passiert |
|---|---|
| Im Moment der Änderung | Vermerk am alten Fertigungsauftrag und Meldung ans Team (Telegram): „Bestellung … wurde geändert — MO … ist hinfällig, NICHT bauen. Stattdessen: MO … — Ausführung". Beim Storno entsprechend. |
| Scan des alten Etiketts (Barcode FERTIGUNG) | Öffnet die Fertigmeldung nicht mehr, sondern sagt dasselbe — mit dem neuen Auftrag. |
| Fertigungsauftrag (Seite) | Roter Hinweis mit Link auf den neuen Auftrag. |
| Fertig melden (Stück ist schon gebaut) | Bleibt möglich, mit Warnung: das Stück gehört zu keiner Bestellung mehr und liegt als Lagerbestand. |
| Scan des Barcodes VERSAND / Packtisch | Die Lieferung wartet auf den NEUEN Fertigungsauftrag; die Meldung nennt den Grund und die hinfällige Ausführung. Ist die richtige gebaut, steht beim Packen „Bestellung wurde geändert — Ausführung prüfen". |

Regel („hinfällig", `src/modules/fertigung/bestellaenderung.ts`): ein offener
Fertigungsauftrag, dessen Bestellung storniert ist oder diese Ausführung
nicht mehr enthält; ein stornierter, dessen Bestellung storniert oder
geändert wurde. Gerechnet wird aus dem Ist-Stand der Belege, es gibt kein
gemerktes Kennzeichen. Ein vor der Änderung BEGONNENER Fertigungsauftrag
bleibt bestehen (wie bisher), ist aber hinfällig.

**Nummerierte Auflage:** tauscht eine Änderung die Ausführung innerhalb
derselben Auflage, behält die Bestellung ihre Nummer — auch wenn gerade eine
niedrigere frei ist. Eine durch Storno frei gewordene Nummer geht weiter an
den nächsten Käufer.

Test: `tests/prozesse/bestellaenderung-fertigung.test.ts`.
