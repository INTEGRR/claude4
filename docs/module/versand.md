# Modul Versand (DHL-Direktanbindung)

API-Referenz: [docs/api-referenz/dhl.md](../api-referenz/dhl.md) · Nachbau-Vorlage: [docs/api-referenz/sendcloud-shopify-funktionsumfang.md](../api-referenz/sendcloud-shopify-funktionsumfang.md)

## Zweck

Ersetzt Sendcloud vollständig: Unser System erstellt DHL-Versandlabels direkt (Parcel DE Shipping API v2), verfolgt den Sendungsstatus und meldet Fulfillment + Tracking selbst an Shopify zurück (inkl. Versandmail an den Kunden über Shopify).

## Ablauf (Happy Path)

```
Fertigung abgeschlossen (alle MOs des Auftrags done)
  → Lieferung (WH/OUT) wird reserviert und erscheint in „Versandbereit"
  → Packen: „Label erstellen" (Versandliste, Packtisch oder Massendruck)
      → POST /orders (Parcel DE Shipping API): shipment_number + Label-PDF
      → Label-PDF in Supabase Storage persistieren (DHL hält es nur ~3 Tage vor!)
      → im selben Schritt ausbuchen (0103): Warenausgang bucht Bestand aus,
        Kartonage wird verbraucht
      → Outbox-Job „shopify_fulfillment_create": fulfillmentCreate mit
        trackingInfo { company: "DHL", number, url } + notifyCustomer: true
        (Shopify verschickt die Versandbestätigung an den Kunden)
      → Label drucken (Labeldrucker des Arbeitsplatzes, sonst PDF)
  → Tracking-Sync aktualisiert den Sendungsstatus bis „zugestellt"
```

**Das Label bucht aus** (Entscheidungslog 2026-10-01, Migration 0103):
sobald das Label rausgeht, ist die Ware weg — Einzel-Label, Massendruck und
Packtisch buchen den Warenausgang mit und reihen die Shop-Rückmeldung ein.
Bis dahin brauchte es einen eigenen Buchen-Schritt bzw. im Massendruck den
Haken „direkt ausbuchen"; ohne ihn blieb die Ware im Lager und Shopify
erfuhr nichts. Die Shopify-Rückmeldung hängt weiterhin am **Warenausgang**,
der jetzt mit dem Label zusammenfällt (wie Sendclouds „Rückmeldung bei
Label-Erstellung").

**Zahlung offen (0135):** Shop-Bestellungen werden beim Eingang bestätigt
und reserviert, auch unbezahlt. Ihre Lieferung ist erst nach
Zahlungseingang versandbereit — bis dahin steht sie mit „Zahlung offen" in
der Karte „Angehalten oder unbezahlt", Packtisch und Label verweigern.

**Im Shop angehalten (0134):** Hält der Shop das Fulfillment einer
Bestellung an, ist ihre Lieferung nicht versandbereit — sie steht in der
Karte „In Shopify angehalten" mit Grund und Notiz, Packtisch und Label
verweigern, die Datenbank lässt das Ausbuchen nicht zu. Freigegeben wird in
Shopify. Einzelheiten: [Integrationen](integrationen.md), Abschnitt
Fulfillment-Halt.

- **Ausnahme „nur Label"** (Haken am Einzel-Label bzw. „nicht ausbuchen" im
  Massendruck): die Lieferung bleibt reserviert, der Buchen-Schritt bleibt
  angeboten.
- **Nachholen:** Lieferungen mit Label, die nicht ausgebucht sind, zeigt die
  Versandseite oben mit „Alle ausbuchen" und je Zeile „Ausbuchen"
  (`versand.gelabelte_ausbuchen`) — bucht wie direkt nach dem Label.
- **Ersatz-Label nach Storno:** eine ausgebuchte Lieferung, deren Label
  storniert wurde, bekommt in der Sendungsliste „Ersatz-Label"; die neue
  Sendungsnummer geht an Shopify (war schon gemeldet: Tracking-Nachtrag am
  bestehenden Fulfillment). Ohne Storno bleibt eine ausgebuchte Lieferung
  gesperrt.
- Nur reservierte Lieferungen (`assigned`) werden ausgebucht; scheitert die
  Buchung, bleibt das Label gültig, der Grund steht am Beleg und die
  Lieferung erscheint unter „Nachholen".
- Im Shopify-Probelauf steht die Rückmeldung als „Bestellung als versendet
  melden" in der Debug-Box; im Modus „nur lesen" wird sie übersprungen.

## Artikelgewichte (Versandgewicht)

Das Paketgewicht ist Warengewicht (Gewicht je Stück am Artikel,
`product_templates.weight_g`) plus Leergewicht der Kartonage. Der
Shopify-Produktimport hatte keine Gewichte übernommen — ohne sie rechnet der
Versand mit 0 g, und Versandregeln wählen das falsche DHL-Produkt.
Seit 2026-10-01 (Entscheidungslog „Gewichte im Versand"):

- **Versand → Karte „Gewichte fehlen":** alle Artikel offener Lieferungen
  ohne Gewicht, je Zeile ein Feld „g je Stück" (`versand.artikelgewicht_setzen`
  — Bereich Versand, darf also auch die Lager-Rolle) und der Knopf
  **„Gewichte aus Shopify übernehmen"** (`versand.gewichte_aus_shopify`):
  liest je verknüpfter Shop-Variante `inventoryItem.measurement.weight`
  (reine Abfrage, auch im Modus „nur lesen" und im Probelauf), rechnet in
  Gramm um und setzt es nur, wo KRNL noch keines führt (mit „überschreiben"
  auch gepflegte).
- **Beim Packen im Scanfeld:** eine Position ohne Gewicht zeigt „Gewicht
  fehlt" mit Eingabefeld; gespeichert wird am Artikel, danach rechnet KRNL
  Paketgewicht und DHL-Produktvorschlag neu — die gescannten Mengen bleiben.
- Das Gewicht gilt je Artikel (alle Varianten).

## Versandregeln (Kleinpaket/Paket-Wahl)

Regelwerk nach Sendcloud-Vorbild („wenn Bedingung, dann Aktion"), gepflegt
unter Einstellungen → Versandregeln, ausgewertet von oben nach unten — je
Aktion gewinnt die erste passende Regel, weitere Regeln steuern andere
Aktionen bei (Stapeln):

- **Bedingungen**: Gewicht (min/max), Zone (DE / EU-Zollunion / Welt),
  SKU-Muster (`KC-*`, eine Position genügt oder alle), „passt ins
  Kleinpaket".
- **Aktionen**: DHL-Produkt, Abrechnungsnummer, Transportversicherung ab
  Warenwert (versichert wird die Auftragssumme).
- **Kleinpaket-Eignung** steht am Produkt: Flag „passt ins Kleinpaket" plus
  **Platzbedarf** (1 = ein volles Kleinpaket, 35,5 × 25 × 8 cm; zwei Stück je
  Kleinpaket sind also 0,5, eine Tastatur etwa 3). Geprüft wird die ganze
  Lieferung, vier K.-o.-Kriterien:
  1. **Jede** Position muss markiert sein — eine unmarkierte (die Tastatur
     zum Zubehör) macht die Sendung zum Paket.
  2. Der Platz reicht: Summe (Menge × Platzbedarf) ≤ 1.
  3. Versandgewicht ≤ 1 kg — **einschließlich Karton**, denn gewogen wird das
     Paket. Diese Prüfung sitzt in der Eignung selbst, nicht nur im
     Höchstgewicht der Regel: sonst würde eine entschärfte Regel ein von DHL
     abgelehntes Label vorschlagen.
  4. Die gewählte Kartonage ist als Kleinpaket zugelassen (siehe unten).
- Die Regeln liefern einen **Vorschlag** am Packtisch (sichtbar mit
  Regelname, Produkt vorausgewählt, überschreibbar) und steuern den
  Massendruck. Ohne Regeltreffer gilt die Länder-Automatik: DE → V01PAK,
  EU → V54EPAK, sonst V53WPAK.
- Die **Abrechnungsnummer** wird zum Produkt passend gebildet (Verfahren 62
  für Kleinpaket, 01 für Paket …): Standard-Nummer aus der Umgebung, das
  Verfahren wird ausgetauscht, die Teilnahme bleibt; eine Regel kann eine
  abweichende Nummer explizit setzen. Voraussetzung: die Produkte sind im
  DHL-Geschäftskundenvertrag gebucht.

## Kartonagen (Verpackung und Verbrauch)

Eine Kartonage ist **kein eigener Stammdatenzweig, sondern ein Produkt mit
Zusatzangaben** (Einstellungen → Kartonagen): Bestand, Einkaufspreis,
Leergewicht und Meldebestand kommen aus dem verknüpften Artikel, neu sind nur
Fassungsvermögen (gleiche Skala wie der Platzbedarf), Höchstgewicht des
Inhalts und die Kleinpaket-Tauglichkeit.

- **Karton gleich mit anlegen** (2026-12-07): In der Auswahl „Bestandsartikel"
  legt „Neu anlegen" den Karton als Artikel an (Bezeichnung, Artikelnummer,
  Leergewicht in g inkl. Füllmaterial, Einstandspreis; nicht verkaufbar,
  eingekauft) und wählt ihn sofort aus. Bestand bucht man wie bei jedem
  Artikel; ohne Bestand meldet der Warenausgang den Karton als Fehler am
  Beleg, blockiert aber nicht.

- **Wahl**: die kleinste Kartonage, deren Fassungsvermögen den Platzbedarf
  deckt und deren Höchstgewicht das Warengewicht trägt. Ein Keycap-Set reist
  damit nicht im Tastaturkarton.
- **Gewicht**: Versandgewicht = Warengewicht + Leergewicht der Kartonage. Das
  ist der Wert, den DHL bekommt und der am Packtisch vorbelegt ist — an der
  Kleinpaket-Grenze (980 g Ware + 60 g Karton) entscheidet genau das über
  Annahme oder Ablehnung.
- **Verbrauch**: beim **Warenausgang** (nicht beim Etikettieren — ein
  storniertes Label verbraucht keinen Karton) bucht `packaging_consume()` ein
  Stück als Bestandsbewegung denselben Weg wie die Ware. Damit gilt die
  Grundregel weiter: jede Bestandsänderung ist eine Bewegung, der Kartonvorrat
  läuft über Meldebestände und Auswertungen wie jedes andere Material. Die
  Funktion ist idempotent; scheitert sie (Karton nicht auf Bestand), blockiert
  das den Warenausgang nicht, sondern hinterlässt einen Fehler am Beleg.
- Ohne gepflegte Kartonagen bleibt alles wie zuvor: reines Warengewicht, keine
  Verbrauchsbuchung.

## Packzettel (Kommissionier- und Scanbeleg)

Jede Lieferung hat eine Druckansicht `/lager/<id>/druck` (Knopf
„Packzettel" an der Lieferung, 🖨 in der Versandbereit-Liste): oben der
beschriftete **VERSAND-Barcode** (Lieferungsnummer — im Scanfeld startet
er den Packablauf), dazu Auftrag/Shopify-Nummer/Kunde, die Lieferadresse, die
**Kundennotiz** und die Positionsliste mit **Artikel-Code je Zeile** (EAN
bzw. Code 128 der SKU) zum Gegenscannen, dem Belegtext „Lieferschein"
des Artikels (`description_picking`) und einem Abhak-Kästchen. Die
Positionen stehen **nach Artikelname** — die Laufreihenfolge beim
Sammeln (Lagerplätze gibt es vorerst nicht). Unten zwei Felder
„Gesammelt von" und „Gepackt von". Für Bestellungen mit Fertigung
wandert der Fertigungszettel mit der Ware (Barcode VERSAND unten startet
das Packen, docs/module/fertigung.md); den Artikel-Code zum Gegenscannen
trägt seit 2026-11-29 nur noch der Packzettel — er ist zugleich der
Kommissionierbeleg.

Eine Datenquelle für alle Wege: `src/modules/versand/packzettel-daten.ts`
speist die HTML-Ansicht, den **Sammeldruck** `/versand/packzettel?ids=…`
(bis 100 Zettel in einem Dokument, Seitenumbruch je Lieferung) und das
**PDF der Druckbrücke** (`packzettel-pdf.tsx`, A4). Gedruckt wird aus der
Versand-Liste: Zeilen anhaken (oder „Alle auswählen") → **„Packzettel
drucken (N)"** führt `versand.packzettel_drucken` aus — auf dem
A4-Drucker des Arbeitsplatzes (Druckart `packzettel`, sonst Ersatz),
ohne Drucker öffnet der Sammeldruck im Browser. Die Lieferung merkt sich
`packzettel_gedruckt_am` (Marke „Zettel gedruckt"). Der Packzettel-Druck arbeitet
schon immer mit **ausdrücklichen IDs** (genau die angehakten Zeilen, kein
Neufiltern beim Klick) — anders als der Massendruck bis 2026-12-06.

## Artikelbilder (seit 2026-11-29, Migration 0149)

Am Packtisch und auf dem Packzettel steht bei jeder Position ein Bild des
Artikels — damit beim Packen auf einen Blick klar ist, was ins Paket gehört.

- **Woher:** je mit dem Shop verknüpfter Variante EIN Bild aus Shopify (Bild
  der Variante, sonst Titelbild des Shop-Produkts). Gespeichert wird nur die
  Adresse (`product_variants.bild_url`), das Bild bleibt beim Shop.
- **Holen:** Integrationen → **„Produktbilder aus Shopify holen"**
  (`integrationen.produktbilder_holen`). Daneben steht, wie viele
  Shop-Artikel schon ein Bild haben. Nach neuen Produkten oder Bildern im
  Shop noch einmal holen. Im Peak gesperrt.
- **Packtisch:** das Bild steht links an der Position (96 px, in Farbe).
- **Packzettel:** kleines Bild vor dem Artikelnamen, im PDF der Druckbrücke
  und in der Druckansicht im Browser. Lädt ein Bild beim Drucken nicht
  (Zeitlimit 3 s), druckt der Zettel ohne dieses Bild.
- **Produkt und Variante:** das Bild steht klein neben dem Namen auf der
  Produktseite, in deren Variantenliste und auf der Variantenseite.
- **Immer klein:** überall im ERP wird die Fassung in doppelter
  Anzeigegröße verlangt (wenige Kilobyte, `ArtikelBild` bzw. `bildKlein`)
  und erst geladen, wenn sie sichtbar wird — Bilder bremsen keine Seite.
- **Ohne Bild** — Bauteile, die nicht im Shop stehen, oder Shop-Artikel
  ohne Bild — bleibt alles wie zuvor.

## Kommissionieren (/kommissionieren, seit 0091)

Bestellung für Bestellung die Ware im Lager sammeln und zum Packtisch
bringen — **analog** mit dem Packzettel oder **digital** am Handy/Tablet.
Der Packtisch scannt danach wie gewohnt jeden Artikel noch einmal als
Kontrolle; Kommissionieren bucht nichts.

- **Prozess:** optionaler Schritt `kommissionieren` im Versandprozess
  zwischen Verfügbarkeit und Packtisch (Aktion `lager.kommissionieren`).
  Abschaltbar je Firma (Prozesse → Versand); dann verschwindet der
  Menüpunkt und der Ablauf geht direkt zum Packtisch. Die Lieferung
  bleibt `assigned` — „kommissioniert" ist eine Tatsache am Beleg
  (`kommissioniert_am/_von`), kein zweiter Zustand.
- **Arbeitsvorrat** (`/kommissionieren`, Menü im Verkauf):
  versandbereite Lieferungen, Priorität und ältestes Datum zuerst, mit
  Marken „sammelt: Name", „teilweise 2/5", „Zettel gedruckt".
  **„Nächste Bestellung"** beansprucht die nächste freie (oder die eigene
  angefangene) und öffnet sie. Bereits kommissionierte stehen darunter
  („wartet am Packtisch").
- **Filterleiste (seit 2026-12-06, per Einstellung, Standard aus):** mit
  `settings.filterleiste.kommissionieren` steht über dem Vorrat die
  gemeinsame Filterleiste ([filterleiste.md](filterleiste.md)) — Ansichten
  (Alle, Meine, Einzelpositionen, Dringend, Papierweg offen),
  Schnellsuche (Lieferung, Auftrag, Shop-Nummer, Kunde, Ort, Artikel, SKU)
  und 14 Felder: Produkt (Baum, mit „nur Gewähltes"), SKU, Einzelposition,
  Dringend, Sammler („ich", „niemand", Namen; Sperre jünger als 30 Minuten)
  als Standard; Positionen, Stück, Kommissionier-Stand, Lieferland
  (Label-Formel), Kunde/Empfänger, Lieferung, Auftrag, Packzettel gedruckt,
  Termin. Schlüssel wie bei Versandbereit, wo die Bedeutung gleich ist.
  Gefiltert wird in der Datenbank **vor** der Grenze von 200 (darüber
  „200 von N angezeigt — Filter eingrenzen"). **„Nächste Bestellung"**
  zieht aus der gefilterten Menge — eigene angefangene zuerst, sonst die
  erste freie in der Standardreihenfolge (eine gewählte Sortierung ändert
  nur die Anzeige); die Chips stehen direkt darüber. Sperre und
  Reservierung des Sammelns sind unverändert; Scanfelder gibt es auf dieser
  Seite nicht. Aus: der Vorrat wie bisher.
- **Sperre:** `lager.kommissionierung_starten` setzt
  `kommissionierung_von/_seit`. Solange jemand sammelt (bis 30 Minuten
  ohne Abschluss), wird ein Zweiter mit Namen abgewiesen — auch beim
  Melden.
- **Sammel-Screen** (`/kommissionieren/<id>`, fürs Handy gebaut): eine
  große Karte je Artikel mit Name, SKU/Barcode, Belegtext und „0 / 2",
  geführt in Laufreihenfolge. Gescannt wird mit dem **Bluetooth-
  Handscanner** (unsichtbares Feld ohne Bildschirmtastatur) oder der
  **Kamera** (eingebauter `BarcodeDetector`, sonst — etwa auf iPhone —
  `@zxing/browser`, erst bei Bedarf geladen); SKU eintippen geht immer.
  Fremde Artikel: Fehlerton und Vibration. „+1 ohne Scan" gibt es nur für
  Artikel ohne SKU und Barcode (wird am Beleg vermerkt), „Fehlt" markiert
  und springt weiter, „Übersicht" zeigt alle Positionen. „Fehlt" lässt
  sich jederzeit zurücknehmen: „Rückgängig" in der Meldung, „Doch da" an
  der Karte (über die Übersicht erreichbar), die Liste unter „Alles durch"
  oder die offene Zeile im Abschluss antippen.
- **Ohne Scan bestätigen (Einstellung, für den Start ohne Barcodes):**
  Einstellungen → Versand & Druck → Kommissionieren
  (`einstellungen.kommissionieren_setzen`,
  `settings.kommissionieren.manuell_bestaetigen`). An: jede Karte hat
  „+1" und „Alle n" (setzt die offene Menge auf einmal), Scannen geht
  weiterhin; im Handbetrieb wird „ohne Scan" nicht an jeder Lieferung
  vermerkt. Der Arbeitsvorrat zeigt die Betriebsart („ohne Scan erlaubt"
  bzw. „Scan-Pflicht"). Aus: Scan-Pflicht bis auf Artikel ohne Code. Der Fortschritt
  liegt zusätzlich im Browser — ein Reload verliert nichts. Packzettel
  drucken geht vom Handy auf den Drucker des Arbeitsplatzes.
- **Abschluss:** `lager.kommissionieren` prüft serverseitig dieselbe
  Rechnung wie der Screen (`kommissionier-logik.ts`): nichts Fremdes,
  nicht zu viel, und vollständig — sonst nur mit **„unvollständig"** und
  Vermerk. Gespeichert wird je Bewegung `stock_moves.qty_kommissioniert`
  (Fortschritt, getrennt von `qty_done`); vollständig setzt die Marke,
  unvollständig schreibt „fehlt: …" als Fehler in den Verlauf der
  Lieferung und lässt sie im Vorrat. Die Sperre fällt in beiden Fällen.
- **Anzeige:** Die Versand-Liste zeigt je Zeile „kommissioniert" bzw.
  „sammelt: Name" und „Zettel gedruckt"; der Packtisch zeigt nach dem
  Scan „kommissioniert von … am …".

## Packen im Scanfeld (/scanner, früher /packtisch)

**Ein Scanfeld für alles** (Entscheidungslog 2026-10-01): Der eigene
Packtisch-Menüpunkt ist im Menüpunkt **„Scannen"** aufgegangen — die
gescannte Nummer entscheidet den Ablauf. Ein **Packzettel** (Lieferung
`WH/OUT/…`, auch Auftrags- oder Shop-Nummer) startet den Packablauf unten;
Wareneingang/Transfer und Fertigungsauftrag laufen als Checkliste
(docs/module/rollen-auswertungen-scanner-ki.md). Vorher buchte ein am
Scanner gescannter Packzettel die Lieferung als bloßen Transfer — ohne
Label und ohne Shop-Rückmeldung. `/packtisch` leitet auf `/scanner` um;
die Auflösung des Versand-Codes lebt in `versand/packtisch-beleg.ts`
(genutzt von `/api/scanner/lookup`, Antwort `{ versand }`).

Der Packablauf (Schreibrechte im Versand nötig) ist dieselbe Scan-Maschine
wie die Checkliste (Dauerfokus-Feld, Beeps, Leuchten), aber ohne
Teilmengen: ein Paket ist erst dann ein Paket, wenn alles drin ist.
Scans werden in beiden Tastaturbelegungen gesucht: ein US-Scanner an
deutschem Windows liefert „WH-OUT-00003" statt „WH/OUT/00003"
(`shared/scan.ts`, docs/module/rollen-auswertungen-scanner-ki.md).

1. **VERSAND-Code scannen** (vom Fertigungs- oder Packzettel). Ohne
   Scanner gibt es ein sichtbares Eingabefeld für Liefer-, Auftrags-
   oder Shopify-Nummer — nach dem Öffnen springt der Fokus zurück ans
   Scanfeld für die Artikel-Scans. `/api/packtisch/lookup`
   liefert die Sendung mit Auftrag, Kunde, Lieferadresse, den Positionen
   (je Variante aggregiert, mit SKU/Barcode) und dem Regelvorschlag für
   Gewicht und DHL-Produkt. Wächter mit Klartext statt stummem Fehler:
   „wartet auf die Fertigung: WH/MO/…" (der Zettel hängt noch dort),
   „nicht reserviert", „bereits versendet", „Position ohne SKU/Barcode".
   Ein vorhandenes Label ist kein Blocker — es wird wiederverwendet.
   Neben der Lieferadresse steht „Adresse prüfen" (siehe unten, „Adresse
   prüfen"): DHL prüft die Sendung vor dem Label, das Ergebnis erscheint in
   der Meldezeile.
2. **Artikel scannen** (SKU- oder Artikel-Barcode vom Zettel bzw. vom
   Produkt) oder per +/− abhaken; fremde Artikel lehnt der Tisch mit
   Fehlerton ab.
   **Ohne Artikel-Scan (seit 2026-12-08):** Wurde noch kein Artikel
   gescannt oder abgehakt, füllt der erneute Scan des VERSAND-Codes alle
   Positionen auf Soll („alles wie geplant im Paket", wie in der
   Fertigung) und wechselt in die Bestätigung. Ein angefangenes Paket mit
   Teilmengen bleibt gesperrt, bis es vollständig ist. **Gehört mehr als
   ein Stück ins Paket** (mehrere Positionen oder Menge über 1), blinkt
   vorher eine Warnung orange/rot mit der Stückzahl („Inhalt prüfen");
   erst ein weiterer Scan des VERSAND-Codes (oder „Alles drin") führt in
   die Bestätigung.
3. **VERSAND-Code erneut scannen**, wenn alles im Paket ist → Bestätigung
   mit Gewichts-/Produktfeld (vorbelegt aus der Versandregel) → dritter
   Scan oder Knopf führt `versand.packtisch_abschliessen` aus: Label,
   Warenausgang, Kartonage, Shopify-Fulfillment mit Tracking (Shopify
   benachrichtigt den Kunden). Die Gegenprobe „gescannt ⊇ Soll" läuft
   serverseitig noch einmal — der Arbeitsplatz ist nur die Hülle um die
   Registry-Aktion (docs/prozesse.md, Abschnitt „Packtisch").
4. **Nur Drittland (seit 2026-12-11): Abfrage „Zolldokument (CN23)
   gedruckt?"** Gehört ein Zolldokument zur Sendung, blinkt nach dem Buchen
   eine Abfrage: Blatt aus dem A4-Drucker nehmen, ankleben, dann den
   VERSAND-Code dieser Sendung **noch einmal scannen** (oder „OK, klebt").
   Erst dann ist die Sendung fertig; ein anderer Zettel startet vorher kein
   neues Paket. Kam nichts aus dem Drucker: **„Erneut drucken"**
   (`versand.zolldokument_drucken`) druckt nur das Zolldokument noch einmal,
   Label und Buchung bleiben, wie sie sind. Sagt die Meldung „wartet noch am
   Drucker", hat der Drucker den ersten Auftrag noch nicht abgeholt: Drucker
   prüfen. Ohne A4-Drucker am Platz öffnet das PDF im Tab. Später findet man
   das Dokument unter Versand › Sendungen › „Zoll". Dieselbe Abfrage
   erscheint als Dialog, wenn das Label in der Versandliste über „Label
   erstellen" oder „Ersatz-Label" entsteht (dort ohne Scan, mit „OK, klebt"
   oder Enter). Der Massendruck fragt nicht je Sendung ab.

Druckt die Brücke am Platz des PCs (siehe „Arbeitsplätze und Drucker"),
kommt das Label still aus dem Labeldrucker des Tisches — **ohne**
zusätzlichen Tab (früher öffnete er immer, das ergab Doppeldrucke); die
Meldung sagt, auf welchem Drucker. Nur ohne Drucker öffnet es sich als
Tab und über den Knopf „Label öffnen". Im Kopf der Seite zeigt ein
Typenschild, ob DHL konfiguriert ist (sonst mit den Namen der fehlenden
Variablen). Der Scan des nächsten Zettels im „Versandfertig"-Zustand
geht zurück ans Scanfeld, das ihn wieder zuordnet — das nächste Paket,
ein Wareneingang oder ein Fertigungsauftrag, ohne Seitenwechsel.

## Druckbrücke (stiller Druck am Arbeitsplatz)

Die App (Vercel) erreicht die LAN-Drucker nie — deshalb ein
**Pull-Modell**: Aktionen reihen Druckaufträge ein (Tabelle
`druckauftraege`, idempotent solange einer offen ist), und kleine Agenten
auf den Arbeitsplatz-PCs holen ab, drucken und quittieren. Kein
Benutzer-Login auf den Geräten; authentifiziert wird über das gemeinsame
Token.

**Der Druckweg ist eine Betreiber-Einstellung**, keine Env-Variable
(Einstellungen → Versand & Druck, Registry-Aktion
`einstellungen.druckbruecke_setzen`, settings-Schlüssel `druckbruecke`;
Reihenfolge wie bei den KI-Modellen: Einstellung → Env-Notausgang
`DRUCK_AGENT_TOKEN` → Standard):

- **„PDF im Browser"** (Standard): Labels und Zettel öffnen als Tab und
  laufen über den Browser-Druckdialog — zum Testen und für Aufbauten
  ohne Agenten, kein Setup nötig.
- **„Druckbrücke"**: Aufträge gehen in die Warteschlange und die Agenten
  drucken still. Beim ersten Umstellen erzeugt die App das Agent-Token
  automatisch; es steht in der Karte zum Kopieren. Gilt sofort, kein
  Redeploy.

### Arbeitsplätze und Drucker (0087)

Jeder Druck kommt am Platz des PCs heraus — zwei Packtische mit je
eigenem Labeldrucker (verschiedene Formate), der Etikettendrucker für
Fertigungsaufträge und der A4-Drucker der Werkstatt. Gepflegt unter
**Einstellungen → Arbeitsplätze & Drucker** (nur Administratoren):

- **Arbeitsplätze** sind die Arbeitsplätze der Fertigung (`work_centers`,
  eine Liste für alles) mit einer **Art**: Fertigung (Montagetisch),
  Versand (Packtisch), Lager, Sonstiges. Angelegt/geändert über
  `fertigung.arbeitsplatz_anlegen/_aendern`.
- **Drucker** (`drucker`): Name, Standort, Name unter Windows, Typ
  (Etikett oder A4), Etikettenmaße in mm (bei Etiketten Pflicht) und
  optional das **DHL-Format** für Labels auf diesem Drucker — das Label
  wird schon beim Erzeugen in diesem Format bei DHL bestellt
  (`shipments.label_format`); ohne Angabe gilt das Standardformat aus
  Versand & Druck. Aktionen `einstellungen.drucker_speichern/_schalten/
  _loeschen` (Löschen storniert offene Aufträge des Druckers).
- **Druckwege** (`arbeitsplatz_druckwege`): je Arbeitsplatz und Druckart
  ein Drucker — Druckarten `versandlabel`, `packzettel`,
  `fertigungszettel`, `fertigungsetikett`, `artikeletikett`. Die Zeile
  **„Ersatz"** (Weg ohne Arbeitsplatz) springt für alle Plätze ohne
  eigenen Weg ein. Aktion `einstellungen.druckweg_setzen`.

**Wo bin ich?** Jeder PC wählt **einmal oben im Kopf** seinen
Arbeitsplatz (Cookie `erp_arbeitsplatz`, 400 Tage, übersteht das
Abmelden). Ab dann druckt jede Anmeldung an diesem PC auf die Drucker des
Platzes; umschalten geht jederzeit im Kopf. `serverAktion` gibt den Platz
als `arbeitsplatzId` an die Aktionen weiter.

**Auflösung je Druck** (`src/modules/druck/`): Weg des Platzes → Ersatz →
PDF im Browser. Die Meldung sagt, wohin geschickt wurde, z. B. „An
HP Werkstatt (Montagetisch 1) geschickt — Ersatzdrucker, Packtisch 1 hat
keinen Drucker für Fertigungszettel." (seit 0164 „geschickt" statt
„gedruckt", siehe „Druck-Warteschlange") Ein abgeschalteter Drucker oder
Arbeitsplatz zählt wie keiner.

### Etiketten: Fertigungs- und Artikel-Etikett

Die Druckarten `fertigungsetikett` und `artikeletikett` drucken auf
Etikettendruckern (Label-Ident in der Fertigung, Brother QL am Packtisch).
Das PDF hat **genau die Größe des Etiketts am Zieldrucker**
(`drucker.breite_mm × hoehe_mm`, in dieser Lage); ohne Maße — und im
Browser — gilt **100 × 50 mm**. Je Etikett bzw. Kopie eine Seite; die
Fläche wird je Größe aufgeteilt (wird der Code flacher als 8 mm, fallen
erst zweite Zeilen, dann Nebenzeilen weg). Barcodes gehen als Vektor ins
PDF (kein Bild, das beim Einpassen verschwimmt), kodiert mit bwip-js.
Code: `src/modules/druck/etikett-layout.ts` (rechnet, DB-frei),
`etikett-pdf.ts` (react-pdf ohne JSX), `etiketten.ts` (Daten + PDF).

- **Fertigungsetikett** — `fertigung.etikett_drucken` (Knopf „Etikett
  drucken" am Fertigungsauftrag, „Etiketten drucken" in der Auswahl der
  Auftragsliste): MO-Nummer als großer Code 128 (das eine Scanfeld liest
  sie, auch vom Scanner mit US-Belegung), darunter Nummer und Menge groß,
  Produkt/Variante, „SKU · Termin · N Komponenten", Verkaufsauftrag
  (Shopify-Name) und Kunde. Ein Etikett je Auftrag.
- **Artikel-Etikett** — `lager.artikeletikett_drucken` (Bereich Lager; an
  der Variante mit Anzahlfeld, nach dem Wareneingang je Zeile vorbelegt mit
  der gebuchten Menge, im KI-Chat „20 Etiketten für KC-001"): Name,
  Merkmale der Variante, Code mit Klartext, SKU. Code = gültige EAN-13 als
  EAN, sonst der Barcode bzw. die SKU als Code 128 (dieselbe Wahl wie auf
  Fertigungs- und Packzettel). **Ein Druckauftrag je Variante** mit
  `anzahl` (1–500); gleiche Varianten werden zusammengefasst, höchstens
  2000 Etiketten je Druck. Varianten ohne Barcode und SKU werden
  abgewiesen.
- Ohne Drucker liefert die Aktion den Link aufs PDF im Browser
  (`/api/etikett/fertigung?ids=…`, `/api/etikett/artikel?pos=<id>:<n>,…`),
  der Knopf öffnet ihn sofort im neuen Tab.
- Ein noch offener Auftrag desselben Belegs am selben Drucker wird nicht
  verdoppelt; die Meldung sagt dann „lag schon in der Warteschlange".
- **Kein Autodruck beim Bestätigen** eines Fertigungsauftrags
  (Entscheidungslog 2026-10-01) — gedruckt wird per Knopf, wenn die
  Arbeit beginnt.

**Übergang:** Solange **kein** Drucker angelegt ist, läuft die Brücke wie
vor 0087 über die festen Ziele `labeldrucker`/`zetteldrucker` (Alt-Agenten
mit `DRUCK_ZIELE` drucken weiter). Sobald der erste Drucker existiert,
gehen Aufträge nur noch an Drucker — alte Pakete je PC dann durch die
Pakete je Drucker ersetzen.

### Druck-Warteschlange (Seite „Druck", seit 2026-12-11, Migration 0164)

**Die Warteschlange lebt in KRNL, nicht in Windows** (Entscheidungslog
2026-12-11). Der Windows-Agent gibt genau EINEN Auftrag an Windows und
holt den nächsten erst, wenn Windows diesen aus seiner Warteschlange
entlassen hat. Alles, was wartet, lässt sich deshalb in KRNL sofort
abbrechen, vorziehen oder anhalten.

- **Seite `/druck`** (Bereiche Versand, Lager, Fertigung, Reparatur): je
  Drucker die Lage in einem Satz (bereit, druckt, angehalten, Störung mit
  Klartext, kein Kontakt), die wartenden Aufträge und die letzten 25
  beendeten. Lädt sich selbst neu.
- **Kopfzeile:** Leuchte plus ein Wort („Drucker bereit", „druckt (3)",
  „Drucker prüfen", „Drucker steht") für die Drucker des Platzes; Klick
  öffnet `/druck`. Fragt alle 15 s `GET /api/druck/zustand`.
- **Aktionen** (Registry `druck.*`, prozessfrei, durch den Torwächter;
  erlaubt, wer in einem der vier Bereiche schreiben darf):
  `druck.auftrag_abbrechen`, `druck.alle_abbrechen` (leert auch die
  Windows-Warteschlange), `druck.drucker_anhalten` (Anhalten/Weiter —
  Aufträge sammeln sich sichtbar), `druck.auftrag_vorziehen` („Zuerst"),
  `druck.auftrag_neu_drucken` (neuer Auftrag mit `neudruck_von`; nicht,
  solange das Original oder ein Neudruck noch wartet),
  `druck.drucker_zuruecksetzen` (Agent löscht alle Aufträge des Druckers
  aus Windows; hängt dort etwas fest und läuft er als Administrator,
  startet er den Windows-Druckdienst neu und leert dessen Ablage).
- **Status eines Auftrags:** `offen` (wartet bzw. liegt beim Drucker),
  `gedruckt` (= Windows hat ihn vollständig an das Gerät abgegeben — ob
  das Blatt im Fach liegt, meldet ein USB-Drucker nicht; der Beweis ist
  der Scan), `fehler` (mit Klartext), `abgebrochen`, `verfallen`.
- **Meldung nach dem Einreihen:** „An <Drucker> geschickt." — mit Zusatz,
  wenn der Drucker gerade nicht druckt, angehalten ist oder Aufträge
  davor warten. Nie mehr „Gedruckt".
- **Verfall:** War der Drucker länger als 15 Minuten nicht druckbereit
  (PC aus, Programm beendet, Drucker aus), verfallen die offenen Aufträge,
  die älter als 15 Minuten sind — sie werden nicht Stunden später still
  nachgedruckt. Anhalten in KRNL lässt nichts verfallen.
- **Sammeldruck:** `fertigung.zettel_drucken` und
  `versand.packzettel_drucken` schicken Stapel von 10 als einen Auftrag
  (`beleg_ids`), ein PDF je Stapel.

**Protokoll des Agenten** (zusätzlich zu Abholen/Quittieren): alle 3 s
`POST /api/druck/status` mit `{ drucker, zustand: { bereit, text,
in_windows, agent, admin }, laufend?, zurueckgesetzt? }`; Antwort
`{ aktiv, pausiert, zuruecksetzen, abbrechen, wartend, druckername }`. Abgeholt wird
nur, wenn der Drucker bereit, nicht angehalten und etwas wartend ist. Nach
der Übergabe an SumatraPDF (Frist 60 s + 15 s je Seite) wartet der Agent,
bis sein Auftrag aus der Windows-Warteschlange verschwunden ist (höchstens
2 min + 30 s je Seite, sonst Fehler mit Klartext und der Auftrag wird aus
Windows entfernt). Den Zustand liest er über `Get-Printer` und
`Get-PrintJob`; fehlen die Befehle, arbeitet er wie vor 0164. Der
Node-Agent (Linux/macOS) und Alt-Agenten melden keinen Zustand und laufen
unverändert weiter. Die Logik „Lage in einem Satz" ist DB-frei in
`src/modules/druck/lage.ts`.

**Tray-Programm am Druck-PC** (`scripts/krnl-druck-tray.ps1`, Windows):
ein Punkt neben der Uhr — grün (bereit), gelb (angehalten/startet), rot
(Drucker aus, nicht verbunden, Störung, KRNL nicht erreichbar) — mit
Warnung als Sprechblase beim Wechsel auf rot. Es startet je Drucker den
Agenten unsichtbar und startet ihn nach einem Absturz neu (kein
Konsolenfenster mehr), liest deren `status-<Drucker-ID>.json` und bietet
im Menü: Warteschlange in KRNL öffnen, Drucker zurücksetzen, Druckdienst
neu starten (fragt nach Administratorrechten), Protokoll, Beenden. Das
**Paket je PC** (`GET /api/druck/paket?pc=1&platz=<Arbeitsplatz>`, ein
Knopf je Standort unter Einstellungen → Arbeitsplätze; ohne `platz` alle
aktiven Drucker) enthält Tray-Programm, Agent, `drucker.json` (Adresse,
Token, die aktiven Drucker dieses Standorts), `KRNL-Druck-starten.cmd`,
`KRNL-Druck-einrichten.cmd` und `LIESMICH.txt`. Laden dürfen es Administratoren und, über den Knopf „Druck-Programm für
diesen PC laden" auf der Seite `/druck`, auch Versand und Lager (das
Paket je Drucker bleibt bei Administratoren). Windows-Administratorrechte
braucht die Einrichtung nicht — nur „Druckdienst neu starten". **Ein Doppelklick auf
`KRNL-Druck-einrichten.cmd` richtet alles ein:** alte Autostarts der
Druckbrücke weg, neuer Autostart, Programm starten. Das Tray-Programm
beendet beim Start die alte Druckbrücke (Fenster `druckbruecke-starten.cmd`
und deren Agenten), damit nie alt und neu zugleich abholen. Ein zweiter
Druck-PC (z. B. zweiter Versandtisch) bekommt sein eigenes Paket mit den
Druckern seines Standorts.

**Druckername aus KRNL:** die Antwort der Statusstelle trägt
`druckername`; der Agent übernimmt ihn laufend. Ein in KRNL geänderter
„Name unter Windows" gilt nach Sekunden, ohne neues Paket. Kennt Windows
den Namen nicht, meldet der Agent das als Störung samt der Liste der
Namen, die Windows kennt.

### Einrichtung der Agenten (ein Agent je Drucker)

1. Einstellungen → Versand & Druck: den Druckweg auf **Druckbrücke**
   stellen (erzeugt das Agent-Token).
2. Einstellungen → Arbeitsplätze & Drucker: Plätze, Drucker und Wege
   anlegen; das Paket gibt es oben auf der Seite in der Karte
   **„Druckbrücke einrichten — ein Paket je Drucker"** (drei Schritte,
   ein Knopf „Paket herunterladen" je aktivem Drucker, Warnung, wenn der
   Windows-Druckername fehlt) und an der Druckerzeile in der Spalte
   „Paket"
   (`GET /api/druck/paket?drucker_id=…`, nur Administratoren — es enthält
   das Token). Darin: `druck-agent.ps1` (Windows-Agent, unverändert aus
   `scripts/`), `druckbruecke-starten.cmd` mit Adresse, Token,
   Drucker-ID und Windows-Druckername bereits eingetragen (startet nach
   einem Absturz neu), `autostart-einrichten.cmd` (Verknüpfung mit dem
   Druckernamen — zwei Drucker an einem PC stören sich nicht),
   `LIESMICH.txt` sowie `druck-agent.ts` + `druckbruecke-starten.sh` für
   Linux/macOS.
3. Auf dem PC **wird nichts installiert**: ZIP je Drucker in einen
   eigenen Ordner entpacken, `druckbruecke-starten.cmd` doppelklicken,
   einmal `autostart-einrichten.cmd`. Bei „Agent" steht an der
   Druckerzeile dann „aktiv".
4. Windows druckt über **SumatraPDF** — Etiketten mit
   `-print-settings fit` (auf das Etikett eingepasst), A4 mit `shrink`.
   Der Agent sucht ein vorhandenes SumatraPDF (`DRUCK_SUMATRA`, Ordner
   des Pakets, `%LOCALAPPDATA%`, `Programme`); fehlt es, lädt er beim
   ersten Start einmalig die **portable** Version 3.5.2 (64 Bit) in den
   Paketordner — SHA-256 fest im Skript hinterlegt, bei Abweichung bricht
   er ab. Linux/macOS drucken über `lp` (Etiketten mit
   `-o fit-to-page`); ein eigenes Kommando geht dort über
   `DRUCK_KOMMANDO` mit den Platzhaltern `{datei}`, `{drucker}` und
   `{skalierung}`.

**Zwei Agenten, ein Protokoll** (Entscheidungslog 2026-09-30):

- **Windows:** `scripts/druck-agent.ps1` läuft mit dem eingebauten
  Windows PowerShell 5.1 (`powershell -NoProfile -ExecutionPolicy Bypass
  -File`), ohne Node.js. Das Skript ist reines ASCII (PowerShell 5.1 liest
  Skripte ohne BOM als ANSI) und im Paket mit CRLF. Es holt **je Abruf
  genau einen Auftrag** (`&limit=1`, Server erlaubt 1–3), weil
  `ConvertFrom-Json` in 5.1 an großen Antworten scheitert; gelesen wird
  mit `JavaScriptSerializer` ohne Längengrenze. Störungen (Token
  ungültig, Drucker unbekannt, Netz weg) meldet es einmal verständlich
  und versucht weiter.
- **Linux/macOS:** `scripts/druck-agent.ts` mit Node ≥ 22.6
  (`node --experimental-strip-types druck-agent.ts`).
- Beide nehmen dieselben Variablen: `KRNL_URL`, `DRUCK_AGENT_TOKEN`,
  `DRUCK_DRUCKER_ID`, optional `DRUCKER`. Ohne `DRUCK_DRUCKER_ID` laufen
  sie im Alt-Betrieb (`DRUCK_ZIELE`, `DRUCK_AGENT_NAME`).

**Abholen mit Sperre:** Der Agent fragt alle 3 Sekunden
(`DRUCK_INTERVALL_MS`) `GET /api/druck/abholen?drucker=<id>` (Bearer-Token;
liefert die PDFs base64 und den Druckertyp), druckt und meldet je Auftrag
ok/fehler (`POST /api/druck/quittieren`). Abgeholt wird mit `for update
skip locked` und Zeitstempel `abgeholt_am` — zwei Agenten bekommen nie
denselben Auftrag; bleibt die Quittung zwei Minuten aus, wird er erneut
angeboten (`src/modules/druck/abholen.ts`). Jeder Abruf setzt
`drucker.zuletzt_gesehen`. Solange Aufträge kommen, zieht der Agent ohne
Pause weiter (Fließband). Ein Label-Auftrag ohne gespeichertes PDF wird
serverseitig sofort als Fehler quittiert, ein Zettel-Auftrag ebenso, wenn
sein Rendern scheitert. Diagnose: Druckerzeile (Agent, offene Aufträge,
Fehler der letzten 7 Tage) und die Karte „Druckbrücke" auf der
Integrationen-Seite. Etiketten-Aufträge rendert der Server beim Abholen im
Format des abholenden Druckers; Kopien stecken als Seiten im PDF.

## Massendruck (Fließband am Packtisch)

Die Versandbereit-Liste ist filterbar (nur Einzelpositions-Aufträge, SKU,
Zielland, DHL-Produkt laut Regel) — „alle Single-Line mit SKU KC-*" ist ein
Filter plus ein Klick. Mit eingeschalteter **Filterleiste** (seit
2026-12-06, Einstellungen → Versand, Standard aus;
[filterleiste.md](filterleiste.md)) kommen Ansichten, Schnellsuche und 16
Felder dazu (Produkt als Baum, Versandmethode, Versandgewicht, SKU,
Lieferland, Versandzone, Einzelposition, Positionen, Stück,
Kunde/Empfänger, Lieferung, Auftrag, Label vorhanden, Kommissionier-Stand,
Kartonage, Dringend); der Massendruck nimmt die angezeigten Lieferungen
(höchstens 200 gerendert, davon die ersten 25 ohne Label). Der Massendruck erstellt Labels für die gefilterte
Liste nach Regelvorschlag (bis 25 je Lauf, `MASSENDRUCK_LIMIT`) und druckt sie am Labeldrucker
des Arbeitsplatzes (im Format dieses Druckers); ohne Drucker liefert er ein
**Sammel-PDF** über `/api/label/sammel?ids=…`. Jede Lieferung wird dabei
ausgebucht (Warenausgang + Shopify-Fulfillment, 0103); nur mit dem Haken
„nicht ausbuchen" bleibt es bei den Labels. Fehler einzelner Lieferungen
brechen den Lauf nicht ab und stehen am jeweiligen Beleg.

**Genau die angezeigten Lieferungen (seit 2026-12-06):** Die Versandseite
schickt die IDs mit, die der Knopf verarbeiten würde — die angezeigten ohne
Label, in Anzeige-Reihenfolge, höchstens 25 (der Knopf nennt die Zahl; sind
es mehr, steht „die ersten 25 von N" daneben). `versand.massendruck`
verarbeitet nur diese IDs und prüft jede frisch (`massendruck-logik.ts`):
noch versandbereit (`shipping_ready`), kein gültiges Label, nicht „Adresse
klären", nicht im Shop angehalten. Was nicht mehr passt, wird übersprungen
und im Ergebnis genannt („2 übersprungen: WH/OUT/00012 (hat schon ein
Label) | …"); passt keine mehr, druckt er nichts. Was zwischen Anzeige und
Klick versandbereit wurde, wird nie mitgedruckt. Ohne IDs gilt das alte
Schema (Filterfelder, beim Klick neu gefiltert, die ersten 25 nach Termin)
weiter als Rückfall für bestehende Aufrufer (Expand-Contract).

## Zolldaten (Drittland)

Sendungen in Nicht-EU-Länder (auch CH, GB, NO) bekommen automatisch einen
`customs`-Block: je **Variante** eine Position mit HS-Code und
Herkunftsland vom Produkt, Warenwert aus der Auftragszeile dieser Variante
(sonst Listenpreis), Gewicht je Stück, `exportType COMMERCIAL_GOODS`.
Fehlen HS-Code oder Herkunftsland, wird das Label trotzdem erstellt und ein
Hinweis an der Sendung hinterlegt (beides ist bei DHL optional; der Zoll
kann das Paket aber aufhalten).

Seit 2026-12-02 (Migration 0157):

- **Rechnungsnummer** im Zolldokument ist die Bestellnummer, die der Kunde
  kennt (`#45270`), sonst die Auftragsnummer.
- **Versandkosten** (`postalCharges`): die Versandkosten, die der Kunde
  bezahlt hat (brutto, sonst netto) — DHL verlangt sie, und sie müssen zur
  Rechnung passen. Bis dahin stand dort 0.
- **Zolldokument CN23:** bei DHL Paket International kommt es als eigenes
  Dokument neben dem Label (`customsDoc`; `combine` hängt es nicht ans
  Label). KRNL speichert es an der Sendung (`shipments.zoll_pdf`) und
  druckt es mit dem Label auf dem **A4-Drucker des Platzes** — Druckweg
  „Packzettel/Lieferschein", Druckauftrag `zolldokument`. Ohne A4-Weg sagt
  die Meldung, dass es von Hand gedruckt werden muss; in der
  Sendungsliste steht dafür „Zoll" (`/api/label/<id>?dok=zoll`). **Das CN23
  gehört ausgedruckt ins Paket.** Gilt für Label, Packtisch, Massendruck
  und den Rückversand von Reparaturen.
- **Ein unbekannter Ländercode** als Herkunft wird weggelassen statt still
  als Deutschland gemeldet (`toAlpha3` fiele auf DEU zurück).
- **„Zolldaten fehlen"** oben im Versand (wie „Gewichte fehlen"): Artikel
  in offenen Drittland-Lieferungen ohne Zolltarifnummer, Herkunftsland oder
  Gewicht, mit Feldern zum Nachtragen (Registry
  `versand.zolldaten_setzen`, gilt für alle Varianten). Für die
  Zolltarifnummer steht ein **Vorschlag** im Feld
  (`versand/zoll-vorschlag.ts`: Tastatur 8471 60, Teile und Zubehör 8473 30,
  Schalter 8536 50) — ein Ausgangspunkt, kein Bescheid: für die Angaben
  haftet der Absender. Für das Herkunftsland gibt es bewusst keinen
  Vorschlag (die Lieferantenadresse ist nicht das Ursprungsland).
- **Noch nicht genutzt:** papierlose Verzollung (Pilot nur Schweiz:
  Handelsrechnung vorab als PDF hochladen, `services.paperlessCustoms`).

## Sendungen (`shipments`)

Eine Lieferung kann 1..n Sendungen haben (Multicollo-Erweiterung vorgesehen; erster Ausbau: 1 Paket je Lieferung).

**Suche in der Karte „Sendungen"** (2026-12-06): Sendungsnummer, Lieferung, Reparatur, Kunde, Auftrag und Shop-Nummer — Parameter `sq` (`q` gehört Versandbereit auf derselben Seite); jedes Wort muss vorkommen, `%`/`_` wörtlich, Blättern behält die Suche ([filterleiste.md](filterleiste.md#schritt-5-schnellsuche-der-übrigen-listen)).

Eine Sendung hängt an genau einem von dreien: Lieferung (`picking_id`), Rückversand einer Reparatur (`repair_order_id`, 0081) oder — [Label ohne Auftrag](#label-ohne-auftrag-versandlabel-seit-2026-12-11-migration-0165) — direkt an einem Kontakt (`partner_id`, 0165).

Felder: Lieferung (`picking_id`), Verkaufsauftrag, DHL-Produkt (`V01PAK` national, `V62KP` Kleinpaket, `V54EPAK` Europaket, `V53WPAK` International), `billing_number`, Gewicht (aus Produktgewichten summiert, editierbar), Versicherungswert, Regelname, `shipment_number` (= Trackingnummer), `tracking_url`, Label-Pfad (Storage), Status, `shopify_fulfillment_id`, Fehlerinfo.

**Status-Maschine:**

```
created ──(Manifest/Tagesabschluss)──▶ manifested ──▶ transit ──▶ delivered
created ──(Storno, nur vor Manifest)──▶ cancelled                └──▶ failure
```

- `created` → `cancelled`: `DELETE /orders?shipment=…` — nur bis zur Manifestierung (automatisch ~17:45 Uhr); danach ist das Label verbraucht und eine neue Sendung nötig.
- `transit`/`delivered`/`failure` kommen aus dem Tracking-Sync (DHL-`statusCode`: `pre-transit`, `transit`, `delivered`, `failure`, `unknown`).

**Höchstens eine gültige Sendung je Lieferung (seit 2026-12-06, Migration
0160):** ein eindeutiger Teil-Index `shipments_picking_gueltig_uq` auf
`shipments(picking_id)` für alle Sendungen außer `cancelled`/`failure` —
dieselbe Bedingung wie die Prüfung vor dem Label. Ein Ersatz-Label nach
Storno bleibt möglich.

## Label-Erstellung (Detail)

- **Auth:** OAuth2 ROPC (GKP-Systembenutzer + API-Key/Secret); Token-Refresh im DHL-Client gekapselt. Kein Basic Auth (deprecated).
- **Request:** Empfängeradresse aus der Lieferung (Straße/Hausnummer getrennt — Feld-Splitting beim Shopify-Import), `country` als ISO-alpha-3, `refNo` = Auftragsnummer, `docFormat: PDF`, `printFormat` konfigurierbar (Default 910-300-700).
- **Warnings** aus der DHL-Response (weiche Adressvalidierung) am Beleg anzeigen — nicht leitcodierbare Adressen kosten Nachcodierungs-Entgelt. Sie stehen lesbar an der Sendung (`dhl_warnings`, z. B. „Hausnummer fehlt") und als Protokolleintrag „DHL-Hinweise zur Adresse".
- **Schutz gegen doppelte Labels (seit 2026-12-06, Migration 0160):**
  `createLabelForPicking` nimmt vor der Prüfung „gibt es schon ein Label?"
  eine **Sperre je Lieferung** (`label_sperren`, Primärschlüssel
  `picking_id`: Einfügen = Sperre, Löschen im `finally` = Freigabe) und hält
  sie über DHL-Aufruf und Speichern. Ein zweiter Aufruf (anderer
  Arbeitsplatz, Massendruck, Doppelklick) bekommt sofort „Für diese
  Lieferung wird gerade schon ein Label erstellt". Bewusst kein
  Session-Lock und keine Transaktion über den DHL-Aufruf (bis 25 s): die App
  läuft über einen Transaktions-Pooler mit höchstens 10 Verbindungen. Eine
  Sperre älter als 5 Minuten gilt als verwaist und wird übernommen; freigegeben
  wird nur die eigene. Als Rückhalt der eindeutige Index (siehe
  [Sendungen](#sendungen-shipments)): scheitert das Speichern trotzdem, wird
  das eben gekaufte Label sofort bei DHL storniert und der Fall laut gemeldet
  (Fehler am Beleg); lässt es sich nicht stornieren, sagt die Meldung, dass
  es im DHL-Portal storniert werden muss. Das Sperrmuster der Kommissionierung
  (`kommissionierung_seit` an der Lieferung) ist hier ungeeignet: es prüft
  und setzt in zwei Schritten (nicht atomar), und eine Spalte an
  `stock_pickings` hätte bei ausgebuchten Lieferungen (Ersatz-Label) deren
  Trigger berührt.
- **Fehler:** DHL-Aufruf läuft als synchrone Aktion mit klarer Fehlermeldung (kein stiller Outbox-Retry — der Packer steht am Tisch und braucht das Label jetzt); bei Teilerfolgen im Batch einzelne Fehler anzeigen. Seit 2026-10-01 in Klartext: KRNL fragt DHL mit `Accept-Language: de-DE`, übersetzt Feldpfade und bekannte englische Texte (`dhl-validierung.ts`) — „DHL lehnt die Sendung ab: PLZ passt nicht zum Ort" statt „consignee.postalCode: …"; Meldungen zum Absender (Firmendaten) tragen „Absender:" davor. Eine unvollständige Lieferadresse nennt die fehlenden Felder, bevor DHL gefragt wird.

## Label ohne Auftrag (`/versand/label`, seit 2026-12-11, Migration 0165)

Für alles, was ohne Verkaufsauftrag verschickt wird (Ersatzteil, Unterlagen,
Kleinkram an Presse oder Partner): Knopf **„Label ohne Auftrag"** oben im
Versand.

1. **Kontakt wählen** — Suche in allen aktiven Kontakten (Kunden und
   Lieferanten); wer fehlt, wird über „+ Neu anlegen" direkt angelegt.
2. Die **Adresse des Kontakts** steht danach in den Feldern und lässt sich
   für dieses eine Label ändern (anderer Empfängername, Firma als zweite
   Zeile, abweichende Anschrift). Der Kontakt selbst bleibt unverändert.
3. **Gewicht** (kg, Pflicht) und optional ein **Vermerk** (steht als
   Referenz auf dem Label und in der Karte „Sendungen").
4. **„Label erstellen"** — Registry-Aktion `versand.label_ohne_auftrag`:
   DHL-Produkt nach Zielland (`V01PAK` Deutschland, `V54EPAK` EU), Druck am
   Labeldrucker des Arbeitsplatzes; ohne Drucker öffnet sich das PDF.

Was es **nicht** tut: kein Warenausgang, kein Kartonagenverbrauch, keine
Meldung an Shopify, keine Versicherung. Ware mit Bestand gehört in einen
Verkaufsauftrag. **Drittland geht nicht** (DHL verlangt Zolldaten je
Artikel) — die Aktion sagt das, bevor DHL gefragt wird.

Die Sendung hängt direkt am Kontakt (`shipments.partner_id`; die Adresse
auf dem Label in `empfaenger`, der Vermerk in `referenz`). Sie erscheint in
der Karte „Sendungen" als „ohne Auftrag", lässt sich dort und auf
`/versand/label` stornieren und läuft im Tracking-Sync mit. Erstellen und
Storno stehen im Verlauf des Kontakts. Scheitert das Speichern nach dem
DHL-Aufruf, wird das Label sofort wieder storniert.

**Nichts zu sehen?** Der Knopf „Label erstellen" ist grau, solange kein
Kontakt gewählt oder DHL nicht eingerichtet ist. „Adresse unvollständig"
nennt die fehlenden Felder — in den Feldern ergänzen oder am Kontakt
pflegen.

## Adresse prüfen (DHL validate, seit 2026-10-01)

Registry-Aktion **`versand.adresse_pruefen`** (an der Lieferung,
prozessfrei — ein Prüfwerkzeug ohne Zustandswechsel; Entscheidungslog
2026-10-01): DHL prüft die Sendung samt Adresse mit
`POST /orders?validate=true` und erzeugt **kein** Label — nichts wird
gebucht oder berechnet. Der Request ist derselbe wie bei „Label erstellen"
(gemeinsame Zusammenstellung `sendungFuerPicking` + `dhlEingabe` in
`service.ts`, `sendungsAnfrage` in `dhl.ts`): Adresse aus dem Auftrag, sonst
vom Kontakt, Produkt/Abrechnungsnummer/Versicherung nach Versandregel,
Paketgewicht, Druckformat des Labeldruckers am Platz. Gewicht und Produkt
lassen sich wie beim Label überschreiben.

- **Ergebnis in Klartext:** „Adresse ok — DHL hat nichts zu beanstanden
  (Name, Straße Nr, PLZ Ort, Land)" oder die Beanstandungen: **Fehler**
  (so lehnt DHL das Label ab, z. B. „PLZ passt nicht zum Ort") und
  **Hinweise** (Label ginge durch, aber z. B. nicht leitcodierbar —
  Nachcodierungs-Entgelt). Beides endet als Fehlermeldung am Knopf (rot),
  damit niemand ein „ok" überliest.
- **Gespeichert wird nichts außer einem Protokolleintrag** an der Lieferung
  („Adresse bei DHL geprüft: …", bei Beanstandung als Fehler-Eintrag) —
  kein Cache, das Ergebnis veraltet mit jeder Adressänderung. Im
  Transaktionsprotokoll steht der Aufruf als `address_validate`.
- **Wo:** am Verkaufsauftrag in der Karte „Lieferadresse" (für die offene
  Lieferung), in der Versandliste in der Spalte „Ziel" (solange die
  Lieferung kein Label hat) und im Packablauf des Scanfelds neben der
  Lieferadresse — dort mit dem eingestellten Gewicht/Produkt, und eine
  Beanstandung ist ein Hinweis an den Packer, kein Abbruch.
- **DHL-Fake** (`DHL_FAKE=1`): deutsche PLZ ohne fünf Ziffern = Fehler (auch
  der Fake-Labeldruck lehnt dann ab, mit derselben Klartext-Meldung),
  fehlende Hausnummer = Hinweis (Label entsteht mit Warnung); Ausland
  prüft der Fake nicht. Die Regeln und der Parser der DHL-Antwort sind rein
  und getestet (`tests/dhl-validierung.test.ts`), der Ablauf im Prozesstest
  `tests/prozesse/adresse-pruefen.test.ts`.
- **Sandbox** in Entwicklung/Tests (`api-sandbox.dhl.com`, Test-Abrechnungsnummern); Produktions-Keys nur in Vercel-Prod-Env.

## Adresse klären bei Bestelleingang (seit 2026-12-02, Migration 0158)

Die Lieferadresse wird **gleich nach dem Eingang** geprüft, nicht erst am
Packtisch — der Kunde soll nicht warten, bis beim Packen auffällt, dass
die Postnummer fehlt, und am Packtisch muss kein Paket zur Seite
(Entscheidungslog 2026-12-02). Modul `src/modules/versand/adress-eingang.ts`.

- **Wann:** im minütlichen Cron (`task=jobs`), drei Aufträge je Lauf, die
  jüngsten zuerst; im Peak ruht die Prüfung. Seit 2026-12-03 läuft sie als
  **Letztes** im Lauf (nach Outbox und Benachrichtigungen) und nur, wenn
  seit Beginn des Aufrufs weniger als 34 s vergangen sind — ein langsamer
  DHL-Aufruf hält nichts anderes auf. Jeder Auftrag mit offener
  Lieferung ohne Label wird **genau einmal** geprüft
  (`sales_orders.adresse_geprueft_at`). Der Bestand vor der Einführung wird
  so nach und nach mitgeprüft.
- **Was:** zuerst ohne DHL — ist eine Packstation vollständig
  (Stationsnummer, Postnummer, Deutschland)? —, dann bei DHL mit
  `validate=true`: derselbe Request wie beim Label (wie „Adresse prüfen"),
  ohne Label, ohne Kosten. Eine Beanstandung (Fehler oder Hinweis) steht als
  `adresse_mangel` am Auftrag und als Fehler-Eintrag im Verlauf. Ist DHL
  gestört oder der Zugang falsch, bleibt der Auftrag ungeprüft und der
  nächste Lauf versucht es wieder — das ist kein Mangel des Kunden.
- **Harmlose DHL-Hinweise halten nicht an** (2026-12-03): DHL meldet bei
  Paket International „Die Vorausverfügung wurde automatisch auf die
  Voreinstellung ‚Rücksendung an den Absender bei Unzustellbarkeit'
  gesetzt" — eine Produkt-Voreinstellung, kein Adressmangel.
  `ohneHarmloseHinweise` (`dhl-validierung.ts`, kleine kommentierte
  Musterliste) filtert solche Hinweise vor der Mangel-Entscheidung heraus;
  Fehler werden nie gefiltert. Seit 2026-12-07 nutzt auch die Aktion
  „Adresse prüfen" diese Liste (`pruefErgebnis`): harmlose Hinweise machen
  den Knopf nicht mehr rot, sondern stehen als „Info von DHL, kein Mangel"
  hinter dem Ergebnis.
- **Zeitlimits** (2026-12-03): `dhlFetch` bricht `validateShipment` nach
  8 s und `createShipment` nach 25 s ab („DHL antwortet nicht
  (Zeitüberschreitung nach N s) — bitte erneut versuchen.", eine
  `DhlError`). Für die Eingangsprüfung heißt das wie jede DHL-Störung: Lauf
  abbrechen, Auftrag nicht abhaken.
- **Angehalten:** ein Auftrag mit Mangel fehlt in „Versandbereit" (und damit
  im Massendruck) und steht oben im Versand in der Karte **„Adresse
  klären"** mit Empfänger, Adresse und Beanstandung. Ein Label lehnt
  `createLabelForPicking` ab („#45420: Adresse klären — …"). Der
  Packstation-Mangel wird dabei frisch berechnet: auch ein Auftrag, den die
  Eingangsprüfung noch nicht erreicht hat, geht nicht mit halber
  Packstation-Adresse hinaus. Seit 2026-12-03 auch **beim Kommissionieren**
  (`sammelVorrat` lässt angehaltene Aufträge aus) und **im Scanfeld**:
  `packtischBelegLaden` lehnt sofort ab („#45420: Adresse klären — … Erst
  korrigieren oder unter Versand › „Adresse klären" freigeben."), auch hier
  mit frisch berechnetem Packstation-Mangel. „Angehalten" heißt überall:
  `adresse_mangel is not null and adresse_freigabe_at is null`.
- **Freigeben:** Registry-Aktion **`versand.adresse_freigeben`** (am
  Auftrag, prozessfrei) — „Trotzdem freigeben" in der Karte, wenn der Kunde
  die Adresse bestätigt hat oder die Beanstandung unkritisch ist. Das Label
  entsteht dann mit der Adresse, wie sie ist (`adresse_freigabe_at/_von`,
  Notiz im Verlauf).
- **Keine Benachrichtigung** (Betreiber: „Telegram Nachricht nein, nur
  Hinweis oben bei Versand").

### Firma und Packstation im Label

- **Firma:** Shopify führt die Firma der Lieferadresse in einem eigenen
  Feld (`shippingAddress.company`); KRNL liest sie seit 0158 mit
  (`sales_orders.ship_company`, für ältere Aufträge aus den gespeicherten
  Webhooks nachgetragen) und druckt sie als zweite Namenszeile (`name2`,
  höchstens 50 Zeichen). Vor- und Nachname stecken schon im Namen, das
  Bundesland braucht DHL für Deutschland und die EU nicht. Seit 2026-12-03
  steht die Firma auch auf dem **Packzettel** (`packzettel-daten.ts`, HTML
  und PDF) und in der **Packtisch-Anzeige** (`packtisch-beleg.ts`) direkt
  hinter bzw. unter dem Namen.
- **Packstation** (`src/modules/versand/packstation.ts`, rein): Kunden
  schreiben sie unterschiedlich — „DHL Packstation 231" in der Straße,
  „Packstation 577" im Firmenfeld mit der Standortadresse in der Straße,
  die Postnummer im Zusatz, im Firmenfeld, hinter dem Namen oder als
  „Postnummer: 123 313 298 7". Gesucht wird in allen Feldern; erkannt wird
  nur, wo das Wort „Packstation" steht. Vollständig (dreistellige
  Stationsnummer, 6–10-stellige Postnummer, Deutschland) geht der Empfänger
  im DHL-Format **Locker** raus (`name`, `lockerID`, `postNumber`, PLZ,
  Ort — ohne Straße; `empfaengerFuerDhl` in `dhl.ts`). Sonst ist es ein
  Mangel; nach Freigabe geht die Adresse wie eingegeben als Hausadresse.
  Das gilt für jeden Label-Weg über `dhlEingabe`, also auch für den
  Rückversand einer Reparatur.
- **Nicht umgesetzt:** Postfiliale (eigener DHL-Empfängertyp; in den
  Bestellungen bisher kein Fall) und Packstationen im Ausland (DHL nimmt
  dort keine direkte Adressierung an — das ist ein Mangel).
- Tests: `tests/packstation.test.ts` (echte Schreibweisen),
  `tests/prozesse/adresse-klaeren.test.ts` (Import → Prüfung → Sperre →
  Kommissionieren/Scanfeld → Freigabe → Label).

### Lieferadresse aus Shopify nachziehen (seit 2026-12-03)

Bis dahin galt die Lieferadresse als „eingefroren beim Import" — eine
Korrektur in Shopify kam nie an (Entscheidungslog 2026-12-03). Jetzt zieht
jede Bestelländerung (Webhook `orders/updated`, auch der Abgleich) sie nach:
`adresseNachziehen` in `src/modules/integrationen/adresse-nachziehen.ts`,
eingehängt in `importShopifyOrder` (bestehender Auftrag); der Vergleich
liegt rein in `adresse-vergleich.ts`.

- **Nur ohne Label:** übernommen wird, solange für die Lieferung noch kein
  Label existiert — bei einem unbestätigten Auftrag (Entwurf, Angebot)
  immer. Hat eine offene Lieferung schon ein Label (oder ist ein bestätigter
  Auftrag schon versendet), bleibt die Adresse, wie sie ist.
- **Nur echte Änderungen:** verglichen werden Name, Firma, Straße mit
  Hausnummer (zusammen), Zusatz, PLZ, Ort und Land — ohne Leerraum, Kommas
  und Punkte, klein, ß = ss. „Ringstraße, 26" = „Ringstraße 26", „6 A" =
  „6A", „5 Stirnerstr." = „Stirnerstr. 5". Die Telefonnummer allein ist
  keine Adressänderung.
- **Nie mit Lücken:** fehlt in der Shop-Adresse Name, Straße, PLZ oder Ort,
  wird nichts übernommen — nur ein einmaliger Vermerk im Verlauf.
- **Verlauf alt → neu:** jede übernommene Änderung steht als Notiz am
  Auftrag („Lieferadresse in Shopify geändert — übernommen: alt → neu").
- **Neuprüfung:** `adresse_mangel`, `adresse_geprueft_at` und die Freigabe
  werden zurückgesetzt — die Eingangsprüfung nimmt den Auftrag wieder dran;
  eine Freigabe galt der alten Adresse.
- **Nach dem Label:** nicht übernommen, einmal als Fehler im Verlauf und —
  beim ersten Auftreten — in `sales_orders.adresse_nach_label` („alt →
  neu"). Der Versand zeigt solche Aufträge unter „Adresse klären" in der
  Karte **„Adresse nach dem Label geändert"**, bis jemand „Erledigt" drückt
  (Registry-Aktion **`versand.adresse_hinweis_erledigt`**, am Auftrag,
  prozessfrei; Notiz im Verlauf). Ein erneuter Webhook mit derselben
  Änderung holt den Hinweis nicht zurück. Keine Benachrichtigung.
- **Kein Fehlalarm bei alten Bestellungen:** hat KRNL nie eine Firma
  importiert (vor 0158) und ist die Firma der einzige Unterschied, gilt das
  bei einer versendeten bzw. gelabelten Bestellung nicht als Änderung. Bei
  einer offenen Lieferung ohne Label wird die neue Firma übernommen.
- **Einmal nachholen:** `adressenAusWebhooksNachholen` (Cron `jobs`, als
  Letztes) liest für offene Aufträge und unbestätigte Shop-Aufträge die
  Adresse aus dem jüngsten gespeicherten Webhook (`shipping_address`) — ohne
  Shop-Aufruf — und merkt sich in `settings` (`adresse_nachholen_0158`), dass
  es durch ist.
- Tests: `tests/adresse-vergleich.test.ts` (Schreibweisen aus echten
  Bestellungen), `tests/prozesse/adresse-nachziehen.test.ts` (Import mit
  Shopify-Fake: übernommen, Schreibweise, nach dem Label, Lücke, alte
  Bestellung, Nachholen).

## Tracking-Sync

- **Cron (stündlich):** alle Sendungen mit Status `created/manifested/transit` (älteste Prüfung zuerst, je Sendung höchstens alle zwei Stunden) über die **Parcel DE Tracking API** als Sammelabfrage holen — 20 Sendungen je Aufruf, bis 100 je Lauf —, Status + letztes Ereignis speichern; `delivered` beendet den Sync. XML-Bau, Antwort-Parser und Statusableitung liegen rein und getestet in `dhl-tracking-xml.ts`, der HTTP-Aufruf in `trackShipments()` (dhl.ts).
- **Rate-Limit-Budget:** 1.000 Aufrufe und 10.000 Sendungen je Tag, 3 Aufrufe je Sekunde (Sync pausiert 400 ms zwischen Stapeln) — bei stündlichem Lauf reicht das für rund 2.000 offene Sendungen ohne Erhöhung. Bricht DHL eine Abfrage ab (Limit, Anmeldung), gilt der ganze Stapel als geprüft und der Grund steht im Ergebnis des Laufs (`fehler`) bzw. im Aktionstext „Tracking aktualisieren". Rückfall auf die Unified Tracking API per `DHL_TRACKING_API=unified` (250 Aufrufe/Tag, 1 alle 5 s, Stapel 20). Erweiterung: Unified **Push API** (Webhooks je Sendung) statt Polling.
- **Datenschutz-Auflage:** Trackingdaten 30 Tage nach Zustellung löschen (Cron bereinigt `last_tracking_event`).
- **Sichtbar seit 2026-10-15:** die Versandliste zeigt unter dem Status „geprüft <Zeit>" bzw. „noch nicht geprüft" (`last_tracking_check`) — ob der Sync läuft, sieht man so an der Sendung, nicht erst im Cron-Protokoll.
- **Zulauf** (eingehende Sendungen des Einkaufs) läuft nicht über DHL, sondern über 17TRACK — derselbe Cron `tracking`, Fachlogik im [Einkauf](einkauf.md#sendungsverfolgung-im-zulauf-17track-seit-2026-10-15).

## Shopify-Rückmeldung

- Outbox-Job nach Validierung der Lieferung: FulfillmentOrders der Order abfragen → `fulfillmentCreate` (Voll-Fulfillment; Teil-Fulfillment bei Teillieferung über die Line-Item-Zuordnung der gelieferten Positionen), `notifyCustomer: true`.
- Fehlerbilder behandeln (aus der Sendcloud-Praxis bekannt): `nonFulfillableQuantity > 0`, fehlende Location, Rate-Limits → Retry mit Backoff, nach 10 Versuchen Fehler-Aktivität am Auftrag.
- Tracking-Korrektur (z. B. Label storniert + neu erstellt): `fulfillmentTrackingInfoUpdate`.
- **Nichts gemeldet ist kein Erfolg** (seit 2026-12-03): hat der Shop offene Positionen, die erste Meldung meldet aber nichts, scheitert der Job laut (Benachrichtigung `versand-nichts-gemeldet:<Sendung>`, Wiederholung, im Monitor) — außer die Lieferung enthält nur reine KRNL-Artikel ohne Shop-Verknüpfung. Ist im Shop schon alles erfüllt, bleibt es ein Erfolg. Details: [Integrationen](integrationen.md).
- **Versand-Wächter** (seit 2026-12-01): 15 Minuten nach dem Ausbuchen prüft er im Shop, ob die Bestellung als versendet steht, höchstens drei Tage lang. Seit 2026-12-03 fällt nichts still heraus: was das Fenster ungeprüft verlässt (Shop antwortete nie), meldet er einmal per Benachrichtigung (`versand-ungeprueft:<Sendung>`, höchstens 14 Tage alt, Sendungen ab 2026-12-01). Details: [Integrationen](integrationen.md).
- Der `ready-to-ship`-Tag entfällt als Versand-Trigger (das machte nur für Sendcloud Sinn). Optional bleibt ein konfigurierbarer Status-Tag (z. B. `in-fertigung`) als Info im Shopify-Admin — Default: aus.
- **Umgekehrt** (seit 2026-10-15): meldet der Shop ein Fulfillment, zu dem KRNL keine Sendung hat (Versand noch über Sendcloud), bucht KRNL den Warenausgang nach und hängt die Trackingdaten des Shops an die Lieferung (`extern_versand`, auf der Lieferungsseite als Hinweis); eine eigene Rückmeldung entsteht dann nicht. Prozessschritt „Im Shop versendet (extern)" in `shopify_bestellung_versand` (0111).

## Retouren (DHL Returns API)

**Kunden-Retouren als Prozess (seit 0119):** Rücksendungen gelieferter
Shop-Ware laufen als Beleg `retoure` mit Portal im Shop, Genehmigung,
Label mit der Retourennummer `RT/…` als Referenz, Eingang per Scan, Prüfung
und Rückbuchung — Fachdoku in [retouren.md](retouren.md). Die Seite
Versand → Retouren listet sie; das Label ohne Retoure bleibt darunter.

Aus dem Reparatur-/Retourenprozess heraus: Button „DHL-Retourenlabel erstellen" → `POST returns/v1/orders?labelType=BOTH` (`receiverId` des GKP-Retourenempfängers, Kundenadresse als Absender) → Label-PDF + QR-Code per E-Mail an den Kunden (Resend). Voraussetzung: Retouren-Vertrag + Retourenempfänger im GKP.
Meldet DHL „Sorry, this recipient is not available", kennt das Konto die
gesendete `receiverId` nicht (Standard `deu`, solange
`DHL_RETURN_RECEIVER_ID` fehlt): im Geschäftskundenportal unter Retouren
einen Retourenempfänger mit Retouren-Abrechnungsnummer (Verfahren 07)
anlegen und dessen Empfänger-ID als `DHL_RETURN_RECEIVER_ID` setzen. Die
Fehlermeldung nennt die gesendete ID.

**Reparaturen (seit 0082):** Das Retourenlabel entsteht aus dem Reparaturauftrag (`reparatur.retourenlabel_senden`, auch als Teil von „Annehmen" der Reparaturanfrage) mit der **RMA-Nummer als `customerReference`**; die Mail nennt die RMA-Nummer und bittet um einen Zettel im Paket. Die generische Retouren-Seite bleibt für Retouren ohne Reparatur. Der **Rückversand** des reparierten Geräts ist eine Sendung **ohne Lieferung** (`shipments.repair_order_id`, `picking_id` null — genau eins per Check): Adresse vom Kunden, Referenz die RMA-Nummer, Gewicht aus dem Produkt oder Handeingabe, Produkt nach Land, keine Kartonage, keine Versicherung, Zoll bei Drittland als `RETURN_OF_GOODS`. Tracking läuft über denselben Sync wie bei Lieferungen; die Versandliste zeigt solche Sendungen mit `RMA/…` statt Lieferung. Retourenlabels selbst werden nicht verfolgt (Folgeaufgabe).

## UI

- **Versandbereit-Liste**: alle reservierten, unversandten Lieferungen (Auftrag, Kunde, Shopify-Name, Fertigungsstatus) — die Packstation-Arbeitsliste, mit Auswahl für den Packzettel-Druck und den Kommissionier-Marken; je Zeile ohne Label „Adresse prüfen" unter dem Ziel. Darüber steht live, wie viele Lieferungen noch auf Ware warten; sie rücken von selbst nach, sobald Bestand gebucht ist (Live-Reservierung, [lager.md](lager.md)).
  Seit 2026-12-06 lädt die Liste **alle** versandbereiten Lieferungen (ohne „Adresse klären", wie der Navi-Zähler) bis zu einem Sicherheitsdeckel von 2.000 und filtert danach im Speicher (`versandbereitListe` in `modules/versand/regeln.ts`); vorher waren es still die 200 frühesten, gefiltert erst danach — Treffer jenseits davon fehlten. Die Karte zeigt ungefiltert dieselbe Zahl wie die Navigation, gefiltert „12 von 89". Ist der Deckel erreicht, steht ein sichtbarer Hinweis in der Karte und am Massendruck. Reihenfolge: Termin, dann Lieferungsnummer. Der Kommissionier-Vorrat (`sammelVorrat`, höchstens 200) filtert in der Abfrage vor dem Limit und sortiert offene nach Priorität zuerst — dort fehlt nichts Wesentliches, er bleibt unverändert (mit Filterleiste seit 2026-12-06: gefiltert vor dem Limit, siehe Kommissionieren).
  **Filterleiste (seit 2026-12-06, per Einstellung, Standard aus):** statt des Formulars mit vier Feldern Ansichten (Alle, Einzelpositionen, Kleinpaket, Welt (zollpflichtig), Am Packtisch), Schnellsuche über alle Textspalten samt Artikel und SKU, Chips je Feld und Sortieren per Spaltenkopf; zwei neue Spalten „Positionen" (Menge × Artikel · SKU) und „Versandmethode" (wirksames DHL-Produkt), damit jeder Filter in der Liste nachprüfbar ist. Lieferland und die Rückfallebene der Versandmethode folgen derselben Formel wie das Label (`lieferland` in `dhl-codes.ts`: Auftragsland, sonst Land des Kunden, sonst DE; Alpha-3 → Alpha-2). Gerendert werden höchstens 200 Zeilen („200 von N angezeigt — Filter eingrenzen"), gezählt und gefiltert über alle geladenen. Die Packzettel-Auswahl leert sich bei jedem Filterwechsel. Alte Links (`?einzel=on&sku=…&land=…&produkt=V53WPAK`) behalten ihre Bedeutung. Bedienung und Adress-Grammatik: [filterleiste.md](filterleiste.md). Die DHL-Produktliste (Label-Formular, Filter, Regel-Formular) ist eine (`dhl-produkte.ts`, jetzt mit V66WPI auf der Versandseite).
- **Lieferungs-Formular**: Abschnitt „Versand" mit Paketgewicht, DHL-Produkt, Buttons „Label erstellen"/„Label drucken"/„Sendung stornieren", Tracking-Status-Badge + Link, Shopify-Rückmeldestatus.
- **Sendungsliste**: alle Sendungen mit Status-Filter; Fehler-Feed (fehlgeschlagene Fulfillment-Jobs, DHL-Warnings).
- **Querverweise (2026-10-01)**: Kunde → Kontakt in Versandbereit-, Sendungs-, Retouren- und Kommissionierliste; Auftrag → Verkauf, Lieferung → Transfer, Reparatur → Reparaturauftrag; die Hinweisleiste „gelabelt, nicht ausgebucht" verlinkt die Lieferungen, „Gewichte fehlen" die Varianten. Wartet eine Lieferung beim Kommissionieren auf die Fertigung, führen die MO-Nummern zu `/fertigung?auftrag=<id>`.
- **Einstellungen**: DHL-Zugangsdaten-Check (Test-Call), Abrechnungsnummern je Produkt, Default-Produkt/-Format, Absenderadresse (`shipperRef`), Status-Tag an/aus.
- **Absender auf dem Label** (seit 2026-11-28): Standard ist der Firmensitz (Einstellungen → Firma). Liegt das Lager woanders, dort den **Versandabsender** eintragen (Name, Straße, Hausnummer, PLZ, Ort) — er steht dann auf jedem Versandlabel, und dorthin schickt DHL Unzustellbares zurück. Gilt, sobald Straße, PLZ und Ort gesetzt sind (`modules/versand/absender.ts`); Rechnungen und Angebote zeigen weiter den Firmensitz. Für **Retourenlabels** (Kunde schickt zurück) gilt diese Adresse nicht: deren Ziel ist der Retourenempfänger im DHL-Geschäftskundenportal.

## Abnahmekriterien

1. Lieferung mit DE-Adresse: „Label erstellen" liefert Trackingnummer + druckbares PDF (Sandbox); Sendung `created`, Label liegt im Storage.
2. Validierung der Lieferung erzeugt genau einen Fulfillment-Job; die Shopify-Order (Dev-Store) ist danach „fulfilled" mit DHL-Trackingnummer und der Kunde erhält die Shopify-Versandmail (`notifyCustomer: true`).
3. Teillieferung erzeugt Teil-Fulfillment nur über die gelieferten Positionen.
4. Storno vor Manifest: DHL-Sendung gelöscht, Status `cancelled`, neues Label erstellbar; nach Manifest wird der Storno mit verständlicher Meldung abgelehnt.
5. Tracking-Cron setzt den Status bis `delivered` und respektiert das Rate-Limit-Budget.
6. EU-Adresse (z. B. AT) erzeugt ein Europaket-Label mit alpha-3-Ländercode.
7. Retourenlabel-Erstellung liefert PDF + QR und versendet die Mail an den Kunden.
