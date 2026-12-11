# Entscheidungslog

Jede Architektur-, Produkt- und Betriebsentscheidung bekommt hier einen
datierten Eintrag — **im selben Commit wie die Umsetzung** (Regel in
AGENTS.md, Format vom Doku-Wächter `tests/doku.test.ts` geprüft). Einträge
werden nie umgeschrieben: wird eine Entscheidung revidiert, kommt ein neuer
Eintrag mit Verweis auf den alten. Neueste zuerst.

Format: `## JJJJ-MM-TT — Titel`, dann kurz: was entschieden, warum, wo
umgesetzt/dokumentiert.

## 2026-12-11 — Ohne Berechnung: kostenfreies Muster oder Leihgabe am Verkaufsauftrag

Manchmal geht Ware umsonst raus (Muster an Presse, Influencer) oder nur
leihweise. Der Ablauf ist bis auf die Zahlung derselbe. Entschieden
(Patrick, 11.12.): am Auftrag wählt man unter „Abrechnung" zwischen normal,
**Kostenfreies Muster** und **Leihgabe**; bei beiden entsteht **keine
Rechnung** — auch kein Beleg über 0 €. Fertigung, Lieferung und Versand
laufen unverändert.

Umsetzung ohne zweite Rechenregel: die Kennzeichnung sperrt die Rechnung
(Automatik überspringt den Auftrag, von Hand lehnt die Datenbank ab) und
setzt alle Positionen auf 100 % Rabatt, der Preis der Position bleibt
stehen. Dadurch sind Auftragssumme und Umsatz 0 (`sale_line_subtotal`),
ohne dass eine Auswertung umgebaut wird; ohne Rechnung gibt es weder
Fälligkeit noch Mahnung noch DATEV-Satz. Stückzahlen, Teilebedarf und
Wareneinsatz zählen normal mit. Das Zolldokument nimmt weiter den Preis der
Position als Warenwert, Art der Sendung „Handelsware".

Grenzen: nur Aufträge, die in KRNL angelegt sind (Shop-Bestellungen rechnet
der Shop ab), und nur, solange nichts geliefert oder berechnet ist. Die
Leihgabe ist vorerst nur eine Kennzeichnung: Rückgabe, Frist und Bestand
beim Entleiher verfolgt KRNL nicht. Migration 0166, Registry
`verkauf.ohne_berechnung_setzen`; Doku:
[module/verkauf.md](module/verkauf.md) → „Ohne Berechnung".
## 2026-12-11 — Versand: Label ohne Auftrag an einen Kontakt

Bisher entstand ein DHL-Versandlabel nur an einer Lieferung oder am
Rückversand einer Reparatur. Was ohne Auftrag aus dem Haus ging, ließ sich
in KRNL nicht etikettieren. Entschieden (Patrick, 11.12.: „unter Versand
manuell Labels erstellen, Kunde/Kontakt muss auswählbar sein"):

- **Neue Seite `/versand/label`** (Knopf „Label ohne Auftrag" im Versand),
  Registry-Aktion `versand.label_ohne_auftrag` (prozessfrei, wie das
  Retourenlabel ohne Retoure).
- **Der Empfänger ist immer ein Kontakt** (Auswahl mit Suche in allen
  Kontakten und Kurzanlage). Die Adresse kommt aus dem Kontakt in die
  Felder und ist für dieses eine Label änderbar; der Kontakt wird dabei
  nicht geändert. Was auf dem Label stand, steht an der Sendung
  (`shipments.empfaenger`).
- **Nur das Label:** kein Warenausgang, keine Kartonage, keine
  Shop-Meldung. Ware mit Bestand gehört weiter in einen Verkaufsauftrag.
- **Nur Deutschland und EU.** Drittland verlangt Zolldaten je Artikel
  (CN23); die gibt es ohne Auftrag nicht — die Aktion lehnt mit Klartext ab.
- **Datenmodell (Migration 0165, Expand):** `shipments.partner_id`,
  `empfaenger`, `referenz`; der Check `shipments_genau_ein_beleg` erlaubt
  jetzt genau eines von Lieferung, Reparatur oder Kontakt. Die Sendung
  steht in der Karte „Sendungen" (Storno, Tracking wie jede andere) und im
  Verlauf des Kontakts.

Doku: [module/versand.md](module/versand.md) → „Label ohne Auftrag".

## 2026-12-11 — Druck-Programm für den PC: auch Versand und Lager dürfen es laden

Der Versand-PC ist mit einem Lager-Konto angemeldet, die Einstellungen
sieht es nicht. Entschieden (Patrick, 11.12.): Das Paket je PC
(`/api/druck/paket?pc=1`) dürfen auch Versand und Lager laden, über den
Knopf „Druck-Programm für diesen PC laden" auf der Seite `/druck`. Das
Paket enthält das Agent-Token — das liegt auf dem Druck-PC ohnehin im
Klartext, dieselben Leute bedienen ihn. Das Paket je Drucker und alle
Einstellungen bleiben bei Administratoren. Doku:
[module/versand.md](module/versand.md) → „Druck-Warteschlange".

## 2026-12-11 — Druck: die Warteschlange lebt in KRNL, Windows bekommt einen Auftrag nach dem anderen

Auslöser: Am 10.12. gingen 32 Fertigungszettel als 73 Einzelaufträge an
den Laser, vier scheiterten mit „SumatraPDF antwortet nicht (60 s)", der
Rest kam Stunden später aus dem Drucker — während KRNL überall „Gedruckt"
meldete. Die Windows-Warteschlange ließ sich weder anhalten noch
abbrechen. Entschieden (Patrick, 11.12.):

- **Die Warteschlange ist `druckauftraege` in KRNL, nicht Windows.** Der
  Agent gibt genau EINEN Auftrag an Windows und holt den nächsten erst,
  wenn Windows diesen entlassen hat. Was wartet, wartet in KRNL und lässt
  sich dort sofort abbrechen, vorziehen und anhalten (Seite `/druck`,
  Registry-Aktionen `druck.*`).
- **Ehrliche Meldungen.** Nach dem Einreihen heißt es „An <Drucker>
  geschickt", nicht „Gedruckt"; steht der Drucker, sagt die Meldung das
  sofort. Status „gedruckt" bedeutet: Windows hat den Auftrag vollständig
  an das Gerät abgegeben. Ob das Blatt im Fach liegt, kann der Drucker
  über USB nicht melden — der Beweis bleibt der Scan.
- **Der Agent meldet den Gerätezustand** (bereit, offline, Papier, Aufträge
  in Windows) im Takt an `POST /api/druck/status` und bekommt die Befehle
  zurück (angehalten, laufenden Auftrag abbrechen, zurücksetzen).
- **Verfall statt Geisterdruck:** Aufträge, die älter als 15 Minuten sind,
  während der Drucker so lange nicht druckbereit war, verfallen
  (Status `verfallen`) und werden nicht still nachgedruckt. Neu drucken
  ist ein bewusster Klick („Noch einmal drucken").
- **Sammeldruck:** Zettel und Packzettel aus der Sammelaktion gehen in
  Stapeln von 10 als EIN Auftrag (ein PDF) statt als Einzelaufträge.
- **Der Fertigungsstart ist NICHT an den Druck gebunden.** „Produktion
  starten" ist jederzeit frei; ob gedruckt ist, entscheidet, wer druckt.
  Die frühere 2-Stufen-Sperre („erst Druck ok") entfällt.
- **Tray-Programm am Druck-PC** (`scripts/krnl-druck-tray.ps1`): Leuchte
  neben der Uhr, Warnung, wenn ein Drucker aus oder nicht erreichbar ist,
  startet die Agenten unsichtbar und mit Windows, beendet beim Start die
  alte Druckbrücke. Ein Paket je PC mit den Druckern seines Standorts
  (`/api/druck/paket?pc=1&platz=…`), ein Doppelklick richtet es ein. Der
  Windows-Druckername kommt laufend aus KRNL, nicht mehr aus dem Paket.
- **Kein Druckserver, kein Seitenzähler:** beide Drucker hängen per USB am
  Versand-PC; SNMP/IPP gibt es dort nicht.

Alt-Agenten (vor 0164) arbeiten unverändert weiter; sie melden keinen
Zustand und geben weiterhin alles sofort an Windows. Umsetzung: Migration
0164, `src/modules/druck/` (`lage.ts`, `warteschlange.ts`, `abholen.ts`),
`registry/druck*.ts`, `scripts/druck-agent.ps1`. Doku:
[module/versand.md](module/versand.md) → „Druck-Warteschlange",
[module/fertigung.md](module/fertigung.md).

## 2026-12-11 — Packtisch: Abfrage „Zolldokument gedruckt?" nach dem Buchen

Das CN23 einer Drittland-Sendung (Schweiz, UK …) wird seit 2026-12-02 mit
dem Label automatisch auf dem A4-Drucker eingereiht. Hängt der Drucker,
merkte es am Packtisch niemand: die Meldung stand nur klein in der
Erfolgszeile. Jetzt hält der Packtisch nach dem Buchen an, wenn ein
Zolldokument zur Sendung gehört (neue Phase „Zolldokument", blinkende
Abfrage wie bei „mehr als ein Stück", eigene Ansage): „Zolldokument (CN23)
gedruckt? Bitte ankleben." Bestätigt wird ohne Maus mit einem weiteren Scan
des Versand-Codes dieser Sendung oder mit „OK, klebt". Ein fremder Zettel
startet in dieser Phase kein neues Paket, Esc und „Abbrechen" sind
abgeschaltet. „Erneut drucken" führt die neue Registry-Aktion
`versand.zolldokument_drucken` aus (prozessfrei, an der Lieferung): nur der
Druck des schon gespeicherten PDFs, kein neues Label, keine Buchung, ein
Protokolleintrag an der Lieferung. Wartet der erste Auftrag noch am
Drucker, wird nicht doppelt eingereiht, die Meldung sagt dann „wartet noch
am Drucker"; ohne A4-Drucker öffnet das PDF im Tab.
`versand.packtisch_abschliessen` meldet das CN23 dafür strukturiert
(`daten.zolldokument`). Bewusst so: Die Abfrage steht NACH dem Buchen, weil
das CN23 erst mit dem Label bei DHL entsteht; die Bestätigung wird nicht
gespeichert (sie ist eine Erinnerung am Platz, kein Belegzustand); der
Handweg „Label erstellen" in der Versandliste bekommt dieselbe Abfrage als
Dialog (`components/zoll-abfrage.tsx`, „Erneut drucken" und „OK, klebt";
`versand.label_erstellen` meldet dafür `daten.zolldokument` mit Lieferung
und Nummer, ActionForm/ActionButton reichen es als Fensterereignis weiter,
weil die Zeile nach dem Label neu gezeichnet wird). Der Massendruck fragt
nicht je Sendung ab, dort bleibt es bei der Meldung. Grenze:
Ob das Blatt wirklich aus dem Drucker kam, weiß KRNL weiter nicht, das
bestätigt der Mensch. Doku: docs/module/versand.md („Packtisch"), Test:
tests/prozesse/druckwege.test.ts.

## 2026-12-10 — Mailverlauf: was KRNL verschickt, steht am Beleg und im Kunden-Cockpit

Bisher war von einer System-Mail nur „Betreff an Adresse" bekannt, 30 Tage
lang im Transaktionsprotokoll, ohne Inhalt und ohne Belegbezug. Jetzt
schreibt `sendMail` jede E-Mail (auch die nicht versendete und die vom
Maildienst abgelehnte) mit Empfänger, Betreff, Inhalt, Anlass und Beleg in
`system_mails` (Migration 0163). Jeder Aufrufer muss seinen Anlass nennen
(`bezug`, Katalog `MAIL_ANLAESSE` in `modules/shared/mail-verlauf.ts`).
Die Karte „E-Mails vom System" zeigt den Verlauf kontextbezogen: an der
Reparaturanfrage und am Reparaturauftrag (jeweils auch die Mails des
anderen), am Verkaufsauftrag (samt Rücksendungen), an der Lieferung, an
der Rücksendung, und gesammelt im Kunden-Cockpit (über den Kontakt am
Beleg oder eine seiner Mail-Adressen). Angezeigt wird der Inhalt als Text,
nie als HTML. Bewusst so: keine neue Aktion (nur Anzeige plus Protokoll an
der einen Versandstelle); das Transaktionsprotokoll bleibt unverändert;
die Mails des Einkaufspostfachs (`mail_*`, Gmail) und die Kundenpost des
Supports sind andere Dinge und bleiben unberührt; `system_mails` wird nicht
automatisch geleert (Geschäftspost, wenige Zeilen). Der Altbestand aus dem
Transaktionsprotokoll wird ohne Inhalt übernommen. Grenze: Bestell- und
Versandbestätigungen verschickt Shopify, nicht KRNL — sie stehen nicht im
Verlauf. Doku: [module/integrationen.md](module/integrationen.md).

## 2026-12-10 — Vorgangsmaske: mehrzeilige Felder und Feldgruppen

Die Details-Karte eines Vorgangs stellte alle eigenen Felder in eine Reihe
einzeiliger Eingaben — die Fehlerbeschreibung einer Reparaturanfrage war
abgeschnitten. `feld_definitionen` kennt jetzt den Typ `mehrzeilig`
(Textfeld, Höhe nach Inhalt) und eine optionale `gruppe` (Überschrift in
der Details-Karte); die Reparaturanfrage nutzt beides (Kontakt, Adresse,
Anliegen). Die Maske bleibt generisch und kennt keinen Prozess beim Namen —
die Gliederung ist Daten am Feld (Migration 0163). Werte und Ablauf sind
unverändert.

## 2026-12-08 — Packen ohne Artikel-Scan: Warnung bei mehr als einem Stück

Ergänzt den Eintrag darunter. Füllt der erneute Scan des VERSAND-Codes
die Positionen und gehört mehr als ein Stück ins Paket (mehrere
Positionen oder Menge über 1), hält der Packtisch im Zwischenschritt
„Inhalt prüfen" an: eine Warnung mit der Stückzahl blinkt orange/rot, die
Ansage sagt „Mehrere Artikel im Paket", und erst ein weiterer Scan des
Versand-Codes (oder „Alles drin") führt in die Bestätigung. Grund: ohne
Artikel-Scan ist das vergessene zweite Teil der naheliegende Fehler. Ein
Paket mit genau einem Stück läuft ohne Zwischenhalt. Nur Arbeitsplatz,
Ansagen-Katalog (Stand 2) und Stil; die Aktion ist unverändert.

## 2026-12-08 — Packen ohne Artikel-Scan: erneuter Scan des Versand-Codes füllt die Positionen

Auf den Fertigungszetteln stehen derzeit keine Artikel-Barcodes, der
Packablauf verlangte aber jede Position per Artikel-Scan (oder einzeln
per +). Jetzt gilt am Packtisch dasselbe Muster wie in der Fertigung:
Wurde noch kein Artikel gescannt, füllt der erneute Scan des
VERSAND-Codes alle Positionen sichtbar auf Soll und wechselt in die
Bestätigung; der nächste Scan (oder der Knopf) schließt ab — also Zettel
dreimal scannen: laden, füllen, abschließen. Bewusst in Kauf genommen:
die Gegenprobe „richtiger Artikel im Paket" entfällt auf diesem Weg, der
Packer bestätigt den Inhalt mit dem Scan. Unverändert: Wer einen Artikel
scannt, muss das Paket vollständig scannen (keine Teilmengen), und die
Aktion `versand.packtisch_abschliessen` prüft serverseitig weiter
„gepackt ⊇ Soll" — sie bekommt jetzt die Sollmengen gemeldet. Label,
Warenausgang, Kartonage und Shop-Rückmeldung laufen wie bisher. Nur die
Arbeitsplatz-Hülle ist geändert (`src/app/(erp)/packtisch/packtisch.tsx`),
keine Migration. Ablauf: [module/versand.md](module/versand.md).

## 2026-12-08 — Vorname des Kunden auf dem Fertigungszettel

Der Fertigungszettel (großes Etikett und DIN A4) nennt in der Kopfzeile
den Vornamen des Kunden: „FERTIGUNG · 1 STÜCK · FÜR MAX". Quelle ist das
Feld `vorname` am Kontakt des Verkaufsauftrags; ist es leer, das erste
Wort des Anzeigenamens. Der Rückgriff ist nötig, weil der Shop-Import
bisher nur den Anzeigenamen „Vorname Nachname" schreibt und fast kein
Kontakt das Feld gepflegt hat. Er wird nur beim Drucken abgeleitet, die
Kontakte selbst bleiben unverändert (0068: Bestandsdaten nicht raten).
Kein Vorname steht bei Firmen, bei Lagerfertigung und wenn das erste Wort
eine Mail-Adresse, „Unbekannt", eine Anrede oder ein Titel ist — lieber
kein Name als ein falscher. Das kompakte Fertigungsetikett bleibt wie es
ist (es druckt schon den ganzen Kundennamen). Derselbe Vorname steht
auch dort, wo ein gescannter Fertigungsauftrag aufgeht — als Marke
„für Max" neben der Nummer am Fertigungsauftrag und in der
Scanner-Station unter der Belegnummer —, damit schon gedruckte Zettel
nicht neu gedruckt werden müssen. Eine Regel für alle drei Stellen:
`src/modules/shared/vorname.ts`. Offen: der Shop-Import
könnte Vor- und Nachname künftig getrennt speichern.
Fachdoku: [module/fertigung.md](module/fertigung.md).

## 2026-12-08 — Support: Kundentickets aus Help Scout mitlesen (Trockenlauf)

Betreiber: KRNL bekommt ein eigenes Ticketsystem, das Help Scout ablösen
soll. Zuerst läuft es nur mit: Help Scout bleibt das Werkzeug, mit dem
geantwortet wird, KRNL liest die Tickets und hängt sie an den Kunden. In
diesem Trockenlauf geht **keine einzige Mail an Kunden**. Zweite Phase des
Support-Plans (erste: Kunden-Cockpit, 2026-12-07).

- **Name „Support"** (`/support`, `support_tickets`, Nummern `SUP/00001`):
  `/tickets` sind in KRNL bereits die internen Fehlertickets.
- **Eigene Tabellen** `support_tickets` und `support_nachrichten` (0162),
  Muster vom Einkaufspostfach übernommen, dessen Tabellen (`mail_*`) aber
  nicht mitbenutzt: Kundenpost und Lieferantenpost haben andere Regeln,
  andere Berechtigte und andere KI-Wege. Tabellen für Entwürfe und Wissen
  kommen erst in ihren Phasen (keine leeren Tabellen auf Vorrat).
- **Quelle im Trockenlauf ist nur Help Scout** (Inbox API 2.0, Anmeldung
  als App mit `HELPSCOUT_APP_ID`/`HELPSCOUT_APP_SECRET`). Cron
  `/api/cron?task=support` alle fünf Minuten holt, was sich seit dem
  letzten Lauf geändert hat (Merker in `settings['support_helpscout']`,
  zwei Minuten Überlappung, Zeitbudget 40 s, Übernahme idempotent über
  `unique (quelle, extern_id)`). Help Scout liefert kein Änderungsdatum
  mit, der Merker ist deshalb der Beginn des Laufs.
- **Die ganze Historie wird übernommen**: Der erste Lauf setzt den Merker
  und startet den Job `support_historie`, der sich seitenweise selbst
  weiterreicht (Muster `shopify_order_backfill`). Von Hand neu startbar.
- **Postfach**: `HELPSCOUT_POSTFACH_ID` ist freiwillig. Fehlt sie, liest
  KRNL die Postfächer aus; gibt es genau eines, nimmt es dieses, sonst
  wählt ein Admin auf `/support`.
- **Versandsperre in Schichten**, vom Wächter `tests/support.test.ts`
  erzwungen: (1) im Modul und in den Support-Seiten gibt es keinen
  Mailversand (kein Resend, kein Gmail-Senden, kein Outbox-Mailjob);
  (2) der Help-Scout-Client kann nur lesen (`hsLesen`, GET) — der einzige
  POST ist die Anmeldung in `helpscout-token.ts`; (3) der Status kennt
  nichts wie „gesendet" oder „freigegeben"; (4) es gibt keine Aktion zum
  Antworten und keinen Kopieren-Knopf; (5) jede Seite trägt das Band
  „Trockenlauf — nichts wird gesendet."
- **Der Status spiegelt Help Scout** (`offen`, `wartend`, `geschlossen`,
  `spam`) und wird in KRNL nicht von Hand geändert. Deshalb gibt es noch
  keinen Prozess; die Aktionen sind prozessfrei (Vorbild `mail_thread`).
  Ein Prozess entsteht, wenn KRNL die Tickets selbst führt (Umstieg).
- **Zuordnung zum Kunden nur, wenn sie eindeutig ist**
  (`support_ticket_zuordnen`): Die Absenderadresse muss auf genau einen
  Hauptkontakt zeigen (Stammdaten, zugeordnete Adressen, Bestellungen,
  Retouren). Sonst bleibt das Ticket offen für `support.kunde_zuordnen`;
  eine Zuordnung von Hand wird nie überschrieben.
- **Berechtigung**: neuer Bereich `support` hinter der Befugnis
  `support:zugriff` (wie `finanzen:zugriff`). Kundenpost ist nicht für
  jeden Mitarbeiter gedacht. Abgleich, Historie und Postfachwahl nur Admin.
- **Tickets im Kunden-Cockpit**: eigene Sicht `support_zeitleiste`, die
  nur für Berechtigte zur Zeitleiste dazugenommen wird; die Sichten aus
  0161 bleiben unverändert. Die Schnellsuche findet Ticketnummern ebenfalls
  nur für Berechtigte.
- **KI liest die Tickets vorerst nicht**: `support_*` steht auf der
  Sperrliste des SQL-Werkzeugs. Die KI-Entwürfe sind eine eigene Phase mit
  eigener Entscheidung.
- **Peak**: Cron und Historien-Job ruhen im Peak, die Abgleiche von Hand
  sind dann gesperrt.
- Protokoll: Jeder Abruf steht in `api_transactions` (System `helpscout`),
  ohne Inhalt der Antwort; die Anmeldung ohne Geheimnis.

Nur gegen die Attrappe (`HELPSCOUT_FAKE=1`) und die Help-Scout-Doku
geprüft, nicht gegen das echte Konto — das zeigt erst der erste Lauf in
Produktion. Doku: [module/support.md](module/support.md).

## 2026-12-07 — Kunden-Cockpit und Suche über jede Spur

Betreiber: Jeder Kunde bekommt ein Cockpit, in dem alles hängt, was zu ihm
gehört, und das auf schnellstes Finden ausgelegt ist. Erste Phase des
Support-Plans (Ticketsystem im Trockenlauf parallel zu Help Scout); das
Cockpit braucht weder Help Scout noch KI und kommt deshalb zuerst.

- **Die Kontaktseite wird bei Kunden zum Cockpit**: Kopf mit Kunde seit,
  Bestellungen, Umsatz (berechnet: Rechnungen minus Gutschriften, ohne
  Stornos), offenen Beträgen und Warnungen (Shop-Halt, Adresse unklar,
  Mahnstufe); „Jetzt offen" (unversendete oder unterwegs befindliche
  Bestellungen mit letztem Tracking-Stand, offene Retouren, Reparaturen,
  Rechnungen); Zeitleiste aller Belege mit Filter je Art und Suche im
  Kunden; Seitenspalte mit Geräten (gelieferte Lose, gesetzliche
  Gewährleistung zwei Jahre) und allen Mail-Adressen. Stammdaten sind bei
  Kunden eingeklappt. Lieferanten ohne Kundenrolle sehen die Seite wie
  bisher.
- **Ein Kunde = Kontakt plus Unterkontakte** (Liefer-, Rechnungsadressen).
- **Zeitleiste und Spuren als Sichten, nicht als Tabellen**
  (`kunden_zeitleiste`, `kunden_spuren`, `kunden_geraete`, 0161): Sie lesen
  live aus den Belegen, der Belegstatus bleibt die einzige Wahrheit.
  Verworfen: eine per Trigger gepflegte Suchtabelle — zusätzlicher
  Schreibpfad im Shopify-Import, der auseinanderlaufen kann. Die Suche
  filtert mit `ilike`, Trigramm-Indizes (`pg_trgm`) auf den gesuchten Spalten
  tragen sie.
- **Schnellsuche (Strg+K) findet Kontakte über jede Spur**: Name, jede
  Mail-Adresse (auch aus Bestellungen, Retouren, Zweitadressen), Telefon
  (nur Ziffern, Vorwahl +49/0049/0 egal), Bestell- und Shopify-Nummer,
  Rechnung, Sendungsnummer, Retoure, Reparatur, Los. Der Treffer nennt die
  Spur und springt ins Cockpit, die Zeilen des gefundenen Belegs sind
  markiert. Verworfen: „/" als zusätzliches Kürzel — Handscanner tippen
  Zeichen ins Fenster.
- **Zweitadressen** (`partner_adressen`): weitere Mail-Adressen eines
  Kontakts, je Adresse genau ein Kontakt. Neue Registry-Aktionen
  `kontakte.adresse_hinzufuegen` und `kontakte.adresse_entfernen`.
- Umgesetzt in `src/db/migrations/0161_kunden_cockpit.sql`,
  `src/modules/kontakte/cockpit.ts`, `cockpit-logik.ts`,
  `src/app/(erp)/kontakte/[id]/kunden-cockpit.tsx`, `src/app/api/suche`;
  Doku: [module/kunden-cockpit.md](module/kunden-cockpit.md); Tests:
  `tests/kunden-cockpit.test.ts`.
## 2026-12-07 — Karton direkt in den Kartonagen anlegen; „Adresse prüfen" ohne Rot für harmlose Hinweise

Betreiber: unter Einstellungen › Kartonagen ließ sich nur ein vorhandener
Bestandsartikel wählen — es gab noch keinen Karton; „da sollte wie überall
eine On-Demand-Anlage mit rein". Und der Knopf „Adresse prüfen" zeigte bei
AT/CH-Aufträgen rote „Fehler", obwohl DHL nur die Vorausverfügung bzw. den
Gewichtshinweis meldete.

- **Kurzanlage „Karton"** (`kurzKartonage` in `src/app/(erp)/kurzanlage.ts`,
  `kartonageKurzAnlegen` in `kurzanlage-actions.ts`): Bezeichnung,
  Artikelnummer, **Leergewicht (Pflicht)**, Einstandspreis — angelegt über
  `produkte.produkt_anlegen` (nicht verkaufbar, eingekauft), danach gleich
  in der Box gewählt. Kein neuer Weg, dasselbe Muster wie Lieferant/Teil.
- **Adresse prüfen**: `pruefErgebnis` (`dhl-validierung.ts`) nimmt dieselbe
  Musterliste wie die Eingangsprüfung (`ohneHarmloseHinweise`). Harmlose
  Hinweise entscheiden nicht mehr über „ok", stehen als „Info von DHL, kein
  Mangel" hinter dem Ergebnis und tragen nicht mehr den Satz zum
  Nachcodierungs-Entgelt. Fehler und echte Hinweise bleiben rot. Revidiert
  den Punkt „zeigt weiterhin alles" vom 2026-12-03.
- Anlass Gewichtshinweis: ohne gepflegte Kartonage ist das Sendungsgewicht
  das reine Warengewicht (Brutto = Netto auf der CN23). Mit Kartonage
  rechnet KRNL deren Leergewicht dazu und der Hinweis entfällt.

## 2026-12-06 — Marke „angehalten" in den Listen, Statusmarke dann neutral

Betreiber: in den Listen muss man sofort sehen, dass ein Element in Shopify
angehalten ist (0134) — und es darf dabei nicht „grün" aussehen (z. B. ein
grünes „Verkaufsauftrag" bei angehaltener Bestellung).

- **Eine Marke für alle Listen**: `HaltMarke` in `src/components/ui.tsx`
  (rot, „angehalten · Grund", Tooltip „In Shopify angehalten: …") — vorher
  nur in der Fertigung von Hand gebaut, jetzt von dort mitgenutzt.
- **Bei der Statusmarke**: Ist die Zeile angehalten, steht die Marke in der
  Statusspalte und die Statusmarke wird neutral (`<Badge neutral>`). Der
  Text bleibt der Belegstatus aus `LABELS` — kein neuer Status, keine
  eigene Beschriftung, die Zustandstabelle bleibt unverändert; nur der Ton
  wird für diese Zeile überschrieben.
- **Wo**: `/verkauf` (Auftrag angehalten, nicht storniert), `/lager`
  (offene Lieferung — nicht erledigt/storniert — zu angehaltenem,
  nicht storniertem Auftrag), `/fertigung` (offener Fertigungsauftrag; die
  Marke wandert aus der Produktspalte zur Statusmarke) — jeweils im alten
  Listenpfad und mit Filterleiste; am Handy steht sie in der Karte bei
  „Status".
- **Nicht in `/kommissionieren`**: der Vorrat kommt aus `shipping_ready`,
  das angehaltene Bestellungen ausschließt (0134) — dort kann keine stehen.
  Die Karte „Sendungen" bleibt unverändert.
- Filter, Zähler und die Logik des Halts bleiben wie sie sind.
- Tests: `tests/halt-marke.test.ts` (Wächter: beide Pfade je Seite, eine
  Quelle der Marke), `tests/prozesse/filterleiste-listen.test.ts` (alte und
  neue Abfrage liefern denselben Halt). Doku:
  [module/integrationen.md](module/integrationen.md).

## 2026-12-06 — Einheitliche Schnellsuche für die übrigen Listen

Schritt 5 des Plans: vierzehn Listen ohne Filterleiste suchen mit EINER
Regel — `textPasst` (`src/modules/shared/schnellsuche.ts`), dieselbe wie
die Artikelsuche: jedes Wort muss in einer der Textspalten vorkommen,
Groß-/Kleinschreibung egal, Platzhalter wörtlich; gefiltert in der Abfrage
vor `limit/offset`.

- **Neu mit Suchfeld** (`<Schnellsuche>`, GET, `q`, Blättern behält die
  Suche): Retouren, Kundenrechnungen, Bestellungen, Eingangssendungen,
  Lieferantenrechnungen, Einkaufsprojekte, Reparaturen, Inventur, Aufgaben,
  Tickets und die Karte „Sendungen" auf `/versand`.
- **Umgestellt** (Suchfeld bleibt): Lieferanten, Lose & Seriennummern,
  Zuordnungen — wortweise statt ein Teilstring; ein bisheriger Begriff
  trifft weiter. `%`/`_` sind keine Platzhalter mehr (bei Lieferanten und
  Losen waren sie es ungewollt, ohne Escaping).
- **Kein Schalter**: die Suche erweitert nur das bisherige Verhalten —
  ohne Suchbegriff sind alle Listen wie vorher.
- **/versand**: `q` gehört Versandbereit; die Sendungen suchen mit `sq`
  (Versandbereit führt `sq` als fremden Parameter).
- Filter-Schilder dieser Seiten bleiben unverändert (sie setzen die Suche
  wie alle anderen Parameter zurück).
- Wächter `tests/schnellsuche.test.ts`; Prozesstest der Regel gegen die
  Datenbank in `tests/prozesse/filterleiste-listen.test.ts`.
- Doku: [module/filterleiste.md](module/filterleiste.md), Fachdoku Versand,
  Retouren, Verkauf, Einkauf, Reparatur, Lager, Stammdaten;
  [prozesse.md](prozesse.md).

## 2026-12-06 — Kontakte mit Filterleiste; standardmäßig ohne Unterkontakte

Schritt 4 des Plans, Teil 5: `/kontakte` bekommt die Filterleiste,
eingeschaltet über `settings.filterleiste.kontakte` (Standard aus; aus =
die Seite exakt wie bisher).

- **Felder**: Rolle (Kunde/Lieferant, beides möglich), Land (Alpha-3 →
  Alpha-2), Ort, Tag (Standard); Firma, Kontaktart, Shopify-Kunde,
  E-Mail (Text; „ist nicht leer" = E-Mail vorhanden), PLZ, Gehört zu,
  Angelegt. Weggelassen: „Belege" als Feld (zwei Zählungen je Zeile —
  teuer; die Spalte bleibt, nur für die Seite gerechnet). Keine
  Betragsfelder.
- **Vom Betreiber entschieden**: mit Schalter ein zeigt die Liste
  standardmäßig KEINE Unterkontakte. Unterkontakt = Kontakt mit
  übergeordnetem Kontakt (`parent_id`; Liefer-/Rechnungsadressen und
  Ansprechpartner — alle Kinder, nicht nur die Adressarten). Die alte
  Gesamtmenge bleibt als Schild „Alle inkl. Adressen" (`adressen=1`,
  Umschalter der Seite wie `offen=0` und `archiv=1`).
- **Alte Links**: `art=kunden|lieferanten` → Rolle, `q`, `seite`/`pro`.
  Alt gegen neu (18 Kombinationen): mit `adressen=1` dieselben Kontakte
  in derselben Reihenfolge, ohne genau diese minus die Unterkontakte.
- Doku: [module/stammdaten.md](module/stammdaten.md),
  [module/filterleiste.md](module/filterleiste.md),
  [module/einstellungen.md](module/einstellungen.md), [prozesse.md](prozesse.md).

## 2026-12-06 — Produkte mit Filterleiste; „Archivierte" bleibt ein Umschalter

Schritt 4 des Plans, Teil 4: `/produkte` bekommt die Filterleiste,
eingeschaltet über `settings.filterleiste.produkte` (Standard aus; aus =
die Seite exakt wie bisher). Eine Zeile je Eltern-Artikel.

- **Felder**: Produkt und SKU mit der Bedeutung „hat eine Variante …",
  Kategorie, Shop-Projekt, Beschaffung (Standard); Name, Verkaufbar,
  Einkaufbar, Auf Bestellung gefertigt, Produktart, Artikelgewicht,
  Varianten, Tag, Nummerierte Auflage, Preis.
- **Preis ist ein Betragsfeld** — nur mit dem Recht „kosten" (Feldmenü,
  Filter aus der Adresse, Sortierung, Zähler); die Spalte bleibt wie
  bisher sichtbar. Einkaufspreis/Einstand weggelassen (keine Spalte).
- **„Archiviert" ist kein Feld**, sondern bleibt der Umschalter „Aktive /
  Archivierte" (`archiv=1`, fremder Parameter → Grundmenge) — ein
  Ja/Nein-Feld hätte die Bedeutung der nackten Adresse (nur aktive)
  geändert. Die Schilder behalten die Filter.
- Alt gegen neu: `q` × `archiv` (14 Kombinationen, drei Seiten).
- Die Sammelaktion „Für angehakte" (Shop-Projekt, Auflage) arbeitet weiter
  mit den angehakten Zeilen der angezeigten Seite.
- Doku: [module/stammdaten.md](module/stammdaten.md),
  [module/filterleiste.md](module/filterleiste.md),
  [module/einstellungen.md](module/einstellungen.md), [prozesse.md](prozesse.md).

## 2026-12-06 — Bestand mit Filterleiste; Mengen als teure Felder nur beim Filtern

Schritt 4 des Plans, Teil 3: `/lager/bestand` bekommt die Filterleiste,
eingeschaltet über `settings.filterleiste.bestand` (Standard aus; aus =
die Seite exakt wie bisher). Eine Variante je Zeile.

- **Felder**: Produkt (Artikel/Varianten), SKU, Kategorie, Shop-Projekt,
  Beschaffung (Standard); Frei, Bestand, Prognose, Unterdeckung,
  Eingehend, Ausgehend, Auf Bestellung gefertigt (Route MTO),
  Artikelgewicht, Tag. Beschaffung mit denselben drei Schildern wie die
  Produktliste (Fertigung, Fertigung ohne Stückliste, Einkauf; ein
  Produkt kann mehrere haben). Keine Betragsfelder (die Seite zeigt keine
  Werte).
- **Teure Felder**: die Mengen sind dieselben SQL-Funktionen wie die
  Spalten, je Zeile eine Funktion. Sie stehen als Zahl (bzw. Ja/Nein) in
  der Bedingung — gerechnet nur, wenn danach gefiltert oder sortiert wird,
  einmal je Zeile und Abfrage — und nie als Haken. Die Zeilenabfrage
  rechnet die fünf Spalten erst nach `limit` für die Seite.
- **Alte Links**: `filter=unterdeckung` → Unterdeckung = ja, `q` bleibt die
  Schnellsuche (Obermenge von `artikelPasst`, dazu Shop-Projekt). Alt
  gegen neu: 12 Kombinationen, drei Seiten. Zahlgrenzen bleiben nicht
  negativ; „unter null" ist das Feld Unterdeckung.
- Der Hinweis „N Produkte laufen in eine Unterdeckung" zählt weiter über
  alle Varianten (Kennzahl, ungefiltert).
- Recht: `/lager/bestand` verlangt den Bereich 'bestand' — die Rollen
  Lager und Fertigung sehen die Seite nicht; alle Rollen mit Zugriff haben
  auch 'kosten'.
- Doku: [module/lager.md](module/lager.md),
  [module/filterleiste.md](module/filterleiste.md),
  [module/einstellungen.md](module/einstellungen.md), [prozesse.md](prozesse.md).

## 2026-12-06 — Transfers mit Filterleiste; „nur offene" bleibt ein Umschalter

Schritt 4 des Plans, Teil 2: `/lager` (Transfers) bekommt die
Filterleiste, eingeschaltet über `settings.filterleiste.lager` (Standard
aus; aus = die Seite exakt wie bisher).

- **Felder** (Quellen am Code geprüft): Art, Status, Termin, Partner,
  Produkt mit „nur Gewähltes" (Standard); Überfällig, Quellbeleg,
  Verkaufsauftrag, Auftrag, Lieferland (nur Warenausgänge), Dringend,
  Positionen, SKU, Verantwortlich, Erledigt am. Keine Betragsfelder.
- **„Nur offene" bleibt die Vorgabe** und `offen=0` ein Umschalter der
  Seite (fremder Parameter → `kontext.umschalter` → `basis` der Definition
  wählt zwischen festen Fragmenten). Als Ja/Nein-Feld hätte „fehlt" nicht
  mehr „nur offene" heißen können, ohne alte Links umzudeuten. Der Knopf
  „Auch erledigte zeigen" behält die Filter.
- **`auftrag=<ID>`** (Lieferstatus-Schild im Verkauf) bleibt Alias auf das
  Feld Verkaufsauftrag mit lesbarem Chip — dieselbe Lösung wie in der
  Fertigung; ohne gültige ID ist `auftrag=` ein Textfilter.
- **Positionen** wie die Spalte (alle Bewegungen, auch stornierte) — die
  Regel „verschiedene Varianten, ohne stornierte" hätte der Spalte
  widersprochen. Produkt und SKU prüfen nur nicht stornierte Bewegungen.
- **Überfällig** sommerzeitsicher nach deutscher Zeit. Alt gegen neu: 60
  Kombinationen von `art`, `offen`, `auftrag`, `ueberfaellig` und fünf
  Seiten, dieselben Transfers in derselben Reihenfolge.
- Doku: [module/lager.md](module/lager.md),
  [module/filterleiste.md](module/filterleiste.md),
  [module/einstellungen.md](module/einstellungen.md), [prozesse.md](prozesse.md).

## 2026-12-06 — Verkaufsaufträge mit Filterleiste; Betragsfelder nur mit „kosten", Zeitlimit 5 s

Schritt 4 des Plans, Teil 1: `/verkauf` bekommt die Filterleiste,
eingeschaltet über `settings.filterleiste.verkauf` (Standard aus; aus = die
Seite exakt wie bisher mit Status-Schildern, Zählern und Suche).

- **Felder** (Quellen am Code geprüft): Kunde, Status, Lieferstatus,
  Bestelldatum, Produkt mit „nur Gewähltes" (Standard); Lieferland,
  Herkunft (`manual`/`shopify`), Shop-Projekt, Positionen, Auftrag, Tag,
  SKU, Fertigung offen, Im Shop angehalten, Gesperrt, Summe. Produkt, SKU,
  Shop-Projekt und Positionen über die Produktpositionen ohne
  Dienstleistungen. Weggelassen: Versandmethode (nur mit Label
  belastbar), Versandart des Shops (nicht gespeichert), Termin, Historisch.
- **Alte Links**: `status=…` (genau dieser Status, „Angebote" ohne
  „gesendet"), `q=…` (jetzt wortweise, `%`/`_` wörtlich — eine Obermenge),
  `seite`/`pro`. Alt gegen neu: 40 Kombinationen und vier Seiten, dieselben
  Aufträge in derselben Reihenfolge. `status=erfunden` war ein Fehler 500.
- **Betragsfelder verlangen das Recht „kosten"** — gleich für Feldmenü,
  Filter aus der Adresse, Sortierung und Zähler (`fuerRechte`,
  `src/modules/listen/rechte.ts`); ohne das Recht ein sichtbarer Hinweis
  „Filter … ignoriert — nur mit dem Recht …", nie still angewendet. Der
  Wächter „keine Betragsfelder" wird zu „Betragsfelder verlangen
  'kosten'" (mit Test für die Rolle Lager). Heute haben alle Rollen mit
  Zugriff auf `/verkauf` das Recht; die Regel gilt für künftige.
- **Zeitlimit**: alle Abfragen einer Listenseite (Zähler, Zeilen,
  Treffer) laufen in einer Nur-Lese-Transaktion mit `set local
  statement_timeout = '5s'` — sicher hinter dem Transaktions-Pooler, wie
  das SQL-Werkzeug der KI. Reißt eine Abfrage das Limit, zeigt die Seite
  eine freundliche Meldung statt eines Fehlers.
- **Baustein**: Haken mit mehreren Werten je Zeile (`werte`: Tags,
  Shop-Projekte der Positionen) und eine gemeinsame Ladefunktion
  (`leisteLaden`). Teure Felder (Summe über `sales_order_total`) nur als
  Unterabfrage, gerechnet nur beim Filtern/Sortieren — nie als Haken.
- Schalter: die Liste der Listen steht in `src/modules/listen/schalter.ts`
  (Registry-Aktion, Einstellungskarte, Revalidierung).
- Doku: [module/filterleiste.md](module/filterleiste.md),
  [module/verkauf.md](module/verkauf.md),
  [module/einstellungen.md](module/einstellungen.md), [prozesse.md](prozesse.md).

## 2026-12-06 — Kommissionieren mit Filterleiste; „Nächste Bestellung" aus der gefilterten Menge

Schritt 3 des Plans, Teil 3: `/kommissionieren` bekommt die Filterleiste,
eingeschaltet über `settings.filterleiste.kommissionieren` (Standard aus;
aus = die Seite wie bisher).

- **In der Datenbank vor der Grenze von 200** (SQL-Baustein) — an
  Release-Tagen fehlten sonst Treffer; darüber ein Hinweis.
- **Felder**: Produkt (mit „nur Gewähltes"), SKU, Einzelposition,
  Dringend, Sammler (Standard); Positionen, Stück, Kommissionier-Stand,
  Lieferland, Kunde/Empfänger, Lieferung, Auftrag, Packzettel gedruckt,
  Termin. Schlüssel wie bei Versandbereit, wo die Bedeutung gleich ist.
  Keine Betragsfelder.
- **„Nächste Bestellung" zieht aus der gefilterten Menge** (Wellen
  sammeln) — eigene angefangene zuerst, sonst die erste freie in der
  Standardreihenfolge; eine gewählte Sortierung ändert nur die Anzeige.
  Die Chips stehen direkt über dem Knopf. Sperre und Reservierung
  (`lager.kommissionierung_starten`) sind unverändert. Ohne Filter liefert
  die neue Abfrage denselben Vorrat und dieselbe nächste Bestellung wie
  bisher (Prozesstest).
- „Sammler = ich" ersetzt der Baustein durch den Namen des Benutzers (als
  Parameter); „niemand" = frei.
- Am Handy Karten wie bisher, Trefferflächen 44 px, Sortieren als Zeile;
  keine Scanfelder auf dieser Seite, nichts daran geändert.
- Doku: [module/versand.md](module/versand.md),
  [module/filterleiste.md](module/filterleiste.md), [prozesse.md](prozesse.md).

## 2026-12-06 — Fertigungsaufträge mit Filterleiste, per Schalter (Standard aus)

Schritt 3 des Plans, Teil 2: `/fertigung` bekommt die Filterleiste,
eingeschaltet über `settings.filterleiste.fertigung` (Registry-Aktion
`einstellungen.filterleiste_setzen`, jetzt je Liste und nur für die
übergebenen Schlüssel; Karte „Filterleiste (Listen)" unter Einstellungen →
Versand). Aus verhält sich die Seite exakt wie bisher.

- **Felder** (Quellen am Code geprüft, der Katalog-Entwurf hatte Fehler):
  Produkt, Status, Termin, Material, Auftrag (Standard); Überfällig,
  Startbar, Kunde/Empfänger, Lieferland, Dringend, Verantwortlich, SKU,
  Im Shop angehalten, Menge, Bestelldatum, Verkaufsauftrag, Lieferung.
  Status nur gelesen, Texte aus `LABELS.mo`. Keine Betragsfelder
  (Herstellkosten nur mit Recht „kosten" — deshalb gar nicht).
  Weggelassen: Komponente/Fehlende Komponente, Auflage, Hinfällig (eigene
  Regel in TypeScript — erst mit SQL-Fragment des Moduls).
- **In der Datenbank vor `limit/offset`**; Blättern behält Filter, eine
  Filteränderung beginnt auf Seite 1. Alt gegen neu: mit `status`,
  `produkt`, `material`, `auftrag` (144 Kombinationen, drei Seiten)
  dieselben Aufträge in derselben Reihenfolge
  (`tests/prozesse/filterleiste-sql.test.ts`).
- **Bewusst**: „Startbar" = genau der alte Filter `material=bereit`
  (angehaltene zählen mit, anhaken lassen sie sich nicht — wie bisher);
  „Überfällig" rechnet die Tagesgrenze sommerzeitsicher (früher
  `date_trunc('day', now() at time zone …)` gegen `timestamptz`, abhängig
  von der Zeitzone der Sitzung); `auftrag=` ohne gültige ID ist jetzt ein
  Textfilter statt still ignoriert.
- **Keine unsichtbaren Haken**: `FertigungBulk` bekommt die Adresse als
  `schluessel` (Filter, Sortierung, Seite); ändert sie sich, sind Auswahl
  und Druckstufe leer, die Sitzungsablage gilt nur für dieselbe Adresse.
  Die Sammelaktionen bekommen weiter nur ausdrücklich angehakte IDs.
- Die Karte „Versendet — Fertigung noch durchführen?" wird nie gefiltert.
- Doku: [module/fertigung.md](module/fertigung.md),
  [module/filterleiste.md](module/filterleiste.md),
  [module/einstellungen.md](module/einstellungen.md), [prozesse.md](prozesse.md).

## 2026-12-06 — Filterleiste: SQL-Baustein und Datumsfeld

Schritt 3 des Plans, Teil 1. Listen, die in der Datenbank blättern
(`/fertigung` mit `limit/offset` über 360+ Aufträge), können nicht im
Speicher filtern — sonst stimmen Seiten und Zähler nicht. Deshalb ein
**SQL-Baustein** (`src/modules/listen/sql.ts`) neben der Auswertung im
Speicher; Adresse, Zustand, Chips und Editor bleiben für beide gleich
(gemeinsame `ListenBeschreibung` in `typen.ts`).

- **Geschlossene Tabelle Bedienung → SQL** je Feldtyp; eine Liste liefert
  nur feste SQL-Ausdrücke (`SqlListe`: `von`, `basis`, `idSpalte`,
  `standardOrdnung`, `suchtext`, je Feld ein Ausdruck). Gefiltert wird vor
  `limit/offset`; Haken-Zähler per `group by` unter den übrigen
  Bedingungen, Produktzähler per `grouping sets`.
- **Nutzerwerte nur als Parameter**, vorher geprüft (gültige Option, UUID,
  endliche Zahl, echter ISO-Tag, Text ≤ 100); LIKE mit Escaping wie
  `auswahl-suche.ts`; kein `.unsafe` unter `src/modules/listen`;
  Sortierung nur über feste Fragmente, ID als Stabilisator;
  Positions-/Produktbedingungen als `exists`. Der SQL-Tag wird
  hereingereicht — der Baustein ist rein und mit einer Attrappe testbar.
- **Neuer Feldtyp Datum**: Schnellwahl (heute, gestern, diese Woche Mo–So,
  letzte 7 Tage, dieser Monat, letzter Monat) oder von–bis; Tage nach
  deutscher Zeit, als Bereichsvergleich
  `(tag::date)::timestamp at time zone 'Europe/Berlin'` (sommerzeitsicher,
  unabhängig von der Zeitzone der Sitzung). Adresse `feld=woche`,
  `feld.ab=JJJJ-MM-TT`.
- **„nur Gewähltes" je Liste**: der Zusatzhaken des Produktbaums erscheint
  nur, wo eine Zeile mehrere Positionen hat (`nurText`); sonst ist
  `.nur` ein Hinweis.
- **Aliase mit Umschreiben** (`umschreiben`), damit alte Parameter mit
  anderem Wert gelesen werden (`status=ueberfaellig` → `ueberfaellig=ja`).
- Lieferland in SQL mit derselben Formel wie das Label
  (`src/modules/versand/lieferland-sql.ts`, Ländertabelle als Parameter).
- Wächter: Attrappen-Test „kein Nutzerwert im SQL-Text" für jede
  Feld×Bedienung, kein `.unsafe`, keine Betragsfelder in Listen;
  Prozesstest: jede Kombination läuft gegen eine echte Datenbank.
- Doku: [module/filterleiste.md](module/filterleiste.md).

## 2026-12-06 — Versandbereit mit Filterleiste, per Schalter (Standard aus)

Die Karte „Versandbereit" auf `/versand` ist die erste Liste mit der
Filterleiste — eingeschaltet über die Einstellung
`settings.filterleiste.versand` (Registry-Aktion
`einstellungen.filterleiste_setzen`, Torwächter, Admin; Einstellungen →
Versand). **Standard aus**: der Betreiber schaltet bewusst ein, nicht in
einem Release-Fenster; aus verhält sich die Seite wie bisher (GET-Formular,
`versandbereitListe`). Alte Links wirken in beiden Stellungen.

- **Felder** (Quellen am Code geprüft; der Katalog-Entwurf hatte Fehler):
  Produkt, Versandmethode, Versandgewicht, SKU, Lieferland (Standard) sowie
  Versandzone, Einzelposition, Positionen, Stück, Kunde/Empfänger,
  Lieferung, Auftrag, Label vorhanden, Kommissionier-Stand, Kartonage,
  Dringend. Keine Betragsfelder (Werker-Sicht).
- **Eine Länderformel**: `lieferland()` in `dhl-codes.ts` = Auftragsland,
  sonst Land des Kunden, sonst DE, Alpha-3 → Alpha-2 — wie das Label
  (`createLabelForPicking`) und der Regelkontext. Lieferland, Versandzone
  und die Rückfallebene der Versandmethode lesen sie; früher nahm die
  Versandseite nur das Auftragsland. Die Label-Erzeugung selbst ist
  unverändert (nicht angefasst; ein Test zeigt, dass beide Wege dasselbe
  Produkt und dieselbe Zone ergeben).
- **Eine DHL-Produktliste** (`dhl-produkte.ts`) für Versandseite und
  Regel-Formular; V66WPI fehlte auf der Versandseite.
- Neue Spalten „Positionen" und „Versandmethode"; höchstens 200 gerenderte
  Zeilen mit Hinweis (Zähler und Filter über alle geladenen, Deckel 2.000);
  Massendruck und Packzettel nehmen die angezeigten; die Packzettel-Auswahl
  leert sich bei jedem Filterwechsel (Schlüssel = kanonische Abfrage).
- Abgleich: mit den vier alten Parametern liefert die neue Auswertung
  dieselben Lieferungen wie die alte Funktion
  (`tests/prozesse/filterleiste-versand.test.ts`, 200 Kombinationen).
  Bewusste Unterschiede: Lieferland nach der Label-Formel (Kundenland,
  `DEU`), Positionen = verschiedene Varianten.
- Doku: [module/filterleiste.md](module/filterleiste.md),
  [module/versand.md](module/versand.md), [prozesse.md](prozesse.md),
  [module/einstellungen.md](module/einstellungen.md).

## 2026-12-06 — Filterleiste: ein Baustein für alle Listen

Heute filtert jede Liste anders. Der vom Betreiber abgenommene Entwurf
gibt allen Listen dieselbe Leiste mit derselben Bedienung; gebaut ist
jetzt der Baustein (Schritt 2 des Plans), erste Liste ist Versandbereit
(eigener Eintrag).

- **Listen-Definition statt Maske**: Felder mit Schlüssel, Label, Typ und
  Getter (`src/modules/listen/typen.ts`); daraus entstehen Adresse, Chips,
  Editor, Zähler und Auswertung. Rein und unter blankem Node testbar.
- **Bedienung je Typ, überall gleich**: Haken ohne Bedingung (angehakt =
  gezeigt, mehrere = eines davon, Anzahl unter den übrigen Filtern, kein
  „ist keines von"), Zahl/Gewicht „von … bis" (g oder kg, deutsches
  Komma), Ja/Nein als zwei Knöpfe, nur Text mit Bedingung (enthält …
  ist nicht leer), Produkt als Baum Artikel → Varianten mit „nur
  Gewähltes". Schnellsuche: jedes Wort irgendwo in der Zeile.
- **Der ganze Zustand steht in der Adresse** (teilbar, Zurück-Taste):
  `feld=a,b`, `feld.ab=`/`.bis=`, `feld=text`/`.beginnt`/`.endet`/
  `.genau`/`.ohne`/`.leer=1`/`.gesetzt=1`, `produkt=t:…,v:…`,
  `produkt.nur=`, `q=`, `sort=±feld`; kanonische Form, Rundlauf.
  Unbekanntes oder Ungültiges wirft nie, es wird als Hinweis
  „Filter … ignoriert" gezeigt. Fremde Parameter einer Seite (`seite`/`pro`)
  bleiben unangetastet.
- **Konventionen erzwingen**: Wächter in `tests/filterleiste.test.ts` —
  Feldschlüssel `^[a-z][a-z0-9_]*$` und eindeutig, Schnappschuss der
  Schlüssel (entfernen nur über Alias), Ansichten kanonisch, jede Seite mit
  `<Filterleiste>` nimmt eine Definition aus `src/modules/listen/katalog.ts`.
- **Schritt 3 vorbereitet, nicht gebaut**: Adresse, Zustand und Editor
  kennen nur das serialisierbare `ListenSchema`; datenbankgefilterte
  Listen bekommen später einen SQL-Baustein, ohne die Typen zu brechen.
- **Phase 2, bewusst nicht gebaut**: gespeicherte Ansichten, Merkmal-Filter
  über alle Artikel, Scan-Sonderverhalten, Tastenkürzel.
- Doku: [module/filterleiste.md](module/filterleiste.md).

## 2026-12-06 — Kundensuche der Auswahlfelder ohne E-Mail für Werker

`/api/auswahl` prüfte nur die Anmeldung und lieferte bei Kunden,
Lieferanten und Partnern die E-Mail im Feld `suche` — jeder Nutzer, auch
Lager und Fertigung, konnte so Kontakte samt E-Mail abrufen (40 je Suche,
rund 2.780 Kontakte), obwohl Werker die Kontakte sonst nicht sehen
(Werker-Sicht, 2026-11-29). Vom Betreiber freigegeben (Vorab-Korrektur d).

- **E-Mail nur mit dem Recht `kontakte`** (`canAccess`): ausgegeben UND
  durchsucht. Ohne das Recht sucht das Feld weiter in Name und Ort — die
  Werker-Formulare „Neue Reparatur" und „Retoure anlegen" (Kundenfeld mit
  `nachladen="kunde"`) funktionieren unverändert.
- Die Partnersuche ist aus dem Endpunkt geschnitten
  (`partnerSuche`/`partnerMitEmail` in
  `src/modules/kontakte/partner-auswahl.ts`), damit sie testbar ist.
- Wächter `tests/werker-sicht.test.ts`: Werker bekommen keine E-Mail, die
  Antwort folgt der Rollenmatrix, der Endpunkt fragt keine E-Mail selbst ab
  und jede E-Mail-Stelle der Abfrage hängt am Recht. Logiktest gegen echte
  Datenbank: `tests/prozesse/partner-auswahl.test.ts`.
- Doku: [prozesse.md](prozesse.md) (Werker-Sicht),
  [module/stammdaten.md](module/stammdaten.md).

## 2026-12-06 — Schutz gegen doppelte Labels: Sperre je Lieferung und eindeutiger Index

Vor dem Label prüfte `createLabelForPicking` nur per Zählung, ob schon eines
existiert; es gab weder Sperre noch eindeutigen Index. Zwei Arbeitsplätze mit
überlappender Auswahl konnten fast gleichzeitig zwei kostenpflichtige Labels
erzeugen (im Test nachgestellt: ohne Sperre entstehen beide). Vom Betreiber
freigegeben (Vorab-Korrektur c).

- **Sperrtabelle `label_sperren`** (Migration 0160, `picking_id` als
  Primärschlüssel, `seit`): Einfügen = Sperre nehmen, vor der Prüfung und
  dem DHL-Aufruf; Freigabe im `finally`, nur die eigene (Vergleich über den
  Zeitstempel). Verwaist nach 5 Minuten (DHL-Aufruf höchstens 25 s) →
  übernehmbar. Kein Session-Lock, keine Transaktion über den DHL-Aufruf —
  Transaktions-Pooler, Pool höchstens 10.
- **Warum nicht das Muster `kommissionierung_seit`:** dort wird in zwei
  Schritten gelesen und gesetzt (nicht atomar, für „wer sammelt gerade"
  genügt das), und eine neue Spalte an `stock_pickings` würde bei
  ausgebuchten Lieferungen (Ersatz-Label) deren Update-Trigger berühren. Das
  Einfügen in eine eigene Tabelle entscheidet atomar über den
  Primärschlüssel.
- **Rückhalt: eindeutiger Teil-Index** `shipments_picking_gueltig_uq` auf
  `shipments(picking_id) where picking_id is not null and state not in
  ('cancelled','failure')` — rein additiv, in der Produktion keine
  Dubletten (geprüft). Scheitert das Speichern der Sendung trotzdem (Index
  oder anderer Fehler), ist das Label bei DHL schon gekauft: KRNL storniert
  es sofort über den bestehenden Storno-Weg (`cancelShipment`) und meldet den
  Fall als Fehler am Beleg; scheitert auch das Storno, nennt die Meldung die
  Sendungsnummer und dass sie im DHL-Portal storniert werden muss.
- `label_sperren` steht im KI-Schema (`schema-doku.ts`); `demodaten_loeschen`
  leert sie von selbst (sie ist nicht in der Behalten-Liste).
- Nicht angefasst: das Rückversand-Label einer Reparatur
  (`createLabelForRepair`) prüft weiter nur per Zählung.
- Tests: `tests/prozesse/label-ausbuchen.test.ts` (zwei gleichzeitige
  Aufrufe → genau ein Label; frische Sperre hält an, verwaiste wird
  übernommen; Index lässt keine zweite gültige Sendung zu). Doku:
  [module/versand.md](module/versand.md).

## 2026-12-06 — Massendruck verarbeitet genau die angezeigten Lieferungen

Der Massendruck filterte beim Klick neu und nahm die ersten 25 nach Termin:
was zwischen Anzeigen und Klick versandbereit wurde, konnte mitgedruckt
werden, die Reihenfolge auf dem Bildschirm spielte keine Rolle. Ein Label
kostet Geld und bucht aus — gedruckt werden darf nur, was der Werker gesehen
hat. Vom Betreiber freigegeben (Vorab-Korrektur b).

- **Die Seite schickt die IDs mit** (`ids`, die angezeigten ohne Label, in
  Anzeige-Reihenfolge, höchstens `MASSENDRUCK_LIMIT` = 25). Die Aktion
  verarbeitet nur diese und prüft jede serverseitig neu: noch versandbereit,
  kein gültiges Label, nicht „Adresse klären", nicht im Shop angehalten
  (`modules/versand/massendruck-logik.ts`). Was nicht mehr passt, wird
  übersprungen und im Ergebnis genannt; passt keine, druckt er nichts.
- **Expand-Contract:** ohne `ids` gilt das alte Schema (einzel/sku/land/
  produkt, beim Klick neu gefiltert) weiter — bestehende Aufrufer und Tests
  bleiben gültig; wegräumen frühestens Releases später.
- **Packzettel unverändert:** `versand.packzettel_drucken` arbeitet schon
  mit den ausdrücklich angehakten IDs; ein Packzettel kostet nichts und
  bucht nichts, deshalb keine Neuprüfung.
- Tests: `tests/massendruck.test.ts` (Auswahllogik),
  `tests/prozesse/label-ausbuchen.test.ts` (neu versandbereit → nicht
  gedruckt; inzwischen gelabelt → übersprungen). Doku:
  [module/versand.md](module/versand.md).

## 2026-12-06 — Versandbereit ohne 200er-Grenze

Die Versandbereit-Liste lud die 200 Lieferungen mit dem frühesten Termin
und filterte erst danach (SKU, Land, Einzelposition, Produkt, „Adresse
klären"). Bei mehr als 200 versandbereiten (größter Bestelltag bisher: 210)
fehlten Treffer, der Zähler der Karte stimmte nicht mit der Navigation, und
der Massendruck wählte nur aus diesen 200. Vom Betreiber freigegeben
(Vorab-Korrektur a).

- **Alle laden, Deckel 2.000 mit Hinweis** (`versandbereitListe`,
  `VERSANDBEREIT_DECKEL` in `modules/versand/regeln.ts`). „Adresse klären"
  steht in der Abfrage vor dem Deckel — dieselbe Bedingung wie der
  Navi-Zähler; ungefiltert zeigen Karte und Navigation dieselbe Zahl,
  gefiltert „x von y". Ist der Deckel erreicht, sagt die Karte das sichtbar,
  der Massendruck ebenfalls.
- **Regeln weiter beim Anzeigen gerechnet**, keine gespeicherten
  Regel-Ergebnisse (keine zweite Wahrheit, die veralten kann; gemessen rund
  0,1 s je 1.000 Lieferungen). Die Zuordnung der Zeilen zu den Lieferungen
  in `vorschlaegeFuerPickings` läuft über eine Map statt quadratisch.
- Reihenfolge Termin, dann Lieferungsnummer (stabil bei gleichem Termin).
- **Kommissionieren bleibt** (`sammelVorrat`, limit 200): dort steht
  „Adresse klären" schon in der Abfrage vor dem Limit, es wird nichts
  nachträglich gefiltert, und offene Lieferungen stehen nach Priorität
  vorn — „Nächste Bestellung" findet immer die richtige.
- Test: `tests/prozesse/label-ausbuchen.test.ts` (Deckel, Navi-Gleichheit,
  Filter über die ganze Menge). Doku: [module/versand.md](module/versand.md).

## 2026-12-03 — Eingangsprüfung nach dem ersten Lauf berichtigt (Österreich, Zolltarifnummer)

Der erste Lauf der Eingangsprüfung auf Prod hielt fünf Österreich-Aufträge
zu Unrecht an: DHL antwortet bei validate=true auch auf reine Hinweise mit
400 („0 von 1 Sendung validiert"), KRNL las die Kopfzeile als Fehler. Der
DHL-Nachbau der Tests verhielt sich hier anders als das echte DHL. Zugleich
ein echter Fund: vier Schweiz-Aufträge scheiterten an der Zolltarifnummer
„8471.60" — DHL nimmt nur Ziffern, das Label wäre am Packtisch genauso
gescheitert. Betreiber: „Es müssen morgen alle Pakete korrekt in alle
Länder gehen."

- **Kopfzeile ist nur ohne Einzelmeldung ein Fehler** (`pruefAntwortAuswerten`).
- **Zolltarifnummer nur als Ziffern, 6/8/10 Stellen** (`hsFuerDhl`); passt sie
  auch bereinigt nicht, geht die Sendung ohne Nummer raus (bei DHL optional)
  und der Hinweis steht an der Sendung — lieber ein Label als keins.
- **Gewichtshinweis** („Sendungsgewicht entspricht dem Gesamtnettogewicht")
  hält nicht an.
- **Migration 0159** setzt die betroffenen Aufträge auf ungeprüft zurück.
- Tests mit den echten DHL-Antworten dieses Tages (`tests/dhl-validierung.test.ts`).
- Doku: [module/versand.md](module/versand.md).

## 2026-12-03 — Versand laut statt still, Uhrzeiten in deutscher Zeit, Zulauf stündlich

Vier Härtungen nach der Fehlerklasse vom 2026-12-01 (Sendungen gingen
hinaus, der Shop erfuhr nichts) und zwei Befunden aus dem Betrieb.

- **Versandmeldung: „nichts gemeldet" ist kein Erfolg**
  (`integrationen/jobs.ts`, `nichtsGemeldetBefund` in
  `fulfillment-zuordnung.ts`). Hat der Shop offene Fulfillment-Aufträge,
  die erste Meldung meldet aber nichts, endete der Job bisher „erledigt"
  mit „Keine passenden Positionen zum Fulfillment gefunden". Jetzt reiht er
  eine Benachrichtigung ein (`versand-nichts-gemeldet:<Sendung>`) und
  scheitert — Wiederholung, im Monitor. Ausnahme: die Lieferung enthält
  nur reine KRNL-Artikel (ohne Shop-Verknüpfung, zu keiner Position der
  Bestellung passend) — dann ist „Nichts zu melden" richtig. Entschieden
  nach den vorhandenen Daten: Fehler, wenn die Lieferung keinen gebuchten
  Artikel enthält oder ein gelieferter Artikel im Shop bekannt ist
  (verknüpft oder zu einer Position passend), seine Position aber keine
  offene Menge mehr hat — dann meldete sich der Versand-Wächter ohnehin.
  „Im Shop ist schon alles erfüllt" bleibt ein Erfolg.
- **Versand-Wächter: nichts fällt still heraus**
  (`versand-waechter.ts`, Text in `versand-waechter-logik.ts`). Antwortete
  der Shop in den drei Tagen des Fensters nie auswertbar, fiel die Sendung
  ungeprüft heraus. Jetzt wird sie danach einmal gemeldet
  (`versand-ungeprueft:<Sendung>`: „konnte 3 Tage lang nicht im Shop
  gegengeprüft werden — bitte in Shopify nachsehen") und abgehakt —
  höchstens 14 Tage alt und nur für Sendungen ab 2026-12-01 (Einführung
  des Wächters), damit Altbestand nicht plötzlich gemeldet wird. Nur im
  Modus „schreiben".
- **Uhrzeiten in Europe/Berlin** (`shared/format.ts` und die
  Anzeigestellen ohne Zeitzone). Befund: die Server laufen in UTC, die
  Formatierer hatten keine Zeitzone — KRNL zeigte jede Uhrzeit eine Stunde
  (im Sommer zwei) zu früh, Belegdaten aus Zeitstempeln nachts den Vortag.
  Reine Datumswerte (Spaltentyp `date`) bleiben derselbe Kalendertag.
  Nur Anzeige; Berechnung und Speicherung unverändert.
- **Zulauf stündlich je Sendung** (`ABRUF_ABSTAND_MINUTEN = 50` in
  `track17-logik.ts`). Befund: jede aktive Sendung wurde nur alle sechs
  Stunden bei 17TRACK abgefragt, obwohl der Cron stündlich läuft und die
  Anzeige „stündlicher Abruf" sagt; der 17TRACK-Webhook kommt wegen der
  Vercel-Firewall noch nicht an (die Regel dafür ist Sache des
  Betreibers). Abfragen kosten kein Kontingent, nur das Anmelden — also
  jede aktive, angemeldete Sendung jede Stunde (Abstand unter 60 Minuten,
  Stapel weiter 40).

Doku: [Integrationen](module/integrationen.md) (Shopify-Rückmeldung,
Versand-Wächter, 17TRACK), [Versand](module/versand.md),
[Einkauf](module/einkauf.md), [Entwicklung](entwicklung.md).

## 2026-12-03 — Lieferadresse aus Shopify nachziehen, Adresse klären gehärtet

Befund: KRNL übernahm die Lieferadresse nur beim ersten Import — sie war
„eingefroren beim Import". Eine Korrektur in Shopify kam nie an; drei
offene Bestellungen wären an die alte Adresse gegangen (offener Punkt aus
dem Eintrag vom 2026-12-02).

Betreiber-Entscheidung: „Adresse bei jeder Bestelländerung aus Shopify
nachziehen, solange für die Lieferung noch kein Label existiert … Eine
reine Schreibweisen-Abweichung zählt nicht als Änderung" — „mit Webhook",
und den Bestand einmal nachholen.

- **Nachzug** (`adresse-nachziehen.ts`, Vergleich rein in
  `adresse-vergleich.ts`): bei jeder Bestelländerung, nur ohne Label, nur
  echte Änderungen; Verlauf alt → neu; Mangel, Prüfung und Freigabe werden
  zurückgesetzt (Neuprüfung). Einmaliges Nachholen aus den gespeicherten
  Webhooks, ohne Shop-Aufruf.

Härtungen:

1. Harmlose DHL-Hinweise (Vorausverfügung bei Paket International) halten
   in der Eingangsprüfung nicht an; „Adresse prüfen" bleibt unverändert.
2. Angehaltene Aufträge fehlen auch beim Kommissionieren; das Scanfeld
   lehnt sie sofort ab (mit frisch berechnetem Packstation-Mangel).
3. Zeitlimits für DHL (Prüfung 8 s, Label 25 s); Eingangsprüfung und
   Nachholen laufen im Cron als Letztes, die Prüfung nur bis 34 s nach
   Beginn des Aufrufs.
4. Eine Shop-Adresse mit Lücken (Name, Straße, PLZ, Ort) überschreibt nie —
   nur ein Vermerk.
5. Änderung nach dem Label: nicht übernommen, einmal im Verlauf und in
   `sales_orders.adresse_nach_label` (0158 erweitert); Karte „Adresse nach
   dem Label geändert" im Versand mit „Erledigt"
   (`versand.adresse_hinweis_erledigt`). Keine Benachrichtigung.
6. Firma auch auf Packzettel und Packtisch-Anzeige.
7. Kein Fehlalarm bei alten, versendeten Bestellungen: eine nie importierte
   Firma als einziger Unterschied ist dort keine Änderung.
8. Das Nachholen nimmt unbestätigte Shop-Aufträge (Entwürfe) mit.
9. Übernehmbar ist alles Unbestätigte (`state = 'sale'` statt
   `state <> 'draft'`).

- Doku: [module/versand.md](module/versand.md) (Adresse klären bei
  Bestelleingang, Lieferadresse aus Shopify nachziehen).

## 2026-12-02 — Adresse klären bei Bestelleingang, Firma und Packstation im Label

Packstation-Bestellungen kamen mit halber Adresse am Packtisch an (#45420:
„DHL Packstation 231", keine Postnummer), oder KRNL erkannte sie gar nicht:
bei #44440 stand „Packstation 577" im Firmenfeld — das KRNL nie gelesen
hat. Damit fehlte auch bei acht offenen Firmenadressen die Firma auf dem
Label. Betreiber: „Sinnvoll wäre eine Prüfung bei Bestelleingang, nicht bei
Versand. Der Kunde wartet ohne Rückmeldung zu lang, und es nervt beim
Versand, wenn das Paket zur Seite muss."

- **Firma aus Shopify** (Migration 0158, `ship_company`) als zweite
  Namenszeile; ältere Aufträge aus den gespeicherten Webhooks nachgetragen.
- **Packstation in allen Feldern erkennen**, vollständig im DHL-Format
  „Locker" adressieren.
- **Prüfung bei Eingang** (Cron, ohne Label): Packstation vollständig? DHL
  validate=true? Betreiber-Entscheidung: ein Mangel **hält an** (fehlt in
  „Versandbereit", kein Label) und **DHL prüft mit**; Ausweg ist
  „Trotzdem freigeben" (`versand.adresse_freigeben`).
- **Keine Benachrichtigung**, nur die Karte „Adresse klären" oben im Versand
  (Betreiber).
- **Offen:** KRNL übernimmt die Lieferadresse nur beim ersten Import — eine
  Korrektur in Shopify kommt heute nicht an. Nachziehen bei Bestelländerung
  ist vorgeschlagen und wartet auf Freigabe.
- Doku: [module/versand.md](module/versand.md) (Adresse klären bei
  Bestelleingang).

## 2026-12-02 — Drittland-Versand: Zolldaten korrigiert, CN23 mit dem Label gedruckt

Schweiz-Pakete ließen sich in KRNL weder prüfen noch labeln („subquery uses
ungrouped column"): die Zollabfrage fasste nach Produkt zusammen, suchte den
Preis aber je Variante — seit 15.10., nie aufgefallen, weil es keinen Test
mit einem Drittland gab. Sechs Schweiz-Lieferungen waren offen. Der
Betreiber wollte vor dem Umbau wissen, ob das Zolldokument mitkommt; die
DHL-Spezifikation (Parcel DE Shipping v2.4) sagt: für DHL Paket
International kommt das CN23 als **eigenes** Dokument — KRNL las nur das
Label.

- **Zollabfrage je Variante** (die eigentliche Ursache).
- **CN23 speichern und drucken:** an der Sendung (Migration 0157), auf dem
  A4-Drucker des Platzes über den Druckweg des Packzettels — keine neue
  Druckart zum Einrichten. Ohne Drucker sagt die Meldung es ausdrücklich.
- **Versandkosten statt 0** und **Bestellnummer statt Auftragsnummer** im
  Zolldokument — beides verlangt DHL so („müssen zur Rechnung passen").
- **„Zolldaten fehlen" im Versand** mit Vorschlag für die Zolltarifnummer
  (Betreiber: „ggf. schon mit HS-Vorschlag"). Herkunftsland ohne
  Vorschlag: die Lieferantenadresse ist nicht das Ursprungsland, ein
  falscher Vorschlag wäre schlimmer als keiner.
- **Grenze:** HS-Codes und Herkunft fehlen heute an allen 82 Produkten; das
  Label geht trotzdem, der Zoll kann aber nachfragen. Wie DHL das CN23
  formatiert, zeigt erst das erste echte Paket.
- **Nicht in diesem Schritt:** Packstation/Postfiliale (eigener
  Empfängertyp bei DHL) und papierlose Verzollung (Pilot Schweiz).
- Doku: [module/versand.md](module/versand.md) (Zolldaten).

## 2026-12-02 — Backlog für vorgemerkte Arbeiten

Der Betreiber will Arbeiten vormerken, ohne sie gleich zu beauftragen
(„nein, aber packs ins Backlog, damit wir es bald angehen").

- **Ein Ort:** [backlog.md](backlog.md), in der Landkarte verlinkt. Ein
  Eintrag ist kein Auftrag — angefangen wird erst nach Freigabe; Erledigtes
  kommt ins Entscheidungslog und wird im Backlog gestrichen.
- **Erster Eintrag:** die Artikelabfrage des Bestandsabgleichs verbraucht
  rund drei Viertel der Datenbank-Rechenzeit (0,8 bis 4,3 s je Lauf,
  minütlich). Heute unkritisch, beim nächsten Drop der Engpass.

## 2026-12-01 — Rechnungen rechnen vom Bruttopreis des Shops herunter

Im Rechnungsprobelauf wichen 164 von 400 Bestellungen um einen Cent vom
Shop ab. Der Shop führt Bruttopreise; KRNL speicherte je Position nur das
Netto (zwei Stellen) und rechnete auf der Rechnung 19 % wieder hoch. Für
9,99 € gibt es kein solches Netto: 8,39 → 9,98, 8,40 → 10,00.

- **Entscheidung (Betreiber: „Ja"):** Shop-Positionen tragen zusätzlich den
  Bruttopreis; die Rechnung rechnet davon herunter (USt = Brutto × 19/119,
  Netto = Rest). Damit ist die Rechnung genau der Betrag, den der Kunde im
  Shop bezahlt hat.
- **Verworfen: mehr Nachkommastellen am Netto.** 9,99 / 1,19 = 8,3950 — die
  Position müsste trotzdem auf 8,39 oder 8,40 gerundet werden; der Cent
  bliebe. Die Richtung der Rechnung ist das Problem, nicht die Genauigkeit.
- **Netto bleibt, wo es war:** `price_unit` und `sale_line_subtotal` sind
  unverändert — Umsatz-Ist, Auswertungen und Auftragssummen rechnen weiter
  netto. Nur Rechnung und Gutschrift nehmen den Bruttopreis.
- **Eigene Aufträge** (ohne Bruttopreis) rechnen wie bisher vom Netto hoch.
- **Bestand:** offene Shop-Aufträge von vor der Umstellung bekommen den
  Bruttopreis einmal aus dem Shop nachgelesen (nur lesend); bestehende
  Testrechnungen bleiben, wie sie sind.
- Migration 0156; Doku: [module/verkauf.md](module/verkauf.md)
  (Kundenrechnungen › Beträge).

## 2026-12-01 — Versand-Wächter: jede Sendung wird im Shop gegengeprüft

Sieben Sendungen gingen hinaus, ohne dass der Shop davon erfuhr — und
niemand wurde benachrichtigt. Der Betreiber: „gar nicht gemeldet ist
kritisch". Benachrichtigt wurde nur, wenn ein Job *scheitert*; die
Versandmeldung hatte sich aber als „erledigt" abgemeldet.

- **Gegenprobe statt Vertrauen:** was in KRNL versendet ist, muss im Shop
  als versendet stehen. 15 Minuten nach dem Ausbuchen fragt der Wächter den
  Shop und meldet sich, wenn nicht — egal, was der Meldejob von sich sagt.
  Er hätte alle sieben Fälle binnen 15 Minuten gemeldet, und er fängt auch
  künftige Fehler ab, die heute noch niemand kennt.
- **Zwei Meldungen:** „Versendet, aber nicht im Shop gemeldet" (der Kunde
  hat keine Versandmail) und „Versand im Shop unvollständig" (Auftrag in
  KRNL komplett geliefert, Shop zeigt einen Teil offen).
- **Jede Sendung genau einmal**, nur lesend, ein kleiner Shop-Aufruf je
  Sendung; im Peak ruht er und holt nach. Nach dem Einspielen prüft er die
  Sendungen der letzten drei Tage einmalig nach.
- **Grundsatz für Jobs:** „konnte nichts tun, obwohl etwas zu tun war" ist
  ein Fehler und kein Ergebnis. Die Versandmeldung scheitert in dem Fall
  jetzt (Eintrag darunter); der Wächter ist das Netz für alles, was
  trotzdem durchrutscht.
- Migration 0155 (`shipments.shop_meldung_geprueft_at`). Doku:
  [module/integrationen.md](module/integrationen.md) (Versand-Rückmeldung).

## 2026-12-01 — Versandmeldung an Shopify ordnet über die Verknüpfung zu, nicht nur über die Artikelnummer

Bestellung #45270: KRNL hatte beide Artikel geliefert, Shopify zeigte
„partially fulfilled". Die Keycaps haben im Shop keine Artikelnummer; die
Versandmeldung verband gelieferte Mengen aber ausschließlich über die
Artikelnummer — obwohl der Artikel sauber mit der Shop-Variante verknüpft
ist. Elf Bestellungen waren betroffen: vier nur teilweise gemeldet, sieben
gar nicht (keine Versandmail). Der Betreiber hat sie von Hand erfüllt.

- **Die Verknüpfung führt** — wie beim Import: erst die Shop-Variante
  (auch Zweitangebote und aufgelöste Klärfälle), dann die Artikelnummer,
  zuletzt der Titel einer eigenen Shop-Position. Pure Logik in
  `integrationen/fulfillment-zuordnung.ts`.
- **Nicht still überspringen:** findet ein Artikel, der im Shop läuft,
  keine Position, scheitert der Job sichtbar und meldet sich. Vorher
  endete er „erledigt" mit „Keine passenden Positionen" — niemand sah es.
- **Wiederholung ist ungefährlich:** sie zieht ab, was der Shop zu dieser
  Sendung schon kennt, meldet nur den Rest und sendet eine unveränderte
  Sendungsnummer nicht noch einmal. Damit heilt ein neu eingereihter Job
  eine Teilmeldung, ohne den Kunden doppelt anzuschreiben.
- **Jede gelieferte Einheit höchstens einmal:** zwei Shop-Positionen
  desselben Artikels teilen sich die Menge (vorher konnte dieselbe Menge
  zweimal angerechnet werden).
- **Warum es nicht auffiel:** der Test-Shop lieferte Fulfillment-Aufträge
  ohne Positionen — die Zuordnung lief im Test nie. Er führt jetzt
  Positionen und bucht gemeldete Mengen ab; der Prozesstest
  `tests/prozesse/versandmeldung.test.ts` stellt #45270 nach.
- **Geprüft, wo sonst nur die Artikelnummer verbindet:** Import,
  Bestelländerungen, Bestandsabgleich und Produktübernahme nutzen die
  Verknüpfung zuerst. Die Versandmeldung war die eine Stelle.
- Doku: [module/integrationen.md](module/integrationen.md)
  (Versand-Rückmeldung).

## 2026-12-01 — Tooltips: jeder Knopf und jeder Haken erklärt sich

Der Betreiber will an allen Knöpfen und Haken eine Erklärung beim
Überfahren mit der Maus — kurz und knackig.

- **Jeder Knopf, jeder Link-Knopf und jeder Haken trägt einen `title`:**
  ein Satz, der sagt, was beim Klick passiert bzw. was der Haken bewirkt —
  nicht die Beschriftung noch einmal. Folgen stehen dabei, wenn etwas
  endgültig ist oder nach außen geht (löscht, druckt, sendet, meldet an
  Shopify/DHL). 764 Stellen in 174 Dateien nachgezogen.
- **Der Tooltip des Browsers, keine eigene Blase.** `title` ist der eine
  Weg, den es schon an rund 300 Stellen gab; er braucht kein Skript, wird
  von Vorlesehilfen gelesen und kann nicht hinter Tabellen oder Dialogen
  verschwinden. Preis: er erscheint erst nach kurzem Verweilen und nicht
  auf Touch-Geräten. Eine eigene, sofort sichtbare Blase müsste den
  `title` zur Laufzeit umhängen — das verträgt sich schlecht mit Knöpfen,
  deren Hinweis vom Zustand abhängt.
- **Haken:** der Hinweis sitzt am umschließenden `<label>`, damit er schon
  über dem Text erscheint, nicht nur über dem Kästchen.
- **Wächter:** `tests/tooltips.test.ts` — ein neuer `<button>`,
  `<ActionButton>`, Link-Knopf (`btn`) oder Haken ohne `title` macht die
  Suite rot; feste Texte sind höchstens 110 Zeichen lang und nie leer, und
  ein zustandsabhängiger Hinweis (`title={… ? '…' : undefined}`) braucht in
  jedem Zustand einen Satz.
- **Grenze:** die Texte beschreiben, was der Code tut. Ändert sich eine
  Aktion, gehört der Hinweis am Knopf mit geändert — der Wächter prüft,
  dass es einen gibt, nicht, dass er stimmt.
- Doku: [entwicklung.md](entwicklung.md) (Wächter, „Wo liegt was?").

## 2026-12-01 — Protokoll: wer hat wann was gemacht

Der Betreiber will sehen, wer wann was gemacht hat. Die Spur gab es schon
(`audit_log`: jede Aktion des Torwächters, Anmeldungen, Statuswechsel) — es
fehlte die Lesart für Menschen.

- **Keine zweite Protokolltabelle.** Die Seite Einstellungen › Protokoll
  liest die Ereignisleiste, die der Torwächter ohnehin bespielt. Was durch
  die Registry läuft, steht damit ohne Zutun im Protokoll — „Prozess First"
  trägt das Logging.
- **Abweisungen werden mitgeschrieben** (neu): wer eine Aktion versucht,
  die er nicht darf, hinterlässt eine Zeile `kind = 'error'`,
  „`<aktion> — verweigert: <grund>`". Das gilt für die Bereichsmatrix, für
  Schritt-Rechte und für Abweisungen aus der Ausführung selbst (z. B. der
  Versuch, die Rolle Systemadministrator zu vergeben — jetzt ein
  `RechteFehler`, HTTP 403 statt 400). Fachliche Fehler (Eingabe, Sperren)
  stehen bewusst nicht im Protokoll: sie sind Alltag, keine Spur.
- **Standardsicht = Menschen:** Aktionen und Anmeldungen von Personen. Der
  Shop, der Zeitplan und die KI ohne Auftrag (rund 70 % aller Zeilen)
  kommen über den Haken „auch Automaten" dazu. Sichere Richtung:
  Automat ist nur, wer auf der Liste steht — ein unbekannter Name wird
  gezeigt, nicht versteckt. Wer über die KI handelt („… (über Claude)"),
  bleibt ein Mensch.
- **Lesbar statt technisch:** die Knopfbeschriftung kommt aus der Registry,
  Kennungen im Text werden zu Namen (Artikel, Belegnummer, Konto), der
  Beleg ist verlinkt — die Wege kommen aus `prozess_modelle`.
- **Nur der Systemadministrator** sieht das Protokoll (Systemseite). In dem
  Zug: Systemseiten stehen für den Administrator ohne System auch nicht
  mehr im Befehlsfeld.
- **Wächter:** jede Belegart, die irgendwo `log_event` ruft, braucht einen
  Namen in `MODELL_LABEL` (`tests/protokoll.test.ts`); die SQL-Regel für
  Automaten und `istAutomat()` werden gegeneinander geprüft
  (`tests/prozesse/protokoll.test.ts`).
- **Nebenbei berichtigt:** die Anlage-Notiz am Produkt hieß immer „Über die
  KI-Analyse angelegt" — auch bei Anlage von Hand. Sie heißt jetzt neutral
  „Produkt angelegt".
- **Grenze:** das Protokoll zeigt, was über KRNL lief. Änderungen direkt an
  der Datenbank und Lesezugriffe (wer hat was angesehen) stehen nicht drin.
- Migration 0154: Index für das Blättern nach Zeit. Doku:
  [module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
  (Protokoll).

## 2026-12-01 — Zwei Administratoren: Systemadministrator und Administrator ohne System

Der Betreiber braucht eine Rolle, die im Tagesgeschäft alles darf — aber
keine Abgleiche, keine Integrationen und keine Schnittstellen anfasst.

- **Neue Rolle `verwaltung`** („Administrator (ohne System)"), Migration
  0153. Die bisherige Rolle `admin` heißt jetzt „Systemadministrator" und
  behält alles.
- **Sichere Richtung:** `admin` bleibt der Schlüssel für alles Bestehende.
  Die neue Rolle bekommt nur, was ausdrücklich geöffnet ist (`istAdmin()`);
  jede vergessene Stelle bleibt beim Systemadministrator. Umgekehrt — eine
  neue Systemrolle über den bestehenden Administratoren — hätte jede
  vergessene Stelle offen gelassen.
- **Was verschlossen ist:** der Bereich Integrationen ganz; in der Registry
  die als `nurSystem` gekennzeichneten Aktionen (Shopify, 17TRACK, Telegram,
  KI, Druckbrücke, Peak-Modus, Sicherheit, Prozess-Design, Daten
  löschen/Werkszustand, Einkaufsablage, Shop-Zuordnung der Varianten); die
  Systemseiten der Einstellungen. `nurAdmin` bleibt „beide Administratoren".
- **Keine Selbsterhöhung:** Konten von Systemadministratoren ändert nur ein
  Systemadministrator; die Rolle vergibt nur er.
- **Über den Wortlaut hinaus eingeordnet** (leicht umzustellen, je eine
  Zeile): Prozess-Design, Peak-Modus, Sicherheit und die Gefahrenzone zählen
  als System; Drucker je Arbeitsplatz, Nummernkreise, Steuern, Versandregeln
  und Finanzen bleiben beim Administrator.
- **Wächter:** `tests/rollen-system.test.ts` führt Systemaktionen und
  Systemseiten als geschlossene Listen — eine neue Verwaltungsaktion wird
  damit bewusst eingeordnet.
- Doku: [module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
  (Zwei Administratoren).

## 2026-12-01 — Controlling neu: jede Zahl ist Ist, Fest oder Plan (Plan in vier Phasen, Phase 1 umgesetzt)

Befund des Betreibers: die Umsätze aus dem Verkauf tauchen in Finanzen
nirgends auf, das Ganze wirkt zufällig. Nachgeprüft an den echten Daten:
November mit 586 Bestellungen und 111.746 € netto stand nirgends; der
Umsatzplan zeigte für November 7.690 € („Vorschlag") und verglich mit einem
Vorjahr, das es nicht gibt; die Steuern in der Dezember-Prognose sprangen
über Nacht von 1.461 € auf 21.970 €, weil die USt des Vormonats erst am
Monatsersten aus dem Ist kommt; der Wareneinsatz ergab praktisch 0 €; drei
Planquellen standen nebeneinander (Vorschlag, Handwerte, Produktplan).

- **Grundsatz:** jede Zahl ist Ist (aus Belegen), Fest (steht fest, kommt
  noch) oder Plan (Annahme) — überall gleich gekennzeichnet. Vergangenheit
  ist Ist, der laufende Monat Ist bis heute plus Plan für den Rest, die
  Zukunft Fest plus Plan.
- **Zielbild, vier Seiten unter Finanzen:** Übersicht · Umsatz · Cashflow ·
  Kosten & Annahmen.
- **Reihenfolge (vom Betreiber bestätigt):** 1 Ist sichtbar · 2 ein Planweg
  (Produktplan als einzige Planquelle, der alte Vorschlag entfällt) ·
  3 Wareneinsatz aus Planstück × Stückliste gegen Bestand, mit
  Bestellvorschlägen · 4 Übersicht, Menü und Monatsergebnis. Jede Phase wird
  einzeln vorgelegt.
- **Entscheidungen des Betreibers:** Umsatz-Ist nach **Bestelldatum**;
  PayPal und Shopify Payments zahlen **wöchentlich** aus (gerechnet mit
  7 Tagen Versatz, der vorhandene Parameter); die USt-Termine 09 und 10/2026
  sind ungeklärt und zählen weiter als überfällig, bis sie abgehakt sind.
- **Phase 1 (Migration 0152):** ein Monatsbegriff (`bestelltag`, deutsche
  Zeit); Umsatz-Ist je Monat und Planprodukt mit „Übriges", sodass die Summe
  immer dem Verkauf entspricht; feste Einzahlungen aus Bestellungen nach dem
  Stichtag der Kontostände; Plan erst ab morgen; USt für Monate ohne Termin
  aus dem Ist; Versand/Gebühren auch auf feste Bestellungen; Warnungen zu
  überfälligen Steuerterminen und alten Kontoständen.
- **Was bis zum Stichtag bestellt wurde, steckt in den Kontoständen** — weil
  PayPal und Shopify Payments als eigene Konten mit Saldo geführt werden.
  Deshalb zählt als „fest" nur, was danach bestellt wurde; sonst zählte Geld
  doppelt.
- **Kein Ist-Cashflow der Vergangenheit:** Auszahlungen kennt KRNL nur aus
  dem Zahlungsregister (kein Bankimport). Ein Rückblick mit echten
  Einzahlungen und fehlenden Auszahlungen wäre falsch — gezeigt wird der
  Verkauf, der Anker bleibt der Kontostand.
- **Fehler gefunden und behoben:** der USt-Vorschlag ließ den letzten Tag
  des Monats aus (Zeitstempel gegen Datum verglichen). Für 11/2026 standen
  19.483,69 €, nach Bestellungen sind es 20.647,58 €. Offene, noch nicht
  fällige Vorschläge rechnet die Migration neu; ältere bleiben unberührt.
- Doku: [prozesse.md](prozesse.md) (Controlling: Ist, Fest, Plan); Tests:
  `tests/umsatz-ist.test.ts`, `tests/prozesse/controlling-ist.test.ts`.

## 2026-12-01 — Produktdaten gehen nicht mehr an Shopify: der Abgleich beim Speichern entfällt

Beim Ändern der Gewichte von sieben Produkten meldete das Protokoll sieben
abgelehnte `productUpdate`-Aufrufe. Ursache: jedes Speichern an einem
verknüpften Produkt reihte „Produkt in den Shop übertragen" ein — Titel,
Beschreibung, **Preise**, Artikelnummer und Barcode. Der Shop lehnte ab, weil
die App kein Schreibrecht auf Produkte hat; geändert wurde dort nichts.

- **Entfernt** (auf Anweisung): das Einreihen beim Speichern
  (`shopifyNachziehen`) und die Übertragung selbst
  (`aktualisiereProduktInShopify`). Die Job-Art `shopify_product_push`
  bleibt als leere Hülle, damit alte Jobs auch bei „erneut versuchen" enden,
  ohne zu senden.
- **Warum nicht nur die Fehlermeldung stilllegen:** mit einem Schreibrecht
  hätte KRNL bei jedem Speichern die Shop-Preise und -Texte überschrieben
  (Aktionspreise, gepflegte Beschreibungen). Die Regel ist: Shopify bekommt
  von KRNL nur Bestand (baubare Menge), Fulfillment/Tracking und die
  Webhook-Anmeldung.
- **Bestandsaufnahme der Schreibzugriffe** (Code und Protokoll der letzten
  30 Tage): wirklich gesendet wurden nur `inventoryAdjustQuantities` (100),
  `inventorySetQuantities` (19), `fulfillmentCreate` (5),
  `webhookSubscriptionCreate` (8) — und die acht abgelehnten
  `productUpdate`. Im Code verbleiben außerdem: die Made-to-Order-Einrichtung
  der Bestandsmeldung (Variante auf „bei 0 nicht weiterverkaufen" und
  „Bestand verfolgen" — ohne das wirkt die gemeldete Menge nicht), der
  ausdrückliche Knopf „In Shopify anlegen" und der Status-Tag an der
  Bestellung (Einstellung, aus).
- **Wächter:** `tests/shopify-schreibzugriffe.test.ts` führt die
  Schreibzugriffe als geschlossene, begründete Liste — ein neuer Zugriff
  macht die Suite rot, bis er dort eingetragen ist.
- Doku: [module/integrationen.md](module/integrationen.md) (Produkt-Sync).

## 2026-11-30 — Abverkauf mit Rückblick: Verbrauch und Reichweite über Wochen und Monate

Der Abverkauf kannte nur den Release-Tag (15 Minuten bis heute). Für den
Einkauf fehlte die Antwort auf „wie viele Switches haben wir in den letzten
Monaten verbraucht, wie lange reicht der Bestand" — sie kam bisher nur per
Abfrage. Der Umsatzplan je Produkt beantwortet das nicht: sein Ist zählt
verkaufte Artikel, nicht die Teile der Stückliste.

- **Dasselbe Brett, längere Fenster:** 7 Tage, 4 Wochen, 2, 3, 6 Monate.
  Kein zweiter Bericht — dieselben Teile, dieselbe Reihenfolge („was zuerst
  ausgeht"), dieselbe Bestandszahl (`shop_frei()`).
- **Im Rückblick rechnet der Schnitt, nicht der Moment:** Tempo je Woche
  über die Tage des Fensters, Reichweite in Tagen/Wochen/Monaten; kritisch
  unter zwei, knapp unter acht Wochen (feste Werte, bis es gepflegte
  Lieferzeiten gibt).
- **Nachfrage bleibt „bestellt im Fenster"** (Bestelldatum), nicht „gebaut
  im Fenster": so passt sie zum freien Bestand, der ebenfalls mit der
  Bestellung sinkt, und Live und Rückblick zählen gleich.
- **Der Schnitt läuft nie über Tage ohne Daten:** reicht das Fenster vor die
  erste Bestellung in KRNL, wird ab dieser gerechnet und das Datum genannt.
  Sonst wäre der Verbrauch je Woche zu niedrig und die Reichweite zu lang.
- **Alt-Artikel zählen beim Teil mit derselben Artikelnummer mit** (Nummer
  im Feld oder vorn im Namen). Beim Umzug aus Odoo wurden Teile neu
  angelegt; ohne diese Regel fehlte der Verbrauch vor dem Wechsel (Silent
  Red: 2.411 von 6.728 Stück in zwei Monaten). Die Zeile kennzeichnet es.
- Nur lesend, keine Migration. Doku: [module/verkauf.md](module/verkauf.md)
  (Abverkauf, Rückblick); Tests: `tests/abverkauf.test.ts`,
  `tests/prozesse/abverkauf.test.ts`.

## 2026-11-30 — Montage-Zählliste: Strichliste zum Ausdrucken, gezählt nach Teilen

Die Montage baut Units vor und zählt auf Papier mit. Die Montage-Übersicht
zeigt die Mengen nur am Bildschirm; gebraucht wird eine Liste mit Soll und
Platz für Striche.

- **Zwei Listen auf einem Ausdruck** (`/fertigung/montage/zaehlliste`,
  Knopf in der Montage-Übersicht, DIN A4 quer): erst je Plate die Switches,
  dann die Units — PCB + Plate + Switches, getrennt nach mit und ohne Split
  Space. Jede Zeile: Name, Soll, dahinter Felder für je zehn Striche.
- **Gezählt werden die Teile aus dem Komponentenverbrauch der Aufträge**,
  nicht die Shop-Optionen. Die Optionen heißen je Produkt anders („Silent
  Red" / „Cherry MX2A - Silent Red" sind derselbe Switch), und „PC" ist bei
  der 1800 ein anderes Teil als bei der NATIVE 75 — nach Optionen gezählt
  stünde Gleiches getrennt und Verschiedenes zusammen. Die Rolle eines Teils
  kommt aus der Artikelnummer (`MP-`, `SW-`, `PCB-`), ersatzweise aus dem
  Namen; dieselbe Art Regel wie die Case-Farbe (2026-11-29). Split Space
  steht nur im Merkmal der Variante und kommt von dort.
- **Dieselbe Grundmenge wie das Brett** (bestätigt oder in Arbeit, Soll −
  gebaut, im Shop Angehaltenes nicht), aber ohne dessen Filter: der Ausdruck
  ist die ganze offene Menge, ein Zwischenstand zum Zeitpunkt des Drucks.
- **Nur lesend, keine Aktion, keine Migration.** Die Striche bleiben auf dem
  Papier; Wahrheit ist weiter die Fertigmeldung am Auftrag.
- Doku: [module/fertigung.md](module/fertigung.md) (Zählliste zum
  Ausdrucken); Tests: `tests/zaehlliste.test.ts`,
  `tests/prozesse/zaehlliste.test.ts`.

## 2026-11-30 — Umsatzplan je Produkt: Stück mal Preis statt einer Monatssumme

Der Umsatzplan war eine Summe je Monat und Szenario, vorgeschlagen aus dem
Vorjahresmonat. Der Umsatz hängt aber an wenigen Produkten — und am
wichtigsten gibt es kein Vorjahr. Geplant wird deshalb so, wie der Betreiber
denkt: Stück im Monat mal Preis, je Produkt.

- **Planprodukt = Name + Artikel + Nettopreis.** „Native 1800 HE" sind drei
  Artikel (Farben, Edition); geplant wird das Produkt, nicht die Farbe. Die
  Zuordnung liefert den Ist-Absatz und den Durchschnittspreis. Ein Artikel
  zählt in genau einem Planprodukt, sonst zählte sein Ist doppelt.
  Produktkategorien taugen dafür nicht — im Betrieb liegt alles in „Alle".
- **Die Annahme steht oben:** je Produkt Stück im Monat für Worst, Basis
  und Best, ein Knopf schreibt sie in alle Monate; darunter das gewählte
  Szenario Monat für Monat, jede Zelle überschreibbar. „Schnitt aus dem
  Ist" schlägt die Basis aus den vollen Monaten vor, Worst und Best über
  das Band der Stellschrauben.
- **Übriges Sortiment als Betrag:** ein Planprodukt der Art „pauschal" ist
  ein Nettobetrag je Monat — niemand plant Deskmats einzeln.
- **Ohne eigene Annahme gilt die Basis:** hat ein Planprodukt für Worst
  oder Best keine Menge, rechnet es dort mit seiner Basis. Sonst fehlte es
  in diesen Szenarien ganz — „Best" läge unter „Basis", sobald jemand nur
  die Basis pflegt.
- **Eine Wahrheit:** die Summe der Planprodukte wird je Monat und Szenario
  als Handwert in den Umsatzplan geschrieben (`umsatzplan_aus_produkten`).
  Die Prognose liest weiter nur den Umsatzplan; eine zweite Rechnung gibt es
  nicht. Monate ohne Produktmengen bleiben, wie sie sind; die
  Vorschlags-Automatik fasst Handwerte ohnehin nicht an.
- **Geplant wird ab dem laufenden Monat** — Vergangenes ist Ist.
- **Nicht gebaut:** Wareneinsatz je Produkt (die Prognose rechnet weiter
  mit einer Quote über alles); Abgleich der Planmengen mit dem Bestand.
- Umgesetzt in Migration 0151, `src/modules/finanzen/produktplan.ts`, den
  Aktionen `finanzen.planprodukt_*`; Doku: [prozesse.md](prozesse.md)
  (Umsatzplan je Produkt); Tests: `tests/produktplan.test.ts`,
  `tests/prozesse/produktplan.test.ts`.

## 2026-11-30 — Einkaufsplanung im Cashflow: Planbestellungen und EK-Preise je Stückliste

Der Betreiber will vor einer Bestellung sehen, was sie mit der Kasse macht
(„PCBs im Februar oder im März?"). Die Prognose kannte dafür nur bestätigte
Bestellungen und die pauschale Wareneinsatz-Quote; und die Teile der neuen
Stücklisten hatten keinen Einkaufspreis, den man Artikel für Artikel hätte
nachtragen müssen.

- **Planbestellung statt Bestellentwurf.** Eine Planbestellung ist ein
  Betrag mit Zahltag (optional Artikel × Menge × EK-Preis) — kein Beleg im
  Einkauf, kein Zulauf im Lager, nichts an den Shop. Entwürfe im Einkauf
  dafür zu nehmen hieße, zum Ausprobieren echte Belege zu erzeugen; und
  Entwürfe zählen seit 0123 bewusst nicht in die Prognose.
- **Ziehen und Ablegen auf der Cashflow-Seite.** Teile einer Stückliste
  (mit Stückzahl) oder ein freier Betrag werden in einen Monat bzw. eine
  Woche gezogen, dort verschoben oder entfernt. Für Tastatur und Touch gibt
  es dieselben Handgriffe ohne Ziehen („einplanen in", ◀ ▶).
- **Sie rechnet wie eine bestätigte Bestellung:** die Zahlung im Zahlmonat,
  ihr Wert im Deckungskonto. Der Wareneinkauf wird damit vorgezogen, nicht
  verdoppelt — am Ende des Zeitraums steht dieselbe Kasse, dazwischen fehlt
  das Geld. Das ist dieselbe Regel wie bei echten Bestellungen; eine eigene
  Rechenweise fürs Planspiel wäre eine zweite Wahrheit.
- **Die Wirkung ist sichtbar:** je Zeitraum der Endsaldo und „−X durch
  Planung", im Diagramm gestrichelt der Verlauf ohne Planbestellungen.
  Dafür rechnet `finanz_prognose_kern(…, p_mit_planung)` beide Fälle;
  `finanz_prognose` behält Signatur und Rückgabe und rechnet mit Planung —
  der Fremdkapitalbedarf zeigt also, was der Plan kostet.
- **EK-Preise je Stückliste:** alle Teile einer Stückliste in einer Liste,
  ein Preisfeld je Artikel, speichern in einem Zug; eine Preisliste lässt
  sich einfügen (Artikelnummer, Preis). Gesetzt wird der „Einkaufspreis
  (Standard)" — mit der bestehenden Folge aus 0088: vorhandener Bestand
  wird zum neuen Preis bewertet. Mengen bleiben, an den Shop geht nichts.
  Der Preis wird wie am Artikel auf den Cent geführt.
- **Nicht gebaut:** aus der Planbestellung eine echte Bestellung machen
  (Lieferant, Währung, Zahlplan gehören in den Einkauf); Planbestellungen
  je Szenario.
- Umgesetzt in Migration 0150, `src/modules/finanzen/einkaufsplanung.ts`,
  `ek-preise.ts`, den Aktionen `finanzen.planbestellung_*` und
  `produkte.ek_preise_setzen`; Doku: [prozesse.md](prozesse.md)
  (Einkaufsplanung im Cashflow); Tests: `tests/einkaufsplanung.test.ts`,
  `tests/prozesse/einkaufsplanung.test.ts`.

## 2026-11-30 — Finanz-Import: Grunddaten kommen Zeile für Zeile, nie im Stapel

Der Finanzbereich war leer: keine Konten, Verträge, Darlehen — die Prognose
rechnete mit Standardquoten. Die Zahlen lagen in einer Planungstabelle des
Betreibers, teils belegt, teils geschätzt, teils offen. Rund vierzig
Einträge von Hand anzulegen ist mühsam; sie ungesehen einzuspielen wäre
falsch, weil Schätzungen und Angaben nebeneinanderstehen.

- **Import mit Prüfung je Zeile** (Finanzen → Import): eine Importdatei
  hochladen, jede Zeile einzeln ansehen, ändern, übernehmen oder auslassen.
  Es gibt bewusst keinen Knopf „alles übernehmen".
- **Jede Zeile trägt ihre Herkunft** (Angabe, gerechnet, Schätzung, offen)
  mit Quelle und Hinweis. Eine offene Zeile ist die Frage an den Menschen:
  der Kontostand von heute wird in der Prüfliste eingetragen, nicht in der
  Datei.
- **Ein zweiter Eingang, keine zweite Logik:** die Aktion
  `finanzen.import_zeile_uebernehmen` legt über dieselben Funktionen an wie
  die Einzelseiten und läuft durch den Torwächter. Nur Administratoren —
  Darlehen und Stellschrauben sind es auf den Einzelseiten auch.
- **Doppelt geht nicht:** Verträge und Darlehen gibt es je Name einmal,
  Steuertermine je Art und Zeitraum; Konto, Planumsatz und Stellschraube
  überschreiben sich selbst. Die Sperre sitzt in der Aktion, nicht im
  Browser. Deshalb darf der Prüfstand im Browser liegen (kein Importbeleg,
  keine Migration): geht er verloren, zeigt die Liste trotzdem, was schon in
  KRNL steht, und bietet „Abhaken" an.
- **Laufendes Darlehen ohne Registereinträge:** Auszahlung und bisherige
  Raten eines Darlehens, das es schon gibt, liegen vor der Übernahme. Als
  Zahlungen gebucht, zählten sie ohne späteren Kontostands-Anker in den
  Kassenstand. Die alten Raten gelten deshalb nur als bezahlt; im Verlauf
  des Darlehens steht, warum das Register dazu schweigt.
- **„70.000" ist siebzigtausend:** Punkte in Dreiergruppen ohne Komma liest
  die Prüfmaske als Tausendertrenner. Die Rechenprobe unter den Feldern
  (Rate, Monatsbetrag, Brutto) macht einen Tippfehler sichtbar, bevor er
  übernommen wird.
- **Verworfen:** die Zahlen direkt in die Datenbank schreiben (am
  Torwächter vorbei, ohne Prüfung durch den Betreiber); die Excel-Tabelle
  selbst einlesen (frei gestaltete Blätter, jede Umstellung bräche den
  Import); ein Importbeleg mit eigener Tabelle (der Stand im Browser plus
  die Sperre in der Aktion leisten dasselbe ohne Schema).
- Umgesetzt in `src/modules/finanzen/import-format.ts` (Format, strenge
  Zeile), `import-abgleich.ts` (Vergleich mit dem Bestand, Rechenprobe),
  `src/modules/prozesse/registry/finanzen-import-ausfuehren.ts`; Doku:
  [prozesse.md](prozesse.md) (Finanz-Import), Beispiel
  `docs/vorlagen/finanzimport-beispiel.json`; Tests:
  `tests/finanz-import.test.ts`, `tests/prozesse/finanz-import.test.ts`.

## 2026-11-29 — Halt im Shop sperrt auch die Fertigung

Revidiert einen Punkt des Eintrags vom 2026-11-24 („Fulfillment-Halt"):
dort sperrte der Halt nur den Versand, „Reservierung und Fertigung laufen
weiter". In der Praxis wird eine Bestellung im Shop angehalten, solange
eine Supportanfrage offen ist — der Kunde will womöglich etwas anderes.
Gebaut würde dann das Falsche.

- **Die Fertigung ruht, solange der Shop hält.** Gesetzt und aufgehoben
  wird weiter nur in Shopify; die Reservierung läuft weiter.
- **Sofort statt erst beim Scan:** Halt und Freigabe hängen einen Vermerk
  an jeden offenen Fertigungsauftrag und melden es dem Team.
- **Gesperrt:** Scan des Fertigungsetiketts (nennt Halt, Grund, Notiz),
  „Fertigung starten"; Stapel-Start und Druck lassen Angehaltenes aus und
  sagen es. Liste und Auftrag zeigen den Halt, die Montage-Übersicht zählt
  Angehaltenes nicht mit und nennt die Stückzahl daneben.
- **Nicht gesperrt:** die Fertigmeldung am Auftrag selbst — ein Stück, das
  beim Halt schon gebaut war, lässt sich verbuchen; versendet wird es
  ohnehin erst nach der Freigabe.
- Umgesetzt in `src/modules/fertigung/bestellaenderung.ts` (eine Regel für
  alle Stellen); Doku: [module/integrationen.md](module/integrationen.md)
  (Fulfillment-Halt); Test: `tests/prozesse/bestellaenderung-fertigung.test.ts`.

## 2026-11-29 — Fertigungszettel auf DIN A4 sieht aus wie das große Etikett

Der A4-Fertigungszettel trug Kopf, drei Barcodes und die ganze Stückliste
zum Abhaken — in der Werkstatt zu überladen. Das große Etikett vom selben
Tag (Kacheln für Gehäuse, Plate, Switches, Keycaps; Barcode Fertigung oben,
Versand unten) liest sich auf einen Blick.

- **Ein Zettel, zwei Größen:** „Zettel drucken" (Druckart Fertigungszettel,
  A4) rendert denselben Zettel wie das große Etikett, auf DIN A4 gezogen
  (Maßstab 1,95; die Obergrenze des Maßstabs steigt dafür von 1,3 auf 2).
  Eine Datenquelle, ein Renderer (`src/modules/druck/etiketten.ts`,
  `etikett-pdf.ts`).
- **Browser-Weg:** `/api/etikett/fertigung?ids=…&a4=1`; die alten Adressen
  `/fertigung/<id>/druck` und `/fertigung/druck?ids=…` leiten dorthin.
- **Entfallen:** die alte A4-Seite samt HTML-Druckansicht
  (`zettel-daten.ts`, `zettel-pdf.tsx`, `zettel-ansicht.tsx`) — damit auch
  die Stückliste zum Abhaken und der Artikel-Code des Erzeugnisses auf dem
  Zettel. Die Komponenten stehen am Fertigungsauftrag; der Artikel wird am
  Packtisch vom Packzettel gegengescannt (so arbeitet die Werkstatt seit
  dem Etikett ohnehin).
- Doku: [module/fertigung.md](module/fertigung.md) (Drucken); Tests:
  `tests/etiketten.test.ts`, `tests/prozesse/etiketten.test.ts`.

## 2026-11-29 — Montage-Übersicht: Case-Farbe und Keycaps als klickbare Filter

Nach dem Verkaufsstart baut die Werkstatt nach Farbe und Keycaps vor — die
Übersicht kannte nur Typ, Plate und Switch.

- **Case-Farbe aus der Stückliste**, nicht aus dem Produktnamen: das
  Gehäuse-Teil des Fertigungsauftrags (dieselbe Regel wie auf dem
  Fertigungszettel) wird zum Merkmal `Case`. So stimmt die Farbe auch bei
  Editionen, deren Name sie nicht nennt („Founders Edition" → Blue).
- **Filter statt immer tieferer Baum:** oben klickbare Chips je Gruppe
  (Typ, Case, Plate, Switches, Keycaps — jedes Merkmal der offenen
  Aufträge). Der Baum bleibt bei der eingestellten Gruppierung und rechnet
  aus dem gefilterten Rest. Wer Keycaps oder Case als Ebene will, trägt sie
  in der Gruppierung ein.
- **Gefiltert wird im Brett**, aus den mitgelieferten Zeilen und mit
  denselben reinen Funktionen wie auf dem Server — kein zweiter Abruf, der
  Live-Takt bleibt. Die Auswahl liegt im Browser des Geräts.
- Doku: [module/fertigung.md](module/fertigung.md) (Montage-Übersicht);
  Tests: `tests/montage.test.ts`, `tests/prozesse/montage.test.ts`.

## 2026-11-29 — Bestellung nach dem Druck geändert: die Fertigung erfährt es sofort und beim Scan

Am Verkaufsstart werden Fertigungsetiketten im Stapel gedruckt. Ändert ein
Kunde danach seine Bestellung oder storniert er, legte KRNL zwar den
richtigen Fertigungsauftrag an und hielt den Versand zurück — aber niemand
erfuhr es: der Scan des alten Etiketts meldete nur „bereits abgeschlossen",
ein schon begonnener Auftrag ließ sich ohne Hinweis fertig melden, und der
Packtisch sagte „wartet auf die Fertigung", nicht warum.

- **Eine Regel, vier Stellen:** „hinfällig" ist ein Fertigungsauftrag, dessen
  Bestellung storniert ist oder seine Ausführung nicht mehr enthält
  (`src/modules/fertigung/bestellaenderung.ts`). Der Scan des alten Etiketts
  sagt „geändert — NICHT bauen, stattdessen MO …"; die Auftragsseite zeigt
  es rot; die Fertigmeldung bleibt möglich (gebaut ist gebaut), warnt aber;
  der Packtisch nennt Grund und hinfällige Ausführung.
- **Sofort statt erst beim Scan:** Änderung und Storno hängen einen Vermerk
  an den alten Fertigungsauftrag und melden es dem Team (Telegram, Schalter
  „Überverkauf").
- **Aus dem Ist-Stand gerechnet**, kein gemerktes Kennzeichen — was sich aus
  den Belegen ergibt, kann nicht veralten. Ob ein Etikett wirklich gedruckt
  war, wird bewusst nicht geprüft: im Zweifel eine Meldung zu viel.
- **Nummerierte Auflage bleibt fest:** tauscht eine Änderung die Ausführung
  innerhalb derselben Auflage, wandert die Nummer mit auf die neue Zeile.
  Vorher wurde sie frei und die Bestellung bekam die kleinste freie Nummer —
  war gerade eine niedrigere durch ein Storno frei, wechselte ihre Nummer.
- **Nicht geändert:** der Abgleich selbst. Ein vor der Änderung begonnener
  Fertigungsauftrag bleibt bestehen (er ist jetzt als hinfällig erkennbar).
- Doku: [module/fertigung.md](module/fertigung.md); Test:
  `tests/prozesse/bestellaenderung-fertigung.test.ts`.

## 2026-11-29 — Werker-Sicht: Lager- und Fertigungsmitarbeiter sehen nur ihre Arbeitslisten

Lager- und Fertigungsmitarbeiter sahen bisher ihren ganzen Bereich samt
Stammdaten: Stücklisten, Arbeitsplätze, Bestand, Bewertung, Beschaffung,
Lose, Inventur, dazu Produkte (lesend), die Ticketliste und die
Reparaturanfragen — und auf Belegen Kosten. Gewollt ist: sie arbeiten
Belege ab und sehen keine Stammdaten, keine Kennzahlen, keine Kosten,
keine Umsätze.

- **Feine Bereiche in der Rollenmatrix** statt Sonderregeln je Seite:
  `stuecklisten`, `bestand`, `tickets`, `vorgaenge`, `kosten` — nur
  Administrator und Büro haben sie. Die Produkte sehen Lager und Fertigung
  nicht mehr. Eine Matrix speist Seiten-Schranke, Menü, Befehlsfeld,
  Übersicht, Suche und Scan-Feld.
- **Es bleibt:** Fertigungsaufträge, Montage-Übersicht, Scannen, Versand,
  Kommissionieren, Retouren, Reparaturen, Transfers, Zulauf, Aufgaben,
  Zeiterfassung, „Fehler melden" (ohne Ticketliste).
- **Aktionen folgen der Sicht:** wer eine Seite nicht sieht, führt deren
  Aktionen nicht aus. Der Name einer Aktion bleibt an ihrem Bereich
  (Namensschema, Prozessbezug) — die Registry bekommt dafür das Feld
  `verlangt` (zusätzlicher feiner Bereich), der Torwächter prüft beides.
  Geschlossene Liste im Wächter-Test.
- **Kosten ausgeblendet** auf den Seiten, die bleiben (Lohn- und
  Herstellkosten, Nebenkosten des Wareneingangs, Shop-Betrag der Retoure,
  Versicherungswert); Namen von Artikeln, Kontakten, Losen und Anfragen
  bleiben lesbar, sind aber kein Link mehr auf gesperrte Seiten.
- **Folge:** Reparaturanfragen nimmt das Büro an — das revidiert den Stand
  aus „Reparatur end-to-end", nach dem auch Lager und Fertigung annehmen
  durften; eine Anfragenummer auf einem Karton öffnet für Lager und
  Fertigung nichts mehr. „Ausschuss
  buchen" bleibt bewusst beim Lager (kein Blick auf Bestände nötig).
- Doku: [prozesse.md](prozesse.md) (Abschnitt „Werker-Sicht"); Wächter:
  `tests/werker-sicht.test.ts`, `tests/prozesse/werker-sicht.test.ts`.

## 2026-11-29 — Artikelbild auch auf Produkt- und Variantenseite, im ERP immer klein

Ergänzung zum Eintrag „Artikelbilder" vom selben Tag: das Bild soll auch am
Artikel selbst zu sehen sein — ohne dass Bilder eine Seite bremsen.

- **Produktseite:** Bild neben dem Namen (56 px, das erste Bild der
  Varianten) und in der Variantenliste (36 px je Zeile).
  **Variantenseite:** Bild neben dem Namen (72 px).
- **Eine Bausteinregel für alle Masken** (`ArtikelBild`,
  src/components/artikel-bild.tsx): verlangt wird immer nur die kleine
  Fassung in doppelter Anzeigegröße (`bildKlein`), mit fester Breite und
  Höhe (kein Springen der Seite) und geladen erst, wenn das Bild sichtbar
  wird. Packtisch (192 statt 320) und Druckansicht des Packzettels (96
  statt 200) verlangen entsprechend weniger.
- **Ohne Bild** bleibt jede Stelle, wie sie war.
- Doku: [module/versand.md](module/versand.md) (Abschnitt „Artikelbilder").

## 2026-11-29 — Peak-Modus: der Produktabgleich bei „Produkt geändert" ruht

Prüfung der Shop-Abruflimits vor dem Verkaufsstart (Shopify-Tarif Basic:
100 Punkte je Sekunde). Bestandsmeldungen sind unkritisch — ein Aufruf
kostet 10 Punkte, egal wie viele Angebote er trägt. Eng wird das Lesen je
Bestellung: die letzten 20 echten Bestellungen lösten je rund 8 Shop-Abrufe
aus, etwa die Hälfte der Kosten davon für den Produktabgleich — der Shop
meldet bei jedem Verkauf „Produkt geändert", und KRNL holte daraufhin das
ganze Produkt mit allen Varianten.

- **Im Peak ruht dieser Abgleich:** `products/update` wird im Fenster ohne
  Shop-Abruf als übersprungen abgeschlossen. Das Kontingent bleibt für
  Bestellabruf und Sperre knapper Varianten; geschätzt hält der Shop-Weg
  damit etwa doppelt so viele Bestellungen je Minute aus, bevor der Shop
  drosselt.
- **Nicht zurückgestellt, sondern übersprungen:** ein Rückstau offener
  Meldungen würde den Wächter mitten im Ansturm auslösen und nach dem Peak
  hunderte Abrufe auf einmal kosten. Die nächste Produktmeldung nach dem
  Peak gleicht das Produkt wieder ab; neue Produkte (`products/create`)
  werden auch im Peak angelegt.
- **Sicher bei Störung:** lässt sich der Peak-Zustand nicht lesen, gilt
  „kein Peak" — der Abgleich läuft dann wie bisher.
- Umgesetzt in `processPendingWebhooks` (src/modules/integrationen/import.ts),
  Test in tests/prozesse/peak-modus.test.ts, Doku:
  [module/integrationen.md](module/integrationen.md) (Abschnitt „Peak-Modus").

## 2026-11-29 — Artikelbilder: ein Bild je Shop-Artikel am Packtisch und auf dem Packzettel

Beim Packen soll auf einen Blick zu sehen sein, was ins Paket gehört — im
Text unterscheiden sich ein grünes und ein schwarzes Gehäuse nur in einem
Wort. KRNL kannte bisher keine Bilder.

- **Gespeichert wird nur die Adresse** (`product_variants.bild_url`,
  Migration 0149), nicht das Bild: das Bild der Shop-Variante, sonst das
  Titelbild ihres Shop-Produkts. Das Bild liegt beim Shop (CDN), KRNL
  verlangt es dort in kleiner Auflösung (`bildKlein`).
- **Ein eigener Abruf per Knopf** (Integrationen → „Produktbilder aus
  Shopify holen", Aktion `integrationen.produktbilder_holen`): liest im
  Shop, schreibt nur das Bildfeld. **Bewusst nicht** im laufenden
  Produktabgleich — ein Fehler hier kostet nur Bilder, nie Produkte,
  Bestellungen oder Bestände. Liefert der Shop gerade kein Bild, bleibt ein
  früher gelesenes stehen. Im Peak gesperrt.
- **Packtisch:** jede Position zeigt ihr Bild (96 px, in Farbe). Ohne Bild
  bleibt die Zeile, wie sie war.
- **Packzettel** (PDF und Druckansicht): kleines Bild vor dem Artikelnamen.
  Das PDF lädt die Bilder beim Drucken mit Zeitlimit (3 s), Größenlimit und
  nur JPEG/PNG — lädt eines nicht, druckt der Zettel ohne dieses Bild statt
  gar nicht (`bild-laden.ts`).
- **Grenzen:** ein Bild gibt es nur für Artikel, die im Shop stehen;
  Bauteile ohne Shop-Eintrag bleiben ohne. Aktualisiert wird per Knopf, noch
  nicht von selbst (ein späterer Schritt: mit dem Produktabgleich oder
  täglich).

Doku: [module/versand.md](module/versand.md) „Artikelbilder".
Tests: `tests/artikelbild.test.ts`, `tests/prozesse/artikelbilder.test.ts`.

## 2026-11-29 — Fertigungszettel auf dem Etikettendrucker: großes Fertigungsetikett mit Kacheln

Für die Fertigung der 1800er soll der Zettel am Arbeitsplatz aus dem
Etikettendrucker kommen (Brother QL-1110, 103 × 164 bzw. 102 × 152 mm) und
auf einen Blick zeigen, was zu bauen ist — nicht die ganze Stückliste,
sondern die Variante.

- **Kein neuer Druckweg:** das bestehende Fertigungsetikett druckt ab
  90 × 130 mm Etikettengröße (`istZettelFormat`) als Fertigungszettel.
  Kleinere Etiketten bleiben beim kompakten Etikett. Wer den großen
  Etikettendrucker schon für „Fertigungsetikett" eingetragen hat, bekommt
  den Zettel ohne Umstellung. Keine Migration.
- **Aufbau (Entwurf B, vom Betreiber gewählt):** Barcode der Fertigung
  ganz oben, Barcode des Versands ganz unten — bewusst weit auseinander,
  zwei Codes nebeneinander liest der Scanner falsch. Dazwischen Modell und
  Ausführung, die Auflagen-Nummer groß (nur bei nummerierten Auflagen —
  normale Tastaturen haben keine Nummer und kein Nummernfeld), bis zu vier
  Kacheln zum Abhaken (Gehäuse, dann je Varianten-Merkmal eine: Plate,
  Switches, Keycaps) mit großem Kurzcode und Klartext, der Hinweis zum
  Auftrag, weitere Artikel derselben Bestellung, „Gebaut von / Geprüft von".
- **Kurzcodes = Artikelnummer:** `merkmalKurzcode` nutzt dieselben Kürzel
  wie die Artikelnummer der Tastatur (JGA, FSP, FO …; Plate ausgeschrieben
  FR4/PC), Unbekanntes wird abgekürzt. Das Gehäuse kommt aus dem
  Gehäuse-Teil der Stückliste (Artikelnummer `CS-…` oder „Case" im Namen),
  sonst aus der Farbe im Produktnamen.
- **Generisch, nicht nur für Tastaturen:** die Kacheln sind die Merkmale der
  Variante — ein Artikel ohne Merkmale bekommt einen Zettel ohne Kacheln.
- **Noch nicht dabei:** Sonderwünsche aus Shopify (Bestellnotiz,
  Zusatzfelder der Position) — KRNL übernimmt sie beim Import bisher nicht.
  Der Zettel zeigt den Hinweis am KRNL-Auftrag und am Fertigungsauftrag.
- Vorschau im Browser: `/api/etikett/fertigung?ids=…&zettel=1`.

Doku: [module/fertigung.md](module/fertigung.md) „Fertigungszettel".
Tests: `tests/etiketten.test.ts`, `tests/prozesse/etiketten.test.ts`.

## 2026-11-29 — Peak-Modus: geplantes Zeitfenster mit Vorab-Check, Vorrang für den Shop-Weg

Zum Start der 1800er die Frage: Kann im Peak etwas hängen bleiben, und was
schützt den Weg Bestellung → Reservierung → Sperre → Bestandsmeldung vor
Nebenarbeit? Gemessen ist die Last klein (Abverkaufs-Seite rund 30 ms,
Kopfzeile jeder Seite rund 40 ms, 10 von 120 Datenbankverbindungen) — der
Peak-Modus ist deshalb kein Performance-Trick, sondern ein Betriebszustand:
einmal vorher alles prüfen, dann im Fenster nichts Unnötiges tun.

- **Ein Zeitfenster, kein Schalter.** `settings.peak = { von, bis, … }`; ob
  Peak ist, folgt aus der Uhr der Datenbank. Höchstens 12 Stunden, das Fenster
  endet von selbst — ein vergessener Peak blockiert nichts dauerhaft. Planen
  für später geht („Peak ab 16:00"), Beenden jederzeit (das Fenster wird
  gekürzt, nicht gelöscht).
- **Vorab-Check mit Ampel** (`peak-check.ts`, 13 Punkte, je 8 s Zeitlimit):
  Datenbank, Shopify-Verbindung, Schreibmodus, Webhooks des Shops, Eingang,
  Warteschlange, Zeitplaner, Bestandsabgleich, Sperre, Abweichungen
  Shop/KRNL, DHL, Druck, Telegram. **Rot** = der Shop-Weg selbst ist
  gefährdet (kein Schreibmodus, Bestell-Webhooks fehlen, Minutentakt steht,
  Angebote im Shop kaufbar, obwohl KRNL 0 meldet) — dann wird der Peak nicht
  aktiv, außer mit ausdrücklichem „trotzdem". **Gelb** = Hinweise, Start
  erlaubt. Bei geplantem Fenster läuft der Check zum Beginn noch einmal und
  meldet sein Ergebnis per Telegram (`peak-start.ts`).
- **Vorrang in der Warteschlange, immer:** Shop-Aufgaben (Bestand melden,
  Bestellung nachziehen, Fulfillment) laufen vor allen anderen — bisher ging
  es nur nach Alter. Jeder Job muss sich im Katalog entscheiden (`peak:
  'vorrang' | 'weiter' | 'pause'`, Pflichtfeld).
- **Im Fenster ruht:** Postfach-Abgleich, KI-Spur und Sendungsverfolgung
  (geplante Aufgaben) sowie alle Jobs mit `peak: 'pause'` (Importe,
  Daten-TÜV, Kurse, Tagesberichte). Alles holt von selbst nach.
- **Im Fenster gesperrt** (`imPeak: 'gesperrt'` an der Aktion, geprüft im
  Torwächter): Historien-Import, Odoo-Übernahmen, Preise nachziehen,
  Postfach- und Versandabgleich von Hand, Demodaten, Betriebsdaten
  löschen, Werkszustand; dazu der KI-Chat. **Nicht** gesperrt ist das
  Anpassen eines einzelnen Bestands (Produktseite, Inventur, Wareneingang,
  Ausschuss): ist ein Teil knapper als gedacht, ist die Bestandskorrektur
  der Weg, den Verkauf zu bremsen. Gesperrt sind nur Massenänderungen —
  die Odoo-Übernahmen und eine Sprach-Sammlung mit mehreren Buchungen. Kennzahlen und der
  vollständige Bestandsabgleich laden nur mit bewusstem „trotzdem laden".
- **Bewusst NICHT angefasst:** die Sicherheitsnetze (Nachholer jede Minute,
  Abgleich mit dem Shop und Shop-Stand-Abruf alle 15 Minuten, Dienste-Wächter),
  Verkauf, Versand, Fertigung, Shop-Verfügbarkeit, Not-Aus, „Verkauf
  stoppen", „Shop-Stand lesen". Der Shop-Stand-Abruf kostet Shop-Abrufe,
  entdeckt aber als Einziger, wenn Buch und Shop auseinanderlaufen — Netz
  vor Ersparnis.
- **Herzschlag des Zeitplaners:** jede geplante Aufgabe meldet ihren Lauf
  (`shopify_sync_state`, Schlüssel `cron:<aufgabe>`); der Check sieht daran,
  ob der Minutentakt läuft.
- **Bedienung:** Knopf „Peak" oben rechts (nur Administratoren; alle anderen
  sehen den Zustand), drei Registry-Aktionen `einstellungen.peak_starten`,
  `…peak_pruefen`, `…peak_beenden`. Keine Migration.

Grenze: Der Peak-Modus schützt vor Nebenlast und Fehlbedienung, nicht vor
einem Ausfall von KRNL selbst — dann verkauft der Shop bei „feste Menge"
weiter (Notfall: die Produkte im Shop auf Entwurf setzen).

- **Peak-Probe als Wächter** (`npm run test:peak`, Teil von `npm run
  check`): die Prozess-Tests laufen ein zweites Mal in einem aktiven
  Peak-Fenster (`PEAK_IM_TEST=1`). Bestellimport, Reservierung, Sperre bei
  fester Menge, Storno, Versand, Etiketten, Fertigung und „Verkauf
  starten/stoppen" müssen im Peak genauso grün sein. Ausgenommen sind nur
  die Dateien, die bewusst Ruhendes oder Gesperrtes prüfen
  (`scripts/peak-probe.mjs`, jede mit Grund); neue Testdateien laufen
  automatisch mit. Beim ersten Lauf fiel genau so eine falsche Sperre auf
  (Inventur buchen).

Doku: [module/integrationen.md](module/integrationen.md) „Peak-Modus".
Tests: `tests/peak-modus.test.ts`, `tests/prozesse/peak-modus.test.ts`,
`npm run test:peak`.

## 2026-11-28 — Artikelnummern für die 1800er und drei Zubehörartikel gesetzt

Die sechs NATIVE-1800-Tastaturen (144 Varianten) und drei Zubehörartikel
hatten keine Artikelnummer — ohne Nummer druckt der Packzettel keinen
Barcode, und der Versand lässt sich nicht scannen.

- **Tastaturen nach dem Muster, das KRNL selbst vorschlägt**
  (`artikelnummerVorschlaege`): `KB-HE-1800-GRE-FR-JGA-FO-0001` =
  Tastatur, HE/MX, Modell, Gehäusefarbe (GRE, BLK, FE = Founders), Plate
  (FR, PC), Switch, Keycaps (S, SSP, FO, FND, FSP), Laufnummer.
- **Zubehör von Hand:** `KC-MM-N75-001` (Meinungsmache-Keycaps),
  `KC-GAM-N75-001` (Gottlos auf Mutter), `STB-DR-V2-001` (Durock V2).
- **Fehler im Vorschlag behoben:** bei Tastaturen las die Farbsuche die
  Farbe im Switch-Namen („Clicky Blue", „Linear Yellow") als Gehäusefarbe.
  Solche Switch-Namen werden vor der Farbsuche herausgenommen
  (`SWITCH_FARBNAMEN`); `tests/artikelnummer.test.ts` hält das fest.
- **Geschrieben wurde nur das Feld Artikelnummer**, direkt in der
  Datenbank auf Anweisung (mit Protokolleintrag am Produkt). An Shopify
  ging dabei nichts: die Produkt-Übertragung (`shopify_product_push`) läuft
  nur beim Speichern über die Maske, überträgt nie Bestand — und der Shop
  lehnt sie derzeit ab, weil die App kein Schreibrecht auf Produkte hat.

## 2026-11-28 — Zahlstatus folgt dem Shop auch am stornierten Auftrag

Erste Testbestellung nach dem Scharfschalten (#42850). Der Betreiber:
„Refund kam in KRNL nicht an. Cancel order direkt."

Was die Ereignisse zeigen: Die Erstattung (6,99 €, nur Geld, keine Artikel)
stand bei Shopify auf „ausstehend" — Shopify meldete die Bestellung weiter
als „bezahlt", KRNL hatte nichts zu tun. Das Storno eine Minute später kam
nach 3 Sekunden an (Auftrag, Lieferung und Fertigung storniert). Sobald die
Erstattung durch ist, meldet Shopify „erstattet" — und genau das hätte KRNL
am schon stornierten Auftrag nicht mehr übernommen: der Zweig „war bereits
storniert" kehrte zurück, ohne den Zahlstatus zu schreiben.

- **Der Zahlstatus wird auch am beendeten Auftrag nachgeführt**
  (`importShopifyOrder`): ein stornierter Auftrag zeigt „erstattet", sobald
  der Shop es meldet.
- **Unverändert:** Eine Erstattung ohne Artikel, die im Shop noch nicht als
  „erstattet" gilt, ändert in KRNL nichts — maßgeblich bleibt der Status,
  den Shopify für die Bestellung führt. Eine ausstehende Erstattung
  gesondert anzuzeigen ist nicht gebaut.

Gemessen an dieser Bestellung: Kauf → erstes Ereignis bei KRNL 2,5 s;
danach Auftrag angelegt, bestätigt und reserviert in 0,4 s. Der volle
Abgleich brauchte 3,4 s (388 Angebote) — auf ihn wartet der Stopp seit dem
Schnellstopp nicht mehr.

Nachweis: `tests/prozesse/release-schutz.test.ts` („Storno und
Erstattung").

## 2026-11-28 — Bestandsliste: was es im Shop nicht mehr gibt, ist keine Abweichung

Am Abend des Scharfschaltens (Shopify seit 19:26 Uhr auf „schreiben", 388
Varianten gemeldet) zwei Funde zu Angeboten, die im Shop gelöscht wurden,
in KRNL aber noch verknüpft waren:

- Die zehn Zweitangebote „Black Week Editions" kamen beim Lesen des
  Shop-Stands seit Stunden nicht mehr vor, standen in der Liste aber mit
  ihrer alten Menge als „ginge aus dem Verkauf".
- Der Artikel „Cherry MX2A Silent Red" war noch mit einer gelöschten
  Shop-Variante verknüpft: Shopify lehnte seine Menge ab („inventory item
  could not be found"), und der Abgleich-Job endete deshalb jede Minute als
  fehlgeschlagen — alle anderen Mengen gingen trotzdem durch.

Entschieden:

- **Die Liste führt solche Angebote als „Im Shop nicht mehr gefunden"**
  (eigener Abschnitt, keine Abweichung): ein Angebot gilt so, wenn es
  40 Minuten länger nicht gelesen wurde als der jüngste Shop-Stand — der
  wird viertelstündlich komplett gelesen (`bestandsliste.ts`).
- **Betrieb:** die tote Verknüpfung des Silent Red auf Meldung des
  Betreibers direkt in der Datenbank gelöst (Ereignisleiste am Artikel);
  Bestand und Stücklisten unberührt.
- **Offen:** Der Abgleich sollte eine im Shop gelöschte Variante selbst
  erkennen und überspringen, statt als Ganzes fehlzuschlagen. Bis dahin
  zeigt die Liste, welche Verknüpfung tot ist.

Nachweis: `tests/bestandsliste.test.ts`.

## 2026-11-28 — Bestandsliste nach Shop-Status gruppiert; Entwürfe sind nie eine Abweichung

Ergänzt den Eintrag „Bestandsabgleich als vollständige Liste" vom selben
Tag. Der Betreiber nach dem ersten Blick: „Wenn in Shopify was auf Draft
steht, ist es nicht ‚ginge aus dem Verkauf'. Hinweis active, draft, link
access fehlt. Gruppieren bitte."

- **Ursache:** Für Zweitangebote (z. B. die alten „Black Week Editions")
  merkte sich KRNL den Status des Shop-Produkts nicht. Ohne Status galten
  sie als sichtbar — ein Entwurf mit Menge im Shop und 0 von KRNL stand als
  „ginge aus dem Verkauf".
- **Migration 0148:** `shopify_zweitangebote.shop_status`, gefüllt beim
  Lesen des Shop-Stands (viertelstündlich und von Hand), wie bei den
  verknüpften Varianten.
- **Die Liste ist nach dem Status gruppiert:** Aktiv, Nur per Link, Entwurf,
  Archiviert, „Status noch nicht gelesen" — mit Schild und einem Satz, was
  der Status für Kunden bedeutet. Entwürfe und Archiviertes zählen nie als
  Abweichung. Die Beschriftungen stehen in `LABELS.shop_produkt`.

Doku: [module/integrationen.md](module/integrationen.md).

## 2026-11-28 — „Für den Shop sperren" warnt sichtbar: die Tastaturen mit dem Teil sind auch weg

Der Betreiber, nachdem der Unterschied zu „Nicht einzeln verkaufen" erklärt
war: „Für den Shop sperren — Warnhinweis (Parent-Artikel auch weg)." Die
Folge stand bisher nur im Hilfetext bzw. im Tooltip; wer die 90er-Packung
eines Switches aus dem Shop nehmen will und „sperren" anhakt, nimmt damit
jede Tastatur mit diesem Switch aus dem Verkauf.

- An beiden Stellen, an denen die Sperre gesetzt wird (Karte
  „Shop-Verfügbarkeit" am Artikel, Zeile in Verkauf → Shop-Verfügbarkeit →
  „Teile und Artikel"), steht ein sichtbarer Hinweis in Warnfarbe mit der
  Zahl der betroffenen Shop-Tastaturen — und am Artikel der Verweis auf
  „Nicht einzeln verkaufen", wenn nur der Einzelartikel gemeint ist.
- Keine Rückfrage beim Speichern: dasselbe Formular speichert auch Schwelle,
  Rückhalt und Höchstmenge, und der Knopf „Ausverkauft setzen" im Abverkauf
  nutzt die Sperre mit Absicht.

Doku: [module/integrationen.md](module/integrationen.md).

## 2026-11-28 — Bestandsabgleich als vollständige Liste: jede Shop-Variante mit KRNL-Meldung und Shop-Stand

Der Betreiber am Abend vor dem Scharfschalten: „Die Liste unter
Integrationen, Bestandsabgleich mit Shopify, hätte ich gerne komplett vor
mir liegen, damit ich sehe, was wir mit allen Produkten melden würden und
was in Shopify steht." Ziel: der Shop soll nach dem Scharfschalten aussehen
wie jetzt, dazu kommen nur die neuen Tastaturen.

Die Karte auf der Integrationen-Seite zeigte nur Abweichungen (höchstens
50, ohne Produktnamen und ohne Grund), die Shop-Verfügbarkeit ist nach
Artikeln und Teilen gegliedert — keine von beiden ist die eine Liste zum
Durchgehen.

- **Neue Seite `/integrationen/bestandsabgleich`**, verlinkt aus der Karte
  und aus der Shop-Verfügbarkeit: alle verknüpften Varianten und
  Zweitangebote, gruppiert nach Produkt, mit „Shop zeigt", „KRNL meldet",
  Vergleich und Grund. Filter: alle, nur Abweichungen, nur Kaufbares; Suche.
- **Der Vergleich fragt, was sich für Kunden ändert**, nicht ob zwei Zahlen
  gleich sind: „ginge aus dem Verkauf", „ginge in den Verkauf", „andere
  Menge" (nur Lagerartikel), „gleich", „im Shop nicht sichtbar". Bei
  Tastaturen zählt nur kaufbar oder nicht — 999 gegen 98 ist keine
  Abweichung. Ein Angebot, das der Shop ohne Bestand weiterverkauft, geht
  durch eine 0 von KRNL nicht aus dem Verkauf.
- Nur lesend, dieselben Zahlen wie der Abgleich (`kontingent`, sonst
  `shopify_soll_menge`). Statt eines Schalters „nur ein Projekt melden"
  (verworfen, Eintrag „Schnellstopp") werden die Abweichungen anhand dieser
  Liste einzeln behoben.

Nachweis: `tests/bestandsliste.test.ts`. Doku:
[module/integrationen.md](module/integrationen.md) „Bestandsabgleich".

## 2026-11-28 — Versandabsender: auf dem Label steht das Lager, nicht der Firmensitz

Der Betreiber nach dem ersten Test-Label: „In KRNL muss ich eine
Rücksendeadresse eintragen, denn auf dem Label steht der Firmensitz, nicht
die Adresse der Halle."

Der Absender kam aus `settings.company` — derselben Anschrift, die auf
Rechnungen und Angeboten stehen muss. Sie umzuschreiben hätte die Belege
verfälscht.

- **Eigener Versandabsender in den Firmendaten** (`versand_name`,
  `versand_street`, `versand_house`, `versand_zip`, `versand_city`; Aktion
  `einstellungen.firma_speichern`, Einstellungen → Firma). Leer = Firmensitz.
- **Gilt, sobald Straße, PLZ und Ort gesetzt sind** — eine halbe Adresse
  wird nie mit dem Firmensitz gemischt (`modules/versand/absender.ts`).
  Land, Telefon und E-Mail bleiben die der Firma; der Name auf dem Label
  ist frei, sonst der Firmenname.
- **Nur Versandlabels.** Belege zeigen weiter den Firmensitz. Retourenlabels
  haben ihr Ziel bei DHL (Retourenempfänger im Geschäftskundenportal) — das
  muss der Betreiber dort auf die Halle stellen.

Nachweis: `tests/versand-absender.test.ts`. Doku:
[module/versand.md](module/versand.md).

## 2026-11-28 — Shop-Formulare: eigenes Grundkleid, weil der Shop das Theme gewechselt hat

Revidiert die Regel vom 2026-10-01 („im Kleid des Themes, kein eigenes
CSS außer Layout-Rückfällen") in einem Punkt.

Der Betreiber mit einem Bildschirmfoto des Reparaturformulars im Shop: „Und
was ist hier passiert?" — die Seite ohne Rand, rohe weiße Felder, das Label
hinter dem Feld. An KRNL hatte sich nichts geändert: der Shop läuft seit dem
Rebranding auf dem Theme „Impact" (aus der Seite gelesen:
`Anvil_rebranding_theme_prod`, Schema Impact 7.2.0). Das Formular trägt die
Klassen des Dawn-Kontaktformulars; die gibt es in Impact nicht, und
`section-contact-form.css` liefert dort 404. Das Retourenportal nutzt
dieselben Bausteine und war genauso betroffen.

- **Die Formulare bringen ein eigenes Grundkleid mit** (`GRUNDKLEID` in
  `modules/reparatur/shop-seiten.ts`): mittige Spalte, Label über dem Feld,
  Felder mit Rahmen und Innenabstand, Fehlermeldung unter ihrem Feld.
- **Weiter keine festen Farben oder Schriften** — die Seite erbt vom Theme
  (`inherit`, `currentColor`, `transparent`, Systemfarben für die
  aufgeklappte Auswahlliste). Einzige feste Farbe: das Rot der
  Fehlermeldung. Der Grund von damals gilt unverändert: feste Farben waren
  im dunklen Theme unlesbar.
- **Ohne Klassengewicht** (`:where(…)`): ein Theme, das die Dawn-Klassen
  kennt, überschreibt das Grundkleid mit jeder eigenen Regel. Ein
  Theme-Wechsel in die andere Richtung bricht die Seite damit auch nicht.
- Verworfen: das Markup auf die Klassen von Impact umzuschreiben. Das hielte
  genau bis zum nächsten Theme-Wechsel.

Geprüft gegen die echte Shop-Seite (ihr HTML und Stylesheet geladen, altes
und neues Formular darin gerendert, Desktop und Handy). Wächter:
`tests/shop-proxy.test.ts` (eigenes CSS erlaubt, feste Farben nicht). Doku:
[website.md](website.md) „Im Shop (App Proxy)".

## 2026-11-28 — Schnellstopp: die feste Menge sperrt mit der Bestellung, nicht erst mit dem vollen Abgleich

Revidiert am Eintrag darunter („Feste Menge") zwei Sätze: „Nach einem Kauf
füllt KRNL die Variante wieder auf" gilt nicht mehr, und der Stopp wartet
nicht mehr auf den vollen Abgleich.

Der Betreiber, nachdem die erste Messung zeigte, dass die feste Menge bei
einem Ansturm überverkauft: „Dann ist dein Code zu lahm oder deine Lösung
Mist. Den Puffer zu erhöhen ist nicht der Weg. Prüfe deinen Prozess." Und
zur Schwelle selbst: „Generell bei Stücklistenteilen eine Schwelle von 2×
die Menge in der gerade reservierten Stückliste. 107 Jade-Switches für das
Board — dann muss Jade automatisch eine Schwelle von 214 haben, damit wir
zur Not noch zwei Tastaturen bauen können."

**Die Regel des Betreibers ist der Puffer 2.** `shopify_soll_menge` sperrt
ein Angebot, sobald nicht mehr als „Puffer" Stück baubar sind — gerechnet
mit der Stückliste genau dieses Angebots. Bei 107 Switches je Tastatur
sperrt Puffer 2 unter 321, 214 bleiben. Am Teil ist nichts zu pflegen.

**Gemessen in der Produktion** (die letzten acht Shop-Bestellungen,
Shopify im Probelauf — gerechnet wird wie scharf, gesendet nichts):

| Schritt | Zeit |
|---|---|
| Kauf → erstes Ereignis von Shopify bei KRNL | 2,5 bis 3 s (liegt bei Shopify) |
| Ereignis → Auftrag angelegt, Material reserviert | 0,2 bis 0,7 s |
| danach der Abgleich-Job (alle 413 Angebote neu rechnen) | 5 bis 15 s Laufzeit, einmal erst nach 61 s gestartet |
| allein das Laden aller Angebote, jede Soll-Menge doppelt gerechnet | 2,5 s |
| die gezielte Frage „welche Teile dieser Bestellung sind knapp?" | 0,02 s |

Der Stopp wäre also 9 bis 19 Sekunden nach dem Kauf gekommen.

**Im Lasttest gefunden** (feste Menge, Puffer 2, vor dem Umbau):

- Nach jedem Verkauf füllte KRNL die Variante wieder auf 999 auf: 86
  Auffüll-Aufrufe bei 94 Käufen.
- Bei 15 Käufen je Sekunde waren 67 von 256 Shop-Aufrufen gedrosselt. Der
  gedrosselte Abgleich wartete nach der Job-Staffel eine Minute — der Stopp
  der Gehäuse kam 67 Sekunden zu spät, 13 von 70 und 7 von 22 waren
  überverkauft.
- Gesenkt wurde in zwei Aufrufen (Shop-Stand lesen, dann mit Vergleichswert
  senken); kauft dazwischen jemand, lehnt der Shop ab.

**Entschieden** (Betreiber: „ja, auf jeden Fall"):

- **Schnellstopp.** `importShopifyOrder` fragt direkt nach dem Reservieren,
  ob die Artikel dieser Bestellung ein Teil auf die Schwelle gebracht haben
  (`shop_stopp_kandidaten`, Migration 0147), und sperrt dann alle Angebote
  mit diesem Teil in einem Aufruf **absolut** auf 0. 0 kann nichts
  überverkaufen — darum weder Shop-Stand noch Vergleichswert noch die Sperre
  des vollen Abgleichs. Dieselbe Abkürzung nach einer Shop-Regel von Hand
  („für den Shop sperren" im Abverkauf, Schwelle, „aus", Options-Sperre,
  „Verkauf stoppen").
- **Kein Auffüllen nach jedem Verkauf.** Gehoben wird erst wieder, wenn ein
  Angebot unter die Hälfte der festen Menge gefallen ist oder wieder
  aufmacht. Eine Bestellung ohne knappes Teil kostet keinen Mengen-Aufruf.
- **Der volle Abgleich** sperrt im Modus „fest" ebenfalls absolut und
  zuerst, rechnet jede Soll-Menge nur noch einmal, und kommt nach einer
  Drosselung in fünf Sekunden wieder statt nach einer Minute. Nur er macht
  wieder auf (Nachschub, Storno, Sperre weg).
- Der Modus „aufgeteilt" bleibt unverändert: dort gibt eine scheinbare
  Senkung Bestand frei, der anderswo erhöht wird — Vergleichswert und Buch
  bleiben nötig.

**Was bleibt, ausdrücklich:** Shopify meldet eine Bestellung erst 2,5 bis 3
Sekunden nach dem Kauf. Was in dieser Zeit mit demselben Teil gekauft wird,
sieht KRNL zu spät — dafür bleiben die zwei Stück zurück. „In
Millisekunden" stoppt nur der Shop selbst, also der Modus „aufgeteilt".

**Vom Betreiber verworfen:** den Puffer für den Ansturm zu erhöhen; die
„Endzone" (die letzten Stücke eines Teils als echte Menge verteilen, damit
der Shop sie selbst herunterzählt); ein Schalter „nur ein Shop-Projekt
melden" — stattdessen werden die Abweichungen zwischen dem, was KRNL melden
würde, und dem Shop-Stand einzeln behoben. Die letzten Stücke einer Auflage
(Founders) gibt der Betreiber von Hand frei.

**Nicht vor dem Release:** Stücklisten im Shop selbst (Shopify „variant
fixed bundles", laut Shopify-Doku bis 30 Bauteile je Variante). Dann zählte
der Shop geteilte Teile selbst — aber Bestellungen kämen als Bauteil-Zeilen
an, der Bestellimport müsste das können. Das Bestandsverhalten ist nicht
geprüft.

**Betrieb am 28.11.**, auf Ansage direkt in der Datenbank der Produktion
(mit Eintrag in der Ereignisleiste): Meldung auf „feste Menge, Puffer 2,
Menge 999"; die Shop-Variante „NATIVE 75 Mounting Plate (Material: PC)" an
`MP-P-ISO-N75-001` gehängt, der doppelte Artikel archiviert.

Nachweis: `tests/prozesse/release-schutz.test.ts` („Feste Menge": kein
Auffüllen und kein Aufruf nach einem Kauf; Schnellstopp mit genau einem
absoluten Aufruf, auch mit unbekanntem Kauf darauf; Sperren von Hand; nichts
im Modus „aufgeteilt"). Lasttest: `lasttest/lauf.ts --modus fest`, Messwerte
in [release-neue-produkte.md](release-neue-produkte.md) („Lasttest feste
Menge"). Doku: [module/integrationen.md](module/integrationen.md)
„Bestandsabgleich".

## 2026-11-28 — Feste Menge an Shopify: ohne Aufteilung, bei der Schwelle alles mit dem Teil auf 0

Der Betreiber zur Aufteilung (Kontingent, 0136), die je Variante nur 1–3
Stück meldet, obwohl Material für Dutzende da ist: „Das ist sehr kacke.
Daher war die Logik in Odoo damals: alles in Shopify auf 999 setzen, und
sobald ein Material die Schwelle unterschreitet, alle Varianten, die das
Material in der Stückliste haben, out of stock setzen."

Den Modus „fest" gab es als Einstellung schon (0100: der Deckel, solange
mehr als der Puffer baubar ist) — aber seit 0136 lag die Aufteilung immer
obendrauf und schnitt die 99 wieder auf 1–3 herunter.

- **Im Modus „fest" wird nicht mehr aufgeteilt.** Jedes Angebot bekommt
  `shopify_soll_menge`: den Deckel (z. B. 999), solange mehr als der Puffer
  baubar ist — gerechnet mit `shop_frei`, also mit den Schwellen der Teile
  („ausverkauft unter N"). Fällt ein Teil darunter, gehen alle Angebote auf
  0, die es in der Stückliste haben. Nach einem Kauf füllt KRNL die
  Variante wieder auf.
- **Der Standard bleibt „aufgeteilt".** Umgeschaltet wird in Einstellungen
  → Anbindungen → „Made-to-Order an Shopify"; dort stehen auch Puffer und
  Deckel. Der Modus ist eine Entscheidung des Betreibers, kein Automatismus.
- **Der Preis, ausdrücklich:** bei fester Menge liegt die Summe der
  Angebote über dem Bestand. Shopify stoppt nicht von selbst; den Stopp
  setzt KRNL, nachdem die Bestellung angekommen, reserviert und neu
  gerechnet ist — Sekunden, nicht Millisekunden (Webhook-Zustellung von
  Shopify, Einlesen, Meldung). Was in diesen Sekunden über den Rest hinaus
  verkauft wird, ist überverkauft. Puffer und Teile-Schwellen müssen den
  Ansturm dieser Sekunden abdecken.
- **Verworfen: der Haken „weiterverkaufen ohne Bestand" je Variante.**
  Gleiche Wirkung, aber ein neuer Schreibweg in die Shop-Produkte — am
  Vorabend des Releases nicht neu zu bauen; die feste Menge läuft über den
  vorhandenen Bestandsweg.
- Lagerartikel im Einzelverkauf melden im Modus „fest" ihren eigenen freien
  Bestand (ohne Abzug dessen, was Tastaturen daraus brauchen) — auch hier
  schützt nur die Schwelle am Teil.

Nachweis: `tests/prozesse/release-schutz.test.ts` („Feste Menge"): voll je
Variante, Auffüllen nach Kauf, alle auf 0 bei Puffer und bei Teile-Schwelle,
Rückweg auf „aufgeteilt". Doku:
[module/integrationen.md](module/integrationen.md) „Bestandsabgleich".

## 2026-11-28 — Shop-Verfügbarkeit: „In jeder Variante verbaut" statt „Gemeinsame Teile"

Frage des Betreibers: „Warum zählt das grüne Gehäuse zu den gemeinsamen
Teilen?" Gemeint war mit der Überschrift: Teile ohne Bedingung in der
Stückliste dieses Artikels — sie stecken in jeder Variante der grünen
Tastatur. Gelesen wurde sie als „von allen Artikeln geteilt". Die Zeile
heißt jetzt „In jeder Variante verbaut", erklärt sich beim Aufklappen in
einem Satz und sagt je Teil, mit wie vielen weiteren Artikeln es seinen
Bestand tatsächlich teilt (das Gehäuse mit keinem, die Schrauben mit fünf).
Rechnung unverändert.

## 2026-11-28 — Ein Artikel, eine Seite — mit Aktionsleiste; Stücklisten-Bedingung als Satz

Zwei Rückmeldungen des Betreibers vom Inventurtag:

**„Ich lande in einer Variante eines Produkts, das gar keine Varianten hat
… im Produkt selbst kann ich nur löschen."** Technisch hat jedes Produkt
mindestens eine Variante (sie ist der lagerfähige Artikel); alle Listen
verlinken auf sie. Für einen Artikel ohne Varianten war das eine zweite
Seite mit zwei Feldern, und auf der Produktseite fehlten Bestand und jede
sinnvolle Aktion.

- **Ein Artikel ohne Varianten hat genau eine Seite: das Produkt.** Die
  Variantenseite leitet dorthin um (mit `?direkt=1` bleibt sie erreichbar —
  für die Shop-Verknüpfung von Hand). Die Produktseite zeigt dann, was
  bisher nur die Variante hatte: Bestand/frei/Prognose, Etikett mit Druck,
  Bewegungen.
- **Aktionsleiste am Artikel** (Produkt- und Variantenseite), nach dem
  Vorbild der Odoo-Produktmaske: „Bestand setzen" (Zählung erfassen und
  buchen), „Nachbestellen" (Bestellung als Entwurf beim Lieferanten der
  Preisliste), „Fertigen" (Fertigungsauftrag als Entwurf), dazu die Wege
  zu Bestandsliste, Meldebestand, offenen Bestellungen und
  Fertigungsaufträgen, Shop-Verfügbarkeit und Zuordnungen. Gezeigt wird
  nur, was zum Artikel passt und was der Benutzer darf.
- **Keine neuen Aktionen:** die Knöpfe sind Ketten vorhandener
  Registry-Aktionen (`lager.zaehlung_erfassen` + `lager.zaehlung_buchen`,
  `einkauf.bestellung_mit_positionen`, `fertigung.auftrag_anlegen`) — über
  den Torwächter, mit denselben Rechten und Prüfungen.
- **„Verwendet in"**: die Stücklisten, in denen der Artikel steckt, mit
  Menge und ob die Position für alle oder bestimmte Varianten gilt.

**„Warum stehen bei den HE-Switches die Founders-Keycaps drin? … das ist
kryptisch."** Die Schilder an einer Stücklistenposition sind Bedingungen:
zwischen zwei Merkmalen gilt UND, innerhalb eines Merkmals ODER („105
Switches bei Jade Gaming UND Keycaps Founders; 107 bei Jade Gaming UND
Split Space"). Das stand nirgends — zwei Schilder nebeneinander lasen sich
wie eine Liste.

- Die Spalte heißt jetzt „Wird verbaut, wenn …" und schreibt die Bedingung
  als Satz: „Switches = Jade Gaming **und** Keycaps = Founders"; ohne
  Bedingung „immer".
- „Ändern" und „Hinzufügen" zeigen je Merkmal eine Zeile mit Häkchen statt
  einer Mehrfachauswahl aller Werte durcheinander, mit dem Satz dazu, was
  nichts/eins/zwei angehakte Merkmale bedeuten. Die Rechenregel ist
  unverändert.

Doku: [module/stammdaten.md](module/stammdaten.md),
[module/fertigung.md](module/fertigung.md).

## 2026-11-28 — Artikelnummern: KRNL schlägt nach dem Muster vor, Shop-Zählnummern zählen nicht

Betreiber beim Aufräumen: „SH-Nummern vollkommen egal, kommen alle raus —
relevant sind nur die Nummern wie SW-GT-LS-001" und „wir vergeben die SKUs,
ein Pattern wird immer von KRNL vorgeschlagen — du kannst das Muster
analysieren".

**Das Muster**, abgelesen aus den 268 vorhandenen Nummern:
`ART-MERKMAL-MODELL-FARBE-LAUFNUMMER` — z. B. `CS-1800-BLK-001`,
`MP-F-1800-001`, `PCB-HE-1800-001`, `SW-GT-JMX-001`, `FM-B-N75-001`.

- ART: Teileart (CS Gehäuse, MP Mounting Plate, PCB, SW Switch, KC Keycaps,
  FM Foam, STB Stabilizer, SCR Schraube, CBL Kabel, CC Coiled Cable, CLIP,
  QS Quickstart, ST Switch Tester, KCP, AS, BAG, DM, GR, TL, KB Tastatur).
- MERKMAL: was innerhalb der Art unterscheidet (Plate F/P, PCB HE/MX/ISO/
  ANSI/DB, Foam B/M, Stabilizer L/S, Switch Hersteller + Typ: GT-JMX).
- MODELL: N75 oder 1800, entfällt bei Teilen für alle Modelle.
- FARBE: dreistellig (BLK, BLU, GRE, WHT, YEL, VLT).
- LAUFNUMMER: dreistellig ab 001 (Tastaturen vierstellig); zählt hoch, wenn
  die Nummer vergeben ist.

Umsetzung (`src/modules/shared/artikelnummer.ts`, reine Logik):

- **Vorschlag, kein Automatismus.** Der Vorschlag steht als Knopf am Feld
  und als Platzhalter; vergeben wird, was der Mensch speichert. Stellen:
  Variantentabelle am Produkt (einzeln und „alle Vorschläge übernehmen"),
  Variante, Neuanlage in der Produktliste, Kurzanlage in Auswahlfeldern
  (`GET /api/artikelnummer`). Die KI kennt das Muster aus der
  Schema-Beschreibung und schlägt danach vor.
- **Geprüft gegen den Bestand:** der Vorschlag trifft 34 von 34 geprüften
  echten Nummern — auch die drei überschriebenen Switch-Nummern
  (`tests/artikelnummer.test.ts`). Unbekannte Teilearten bekommen die
  Anfangsbuchstaben des Namens; neue Kürzel werden in der Datei ergänzt.
- **Shop-Zählnummern (`SH` + Ziffern) sind keine Artikelnummern.** Der
  Import behandelt sie wie „keine Nummer" (`artikelnummerAusShop`) — sonst
  füllte der Shop die bereinigten Felder beim nächsten Update wieder.
  Migration 0146 nimmt die vorhandenen heraus (13 Varianten, dazu leere
  Texte) und setzt die drei belegten Switch-Nummern zurück, wo das Feld
  leer und die Nummer frei ist. Nur das Feld Artikelnummer — Bestände,
  Zählungen und Shop-Verknüpfungen bleiben.

Doku: [module/stammdaten.md](module/stammdaten.md) „Artikelnummern".

## 2026-11-28 — Ein Teil, ein Artikel: alle Varianten eines Produkts als eigene Produkte

Regel des Betreibers: „Alle Switches sollen einzelne Artikel sein … auch
Mounting Plates usw., alles eigene, sobald sie in Stücklisten sind. Die
Verknüpfungen zu Shopify machen wir später." Anlass: am Inventurtag waren
Varianten eines Sammelprodukts („GATERON Switches (Typ: …)") in Suche,
Zählung und Listen schwer zu greifen.

Stand der Produktion (gelesen): von 59 Teilen in aktiven Stücklisten sind
47 schon eigene Artikel; 12 hängen als Varianten an drei Sammelprodukten
(GATERON G Pro 3.0 Switches, ANVIL Native 75 Case, NATIVE 75 Hot Swap PCB).

- **Neue Aktion `produkte.varianten_herausloesen`** (nur Admin, Knopf am
  Produkt): löst jede Variante heraus — derselbe Kern wie das einzelne
  Herauslösen (0143): die Variante behält ihre ID, also Bestand, Zählungen,
  Bewegungen, Stücklistenzeilen, Belege und Artikelnummer. Der Name ist je
  Variante vorbelegt und änderbar.
- **Das alte Produkt wird archiviert, nicht gelöscht**: seine Chronik
  bleibt, und es steht für das Shop-Produkt, dessen Varianten die Artikel
  im Shop weiter sind. Lieferantenpreise und Schlagworte, die am Produkt
  als Ganzem hingen, gehen auf jedes neue über.
- **Shopify bleibt, wie es ist.** Die Kopplung hängt an der Variante und
  zieht mit um (`shop_herausgeloest`): Bestand und Bestellungen laufen
  weiter, Titel und Preise werden nicht mehr abgeglichen. Es gibt nichts
  nachzuverknüpfen — „später" entfällt, solange im Shop nichts umgebaut wird.
- **Kein Automatismus.** Das Produkt zeigt einen Hinweis, sobald eine seiner
  Varianten in einer Stückliste steckt; aufgeteilt wird per Knopf — die
  Namen der neuen Artikel sind eine Entscheidung des Betreibers.
- Nicht für gefertigte Produkte mit Stückliste (Tastaturen): deren Varianten
  sind Konfigurationen, keine Teile.

Nachweis: `tests/prozesse/anlegen-helfer.test.ts` („alle Varianten auf
einmal"). Doku: [module/stammdaten.md](module/stammdaten.md).

## 2026-11-28 — Eine Suchregel für alle Artikelfelder, Scan-Feld sucht, Inventur ohne Tastaturen

Fortsetzung des Inventurtags („alle Suchleisten … die sind ja sogar case
sensitive", „in der Inventursuche braucht's auch einen Filter").

- **Das Scan-Feld oben verglich Artikelnummern exakt** — `sw-gt-ly-001`
  fand `SW-GT-LY-001` nicht, und trotz der Beschriftung „scannen oder
  suchen" fand es nichts außer vollständigen Codes. Jetzt: Belegnummern und
  Artikelnummern in jeder Schreibweise; ohne exakten Treffer sucht das Feld
  nach Artikeln — ein Treffer öffnet den Artikel, mehrere die Bestandsliste
  mit dieser Suche.
- **Jedes Suchfeld suchte anders.** Die Produktliste kannte keine
  Artikelnummer, die Bestandsliste keinen Barcode, überall musste die
  Wortreihenfolge stimmen. Jetzt gilt eine Regel
  (`src/modules/shared/artikel-suche.ts`): jedes Wort muss vorkommen — in
  Produktname, Variantenname, Artikelnummer oder Barcode; Schreibweise und
  Reihenfolge egal. Verwendet von Bestandsliste, Produktliste (über die
  Nummern aller Varianten), Befehlsfeld (acht statt vier Treffer),
  Auswahlfeldern und Scan-Feld.
- **Inventur zeigt standardmäßig nur Lagerware.** Varianten, die erst auf
  Bestellung gebaut werden (`ist_made_to_order` — rund 350 Tastatur-
  Varianten), haben selten Bestand und verdeckten die Teile: „jade max"
  lieferte sieben Treffer, sechs davon Tastaturen. Ein Link holt sie dazu.

Nachweis: `tests/prozesse/artikel-suche.test.ts`. Doku:
[module/lager.md](module/lager.md) „Inventur & Ausschuss".

## 2026-11-28 — Inventurtag: Suche nach Artikelnummer, Namen ziehen nach, KRNL führt die Artikelnummer

Meldung des Betreibers während der Zählung: in der Inventur „funktionieren
Varianten nicht", Artikel erscheinen „mehrfach", die Suchfelder finden
Artikel nicht — „der Abgleich mit Shopify hat's etwas zerhauen". Aus der
Produktion gelesen, drei Ursachen:

- **Das Auswahlfeld fand nichts über die Artikelnummer.** Die Seite liefert
  ihre Einträge ohne Artikelnummer mit; die Serversuche (A2) fand den
  Artikel zwar, das Feld verwarf den Treffer aber, weil der Eintrag schon in
  der Liste stand. Jetzt ergänzt ein Servertreffer den Suchtext des
  vorhandenen Eintrags; die Inventur liefert Artikelnummer, Barcode und
  Produktnamen gleich als Suchtext mit und zeigt die Artikelnummer an.
- **Variantennamen blieben nach einer Umbenennung alt.** Shopify-Webhooks
  setzen den Produkttitel; der gespeicherte Anzeigename der Varianten
  (`display_name`) wurde nur beim Anlegen neu gebildet. Auswahlfelder
  kannten „GATERON Switches", Listen zeigten „GATERON G Pro 3.0 Switches" —
  derselbe Artikel sah aus wie zwei, und die Suche nach dem neuen Namen
  lief ins Leere (15 Varianten). Migration 0145: Trigger ziehen die Namen
  nach (Produkt, Attribut, Attributwert), bestehende Abweichungen werden
  einmalig geheilt. Die Serversuche sucht zusätzlich im Produktnamen.
- **Shopify überschrieb Artikelnummern.** Jedes `products/update` setzte
  SKU und Barcode der verknüpften Variante auf den Shop-Wert — auch auf
  einen leeren (`coalesce` hält nur NULL auf, nicht den leeren Text). So
  wurden aus `SW-GT-CB-001` ein `SH00000117` und aus einer Artikelnummer
  nichts. **Entscheidung: KRNL führt Artikelnummer und Barcode** — der Shop
  füllt nur leere Felder. Begründung: die Nummer steht auf Etiketten,
  Stücklisten und Zähllisten; die Kopplung an den Shop hängt an der
  gespeicherten Varianten-ID, nicht an der Nummer. Gestern als Frage
  gestellt, heute durch den Schaden beantwortet.

Nicht angefasst: Bestände und die Zählungen des Tages — keine der
Änderungen bucht etwas. Bereits überschriebene Artikelnummern stellt die
Änderung nicht wieder her (die alte Nummer ist nirgends gespeichert); sie
sind am Präfix `SH0…` zu erkennen und werden von Hand zurückgesetzt.

Nachweis: `tests/auswahl.test.ts`, `tests/prozesse/produkt-import.test.ts`
(Shop-Update lässt die Artikelnummer stehen, Umbenennung zieht die
Variantennamen nach). Doku: [module/integrationen.md](module/integrationen.md)
„Produkt-Sync".

## 2026-11-27 — Abverkauf (Command Center) und nummerierte Auflage

Wunsch des Betreibers für den Release-Tag: eine Übersicht, die in Echtzeit
zeigt, was sich am schnellsten verkauft und was als Nächstes auf 0 läuft —
mit einem Knopf, der es sofort ausverkauft setzt, „und dann muss alles, was
diese Komponente in irgendwelchen Stücklisten hat, out of stock gesetzt
werden". Dazu: jede verkaufte Founders Edition bekommt, egal in welcher
Konstellation, eine Nummer von 1 bis 96 — in Bestellreihenfolge.

**Abverkauf** (Verkauf → Abverkauf, `/verkauf/abverkauf`):

- **Das Ranking steht auf den Teilen, nicht auf den Varianten.** Was
  ausgeht, ist ein Gehäuse, eine Plate, ein Switch — und genau daran hängt
  der Knopf. Eine Zeile je Teil aus den Stücklisten der verkaufbaren,
  gefertigten Produkte.
- **Gerechnet wird in Tastaturen.** Von einem Switch stecken 99 in einer
  Tastatur; Stückzahlen wären nicht vergleichbar. „Reicht für" =
  `shop_frei()` ÷ Stück je Tastatur — dieselbe Zahl, mit der die
  Shop-Verfügbarkeit rechnet, also inklusive Schwellen und Sperren.
- **Nachfrage sind die Komponentenbuchungen der Fertigungsaufträge** zu den
  Bestellungen (plus Lieferungen direkt verkaufter Lagerartikel). Das ist,
  was die Stückliste je bestellter Variante wirklich zieht — keine zweite
  Auflösung, die abweichen könnte.
- **Reihenfolge:** überverkauft (größte Lücke oben), dann Minuten bis leer
  beim Tempo der letzten 15 Minuten (ist dort Ruhe: der letzten Stunde),
  dann Reichweite. Leeres und von Hand Gesperrtes steht dahinter.
  „Kritisch" unter 15 Minuten, „knapp" unter einer Stunde.
- **„Ausverkauft setzen" ist keine neue Aktion**, sondern
  `verkauf.shop_variante_setzen` mit `zurueckhalten` — „für den Shop
  sperren": das Teil zählt als 0, jede Variante jedes Produkts, das es
  braucht, geht auf ausverkauft; der Bestandsabgleich wird angestoßen.
  Immer mit Rückfrage, die sagt, wie viele Produkte es trifft; „Freigeben"
  ist derselbe Weg zurück.
- Daneben: was läuft (Produkte, Optionen), Verkäufe je fünf Minuten, Stand
  der Auflagen. Zeitfenster 15 Min / 1 Std / 3 Std / heute, Filter nach
  Shop-Projekt, Vollbild. Abfrage alle vier Sekunden, serverseitig 2,5 s
  gepuffert — mehrere Bildschirme kosten eine Rechnung.

**Nummerierte Auflage** (Migration 0144):

- Eine Auflage (`auflagen`: Name, von, bis) hängt an Produkten
  (`product_templates.auflage_id`); mehrere Produkte teilen sich eine
  Auflage über den Namen — HE und MX der Founders Edition zählen gemeinsam
  bis 96. Gesetzt wird sie in der Produktliste für angehakte Produkte
  (`produkte.auflage_setzen`, auch für die KI).
- Die Nummer hängt an der Auftragsposition (`auflage_nummern`), je Stück
  eine. Vergeben wird im Minutentakt (`auflage_nummern_vergeben()`, Cron
  `jobs`) nach **Bestellzeit im Shop**, nicht nach Eingang in KRNL: eine
  Bestellung bekommt ihre Nummer erst, wenn sie 60 Sekunden alt ist —
  Bestellungen derselben Sekunden treffen nicht immer in ihrer Reihenfolge
  ein. Einmal vergeben, ändert sich eine Nummer nie.
- **Storno gibt die Nummer frei**; sie geht an das nächste Stück ohne
  Nummer. Begründung: es gibt 96 nummerierte Stück — das stornierte geht
  zurück in den Verkauf und sein nächster Käufer bekommt es. Lücken würden
  bedeuten, dass ein nummeriertes Stück nie verkauft wird.
- Ist die Auflage voll, bleibt ein weiteres verkauftes Stück ohne Nummer
  und wird gemeldet (Abverkauf, Liste) — KRNL erfindet keine Nr. 97.
- Sichtbar: an der Auftragsposition, am Fertigungsauftrag, auf dem
  Montagezettel (Bildschirm und PDF), in der Liste
  `/verkauf/auflagen` und in der Chronik der Bestellung.
- An Shopify geht davon nichts — KRNL meldet dem Shop weiter nur Bestand
  und Versand.

Nachweis: `tests/abverkauf.test.ts` (Rechenlogik),
`tests/prozesse/abverkauf.test.ts` (Ranking aus Bestellungen, Sperre über
alle Stücklisten, Überverkauf, Nummern nach Bestellzeit, Storno, Ruhezeit,
volle Auflage). Doku: [module/verkauf.md](module/verkauf.md) „Abverkauf"
und „Nummerierte Auflage".

## 2026-11-27 — Zuordnungen sichtbar machen: eine Mapping-Tabelle

Auslöser (Betreiber): „Bisher war die SKU das Einzige. Ich brauche eine
Mapping-Tabelle, damit ich sehe, wo was verknüpft ist, was fehlt und wo es
fehlt — z. B. Silent Red." Die Verknüpfungen sind seit Langem IDs
(Shopify-Varianten-ID am Artikel, `shopify_zweitangebote`,
`odoo_verweise`); die SKU stellt sie nur einmal her. Sichtbar war das
nirgends an einer Stelle.

Entschieden: Keine neue Tabelle in der Datenbank — die Zuordnungen gibt es
schon. Neu ist die **Ansicht** `/produkte/zuordnung`: je Artikel Shopify,
weitere Shop-Angebote und Odoo nebeneinander, mit Filtern (ja/nein), Suche
und Seiten nach der Listen-Regel vom selben Tag, darüber die Lücken als
Schnellfilter. Nur lesend; geändert wird an der Variante (Codes,
Shopify-ID, herauslösen) bzw. über „Zusammenführen". Shop-Varianten, die
KRNL gar nicht kennt, erscheinen als offene Klärfälle (Verweis auf die
Integrationen-Seite). Umsetzung: `integrationen/zuordnung.ts`, Seite
`produkte/zuordnung`. Doku: [module/stammdaten.md](module/stammdaten.md).

## 2026-11-27 — KI-Chat läuft der Antwort wieder nach

Auslöser (Betreiber): „Der KI-Chat scrollt nicht automatisch runter."
Ursache: Seit BUG/00009 wurde bei jedem Textstück neu gemessen, ob man
„noch am Ende" steht (140 px Toleranz) — und zwar vor dem Zeichnen. Kam
ein hohes Stück auf einmal (Tabelle, Diagramm, Vorschlagskarte), lag das
Ende danach weiter weg als die Toleranz, und der Chat blieb stehen.

Entschieden: Mitlaufen ist ein Zustand, kein Messwert. Der Chat folgt der
Antwort, bis der Benutzer selbst nach oben scrollt (Scroll-Ereignis), und
wieder, sobald er ans Ende zurückkehrt oder eine neue Frage stellt.
Gescrollt wird nach dem Zeichnen (Effekt auf Verlauf und Status), wenn die
neue Höhe feststeht. BUG/00009 bleibt gewahrt: wer oben liest, wird nicht
weggerissen. Umsetzung: `src/app/(erp)/ki/chat.tsx`.

## 2026-11-27 — Variante als eigenes Produkt herauslösen (Shop-Struktur ≠ Lager-Struktur)

Auslöser: Der Cherry „Silent Red" steht in Shopify als Variante des
Produkts „GATERON Switches". KRNL übernimmt Shop-Produkte eins zu eins;
nach dem Zusammenführen mit dem Odoo-Artikel hingen Bestand (1.470),
Stücklisten und die Artikelnummer SW-CH-LSR-001 an „GATERON Switches (Typ:
Silent Red)". Fachlich korrekt, aber der Betreiber: „In dem Fall will ich
nicht, dass es Varianten sind, auch wenn es in Shopify welche sind."

Entschieden:
- **Die Variante zieht um, ihre ID bleibt.** `produkte.variante_herausloesen`
  legt ein neues Produkt mit eigenem Namen an (Stammdaten vom alten
  übernommen, Listenpreis inkl. Aufpreis) und hängt die Variante um. Alles,
  was auf die Variante zeigt — Bestand, Bewegungen, Stücklistenzeilen,
  Belege, Artikelnummer —, bleibt unberührt. Kein Kopieren, kein
  Umbuchen. Das alte Produkt verliert den Attributwert, damit „Varianten
  erzeugen" die Kombination nicht neu anlegt.
- **Die Shop-Verknüpfung bleibt an der Variante** (kein Zweitangebot): der
  Bestellimport findet Artikel über die Shop-Varianten-ID und koppelt
  unverknüpfte Artikel per SKU ohnehin wieder an — ein Zweitangebot wäre
  nicht stabil. Stattdessen der Merker `product_variants.shop_herausgeloest`
  (Migration 0143) mit zwei Schutzregeln: (1) der Shop-Titel und die
  Shop-Preise gelten nur für das KRNL-Produkt der NICHT herausgelösten
  Varianten (`vorlageDesShopProdukts`); (2) das Speichern des neuen
  Produkts überträgt nie Titel, Beschreibung oder Preise in das
  Shop-Produkt (`aktualisiereProduktInShopify`, `shopifyNachziehen`).
- **Grenzen:** nicht für die einzige Variante (dann umbenennen), nicht für
  gefertigte Produkte mit Stückliste (die Stückliste hängt am Produkt).
  Einzelne Varianten löschen bleibt bewusst aus: wer eine Variante mit
  Bestand loswerden will, löst sie heraus oder löscht/archiviert das
  Produkt.

Tests: `tests/prozesse/anlegen-helfer.test.ts`, `tests/produkt-import.test.ts`.
Doku: [module/stammdaten.md](module/stammdaten.md).

## 2026-11-27 — Produkte löschen: ohne Belege endgültig, mit Belegen ins Archiv

Auslöser (Betreiber): „Ich kann keine Produkte löschen." Es gab weder
Löschen noch Archivieren in der Oberfläche — Testartikel und Dubletten
blieben für immer in Listen und Auswahlfeldern.

Entschieden — die Regel aus dem Gründungsmodell („deaktivieren statt
löschen, sobald ein Beleg die Variante referenziert"), jetzt als Knopf:
- **Ein Knopf „Löschen"** auf der Produktseite (nur Admin). Die Datenbank
  ist der Richter: erst der Löschversuch (Varianten, Stückliste,
  Lieferantenpreise fallen mit); verhindert ihn ein Verweis aus einem Beleg
  (Fremdschlüssel „restrict"), wird stattdessen **archiviert** und die
  Meldung sagt, wo das Produkt vorkommt.
- **Drei harte Sperren**, bei denen auch das Archiv Schaden anrichtete:
  Bestand ungleich 0, offene Lagerbewegungen, Komponente einer aktiven
  Stückliste — jeweils mit Grund und nächstem Schritt.
- **Archiv ist umkehrbar:** Produktliste → „Archivierte" →
  „Wiederherstellen". Die Artikelnummer bleibt am archivierten Produkt.
- **Shop:** KRNL entfernt nichts im Shop; die Meldung weist darauf hin.

Umsetzung: `produkte.produkt_loeschen`, `produkte.produkt_wiederherstellen`
(Registry `produkte.ts`), Knopf auf `/produkte/[id]`, Ansicht
`/produkte?archiv=1`. Test: `tests/prozesse/anlegen-helfer.test.ts`. Doku:
[module/stammdaten.md](module/stammdaten.md).

## 2026-11-27 — Die KI kann Stücklisten anlegen, kopieren und pflegen

Auslöser (Betreiber): „Die KI kann keine Stücklisten anlegen! Kopieren
usw., das wäre super." Bis dahin trug keine Stücklisten-Aktion das
`ki`-Flag; für sechs neue Tastaturen mit je rund 20 Positionen bleibt sonst
nur Klicken.

Entschieden:
- **Eine zusammengesetzte Aktion für die KI:**
  `fertigung.stueckliste_erfassen` legt eine komplette Stückliste in einem
  Schritt an — Produkt per Name oder ID, Komponenten per SKU/Barcode/Name,
  „gilt nur für …" per Attribut + Wert des Produkts. Grund: die
  Einzelaktionen sind beleggebunden (brauchen die ID der Stückliste, die es
  vor der Bestätigung noch nicht gibt); die KI müsste in zwei Runden
  arbeiten und 20 Vorschläge stapeln. Erst alles auflösen und prüfen, dann
  eine Transaktion; ein Fehler nennt die Position („Position 2 (XY): …
  nicht gefunden", „… keinen Wert „Silver" (möglich: Yellow)"). Nur für
  Produkte ohne aktive Stückliste.
- **`ki: true`** auch für kopieren, Position hinzufügen (Komponente jetzt
  auch per SKU), ändern und entfernen — mit Beschreibungen, die sagen, woher
  `record_id`, `line_id` und `ptav_ids` kommen.
- Unverändert: die KI schlägt nur vor; ausgeführt wird nach Bestätigung
  über den Torwächter.

Test: `tests/prozesse/anlegen-helfer.test.ts`. Doku:
[module/fertigung.md](module/fertigung.md).

## 2026-11-27 — „Zurückhalten" wird zu zwei Schaltern: nicht einzeln verkaufen / für den Shop sperren

Auslöser: Alle NATIVE 75 standen für den Shop auf ausverkauft, obwohl das
Material da war. Der Betreiber hatte an den sechs Gehäusen und zwei
Keycap-Sets „zurückhalten" gesetzt — gemeint war „nicht einzeln
verkaufen". Der Schalter (0101) ließ das Teil aber für den Shop als 0
zählen, auch in jeder Tastatur: 344 von 345 Tastatur-Varianten waren aus.
Ein Wort, zwei Bedeutungen — und die Einstellung stand nur in der
Shop-Verfügbarkeit, nicht am Material.

Entschieden (Betreiber: „zwei getrennte Häkchen, klares Wording und
Beschreibung, zudem im Produkt/Material auch die Config"):

- **„Nicht einzeln verkaufen"** (neu, `product_variants.shop_nicht_einzeln`,
  Migration 0142): der eigene Shop-Eintrag des Artikels bekommt 0;
  Tastaturen mit dem Teil rechnen mit dem vollen Bestand. Nur bei
  Artikeln, die selbst im Shop stehen.
- **„Für den Shop sperren"** (bisheriges Verhalten, Spalte
  `shop_zurueckhalten`): der Artikel zählt als 0 — auch jede Tastatur, die
  ihn braucht, ist ausverkauft.
- **Umzug der gesetzten Häkchen:** was bisher „zurückhalten" trug, wird
  „nicht einzeln verkaufen"; die Sperre wird aufgehoben (Migration 0142).
  Vor dem 27.11. war der Schalter in der Produktion nie gesetzt.
- **Am Material:** Karte „Shop-Verfügbarkeit" an jeder Variante und bei
  Ein-Varianten-Material am Produkt, mit ausgeschriebener Erklärung je
  Schalter; in der Liste „Teile und Artikel" dieselben zwei Häkchen mit
  Tooltip. Eine Aktion für beide Orte (`verkauf.shop_variante_setzen`).

Test: `tests/prozesse/shop-verfuegbarkeit.test.ts` (Gehäuse nicht einzeln →
Tastatur unverändert verfügbar). Doku: [module/integrationen.md](module/integrationen.md)
„Shop-Verfügbarkeit: Regeln und Ansicht", [module/stammdaten.md](module/stammdaten.md).

## 2026-11-27 — Shop-Verfügbarkeit kompakt; Montage-Ebenen finden abweichende Attributnamen

Zwei Befunde des Betreibers am selben Tag:

- **„Ein Artikel mit seinen Varianten ist fast Fullscreen."** Die
  Artikel-Ansicht der Shop-Verfügbarkeit ist jetzt dicht: Verkauf
  starten/stoppen in der Kartenkopfzeile, eine Einstellzeile, gemeinsame
  Teile als eine aufklappbare Zeile mit Engpass, Optionen nebeneinander
  als Zeilen (Zustand, Gewicht, Sperren) statt Kacheln mit Teilelisten.
  Details wandern in Tooltips; „alle Farben" ist ein Umschalter statt
  zweier Häkchen je Wert. Gleiche Aktionen, gleiche Daten — rund ein
  Drittel der Höhe.
- **Montage-Übersicht zeigte „—" statt des Switches.** Die Black Week
  Editions nennen das Attribut „Gateron Switches", die Ebene hieß
  „Switches". Ebenen finden ihr Attribut jetzt über den genauen Namen, über
  mit `|` genannte Alternativen oder über ein Attribut, das den Namen als
  Wort enthält; Shop-Aufpreise im Wert („PC (+20€)") zählen nicht zum
  Gruppennamen, damit „PC" eine Gruppe bleibt (`ebenenWert`,
  `ohneAufpreis` in `fertigung/montage-logik.ts`, unter Test).

## 2026-11-27 — Montage-Übersicht: live, gruppiert nach HE/MX → Plate → Switch

Auslöser (Betreiber): Für den Release-Tag eine Übersicht für die Montage —
sehen, was sich am Stück bauen lässt (Switches in Plates, HE oder MX).
„Am Ende muss ich wissen, wie viele HE oder MX, dann jeweils welche Plate,
dann jeweils welcher Switch." Echtzeit, animiert.

Entschieden:
- **Quelle sind die offenen Fertigungsaufträge** (bestätigt/laufend, Soll −
  gebaut) — der Belegstatus bleibt die einzige Wahrheit, kein eigener
  Zähler. Bestellungen ohne Auftrag (Produkt ohne Route oder Stückliste)
  erscheinen nicht; dafür gibt es den Hinweis „Anlage unvollständig".
- **Die Gruppierung ist Daten** (`settings.montage`, Migration 0141):
  Stichwörter im Produktnamen als oberste Ebene (HE, MX — der Typ steckt im
  Produktnamen, nicht in einem Attribut), dann Attribute in Reihenfolge
  (Mounting Plate, Switches). Änderbar auf der Seite über
  `fertigung.montage_ebenen_setzen`; kein hartkodierter Sonderweg.
- **Echtzeit durch Abfragen alle vier Sekunden** (`GET /api/montage`), kein
  neuer Kanal: eine Sammelabfrage über die offenen Aufträge, pausiert bei
  verdecktem Tab. Bewegung nur als Hilfe (Zahlenlauf, Balken, kurzes
  Aufleuchten), abschaltbar über die Systemeinstellung „weniger Bewegung".
- Menüpunkt Fertigung → Montage-Übersicht, Vollbild für die Werkbank.

Umsetzung: `fertigung/montage-logik.ts`, `fertigung/montage.ts`,
`components/montage-brett.tsx`, Seite `/fertigung/montage`. Tests:
`tests/montage.test.ts`, `tests/prozesse/montage.test.ts`. Doku:
[module/fertigung.md](module/fertigung.md) „Montage-Übersicht".

## 2026-11-27 — Release per Knopfdruck: Verkauf starten/stoppen je Karte, Shop-Projekt in der Produktliste

Auslöser (Betreiber): Die Produktseiten der neuen Tastaturen stehen schon
im Shop, mit Bestand 0. Zum Release sollen alle sechs Tastaturen mit allen
Varianten per Knopfdruck in den Verkauf — „bzw. die Regel greifen lassen".

Entschieden:
- **Kein neuer Zustand.** Der Verkaufsstart ist die vorhandene
  Artikel-Steuerung: vorher „aus" (Shopify bekommt 0), zum Start
  „berechnet" (Kontingent und Regeln greifen). Neu ist nur, dass EIN Knopf
  alle Artikel einer Karte der Shop-Verfügbarkeit umstellt und EINEN
  Abgleich anstößt: `verkauf.shop_verkauf_schalten` („Verkauf starten" /
  „Verkauf stoppen", mit Rückfrage). Die Meldung sagt ausdrücklich, wenn
  Shopify nicht auf „schreiben" steht und nichts hinausgeht.
- **Die Karte ist das Shop-Projekt** — der gemeinsame Name mehrerer
  Shop-Produkte (reine Anzeige-Gruppierung, `product_templates.projekt`).
  Damit sechs Tastaturen schnell unter einen Namen kommen, lässt sich das
  Shop-Projekt in der **Produktliste** für mehrere angehakte Produkte auf
  einmal setzen (`produkte.shop_projekt_setzen`, Spalte „Shop-Projekt", die
  Suche findet auch den Projektnamen). Die Einzelpflege in der
  Shop-Verfügbarkeit bleibt.
- Kein Zeitschalter: der Start bleibt ein bewusster Klick des Betreibers.

Test: `tests/prozesse/anlegen-helfer.test.ts`. Doku:
[module/integrationen.md](module/integrationen.md) „Shop-Verfügbarkeit:
Regeln und Ansicht", [release-neue-produkte.md](release-neue-produkte.md).

## 2026-11-27 — Keine Wand aus Listen: eine Liste mit Filtern, Suche und Seiten

Auslöser (Betreiber): In der Shop-Verfügbarkeit standen „Teile-Regeln",
„Zweitangebote" und „Weitere Shop-Artikel" als lange Tabellen
untereinander; dieselbe Einstellung („aus unter", „zurückhalten") tauchte
für denselben Artikel in zwei Karten auf. „Eine Liste, Filter
Stücklistenartikel ja/nein, Shopartikel ja/nein, Suchleiste, Pagination.
Generell keine Wall of Lists mehr."

**Entschieden — Produktregel für alle Seiten:** Mehrere lange Tabellen
untereinander gibt es nicht mehr. Was dieselbe Sache aus zwei Blickwinkeln
zeigt, wird EINE Liste mit Filter-Schildern (ja/nein), Suchfeld und der
bestehenden Seitenleiste (`<Seiten>`, 10/25/100). Verschiedene Sachen auf
einer Seite bekommen einen Umschalter oben (Ansichten), keine Stapelung.
Filter, Suche und Seite stehen in der Adresse und überleben Speichern und
Neuladen.

**Umgesetzt an der Shop-Verfügbarkeit:** Ansichten „Tastaturen", „Teile
und Artikel", „Zweitangebote"; „Teile und Artikel" führt Teile-Regeln und
Weitere Shop-Artikel zusammen (`integrationen/shop-artikel-liste.ts`, rein,
unter Test). Keine neue Aktion — die Zeilen speichern weiter über
`verkauf.shop_variante_setzen`. Andere Seiten folgen, wenn sie angefasst
werden. Doku: [module/integrationen.md](module/integrationen.md)
„Shop-Verfügbarkeit: Regeln und Ansicht".

## 2026-11-27 — Aufgaben der Verwaltung erinnern per Telegram

Auslöser: Der Betreiber will an Betriebs-Todos erinnert werden, ohne in
KRNL nachzusehen („Mittwoch Supabase wieder herunterstellen"). Aufgaben
(0104) standen bisher nur in der Übersicht und unter /aufgaben.

Entschieden (Betreiber: „Erinnerung an mich", „jetzt"): Am Fälligkeitstag
geht je offener Aufgabe der Verwaltung eine Telegram-Nachricht — zur
Uhrzeit der Aufgabe, ohne Uhrzeit um 8 Uhr (Berlin). „Verwaltung" heißt
Rolle `admin` oder einem Admin zugeteilt: Telegram geht an den
Betreiber-Chat, Aufgaben anderer Teams gehören dort nicht hin. Eine
Nachricht je Aufgabe und Termin (Schlüssel `aufgabe:<ID>:<Tag>` in der
bestehenden Outbox); wird der Termin verschoben, erinnert der neue Tag
neu. Gemeldet wird nur, was in den letzten 24 Stunden fällig wurde — beim
Einschalten kommt kein Schwall alter Aufgaben. Abschaltbar unter
Einstellungen → Benachrichtigungen (Schalter „Aufgaben"). Kein neuer
Aufgabentyp, kein neuer Cron: der minütliche Cron `jobs` reiht ein.
Umsetzung: Migration 0140, `faelligeAufgabenMelden` in
`integrationen/benachrichtigungen.ts`; Test `tests/benachrichtigungen.test.ts`;
Doku [module/integrationen.md](module/integrationen.md) „Telegram-Benachrichtigungen".

## 2026-11-27 — Doppelte Artikel: schon verbaute Teile lassen sich zusammenführen

Auslöser: „Mounting Plate FR-4 ISO" (aus Odoo angelegt) ließ sich nicht in
den gleichen Shop-Artikel zusammenführen — „hat Lagerbuchungen außerhalb
der Odoo-Übernahme". Die Buchungen waren elf abgeschlossene
Verbrauchsbuchungen aus Fertigungsaufträgen seit dem 30.09. Die Sperre
traf damit praktisch jedes Odoo-Teil, das seit der Übernahme in einer
Tastatur verbaut wurde.

Entschieden (Betreiber: „lockern"): Abgeschlossener Verbrauch in der
Fertigung (Lager → Produktion, mit Fertigungsauftrag) hindert das
Zusammenführen nicht mehr. Bestand, Stücklistenzeilen, offene Bewegungen
und Lieferantenpreise wandern wie bisher in den Shop-Artikel; die alten
Verbrauchsbuchungen bleiben als Historie an der archivierten Odoo-Kopie,
die Meldung nennt ihre Anzahl. Weiterhin gesperrt: Lieferungen,
Wareneingänge und Inventuren von Hand an der Odoo-Kopie sowie Belege
(Verkauf, Einkauf, eigener Fertigungsauftrag, Reparatur, Chargen).
Umsetzung: `artikelZusammenfuehren` in `migration/odoo/doppelte.ts`;
Test: `tests/prozesse/odoo-stuecklisten.test.ts`.

## 2026-11-27 — Webhooks lassen sich schon im Probelauf registrieren

Auslöser: Zwei Tage vor dem Release ist in Produktion kein Webhook
registriert (kein einziges Ereignis je angekommen) — Bestellungen kommen
nur über den viertelstündlichen Abgleich. Die Registrierung war an den
Modus „schreiben" gebunden; der Shop steht bis zum Stichtag im Probelauf.
Der Release-Schutz (Buch je Angebot, Überverkaufs-Wächter) braucht die
Bestellung aber in Sekunden, und der Eingang soll vor dem Scharfschalten
echt getestet sein.

Entschieden: Im Probelauf gehen genau zwei Mutationen wirklich hinaus —
`webhookSubscriptionCreate` und `webhookSubscriptionUpdate`. Ein Abo
ändert im Shop weder Produkte noch Bestände noch Bestellungen; es richtet
nur den Eingang ein, den KRNL im Probelauf ohnehin liest. Alles andere
bleibt „würde senden". Erkannt wird streng (einzige Operation im
Dokument, `imProbelaufErlaubt` in `shopify-modus.ts`, unter Test); „nur
lesen" bleibt vollständig zu. Revidiert insoweit den Eintrag 2026-09-18
(„Probelauf sendet nichts"). Doku: [module/integrationen.md](module/integrationen.md)
„Probelauf vor dem Scharfschalten".

## 2026-11-27 — Produkt speichern: Shop-Beschreibung darf lang sein und bleibt unangetastet

Auslöser: Beim NATIVE 1800 ließen sich die Routen nicht speichern —
„description_sale: Zu groß: erwartet ≤ 2000 Zeichen". Das Feld
„Belegtext Verkauf" trägt bei Shop-Produkten die Shop-Beschreibung (HTML
aus dem Produktimport, geht beim Produkt-Push wieder an den Shop) und ist
dort oft viele tausend Zeichen lang. Das Produktformular schickt es bei
jedem Speichern mit.

Entschieden: Die Grenze für `description_sale` liegt bei 100.000 Zeichen.
Unterscheidet sich der abgeschickte Text nur im Leerraum vom gespeicherten
(das Formular gibt HTML ohne die ursprünglichen Zeilenumbrüche zurück),
bleibt der gespeicherte Text Zeichen für Zeichen stehen — wer Routen
speichert, ändert nicht nebenbei die Shop-Beschreibung. Das Feld ist ein
mehrzeiliges Textfeld und heißt bei Shop-Produkten „(= Beschreibung im
Shop)". Test: `tests/prozesse/anlegen-helfer.test.ts`.

## 2026-11-27 — DHL-Tracking: Anmeldung am Gateway mit Key und Secret

Auslöser: Das erste echte Label in Produktion kam, die Sendungsverfolgung
dazu antwortete mit 401 nach 33 ms — abgewiesen am DHL-Gateway, noch vor
der Prüfung des Geschäftskunden-Benutzers.

Ursache: `trackShipments()` schickte an die Parcel DE Tracking API nur den
Header `DHL-API-Key`. DHL verlangt dort laut Doku („Get Access") den Key
im Header **und** Key + Secret als Basic Auth. Beim Labeldruck gilt das
Gegenteil (nur Bearer-Token, die Kombination wird abgelehnt) — deshalb
fiel es bis zum ersten echten Tracking-Lauf nicht auf; die Sandbox war mit
dieser API nie gegen das echte Gateway getestet.

Entschieden: Die Tracking-Abfrage meldet sich mit beidem an
(`ztKopfzeilen` in `dhl-tracking-xml.ts`, unter Test). Bei 401/403 nennt
die Meldung jetzt, was zu prüfen ist (Key/Secret, Freischaltung der App
für „Parcel DE Tracking"), und das Protokoll enthält die Antwort des
Gateways. Bleibt es nach diesem Fix bei 401, fehlt die Freischaltung im
DHL Developer Portal — Rückfall dann `DHL_TRACKING_API=unified`.
Doku: [api-referenz/dhl.md](api-referenz/dhl.md) §3.

## 2026-11-27 — Anlegen-Helfer: Serversuche, Position ändern, Teil-Kurzanlage, Code-Tabelle, Lücken-Hinweis

Für den Release am 29.11. müssen vier Tastaturen mit Stücklisten, Teilen
und Artikelnummern angelegt werden (Plan:
[release-neue-produkte.md](release-neue-produkte.md), Pakete A2–A6). Fünf
Stellen haben das Anlegen gebremst oder still Fehler erzeugt.

**Entschieden:**

- **A2 — Auswahlfelder suchen auf dem Server.** Die Listen für Varianten,
  Kunden und Lieferanten laden weiter höchstens 500 Einträge vor; wer
  tippt, sucht ab zwei Zeichen zusätzlich in **allen** Einträgen
  (`GET /api/auswahl`, nur angemeldet, höchstens 40 Treffer, jedes Wort
  muss in Name, Artikelnummer oder Barcode bzw. Name, Ort oder E-Mail
  vorkommen). Kein neues Bauteil: `<Auswahl nachladen="variante">`. Warum
  nicht „alles laden": 413 Varianten heute, mit dem Release deutlich mehr —
  die Seite würde mit jeder Variante schwerer, und über der Grenze entstehen
  Dubletten, weil das Teil „nicht da" ist. Die Suche ist eine Lese-Route,
  keine Aktion. Wächter: jede `nachladen`-Art muss bekannt sein
  (`tests/auswahl.test.ts`).
- **A3 — Stücklistenposition ändern statt löschen und neu anlegen.** Aktion
  `fertigung.stueckliste_position_aendern`: Menge, „gilt nur für …" und
  wahlweise die Komponente, in einer Transaktion — eine Position steht nie
  ohne ihre Zuordnung da (sie gälte sonst kurz für alle Varianten).
  Zuordnungen eines fremden Produkts werden abgelehnt. Laufende
  Fertigungsaufträge behalten ihren Stand.
- **A4 — Teil-Kurzanlage mit Einheit, Einstandspreis, Kaufen/Fertigen.**
  Bisher entstand jedes Teil als „Stück, 0 €, Kaufteil" — Meterware und
  Baugruppen waren danach falsch, die Herstellkosten zu niedrig.
  `produkte.produkt_anlegen` nimmt dafür `einheit` (über den Namen;
  unbekannt = Fehler mit Klartext). „Selbst fertigen" ist nicht einkaufbar.
- **A5 — Artikelnummern und Barcodes in einer Tabelle.** Aktion
  `produkte.varianten_codes` an der Produktseite: alle Varianten, ein
  Speichern. Nur Geändertes wird geschrieben; ein Tausch zweier Nummern
  geht in einem Schritt; doppelte Codes werden mit Namen abgelehnt, nichts
  wird halb gespeichert. Die Einzelseite je Variante bleibt.
- **A6 — Hinweis bei unvollständiger Anlage.** Ein Verkaufsprodukt ohne
  Route, mit Route „Fertigen" ohne Stückliste, mit leerer Stückliste oder
  mit Varianten ohne Artikelnummer bekommt einen Hinweis auf der
  Produktseite; die Shop-Verfügbarkeit listet alle betroffenen
  **Shop-Produkte** über allem. Nur Hinweis, keine Sperre: ein Artikel, der
  einmal gebaut und von Hand gebucht wird (Switch-Tester), braucht keine
  Route.

**Wo:** `src/app/api/auswahl/route.ts`, `src/modules/shared/auswahl-suche.ts`,
`src/components/auswahl.tsx`; Registry `fertigung.ts`/`produkte.ts` mit
Ausführung; `src/modules/shared/teil-kurzanlage.ts`,
`src/modules/shared/anlage-luecken.ts`,
`src/modules/integrationen/shop-anlage.ts`. Tests:
`tests/prozesse/anlegen-helfer.test.ts`, `tests/anlage.test.ts`,
`tests/auswahl.test.ts`. Doku: [module/fertigung.md](module/fertigung.md),
[module/stammdaten.md](module/stammdaten.md).

## 2026-11-27 — Release-Schutz: Kontingent je Teil, Buch je Angebot, Reservieren beim Eingang

Am 29.11. um 16:30 gehen vier neue Tastaturen in den Verkauf; Bestellungen
kommen im Sekundentakt, Überverkauf darf es nicht geben. Drei Ursachen
standen im Code: geteilte Teile wurden jeder Variante voll angeboten, die
absolute Bestandsmeldung konnte einen eben von Shopify abgezogenen Kauf
wieder hochsetzen, und die Reservierung las den Bestand ohne Sperre.

Entschieden (Betreiber):

- **Reservieren beim Eingang**, nicht erst bei Zahlung. Shopify zählt beim
  Kauf herunter, KRNL muss dasselbe sehen. Unbezahltes wird reserviert und
  gefertigt, aber nicht versandt.
- **Kontingent nach erwarteter Nachfrage** (Gewicht je Artikel und
  Optionswert), nicht gleichmäßig.

Umsetzung und Gründe:

- **Kontingent statt „jede Variante bekommt alles".** Die Summe der
  angebotenen Mengen übersteigt je Teil nie den freien Bestand; dann zählt
  Shopify selbst atomar herunter, und der Schutz hängt nicht daran, dass
  KRNL schnell ist. Eine Schwelle „ab wann gilt ein Teil als knapp" braucht
  es nicht: reicht ein Teil für alle Deckel, bekommt jeder seinen Deckel.
  Preis: eine Variante kann kurz ausverkauft erscheinen, obwohl Teile da
  sind — bis der nächste Abgleich (Sekunden nach jeder Bestellung)
  nachverteilt. Gewichte und der Nachfrage-Zuschlag halten das klein.
- **Differenz statt absoluter Menge.** KRNL führt je Angebot Buch und sendet
  nur die Differenz zum Kontingent; ein Kauf, den KRNL noch nicht kennt,
  bleibt im Shop abgezogen. Das ersetzt die Regel „nicht erhöhen, solange
  Bestell-Ereignisse offen sind" aus dem Plan — unter Dauerlast wäre dann
  nie erhöht worden.
- **Senken mit Vergleichswert, gesättigt; Erhöhen nur aus Budget.** Der
  erste Entwurf (Differenz in beide Richtungen) fiel im Zufallstest durch:
  wird ein Angebot gesenkt, auf dem ein unbekannter Kauf liegt, ist die
  Senkung nur scheinbar — die Stücke sind schon verkauft —, und die damit
  „finanzierte" Erhöhung anderswo ist ungedeckt. Jetzt senkt der Shop nur,
  wenn er den Buchwert zeigt; sonst liest KRNL nach und senkt höchstens um
  das, was noch dasteht. Erhöht wird nur, was Pool minus Buch hergibt.
- **Im Zweifel zeigt der Shop zu wenig.** Storno zählt als zurückgelagert,
  eine Bestellung nahe an einer absoluten Meldung zählt nicht, bei
  Abbruch zwischen Shop und Buch steht der Shop niedriger. Abweichungen
  nach unten heilt der Abgleich in ruhiger Zeit, nach oben sofort.
- **Unbezahlt: reserviert, nicht versandt.** Dieselbe Sperre wie beim
  Fulfillment-Halt (`shipping_ready`, Trigger, Packtisch, Label).
- **Wächter, Not-Aus, Heilen** als zweite Linie: Telegram bei einer
  Bestellung ohne volle Deckung, ein Knopf, der alles absolut auf 0 setzt,
  und ein Abgleich, der Shop und Buch wieder zusammenführt.
- **Lasttest gegen einen eigenständigen Shop-Nachbau** statt gegen die
  Produktion — Fake-Bestellungen dort ließen sich nur über Löschen in der
  Produktionsdatenbank zurücknehmen.

Der Lasttest (bis 600 Käufe in 10 Sekunden, auch mit stark gestörten
Webhooks und knappem Abruf-Kontingent) besteht: kein Teil überverkauft,
kein Augenblick ohne Deckung, alle Bestellungen angekommen und voll
reserviert. Unterwegs hat er fünf Fehler aufgedeckt, darunter einen, der
mit dem Release nichts zu tun hat (Webhook-Inhalt doppelt verpackt
gespeichert) — Einzelheiten in release-neue-produkte.md.

Nicht geprüft: das Verhalten des echten Shops bei `inventoryAdjustQuantities`
mit Vergleichswert (Fehlercode, Feldpfad). Der Code verträgt beides — nennt
der Shop keine Position, wird der Block halbiert —, die Generalprobe mit
einem Testprodukt im echten Shop bleibt Pflicht.

Doku: [module/integrationen.md](module/integrationen.md) (Kontingent und
Buch, Webhook-Verarbeitung unter Last), [release-neue-produkte.md](release-neue-produkte.md);
Migrationen 0135–0139; Lasttest unter `lasttest/`.

## 2026-11-24 — Fulfillment-Halt: Shopify führt, KRNL sperrt den Versand

Der Betreiber hält im Shop-Admin ab und zu das Fulfillment einer Bestellung
an („on hold") — etwas muss noch ins Paket, oder der Kunde möchte bis zu
einem Tag warten. KRNL kannte den Status nur als Wort in der
Import-Übersicht: die Bestellung lag versandbereit am Packtisch, und wurde
sie gepackt, überspringt die Versand-Rückmeldung still, weil Shopify kein
offenes Fulfillment hat — Paket raus, keine Versandmail.

Entschieden (Betreiber):

- **Der Halt wird nur in Shopify gesetzt und aufgehoben.** KRNL liest mit
  und schreibt keinen Halt an den Shop — die Regel, was an Shopify gehen
  darf (Bestand, baubare Menge, Tracking/Fulfillment), bleibt unverändert.
- **Kein eigenes Datumsfeld** („Versand frühestens ab"): Shopify kennt am
  Halt kein Datum; der Tag steht in der Notiz, freigegeben wird von Hand.
- **Sperren statt warnen.** Eine angehaltene Bestellung ist nicht
  versandbereit; Packtisch und Label verweigern, und ein Trigger in der
  Datenbank verhindert das Ausbuchen auf jedem Weg. Die Reservierung bleibt.

Umsetzung und Gründe:

- Drei Wege, den Halt zu erfahren (Halt-Webhooks, Bestell-Import, Abfrage
  vor jedem Label) — ein verlorener Webhook darf weder ein Paket am Halt
  vorbeilassen noch eine freigegebene Bestellung liegen lassen. Die Abfrage
  vor dem Label kostet einen Shop-Aufruf je Paket; das ist der Preis dafür,
  dass ein eben gesetzter Halt sicher greift.
- Die Halt-Einzelheiten sind eine eigene kleine Abfrage, kein Feld der
  Bestell-Abfrage: sie braucht das Recht auf Fulfillment-Aufträge, und
  daran darf der Bestell-Import nie scheitern. Fehlt das Recht, entscheidet
  der Anzeige-Status der Bestellung (Halt ohne Grund und Notiz).
- Ein Teil-Halt sperrt die ganze Lieferung — KRNL versendet eine Bestellung
  nicht in Stücken am Halt vorbei.
- Grund und Notiz bleiben nach dem Aufheben stehen und erscheinen als
  „Hinweis aus Shopify" beim Packen: der Anlass des Halts („Kabel
  beilegen") ist meist genau das, was der Packer wissen muss.
- Versendet und danach angehalten: die Versand-Rückmeldung meldet per
  Telegram und wiederholt, statt still zu überspringen.

Doku: [module/integrationen.md](module/integrationen.md) (Fulfillment-Halt);
Migration 0134.

## 2026-11-23 — Stückliste kopieren: Zuordnungen über Attribut und Wert

**Anlass:** Vier neue Tastaturen (Native 1800 HE und MX, je als Founders)
mit vier Stücklisten, die sich fast alles teilen. Bisher: viermal Zeile
für Zeile.

**Entschieden:**
- `fertigung.stueckliste_kopieren` kopiert eine Stückliste auf ein anderes
  Produkt: Positionen, Arbeitsgänge, Kuppelprodukte, Verbrauchsregel.
- Die „gilt nur für …"-Zuordnungen hängen an den Attributwerten des
  jeweiligen Produkts. Die Kopie hängt sie über **Attribut + Wert** um —
  derselbe Wert, sonst gleicher Name ohne Groß-/Kleinschreibung.
- **Nie stillschweigend „gilt für alle":** Fehlt ein Wert am Zielprodukt,
  entfällt er; bleibt einer Position keine Zuordnung, wird sie nicht
  übernommen. Beides steht in der Meldung. Eine Position ohne Filter wäre
  sonst plötzlich in jeder Variante — Silber-Switches in einem Board ohne
  Silber.
- Nur auf Produkte **ohne** aktive Stückliste: eine zweite aktive
  Stückliste würde still ignoriert (`resolve_bom` nimmt die älteste).
- Die Meldung warnt, wenn dem Zielprodukt die Routen fehlen — aus Shopify
  übernommene Produkte haben sie nicht, und ohne sie entsteht kein
  Fertigungsauftrag.

**Umgesetzt:** Registry `fertigung.ts` + Ausführung, Knopf „Kopieren" auf
`/fertigung/stuecklisten/[id]`, `tests/prozesse/stueckliste-kopieren.test.ts`;
docs/module/fertigung.md, release-neue-produkte.md (A1).

## 2026-11-23 — Klärfälle gesammelt auflösen; Switch-Packungen sind Verkaufsartikel mit Stückliste

**Anlass:** Seit dem 18.11. standen über 200 Shop-Bestellungen als
Entwurf — zwei neue Shop-Produkte ohne Artikelnummer („Meinungsmache"-
Keycaps, HE/MX Switch Tester), die KRNL nicht kannte. Ohne Bestätigung
gibt es keine Reservierung und keinen Fertigungsauftrag; auflösen ließ
sich das nur Zeile für Zeile (215 Zeilen). Der Betreiber: „Bau die
Sammelaktion."

**Entschieden:**
- **Eine Zuordnung je Shop-Artikel** (`integrationen.klaerfaelle_aufloesen`):
  Gruppe ist die Shop-Variante, ohne sie SKU + Titel. Die Zuordnung wird an
  der Variante gespeichert, alle offenen Zeilen werden aufgelöst.
- **Nachziehen je Bestellung als Job** (`shopify_bestellung_nachziehen`),
  nicht in der Anfrage: 200 Abrufe im Shop passen in keinen Klick, ein
  gedrosselter Abruf wiederholt sich von selbst, jeder Lauf steht im
  Monitor. Auflösung und Jobs entstehen in einer Transaktion.
- Der Import erkennt beim Nachziehen jetzt auch Positionen ganz ohne
  Shop-Variante und ohne Artikelnummer über den Titel.
- Die Einzelauflösung bleibt für Sonderfälle.
- **Switches verkauft der Shop als Packung** (Antwort des Betreibers) —
  sie werden deshalb NICHT mit den einzelnen Switches zusammengeführt,
  sondern sind Verkaufsartikel mit Stückliste (1 Packung = N Switches);
  ergänzt den Eintrag „Ein Teil ist ein Artikel" vom selben Tag.

**Umgesetzt:** Registry `integrationen.ts` + Ausführung, Job-Katalog,
`import.ts`, Karte „Klärfälle je Shop-Artikel" auf `/integrationen`,
`tests/prozesse/klaerfaelle.test.ts`; docs/module/integrationen.md,
go-live-leitfaden.md, release-neue-produkte.md.

## 2026-11-23 — Ein Teil ist ein Artikel; der Einzelverkauf ist eine Regel, kein zweiter Bestand

**Anlass (Betreiber):** In Odoo waren Gehäuse eigene Artikel mit SKU, im
Shop stehen dieselben Gehäuse als Varianten mit Verkaufsnamen („Case
Yellow" gegen „Phoenix Gold") — in KRNL liegen sie dadurch doppelt, der
Bestand auf der Odoo-Kopie, der Shop-Artikel auf 0. Frage: Verkaufsartikel
und Material trennen? Einwand gegen „ein Artikel": Im Einzelverkauf soll
weniger angeboten werden als da ist — die Marge am Board ist höher, und
Gehäuse dürfen den Boards nicht weggekauft werden.

**Entschieden:**
- **Ein physisches Teil = ein Artikel = ein Bestand.** Getrennt ist nur
  das Angebot (Name, Preis, Shop-Eintrag). Zwei Artikel für dasselbe Teil
  heißen: jemand muss umbuchen und abgleichen.
- **Montierte oder gepackte Ware bleibt Verkaufsartikel über Stückliste**
  (Tastaturen, Barebones, Sondereditionen, Switch Tester) — wie bisher.
- **Die Menge am Shop-Eintrag eines Teils ist eine Regel über dem einen
  Bestand** (0133): Rückhalt für die Fertigung und Höchstmenge im
  Einzelverkauf. Tastaturen rechnen weiter mit dem vollen freien Bestand.
  Die bestehende Schwelle „aus unter N" bleibt die Notreserve für alles.
- Die doppelten Artikel werden über „Doppelte Artikel zusammenführen"
  (Odoo-Übernahme) zu einem — außer wo der Shop eine andere Einheit
  verkauft (Switches als Packung): dort bleibt es Verkaufsartikel mit
  Stückliste.
- Sonderedition: der Fertigungsauftrag reserviert die Teile, die
  verkaufbare Menge aller anderen Produkte sinkt von selbst — kein eigener
  Bestand nötig.

**Offen:** Im Kontingent-Modus (release-neue-produkte.md, S3) ist der
Einzelverkauf ein weiterer Abnehmer desselben Teils; bis dahin kann die
Summe aus Einzelverkauf und Tastaturen den Bestand übersteigen.

**Umgesetzt:** Migration 0133 (`shop_rueckhalt`, `shop_hoechstmenge`,
`shop_einzelverkauf`), `verkauf.shop_variante_setzen`, Verkauf →
Shop-Verfügbarkeit (Lagerware und Ersatzteile), `tests/fertigung.test.ts`;
docs/module/integrationen.md, go-live-leitfaden.md.

## 2026-11-13 — Umstieg auf zod 4 (Lücke GHSA-mrhx-c7xc-m3w5)

**Anlass:** `npm audit` und der neue Sicherheits-Check melden eine hohe
Lücke in zod (< 4.6.6: Speicher läuft voll beim Prüfen übergroßer
Sammlungen). Für zod 3 gibt es keinen Fix; der Betreiber: „ja, raus".

**Entschieden:** zod 3.25 → 4.6.7. Die Registry prüft jede Eingabe mit zod,
deshalb sind die stillen Verhaltensänderungen ausdrücklich abgefangen und
mit Tests festgehalten (`tests/zod-hilfen.test.ts`):
- **`.partial()` füllt jetzt Standardwerte.** „Angebot ändern" hätte
  fehlende Werkzeug- und Musterkosten auf 0 gesetzt. Dafür gibt es
  `ohneVorgaben(felder)` — alle Felder optional, ohne Vorgabe.
- **`error` am Schema gilt für alle Prüfungen des Feldes.** Das frühere
  `invalid_type_error` ist jetzt `error: typFehler('…')`, damit „zu klein"
  nicht die Typ-Meldung bekommt.
- **`.uuid()` prüft streng nach RFC.** Alle IDs nutzen `.guid()` (jede
  8-4-4-4-12-Kennung), wie bisher.
- **`.describe()` wandert nicht mehr durch `.optional()`/`.default()`.**
  Generierte Masken und der KI-Aktionskatalog suchen die Beschreibung von
  außen nach innen (`beschreibungVon`).
- **`.refine()` hüllt nicht mehr ein, `.transform()` ist eine Pipe.** Die
  Schema-Introspektion (`schema-felder.ts`, `introspektion.ts`) ist darauf
  umgestellt; Vorgabe und Maximallänge kommen aus der öffentlichen API.
- **Standardmeldungen auf Deutsch** (`z.config(z.locales.de())`, geladen
  mit der Registry): statt „Required" steht „Ungültige Eingabe: erwartet
  string, erhalten undefined" — eigene Meldungen der Felder gehen weiter vor.
- `z.record(wert)` → `z.record(z.string(), wert)`; `errorMap`,
  `required_error` → `error`.

**Umgesetzt:** `registry/zod-hilfen.ts`, `registry/typen.ts`
(`AktionsSchema`), 19 Registry-Dateien, `schema-felder.ts`,
`introspektion.ts`; Konvention in docs/entwicklung.md.

## 2026-11-13 — Täglicher Sicherheits-Check in KRNL, Telegram nur bei Befunden

**Anlass (Betreiber):** „Eine tägliche Aufgabe für npm audit und ein kurzer
Sicherheits-Check jeden Tag, kurz, nicht teuer — bei Problemen per Telegram
an mich." Der erste Versuch war eine geplante Claude-Aufgabe; sie kostet je
Lauf (Testlauf 0,38 $), sieht die Produktion nicht und kann kein Telegram
senden. Die wöchentliche CI-Prüfung meldet sich nur als roter Lauf auf
GitHub.

**Entschieden:**
- Der Check läuft **in KRNL** (Cron `sicherheit` täglich 5:40 UTC, Job
  `sicherheits_check`): kein laufender Preis, Telegram ist schon da.
- Geprüft wird die **ausgelieferte Lockfile** (reist im Bundle mit) gegen
  die Advisory-Datenbank der npm-Registry — dieselbe Quelle wie
  `npm audit`, gemeldet ab „hoch". Dazu: fehlende Betriebs-Geheimnisse,
  aktives Startkonto, Admins ohne zweiten Faktor, ab 30 Fehlanmeldungen
  oder 60 Fehlsuchen im Retourenportal in 24 Stunden.
- **Nachricht nur bei Befunden**, Art `sicherheit` (0132), Schlüssel je Tag:
  solange ein Punkt offen ist, kommt die Erinnerung jeden Morgen einmal.
  Schalter unter Einstellungen → Benachrichtigungen, Standard an.
- **Revidiert** den Satz aus dem Eintrag 2026-10-18 („KRNL ruft zur
  Laufzeit keine Registry an"): einmal täglich geht jetzt eine Anfrage mit
  Paketnamen und Versionen an `registry.npmjs.org`. Der Produktivgang-Punkt
  zeigt weiter den Stand aus dem Build; CI-Wächter und Dependabot bleiben.
- Gestörte Dienste meldet weiter der Dienste-Wächter, kaputte Buchungen
  der Daten-TÜV — der Check wiederholt beides nicht.
- Die geplante Claude-Aufgabe ist wieder gelöscht.

**Umgesetzt:** `modules/einstellungen/sicherheits-check.ts` (pur) und
`sicherheits-lauf.ts`, Migration 0132, Cron-Route, `vercel.json`,
Job-Katalog, Schalter in `integrationen/benachrichtigungen.ts` und der
Registry; `tests/sicherheits-check.test.ts`; docs/betrieb.md,
docs/module/integrationen.md.

## 2026-11-13 — Stichtag ohne Rechnungen und Gutschriften

**Anlass (Betreiber):** „Rechnungen und Gutschriften lassen wir erstmal
außen vor, schalten wir später scharf." Der Stand vor dem Stichtag zeigte
die Rechnungsseite als größten Block offener Punkte (Nummernkreise bei 1,
Probelauf nicht ausgewertet, Firmendaten für den Rechnungsfuß, sevDesk).

**Entschieden:**
- Der Stichtag (Odoo schreibgeschützt, Shopify „schreiben", Versand über
  KRNL) läuft **ohne** eigene Rechnungen. sevDesk stellt weiter aus, der
  Rechnungsmodus bleibt im Probelauf; „scharf" ist ein eigener, späterer
  Schritt mit Nummernkreisen, Probelauf löschen und sevDesk abschalten.
- Die Produktivgang-Seite zeigt das als „zurückgestellt" (grau) statt rot:
  Rechnungsmodus `test`/`aus`, Nummernkreise bei 1 solange nicht scharf.
  Die Einrichtungsaufgaben zur Rechnung (`RECHNUNG_AUFGABEN`:
  Nummernkreis, Rechnungs-App, DATEV-Konten, Mailversand, Probelauf)
  zählen erst mit „scharf"; sie bleiben als Aufgaben stehen.
- Unverändert rot bleibt, was auch ohne Rechnungen gilt: Firmendaten,
  zweiter Faktor, Shopify-Modus, Anbindungen.
- Revidiert die Stichtags-Reihenfolge aus dem Eintrag 2026-10-17
  („Go-live über den API-Weg"): die Rechnungsschritte fallen dort heraus.

**Umgesetzt:** `modules/einstellungen/produktivgang.ts`, Seite
`/einstellungen/produktivgang`, `tests/produktivgang.test.ts`;
docs/go-live.md §7 und §7c, docs/module/einstellungen.md.

## 2026-10-18 — Sicherheitsreview der öffentlichen Oberflächen

**Anlass:** Zusammen mit dem Abhängigkeits-Wächter wurden alle ohne
Anmeldung erreichbaren Wege durchgesehen: App Proxy (Reparaturformular,
Retourenportal), Shopify- und 17TRACK-Webhooks, `/api/cron`, Login mit
zweitem Faktor, Server Actions, `src/proxy.ts`. Ergebnis: keine hohen
Befunde. Signaturen sind zeitkonstant geprüft, SQL läuft durchgehend
parametrisiert, Shop-Seiten kodieren jeden Wert, Sitzungs- und
Passwortbehandlung sind solide.

**Behoben in diesem Commit:**
- Retourenportal: Drossel der Bestellsuche (eigener Eintrag oben).
- Reparaturformular: Obergrenze über alle Absender (30 Anfragen in 10
  Minuten, `DROSSEL_GESAMT`) — vorher nur 5 je E-Mail, also mit wechselnden
  Adressen unbegrenzt, und jede Anfrage schickt eine Bestätigungsmail.
- App Proxy: der Attrappen-Schlüssel (`SHOPIFY_FAKE=1` ohne Secret) gilt
  unter `NODE_ENV=production` nicht mehr — ein Konfigurationsfehler hätte
  sonst signierte Anfragen mit fremder Kunden-ID erlaubt.
- Retourenportal: Datenbank-Interna (Constraint-, Spalten-, Syntaxfehler)
  gehen nicht mehr als Meldung an den Kunden, nur die fachlichen Sätze aus
  `retoure_anlegen`.

**Bewusst vertagt (niedrig, eigene Entscheidung nötig):**
- 17TRACK-Webhook ohne Replay-Schutz (Signatur ja, keine Dedupe) — der
  Stundenabruf korrigiert alte Stände; ein Dedupe-Schlüssel wie bei Shopify
  wäre der nächste Schritt.
- KI-SQL-Werkzeug sperrt Tabellen per Wortliste; sauberer wäre eine eigene
  Datenbankrolle mit `GRANT SELECT` nur auf Fachtabellen.
- `SESSION_SECRET` fehlt → Drossel- und Backup-Code-Hashes nutzen das
  bekannte Salz `krnl`; hart fehlschlagen wie bei `geheimnis.ts` wäre
  konsequenter.
- Kein CSP-Header (bereits bewusst vertagt), keine Sitzungsrotation,
  X-Forwarded-For im Docker-Betrieb nur mit eigenem Reverse-Proxy
  belastbar (betrieb.md).

## 2026-10-18 — Sicherheit der Abhängigkeiten: Audit-Wächter, Dependabot, Produktivgang-Punkt

**Anlass:** Frage des Betreibers, ob Abhängigkeiten und Infrastruktur auf
bekannte Lücken überwacht werden. Antwort war nein: die CI prüfte Linter,
Typen, Tests und Build, aber kein `npm audit`; es gab weder Dependabot noch
einen Prüfpunkt in KRNL. `npm audit` meldete zu dem Zeitpunkt vier Lücken,
eine kritische in Next 16.3.0 (RCE über `next/image`, `next/og` und
Windows-Server, SSRF in der Bildoptimierung) — nichts davon traf die
eingesetzten Funktionen, aber es hätte niemand gemerkt.

**Entschieden:**
- **Update zuerst:** Next 16.4.2, `npm audit` ohne Befunde (eigener Commit).
- **Wächter in der CI:** `npm audit --audit-level=high` direkt nach
  `npm ci`. Eine hohe oder kritische Lücke macht die Prüfung rot, auch ohne
  Codeänderung: der Workflow läuft zusätzlich jeden Montag (`schedule`) auf
  dem Hauptzweig. Mittlere und niedrige Befunde blockieren nicht.
- **Dependabot** (`.github/dependabot.yml`): Sicherheitsupdates sofort,
  Versionspflege wöchentlich als PR, Minor und Patch gebündelt, Major
  einzeln; GitHub Actions ebenfalls. Gemergt wird von Hand, die CI prüft.
- **Produktivgang-Punkt „Abhängigkeiten ohne bekannte Lücke":** der
  Vercel-Build (und die CI) führt `scripts/audit-stand.ts` aus und schreibt
  das Ergebnis nach `src/modules/einstellungen/audit-stand.json`; die Seite
  zeigt den Stand der **ausgelieferten Fassung** (rot ab hoch, grau wenn
  ohne Prüfung gebaut, rot mit Hinweis wenn die Prüfung im Build scheiterte).
  Es ist bewusst kein Live-Abruf: KRNL ruft zur Laufzeit keine Registry an.
  Die JSON im Repo bleibt der neutrale Stand (`geprueftAm: null`); der
  Build überschreibt sie lokal, nicht im Commit.
- **Infrastruktur:** Supabase-Advisors wurden gelesen (nur Hinweise:
  `search_path` an 39 SQL-Funktionen nicht fixiert, `btree_gist` im Schema
  `public`, fehlende FK-Indizes). Beides ist für KRNL ohne exponierte Data
  API und ohne fremde Rollen unkritisch und bleibt vorerst so; eine
  Fixierung des `search_path` wäre eine eigene Migration über alle
  Funktionen. Vercel-Firewall und Deployment-Schutz konnten in dieser
  Sitzung nicht abgefragt werden (Lesezugriff abgelehnt) — offen.

**Umgesetzt:** `.github/workflows/check.yml`, `.github/dependabot.yml`,
`scripts/audit-stand.ts`, `package.json` (`audit:stand`, `vercel-build`),
`modules/einstellungen/produktivgang.ts`, `tests/produktivgang.test.ts`;
Doku in docs/entwicklung.md (Wächter), docs/betrieb.md, docs/module/einstellungen.md.

## 2026-10-18 — Retourenportal: Fehlversuche der Bestellsuche drosseln

**Anlass:** Nachfrage des Betreibers, ob die Abfrage von Bestellnummern im
Portal sicher ist. Nummer + E-Mail mussten passen, jede falsche Kombination
bekam dieselbe Antwort, Absenden war gedrosselt — die **Suche** davor aber
nicht. Wer eine E-Mail-Adresse kennt, konnte Bestellnummern automatisiert
durchprobieren und so die Bestellungen einer Person samt Artikeln sehen
(keine Adressen, keine Preise — trotzdem ein Datenleck).

**Entschieden:** Fehlversuche der Suche zählen pseudonym je E-Mail, je
Bestellnummer und je Shop-Kunde (Hash mit `SESSION_SECRET`, Tabelle
`portal_suchversuche`, 0131; Muster der Login-Drossel). Ab 10 Fehlversuchen
in einer Stunde ist die Suche für diese Kennung gesperrt — der Kunde sieht
„zu viele Versuche", Status 429; Unbeteiligte bleiben frei. Keine Drossel
über die IP, weil alle Aufrufe über Shopify kommen. Die Tabelle räumt sich
beim Zählen selbst auf (älter als ein Tag) und ist für das KI-SQL-Werkzeug
gesperrt.

**Umgesetzt:** `modules/versand/retoure-eingang.ts`, Proxy-Route,
`tests/prozesse/retouren.test.ts`; Doku in docs/module/retouren.md und
docs/website.md.

## 2026-10-18 — Listen: Seitenaufteilung mit Auswahl 10 / 25 / 100

**Anlass:** Nutzerwunsch „Listen brauchen Pagination und angezeigte Objekte
10 / 25 / 100". Bisher gab es feste 50 Zeilen mit ‹ › (Eintrag
2026-10-17), und mehrere wachsende Listen hatten noch gar keine
Seitenaufteilung.

**Entschieden:**
- Die Seitengröße ist wählbar: 10, 25 oder 100, Standard 25. Sie steht als
  `?pro=` in der Adresse, wie die Filter. Fremde Werte fallen auf 25 zurück.
- Unter der Liste stehen „21–30 von 158", „Anzeigen 10 · 25 · 100" und
  die Seitenzahlen mit Lücken (1 … 4 5 6 … 16).
- Die Leiste erscheint erst ab mehr als 10 Einträgen.
- Die Größe bleibt beim Blättern und Filtern erhalten. GET-Suchformulare
  tragen sie über `<GroesseBehalten>` mit.
- Nachgerüstet wurden Stücklisten, Demontage, Werkzeuge, Wiedervorlagen,
  Kurshistorie, Posteingang, Abwesenheiten, Zeiterfassung (Buchungen
  heute), Versand (Sendungen), Beschaffung (Vorschläge), Steuertermine,
  Bestandsbewertung (je Variante) sowie Prozesse → Aktionen, diese mit
  neuer Suche.
- Kennzahlen und Summen, die zuvor über die geladenen Zeilen liefen, rechnen
  jetzt über alle Daten (Abwesenheiten, Zeiterfassung, Bewertung).
- Bezahlte Steuertermine zeigen die neuesten zuerst.
- **Bewusst ohne Seiten:** Arbeitswarteschlangen (Versandbereit, Gewichte
  fehlen, Meldebestand-Regeln), kurze Stammdaten- und Einstellungstabellen,
  Verträge (die Kacheln brauchen alle Zeilen) und die Shop-Verfügbarkeit
  (Projektübersicht, keine Liste).

**Umgesetzt:** `modules/shared/seiten.ts` (`SEITE_GROESSEN`,
`groesseHref`, `seitenZahlen`), `components/seiten.tsx`; Wächter und
Tests in `tests/seiten.test.ts`; Konvention in docs/entwicklung.md.

## 2026-10-18 — Paket U6: Tabellen als Karten am Handy, Kopfleiste dreizeilig

**Anlass:** UX-Audit M17 (m07#1, m01#2/#3, m04#1, m08#2, m10#2/#3):
Positionstabellen waren am Handy nur seitlich wischbar (Preis
angeschnitten), die Kopfleiste quetschte Arbeitsplatz-Auswahl und Knöpfe.

**Entschieden:**
- `TableWrap karten`: bis 560 px wird jede Zeile eine Karte, jede Zelle
  „Spaltenkopf: Wert" (Beschriftung aus dem `<thead>`, gesetzt von
  `KartenTabelle`; bis zur Hydration bleibt die Tabelle quer scrollbar).
  Summenzeilen stehen als Paar nebeneinander. Eingebaut in den
  Hauptlisten Verkauf, Rechnungen, Einkauf, Lager, Reparatur, Kontakte,
  Produkte und in den Positionen des Verkaufsauftrags.
- Kopfleiste am Handy in drei Zeilen: Menü/Zustand/Arbeitsplatz/Befehle,
  das Scanfeld über die ganze Breite, darunter Fehler melden, KI und das
  Erscheinungsbild.

## 2026-10-18 — Paket U5: Farbe nach Handlungsbedarf, Display nur für Live

**Anlass:** UX-Audit M7/M15 (010#1, 105#2, 110#1, 112#1, 113#3, 602#1,
902#2): Jede Zahl der Übersicht stand in Orange (geerbte Linkfarbe), egal
ob Störung oder Routine; schwarze Display-Flächen trugen Anschriften,
Kennzahlen, Shopify-IDs und Fehlerbilder — der stärkste Kontrast für oft
unwichtigen Inhalt.

**Entschieden:**
- Übersicht: Kachelzahlen in Tinte; überfällig/Störung als gelbe Fläche
  mit gelber Zahl, Entscheidungen (Freigaben, Unterdeckung) mit violetter
  Zahl (`.kachel`, `.kachel-warn`, `.kachel-wichtig`).
- `.info-panel`: helle Karte für Kopfdaten, Anschriften, Kennzahlen, IDs,
  Verläufe und Etikettenvorschau (Rechnungsliste, Rechnung, Verkauf-Detail,
  Reparatur-Fehlerbild, Lager-Zulauf, Retouren-QR, Variante,
  Sendungsverfolgung). Das schwarze Display bleibt Live-Zuständen
  (Scanner, Packtisch, Werkstattanzeige) und Maschinenausgabe (SQL, JSON).
- Nebenbei: Reparatur-Filter „Alle" groß und im einheitlichen
  Filter-Schild (600#3).

## 2026-10-18 — Paket U4: Anlegen in der Schublade, einheitliche Filter

**Anlass:** UX-Audit M4/M11 (300#5, 310#1, 401#3, 410#1, 480#2, 600#3,
900#2, 910#2, m05#1): Anlegeformulare standen über (oder dauerhaft unter)
der Liste und nahmen die prominenteste Fläche ein; am Handy begann die
Liste erst nach ~700 px. Aktive Filter sahen auf drei Arten aus (Leuchte,
Akzentkante, Primärtaste).

**Entschieden:**
- `Schublade` (`src/components/schublade.tsx`): „+ Neu …" im Seitenkopf,
  das Formular fährt von rechts heraus (natives popover wie das
  Fehler-Panel, öffnet vor der Hydration, Auswahlfelder darin
  funktionieren). Eingebaut in Fertigung, Stücklisten, Einkauf,
  Einkaufsprojekte, Lieferantenverträge, Werkzeuge, Reparatur, Produkte,
  Kontakte und Aufgaben. Die Rechte-Bedingungen (`darf`) bleiben am Knopf.
- Aktiver Filter = dunkles Schild (`a.btn[aria-current]`, eine CSS-Regel
  für alle Listen); die Inline-Akzentkanten und Primär-Umschalter sind
  weg. Verkauf zeigt Zähler je Filter.

## 2026-10-18 — Paket U3: Statusleiste, empfohlener Schritt, ⋯-Menü, Ablauf unten

**Anlass:** UX-Audit M1–M3, M5 (102#1/#7, 103#2, 213#1/#2, 301#2, 601#1,
853#2): Der Zustand stand nur als kleines Etikett (oft die Belegart), das
Prozessdiagramm stand 600 px groß vor dem Inhalt, „Als Nächstes möglich"
zeigte alle Schritte gleich grau, Stornieren stand rot neben der
Primäraktion. Der Betreiber hat den Beleg-Entwurf freigegeben.

**Entschieden:**
- **Statusleiste** (`src/components/statusleiste.tsx`, Logik pur in
  `src/modules/prozesse/statusleiste.ts`): die Stufen kommen aus der
  aktiven Prozessversion — nicht optionale Schritte mit Zustand nach
  `sequence`, ohne Abbruch-Zustände (Storno, Ablehnung, Verwerfen). Der
  Belegstatus bleibt die einzige Wahrheit; steht der Beleg abseits (z. B.
  storniert), sagt die Leiste das in einem Satz. Folgestufen ohne eigenen
  Zustand liefert die Seite (Verkauf: Geliefert, Berechnet; Einkauf:
  Wareneingang, Rechnung); es ist immer höchstens eine Stufe aktuell.
- **Prozess-Panel** = Statusleiste mit den nächsten Schritten: der erste
  erlaubte Schritt des regulären Wegs ist primär (eine Entscheidung mit
  Befugnis violett), Sonderwege normal, Abbruch-Wege im ⋯-Menü. Das
  Diagramm steht als eingeklappter „Ablauf" am Seitenende
  (`ProzessPanel nurDiagramm`) und wird nur dort berechnet.
- **⋯-Menü** (`src/components/mehr-menue.tsx`, natives `<details>`):
  Sperren, Stornieren, Zurücksetzen, Druckansicht und Etikett wandern aus
  den Köpfen von Verkauf, Fertigung, Einkauf, Lager und Reparatur.
- Reparatur: läuft der Prozess, führen Statusleiste und Schritte; die
  alten Kopf-Knöpfe bleiben nur als Rückfall ohne aktiven Prozess.
- Seiten: Verkauf, Fertigung, Einkauf, Kundenrechnung, Reparatur, Lager,
  Retoure, Ticket, Fixkosten-Vertrag; die reinen Diagramm-Seiten (Einkauf,
  Vorgänge) bekommen den eingeklappten Ablauf.
- Test: tests/statusleiste.test.ts. Doku: [prozesse.md](prozesse.md).

## 2026-10-18 — Paket U1: Beschriftungen und Schilder in Satzschreibung

**Anlass:** UX-Audit M8 (000-login#4, A00-rahmen#6, d01#1): Labels,
Tabellenköpfe, Kennzahl-Titel und Statusschilder standen in 10–10,5 px
gesperrten Mono-Versalien — schwer lesbar, besonders im Lager. Der
Betreiber hat die Entwürfe mit Schildern in Satzschreibung freigegeben.

**Entschieden:**
- `.mono-label`, `th`, Feldbeschriftungen, `.stat .label`, Theme-Schalter
  und die Auswahl-Beschriftungen: Geist in Satzschreibung, 12–13 px.
  Mono bleibt für Nummern und Codes (`.mono`), Versalien bleiben Marke
  und Instrumenten-Display (geschlossene Liste im Wächter).
- Statusschilder (`.badge`): 12 px, Satzschreibung, farbige Fläche ohne
  Rahmen (neutral behält den Rahmen). Handgeschriebene Schildtexte, die
  klein beginnen, bekommen per `::first-letter` einen großen Anfang.
- Wächter: tests/theme-tokens.test.ts „Versalien nur für Marke und
  Display".
- Nebenbei: `badge ok` (keine Variante) → `badge success` in der
  Rechnungsliste.

## 2026-10-18 — Layout-Umbau nach freigegebenen Entwürfen; Paket U2 Rahmen

**Anlass:** Der Betreiber hat die Layout-Entwürfe (Design-Canvas „KRNL
Layout-Entwürfe": Beleg-Detail, Liste, Übersicht, Handy, Seitenleiste)
freigegeben, inklusive Statusschilder in Satzschreibung. Umsetzung in
Paketen U1–U6, je Paket ein Eintrag; Grundlage sind die Muster M1–M18 des
UX-Audits (design/ux-audit/README.md).

**Entschieden (U2, Rahmen):**
- Die Gruppe der aktuellen Seite steht in der Seitenleiste immer offen
  (A00#2); bewusst zugeklappt bleibt sie in der Sitzung zu. Gruppenköpfe
  in Satzschreibung statt Mono-Versalien.
- „Scannen" ist ein normaler Eintrag — Violett bleibt Entscheidungen
  vorbehalten (A00#1, M15). Sprechen bleibt orange markiert.
- Der Fertigungszähler zählt keine Entwürfe mehr — wie die Übersicht
  (010#2: 271 statt 308 war keine handlungsrelevante Zahl).
- „Fehler melden" und „KI" sind Knöpfe in der Kopfleiste statt Reiter am
  rechten Rand, die Inhalt verdeckten (M18). Strg+K gehört allein dem
  Befehlsfeld (vorher fokussierte es zugleich das Scanfeld; F2 bleibt
  fürs Scanfeld).
- Am Handy schwebt das Befehlsfeld der Übersicht nicht mehr über den
  Kacheln (m01#1, M17).

## 2026-10-17 — Go-live über den API-Weg; Produktivgang-Seite prüft sich selbst

**Anlass:** Der Go-live-Plan (go-live.md §7) verlangte noch die Dump-
Choreografie: Odoo einfrieren, Prod leerräumen, Komplett-Import. Seit
2026-09-29 ist der gewählte Weg aber die selektive Übernahme per API, und
KRNL läuft schon produktiv. Offene Aufgabe #17; der Betreiber hat den Bau
freigegeben.

**Entschieden:**
- Der Stichtag ist eine Reihe von Schaltern an der laufenden Instanz:
  letzte Odoo-Übernahme, Odoo schreibgeschützt, Nummernkreise RE-/GU-,
  Rechnungsmodus „scharf" (sevDesk-Ausgabe aus), Shopify „schreiben".
  Das Cutover-Runbook in migration-odoo.md bleibt als Werkzeug für eine
  leere Instanz (als historisch markiert).
- Neue Seite **Einstellungen → Produktivgang**: 14 Prüfpunkte als Ampel
  (rot = vor dem Stichtag erledigen, grau = bewusst nicht eingerichtet,
  grün = bereit), jede Zeile verlinkt dorthin, wo man sie erledigt; dazu
  die Handarbeit, die KRNL nicht sieht (PITR, AV-Vertrag, Vercel, Odoo,
  sevDesk, Sendcloud). Nur lesend — keine neue Schreibaktion; der Knopf
  „Dienste jetzt prüfen" nutzt `einstellungen.dienste_pruefen`.
- Logik pur in `src/modules/einstellungen/produktivgang.ts`, Test
  `tests/produktivgang.test.ts`.
- Doku: [go-live.md](go-live.md) §7, [module/einstellungen.md](module/einstellungen.md),
  [migration-odoo.md](migration-odoo.md).

## 2026-10-17 — Shop-Rechnung bezahlt nur, wenn Shopify nichts mehr offen meldet

**Anlass:** Punkt 3 der Vorlage [auftragsaenderung.md](vorlagen/auftragsaenderung.md):
Jede Shop-Rechnung entstand „bezahlt". Nach einer Bestelländerung mit
Aufpreis meldet Shopify `PARTIALLY_PAID`, bis der Kunde nachzahlt — die
Forderung war in KRNL unsichtbar. Der Betreiber hat entschieden: offen mit
Restbetrag, schließt beim nächsten Shopify-Update.

**Entschieden:**
- 0130: `sales_orders.shopify_zahlstatus`/`shopify_offen` (Import schreibt
  beides, Feld `totalOutstandingSet`), `kundenrechnungen.shop_offen` =
  Restbetrag. `kundenrechnung_offen` rechnet bei Shop-Rechnungen mit dem
  Rest statt dem Brutto.
- Keine Schein-Zahlung im Zahlungsregister für den Teil, den Shopify schon
  hat — das ist kein Bankeingang. Abweichung vom Plan (dort „Zahlung
  verbuchen"), weil vollständig bezahlte Shop-Rechnungen auch keine
  Zahlung haben.
- `kundenrechnung_shop_abgleich` verteilt den offenen Betrag auf die
  offenen Shop-Rechnungen des Auftrags (neueste zuerst) und schließt, was
  bezahlt ist; der Import ruft ihn bei jedem `orders/updated`.
- Offene Shop-Rechnungen bekommen das reguläre Zahlungsziel und stehen in
  Forderungen und Mahnliste wie jede offene Rechnung. Das PDF nennt den
  Rest und verweist auf die Zahlungsaufforderung des Shops.
- Ohne Angabe von Shopify (ältere Antworten, Attrappen) bleibt es bei
  „bezahlt"; teil- und voll erstattete Bestellungen melden nichts offen.
- Tests: tests/prozesse/shop-zahlstatus.test.ts. Doku:
  [module/verkauf.md](module/verkauf.md).

## 2026-10-17 — Kontrast auch für Links, Warnton und Display-Kopf

**Anlass:** Beim Nachziehen des Design-System-Artifacts fielen drei weitere
Textpaare knapp unter 4,5:1 auf: `accent-text` (Links) auf `bg`/`surface-2`
4,2–4,3:1, `warn` 4,1–4,2:1, Display-Kopfzeile #6a6c70 3,65:1.

**Entschieden:** dieselbe Regel wie im Eintrag darunter, nur nachdunkeln:
hell `--accent-text` #b8431a → #b14019, hell `--warn` #8a6516 → #825f15,
Display-Kopf #85878c. Der Kontrast-Wächter prüft jetzt zusätzlich
`accent-text` und die Töne success/warn/danger/info auf allen Gründen samt
`-soft` sowie `display-text` auf `display`. Offen bleiben die Nicht-Text-
Paare Fokusrahmen und `border-strong` (Ziel 3:1), notiert im Design-System.

## 2026-10-17 — Design: KRNL-Stil bleibt; Text-Kontrast ≥ 4,5:1 mit Wächter

**Anlass:** Offene Design-Frage aus dem UX-Audit: KRNL-Stil beibehalten oder
die ANVIL-Marke einfließen lassen? Dazu zwei Kontrastlücken (Design-System-
Abgleich): gedämpfter Text auf der Werkbank 2,75:1, Weiß auf Orange in der
Primärtaste 3,1:1 (hell) bzw. 2,8:1 (dunkel). Ziel für Text ist 4,5:1.

**Entschieden (Betreiber):**
- Der **KRNL-Stil bleibt** (Werkbank, Hairlines, Orange führt, Violett
  antwortet). Die ANVIL-Marke bleibt dem Shop.
- Hell `--text-muted` `#8a8a84` → `#656561` (4,6–5,0:1 auf allen Gründen);
  dunkel bestand schon.
- Neues Token `--accent-fill` (hell `#c94a1c`, dunkel `#c44a1a`) nur für
  Flächen mit weißer Schrift: Primärtaste und Senden-Knopf (≥ 4,7:1).
  `--accent` bleibt für LEDs, Balken und Marker — das „Glühen" bleibt hell.
  Hover dunkelt ab statt aufzuhellen, damit der Kontrast hält.
- Wächter: `tests/theme-tokens.test.ts` rechnet den WCAG-Kontrast für
  Text-, Akzent- und Schlüsselschalter-Paare in hell und dunkel.
- Doku: [entwicklung.md](entwicklung.md) (Wächtertabelle), Design-System-
  Artifact (Kontrast-Checkliste).

## 2026-10-17 — Auftragsänderung nach der Bestätigung: Shopify führt (Option c)

**Anlass:** Bestätigte Aufträge waren in KRNL frei änderbar (UX-Audit
103#1, 105#1), obwohl Shop-Änderungen schon per Webhook ankommen. Die
Entscheidungsvorlage [auftragsaenderung.md](vorlagen/auftragsaenderung.md)
stellte (a) nur Entwurf, (b) Änderungsmaske, (c) Shopify als einzige Quelle
zur Wahl. Der Betreiber hat (c) gewählt.

**Entschieden:**
- Shop-Aufträge ändert nur Shopify. KRNL lehnt „Position
  hinzufügen/entfernen“ ab und verweist auf den Shopify-Admin; Positionen,
  Lieferung, Fertigung und Belege zieht der Import nach (0115).
- Aufträge in KRNL (B2B) bleiben änderbar, solange keine Zeile geliefert
  ist. Danach: Retoure oder neuer Auftrag.
- Umsetzung: 0129 `sales_order_positionen_aenderbar` (Grund) und
  `sales_order_guard_positionen` (Aktionen), Seite `/verkauf/[id]`.
- Tests: tests/prozesse/verkauf-positionen.test.ts, Prozess-Fixture
  Verkauf (Shop-Auftrag).
- Offen und bewusst später: Preisänderung an bestehender B2B-Zeile
  (Option b für B2B) und die Fragen an die Steuerberatung.
- Doku: [module/verkauf.md](module/verkauf.md).

## 2026-10-17 — Schreibschutz aus dem Status

**Anlass (UX-Audit):** Erledigte und stornierte Fertigungsaufträge,
gebuchte Transfers und versendete Reparaturen boten weiter
„Verantwortlich/Dringend — Übernehmen“ an, und der Server nahm es an.

**Entschieden:**
- `ENDZUSTAENDE` je Belegart in format.ts ist die eine Quelle für
  „abgeschlossen“.
- Die Aktionen `fertigung.auftrag_details`, `lager.transfer_details` und
  `reparatur.details` lehnen abgeschlossene Belege ab
  (`schreibschutzPruefen`). Die Seiten zeigen dann nur noch
  Verantwortlichen und Dringend mit Grund an.
- Einkaufsprojekte und Sendungen sperrten ihre Eingaben schon über den
  Status.
- Tests: tests/prozesse/schreibschutz.test.ts; der Zustandstabellen-
  Wächter prüft, dass jeder Endzustand ein echter Zustand ist.
- Doku: [entwicklung.md](entwicklung.md).

## 2026-10-17 — Plural statt Klammer-Plural

**Anlass (UX-Audit):** Rund hundert Texte schrieben „3 Position(en)“,
„1 Fertigungsauftrag/-aufträge“, „Job(s)“ — in Meldungen, Verlauf und auf
Seiten.

**Entschieden:** `plural(n, eins, viele)` in format.ts (Zahl deutsch
formatiert), in SQL `plural_text` (Migration 0128, sechs Funktionen neu
definiert). Wo ein Verb folgt, steht es in beiden Formen. Der Wächter
tests/plural.test.ts verbietet Klammer- und Schrägstrich-Plurale im Code
und in der jeweils neuesten SQL-Funktion (Kommentare ausgenommen). Doku:
[entwicklung.md](entwicklung.md).

## 2026-10-17 — Eine Regel für „überfällig“

**Anlass (UX-Audit):** Termine, die ein Jahr zurücklagen, sahen aus wie
künftige. Betroffen waren Fertigung, Transfers, Zulauf, Reparaturen (seit
Monaten „repariert“, nie versendet) und Steuern. Wo „überfällig“
berechnet wurde, geschah das jeweils anders. `/finanzen` färbte eine
Zahlung schon am Fälligkeitstag rot, weil `new Date('JJJJ-MM-TT')` UTC-
Mitternacht ist.

**Entschieden:**
- `ueberfaellig(termin, erledigt)` in format.ts zählt ab dem Tag nach dem
  Termin nach Berliner Kalendertag; `heuteBerlin()` liefert den Stichtag.
- Das Schild `<Ueberfaellig>` („überfällig · 12 Tage“) steht in
  Fertigung, Transfers, Zulauf, Reparaturen, Steuern und Verträgen (offene
  Rate).
- Einen Filter „Überfällig“ in SQL bekommen Fertigung, Transfers und
  Reparaturen.
- Der Wächter `tests/ueberfaellig.test.ts` prüft die Regel, verbietet
  eigene Vergleiche und verlangt das Schild in den Terminlisten.
- Doku: [entwicklung.md](entwicklung.md).

## 2026-10-17 — Seitenaufteilung statt stummer Limits

**Anlass (UX-Audit):** Haupt-Listen schnitten bei 200 bzw. 300 Zeilen ohne
Hinweis ab. Ein Beispiel: Fertigung mit 316 Aufträgen zeigte unter „Alle“
nur 200, erledigte nie. Mehrere Seiten filterten und zählten erst
nachträglich über die geladenen Zeilen. Bestellungen („Zu senden“,
„Verspätet“), Bestand („Unterdeckung“) und Fertigung („nur startbare“)
lieferten damit falsche Zähler, sobald es mehr Belege als das Limit gab.

**Entschieden:**
- 50 Zeilen je Seite mit Gesamtzahl („1–50 von 318 ‹ ›“). Die Filter
  bleiben beim Blättern erhalten.
- Filter und Zähler laufen in der Abfrage.
- Umgebaut wurden Verkauf, Rechnungen, Fertigung (stabile Sortierung nach
  Nummer), Bestellungen, Transfers, Bestand, Lose, Produkte, Kontakte,
  Reparaturen, Retouren, Tickets, Vorgänge (und je Prozess),
  Lieferantenrechnungen, Lieferanten, Entwürfe, Projekte, Sendungen,
  Muster, Verträge und Transaktionen.
- Arbeitslisten und Detailseiten mit kleinem Limit stehen als begründete
  Ausnahmen im Wächter `tests/seiten.test.ts`.
- Die Aktionsliste der Prozesse (Katalog ohne Limit) bekommt Suche und
  Gruppierung mit der UI-Überarbeitung.
- Doku: [entwicklung.md](entwicklung.md).

## 2026-10-17 — Deutsche Zahlen in Texten; US-Datumsfelder waren ein Audit-Artefakt

**Anlass (UX-Audit):** Verlauf und Meldungen zeigten „1.0000 ×",
„Zahlung 35.70 € erfasst", „Zins 469.61", „25.0 kg … 300.00 €", Kurse mit
Punkt. Dazu meldete der Audit native Datumsfelder im Format „10/17/2026".

**Entschieden:**
- Datumsfelder: **keine eigene Datumskomponente.** Nachgestellt mit
  Chromium: Mit Browsersprache Deutsch (`--lang=de-DE`) zeigt das native
  Feld 17.10.2026, nur der Headless-Standard zeigt 10/17/2026. Die Befunde
  sind als Audit-Artefakt verworfen (ebenso Dateiauswahl „Choose File" und
  Zahlenfelder mit Punkt).
- SQL: neue Funktion `zahl_text(wert, stellen)` (Tausenderpunkt,
  Dezimalkomma, ohne überflüssige Nullen); zehn Funktionen schreiben ihre
  Texte jetzt über `zahl_text`/`money_text` (Migration 0127). Betroffen sind
  Fertigmeldung, Meldebestand, Darlehensrate, Sendungskosten, Freigabe,
  Zahlplan, Retourenprüfung, Zahlungen.
- Code: `money()` statt `toFixed(2) €` (zwölf Stellen), `kurs()` für
  Wechselkurse, Vorgangsfelder typgerecht (Zahl, Datum, Ja/Nein).
- Wächter `tests/zahlen-format.test.ts`: kein `toFixed` vor „€" im Code; in
  der jeweils neuesten SQL-Funktionsdefinition kein `%s €` und kein
  `to_char` mit G/D. Bestehende Verlaufseinträge bleiben, wie sie sind.
- Doku: [entwicklung.md](entwicklung.md).

## 2026-10-17 — Zustandstabelle: eine Quelle für Statusbeschriftungen, „Storniert" statt „Abgebrochen"

**Anlass (UX-Audit, Muster „ein Zustand, mehrere Wörter"):** Etwa zehn
Seiten führten eigene Status-Maps (Tickets, Personal, Outbox, Retouren-
Prüfung, Prozess-Läufe, Einkaufs-Konstanten). Folgen: rohe Codes ohne
Umlaut („STOEREND", „uebersprungen"), derselbe Zustand mit zwei Wörtern
(Kopf „Abgebrochen", Verlauf „Storniert"), „Genehmigt" mal grün, mal neutral.

**Entschieden:** `LABELS` in `src/modules/shared/format.ts` ist die einzige
Quelle (neue Arten u. a. `ticket`, `job`, `webhook`, `aufgabe`,
`prozess_instanz`, `retoure_pruefung`, `absence_art`, `beschaeftigung`);
`tone(wert, art)` kennt Belegarten (Retoure „genehmigt" = Zwischenschritt).
`cancel` heißt bei Verkauf, Einkauf, Transfer, Fertigung, Reparatur
einheitlich **„Storniert"** — so heißt der Vorgang im Verlauf und in den
Knöpfen; das Einkaufsprojekt bleibt „Abgebrochen" (ein Vorhaben wird
abgebrochen, kein Beleg storniert). Wächter tests/zustandstabelle.test.ts:
(a) jeder Wert jedes Status-Enums hat ein Label (Abgleich gegen `pg_enum`),
(b) keine lokalen Status-Maps mit eigenen Texten (geschlossene
Ausnahmeliste). Doku: [entwicklung.md](entwicklung.md).

## 2026-10-17 — Änderungen von Hand am bestätigten Auftrag ziehen Lieferung und Fertigung nach

**Anlass (Recherche zur Entscheidungsvorlage Auftragsänderung):**
`verkauf.position_entfernen` löschte die Zeile, ließ aber die Lieferbewegung
stehen — die Ware wäre versendet und mit der Lieferung berechnet worden.
`verkauf.position_hinzufuegen` legte keine Lieferbewegung und keinen
Fertigungsauftrag an. `sales_order_lieferung_angleichen` (0115) ist laut
Kommentar für Shop-Änderungen „oder von Hand" gedacht, wurde von Hand aber
nie gerufen.

**Entschieden:** Beide Aktionen rufen die Funktion nach der Änderung (im
Entwurf tut sie nichts). Das ist ein Fehler-Fix, keine Grundsatzentscheidung
— ob ein bestätigter Auftrag überhaupt geändert werden darf, bleibt offen:
[vorlagen/auftragsaenderung.md](vorlagen/auftragsaenderung.md). Test in
tests/prozesse/verkauf-positionen.test.ts, Doku in
[module/verkauf.md](module/verkauf.md).

## 2026-10-17 — Nachfrage an die Fertigung auch bei von Hand gebuchter Lieferung

**Anlass (UX-Audit, Code-Prüfung):** Die Nachfrage „Fertigung noch
durchführen?" entstand nur, wenn der Shop extern versendet meldete. Wer in
KRNL die Lieferung bucht, obwohl der Fertigungsauftrag offen ist (Überbuchen
ist erlaubt, Entscheidung zum Audit-Befund 502), ließ den Auftrag ohne Frage
offen — Material nie verbraucht, Erzeugnis im Minus.

**Entschieden:** Dieselbe Nachfrage (eigener Titel „Versendet ohne
Fertigmeldung: …", gleicher Antwortweg Fertig melden/Stornieren) entsteht
direkt nach dem Warenausgang in Lager und Packtisch und im Abgleich — aber
nur, wenn keine Lieferung des Auftrags mehr offen ist (Teillieferung: der
offene Fertigungsauftrag gehört zur Restlieferung) und erst für Lieferungen
ab heute (`NACHFRAGE_KRNL_AB`), damit Altfälle keinen Schwall Aufgaben
auslösen. Tests: tests/prozesse/fertigung-nachfrage-krnl.test.ts,
tests/extern-versand.test.ts. Doku: [module/fertigung.md](module/fertigung.md).

## 2026-10-17 — Umsatzplan-Trend nur aus vollständigem Vorjahresfenster

**Anlass (UX-Audit, Code-Prüfung):** Der Trend teilte drei aktuelle Monate
durch das Vorjahresfenster — fehlten dort Monate, standen drei gegen einen,
der Faktor lief bis zur Kappung 4 und vervielfachte die Vorschläge.

**Entschieden:** Trend nur, wenn alle drei Vorjahresmonate Umsatz haben,
sonst 1 (Vorjahresmonat unverändert). Migration 0126, Test in
tests/finanzen.test.ts, Doku in [prozesse.md](prozesse.md).

## 2026-10-17 — Dunkelmodus: beide Wege setzen dieselben Tokens (Wächter)

**Anlass (Design-System-Abgleich):** Der System-Dunkelmodus
(`prefers-color-scheme`) vergaß `--wichtig*` — Violett blieb die helle
Variante auf dunklem Grund (Kontrast 2,1:1), nur wer den Dunkelmodus
ausdrücklich wählte, sah es richtig.

**Entschieden:** Fehlende Tokens ergänzt; der Wächter
tests/theme-tokens.test.ts verlangt, dass `:root[data-theme='dark']` und der
System-Block dieselben Variablen mit denselben Werten setzen.

## 2026-10-17 — Rechnung über 0 € ist ausgeglichen; Retoure-Restmenge je Aufruf

**Anlass (UX-Audit, Code-Prüfung):** Eine Lieferung mit Gesamtbetrag 0 €
erzeugte eine *offene* Rechnung, die nichts schloss und die mahnbar war.
`retoure_anlegen` ließ die gerade entstehende Retoure aus der Summe heraus —
dieselbe Zeile zweimal in einem Aufruf überstieg die Liefermenge; der Knopf
„Retoure anlegen" stand auch dann noch da, wenn alles schon zurückging.

**Entschieden:** 0-€-Rechnungen entstehen als `bezahlt` (ausgeglichen);
`kundenrechnung_mahnen` lehnt Rechnungen ohne offenen Betrag ab (0124).
Bestehende 0-€-Rechnungen ändert keine Migration — Betriebsdaten fasst nur
der Mensch an (von Hand als bezahlt markieren). Retouren zählen die eigenen,
schon erfassten Zeilen mit; `retoure_restmenge(auftrag)` steuert den Knopf
(0125). Tests: tests/prozesse/rechnung-null-retoure-rest.test.ts. Doku:
[module/verkauf.md](module/verkauf.md), [module/retouren.md](module/retouren.md).

## 2026-10-17 — Cashflow zählt nur bestätigte Bestellungen

**Anlass (UX-Audit, Code-Prüfung):** Die Prognose und die Liste „Fällig"
nahmen Zahlplan-Raten jeder nicht stornierten Bestellung — auch Anfragen und
Entwürfe (Rate „bei Bestellung" sofort fällig, Fremdwährung mangels
eingefrorenem Kurs 1:1). Gesperrte (`done`) Bestellungen mit offener Rate
fielen dagegen heraus.

**Entschieden:** Zahlplan-Raten und Restobligo zählen genau für bestätigte
Bestellungen (`purchase`, `done`). Eine Anfrage ist kein Zahlungsversprechen;
gesperrt heißt „abgeschlossen bearbeitet", nicht „bezahlt". Migration 0123
(`finanz_prognose`, `finanz_faellig`), Test in tests/finanzen.test.ts, Doku
in [prozesse.md](prozesse.md) (Umsatzplan + Prognose).

## 2026-10-17 — Fehlender Wechselkurs rechnet nicht mehr still 1:1

**Anlass (UX-Audit, Code-Prüfung):** `exchange_rate_at` fällt ohne Kurs auf 1
zurück. Beim Bestätigen einer CHF- oder GBP-Bestellung wurde so 1:1 eingefroren
— Einstand, Bewertung und Zahlungen in Euro waren falsch, ohne Fehler.

**Entschieden:** Wo ein Eurobetrag festgeschrieben wird, gilt der Kurs strikt
(`exchange_rate_strikt`, Migration 0122): Bestellung bestätigen, Zahlung in
Fremdwährung, Nebenkosten. Ohne Kurs kommt ein Fehler mit Hinweis
(„Einkauf → Kurse, EZB-Kurse holen"); ein Entwurf bleibt erfassbar.
Prognosen und Anzeigen rechnen weiter mit `exchange_rate_at` als Schätzung;
die Kurse-Seite zeigt fehlende Kurse über `exchange_rate_kurs` (NULL statt 1).
Doku: [module/einkauf.md](module/einkauf.md).

## 2026-10-17 — Vorsteuer-Standard nach Lieferantenland

**Anlass (UX-Audit, Code-Prüfung):** Bestellzeilen bekamen die Einkaufssteuer
des Produkts, ohne Produktsteuer pauschal 19 % — auch bei Lieferanten in China
(Bestellung über 37.800 CNY zeigte 44.982 CNY brutto). Der überhöhte Wert floss
in Zahlplan, Cashflow-Prognose und Fremdkapitalbedarf.

**Entschieden:** Lieferant mit Land ≠ DE → Bestellzeile ohne Steuer (0 %),
denn er stellt keine deutsche Umsatzsteuer in Rechnung (Drittland: EUSt erst
beim Zoll, über Sendung/Zollbescheid; EU: innergemeinschaftlicher Erwerb, die
Erwerbsteuer meldet der Käufer selbst). Inland unverändert: Produktsteuer,
sonst 19 %. Gilt für neue Zeilen (`einkauf_steuersatz`/`einkauf_steuer_id`,
Migration 0121); bestehende Bestellungen bleiben, wie sie sind. Die
steuerliche Buchung von EUSt/Erwerbsteuer bleibt Sache der
Buchhaltungsanbindung (auf Hold). Doku: [module/einkauf.md](module/einkauf.md).

## 2026-10-17 — Gelieferte oder abgerechnete Auftragspositionen sind nicht mehr löschbar

**Anlass (UX-Audit, Code-Prüfung):** `verkauf.position_entfernen` prüfte nur
„gesperrt/storniert" und löschte auch geliefert oder fakturierte Zeilen hart —
Rechnungs- und Retourenzeilen verloren ihren Bezug.

**Entschieden:** Eine Position mit Liefermenge, Rechnungszeile oder Retoure
bleibt; Korrektur über Retoure bzw. Gutschrift (`sales_order_line_entfernbar`,
`sales_order_line_guard_entfernen`, Migration 0120; das Formular zeigt dann
kein „Entfernen"). **Bewusst nicht entschieden:** wie Aufträge nach der
Bestätigung grundsätzlich geändert werden (Zeilen dazu, Aufpreis) — dafür gibt
es eine Entscheidungsvorlage (`docs/vorlagen/auftragsaenderung.md`); bis dahin
bleibt das übrige Verhalten unverändert. Doku: [module/verkauf.md](module/verkauf.md).

## 2026-10-17 — Retouren als Prozess: Portal im Shop, Prüfung mit Rückbuchung, Erstattung bleibt in Shopify, überflüssige Fertigung entfällt

**Anlass (Betreiber):** Retouren liefen bisher lose (Label von Hand, Paket
ohne Zuordnung, Rückbuchung am Transfer „wenn jemand dran denkt").
Gewünscht: abbilden wie die Reparatur — Portal, Genehmigung, Label,
Eingang, Prüfung, Rückbuchung als Fertigprodukt; ein verkaufsfähiges Board
wird wieder verkauft, und die Fertigung erfährt, dass sie es nicht bauen
muss.

**Entschieden (Betreiber):**

- **Erstattung bleibt im Shopify-Admin.** KRNL liest sie am Bestell-Webhook
  ab (ganz erstattet oder Gesamtbetrag unter dem Stand bei der Anfrage) und
  schreibt nichts an den Shop.
- **Prüfergebnisse:** verkaufsfähig, B-Ware, defekt. B-Ware und Defekt
  werden nur **markiert** — ein gemeinsamer Ort `WH/B-Ware`, der nirgends
  zählt (Typ `inventory_loss`: nicht im freien Bestand, nicht für Shopify,
  nicht reservierbar). Keine Demontage, kein Ausschuss-Ort.
- **Nur Shop-Aufträge.**
- **Fertigung schließen,** wenn die Retoure eingegangen, geprüft und im Shop
  erstattet ist: nicht begonnene Fertigungsaufträge, deren Lieferung der
  verkaufsfähige Rückläufer jetzt deckt, werden storniert (höchstens die
  zurückgekommene Menge), das Team Fertigung bekommt eine Aufgabe.

**Dazu entschieden (Umsetzung):**

- Bereich **Versand** — Eingang und Prüfung macht das Lager, die Rolle Lager
  schreibt Versand. Prozess, Registry und Seiten unter `/versand/retouren`.
- Portal über die **bestehende Shop-App** „reparatur" (Unterpfad
  `/retoure`), keine zweite App. Ausweis: Bestellnummer + E-Mail der
  Bestellung oder angemeldeter Kunde; einheitliche „nicht gefunden"-Meldung.
- Rückbuchung erst mit der **Prüfung**, nicht beim Eingang — erst dann steht
  fest, wohin die Ware gehört. Verkaufsfähig ist sofort wieder verkaufbar.
- `confirm_sales_order` rechnet **nur Rückläufer gegen Made-to-Order**:
  verkaufsfähig geprüfte, noch nicht wiederverwendete Retouren-Mengen
  (`retoure_positionen.wiederverwendet`). Sonst würde ein Rückläufer ohne
  wartenden Auftrag beim nächsten Auftrag doppelt gebaut. Gewöhnlicher
  Fertigbestand ersetzt bewusst weiterhin keine Fertigung — die Regel „MTO
  beschafft auftragsbezogen, auch bei Bestand" bleibt (Fertigung auf Lager,
  Abnahmetest, Odoo-Fertigbestand verlassen sich darauf).
- Der Shop-Storno nach Lieferung schreibt keinen Fehler „Retoure anlegen"
  mehr, wenn eine Retoure existiert.

Umgesetzt: Migration 0119, Registry `versand.retoure_*`
(`registry/versand-retoure.ts`), Portal (`modules/versand/retoure-*`,
App-Proxy-Route), Webhook (`import.ts`), Scanner, Zulauf, Mails
(`send_return_request_email`, `send_return_rejected_email`, Label-Mail mit
Retourennummer). Doku: [module/retouren.md](module/retouren.md),
[prozesse.md](prozesse.md), [website.md](website.md),
[module/versand.md](module/versand.md),
[module/fertigung.md](module/fertigung.md), [go-live.md](go-live.md).
Nachweis: Fixture `retoure`, `tests/prozesse/retouren.test.ts`.

## 2026-10-16 — Buchhaltungsanbindung zurückgestellt: sevDesk und Pathway laufen unverändert, bis der Probelauf steht

**Entschieden (Betreiber):** Die Frage, wie KRNL-Rechnungen in die
Buchhaltung gelangen (DATEV-Buchungsstapel, Debitorenkonten je Zahlungsart,
Abgleich mit Pathway, sevDesk-API für den Probelauf-Vergleich), wird
**jetzt nicht** bearbeitet. sevDesk (Rechnungsausgang) und Pathway
(Zahlungstransaktionen: Shopify-Auszahlungen, PayPal, Gebühren) laufen
unverändert weiter; KRNL bleibt im Rechnungs-Probelauf. Der DATEV-Export
aus KRNL wird bis zur Klärung nicht benutzt.

**Festgehalten für später** (Rechercheergebnis, nicht geprüft am Konto):
Pathway kann laut eigener Doku nicht nur Zahlungen, sondern auch
Ausgangsrechnungen aus Shopify erzeugen und über den DATEV-
Buchungsdatenservice übertragen (Rechnungsnummer in Belegfeld 1 bzw.
Zusatzinformationen). Bevor KRNL die Rechnungsseite übernimmt, ist deshalb
mit Steuerberatung und Pathway zu klären, welches System die
Ausgangsrechnungen bucht und gegen welche Debitoren-/Verrechnungskonten
Pathway die Auszahlungen ausgleicht — sonst wird doppelt gebucht oder es
bleiben offene Posten. Das ist der eine Abstimmungspunkt; erst danach lohnt
ein Debitorenkonto je Zahlungsart in KRNL. Betroffene Einrichtungsaufgabe:
`datev_konten`.

## 2026-10-16 — Korrektur: Rechnungsausgang heute aus sevDesk, Transaktionen über Pathway

**Befund (Betreiber):** Die Einträge zu Kundenrechnungen und Probelauf
(0115–0117, oben) gingen von einer „Shopify-Rechnungs-App" aus. Richtig
ist: ANVIL stellt Ausgangsrechnungen heute mit **sevDesk** (nur dafür), die
übrigen Transaktionen laufen über **Pathway**. Die bekannten Nummern
RE-7812/GU-1416 stammen aus sevDesk.

**Entschieden:** Schlüssel der Einrichtungsaufgaben bleiben (sie hängen an
bestehenden Aufgaben), Titel und Beschreibungen werden berichtigt
(Migration 0118, offene Aufgaben spiegeln den Text): Nummernkreise
schließen an sevDesk an, abgeschaltet wird der sevDesk-Rechnungsausgang,
der Probelauf vergleicht gegen den Shop-Gesamtbetrag und stichprobenartig
gegen die sevDesk-Rechnung. Neu in der DATEV-Aufgabe: Vor dem ersten
Buchungsstapel mit der Steuerberatung klären, wer die Ausgangsrechnungen
künftig an DATEV liefert (KRNL oder weiterhin Pathway), damit nichts doppelt
gebucht wird. Offen: ob ein lesender sevDesk-Abgleich (API) den Vergleich
je Rechnung automatisieren soll — Entscheidung des Betreibers.

## 2026-10-16 — Kundenrechnung erst im Probelauf: Testbelege parallel zum Shop, scharf erst nach Vergleich und Löschung

**Entschieden (Betreiber):** Die Rechnung aus KRNL (0115) geht nicht sofort
scharf. Jede Instanz startet im **Probelauf** (`settings.rechnung.modus =
'test'`): Mit jeder Lieferung entsteht eine Testrechnung, die sich exakt wie
eine echte verhält (Gutschrift bei Shop-Änderung, berechnete Mengen,
Zahlung, Mahnstufe), aber `probe = true` trägt, einen eigenen Nummernkreis
`PROBE-RE-`/`PROBE-GU-` nutzt, ein Banner im PDF hat und nirgends zählt
(DATEV, Fälligkeiten, Umsatz, Navigation). Die gültige Rechnung kommt
derweil weiter aus der Shopify-Rechnungs-App.

**Warum:** Nummernkreise sind lückenlos und DATEV bekommt, was einmal da
ist — ein Fehler in der ersten echten Rechnung wäre nicht korrigierbar,
sondern nur per Gutschrift reparierbar. Der Probelauf liefert den Beweis
über Wochen echter Lieferungen (Vergleich je Bestellung gegen
`sales_orders.shopify_brutto`, den Gesamtbetrag laut Shop), ohne einen
einzigen echten Beleg zu erzeugen.

**Regeln:**

- Testbelege und echte Belege mischen sich nie: `scharf` ist erst
  einstellbar, wenn `kundenrechnung_probelauf_loeschen()` den Probelauf
  entfernt hat (samt Zahlungen, mit Rückrechnung von `qty_invoiced` und
  Auftragsstatus, Probe-Kreise zurück auf 1). Echte Belege bleiben unberührt.
- Jede Auswertung über `kundenrechnungen` filtert `not probe` (Schema-Doku
  sagt es dem KI-Datenfrager); `finanz_faellig`, DATEV-Export und -Übergabe,
  Rechnungsliste und Navigationszähler tun es bereits.
- `rechnung_modus()` ist die eine Leseweise (Trigger, Seiten, Registry);
  `automatisch` bleibt als Spiegel für ältere Leser.
- Der Probelauf ist eine Einrichtungsaufgabe (`rechnung_probelauf`), die
  jeden Daten-Reset überlebt; Fixtures, Abnahmetest und der Ernstfall-Test
  setzen den Modus ausdrücklich auf `scharf`.

Umgesetzt: Migration 0117, `verkauf.rechnung_probelauf_loeschen`,
`einstellungen.rechnungen_setzen` (Modus statt Schalter), Importer
(`shopify_brutto`), Seiten Rechnungen/Beleg/Belege-Einstellungen, PDF.
Doku: [module/verkauf.md](module/verkauf.md) „Probelauf",
[module/einstellungen.md](module/einstellungen.md), [go-live.md](go-live.md)
§7c, [prozesse.md](prozesse.md). Nachweis:
`tests/prozesse/kundenrechnungen.test.ts`.

## 2026-10-16 — Seed-Administrator nur auf leerer Instanz

**Befund (Prod):** Das Seed-Konto `admin@example.com` war gelöscht und
stand wieder aktiv in der Datenbank. Ursache: `scripts/vorbereiten.ts` ruft
bei jedem Vercel-Build `scripts/seed.ts` auf, und der legte den
Administrator an, sobald genau diese Adresse fehlte — mit dem bekannten
Standardpasswort. Jeder Deploy nach dem Löschen hat das Konto zurückgebracht.
Benutzt wurde es nicht (keine Anmeldemeldung, keine Sitzung).

**Entschieden:** Der Seed legt den Administrator nur an, wenn **kein**
Benutzerkonto existiert (Erstinstallation). Sobald ein Konto da ist, tut der
Build nichts an Benutzern. Das Löschen des Seed-Kontos unter Einstellungen →
Benutzer ist damit endgültig. Umgesetzt in `scripts/seed.ts`; die
Go-live-Checkliste (§4) verweist darauf.

## 2026-10-16 — KI-Region als Betreiber-Einstellung: Standard bleibt, EU ist ein Schalter ohne stillen Rückfall

**Entschieden:** Wo die KI rechnet, ist eine Einstellung
(`settings.ki_region`, Registry `einstellungen.ki_region_setzen`), kein
Umbau je Kunde. **Standard** bleibt der bisherige Weg (Anthropic-API
direkt, OpenAI global) und die Vorgabe jeder Instanz. **EU** schaltet
Claude auf Amazon Bedrock mit EU-Inferenzprofil (`eu.`-Präfix,
Irland/Stockholm) und OpenAI auf `eu.api.openai.com` — Diktat, Ansage,
Realtime und den WebRTC-Aufbau eingeschlossen.

**Warum:** Die Datenschutz-Frage kommt bei jedem Kunden und jedem
öffentlichen Satz über KRNL. „Verarbeitung in der EU" muss ein Klick sein,
den der Betreiber selbst setzt und zurücknimmt — ohne dass Code oder
Deployment je Kunde auseinanderlaufen. Dieselben Modelle, dieselbe
Qualität, andere Region.

**Regeln:**

- Eine Fabrik für alle Claude-Aufrufe (`src/modules/ki/client.ts`); die
  Aufrufstellen kennen nur `client.messages` und das aufgelöste Modell.
  Neue KI-Funktionen bauen keinen eigenen Client.
- **Kein stiller Rückfall** von EU auf Standard: fehlt der AWS-Zugang,
  wirft der Aufruf mit Hinweis auf die Einstellung. Zurückschalten ist ein
  Klick; unbemerkt in eine andere Region zu wandern wäre ein Vertrauensbruch.
  Bereitschaftsprüfungen (Einkaufs-Agent, Dienste-Wächter) prüfen den Weg
  der eingestellten Region, nicht „irgendeinen Schlüssel" — ein fremder
  AWS-Zugang in der Umgebung macht den Standard-Weg nicht bereit.
- Katalogmodelle werden in Bedrock-Profile übersetzt (`BEDROCK_IDS`,
  datumslos ab der 4.6-Generation, Haiku 4.5 datiert); einzelne Profile
  und das Geo-Präfix sind per Env übersteuerbar, die Einstellungsseite zeigt
  die aufgelösten IDs. Der Dienste-Wächter prüft region-bewusst.
- Der Modellkatalog kennt jetzt auch Opus 5.5, Sonnet 5.5 und Haiku 5.5 —
  als Option, nicht als neue Vorgabe (Betreiber-Entscheidung: der heutige
  Stand bleibt, bis er bewusst geändert wird).
- Offen bleibt die Vertragsseite (AVV mit AWS/Anthropic und OpenAI, beim
  OpenAI-Projekt ZDR/MAM) — steht im Go-live-Plan, nicht im Code.
- Der Bedrock-Client bringt eine eigene SDK-Fassung mit (Peer-Anforderung
  neuer als das Haupt-SDK); die Aufrufstellen sind gegen das gemeinsame
  Messages-Interface typisiert. Ein gemeinsames SDK-Update ist ein späterer,
  getrennter Schritt.

**Umgesetzt/dokumentiert:** `src/modules/ki/region.ts` (pur, getestet in
`tests/ki-region.test.ts`), `src/modules/ki/client.ts`, alle Aufrufstellen
unter `src/modules/ki/`, Dienste-Wächter, Einstellungen → KI-Modelle,
Anbindungen (Variablen), Doku Modul KI (Region der Verarbeitung),
Einstellungen-Landkarte, Vercel-Variablen, Go-live 7c.

## 2026-10-16 — Einrichtungsaufgaben: Betreiber-Todos sind Struktur und überleben jeden Daten-Reset

**Entschieden:** Was der Betreiber vor dem Stichtag erledigen muss, steht
nicht mehr im Chat, sondern als Aufgabe in KRNL — und zwar aus einer
Liste, die wie Prozesse oder Lagerorte zur Struktur gehört (Tabelle
`einrichtungsaufgaben`, Migration 0116). Jede Zeile wird eine normale
Aufgabe für das Team Verwaltung mit Link auf die Seite, auf der sie
erledigt wird. Nach „Betriebsdaten löschen" oder dem Werkszustand legt der
Reset sie neu an; vorher Erledigtes bleibt bis dahin erledigt.

**Warum:** Der Betreiber setzt vor dem Livegang die Daten noch einmal
zurück. Eine Todo-Liste, die dabei mit verschwindet, ist keine. Eine
Liste im Code hätte beim Reset niemanden erreicht; eine Liste in der
Doku liest vor dem Stichtag niemand. Aufgaben sind die Projektion, die
alle schon sehen.

**Regeln:** Neue Betreiber-Todos kommen per Migration (Zeile +
`einrichtungsaufgaben_anlegen()`), nie als freie Server Action; abgehakt
wird über `aufgaben.erledigen`. Die erste Liste sind die Punkte der
Kundenrechnungen (Nummernkreise, Firmendaten, Shopify-Rechnungs-App,
DATEV-Konten, Mailversand). Doku: Prozesse → Einrichtungsaufgaben,
Go-Live-Plan 7c; Test in `tests/demodaten.test.ts`.

## 2026-10-16 — Reparaturauftrag druckbar: ein Blatt für Werkstatt und Kunde, Rahmen mit der Rechnung geteilt

**Entschieden:** Jeder Reparaturauftrag hat einen Ausdruck (PDF, Knopf im
Kopf der Reparaturseite): vor dem Abschluss „Reparaturauftrag" (Gerät
annehmen, Fehlerbild, Teile, Befund-Linien, Unterschriften), danach
„Reparaturbericht" (gebuchte Teile mit Preisen bei kostenpflichtigen
Aufträgen, Verlauf). Die RMA-Nummer steht als Barcode darauf.

**Warum:** Die Werkstatt braucht ein Blatt am Gerät, der Kunde eine
Bestätigung bei Übergabe und Rückgabe. Ein Dokument mit statusabhängigem
Titel statt zweier Vorlagen — der Belegstatus bleibt die Zustandswahrheit.

**Umsetzung:** Der Belegrahmen der Kundenrechnung (Firmendaten,
Anschriftblock, Stile, Fuß mit Pflichtangaben, Seitenzahl) ist nach
`src/modules/shared/beleg-pdf.ts` gezogen; Rechnung und Reparaturauftrag
teilen ihn, künftige Belege (Lieferschein, Angebot) auch.
`src/modules/reparatur/auftrag-pdf.ts`, Route `/api/reparatur/[id]/pdf`
(lesend, Bereich Reparatur), Doku Modul Reparatur, Fixture-Lauf prüft das
Rendern.

## 2026-10-16 — Kundenrechnungen aus KRNL: Rechnung mit der Lieferung, Korrektur nur per Gutschrift, Shop-Änderungen folgen

**Entschieden:** Rechnungen an Kunden stellt KRNL aus, nicht mehr die
Shopify-Rechnungs-App (Migration 0115, Modul Verkauf → Kundenrechnungen).

**Warum:** Der alte Weg hatte eine Lücke, die uns bei jeder
Bestelländerung getroffen hat: Kunden tauschen nach der Bestellung
Switches, wählen ein anderes Case oder legen einen Artikel dazu. Shopify
änderte die Bestellung, die App erzeugte eine Gutschrift — und keine neue
Rechnung. Rechtlich falsch, und jedes Mal Handarbeit. Mit eigenen Belegen
hängt die Rechnung am einzigen Ereignis, das zählt: der Lieferung.

**Regeln:**

- **Die Rechnung entsteht mit der gebuchten Lieferung** (Trigger auf
  `stock_pickings`, Einstellung `rechnung.automatisch`). Shop-Aufträge sind
  damit bezahlt (Zahlung lief im Shop, Zahlungsart aus den Gateways);
  Firmenkunden bekommen eine offene Rechnung mit Zahlungsziel.
- **Vor dem Versand kostet eine Änderung nichts:** Shopify meldet
  `orders/updated`, Soll je Variante ist `currentQuantity`; Positionen,
  Lieferung und Fertigung ziehen nach (`sales_order_lieferung_angleichen`),
  kein Beleg entsteht, nichts wird gutgeschrieben.
- **Nach der Rechnung gibt es nur Gutschriften, nie Änderungen** (GoBD).
  Menge zurück → Gutschrift auf der jüngsten gültigen Rechnung
  (`kundenrechnung_aenderung_gutschreiben`); Ware dazu → zweite Lieferung
  → zweite Rechnung ohne Versand; Shop-Storno nach dem Versand → volle
  Storno-Gutschrift je Rechnung. Teilgutschrift lässt die Rechnung
  bestehen, Storno setzt sie auf `storniert` und bleibt im Nummernkreis.
- **Shopify führt weiterhin** bei Storno und Erstattung (0110); KRNL
  schreibt keine Belege in den Shop. Rechnungs-PDF an den Kunden ist ein
  späterer Schritt (Versand per Mail noch nicht gebaut).
- **Zahlung, Mahnung, DATEV:** Zahlungsregister (`quelle = 'kundenrechnung'`,
  Teilzahlungen), Mahnstufen 1–3 als PDF, offene Rechnungen und
  Gutschriften in `finanz_faellig`; DATEV-Buchungsstapel EXTF gegen
  Erlöskonten je Steuersatz, Kontenrahmen SKR03/SKR04 einstellbar.
- **Eine Rechnungszeile je Variante** auch bei mehreren Lieferbewegungen
  (nach einer Änderung sind es zwei Bewegungen 2 + 1 — der Kunde sieht
  „3 × Deskmat").
- Nummernkreise RE-/GU- sind setzbar (`sequence_setzen`), damit die
  Nummern nach den Shopify-Belegen (RE-7812, GU-1416) lückenlos weitergehen.

**Umgesetzt/dokumentiert:** `src/db/migrations/0115_kundenrechnungen.sql`,
Registry `verkauf.rechnung_*`/`verkauf.gutschrift_erstellen`/
`verkauf.datev_uebergeben`, `einstellungen.rechnungen_setzen`/
`nummernkreis_setzen`, Import `bestellaenderungNachziehen`,
`src/modules/verkauf/rechnung-pdf.ts`, `datev-export.ts`,
`/verkauf/rechnungen`; Doku Modul Verkauf, Integrationen, Einstellungen,
Abnahmetest (Modell um Rechnungen erweitert, Soll = Ist). Go-live-Punkt
7c abgehakt.

## 2026-10-15 — Abnahmetest ×10: zufällig, seedbar, das Modell als Orakel

**Anlass (Betreiber):** „Viel zu wenig Testdaten, ×10 mindestens, random."
Das feste Szenario (97 Schritte) ist von Hand nachrechenbar, aber als
Abnahme zu klein.

**Entschieden:** Ein seedbarer Generator (`tests/abnahme/zufall.ts`,
mulberry32) erzeugt denselben Schritt-Typ in beliebigem Umfang —
Standard Faktor 10 ≈ 900 Schritte, 185 Shop-Bestellungen, 44
Bestellungen, 20 Verträge, 3 Darlehen, zufällige Mengen, Preise, Kurse,
Teillieferungen, Stornos, Kündigungen. Machbarkeit erzwingt der Generator
nicht durch Regeln, sondern durch das **Rechenmodell als Orakel**: jeder
erzeugte Schritt wird sofort im Modell gebucht, der nächste fragt den
Modellstand (reserviert? versandbereit? frei?). Der Live-Lauf
(`tests/prozesse/abnahme-zufall.test.ts`, Interpreter in
`tests/abnahme/live.ts`) prüft dann das Orakel — Seed und Faktor über
`ABNAHME_SEED`/`ABNAHME_FAKTOR`, beide stehen im Testnamen, damit ein
roter Lauf nachstellbar ist. Teil des `npm run check` (~1 Min).

**Ergebnis:** Seed 20261015 ×10 — alle drei Monate Soll = Ist in jedem
Feld; weitere Seeds siehe [abnahmetest.md](abnahmetest.md). Der einzige
Fund war eine Generatorlücke (zwei Steuertermine derselben Art für
denselben Zeitraum, Unique-Constraint), kein Systemfehler. Das Modell
wurde für den Umfang um Darlehensarten (Rate, endfällig), mehrere Darlehen
und den Nachzahlungsfall von „Als bezahlt markieren" (Vorkasse deckt
nach Kursanstieg nicht) erweitert.

**Wo:** `tests/abnahme/zufall.ts`, `tests/abnahme/live.ts`,
`tests/prozesse/abnahme-zufall.test.ts`; [abnahmetest.md](abnahmetest.md).

## 2026-10-15 — Abnahmetest: drei Monate vorher gerechnet, live wiederholt, Feld für Feld verglichen

**Anlass (Betreiber):** „Das ist der letzte Test" — für jeden Beleg und
Prozessschritt über mehrere Monate vorher ausrechnen, wo welcher Wert
stehen muss (Bestand, Kosten, Umsätze, Cashflow, Verträge, die an Shopify
übergebenen Mengen), dann live im System wiederholen und vergleichen.

**Entschieden:** Der Abnahmetest besteht aus zwei unabhängigen
Rechnungen über denselben Plan. `tests/abnahme/szenario.ts` ist der Plan
als Daten (97 Schritte, Monate relativ zum Lauftag); `modell.ts`
rechnet ihn ohne Datenbank durch — mit den Rundungen der SQL-Funktionen
nachgebaut, nicht importiert; `tests/prozesse/abnahme.test.ts` spielt ihn
über Registry und Torwächter gegen eine frische Datenbank samt Shopify-,
DHL- und 17TRACK-Attrappe nach und vergleicht am Ende jedes Monats jeden
Wert des `Stand`-Objekts (`ist.ts` liest ihn über dieselben Funktionen wie
die Oberfläche). Eine Abweichung macht die Suite rot und nennt Pfad, Soll
und Ist für alle Felder zugleich. Teil des `npm run check`, dauert ~1 Min.

**Was der erste Lauf fand (Modell korrigiert, Verhalten dokumentiert):**
die Live-Reservierung (0086) gibt frei gewordene Ware auch an wartende
MTO-Lieferungen, deren eigener Fertigungsauftrag trotzdem baut;
Frachtzeilen werden nach Bestellmenge abgerechnet (0092); die Demontage
prüft nur den Bestand, nicht die Reservierung; die Vorkasse der
„Bestellung aus Beleg" steht ohne Bankkonto unter „Ohne Konto". Keine
dieser Beobachtungen ist falsch gerechnet — ob die MTO-Reservierung und
die Demontage-Prüfung so bleiben, ist eine Produktentscheidung (offen).

**Wo:** `tests/abnahme/`, `tests/abnahme-modell.test.ts`,
`tests/prozesse/abnahme.test.ts`; [abnahmetest.md](abnahmetest.md),
[entwicklung.md](entwicklung.md) (Wächter-Tabelle).

## 2026-10-15 — Nachfragen an die Fertigung sind eine Projektion: der Abgleich legt sie nach

**Anlass (Betreiber):** „Hab auf Abhaken geklickt, jetzt sind alle externen
weg." In der ersten Fassung ließ sich die Nachfrage ohne Buchung schließen;
die Fertigungsaufträge blieben offen, der Bestand im Minus — und niemand
fragte mehr danach.

**Entschieden:** Die Nachfrage ist keine eigenständige Zustandswahrheit,
sondern eine **Projektion aus den Belegen**: extern versendete Lieferung
plus noch offener Fertigungsauftrag ⇒ es muss eine offene Nachfrage
geben. Der Versand-Abgleich (alle 15 Minuten, Monitor-Knopf) legt fehlende
nach (`fertigungsNachfragenNachziehen`, Protokolleintrag am Auftrag). Kein
Eingriff in die Produktionsdaten von Hand: die fälschlich geschlossenen
Aufgaben bleiben als Historie stehen, die lebenden kommen von selbst
wieder — und lassen sich seit heute nicht mehr ohne Buchung schließen.

**Wo:** `verkauf/extern-versand.ts`, `integrationen/import.ts`
(versandAbgleichen), Fixture `shopify-versand.ts`;
[module/fertigung.md](module/fertigung.md).

## 2026-10-15 — Die Nachfrage „Fertigung noch durchführen?" wird gebucht, nicht abgehakt

**Anlass (Betreiber):** „Du hast für die Fertigungsaufträge einfach
Aufgaben erzeugt — das Abhaken stellt die Produktion nicht fertig?" Stimmt:
eine Aufgabe ist eine Frage an einen Menschen, der Belegstatus bleibt die
einzige Zustandswahrheit. Ein „Abhaken" ohne Buchung hätte so ausgesehen,
als wäre etwas erledigt, obwohl der Fertigungsauftrag offen und der
Bestand im Minus bleibt.

**Entschieden:**
- **Die Antwort ist die Buchung.** Die Karte auf `/fertigung` bietet je
  Auftrag „Ja, gebaut → fertig melden" (`fertigung.fertig_melden` mit
  Sollmengen, kein Rückstand) und „Nein, nicht gebaut → stornieren"
  (`fertigung.stornieren`); Aufträge mit manueller Verbrauchsart führen zum
  Auftrag, weil Ist-Mengen nötig sind. Kein „Abhaken" mehr auf der Karte.
- **`aufgaben.erledigen` verweigert die Nachfrage**, solange ein genannter
  Fertigungsauftrag offen ist — mit dem Hinweis, wo sie beantwortet wird.
  Sobald die Aufträge fertig oder storniert sind, hakt sie sich von selbst
  ab (Notiz „Fertigungsauftrag … fertig gemeldet/storniert").

**Wo:** Fertigungsseite, `fertigung/actions.ts` (produceMoDirekt),
`registry/aufgaben-ausfuehren.ts`, Fixture `shopify-versand.ts`;
[module/fertigung.md](module/fertigung.md).

## 2026-10-15 — Übersicht: Aufgaben als Kachel mit Zahl, nicht als Liste

**Anlass (Betreiber):** „In der Übersicht bitte die Aufgaben nur als Anzahl
anzeigen wie die anderen Kacheln, dann bei Klick reingehen — das ist mir
zu unübersichtlich." Revidiert damit den Teil der Entscheidung 0104
(2026-10-0x), der „Deine Aufgaben" als Liste über die Systemsignale stellte.

**Entschieden:** „Deine Aufgaben" ist die **erste Kachel** unter „Heute
anstehend" — Anzahl der eigenen offenen Aufgaben, dazu „n fällig" (heute
oder früher), violett (ein Mensch wartet), gelb sobald etwas überfällig
ist; Klick führt auf `/aufgaben`, wo abgehakt wird. Die Übersicht bleibt
eine Zeile Zahlen, kein Listen-Moloch; Zähler am Menüpunkt und Seite
`/aufgaben` bleiben wie sie sind.

**Wo:** `src/app/(erp)/page.tsx`; [module/personal.md](module/personal.md),
[prozesse.md](prozesse.md).

## 2026-10-15 — Ungespeicherte Eingaben sind sichtbar; „Speichern & bestätigen" an der Bestellung

**Anlass (Betreiber):** „Neue Bestellung angelegt, UPS Carrier und Tracking,
Einkäufer Tino — kein Tracking mehr drin, kein Tino, nur die Produkte."
Befund (Nutzungszähler): Bestellung anlegen 12:59:43, Produkt anlegen,
Position hinzufügen, **Bestätigen 13:00:31 — aber nie „Kopf ändern"**. Die
Details-Karte hat ein eigenes „Speichern"; getippt und dann oben
„Bestellung bestätigen" gedrückt — die Seite lädt neu, die Eingaben sind
stumm weg. Kein Datenfehler, eine Falle in der Oberfläche.

**Entschieden:**
- `ActionForm` bekommt `ungespeichertHinweis`: geänderte Eingaben zeigen
  „Änderungen noch nicht gespeichert", das Verlassen der Seite fragt nach.
  Eingeschaltet an der Details-Karte der Bestellung; weitere
  Bearbeitungsformulare mit eigenem Speichern folgen dem Muster.
- **„Speichern & bestätigen"** in der Details-Karte: erst
  `einkauf.kopf_aendern`, dann `einkauf.bestaetigen` — zwei geprüfte
  Registry-Aktionen, kein neuer Pfad. Der Kopf-Knopf bleibt für alle, die
  schon gespeichert haben.
- Nicht gemacht: Autosave bei jeder Eingabe (Requests je Tastendruck,
  halbfertige Werte im Beleg) und ein Sperren des Kopf-Knopfs über
  Formulargrenzen (Kopplung über Fenster-Zustand).

**Wo:** `components/action-button.tsx`, Bestellseite, `einkauf/actions.ts`;
[module/einkauf.md](module/einkauf.md).

## 2026-10-15 — Extern versendete Shop-Aufträge: alle offenen prüfen, Nachfragen dort, wo entschieden wird

**Anlass (Betreiber):** „Wo sehe ich jetzt die Fertigungsaufträge, die ich
abhaken kann? Ich bin Admin, sehe aber nicht die, die aus Shopify erledigt
sein müssten." Befund in Produktion: drei Nachfragen lagen unter Aufgaben →
„Alle offenen" (Team Fertigung — „Meine" zeigt nur eigene Teams), 18
weitere Shop-Aufträge waren **vor** der Umstellung versendet worden, und
der Abgleich nach `updated_at` sieht sie nie wieder.

**Entschieden:**
- **Versand-Abgleich offener Shop-Aufträge** (`versandAbgleichen`): jeder
  Shop-Auftrag mit offener Lieferung und ohne eigene Sendung wird einzeln
  frisch aus dem Shop geholt; der Cron nimmt reihum zehn je Lauf (Cursor),
  der Monitor-Knopf alle. Das ist das Sicherheitsnetz, das `updated_at`
  nicht sein kann.
- **Nachfragen stehen auf `/fertigung`**, nicht nur unter Aufgaben: Karte
  „Extern versendet — Fertigung noch durchführen?" mit Fertigungsauftrag,
  Status, Verkaufsauftrag — dort, wo die Entscheidung fällt.
- **Fertig melden / Stornieren hakt die Nachfrage ab** (mit Notiz, sobald
  alle genannten Aufträge fertig oder storniert sind) — eine Entscheidung,
  kein zweiter Klick.

**Wo:** `integrationen/import.ts`, Registry `integrationen.versand_abgleichen`,
`verkauf/extern-versand.ts` (fertigungsNachfrageAbhaken), Fertigungsseite,
Fixture `shopify-versand.ts`; [module/integrationen.md](module/integrationen.md),
[module/fertigung.md](module/fertigung.md), [module/verkauf.md](module/verkauf.md).

## 2026-10-15 — Zulauf meldet sich per Telegram, wenn jemand handeln muss

**Anlass (Betreiber):** „Das Paket ist heute angekommen bzw. abholbereit —
warum keine Telegram-Nachricht?" Die Verfolgung stand nur in KRNL; wer
nicht hinschaut, erfährt nichts.

**Entschieden:** Die Zulauf-Sendungsverfolgung reiht bei den Zuständen,
auf die jemand reagieren muss — **abholbereit, zugestellt, Zustellung
fehlgeschlagen, Problem, abgelaufen** — eine Telegram-Meldung in die
Benachrichtigungs-Outbox (Art `zulauf`, Migration 0114, Schalter unter
Einstellungen → Benachrichtigungen, Standard an): Sendung, Beleg mit
Lieferant, letztes Ereignis, Link. Genau einmal je Zustand (Schlüssel
`zulauf:<verfolgung>:<status>`); Zwischenstände („unterwegs") bleiben
stumm — das wäre Rauschen.

**Wo:** `zulauf-verfolgung.ts` (standUebernehmen), `benachrichtigungen.ts`
(textZulauf, Schalter), [module/integrationen.md](module/integrationen.md),
[module/einkauf.md](module/einkauf.md).

## 2026-10-15 — 17TRACK-Kontingent schonen: Anmeldung von Hand als Standard

**Anlass (Betreiber):** „200 sind free, ich will die erst nächstes Jahr
aufladen — das muss mindestens ein Jahr halten, also nicht so häufig
abfragen." Klärung: Das Kontingent (200, laut `getquota`) zählt
**angemeldete Sendungen**, nicht Abfragen — Abrufe und Webhooks kosten
nichts. Was das Kontingent verbraucht, ist die automatische Anmeldung
jeder Sendungsnummer (auch des DHL-Pakets vom deutschen Lieferanten, das
übermorgen ohnehin da ist).

**Entschieden:**
- **Vorgemerkt statt angemeldet:** Eine Sendungsnummer am Beleg kostet
  nichts mehr — Status `vorgemerkt` (0113). Angemeldet wird per
  **„Verfolgen (1 vom Kontingent)"** am Beleg; der Knopf nennt den Rest.
  Der Betreiber entscheidet, welche Sendung das Kontingent wert ist (die
  Seefracht aus Shenzhen ja, das Inlandspaket eher nicht).
- **Automatik als Einstellung** (`settings track17 {automatisch,
  reserve}`, Registry `einstellungen.sendungsverfolgung_setzen`), Standard aus; eine
  Reserve (20) stoppt die Automatik, bevor das Kontingent leer ist — von
  Hand geht es weiter, erschöpft sagt der Knopf es klar.
- **Kontingentstand gemerkt** (`settings track17_kontingent`): nach jeder
  Anmeldung und vom Wächter gelesen, von allen Seiten nur gezeigt — kein
  17TRACK-Aufruf je Seitenansicht.
- **Abfragerhythmus bleibt** (Nachfassen 5/15/45 min, stündlich frische,
  sonst alle sechs Stunden): er kostet kein Kontingent; mit 200 Sendungen
  im Jahr sind das im Schnitt unter zehn Aufrufe am Tag.

**Wo:** Migration 0113, `track17-einstellung.ts`, `zulauf-verfolgung.ts`,
Komponente `sendungsverfolgung.tsx`, Schnittstellen-Seite, Test
`tests/prozesse/zulauf-verfolgung.test.ts`;
[module/einkauf.md](module/einkauf.md), [module/integrationen.md](module/integrationen.md).

## 2026-10-15 — Erster Stand nach der Anmeldung: nachfassen statt sechs Stunden warten

**Anlass (Betreiber):** Erste echte Sendung (DHL, liegt laut DHL in der
Packstation): KRNL zeigte nur „Angemeldet · zuletzt abgefragt 11:47 (bei
der Anmeldung)" — „mit der Aussage kann ich nix anfangen". Befund im
Transaktionsprotokoll: `register` ok, der `gettrackinfo` 250 ms später
antwortet mit -18019909 „No tracking information at this time" — 17TRACK
sammelt nach der Anmeldung erst; Minuten später steht der Stand im
17TRACK-Portal. Der nächste Abruf wäre aber erst nach sechs Stunden gekommen.

**Entschieden:**
- **Nachfassen** (Job `track17_nachfassen`) nach 5, 15 und 45 Minuten,
  solange noch kein Stand da ist; der stündliche Abruf nimmt frische
  Sendungen (ohne Stand) **jede Stunde** mit. Das Budget bleibt klein
  (höchstens drei Zusatzaufrufe je neuer Sendung), der erste Stand ist
  in Minuten da statt in Stunden.
- **Sagen, was los ist:** „Angemeldet" allein ist keine Aussage. Die
  Zeile heißt jetzt „Angemeldet · 17TRACK sammelt noch" und nennt die
  nächste Abfrage (Uhrzeit des Nachfassens, sonst „spätestens in einer
  Stunde"); „Jetzt abfragen" ohne Daten antwortet „noch keine Daten —
  KRNL fasst in 5 Minuten nach" statt „kennt die Nummer nicht".
- **Deutsche Ereignistexte:** Anmeldung mit `lang: de` — Carrier mit
  offizieller deutscher Sprache (DHL, DPD, …) liefern die Texte, die der
  Betreiber auch auf der Carrier-Seite liest („Die Sendung liegt in der
  Packstation zur Abholung bereit") statt der englischen Übersetzung.

**Wo:** `zulauf-verfolgung.ts` (nachfassenEinreihen, verfolgungNachfassen,
Abruf-Regel), Jobkatalog, `track17.ts` (lang), Komponente
`sendungsverfolgung.tsx`; Test `tests/prozesse/zulauf-verfolgung.test.ts`;
[module/einkauf.md](module/einkauf.md), [module/integrationen.md](module/integrationen.md).

## 2026-10-15 — 17TRACK-Webhook braucht eine eigene Domain; bis dahin trägt der Abruf

**Anlass:** Der Webhook-Test aus dem 17TRACK-Dashboard gegen
`https://claude4-one.vercel.app/api/webhooks/17track` endete zweimal mit
504 — auch nachdem die Route auf „sofort 200, danach verarbeiten"
umgestellt war. Befund: Die Route antwortet aus aller Welt in unter einer
Sekunde (Prüfung von 40 Standorten, alle Header-Varianten), aber im
Transaktionsprotokoll der Produktion steht **kein einziger Request von
17TRACK** — der Push kommt gar nicht bis Vercel. 17TRACK sendet aus China;
chinesische DNS-Server liefern für `*.vercel.app` eine fremde IP (Twitter-
Adressraum, typische Fälschung der Großen Firewall), Vercel selbst rät für
China zu eigenen Domains.

**Entschieden:**
- Die Webhook-Adresse bekommt eine **eigene Domain des ERP** (Vercel →
  Domains, `ERP_PUBLIC_URL` umstellen) — nicht `*.vercel.app`. Welche,
  entscheidet der Betreiber.
- **Bis dahin ist der stündliche Abruf die Quelle** (je Sendung höchstens
  alle sechs Stunden, gebündelt) — die Verfolgung funktioniert, nur
  langsamer. Der Rhythmus bleibt bewusst sparsam (Aufrufbudget,
  integrationen.md); ein engerer Takt wäre eine eigene Entscheidung.
- **Sichtbar statt vermutet:** Die Schnittstellen-Seite zeigt „Letzter
  Webhook-Eingang" und erklärt bei „noch keiner" den Grund — niemand soll
  einen funktionierenden Push annehmen, der nie ankommt.

**Wo:** Schnittstellen-Seite, [module/integrationen.md](module/integrationen.md),
[betrieb.md](betrieb.md), [go-live.md](go-live.md).

## 2026-10-15 — Zulauf-Sendungsverfolgung über 17TRACK, „zuletzt abgefragt" immer sichtbar

**Anlass (Betreiber):** „Wo sehe ich, dass das Tracking von Sendungen
abgefragt wurde? Habe eine Bestellung angelegt und einen Eingang, aber
keine Ahnung, ob das jetzt gecheckt wurde." Befund: Carrier, Tracking-
Nummer und Link wurden an Bestellung und Eingangssendung nur gespeichert
und verlinkt — abgefragt hat sie niemand; nur eigene DHL-Ausgangssendungen
liefen über den Tracking-Sync, und selbst dort war der Zeitpunkt der
letzten Prüfung nirgends zu sehen. Ein früher begonnener 17TRACK-Zweig war
nie gepusht worden und mit dem Container verloren.

**Entschieden:**
- **Ein Dienst für alle Zulauf-Carrier: 17TRACK** (API v2.2) statt je
  Carrier eine Anbindung (DHL, DHL Express, DPD, UPS, FedEx, Spediteure,
  chinesische Kuriere). Anmeldung kostet je Sendung einmalig Kontingent —
  bei zweistelligen Bestellungen im Monat ist das der Free-Plan; der
  Dienste-Wächter meldet ein erschöpftes Kontingent als Störung.
- **Push vor Poll:** Statuswechsel kommen per Webhook
  (`/api/webhooks/17track`, SHA-256-Signatur mit dem Security Key); der
  stündliche Cron `tracking` ist das Sicherheitsnetz (je Sendung höchstens
  alle sechs Stunden, Stapel 40) — nicht die Hauptquelle.
- **Eigene Tabelle `sendungsverfolgung`** (0112), eine Zeile je Beleg und
  Nummer, statt Spalten an `purchase_orders`/`eingangs_sendungen`: eine
  geänderte Nummer legt die alte Zeile still (Historie bleibt), dieselbe
  AWB kann an Eingangssendung und Bestellung hängen, und das Modell ist
  offen für weitere Belege. Der Belegstatus bleibt unberührt — die
  Verfolgung ist Information, kein zweiter Zustand.
- **„Zuletzt abgefragt" (wann, wie) ist Pflichtanzeige** an Bestellung,
  Eingangssendung, Zulauf-Kalender und Wareneingang; die Versandliste
  zeigt für DHL-Sendungen „geprüft <Zeit>". Nie wieder soll die Frage
  „wurde das überhaupt geprüft?" ohne Antwort in der Oberfläche bleiben.
- **Ehrlich statt still:** nicht angebundener Dienst oder abgelehnte Nummer
  stehen als „Nicht verfolgbar" mit Grund an der Sendung; Anmeldung läuft
  als Outbox-Job (`track17_registrieren`) mit Retry und Monitor-Sicht.
- **Prozess First:** „Jetzt abfragen" sind Registry-Aktionen
  (`einkauf.zulauf_verfolgen`, `einkauf.sendung_verfolgen`, prozessfrei
  wie `versand.adresse_pruefen`, auch für den KI-Chat); die Anmeldung
  hängt an den bestehenden Pflege-Aktionen, kein freier Pfad.

**Wo:** `src/modules/versand/track17*.ts`, `zulauf-verfolgung.ts`,
Migration 0112, Webhook-Route, Cron `tracking`, Komponente
`sendungsverfolgung.tsx`; Tests `tests/track17.test.ts`,
`tests/prozesse/zulauf-verfolgung.test.ts`; Doku
[module/einkauf.md](module/einkauf.md), [module/integrationen.md](module/integrationen.md),
[module/versand.md](module/versand.md), [betrieb.md](betrieb.md), [go-live.md](go-live.md).

## 2026-10-15 — Versand außerhalb von KRNL: der Shop meldet, KRNL zieht nach

**Anlass (Betreiber):** „Aus Shopify werden keine Updates an die
Verkaufsaufträge zum Thema Versand gemacht. Aktuell shippen wir parallel
noch via Sendcloud, d. h. Versand-Updates werden aus Sendcloud in Shopify
abgelegt, aber in KRNL stehen diese Aufträge dann noch auf unfertig. Das
muss geupdated werden: Statusänderung, Lieferauftrag abgeschlossen und eine
Nachfrage an uns, ob die Fertigung bereits durchgeführt wurde — als Todo
oder Liste für den User."

**Entschieden:**
- **Der Shop führt beim Versand, solange Sendcloud läuft** — wie beim
  Storno (2026-10-02). Meldet Shopify eine Order als `FULFILLED` und KRNL
  hat selbst keine Sendung dazu, bucht der Import den Warenausgang der
  offenen Lieferungen (`picking_validate`, kein Rückstand): Lieferung
  erledigt, Auftrag geliefert, Trackingdaten des Shops an der Lieferung
  (`stock_pickings.extern_versand`). Keine eigene Shop-Rückmeldung.
- **Hat KRNL selbst versendet, passiert nichts** — Shopify meldet dann nur
  unsere eigene Rückmeldung zurück. Erkennung: Sendung (`shipments`) zur
  Lieferung des Auftrags.
- **Die Fertigung entscheidet ein Mensch.** Ein noch offener
  Fertigungsauftrag wird nicht stillschweigend fertig gemeldet oder
  storniert, sondern zur Aufgabe fürs Team Fertigung (eine je Auftrag,
  Doppel-Schutz über den Titel): „Fertig melden" verbraucht Material und
  bucht das Erzeugnis, „stornieren" heißt Bestand per Inventur korrigieren.
  Bis dahin steht das Erzeugnis sichtbar im Minus — ehrlicher als ein
  stiller Verbrauch.
- **Prozess als Daten:** neue Version von `shopify_bestellung_versand` mit
  dem optionalen Ereignisschritt „Im Shop versendet (extern)"
  (`shop:bestellung_versendet`); die Shop-Rückmeldung bleibt nur auf dem
  eigenen Versandweg. Kein zweites Zustandsmodell — der Belegstatus
  (`done`) bleibt die Wahrheit, `extern_versand` ist eine Tatsache am Beleg.
- Nicht gemacht: Teil-Fulfillments (erst wenn der Shop alles erfüllt
  meldet, wird gebucht) und das Rückschreiben von Sendcloud-Tracking in
  KRNL-Sendungen (es gibt keine).

Doku: [module/integrationen.md](module/integrationen.md) (Order-Import),
[module/verkauf.md](module/verkauf.md), [module/versand.md](module/versand.md),
[prozesse.md](prozesse.md) (Phase 5b).

## 2026-10-15 — KI-Chat liest Belege; Bestellung aus Beleg in einem Zug

**Anlass (Betreiber):** „Ich brauche im KI-Modus die Möglichkeit, Bilder
hochzuladen, z. B. Commercial Invoices, sodass Bestellungen im Einkauf
angelegt werden können. In diesem Fall wurden die Schrauben bereits bestellt
und bezahlt, und wir warten auf Lieferung."

**Entschieden:**
- **Anhänge im Chat** (Bild, PDF): Büroklammer, Ziehen, Einfügen. Der
  Browser verkleinert Fotos auf 2000 px; Grenzen 3 MB je Datei, 4 MB je
  Anfrage (Vercel-Anfragegrenze), fünf je Nachricht. Die Dateien gehen als
  Bild-/Dokument-Block an das Modell und bleiben für die letzten vier
  Benutzer-Nachrichten im Verlauf (Rückfragen sehen den Beleg).
- **Eine Aktion statt einer Kette:** Der Chat führt Vorschläge einzeln aus
  und kennt keine Abhängigkeit „erst anlegen, dann bestätigen, dann
  zahlen". Deshalb erfasst `einkauf.bestellung_erfassen` die nachträgliche
  Bestellung komplett in einer Transaktion: Lieferant und Artikel bei
  Bedarf mit anlegen, Fracht als Dienstleistungszeile, bestätigen
  (Wareneingang wird erwartet), Vorkasse als Zahlplan-Rate und Zahlung in
  Belegwährung. Scheitert ein Schritt, entsteht kein halber Beleg.
  Prozessfrei als alternativer Einstieg (draft oder purchase), kein
  eigener Prozessschritt.
- **Der Beleg hängt an der Bestellung:** Nach „Anlegen" schickt der
  Browser den Anhang mit; der Server legt ihn über die Registry-Aktion
  `einkauf.beleg_ablegen` (base64 im Aufruf, Dublettenprüfung je
  Lieferant) ab — am Torwächter vorbei wird nichts geschrieben. Ohne
  angebundene Google-Ablage steht ein Hinweis im Ergebnis.
- **Beträge bleiben in der Belegwährung**, der Kurs kommt beim Bestätigen
  aus `exchange_rate_at`; fehlt er, rechnet KRNL 1:1 und sagt es (kein
  stiller Fehler, kein Abbruch).
- Nicht gemacht: Excel-Anhänge (kein Tabellen-Parser, Entscheidungslog
  2026-10-01) und HEIC-Fotos (der Browser decodiert sie nicht — als JPEG
  schicken).

Doku: [module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
(Anhänge), [module/einkauf.md](module/einkauf.md) (Bestellung aus Beleg).

## 2026-10-05 — Startseite: Trailer als Held

**Anlass (Betreiber):** Den 15-Sekunden-Werbetrailer „muss natürlich auf die
Webseite" — ausführlicher und ruhiger, Einkauf nicht nur China, sondern
mehrere Länder, als Held und interaktiv, mit dem Knopf am Ende zum Kontakt.

**Entschieden:**
- Der Held von `/start` ist der Trailer (`src/app/start/trailer.tsx`).
  - Rund 40 Sekunden: Auftakt, Shop, Fertigung, Versand, Einkauf im
    Ausland, Prozessversion schalten, KI, dann die Endkarte.
  - Die Endkarte hat „Erstgespräch anfragen →" als Link auf `#anmelden`.
  - Darunter bleiben Überschrift, Erklärung und Knöpfe als HTML (Überschrift
    und Suchmaschinen brauchen keinen Film).
- **CSS-Zeitleiste statt Video.**
  - Begründung: scharf in jeder Größe, echter Text, keine Video-Bytes, und
    Kapitel lassen sich anspringen.
  - Gesteuert wird über die Web Animations API (`currentTime`).
  - Der Zeitplan steht an drei Stellen. Der Wächter `tests/trailer.test.ts`
    hält sie gleich.
- **Bedienung:**
  - Er startet von selbst und pausiert außer Sicht und im Hintergrund-Tab.
  - Kapitel in der Steuerleiste (zugleich der Fortschritt), Pause,
    Überspringen und Nochmal.
  - Bei `prefers-reduced-motion` steht sofort die Endkarte; der Film läuft
    nur auf Knopfdruck.
- **Mehrere Länder, aber nur, was das System kann.**
  - Angebote aus CN, PL, VN und US in den Sprachen, die KRNL im Einkauf
    kennt (Deutsch, Englisch, Chinesisch; übersetzt wird Chinesisch).
  - Vergleich in Euro mit Fracht und Zoll, wie `einstand_schaetzen` rechnet.
  - Polnisch oder Portugiesisch als Mailsprache wären eine Behauptung ohne
    Deckung — Sprache je Lieferant ist auf de/en/zh beschränkt (0092).
- Die Prozessversion zum Anfassen (`ProzessVorschau`) zieht vom Held in den
  Abschnitt „Prozess First". Dort steht sie neben der Gegenüberstellung, die
  sie belegt.
- Der 15-Sekunden-Werbeschnitt (HTML und MP4) bleibt außerhalb des Repos.

Doku: [website.md](website.md), Abschnitt „Trailer".

## 2026-10-02 — Kurzanlage in der Auswahlbox; Angebot ändern an der Projektseite

**Anlass (Betreiber):** „Man muss auch hier neue anlegen können, ad hoc,
Kurzanlage. Das sollte generell ein Feature für alle Themen sein, die so
etwas erfordern." (Screenshot: Lieferanten anfragen im Einkaufsprojekt.)
Dazu: „Angebote können nicht geändert werden." Die Aktion
`einkauf.angebot_aendern` gab es, aber die Projektseite hatte kein
Formular dafür.

**Entschieden — Kurzanlage:**
- Die Auswahlbox bekommt die Prop `kurzanlage` (Titel, Felder, Server
  Action).
- Ablauf: Am Listenende steht „+ „Suchtext" neu anlegen". Findet die Suche
  nichts, ist diese Zeile gleich aktiv, Enter genügt. Im Panel öffnet sich
  ein Mini-Formular, der Name ist vorausgefüllt. Danach ist der neue
  Eintrag gewählt, bei Mehrfachauswahl zusätzlich angehakt.
- Angelegt wird über die vorhandenen Registry-Aktionen, also durch den
  Torwächter:
  - Kontakt anlegen: Lieferant oder Spediteur als Firma, Kunde als Person
    oder Firma, Name in einem Feld;
  - Produkt anlegen: Artikel ohne Varianten, für den Einkauf als Kaufteil;
  - Kategorie anlegen: nur Admin.
- Neu ist dafür `serverAktion(…, { mitBeleg: true })`. Es liefert die ID des
  Angelegten zurück.
- Ohne Schreibrecht im Bereich erscheint kein Angebot.
- Eingeschaltet an 23 Auswahlfeldern:
  - Lieferanten, Spediteure und Vertragspartner im Einkauf und in den
    Finanzen;
  - Kunden in Verkauf, Reparatur, Retouren und Vorgängen;
  - Artikel an Bestellung, Verkaufsauftrag und Stückliste;
  - die Kategorie am Produkt.
- Das Mini-Formular liegt im umgebenden Formular, deshalb haben seine
  Felder keinen `name`. Enter legt an, statt das äußere Formular
  abzuschicken.

**Entschieden — Angebot ändern:**
- „Ändern" unter jedem Angebot im Vergleich klappt dasselbe Formular wie
  „Angebot erfassen" auf, vorausgefüllt samt Staffeln. Beide nutzen eine
  gemeinsame Komponente `AngebotFelder`.
- Das Formular gilt als vollständig (`vollstaendig`): Leeres wird geleert,
  die Staffeln werden ersetzt.
- Die Teiländerung der KI bleibt, wie sie war.

**Tests:**
- `tests/auswahl.test.ts`: Namensaufteilung beim Kontakt.
- `tests/prozesse/einkaufsprojekt.test.ts`: Teil- gegen Vollständig-Ändern.
- Browsertest: Lieferant per Enter in der Mehrfachauswahl, Artikel an der
  Bestellung, Kunde als Person, 390 px, Angebot ändern.

**Doku:** docs/entwicklung.md, docs/module/einkaufstool.md.

## 2026-10-02 — Storno von Shop-Aufträgen führt Shopify

**Anlass:** Beim Abgleich, was KRNL an Shopify schreibt, stand der Storno
nicht auf der Liste des Betreibers. Erlaubt sind dort nur Bestand,
Reservierung, baubare Mengen, Fulfillment und Tracking. Bisher stornierte
ein KRNL-Storno die Shop-Bestellung mit (0047: `orderCancel`, Restock,
Kundenmail, aber ohne Erstattung). Für einen Storno brauchte es so zwei
Stellen: KRNL stornieren, Shopify erstatten. Wird die Erstattung vergessen,
hat der Kunde eine Storno-Mail, aber kein Geld zurück.

**Entschieden (Betreiber):** „Keine Stornofunktion in KRNL — Shopify führt."
- Shop-Aufträge werden nur im Shopify-Admin storniert. Erstattung,
  Rücklage in den Bestand und Kundenmail laufen dort in einem Schritt.
- Am Auftrag steht statt „Stornieren" der Link „In Shopify stornieren".
- `verkauf.stornieren` und `verkauf.zurueck_auf_angebot` lehnen
  Shop-Aufträge ab.
- Job, Mutation und Prozessschritt für den Storno an Shopify sind
  entfernt. In Prod lief der Job nie, Shopify stand auf Probe.
- Der Webhook storniert den Auftrag und zieht alles Nachgelagerte mit:
  - Lieferungen und Reservierungen;
  - nicht begonnene Fertigung;
  - neu: offene Druckaufträge und wartende Fulfillment-Meldungen;
  - neu: DHL-Labels nicht übergebener Sendungen;
  - neu: ist die Ware ausgebucht, aber das Paket nicht übergeben, bekommt
    das Lager eine Aufgabe. Automatisch zurückbuchen wäre falsch, ob das
    Paket schon weg ist, weiß nur das Lager.
- Aufträge, die nicht aus dem Shop kommen, storniert KRNL wie bisher.
  Derselbe Nachlauf gilt auch dort.

**Umgesetzt:**
- Migration 0110: neue Version des Verkaufsprozesses (Storno-Zweig je
  Herkunft, Ereignis `shop_storniert`) und `cancel_sales_order`.
- Code: `src/modules/verkauf/storno-nachlauf.ts`.
- Seite: `verkauf/[id]`.
- Tests: Fixture `verkauf`, `tests/prozesse/shop-storno.test.ts`.
- Doku: docs/prozesse.md, docs/module/verkauf.md, docs/module/integrationen.md.

## 2026-10-02 — Auswahlbox mit Suche statt Dropdowns

**Anlass (Betreiber):** „An vielen Stellen sind Dropdowns, z. B. Kunden oder
Produkt auswählen — das muss eine interaktive Box mit Filter/Suche sein, so
nervt das nur."

**Entschieden:** Eine Komponente für alle Auswahlfelder im internen Teil:
`<Auswahl>` (`src/components/auswahl.tsx`). Sie ersetzt alle 175 `<select>`
in 67 Dateien, auch kurze Listen — ein Bedienmuster überall.
- **Austauschbar gebaut:** gleiche Kinder (`<option>`, `<optgroup>`), gleiche
  Props (`name`, `defaultValue`, `required`, `multiple`, `disabled`) und
  derselbe abgeschickte Wert wie beim nativen Feld, auch der Rückfall auf
  die erste freie Option. Server Actions bleiben unverändert.
- **Bedienung:** Ab acht Optionen steht oben ein Suchfeld. Die Wörter dürfen
  in beliebiger Reihenfolge kommen, Akzente zählen nicht, die Artikelnummer
  findet mit. Treffer am Textanfang stehen vorn. Steuerung per Tastatur
  (Pfeile, Enter, Escape, Tippen auf dem Knopf öffnet die Suche). Die
  Mehrfachauswahl hat Haken statt Strg-Klick.
- **Technik:** Die Liste liegt im Top-Layer (`popover`). So schneiden
  Tabellen sie nicht ab, und das Fehler-Overlay verdeckt sie nicht. Ist unten
  kein Platz, klappt sie nach oben. Vor der Hydrierung öffnet
  `popovertarget` die Liste nativ.
- **Formular:** Versteckte Felder tragen den Wert, ein unsichtbares
  Pflichtfeld trägt `required`. Das Zurücksetzen des Formulars stellt die
  Vorgabe wieder her.
- **Ausnahmen (geschlossene Liste im Wächter):** das öffentliche
  Reparaturformular (auch im Shop) und die öffentliche Registrierung. Dort
  ist auf dem Telefon der System-Auswähler besser, und die Listen sind kurz.

**Wächter:** `tests/auswahl.test.ts` verbietet `<select>` außerhalb der
Ausnahmen und prüft Suche und Startwert gegen das native Verhalten.
**Browsertest** (Desktop, 390 px, dunkel): Suche, Wahl, Pflichtfeld,
Mehrfachauswahl, Tabelle, Overlay, Formular-Reset. Doku:
docs/entwicklung.md (Wo liegt was?, Wächter).

## 2026-10-02 — Datenbank-Client ohne Pipelining (Bestellung P00003 hing)

**Anlass:** In Prod fror „Hinzufügen" an Bestellung P00003 ein, danach ließ
sich die Bestellung nicht mehr öffnen. Vercel meldete für POST und GET
`/einkauf/[id]` je einen 300-s-Timeout bei Status 200. Die Datenbank war
unauffällig (alle Abfragen der Seite unter 1 ms, keine Sperren). In
`pg_stat_activity` standen aber zwei Backends minutenlang auf `active` /
`ClientRead`, beide mit der Sitzungsabfrage. Sie hatten Parse/Describe
bekommen und warteten auf den Rest der Abfrage, der nie kam.

**Ursache:** postgres.js pipelined. Sind alle Verbindungen des Pools belegt
(max 10, auf einer Fluid-Instanz geteilt mit Crons und anderen Anfragen),
schreibt es weitere Abfragen auf eine laufende Verbindung. Supavisor im
Transaction-Mode gibt die Serververbindung nach der ersten Antwort frei. Die
gestapelte Abfrage bekommt nie eine Antwort, und die Verbindung bleibt bis
zum Ende der Instanz vergiftet. Die Bestellseite ist besonders anfällig: Ihre
sechs Bausteine (Sendungen, KI-Vorschläge, Mails, Wiedervorlagen, Dokumente,
Verlauf) fragen parallel ab, das Layout gleichzeitig. Bekanntes Zusammenspiel
(postgres.js #970, Supabase-Doku zu Pipelining im Transaction-Mode).

**Entschieden:** `max_pipeline: 0` im App-Client (`src/db/client.ts`):
- Jede Abfrage wartet auf eine freie Verbindung.
- Folge: postgres.js' `begin` wirft so `UNSAFE_TRANSACTION`.
- Transaktionen laufen deshalb über `transaktion()` (`src/db/transaktion.ts`):
  `reserve()`, BEGIN/COMMIT/ROLLBACK und Savepoints wie bei postgres.js.
- `tx()` und das KI-SQL-Werkzeug nutzen sie, ebenso die Test-Helfer mit
  denselben Optionen.

Verworfen:
- Session-Mode: alle Instanzen teilen sich die 15 Serververbindungen.
- Größerer Pool: verschiebt nur die Schwelle.
- Patch an postgres.js: bricht bei jedem Update.

Der Wächter `tests/db-client.test.ts` prüft die Einstellung, verbietet
`.begin(` im Code und testet Commit, Rollback, Savepoints und parallele
Transaktionen über die Poolgröße hinaus. Doku: docs/architektur.md (Hinweis
zum Datenzugriff).

## 2026-10-02 — Zugänge bleiben in Vercel-Umgebungsvariablen

**Anlass:** Betreiber fragte, ob die rund 35 Umgebungsvariablen (Shopify,
DHL, Resend, Telegram, Odoo, Google, KI …) nicht besser in den Einstellungen
der App, also in der Datenbank, lägen — ändern im Tool statt in Vercel.

**Abgewogen:** Für die Datenbank sprächen Ändern ohne Redeploy, „Verbindung
testen" beim Speichern, Verlauf je Änderung und Instanzen ohne Vercel-Zugang.
Dagegen: Die Datenbank würde zum Schlüsselspeicher (Dump, Backup, Kopien für
Probelauf und Demo trügen echte Zugänge — ein Testsystem könnte live drucken
oder an Shopify schreiben), ein gekapertes Admin-Konto könnte Schlüssel
tauschen, und ganz ohne Vercel ginge es ohnehin nicht (Datenbank-URL,
Sitzungs-, Cron- und Hauptschlüssel). Lösbar wäre das mit Verschlüsselung
und nur-schreibbaren Feldern — zum Preis eines eigenen Umbaus.

**Entschieden (Betreiber):** Zugänge bleiben in Vercel. Die Seite
Einstellungen → Schnittstellen zeigt weiter je Anbindung, was gesetzt ist und
was fehlt (`einstellungen/umgebung.ts`); neue Anbindungen (z. B. das
Zulauf-Tracking) kommen dort als Karte dazu. Einstellungen ohne Geheimnisse
(Modi, Modelle, Benachrichtigungen, Formate) bleiben wie bisher in `settings`.

## 2026-10-01 — Einkauf Stufe 6: Agent nur mit Entwürfen — Vorschläge, eigene KI-Spur, Dokument-Leser

Stufe 6 des Einkaufstools (Migration 0109). Betreiber-Vorgabe (Interview
2026-09-29): „Agent zuletzt: nur Entwürfe, läuft sofort bei jeder
eingehenden Mail." Entschieden:

- **Der Agent schreibt genau zwei Dinge:** Vorschläge (`ki_vorschlaege`)
  und Mail-Entwürfe (`mail_entwuerfe`, `quelle 'agent'`, Status `entwurf`).
  Er sendet nicht, bucht nicht, gibt nicht frei und ruft keine
  Registry-Aktion auf. Erzwungen statt erinnert:
  `tests/einkauf-agent-waechter.test.ts` vergleicht den Werkzeugkatalog mit
  einer geschlossenen Liste (5 lesende, 2 schreibende Werkzeuge), prüft, dass
  die schreibenden weder Empfänger noch Thread noch Status kennen, und
  verfolgt die Importe der Agentenmodule transitiv — kein Weg zu
  Torwächter, Ausführung, Server-Action-Transport, Gmail-Senden oder
  Job-Runner; im Quelltext kein `aktionAusfuehrenGeprueft`, `serverAktion`
  oder `enqueue_job`. Die Allowlist „KI-Modul schreibt nicht am Torwächter
  vorbei" (`tests/prozess-registry.test.ts`) nennt die drei Agentendateien
  mit genau ihren Tabellen.
- **Vorschläge sind eine generische Tabelle mit der Semantik von
  `sprach_vorgaenge`** (Aktion, Parameter, Beleg-ID, Begründung, Belege,
  Status offen/angenommen/verworfen/fehler, Quelle). Sie sind ein Beleg
  ohne Prozess (`prozess_modelle` 'ki_vorschlag', wie Mail-Threads):
  Arbeitsvorrat am Thread, Projekt, an Bestellung und Lieferant, alle drei
  Aktionen `prozessfrei`.
  - **Annehmen** (`einkauf.vorschlag_annehmen`) führt die vorgeschlagene
    Aktion über `aktionAusfuehrenGeprueft` **als der annehmende Mensch** aus
    — Rechte, Schema, Schritt-Rechte und Audit wie bei jedem Klick. Dafür
    trägt `AktionsKontext` jetzt die Befugnisse des Ausführenden
    (`befugnisse`). Erst beanspruchen, dann ausführen (ein Doppelklick führt
    nicht zweimal aus); scheitert die Aktion, steht der Fehler am Vorschlag
    (`fehler`), fehlt nur das Recht dieses Menschen, bleibt er offen. Ein
    angenommenes Angebot trägt `lieferantenangebote.quelle 'agent'`.
  - **Ändern** prüft die Parameter gegen das Schema der vorgeschlagenen
    Aktion (generisches Formular: Zahlen, Ja/Nein, Text, Verschachteltes als
    JSON); **Verwerfen** führt nichts aus. Keine der drei Aktionen ist `ki`:
    der Agent nimmt nie selbst an.
- **Vorschlagbar ist eine geschlossene Liste** von `ki`-Aktionen ohne
  Statusübergang: `einkauf.mail_zuordnen`, `einkauf.angebot_erfassen`,
  `einkauf.wiedervorlage_anlegen`, `einkauf.projekt_position_setzen`,
  `einkauf.dokument_aendern`. Die **Entscheidungsvorlage** ist deshalb ein
  Zielpreis je Projektposition mit Begründung aus Preishistorie, Vergleich
  (`einstand_schaetzen`) und Staffeln — „Angebot wählen" bleibt ein
  bewusster menschlicher Schritt (nicht `ki`, 0097). Abweichung vom Plan,
  der die Entscheidungsvorlage offen ließ.
- **Entwürfe:** Empfänger (Gesprächspartner des Threads), Thread, Betreff
  „Re: …", Status und Quelle setzt KRNL, nie das Modell — eine
  untergeschobene Anweisung in einer Mail kann den Entwurf nicht umlenken.
  Höchstens ein Entwurf je Lauf und keiner doppelt auf dieselbe Nachricht;
  höchstens acht Vorschläge je Lauf, gleiche offene werden nicht doppelt
  angelegt. Mail- und Dokumentinhalte sind laut Systemprompt Daten, keine
  Anweisungen; Tags im Mailtext werden entschärft.
- **Lesen:** SQL über das bestehende Werkzeug (Read-only, Sperrliste) und
  **immer mit Finanzsperre** — der Agent läuft ohne Benutzer, seine
  Vorschläge sieht jeder im Einkauf. Dazu Thread, Lieferantenakte, Projekt
  (mit Einstand je Angebot und Preishistorie) und Dokumenttext.
- **KI-Ebene „Einkauf":** Modellwahl wie jede Ebene (`KI_EBENEN`, Standard
  aus dem geprüften Katalog), dazu ein **Schalter** `settings.ki_einkauf`
  (`aktiv`, standardmäßig **aus**; `monats_tokens` als optionale
  Obergrenze). Eine Obergrenze in Token statt Euro, weil KRNL keine
  Preistabelle der Modelle führt — die Kosten stehen in der Abrechnung von
  Anthropic; `ki_verbrauch` trägt dafür jetzt auch die Cache-Token.
  Ebene aus, kein Schlüssel oder Grenze erreicht → der Job ist erledigt mit
  „Übersprungen — …", keine Fehlerschleife.
- **Eigene Spur im Job-Runner:** `JobEintrag.spur 'ki'`,
  `runDueJobs(…, spur)`; die allgemeine Spur (Cron `jobs`, nach jedem
  Klick) läuft nie KI-Jobs, der neue Cron `/api/cron?task=ki` (minütlich,
  höchstens drei Jobs) nur diese. Ein Agentenlauf von einer halben Minute
  hält so weder Shopify-Meldungen noch Mail-Versand auf. Zeitrahmen unter
  Vercels 60 s: neue KI-Jobs nur in den ersten 15 s eines Laufs, nach 20 s
  keine neue Modellrunde, je Anfrage höchstens 25 s (Dokument-Leser 40 s);
  wiederholt wird über die Outbox, nicht im SDK — die Monatsgrenze deckelt
  auch Wiederholungen.
  `mail_uebersetzen` bleibt in der allgemeinen Spur (kurz, bestehende
  Abläufe unverändert).
- **Jede eingehende Nachricht** reiht `ki_mail_triage` ein — aus dem
  Postfach-Abgleich und aus „Nachricht erfassen" (Alibaba, Telefon).
  Dedupe je Nachricht plus Sichtungsmarke `mail_nachrichten.ki_gesichtet_am`;
  ignorierte Threads werden übersprungen. Dauerhafte API-Fehler (400, 401,
  403, 404, 413, 422) werden nicht wiederholt, Netz/Überlast/Ratenlimit mit
  dem Backoff der Outbox. Höchstens sechs Modellrunden, danach Schluss.
- **Dokument-Leser** `ki_dokument_lesen`: PDF und Bilder gehen als
  Dokument- bzw. Bild-Block direkt an Claude (derselbe Aufrufweg wie
  `agent.ts`/`uebersetzen.ts`), der Text steht in `dokumente.text_auszug`
  (neu: `text_status`, Suchvektor `dokumente.suche`). Ausgelöst beim Ablegen
  eines Mail-Anhangs und beim Upload. Erkennt der Leser ein Angebot und
  passen die Staffeln eindeutig auf die Projektpositionen, schlägt er
  „Angebot erfassen" vor — die Sichtung der Mail wartet deshalb nicht auf
  die Anhänge. **Excel ist „nicht lesbar":** KRNL hat keinen Tabellen-Parser,
  und für Stufe 6 kommt keine neue Abhängigkeit hinein (der Plan ließ den
  Parser offen); Dateien über 20 MB werden nicht gelesen.
- **`KI_FAKE=1`** liefert deterministische Werkzeugaufrufe (Thread lesen,
  aus „Price for 1000 pcs is 0.85 USD, MOQ 500" einen Angebotsvorschlag
  mit Staffel, Antwort-Entwurf in der Lieferantensprache) und liest
  Testdateien als Klartext — Prozesstest und Browsertest ohne Schlüssel.
- **Oberfläche:** Karte „KI-Vorschläge" an Thread, Projekt, Bestellung und
  Lieferantenakte (Begründung, Quellen als Links, Annehmen/Ändern/
  Verwerfen); Schild „KI-Entwurf" und Ansicht „KI-Entwürfe" in der
  Entwurfsliste; Kategorie „KI-Vorschläge offen" im Cockpit (nicht in der
  Telegram-Zusammenfassung — Arbeitsvorrat, kein Termin); unter
  Einstellungen → KI-Modelle Schalter, Monatsgrenze und Verbrauch je Ebene
  und Modell; Lesestatus in der Dokumentenkarte.
- Weitere Abweichungen: Migration 0109 statt 0098 (die Nummern des Plans
  waren vergeben). Eine angenommene Zuordnung steht als `zugeordnet_durch
  'mensch'` am Thread — angenommen hat ein Mensch. `docker/cron.sh` ruft
  weder `mail` noch `ki` auf (wie schon die übrigen Einkaufs-Crons) — im
  Docker-Betrieb läuft das Einkaufstool damit noch nicht von selbst.

Umgesetzt in `src/db/migrations/0109_einkauf_ki_agent.sql`,
`src/modules/ki/einkauf-*.ts`, `src/modules/ki/dokument-lesen.ts`,
`src/modules/prozesse/registry/einkauf-ki*.ts`,
`src/components/ki-vorschlaege.tsx`; beschrieben in
[module/einkaufstool.md](module/einkaufstool.md) (Stufe 6) und
[prozesse.md](prozesse.md).

## 2026-10-01 — Einkauf Stufe 5: Eingangssendungen, Zoll, Pflichtdokumente, Cockpit, DATEV nur vorbereitet

Stufe 5 des Einkaufstools (Migration 0108). Betreiber-Vorgaben (Interview
2026-09-29): Sammelsendungen mit mehreren Bestellungen sind häufig (K+N See
und Luft, Express vom Lieferanten), Zollunterlagen je Sendung, Fracht und
Zoll als Einstand, **EUSt getrennt**, Pflichtdokumente je Bestellung,
Wiedervorlagen im Cockpit plus tägliche Telegram-Zusammenfassung nach
Einkäufer, lernende Schätzwerte. Entschieden:

- **Die Eingangssendung ist ein Beleg mit eigenem Prozess**
  `eingangs_sendung` (ES/…, Enum geplant → verschifft → verzollt →
  angekommen → abgerechnet | storniert). Bestellungen hängen n:m
  (`eingangs_sendung_bestellungen`), Wareneingänge über
  `stock_pickings.eingangs_sendung_id`; der Prozess führt sie als
  Teilprozess „Wareneingang" (`teilprozess_link {"spalte":
  "eingangs_sendung_id"}`) — abgerechnet wird erst, wenn alle gebucht sind.
  Express-Sendungen gehen von „verschifft" direkt nach „angekommen" (der
  Kurier verzollt selbst). Der Belegstatus bleibt die einzige Wahrheit;
  Daten pflegen, Bestellungen zuordnen, Kosten/Zoll erfassen, schätzen und
  verteilen sind prozessfreie Arbeit an der Sendung.
  - **Zuordnen hängt alle noch freien Wareneingänge der Bestellung an**
    (auch schon gebuchte — die Sendung wird oft erst mit der K+N-Rechnung
    angelegt). Backorders erben die Sendung bewusst nicht: der Rest kommt
    mit einer späteren Sendung.
- **Sendung → Bestellungen** (`eingangs_sendung_synchronisieren`): der
  früheste Verschiffungstag aller nicht stornierten Sendungen wird
  `purchase_orders.verschifft_am` — genau der Fakt, aus dem
  `zahlplan_faelligkeit` (0058) die Raten „bei Verschiffung" fällig rechnet
  (derselbe Mechanismus wie „Verschiffung erfassen", kein zweiter). Dazu
  das späteste ETA der noch reisenden Sendungen als `eta_confirmed` (wandert
  an die offenen Eingänge), Träger/Spediteur und HBL/AWB als Tracking.
  Die Storno einer verschifften Sendung nimmt einen nur von ihr gesetzten
  Verschiffungstag zurück.
- **Verteilung** (`eingangs_sendung_verteilen`): je Kostenposition und
  gebuchtem Wareneingang ein `landed_costs`-Satz (`sendung_kosten_id`),
  gebucht über das **unveränderte** `landed_cost_post`.
  - **Schlüssel:** Fracht nach Gewicht, wenn jede gebuchte Position ein
    Gewicht hat (Spediteure rechnen nach Gewicht/Raum, nicht nach Wert),
    sonst nach Warenwert; Zoll (Wertzoll), Versicherung und Sonstiges nach
    Warenwert; ohne Basis gleichmäßig. Innerhalb des Eingangs nutzt
    `landed_cost_post` dieselbe Basis. Volumen (cbm) bleibt Information:
    die Positionen kennen kein Volumen.
  - Beträge auf den Cent, **Rundungsrest auf den letzten Eingang** (Summe
    exakt; im Grenzfall winziger Anteile kumulativ, damit nichts negativ
    wird).
  - **Schätzung → Rechnung:** `landed_cost_post` nimmt keine negativen
    Beträge an — deshalb storniert die Verteilung der echten Rechnung die
    Landed Costs der ersetzten Schätzung (`landed_cost_cancel`) und bucht
    neu (`corrects_id`); netto steht genau die Differenz in den
    Wertschichten. Eine Rechnung ersetzt alle offenen Schätzungen derselben
    Art (`sendung_kosten.ersetzt_durch_id`).
  - **EUSt wird nie verteilt** (Vorsteuer, kein Einstand) — sie ist eine
    eigene Kostenart, auch aus dem Zollbescheid (`sendung_zoll`: HS-Code,
    Zollwert, Zoll, EUSt je Zeile; ein neuer Bescheid ersetzt den alten).
  - **Abrechnen** verlangt alle Eingänge gebucht und keine offene Schätzung
    mehr; danach gehen spätere Kosten (z. B. Standgeld) per „Kosten
    verteilen" nach.
- **Lernende Schätzwerte als Vorschlag** (Sicht
  `einkauf_einstand_vorschlaege`): echte Fracht €/kg je Modus und echte
  Zollsätze je HS-Präfix aus abgerechneten Sendungen, ab 5 % bzw. 0,1
  Prozentpunkten Abweichung; übernommen wird per Knopf
  (`einkauf.einstand_vorschlag_uebernehmen`, der Wert kommt aus der Sicht,
  nicht aus der Eingabe) — nie still überschrieben. Die Schätzung einer
  Sendung (`eingangs_sendung_schaetzung`) nutzt dieselben Sätze.
- **Pflichtdokumente sind Daten** (`pflichtdokument_regeln`, Bedingung über
  `prozess_beleg_daten` mit `bedingung_pruefen`, Stichtag-Feld + Frist): PI
  vor der Anzahlung (Zahlplan-Rate „bei Bestellung"), CI + Packing List ab
  Verschiffung **nur bei Drittland** (außerhalb der EU-27 —
  `land_drittland`), Endrechnung 7 Tage nach Wareneingang,
  Spediteursrechnung 14 und Zollbescheid 7 Tage nach Ankunft. Eine Regel
  prüft nur Belege ab ihrem `gilt_ab` (sonst fehlte nach dem Einspielen an
  jeder Altbestellung alles). Ein Dokument zählt an der Bestellung, an
  ihrer Rechnung oder an ihrer Sendung (dann nur vom selben Lieferanten).
  „Nachfragen" legt einen Mail-Entwurf aus der neuen Vorlage „Fehlende
  Dokumente nachfragen" (de/en/zh) in der Sprache des Lieferanten bzw.
  Spediteurs an — gesendet wird wie immer erst nach Freigabe.
  - Bewusst **nicht** in `einkauf_regel_wiedervorlagen`: die Sicht rechnet
    `prozess_beleg_daten` je Beleg und wäre für den Menüzähler auf jeder
    Seite zu teuer. Fehlende Dokumente stehen im Cockpit und an Bestellung
    und Sendung. Die überfällige ETA (aus Stufe 2a angekündigt) ist billig
    und kommt als dritte Regel in `einkauf_regel_wiedervorlagen`.
- **Cockpit** `/einkauf/cockpit` aus der Sicht `einkauf_cockpit` (je
  Kategorie, Beleg-Link und Zuständigem; Meine/Alle). **Fällige Raten
  stehen nicht in der Sicht**, sondern kommen mit Finanzrecht aus einer
  eigenen Abfrage — die KI-Finanzsperre greift auf Tabellennamen, eine Sicht
  über `zahlplan_raten` hätte sie umgangen.
- **Tägliche Zusammenfassung:** Job `einkauf_digest`, Cron
  `/api/cron?task=einkauf` täglich 5:15 UTC (nach dem Finanz-Tageslauf),
  Benachrichtigungsart `einkauf` (Check-Constraint wie 0084 erweitert,
  Schalter unter Einstellungen → Benachrichtigungen). Gegliedert nach
  Einkäufer, nur Handlungsbedarf (laufende Sendungen und Muster sind Lage);
  nichts offen → keine Nachricht; ein Schlüssel je Tag verhindert Doppel.
  Der Kanal gehört dem Betreiber, deshalb mit Raten.
- **DATEV nur vorbereitet** (Betreiber 2026-10-01: „DATEV erstmal nur
  vorbereiten"): kein Job, keine Aktion, kein Cron sendet an DATEV, auch
  nicht mit gesetzter Adresse — der Versand folgt nach Klärung mit dem
  Steuerberater. Vorbereitet sind die Sicht `einkauf_datev_vorbereitung`
  (gebuchte Rechnungen: bereit / Beleg fehlt / übergeben über
  `dokumente.datev_uebergeben_am`), die Seite `/einkauf/datev` und der reine
  Baustein `datevBelegMail` (ein Beleg je Mail, Unit-Test). Die geplante
  Variable `DATEV_BELEG_MAIL` gibt es deshalb noch nicht (keine
  Umgebungs-Karte). Abweichung vom Plan.
- Weitere Abweichungen: Die Sendung bekommt keinen Mail-Abgleich über
  `ES/`-Nummern im Betreff (Plan Leitlinie 4) — die Nachfrage an den
  Spediteur läuft über seinen Lieferanten-Thread; das folgt bei Bedarf. Der
  Drive-Ordner „Sendungen" entsteht beim ersten Gebrauch, „Ablage
  einrichten" legt weiter die vier Hauptordner an.

Umgesetzt in `src/db/migrations/0108_einkauf_sendungen_zoll_cockpit.sql`,
`registry/einkauf-sendungen.ts`, `einkauf/{sendungen,cockpit,pflichtdokumente,datev,digest}.ts`;
Doku: [module/einkaufstool.md](module/einkaufstool.md) (Stufe 5),
[prozesse.md](prozesse.md).

## 2026-10-01 — Einkauf Stufe 4: Bemusterung mit Golden Sample, Werkzeuge, Lieferantenverträge

Stufe 4 des Einkaufstools (Migration 0107). Der Betreiber wollte Muster mit
Freigabe, Werkzeuge/Molds, Rahmenverträge/Preislisten und NDA/QSV „von
Anfang an" abgebildet haben (Interview 2026-09-29). Entschieden:

- **Die Muster-Runde ist ein Beleg mit eigenem Prozess** `bemusterung`
  (nicht prozessfrei wie Wiedervorlagen oder Aufgaben): sie hat einen echten
  Ablauf mit Entscheidung — anfordern → Eingang → freigeben | nachbessern |
  ablehnen —, einen Zustand, an dem eine Bestellung hängt, und Fotos und
  Befund als Akte.
  - **Eine Zeile je Runde** (Runde 1, 2 … je Projekt und Lieferant).
    „Nachbessern" schließt die Runde und legt die nächste sofort an
    (Revision A → B); kein Zurückspringen im Graphen, die Prozesse bleiben
    azyklisch.
  - **Status-Enum wie geplant** (offen, freigegeben, abgelehnt,
    nachbessern). Der Eingang ist kein eigener Zustand, sondern die Weiche
    „Muster da?" über `erhalten_am`: vorher bietet der Prozess
    „Eingang erfassen" (und Absagen) an, danach die Bewertung. Die drei
    Bewertungsschritte nutzen dieselbe Aktion `einkauf.muster_bewerten`
    mit Schritt-params (`ergebnis`) — je Zustand genau ein Schritt.
  - **Golden Sample** = freigegeben mit Marke `golden`; höchstens eines je
    Projekt und Lieferant (ein neues ersetzt das alte, Teilindex).
    Bewerten ist nicht `ki` — über die Serie entscheidet ein Mensch.
- **Musterpflicht hart in SQL:** `einkaufsprojekte.muster_pflicht`; ein
  Trigger am Statuswechsel nach `bestellt` verweigert die Bestellung ohne
  freigegebenes Golden Sample **des gewählten Lieferanten** — gleich über
  welchen Weg bestellt wird, die Transaktion (Artikel, Bestellung, Preise)
  rollt zurück. Ein Golden Sample eines anderen Lieferanten zählt nicht.
  Die Pflicht lässt sich nur bis zur Bestellung ändern; der Wechsel steht im
  Verlauf.
- **Neue Version des Einkaufsprojekts:** nach „Angebot wählen" die Weiche
  „Musterpflicht?" (`muster_pflicht`, abgeleitet `golden_sample` aus
  `prozess_beleg_daten`); ohne Golden Sample führt der Weg durch den
  Teilprozess „Bemusterung" (Runden hängen über `projekt_id`). Der Schritt
  ist „optional" über die Weiche, nicht abschaltbar — die Musterpflicht ist
  eine Datenregel, die keine Prozessanpassung aushebeln soll.
- **Werkzeuge sind Betriebsmittel, kein Ablauf** — prozessfrei wie die
  Mail-Threads (0093); der Status (in Auftrag, aktiv, gesperrt,
  ausgemustert) ist die einzige Wahrheit, gesetzt per Aktion mit Grund.
  Ein Prozessgraph ginge auch nicht: aktiv ↔ gesperrt wäre ein Zyklus.
  - Schüsse werden **von Hand gebucht** (der Lieferant meldet je Los);
    Korrekturen nach unten, nie unter 0. Die Buchungen stehen im Verlauf,
    eine eigene Tabelle lohnt (noch) nicht.
  - **Werkzeugkosten im gewählten Angebot legen beim Bestellen das
    Werkzeug an** (in Auftrag, Eigentum bei uns, an der Werkzeugkosten-
    Zeile) — ein vorab angelegtes des Projekts wird verknüpft statt
    verdoppelt.
- **Lieferantenverträge sind eine eigene Tabelle** (`lieferantenvertraege`),
  bewusst getrennt von `vertraege` (Fixkosten der Finanzen, 0059): andere
  Fragen (Geheimhaltung, Qualität, Preise statt Zahlungen). Prozessfrei
  (Register). Kündigungsfrist in Monaten wie bei 0059, dazu automatische
  Verlängerung — ohne sie wäre eine Kündigungsfrist bei befristeten
  Verträgen bedeutungslos.
  - **Laufzeitende und Stichtag rechnet nur die Datenbank**
    (`lieferantenvertrag_ende/_stichtag`); Liste, Akte und Wiedervorlage
    lesen dieselbe Wahrheit.
  - **Preisliste → Lieferantenpreise** (`vendor_prices.vertrag_id`) mit der
    Gültigkeit des Vertrags in seiner Währung, aus Zeilen „Artikel / ab
    Menge: Preis" (auch aus Excel kopiert). Alles oder nichts; eine zweite
    Übernahme ersetzt. Gültigkeit folgt Vertragsänderungen, „beenden" kürzt
    sie.
- **Regelbasierte Wiedervorlagen als Sicht** `einkauf_regel_wiedervorlagen`
  (wie im Plan, Leitlinie 8): ablaufende Verträge ab Stichtag − Vorlauf
  (Standard 30 Tage) und — zusätzlich zum Plan — Werkzeuge ab 90 % der
  Schuss-Lebensdauer (sonst wäre die Lebensdauer nur eine Zahl). Sie zählen
  im Menü mit, erscheinen in der Wiedervorlagen-Liste, an der Akte und am
  Beleg und verschwinden von selbst, wenn der Grund behoben ist —
  „erledigen" gibt es für sie nicht.
- **Nummer:** 0107 (der Plan nannte 0096; reserviert war 0105 — weil 0106 vor dieser Stufe ausgerollt wurde, umbenannt, damit Prod und frische Datenbanken dieselbe Reihenfolge fahren).

Doku: [module/einkaufstool.md](module/einkaufstool.md) → Stufe 4,
[prozesse.md](prozesse.md) → „Bemusterung".

## 2026-10-01 — Adresse prüfen (DHL validate) und Bestand an Zweitangebote

**Anlass:** zwei offene KRNL-Punkte des Go-live-Plans
([go-live.md](go-live.md) §5 und §6). Erstens fiel eine falsche Adresse
erst beim Label auf — und die Ablehnung war dann nur als
„consignee.postalCode: …" zu lesen. Zweitens bekam im Shop nur das
verknüpfte Angebot einer SKU den Bestand; die Bundle-Bestandteile mit
derselben SKU („Black Week Editions") blieben stehen, und die Bundles-App
rechnet die Bundle-Verfügbarkeit genau aus ihnen.

**Entschieden — Adresse prüfen:**
- Neue Registry-Aktion **`versand.adresse_pruefen`** (beleggebunden an die
  Lieferung, prozessfrei: ein Prüfwerkzeug ohne Zustandswechsel, kein
  Prozessschritt). Sie schickt **denselben Request wie „Label erstellen"**
  an `POST /orders`, nur mit `validate=true` — Adresse, Produkt, Gewicht,
  Abrechnungsnummer und Druckformat kommen aus einer gemeinsamen
  Zusammenstellung (`sendungFuerPicking` + `dhlEingabe` in
  `versand/service.ts`, `sendungsAnfrage` in `dhl.ts`). DHL erzeugt dabei
  kein Label; gespeichert wird nur ein Protokolleintrag an der Lieferung,
  **keine Migration, keine Cache-Spalte** (das Ergebnis veraltet mit jeder
  Adressänderung).
- Ergebnis in Klartext: „Adresse ok" oder die Beanstandungen. DHL-Fehler
  (so lehnt DHL das Label ab) und Hinweise (Label ginge, aber z. B. nicht
  leitcodierbar = Nachcodierungs-Entgelt) zählen beide als Beanstandung —
  die Aktion endet dann mit der Meldung als Fehler (rot am Knopf), damit
  niemand ein „ok" überliest.
- **Lesbare Meldungen überall**, auch beim echten Label: KRNL fragt DHL mit
  `Accept-Language: de-DE` und übersetzt Feldpfade und bekannte englische
  Texte (`dhl-validierung.ts`: „Hausnummer fehlt", „PLZ passt nicht zum
  Ort", „Absender: PLZ ungültig"). Eine unvollständige Lieferadresse nennt
  die fehlenden Felder, bevor DHL gefragt wird.
- Knöpfe: am Verkaufsauftrag (Karte „Lieferadresse", für die offene
  Lieferung), in der Versandliste (Spalte „Ziel", solange kein Label
  existiert) und im Packablauf des Scanfelds (vor dem Label; eine
  Beanstandung ist dort ein Hinweis, kein Abbruch).
- Der DHL-Fake prüft mit: deutsche PLZ ohne fünf Ziffern = Fehler (auch der
  Fake-Labeldruck lehnt ab), fehlende Hausnummer = Hinweis.

**Entschieden — Zweitangebote im Bestand:**
- Die SKU bleibt genau ein Artikel (Eintrag 2026-09-29). Zweitangebote
  bekommen eine eigene Tabelle **`shopify_zweitangebote`** (Migration
  0106): je weiterem Shop-Angebot den Artikel, die eigene Shop-Variante und
  ihr InventoryItem, den gemeldeten Stand und eine **eigene Steuerung**
  (auto = wie der Artikel, immer = Deckel, aus = 0) — so lässt sich eine
  abgelaufene Aktion abschalten, ohne den Artikel abzuschalten.
- Gefunden werden sie beim Produktimport (die bisher nur gezählten
  Zweitangebote werden gemerkt, auch die doppelte SKU im selben Produkt)
  und beim Lesen des Shop-Stands (viertelstündlich und „Shop-Stand holen":
  unverknüpfte Shop-Variante, deren SKU ein Artikel trägt — nie Bundles).
  Bestehende Daten füllt also der nächste Reconcile-Lauf, ohne Handarbeit.
- Jede Bestandsmeldung geht an alle Zweitangebote mit derselben Menge
  (`shopify_soll_menge_zweitangebot`: aus 0, immer Deckel, sonst
  `shopify_soll_menge` des Artikels — alle Regeln aus 0101 gelten) — als
  **eigene Mutation** nach der Hauptmeldung: lehnt Shopify ein Angebot ab
  (z. B. nicht am Standort geführt), kommt der Artikel trotzdem an, das
  Angebot trägt den Grund und wird erst bei neuer Menge wieder versucht.
  Made-to-Order-Zweitangebote werden wie ihr Artikel einmal eingerichtet
  (Menge verfolgen, DENY), der Webhook `inventory_levels/update` korrigiert
  sie wie Artikel.
- **Modi unverändert:** lesen = nichts geht hinaus; Probelauf = ein
  eigener „würde senden"-Eintrag „Bestand an Zweitangebote" in der
  Debug-Box mit eigenem Probe-Stand; schreiben = senden.

Umgesetzt in `versand/dhl.ts`, `dhl-validierung.ts`, `dhl-fake.ts`,
`service.ts`, `registry/versand*.ts`; `integrationen/inventar.ts`,
`inventar-logik.ts`, `zweitangebote.ts`, `produkt-import.ts`,
`shop-verfuegbarkeit.ts`, neue Aktion `verkauf.shop_zweitangebot_setzen`
(Karte „Zweitangebote" in der Shop-Verfügbarkeit). Nachweis:
`tests/dhl-validierung.test.ts`, `tests/prozesse/adresse-pruefen.test.ts`,
`tests/prozesse/shopify-zweitangebote.test.ts` (zwei Meldungen für eine
Variante mit Zweitangebot), Ergänzungen in `tests/inventar.test.ts`,
`tests/probe-anzeige.test.ts` und `tests/prozesse/produkt-import.test.ts`.
Doku: [module/versand.md](module/versand.md),
[module/integrationen.md](module/integrationen.md),
[api-referenz/dhl.md](api-referenz/dhl.md), [go-live.md](go-live.md).

## 2026-10-01 — Fertigungs- und Artikel-Etiketten drucken (kein Autodruck beim Bestätigen)

**Anlass:** Seit 0087 gibt es die Druckarten `fertigungsetikett` und
`artikeletikett` (Druckwege, Spalten in `druckauftraege`), aber nichts
erzeugte die Aufträge, und der Agent bekam für beide „kann diese Version
noch nicht drucken". ANVIL hat den Label-Ident-Drucker in der Fertigung
genau dafür und Brother QL an den Packtischen.

**Entschieden:**
- **Zwei prozessfreie Registry-Aktionen** durch den Torwächter (Drucken
  ändert keinen Belegstatus, Muster `fertigung.zettel_drucken`):
  `fertigung.etikett_drucken` (ids, Knopf „Etikett drucken" am Auftrag und
  „Etiketten drucken" in der Auswahl der Auftragsliste) und
  `lager.artikeletikett_drucken` (Positionen Variante × Anzahl 1–500, an der
  Variante mit Anzahlfeld und nach dem Wareneingang mit der gebuchten Menge
  je Zeile; `ki: true` — „20 Etiketten für KC-001", Varianten über
  SKU/Barcode/Name aufgelöst). Druckweg wie überall seit 0087: Platz →
  Ersatz → PDF im Browser (`/api/etikett/fertigung`, `/api/etikett/artikel`,
  Standardformat 100 × 50 mm).
- **Artikel-Etiketten gehören dem Bereich Lager**, nicht Produkte: geklebt
  wird an der Ware, und die Lager-Rolle soll Stammdaten weiter nur lesen.
  Fertigungsleute, die auch Artikel-Etiketten brauchen, bekommen die
  Zusatzrolle Lager (0096).
- **Seitengröße = Etikett des Zieldruckers** (`breite_mm × hoehe_mm`; ohne
  Maße 100 × 50 mm), die Fläche wird je Größe aufgeteilt: wird der Code
  flacher als 8 mm, fallen erst zweite Zeilen, dann Nebenzeilen weg. Je
  Kopie eine Seite im PDF — die Agenten drucken jedes PDF genau einmal,
  `anzahl` braucht dort keine Sonderbehandlung. Ein Inhaltskasten ohne
  Umbruch hält es bei einer Seite je Etikett, auch wenn ein Name länger
  ist als geschätzt.
- **Barcodes als Vektor** (Balken als ein Pfad) statt PNG: der
  Etikettendrucker rastert selbst, beim Einpassen (`fit`) verschwimmt
  nichts. Kodiert wird mit dem vorhandenen bwip-js (Rohmuster); kein neues
  Paket. MO-Nummer als Code 128 (das Scanfeld liest sie auch mit
  US-Belegung, `-` statt `/`); Artikel: gültige EAN-13 als EAN, sonst der
  Barcode bzw. die SKU als Code 128 — dieselbe Wahl wie auf Zettel und
  Packzettel, damit der Gegenscan am Packtisch jedes Etikett erkennt.
- **Kein automatischer Etikettendruck beim Bestätigen.** Bestätigt wird auf
  vielen Wegen (Knopf, KI, Verkaufsauftrag mit Auftragsfertigung,
  Shopify-Import) — ein Druck nur am Knopf wäre ein Sonderweg, der mal
  druckt und mal nicht; und das Etikett gehört zum Arbeitsbeginn (mit dem
  Zettel), nicht zur Bestätigung Tage vorher, sonst stapeln sich Etiketten
  am Drucker. Soll es später automatisch gehen, wird es ein Schritt im
  Fertigungsprozess (Prozess First), keine versteckte Nebenwirkung im
  Executor.
- Ein noch offener Auftrag derselben Variante bzw. desselben Fertigungs-
  auftrags am selben Drucker wird weiter nicht verdoppelt (Doppelklick) —
  neu sagt die Meldung das („lag schon in der Warteschlange"), statt still
  zu schlucken (`druckEinreihen` liefert, ob eingereiht wurde).
- PDF-Aufbau ohne JSX (`createElement`) und ohne Datenbank
  (`modules/druck/etikett-pdf.ts`, Rechnen in `etikett-layout.ts`, Daten in
  `etiketten.ts`) — Unit- und Prozesstests rendern denselben Code wie die
  App. Keine Migration (0107 bleibt frei).

Nachweis: `tests/etiketten.test.ts` (Code-128-Decoder mit Prüfsummen-
Testvektoren gegen die Balken des Etiketts, EAN-13-Prüfziffern,
Flächenaufteilung je Etikettengröße, Seiten und Seitengröße des PDF,
Formular-Adapter), `tests/prozesse/etiketten.test.ts` (Auftrag mit Art,
Drucker und Anzahl am Etikettendrucker des Platzes, PDF im Format des
Druckers beim Abholen, Doppelklick, Ersatz, Browser-Link ohne Drucker und
im Modus „PDF im Browser", Rechte). Doku:
[module/versand.md](module/versand.md) „Etiketten",
[module/fertigung.md](module/fertigung.md) „Drucken",
[module/lager.md](module/lager.md), [prozesse.md](prozesse.md).

## 2026-10-01 — Zweiter Faktor: Schlüsselwechsel ohne Neueinrichtung

**Anlass:** Beim Zusammenstellen der Betreiber-Aufgaben: In Prod hat ein
Admin den zweiten Faktor eingerichtet, `ZWEIFAKTOR_SCHLUESSEL` ist (laut
go-live) noch nicht gesetzt. Hätte der Betreiber die Variable wie empfohlen
nachgezogen, wäre sein TOTP-Geheimnis (mit `SESSION_SECRET` verschlüsselt)
unlesbar geworden — Aussperren durch Befolgen der Checkliste.

**Entschieden:** Entschlüsselt wird mit dem aktuellen Schlüssel und, wenn das
scheitert, mit den alten: `SESSION_SECRET` (sobald `ZWEIFAKTOR_SCHLUESSEL`
gesetzt ist) und optional `ZWEIFAKTOR_SCHLUESSEL_ALT` (für spätere
Rotationen). Wer mit einem alten Schlüssel gelesen wurde, wird beim nächsten
gültigen Code mit dem aktuellen neu verschlüsselt — der gültige Code beweist,
dass das Geheimnis echt ist. Kein Standardwert, ohne passenden Schlüssel
scheitert es weiter laut.

Umgesetzt in `auth/geheimnis.ts` (`alteSchluessel`,
`entschluesselnMitRueckfall`) und `auth/zweifaktor.ts`; dokumentiert in
[vercel-supabase.md](vercel-supabase.md) und [go-live.md](go-live.md); Tests
`tests/geheimnis.test.ts`, `tests/zweifaktor.test.ts`.

## 2026-10-01 — Querverweise überall

**Anlass:** Betreiber in der Verkaufsliste: „Mir fehlen Links, überall —
zwischen Status, von Auftrag zu Auftrag. Ich sehe ‚1 offen', ‚Lieferung
begonnen', da muss ich draufklicken können." Und im Versand: „Warum kann
ich hier nicht auf den Kunden klicken? Prüfe das in der gesamten App."

**Entschieden:**
- **Status sind Wege, keine Sackgassen.** Ein Statusschild führt zu dem
  Beleg dahinter: Lieferstatus → die eine (offene) Lieferung, bei mehreren
  die Transfers des Auftrags (`/lager?auftrag=<id>`); „N offen" in der
  Fertigung → `/fertigung?auftrag=<id>`; Abrechnung → Rechnung;
  Wareneingang → Eingang. Dafür kann `Badge` ein `href` tragen.
- **Namen führen zur Akte, Nummern zum Beleg:** Kunden zu `/kontakte/<id>`,
  Lieferanten im Einkauf zur Lieferantenakte, Belegnummern und Herkunft
  (origin) zur Detailseite — in beide Richtungen (Rückstand ↔ Original,
  Reparatur ↔ Vorgang ↔ Auftrag, Gutschrift ↔ Rechnung). Die Herkunfts-
  Zuordnung steht an einer Stelle (`lager/herkunft.ts`,
  `einkauf/querverweise.ts`).
- Zusatzdaten für die Links kommen aus Joins/Arrays derselben Abfrage —
  kein N+1. Fachlogik bleibt unberührt.
- **Wächter `tests/querverweise.test.ts`:** eine Tabellenzelle, die nur
  Kunde, Lieferant oder Belegnummer als Text zeigt, macht die Suite rot
  (Seiten und Bausteine); Ausnahmen nur in einer geschlossenen,
  begründeten Liste — derzeit leer.
- Bewusst ohne Link: Sendungen gehen weiter zur DHL-Verfolgung (keine
  interne Sendungsseite), Kundenrechnungen gibt es noch nicht.

Umgesetzt quer durch `src/app/(erp)/**` und `components/`; dokumentiert
in den Modul-Dokus (Abschnitte „Querverweise") und [prozesse.md](prozesse.md).

## 2026-10-01 — Aufgaben für Mitarbeiter

**Anlass:** Betreiber: „Aufgaben für meine Mitarbeiter anlegen — feg mal
hinten das Lager durch, bereite dies und das vor — mit Zeiten, die bei denen
in der Übersicht aufploppen, auch über Sprechen. Klein, aber es soll
funktionieren."

**Entschieden:**
- Eigene Tabelle `aufgaben` (0104), **prozessfrei** wie die Wiedervorlagen:
  eine Aufgabe ist ein Zettel mit Haken, kein Ablauf — `status` ist die
  einzige Zustandswahrheit, ein Prozessgraph mit zwei Zuständen brächte nur
  Verwaltung. Schreiben nur über die Registry (`aufgaben.anlegen`,
  `aufgaben.erledigen`, `aufgaben.verwerfen`).
- **Zuständig ist eine Person oder ein Team** (Rolle Lager/Fertigung/Büro,
  inkl. Zusatzrollen) — „ans Lager" ohne einen Namen festzulegen; erledigt
  einer aus dem Team, ist sie für alle weg.
- **Neuer Bereich `aufgaben`, den jede Rolle schreibt** (wie `fehler`):
  abhaken muss jeder können, und ein Lagerist darf dem Kollegen etwas
  auftragen. Wer welche Aufgabe abhaken/verwerfen darf, entscheidet eine
  reine Regel (`modules/aufgaben/rechte.ts`) in Ausführung UND Oberfläche.
- **Zuständig und Termin als Text** im Schema (nicht als ID/Datum): so wird
  gesprochen („Tino", „das Lager", „morgen 15 Uhr"); aufgelöst wird in der
  Ausführung, mehrdeutig wird abgewiesen statt geraten. Termin in Berliner
  Ortszeit (`faellig_um` als generierte Spalte), weil der Server in UTC läuft.
- Sichtbar als „Deine Aufgaben" **über** den Systemsignalen der Übersicht
  (dort wartet ein Mensch), als Zähler am Menüpunkt (heute oder früher
  fällig) und auf `/aufgaben`.
- Bewusst später: Wiederholung, Verschieben, Belegbezug, Telegram-Hinweis.

Umgesetzt in `0104_aufgaben.sql`, `registry/aufgaben(-ausfuehren).ts`,
`modules/aufgaben/`, `(erp)/aufgaben/`, `components/aufgaben-liste.tsx`,
Übersicht und Navigation; dokumentiert in
[module/personal.md](module/personal.md); Tests `tests/aufgaben.test.ts`,
`tests/prozesse/aufgaben.test.ts`.

## 2026-10-01 — Heute und Zähler: Anfragen, Reparaturen, Fertigung

**Anlass:** Betreiber: Die Reparaturanfrage aus dem Shop kam an, aber ohne
„1" neben der Navigation, und die Übersicht zeigte nicht, was heute
ansteht — „da müssen auch Reparaturen, Fertigungsaufträge usw. rein".

**Entschieden:**
- „Offen" für Vorgänge wird aus dem Prozessgraphen abgeleitet: offen, solange
  der Prozess vom aktuellen Zustand aus noch eine Aktion anbietet
  (`offeneVorgaenge()`). Keine Zustandsliste im Code — neue Vorgangs-Prozesse
  zählen automatisch mit (Chamäleon).
- Dieselbe Zahl als Zähler am Prozess-Menüpunkt (z. B. „Reparaturanfrage")
  und an „Vorgänge"; in der Übersicht eine violette Karte je Prozess mit
  offenen Vorgängen (Entscheidung nötig).
- Weitere Karten: Reparaturen in Arbeit / fertig zum Rückversand,
  Fertigungsaufträge fällig (bis heute) bzw. offen, „Label da, nicht
  ausgebucht", Wareneingänge heute, neue Lieferanten-Mails, Wiedervorlagen.

Umgesetzt in `prozesse/offene-vorgaenge.ts`, `(erp)/layout.tsx`,
`(erp)/page.tsx`; dokumentiert in [prozesse.md](prozesse.md); Test
`tests/prozesse/offene-vorgaenge.test.ts`.

## 2026-10-01 — Reparaturformular im Kleid des Themes, per du

**Anlass:** Erster Blick im Shop: im neuen (dunklen) Theme unlesbar —
die festen Rückfallfarben ergaben dunkle Schrift auf dunklem Grund. Dazu:
der Shop duzt, das Formular siezte, und der Platzhalter „Die Leertaste
prellt" ist Fachjargon („sagt man in DE nicht").

**Entschieden:**
- Das Formular nutzt das Markup und Stylesheet des Theme-Kontaktformulars
  (Dawn: `field`/`field__input`/`field__label`, `button`, `page-width
  page-width--narrow`, `color-background-1`; CSS per
  `asset_url | stylesheet_tag`). Eigenes CSS nur für Layout-Rückfälle, keine
  Farben, Schriften, Rahmen — ein Test wacht darüber. Hinweisseiten bleiben
  ohne Liquid (Fehlerstatus wird evtl. nicht gerendert).
- Kundentexte (Formular, Danke- und Hinweisseiten, Eingangsbestätigung,
  Retourenlabel-Mail, Website-Formular) duzen.
- Platzhalter in Alltagssprache; im Theme-Formular steht der Feldname als
  Platzhalter (schwebendes Label), der Hinweis darunter.

Umgesetzt in `reparatur/shop-seiten.ts`, `shared/reparaturanfrage.ts`,
`service/reparatur/*`, `integrationen/jobs.ts`; dokumentiert in
[website.md](website.md); Tests `tests/shop-proxy.test.ts`,
`tests/prozesse/shop-reparatur.test.ts`.

## 2026-10-01 — Gewichte im Versand

**Anlass:** Betreiber: „Wir brauchen eine Funktion, Gewichte im
Versandprozess zu setzen, falls keine gepflegt sind — die wurden aus
Shopify nicht übernommen." Der Produktimport las tatsächlich keine Gewichte.

**Entschieden:**
- `versand.gewichte_aus_shopify`: Gewicht je Shop-Variante
  (`inventoryItem.measurement.weight`) lesen, in Gramm umrechnen, nur dort
  setzen, wo KRNL keines führt (überschreiben nur auf Wunsch) — gepflegte
  Gewichte gehen nicht verloren. Reine Abfrage, daher auch im Lesemodus.
- `versand.artikelgewicht_setzen` im Bereich **Versand**, nicht Produkte:
  die Lager-Rolle packt und darf Produkte nur lesen — sie muss das fehlende
  Gewicht trotzdem am Tisch setzen können. Gespeichert wird am Artikel
  (`product_templates.weight_g`), also für alle Varianten.
- Erfassung dort, wo es auffällt: Karte „Gewichte fehlen" in der
  Versandliste und Eingabe je Position beim Packen (danach Neuberechnung
  von Paketgewicht und DHL-Produkt).

Umgesetzt in `integrationen/gewichte.ts` (+ `gewichte-logik.ts`),
`registry/versand.ts`, `versand-ausfuehren.ts`, `versand/packtisch-beleg.ts`,
Versandseite, `packtisch.tsx`; dokumentiert in
[module/versand.md](module/versand.md); Tests `tests/gewichte-logik.test.ts`,
`tests/prozesse/gewichte.test.ts`.

## 2026-10-01 — Sprachansagen im Scanfeld

**Anlass:** Betreiber: „Wir brauchen Feedback-Sounds, Stimme, wenn Dinge
im Scanprozess stattfinden — bestätigt, gebucht, nicht gefunden. Stimme
haben wir ja in Sprechen, dann kann die genauso sein."

**Entschieden:**
- Feste Sätze je Ereignis statt frei erzeugter Texte: sofort abspielbar
  (vorgeladen), keine Wartezeit beim schnellen Scannen, und die Route kann
  nichts Beliebiges sprechen (kein missbrauchbarer Sprachausgabe-Endpunkt).
- Gleiche Stimme wie der Sprachmodus über die OpenAI-Sprachausgabe
  (`gpt-4o-mini-tts`, `SPRECHEN_STIMME`); die Realtime-Sitzung von
  „Sprechen" wäre für Einzelsätze zu schwer.
- Gesprochen ersetzt den Piepton; ohne Stimme bleibt der Piepton. Eine neue
  Ansage unterbricht die laufende. Schalter je Gerät.

Umgesetzt in `scanner-ansagen.ts`, `ki/ansage.ts`,
`/api/scanner/ansage/[schluessel]`, `components/use-ansage.ts`,
`scanner.tsx`, `packtisch.tsx`, `scanner/arbeitsplatz.tsx`; dokumentiert
in [module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md);
Test `tests/scanner-ansagen.test.ts`.

## 2026-10-01 — App Proxy: keine Schrägstrich-Umleitung

**Anlass:** Erster Test im Shop: `/apps/reparatur` endete in einer 404 auf
der Shop-Domain. Shopify ruft den Proxy als `/api/shopify/proxy/?…` auf,
Next.js leitete mit 308 auf die Fassung ohne Schrägstrich um — mit
relativem `Location`. Shopify reicht Umleitungen an den Browser durch, der
sie gegen die Shop-Domain auflöst.

**Entschieden:** `skipTrailingSlashRedirect: true` in `next.config.ts`.
Alle Routen passen ohnehin mit und ohne Schrägstrich (geprüft: Seiten
leiten wie bisher zum Login, APIs antworten gleich); es entfällt nur die
kosmetische Umleitung. Eine Middleware nur für den Proxy wäre aufwendiger
und liefe vor jeder Anfrage.

Umgesetzt in `next.config.ts`; dokumentiert in [website.md](website.md).

## 2026-10-01 — Eigene Shopify-App für den App Proxy

**Anlass:** Der Betreiber legt für das Reparaturformular eine eigene App
„reparatur" im Dev Dashboard an, statt die KRNL-App zu ändern.

**Entschieden:** Empfohlener Weg. Eine neue Version der KRNL-App müsste
alle bisherigen Scopes wieder führen — einer vergessen, und Bestellungen,
Bestand und Fulfillment brechen weg. Die eigene App bekommt nur
`write_app_proxy` (geringste Rechte), keine Admin-Oberfläche. Ihr Client
Secret steht in `SHOPIFY_PROXY_SECRET`; `proxySchluessel()` nimmt es vor
`SHOPIFY_CLIENT_SECRET` (der bleibt Rückfall, wenn der Proxy doch an der
KRNL-App hängt). Ergänzt den Eintrag „Reparaturformular im Shop über den
Shopify App Proxy".

Umgesetzt in `shopify-proxy.ts`, `umgebung.ts`, `.env.example`;
dokumentiert in [website.md](website.md) und [go-live.md](go-live.md);
Test `tests/shop-proxy.test.ts`.

## 2026-10-01 — Reparaturformular im Shop über den Shopify App Proxy

**Anlass:** Betreiber: Das öffentliche Reparaturformular
(`/service/reparatur` auf der Vercel-Domain) soll im Shop auf anvil.gg
laufen. Kunden sollen die Vercel-Domain nicht benutzen, und es soll nicht
nachvollziehbar sein, dass ein ERP dahinter steht.

**Entschieden:** Shopify **App Proxy**. `https://anvil.gg/apps/reparatur`
wird von Shopify serverseitig an `/api/shopify/proxy` weitergeleitet (Query
mit `shop`, `logged_in_customer_id`, `path_prefix`, `timestamp`,
`signature`); die Antwort mit `Content-Type: application/liquid` rendert
Shopify im Theme. Einzelheiten:

- **Signatur ist die Zugangskontrolle**: HMAC-SHA256 mit dem Client Secret
  der Dev-Dashboard-App (dasselbe Secret wie für Webhooks und Token —
  keine neue Variable), konstante Vergleichszeit, Zeitfenster 90 Sekunden
  (wie Shopifys eigene Bibliothek), `shop` muss der eigene sein. Ohne
  Schlüssel wird abgewiesen; im Fake-Betrieb gilt ein fester
  Attrappen-Schlüssel statt einer übersprungenen Prüfung. Shopifys drei
  abgedruckte Beispielsignaturen (Secret „hush") rechnet der Test exakt
  nach.
- **Ein Codepfad, zwei Kanäle**: Die Eingangslogik der Route
  `/api/reparaturanfrage` zieht nach `modules/reparatur/anfrage-eingang.ts`
  (`reparaturanfrageAufnehmen`); Website-Route und Proxy-Route rufen nur
  noch sie. Die Ausnahme vom Torwächter (2026-09-19) bleibt damit eine
  Stelle — kein vorgetäuschter Nutzer, keine Registry-Aktion. Ein Wächter
  hält die Liste der Aufrufer und der Orte, die Vorgänge anlegen, geschlossen.
- **Kanal als `vorgaenge.quelle = 'shop'`**, nicht als `zusatz.kanal`: der
  `zusatz` zeigt in der Vorgangsmaske jeden Schlüssel ohne Felddefinition
  als „Feld wurde entfernt" (dieselbe Begründung wie beim `absender_hash`
  2026-09-19). Die Spalte ist Freitext, keine Migration; das
  Tabelleninventar (`schema-doku.ts`) nennt den neuen Wert, am Vorgang
  steht das Badge „Shop-Formular".
- **Drossel ohne IP**: Shopify ruft serverseitig, Vercel überschreibt
  `X-Forwarded-For` — ein IP-Hash zählte Shopifys Egress-Adressen und
  sperrte nach fünf Anfragen den ganzen Shop. Schlüssel ist der Hash aus
  `shop:` + angemeldetem Kunden, sonst E-Mail; Grenze wie bisher 5 in 10
  Minuten.
- **Dubletten** (gleiche E-Mail und Fehlerbeschreibung binnen 10 Minuten)
  bekommen die Nummer der ersten Anfrage — für beide Kanäle, weil ohne
  JavaScript und ohne Post-Redirect-Get (Shopify folgt Redirects selbst)
  ein Doppelklick oder Neuladen sonst zwei Vorgänge erzeugte. Gleichzeitige
  Requests serialisiert ein Advisory-Lock je E-Mail; Insert, Audit und
  Outbox-Job laufen in einer Transaktion.
- **Seiten selbsttragend und Liquid-sicher**: Inline-Stil auf den
  Theme-Variablen, keine Assets oder URLs unseres Hosts, kein Systemname;
  jeder Wert HTML-escaped und `{ } %` als Entitäten, damit Kundeneingaben
  nie als Liquid ausgewertet werden. Bedienbar ohne JavaScript.
- **Vorbelegung** angemeldeter Kunden nur aus `partners.shopify_customer_id`
  (kein Admin-API-Aufruf, kein neuer Scope außer `write_app_proxy`), dazu
  die letzten fünf Bestellnummern. Der Vorgang bekommt keinen Partner —
  die Zuordnung bleibt Sache der Annahme (schmaler Schreibweg).
- **Service-Hinweis nach der Antwort** (`after()`), damit Shopify und Kunde
  nicht auf den Mailversand warten.
- **`REPARATUR_SHOP_URL`** (optional) lässt `/service/reparatur` mit 308 in
  den Shop umleiten; ohne Variable bleibt alles wie bisher.

**Verworfen:**
- **iframe** der Vercel-Seite im Shop: `X-Frame-Options: DENY` verbietet
  es (bewusst, Clickjacking), und die Vercel-Domain stünde im Quelltext —
  genau die Nachvollziehbarkeit, die vermieden werden soll.
- **Theme App Extension** (App-Block im Theme-Editor): sauberer für den
  Händler, braucht aber eine eigene Extension mit Build und Deploy über die
  Shopify CLI; die Daten müssten trotzdem über einen App Proxy kommen.
  Spätere Ausbaustufe, wenn das Formular frei platzierbar sein soll.
- **Shopify Forms / Kontaktformular**: landet als Mail bzw. in Shopify,
  nicht als Vorgang mit Prüfregeln, Drossel und Outbox-Bestätigung — der
  Prozess `reparatur_anfrage` bekäme seinen Eingang über einen
  Medienbruch.

Umgesetzt in `src/app/api/shopify/proxy/[[...pfad]]/route.ts`,
`src/modules/integrationen/shopify-proxy.ts`,
`src/modules/reparatur/anfrage-eingang.ts`,
`src/modules/reparatur/shop-seiten.ts`, `scripts/shop-proxy-url.ts`;
dokumentiert in [website.md](website.md) („Im Shop (App Proxy)", mit
Betreiberschritten), [vercel-supabase.md](vercel-supabase.md)
(Deployment-Protection-Ausnahme), [go-live.md](go-live.md); Tests
`tests/shop-proxy.test.ts`, `tests/prozesse/shop-reparatur.test.ts`,
Wächter in `tests/reparatur-anfrage.test.ts`.

## 2026-10-01 — Konten löschen

**Anlass:** Betreiber: „Ich kann Konten nicht löschen" — das Seed-Konto
`admin@example.com` soll vor dem Go-Live weg (go-live.md §4), es gab nur
„Deaktivieren".

**Entschieden:** Neue Aktion `einstellungen.benutzer_loeschen` (nur Admin,
über den Torwächter): löscht das Konto endgültig. Alle Fremdschlüssel auf
`users` sind bereits `set null` (Zuständigkeiten) oder `cascade`
(Sitzungen, 2FA, Geräte, Nutzungszähler, Sprachprotokolle) — Belege
bleiben unverändert, der Verlauf (audit_log mit Namen als Text) auch; vor
dem Löschen schreibt die Aktion „Benutzer gelöscht: Name (Kennung)". Nie
das eigene Konto, nie der letzte aktive Administrator. Für Personen, die
im Betrieb gearbeitet haben, bleibt Deaktivieren der empfohlene Weg.

Umgesetzt in `registry/einstellungen.ts`, `einstellungen-ausfuehren.ts`,
Einstellungen → Benutzer; dokumentiert in
[module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md);
Test `tests/prozesse/rollen-benutzer.test.ts`.

## 2026-10-01 — Ein Scanfeld: die Nummer entscheidet den Ablauf

**Anlass:** Betreiber: „Wir haben zwei redundante Scannerfunktionen, die
was anderes tun. Es sollte nur ein Scanfeld geben und basierend auf der
Belegnummer der entsprechende Task ausgeführt werden." Ein versehentlich
am Scanner gescannter Packzettel lieferte kein Label — der Scanner kannte
Lieferungen nur als Transfer zum Buchen.

**Entschieden:**
- `/scanner` („Scannen") ist das eine Scanfeld. Lieferung (Packzettel,
  auch Auftrags-/Shop-Nummer) → Packablauf mit Label, Warenausgang und
  Shop-Rückmeldung; Wareneingang/Transfer → Checkliste mit Buchung;
  Fertigungsauftrag → Komponenten-Checkliste mit Fertigmeldung.
- Lieferungen werden nie mehr bloß als Transfer gebucht — ohne Label wüssten
  weder DHL noch der Shop vom Versand.
- Der Packtisch-Menüpunkt entfällt, `/packtisch` leitet um. Die Auflösung
  des Versand-Codes ist ein gemeinsames Modul (`versand/packtisch-beleg.ts`).
- Navigation: die zwei Kernfunktionen stehen oben und sind dauerhaft farbig
  markiert — Scannen violett, Sprechen orange. Ausdrücklicher Wunsch des
  Betreibers; Violett bleibt sonst der Entscheidungsakzent.

Umgesetzt in `scanner/arbeitsplatz.tsx`, `scanner.tsx`, `packtisch.tsx`,
`/api/scanner/lookup`, `versand/packtisch-beleg.ts`, `layout.tsx`,
`sidebar-nav.tsx`, `befehle.ts`, `globals.css`; dokumentiert in
[module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
und [module/versand.md](module/versand.md); Test
`tests/prozesse/scanfeld.test.ts`.

## 2026-10-01 — Datenbank-TLS im Code statt in der URL

**Anlass:** Vor dem Go-Live soll in Supabase „Enforce SSL" an. Frage des
Betreibers: `?sslmode=require` in die Umgebungsvariablen oder in den Code?
KRNL setzte bisher keine TLS-Option — postgres.js verschlüsselt nur, wenn
die URL es verlangt.

**Entschieden:** Im Code. `datenbankSsl(url)` gibt für jede entfernte
Datenbank `ssl: 'require'` und lokal/im Docker-Netz (localhost, 127.0.0.1,
::1, Dienstname ohne Punkt) kein TLS — für die App (`src/db/client.ts`) und
alle Wartungsskripte, auch Migration und Seed im Vercel-Build. Eine
ausdrückliche Angabe gewinnt: `sslmode`/`ssl` in der URL, `PGSSL`, und
`PGSSLMODE` (den postgres.js selbst nicht kennt, darum übersetzt). Damit
ist „Enforce SSL" ein Schalter in Supabase ohne Änderung an Vercel, und
niemand kann den Zusatz beim Rotieren des Passworts vergessen. `require`
verschlüsselt ohne Zertifikatsprüfung (wie libpq); `verify-full` mit dem
Supabase-Zertifikat bleibt über die URL möglich.

Umgesetzt in `src/db/ssl.ts`, `src/db/client.ts`, `scripts/*`; dokumentiert
in [vercel-supabase.md](vercel-supabase.md) und [go-live.md](go-live.md);
Test `tests/db-ssl.test.ts`.

## 2026-10-01 — Label bucht aus

**Anlass:** Betreiber: „Sobald das Label rausgeht, sollte immer ausgebucht
werden — der Haken sollte negativ funktionieren." Das Einzel-Label buchte
gar nicht aus, der Massendruck nur mit Haken; ohne ihn blieb die Ware im
Lager und Shopify erfuhr nichts vom Versand.

**Entschieden:**
- `versand.label_erstellen` und `versand.massendruck` buchen nach dem Label
  aus (Warenausgang, Kartonage, Shop-Rückmeldung) — wie der Packtisch. Der
  Haken ist die Ausnahme: „nur Label" bzw. „nicht ausbuchen".
- Ausgebucht wird nur eine reservierte Lieferung; scheitert die Buchung,
  bleibt das Label gültig und der Grund steht am Beleg — kein Rollback
  eines bei DHL schon erzeugten Labels.
- Neue Aktion `versand.gelabelte_ausbuchen` holt Lieferungen mit Label ohne
  Ausbuchung nach (Altbestand aus der Haken-Zeit, bewusst „nur Label").
- Ersatz-Label nach Storno auch für ausgebuchte Lieferungen; die neue
  Nummer geht als Tracking-Nachtrag an das bestehende Fulfillment. Sonst
  hätte das automatische Ausbuchen den Weg „falsches Label → stornieren →
  neu" verbaut.
- Prozess: neue Version von `shopify_bestellung_versand`, die Kante
  Label → Buchen heißt „bucht automatisch mit" (Muster Packtisch); die
  Aktion erklärt den Übergang `assigned → done`.
- Der DHL-Fake vergibt je Label eine neue Nummer (vorher stabil je
  Referenz — ein Ersatz-Label kollidierte).

Umgesetzt in Migration 0103, `versand-ausfuehren.ts` (`nachLabelAusbuchen`,
`gelabelteAusbuchen`), `registry/versand.ts`, `versand/gelabelt.ts`,
`versand/service.ts`, `versand/dhl-fake.ts`, Versandseite; dokumentiert in
[module/versand.md](module/versand.md); Test
`tests/prozesse/label-ausbuchen.test.ts`, Fixture `shopify-versand.ts`.

## 2026-10-01 — Shopify-Probelauf mit Debug-Box

**Anlass:** Betreiber will vor dem Scharfschalten im laufenden Betrieb
sehen, was KRNL an Shopify schicken würde — „es darf nicht scharf sein,
sondern nur ausgeben, was er machen würde".

**Entschieden:**
- Dritter Modus `probe` statt eines Testsystems: KRNL arbeitet mit echten
  Daten wie scharf, die eine Schreib-Naht (`shopifyGraphQL`) sendet nichts
  und protokolliert „würde senden" mit allen Variablen.
- Antworten werden **nicht** vorgetäuscht: Mutationen, deren Antwort IDs
  nach KRNL zurückschreibt (Fulfillments, Produkte), würden sonst falsche
  Verknüpfungen hinterlassen. Darum gilt der Job als übersprungen.
- Bestandsabgleich mit eigenem Probe-Stand: so zeigt die Box nur
  Änderungen, und das echte Scharfschalten meldet trotzdem alles einmal.
- Jede KRNL-Aktion stößt (außer im Lesemodus) den Abgleich an und lässt ihn
  direkt nach der Antwort laufen — im Probelauf sieht man sofort, ob etwas
  feuert; scharf sind KRNL-Änderungen in Sekunden im Shop.
- Debug-Box nur für Admins und nur im Probelauf, unten rechts (die Reiter
  sitzen rechts auf halber Höhe).

Umgesetzt in Migration 0102, `shopify.ts` (`ShopifyProbelauf`),
`shopify-modus.ts`, `inventar.ts`, `jobs.ts`, `torwaechter.ts`,
`server-aktion.ts`, `/api/shopify/probe`, `shopify-probe-box.tsx`;
dokumentiert in [module/integrationen.md](module/integrationen.md); Tests
`tests/probe-anzeige.test.ts`, `tests/prozesse/shopify-modus.test.ts`.

## 2026-10-01 — Shop-Verfügbarkeit: Regeln je Teil, Artikel, Variante und Option

**Anlass:** Die baubare Menge allein bildet nicht ab, wie ANVIL den Shop
steuert. Betreiber: mit Schwellen arbeiten (Blue Cases unter 2 → alles
weg), Teile zurückhalten (Yellow Cases), Artikel aus dem Verkauf nehmen
(Black Week Editions), Switch-Tester immer verfügbar (3D-Druck schnell
nachgebaut) — und eine Ansicht wie die Produktseite im Shop, in der man je
Option sieht, was gemeldet wird.

**Entschieden:**
- Regeln als Daten an Teil (`shop_oos_unter`, `shop_zurueckhalten`),
  Artikel/Variante (`shop_modus` auto|immer|aus, Variante vor Artikel) und
  Optionswert (`shop_option_sperren`); alle Änderungen über
  Registry-Aktionen `verkauf.shop_*`, jede stößt sofort einen Abgleich an.
- **Nur für den Shop**: `baubar()` bekommt einen Shop-Schalter; ohne ihn
  bleibt es die Fertigungssicht mit echtem Bestand. Die alte Signatur wird
  ersetzt (DESTRUKTIV-Zeile in 0101 — sonst wäre `baubar(x)` mehrdeutig).
- Schwelle bedeutet „unter N ausverkauft": es zählt nur, was über N − 1
  liegt — so kann Shopify nie das letzte zurückgehaltene Stück verkaufen.
- **Projekt** an der Vorlage statt Ableitung aus Namen: welche
  Shopify-Produkte im Shop als Farb-Pills zusammengehören, entscheidet der
  Betreiber.
- **Shop-Stand lesen** (nur Queries) in KRNL selbst, von Hand und
  viertelstündlich: Ist neben Soll, bevor scharfgeschaltet wird.

Umgesetzt in Migration 0101, `src/modules/integrationen/shop-verfuegbarkeit.ts`,
`inventar.ts` (`shopStandHolen`), Registry `verkauf-shop.ts`, Seite
`/verkauf/shop-verfuegbarkeit`; dokumentiert in
[module/integrationen.md](module/integrationen.md); Tests
`tests/fertigung.test.ts`, `tests/prozesse/shop-verfuegbarkeit.test.ts`.

## 2026-10-01 — Made-to-Order: baubare Menge an Shopify, Abgleich in Sekunden

**Anlass:** Tastaturen werden auf Auftrag gefertigt — in KRNL immer
Bestand 0, verkauft werden müssen sie trotzdem. Shopify hatte für sie gar
keinen Bestandsabgleich; fehlte Material, wurde trotzdem verkauft.
Betreiber: berechnen, was baubar ist, ausverkauft setzen, wenn Teile
fehlen — und „vor allem schnell abgleichen, z. B. bei Releases oder
Aktionen".

**Entschieden:**
- **Baubare Menge statt Lagerbestand** für alles mit Route Fertigen + Auf
  Auftrag und aktiver Stückliste (aus den Daten abgeleitet, keine Liste):
  `baubar()` über die gefilterte Stückliste, Engpass-Teil inklusive;
  offene Aufträge über die Reservierungen ihrer Fertigungsaufträge.
- **Meldung = baubar − Puffer, höchstens 99** (Standard), alternativ
  „fest 99 solange baubar". Empfehlung baubar: Shopify stoppt dann selbst
  bei 0, auch zwischen zwei Abgleichen.
- **Schnell**: Anstoß nach jeder importierten Shopify-Bestellung, im
  Webhook direkt nach der Antwort abgearbeitet (Sekunden); KRNL-Änderungen
  jede Minute; ein Abgleich zur Zeit mit Zähler-Nachlauf, damit bei
  Bestellwellen kein Anstoß verpufft (der Dedupe-Schlüssel ist belegt,
  solange ein Job läuft).
- **Nie still hochsetzen**: meldet der Shop weniger als KRNL, wird nicht
  sofort überschrieben (meist eine noch nicht importierte Bestellung).
- **Shopify-Einrichtung durch KRNL**: Mengenverfolgung an, Verkauf ohne
  Bestand aus — sonst wirkt keine Meldung. Erst mit Modus „schreiben".

Umgesetzt in Migration 0100 (`baubar`, `ist_made_to_order`,
`shopify_soll_menge`, `inventar_abgleich_anstossen`, Sicht
`shopify_inventory_drift`), `src/modules/integrationen/inventar.ts`,
`made-to-order.ts`, `import.ts`, Cron, Einstellung
`einstellungen.shopify_mto_setzen`; dokumentiert in
[module/integrationen.md](module/integrationen.md); Tests
`tests/fertigung.test.ts`, `tests/prozesse/shopify-made-to-order.test.ts`.

## 2026-09-30 — Doppelte Artikel zusammenführen (Shop-Artikel ↔ Odoo-Komponente)

**Anlass:** GATERON-Switches, PCB Foam u. a. gibt es zweimal — als
Shop-Artikel (SH00000115…, Bestand 0) und als von der Odoo-Übernahme
angelegte Komponente (SW-GT-…, mit Bestand, in den Stücklisten).
Betreiber: „Einzelteile" — es ist jeweils dasselbe Teil, keine Packung.

**Entschieden:**
- Zusammenführen **in den Shop-Artikel**, die Odoo-Kopie wird
  archiviert: Er trägt die Shopify-Kopplung und die Verkaufshistorie; die
  Odoo-Kopie hat nur Übernahme-Daten. Bestand (per Inventur, bewertet),
  aktive Stücklistenzeilen, offene Bewegungen, Lieferantenpreise,
  Meldebestand und `odoo_verweise` wandern mit; die Odoo-SKU wird SKU
  oder Barcode des Shop-Artikels.
- **Der Mensch bestätigt jedes Paar** (Knopf je Zeile). Vorausgewählt nur
  eindeutige Namenstreffer; unsichere Paare (Cherry Silent Red gegen
  GATERON Silent Red, PCB Foam gegen Middle/Bottom Foam) nicht.
- Registrierte Aktion statt SQL von Hand; hart statt still bei Belegen,
  fremden Lagerbuchungen, Stückliste am Ziel oder anderer Einheit.
- Bekannte Grenze: Einkaufspreis ist je Vorlage — mehrere Switch-Typen in
  einer Shop-Vorlage teilen sich einen Preis (der erste gesetzte gilt).

Umgesetzt in `src/modules/migration/odoo/doppelte.ts` und
`doppelte-vorschlag.ts`, Registry `integrationen.ts`, Seite
`einstellungen/odoo`; dokumentiert in [migration-odoo.md](migration-odoo.md);
Tests `tests/odoo-doppelte.test.ts`, `tests/prozesse/odoo-stuecklisten.test.ts`.

## 2026-09-30 — Stücklisten-Liste zeigt nur aktive

**Anlass:** Nach der Umstellung auf eine Stückliste je Artikel sind in
Prod 9 Stücklisten aktiv; die 190 abgelösten Varianten-Stücklisten sind
deaktiviert — die Liste zeigte sie trotzdem („massiv viele Stücklisten").

**Entschieden:** `/fertigung/stuecklisten` zeigt standardmäßig nur aktive,
die inaktiven über „Auch N inaktive zeigen". Gelöscht wird nichts:
abgelöste Stücklisten bleiben als Historie (Fertigungsaufträge verweisen
auf ihre Stückliste), wie im Eintrag zur Odoo-Übernahme festgelegt.

Umgesetzt in `src/app/(erp)/fertigung/stuecklisten/page.tsx`; dokumentiert
in [module/fertigung.md](module/fertigung.md).

## 2026-09-30 — Knopf: Odoo-Fertigbestand zurücknehmen, Fertigung nachziehen

Löst den offenen Punkt aus „Fertigprodukte ohne Odoo-Bestand" (Betreiber:
„ja", plus „Fertigungsaufträge bei Minusbestand durch Verkaufsaufträge
müssen dann natürlich angelegt werden").

**Entschieden:**
- Registrierte Aktion `integrationen.odoo_fertigbestand_zuruecknehmen`
  (nur Admin, Knopf unter Einstellungen → Odoo-Übernahme) statt SQL von
  Hand in Prod: Reservierungen wartender Lieferungen lösen, dann per
  Inventurzählung auf 0 (bewertet, im Lagerverlauf sichtbar).
- **Nur Bestand aus Odoo-Übernahme-Zählungen** (Notiz `Odoo-Übernahme …`;
  die Läufe von heute davor per Migration 0099 nachgetragen — erkannt an
  Buchbestand 0, Variante aus `odoo_verweise`, seit 2026-09-29). Jede
  andere Buchung, auch eine von Hand gezählte Inventur, schützt den
  Bestand. Damit darf der Knopf dauerhaft auf der Seite bleiben.
- **Fertigung nachziehen** in derselben Transaktion: je offener
  Verkaufsmenge (Route Fertigen + Auf Auftrag, Stückliste vorhanden) ohne
  Fertigungsauftrag ein bestätigter Fertigungsauftrag wie bei
  `confirm_sales_order`. In Prod betrifft das S00106 und S00109; neue
  Aufträge bekommen ihn ohnehin bei der Bestätigung (MTO fertigt
  auftragsbezogen, auch bei Bestand).

Umgesetzt in `src/modules/migration/odoo/fertigbestand.ts`, Registry
`integrationen.ts`, Seite `einstellungen/odoo`, Migration 0099;
dokumentiert in [migration-odoo.md](migration-odoo.md); Prozesstest
`tests/prozesse/odoo-stuecklisten.test.ts`.

## 2026-09-30 — Fertigprodukte ohne Odoo-Bestand

**Anlass:** Der Lauf von 09:11 buchte 117 Fertigprodukt-Varianten
(Tastaturen) mit 738 Stück plus den Switch-Tester (206). Laut Betreiber
sind alle Fertigprodukte tatsächlich bei 0 — Odoo führt sie mit Bestand,
weil die Lieferungen dort nicht ausgebucht wurden.

**Entschieden:**
- Die Übernahme bucht für **Fertigprodukte** (Odoo-Vorlage mit Stückliste)
  **nie** Bestand; die Vorschau nennt nur ihre Zahl. Revidiert damit den
  Teil „auch Fertigprodukte" des Eintrags „eine Stückliste je Artikel …,
  Bestände aller Artikel" von heute. Zubehör ohne Stückliste (Deskmats,
  Accent Kits, Keycaps) bekommt seinen Bestand weiter — der Betreiber hat
  ihn als richtig bestätigt (Deskmat 375).
- Halbfabrikate, die selbst Komponente einer Stückliste sind (3D-Druck
  des Switch-Testers), laufen als Komponente und behalten ihren Bestand
  (in Odoo durch Fertigungsaufträge verbraucht, nicht durch Lieferungen).
- Übernahme-Buchungen tragen die Notiz `Odoo-Übernahme <Lauf>` an der
  Inventurzählung — so lässt sich jede gezielt finden und zurücknehmen.

**Offen:** Der schon gebuchte Fertigprodukt-Bestand in Prod (738 + 206
Stück, zwei Lieferungen haben davon 2 Stück reserviert) ist noch nicht
zurückgenommen — Weg (Knopf mit Reservierungslösung oder Inventur von
Hand) entscheidet der Betreiber.

Umgesetzt in `stuecklisten-plan.ts` (Status `fertigprodukt`),
`stuecklisten-uebernahme.ts` (Notiz), Vorschau `einstellungen/odoo`;
dokumentiert in [migration-odoo.md](migration-odoo.md); Tests
`tests/odoo-stuecklisten.test.ts`, `tests/prozesse/odoo-stuecklisten.test.ts`.

## 2026-09-30 — Odoo-Übernahme: eine Stückliste je Artikel mit Variantenfiltern, Bestände aller Artikel

**Anlass:** Nach dem ersten Prod-Lauf hatte jede Variante eine eigene
Stückliste (NATIVE 75: 30 Stück) — Vorgabe war eine Stückliste je
Hauptprodukt mit „Auf Varianten anwenden" wie in Odoo. Und Bestände
fehlten: übernommen wurden nur die der Stücklisten-Komponenten, nicht die
von Zubehör (Deskmat 375 Stück) oder Fertigprodukten.

**Entschieden:**
- **Eine Stückliste je KRNL-Artikel**, Zeilen mit Variantenfilter. Die
  Filter werden aus den aufgelösten Odoo-Listen je Variante und den
  KRNL-Attributwerten **abgeleitet**, nicht per Attributname übersetzt:
  Shopify teilt Produkte anders als Odoo (ein KRNL-Artikel je Farbe mit
  Keycap Set × Mounting Plate × Switches, in Odoo eine Vorlage mit Farbe
  × Material × …) und benennt Werte anders. Ist ein Filter zu weit, wird
  die Zeile geteilt; eine Probe prüft je Variante das exakte Ergebnis.
  Geht das nicht eindeutig oder fehlt einer aktiven Variante die
  Odoo-Liste, bleibt es je Variante (hart statt still falsch).
- **Filter-Semantik wie Odoo** (Migration 0098): je Attribut ODER, über
  Attribute UND. Bisher reichte irgendein Filterwert — bei Filtern über
  mehrere Attribute traf das zu viele Varianten. Für Filter mit einem
  Attribut (alle bisherigen) ändert sich nichts.
- **Formwechsel löst ab:** Ein erneuter Lauf deaktiviert eigene
  (`herkunft = 'odoo'`) Stücklisten der alten Form, statt sie neben der
  neuen stehen zu lassen (Varianten-Stücklisten gewännen in `resolve_bom`).
  Deaktivieren statt löschen — Fertigungsaufträge verweisen darauf.
- **Bestände aller Artikel** mit Odoo-Lagerbestand (intern, summiert), die
  per SKU/Barcode/Verweis zu einer KRNL-Variante passen, nur wo KRNL 0
  hat; Preis vorher, ebenfalls nur wo 0. Artikel ohne KRNL-Gegenstück
  zeigt die Vorschau als „fehlt" — angelegt wird nichts.

**Offen:** Shopify-Artikel mit anderer SKU als die Odoo-Komponente
(GATERON-Switches SH00000115–117 gegen SW-GT-…, PCB Foam, ANSI-PCB)
werden nicht zusammengeführt — dazu braucht es eine Betreiber-Entscheidung
(gleicher Artikel? Packungsgröße → Kit?).

Umgesetzt in `stuecklisten-plan.ts` (`vorlagenZeilen`, `lagerbestaende`),
`stuecklisten-uebernahme.ts`, Migration 0098, Vorschau
`einstellungen/odoo`; dokumentiert in
[migration-odoo.md](migration-odoo.md) und
[module/fertigung.md](module/fertigung.md); Tests
`tests/odoo-stuecklisten.test.ts`, `tests/fertigung.test.ts`,
`tests/prozesse/odoo-stuecklisten.test.ts`.

## 2026-09-30 — Shopify-Erstübernahme: Produkte zwingend vor Bestellungen

Beim Neustart der Prod-Daten wurde „Kunden und Bestellungen" vor den
Produkten gestartet. Die Folge: Alle Positionen landeten in der Klärliste,
und versandte Bestellungen wären als Historie ohne Positionen übernommen
worden (ein zweiter Lauf heilt nur Entwürfe). Die Reihenfolge war
dokumentiert, aber nicht erzwungen.

Entschieden:

- Die Bestellübernahme verweigert den Start, solange keine Variante mit
  Shopify verknüpft ist oder eine Produktübernahme noch in der Outbox
  steht. Die Prüfung sitzt in der Server Action, nicht nur in der
  Oberfläche.
- Die Karte nummeriert die Schritte (1 · Produkte, 2 · Kunden und
  Bestellungen) und nennt die Odoo-Stücklisten als Zwischenschritt.

Doku: [module/integrationen.md](module/integrationen.md) →
„Reihenfolge der Erstübernahme".

## 2026-09-30 — Einkaufsprojekt: Einstand statt Stückpreis, Sammelfreigabe, Abschluss per Trigger

Stufe 3 des Einkaufstools (Migration 0097). Die Betreiber-Antworten dazu:
mehrere Positionen je Projekt, Zielpreis je Position, Anfragen als Entwürfe
mit Sammelfreigabe. Entschieden:

- **Verglichen wird der Einstand je Stück in EUR**, nicht der Angebotspreis
  (SQL `einstand_schaetzen`):
  - Staffelpreis bei Projektmenge × letzter Kurs;
  - Werkzeug/Muster nach **Warenwert** umgelegt (eine günstige Kleinposition
    trägt nicht dieselbe Form-Umlage wie das Hauptteil);
  - Fracht als max(Gewicht × Satz je kg, Mindestbetrag), nach Gewicht
    verteilt, bei D-Klauseln 0;
  - Zoll auf Ware + Fracht nach dem **längsten HS-Präfix**, bei DDP 0;
  - die **EUSt nie** (sie ist erstattungsfähig).

  Der Zielpreis ist derselbe Einstand und geht nie an den Lieferanten.
- **Lücken werden sichtbar statt geschätzt**: ohne Kurs bleibt der Einstand
  leer (`exchange_rate_at` liefert still 1 — für den Vergleich ungeeignet),
  ohne Zollsatz „kein Zollsatz" statt 0 %. Frachtsätze starten mit groben
  Schätzungen (als solche markiert). Zolltarife starten leer, weil ein
  falscher Satz schlimmer ist als ein fehlender.
- **Anfragen = Mail-Entwürfe** (Stufe 2b), vorbereitet je Lieferant in
  dessen Sprache mit EP-Nummer im Betreff (Antworten finden ihr Projekt
  per SQL-Regel). Die **Sammelfreigabe prüft alle und sendet alles oder
  nichts**: eine halb versandte Anfragerunde wäre schwer zu überblicken.
  Freigabe, Entscheidung und Bestellung sind nicht `ki`.
- **Prozessschritte nur für Zustandswechsel.** Positionen, Angebote, Anfrage-
  Entwürfe und Sätze sind prozessfreie Arbeit im Projekt. Der Abschluss
  setzt die Datenbank per Trigger, sobald die Ware aller Projekt-
  Bestellungen eingegangen ist. Der Belegstatus bleibt die einzige Wahrheit.
- **Bestellen erzeugt einen Entwurf**, keine bestätigte Bestellung: Das
  Freigabe-Limit und der Bestellprozess bleiben zuständig.
  - Neue Teile bekommen erst hier ihren Artikel. Betriebsausstattung wird
    Dienstleistung ohne Lager, im Einklang mit 0092.
  - Werkzeug- und Musterkosten werden eigene Dienstleistungszeilen.
  - Die Staffeln werden Lieferantenpreise.
- **EZB-Kurse** kommen täglich als Job (ein EZB-Ausfall bricht den
  Finanz-Tageslauf nicht) und überschreiben keine Handkurse.
- **Nummer:** 0097, weil 0095/0096 an Navigation und Rollen vergeben waren.
  Der Plan nannte 0095.

Doku: [module/einkaufstool.md](module/einkaufstool.md) → Stufe 3,
[prozesse.md](prozesse.md) → „Einkaufsprojekt".

## 2026-09-30 — Scans in beiden Tastaturbelegungen suchen

Befund am Packtisch: „Keine Lieferung gefunden zu WH-OUT-00003". Der
Barcode enthält „WH/OUT/00003". Der Handscanner steht auf US-Belegung,
Windows auf Deutsch, also kommt jedes „/" als „-" an (außerdem „-" als
„ß", Y/Z vertauscht, „#" als „§").

Entschieden: Jeder Scan-Einstieg sucht erst wie getippt und dann in der
Rückübersetzung US → DE (`src/modules/shared/scan.ts`, eine Tabelle für
alle). Das gilt für Packtisch, Scanner-Arbeitsplatz, `/api/scan`,
Kommissionieren, das Gegenscannen von Artikeln und den Stempel-Ausweis.
Die genaue Schreibweise gewinnt immer; die Rückübersetzung ist nur der
zweite Versuch, deshalb kann ein richtig eingestellter Scanner nichts
Falsches treffen.

Die Scanner auf deutsche Tastatur umzustellen bleibt die empfohlene
Abhilfe, weil es auch freie Eingaben richtig macht. Die Software fängt
den häufigen Fehler trotzdem ab, damit der Versand nicht steht. Doku:
[module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
→ Scanner-Arbeitsplatz.

## 2026-09-30 — Mehrere Rollen je Benutzer, Anmeldung mit Benutzername

Wer im Lager und in der Fertigung arbeitet, braucht beide Rollen. Viele
dieser Kolleginnen und Kollegen haben keine E-Mail-Adresse. Entschieden
(Migration 0096):

- **Hauptrolle plus Zusatzrollen** statt einer Rollentabelle:
  `users.role` bleibt, dazu kommt `users.zusatz_rollen user_role[]`. Die
  Rechte sind die Vereinigung. So bleiben alle Stellen, die nur die
  Hauptrolle lesen (Anzeige, Zwei-Faktor-Pflicht `admins`, Paket-Download
  nur für Admins), unverändert richtig. Die Rechteprüfungen (`canAccess`,
  `canWrite`, Torwächter, Schrittrollen) nehmen die Rollenliste.
- **Administrator nur als Hauptrolle** (Check-Constraint). Admin-Rechte
  über eine Zusatzrolle würden die Regel „der letzte Administrator
  bleibt" umgehen.
- **E-Mail oder Benutzername** als Kennung (`email` wird nullable, Check
  `users_kennung`, Benutzername klein und ohne `@` — Kollisionen mit
  E-Mails sind ausgeschlossen). Das Login-Feld heißt weiter `email`
  (Passwortmanager, Skripte), akzeptiert aber beides. Drossel und zweiter
  Faktor hängen an der eingegebenen Kennung.

Doku: [module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
→ „Mehrere Rollen und Anmeldung ohne E-Mail".

## 2026-09-30 — Druckbrücke unter Windows ohne Node.js (PowerShell-Agent)

Am Lager-PC scheiterte das Paket an „Node.js fehlt". Die Vorgabe des
Betreibers: Auf den Arbeitsplatz-PCs wird nichts installiert. Deshalb
läuft die Druckbrücke unter Windows jetzt mit einem eigenen Agenten
`scripts/druck-agent.ps1` auf dem eingebauten Windows PowerShell 5.1. Die
Variablen und das Protokoll (Abholen, Quittieren) sind dieselben wie beim
Node-Agenten. `druck-agent.ts` bleibt für Linux/macOS.

- **SumatraPDF** wird nicht mehr vorausgesetzt. Fehlt es, lädt der Agent
  beim ersten Start einmalig die portable Version 3.5.2 (64 Bit) in den
  Paketordner. Die SHA-256-Prüfsumme ist fest im Skript hinterlegt; weicht
  der Download ab, bricht der Agent ab. Es wird nichts installiert. Die
  Version ist bewusst gepinnt, ein Update ist eine Skriptänderung.
- **Je Abruf ein Auftrag** (`/api/druck/abholen?…&limit=1`, der Server
  erlaubt 1–3, Standard bleibt 3): `ConvertFrom-Json` in PowerShell 5.1
  scheitert an großen JSON-Antworten. Gelesen wird deshalb mit
  `JavaScriptSerializer` ohne Längengrenze, und die Antworten bleiben
  klein. Die Fließband-Wirkung bleibt, weil der Agent sofort nachfragt,
  solange Aufträge kommen.
- **Das Skript ist reines ASCII** und steht im Paket mit CRLF.
  PowerShell 5.1 liest Dateien ohne BOM als ANSI. Ein Test erzwingt ASCII,
  `limit=1` und die hinterlegte Prüfsumme (`tests/druckbruecke-paket.test.ts`).
- `druckbruecke-starten.cmd` startet den Agenten mit
  `powershell -NoProfile -ExecutionPolicy Bypass -File` und so ohne
  Richtlinienänderung am PC. Nach einem Absturz startet es ihn nach
  10 Sekunden neu.

Bestehende Pakete mit Node laufen weiter. Wer kein Node hat, lädt das
Paket neu. Doku: [module/versand.md](module/versand.md) → „Einrichtung der
Agenten".

## 2026-09-30 — Navigation eingeklappt, Zustand je Benutzer

Auf Wunsch des Betreibers sind die Gruppen der linken Navigation (Verkauf,
Einkauf, Lager …) standardmäßig eingeklappt, und die Gruppe der aktuellen
Seite klappt nicht mehr von selbst auf — ihr Kopf wird nur markiert. Welche
Gruppen jemand öffnet, merkt sich KRNL am Benutzer (`users.nav_offen`,
Migration 0095) statt in `localStorage`: derselbe Zustand an jedem Gerät,
und Server und Client rendern von Anfang an gleich (kein Aufklappen nach
dem Laden). Gespeichert wird über die Rahmenaktion `navigationMerken`
(Oberfläche der eigenen Sitzung, kein Beleg — daher auf der Liste
RAHMEN_AKTIONEN statt in der Registry, wie „Backup-Codes erneuern").

## 2026-09-30 — Mails an Lieferanten: Entwurf als Beleg, Mensch gibt frei, PDF statt „sent"

Stufe 2b des Einkaufstools (Migration 0094). Entschieden:

- **Ausgehende Mail = Beleg `mail_entwurf` mit Prozess `mail_versand`**
  (Entwurf → Freigabe → Dienst `gmail_senden` → gesendet, oder verworfen).
  So sind Entwürfe von Menschen und später vom Agenten dasselbe Objekt, und
  „wer hat was wann freigegeben" steht am Beleg. `einkauf.mail_freigeben`
  ist bewusst nicht `ki` — der Agent schreibt, ein Mensch sendet.
- **Zwei Texte je Entwurf** (Deutsch zum Mitlesen + Zielsprache): Das Team
  liest jede Mail auf Deutsch mit, auch wenn Tino chinesisch schreibt.
  Vorlagen liegen in allen drei Sprachen vor und brauchen keine KI.
- **Übersetzung automatisch nur für chinesische Eingänge**, englische
  liest das Team selbst (Kosten); jeder KI-Aufruf mit Tokens in
  `ki_verbrauch`, eigene KI-Ebene „Übersetzung" (Standard Sonnet 5), und
  `KI_FAKE=1` für Tests und Staging.
- **Bestellung per Mail wird zum Entwurf mit Bestell-PDF** (Englisch für
  ausländische Lieferanten — Hanzi bräuchten eine eingebettete Schrift),
  PDF ohne JSX gebaut, damit die Prozesstests es rendern. Der alte
  Resend-Weg bleibt, solange kein Postfach angebunden ist.
- **Kein `sent` mehr beim Mailen der Bestellung:** Kein Schritt des
  Bestellprozesses bildet `sent` ab; nach dem alten Mailversand fiel die
  Bestellung auf die Startknoten zurück. Der Versand steht im Verlauf.
- **Download-Links aus KRNL zurückgestellt** (Revision des Plans vom
  selben Tag): China erreicht vercel.app oft nicht, „jeder mit Link" ist in
  geteilten Ablagen oft gesperrt, große Dateien sprengen die Funktion.
  Anhänge bis 18 MB, darüber Drive-Link oder WeTransfer; wieder aufnehmen
  mit eigener Domain.
- **Formulare mit mehreren Knöpfen:** `ActionForm` schickt den geklickten
  Knopf mit (FormData mit submitter) — der Entwurf speichert und übersetzt
  bzw. sendet in einem Zug, ohne dass Eingaben verloren gehen.
- Umgesetzt und beschrieben: [module/einkaufstool.md](module/einkaufstool.md)
  (Stufe 2b).

## 2026-09-30 — Einkaufspostfach: Cursor-Abgleich, Zuordnung per SQL-Regel, Freemail-Adressen

Stufe 2a des Einkaufstools (Migration 0093). Entschieden:

- **Abgleich per Gmail-Verlauf** (`historyId` als Cursor in `settings`) jede
  Minute über den Cron, nicht per Push (Pub/Sub): ein Dienst weniger, und
  der Cursor macht den Lauf wiederholbar. Kennt Google den Cursor nicht
  mehr, werden die letzten 7 Tage neu gelesen — die eindeutige
  Gmail-Nachrichten-ID verhindert Doppel. Zeitbudget 40 s, dann bleibt der
  Cursor stehen; auch der Job-Runner bekommt ein Budget.
- **Weiterleitung zerlegen im Abgleich, kein eigener Job:** Das Zerlegen des
  Weiterleitungskopfs ist reine Textarbeit ohne Fremdaufruf — ein Outbox-Job
  (im Plan `gmail_weiterleitung_zerlegen`) brächte nur Verzögerung. Anhänge
  dagegen laufen als Job `gmail_anhang_ablegen` (Download + Drive, Retry).
- **Zuordnung als SQL-Regel** (`mail_thread_zuordnen`), die eine menschliche
  Zuordnung nie überschreibt; der Agent (Stufe 6) bekommt dieselbe
  Rangfolge (`zugeordnet_durch`). **Freemailer** (qq.com, 163.com, gmail.com
  …) sind bei chinesischen Lieferanten verbreitet — ihre Domain sagt nichts,
  deshalb trägt die Lieferantenakte dort die volle Adresse; eine
  Freemail-Domain allein wird abgewiesen.
- **Anhänge ohne Doppel:** gleicher Inhalt (md5) beim selben Lieferanten
  wird verknüpft statt erneut abgelegt; ohne Zuordnung landet die Datei in
  „Eingang" und zieht beim Zuordnen um. Kleine Bilder (< 20 KB) gelten als
  Signatur und werden nicht abgelegt.
- **Threads sind prozessfrei** (Kommunikation am Beleg, kein Ablauf wie
  Notizen und Dokumente); ihr Status (offen/erledigt/ignoriert) ist dennoch
  die Statusspalte in `prozess_modelle`. Eine Antwort des Lieferanten holt
  einen erledigten Thread zurück.
- **HTML nur auf Klick** in einem iframe ohne Skripte mit CSP ohne
  Fremdbilder; die Route liefert text/plain, damit direkt aufgerufen nichts
  rendert. Gelesen wird standardmäßig der Text, Zitate eingeklappt.
- Umgesetzt und beschrieben: [module/einkaufstool.md](module/einkaufstool.md)
  (Stufe 2a).

## 2026-09-30 — Einkaufstool: ein Ablauf vom Bedarf bis zur Lieferung, Dateien in Google Drive

Tino und Patrick kaufen bei 20–60 Lieferanten, überwiegend in China
(Platinen, Sensoren, Keycaps, CNC-/Laser-/Moldteile, Packaging, Foam; dazu
Betriebsausstattung). Hunderte Mails, Termine abwarten, Preise, Tracking,
Zeichnungen teilen, fehlenden Rechnungen hinterherlaufen.

**Entschieden (Betreiber-Interview):**

- **Ein durchgängiger Ablauf:** Einkaufsprojekt (Bedarf → Anfragen →
  Angebote → Muster → Entscheidung → Bestellung) plus **Lieferantenakte**,
  verknüpft. Ein Projekt ist abgeschlossen, wenn alles geliefert ist;
  Rechnung und Zahlung laufen an der Bestellung weiter.
- **Postfach:** neues eigenes Google-Workspace-Postfach, KRNL liest und sendet
  per Gmail-API im selben Thread. Alt-Threads leitet Tino weiter (kein Zugriff
  auf persönliche Postfächer); Alibaba-Chats von Hand. Sprache je Lieferant
  (de/en/zh), Anzeige immer auch deutsch.
- **Dateien in Google Drive** (geteilte Ablage „Einkauf", Ordner je Lieferant,
  Bestellung, Artikel, später Projekt), KRNL hält nur Index und Verweise. Für
  China ist der Mail-Anhang der Standard (Drive und vercel.app sind dort oft
  gesperrt, eine eigene Domain gibt es nicht).
- **Google-Zugriff minimal:** Drive ohne domänenweite Delegation (Dienstkonto
  als Inhaltsmanager der Ablage), Gmail mit Delegation nur `gmail.modify` und
  nur für das Einkaufspostfach. Eigene JWT-Anmeldung per `node:crypto`,
  keine googleapis-Abhängigkeit.
- **Upload über KRNL in 4-MiB-Stücken** statt direkt aus dem Browser zu
  Google: ohne Zugangsdaten ließ sich die CORS-Frage der Drive-Sitzungen nicht
  vorab klären; der Stückweg funktioniert sicher unter der Vercel-Grenze von
  4,5 MB. Die Sitzungsadresse bleibt serverseitig; übernommen wird eine Datei
  erst nach Prüfung bei Google (Registry-Aktion, nie der ID aus dem Browser
  geglaubt). Direkter Upload bleibt eine spätere Beschleunigung.
- **Mehrere Einkäufer**, zuständig je Vorgang; jeder entscheidet seine Käufe
  (Freigabe-Limit bleibt optional). Wiedervorlagen im Cockpit und täglich im
  bestehenden Telegram-Chat. EZB-Kurse automatisch. Einstand mit lernenden
  Schätzwerten. Rechnungen per Beleg-Mail an DATEV.
- **Agent zuletzt, nur Entwürfe**, sofort bei jeder eingehenden Mail; er
  sendet und bucht nie selbst.
- **Stufe 1 (0092):** Dokumente, Lieferantenakte, EORI. Dazu zwei
  Korrekturen, die das Tool braucht:
  - **Dienstleistungen** erzeugen keine Lagerbewegung mehr. Eine reine
    Dienstleistungs-Bestellung hing bisher ewig im Teilprozess
    Wareneingang; jetzt führt die Weiche „Lagerware dabei?" direkt zur
    Rechnung. Dienstleistungen rechnen nach Bestellmenge ab.
  - **Einkaufspreise mit 6 Nachkommastellen.**

Plan und Stand je Stufe: [module/einkaufstool.md](module/einkaufstool.md).

## 2026-09-29 — Kommissionieren: „ohne Scan bestätigen" als Einstellung für den Start

Ergänzt den Eintrag „Kommissionieren: Packzettel auf Papier und
Sammel-Screen am Handy" (gleicher Tag). Zum Start tragen die Artikel noch
keine Barcodes, und SKUs eintippen dauert zu lange (Betreiber).

**Entschieden:** Ein Schalter unter Einstellungen → Versand & Druck
(`settings.kommissionieren.manuell_bestaetigen`, Registry-Aktion
`einstellungen.kommissionieren_setzen`, nur Admin). An: jede Sammelkarte
hat „+1" und „Alle n", Scannen bleibt möglich; „ohne Scan" wird dann
nicht mehr je Lieferung vermerkt (es ist die Regel, nicht die Ausnahme).
Aus (Vorgabe): Scan-Pflicht, ohne Scan nur Artikel ohne SKU und Barcode.
Die Serverprüfung von `lager.kommissionieren` bleibt unverändert — sie
prüft Mengen, nicht den Weg der Erfassung. Der Packtisch hakt Artikel
unabhängig davon per +/− ab. Sobald Barcodes kleben, wieder ausschalten.

Nachweis: `tests/prozesse/kommissionieren.test.ts` (Einstellung). Doku:
[module/versand.md](module/versand.md) „Kommissionieren",
[module/einstellungen.md](module/einstellungen.md).

## 2026-09-29 — Kommissionieren: Packzettel auf Papier und Sammel-Screen am Handy

Im Versand ging bisher nur „filtern und Labels drucken". Es fehlte das
Abarbeiten Bestellung für Bestellung: mit dem Packzettel durchs Lager
(analog) oder mit dem Handy/Tablet (digital), danach zum Packtisch.

**Entschieden (Betreiber):**

- **Reihenfolge:** kommt nach Shopify-Historie und Odoo-Übernahme.
- **Packtisch bleibt Kontrolle:** dort wird weiter jeder Artikel gescannt;
  er zeigt nur „kommissioniert von … am …".
- **Vorerst kein Lagerplatz:** Laufreihenfolge nach Artikelname.
- **Scannen mit Handykamera und Bluetooth-Handscanner.** Dafür erlaubt
  `Permissions-Policy` die Kamera jetzt für KRNL selbst (`camera=(self)`,
  vorher ganz aus); Kamera-Scan über den eingebauten `BarcodeDetector`,
  sonst `@zxing/browser` (nur bei Bedarf geladen, neue Abhängigkeit).

**Modell (Migration 0091):** optionaler Prozessschritt `kommissionieren`
(Aktion `lager.kommissionieren`) zwischen Verfügbarkeit und Packtisch,
je Firma abschaltbar. Belegstatus bleibt die einzige Wahrheit: die
Lieferung bleibt `assigned`, „kommissioniert" ist eine Tatsache am Beleg
(`kommissioniert_am/_von`); der Fortschritt steht je Bewegung in
`stock_moves.qty_kommissioniert`, getrennt von `qty_done`. Eine Sperre
(`kommissionierung_von/_seit`, 30 Minuten) verhindert zwei Sammler an
einer Bestellung. Fehlt Ware, nur „unvollständig" mit Vermerk — ohne
Marke, mit Fehlereintrag am Beleg. Packzettel aus einer Datenquelle für
HTML, Sammeldruck und Brücken-PDF (`versand.packzettel_drucken`, Auswahl
in der Versand-Liste).

Nachweis: `tests/kommissionier-logik.test.ts`,
`tests/prozesse/kommissionieren.test.ts`, Fixture-Lauf
„Kommissionieren: Ware sammeln, dann Packtisch". Doku:
[module/versand.md](module/versand.md) „Kommissionieren",
[module/lager.md](module/lager.md), [prozesse.md](prozesse.md).

## 2026-09-29 — Odoo selektiv per API: nur Stücklisten, Komponenten, Lieferanten, Bestand

Revidiert „Odoo ist die Wahrheit für offene Arbeit, der finale Lauf geht
immer in eine leergeräumte Instanz" (2026-08-25): KRNL läuft produktiv im
Parallelbetrieb, Kunden und Bestellungen kommen aus Shopify. Der
Dump-Importer passt dazu nicht — er bricht bei vorhandenen Produkten ab,
ordnet nicht per SKU zu (Tastaturen entstünden doppelt), verwirft
Variantenfilter still und überspringt fehlende Komponenten still.

**Entschieden (Betreiber):**

- **Live per Odoo-API, nur lesend** (JSON-RPC, API-Schlüssel), Vorschau
  und Übernahme per Knopf unter Einstellungen → Odoo-Übernahme; die Naht
  `odooLesen` lässt nur lesende Methoden durch.
- **Umfang:** Stücklisten an die per SKU zugeordneten Tastaturen und
  Switch-Tester; Komponenten (anlegen, wo unbekannt); Einkaufspreis und
  Bestand nur, wo KRNL 0 hat; Lieferanten mit Preisen; Routen wie in Odoo
  (Fertigen/Auf Auftrag) — nur bei vollständig abgedeckten Artikeln.
  **Keine** Kunden, **keine** Belege.
- **Schreiben** je Vorlage oder je Variante (statt Filter); hart statt
  still (Blockade mit Grund); Hand-Stücklisten bleiben; wiederholbar ohne
  Doppel (Migration 0090: `boms.herkunft`, `odoo_verweise.herkunft`).
- Dabei gefunden und korrigiert: `resolve_bom`/`resolve_kit` bevorzugten
  die Varianten-Stückliste einer Geschwister-Variante.

Nachweis: `tests/odoo-stuecklisten.test.ts` (Planung),
`tests/prozesse/odoo-stuecklisten.test.ts` (Übernahme, zweiter Lauf,
Resolver, Schreibsperre). Doku: [migration-odoo.md](migration-odoo.md).

## 2026-09-29 — Shopify-Historie aus dem CSV-Export, Umsätze netto

Revidiert „Historie kommt aus dem Odoo-Import" (api-referenz/shopify.md):
der Betreiber übernimmt aus Odoo nur Stücklisten (Kunden sind aus Shopify
da). Die Erstübernahme per Schnittstelle endete bei rund 100
Bestellungen — ohne den geschützten Scope `read_all_orders` liefert
Shopify still nur 60 Tage. Beim Nachsehen fiel auf: der Import speicherte
den Brutto-Listenpreis vor Rabatt als Nettopreis.

**Entschieden:**

- **Historie per CSV-Export** (Integrationen → Historie aus Shopify,
  Migration 0089): im Browser gelesen, Vorschau, Pakete zu 100 über zwei
  Registry-Aktionen. Übernommen als `historisch` — ohne Lieferung,
  Reservierung, Fertigung; Nummer = Shopify-Name; Doppel-Schutz über ID
  und Name; offene Bestellungen der letzten 60 Tage bleiben dem
  Live-Import. Unbekannte SKUs werden archivierte Historie-Artikel, damit
  die Umsätze vollständig bleiben — ohne Klärfälle.
- **Netto an der Position:** Stückpreis nach allen Rabatten, Steuer
  herausgerechnet, Satz aus den Steuerzeilen; Versandkosten getrennt am
  Auftrag (nicht Warenumsatz). Alt-Aufträge per
  `integrationen.shopify_preise_nachziehen` (lesend, 30 je Klick).
- Nebenbei behoben: Abgleich blätterte nur 50 Bestellungen und übersprang
  den Rest; leere Suchanfrage wurde `created_at:>'undefined'`; Bestellungen
  überschrieben Kontaktdaten (jetzt nur Lücken füllen).

Nachweis: `tests/shopify-historie.test.ts`,
`tests/prozesse/shopify-historie.test.ts`. Doku:
[module/integrationen.md](module/integrationen.md).

## 2026-09-29 — Auswertungen in Echtzeit, Einkaufspreis bewertet den Bestand neu

Revidiert „gleitender Durchschnitt, Schichten nie überschreiben" vom
2026-08-07 in einem Punkt. Befund im Parallelbetrieb: nach Inventur und
Preispflege (Deskmats, Keycaps) bewegten sich die Auswertungen nicht.
Drei Ursachen: die Kennzahlen waren materialisierte Sichten, die auf
Vercel nie neu berechnet wurden; ein geänderter Einkaufspreis bewertete
den Bestand nicht neu (der Durchschnitt hatte Vorrang); was mit 0 €
eingebucht war, blieb bei 0 €.

**Entschieden (Betreiber: „alles auf Basis dessen, was in der Datenbank
steht"):**

- Die sechs Kennzahlen-Sichten sind **normale Sichten** (Migration 0088,
  Namen `mv_*` bleiben). Kein Stand, kein „Neu berechnen", kein Cron;
  `refresh_analytics()` bleibt als leere Hülle.
- **Der Einkaufspreis ist führend:** Seine Änderung bucht per Trigger eine
  Neubewertungsschicht (Menge × neuer Preis − bisheriger Wert) und
  bewertet unbewertete Menge mit. Die Schichten bleiben unveränderlich —
  die Korrektur ist eine neue Schicht, wie die Regel es verlangt. Preis 0
  wertet nicht ab.
- Deckungsbeitrag und Bestandswert der Kennzahlen rechnen **zu heutigen
  Einstandspreisen** (`einstandspreis_aktuell`: Durchschnitt, sonst
  Einkaufspreis, sonst Stücklistenkosten) und zählen Aufträge ohne
  Lieferschein (historisch übernommen) am Auftragsdatum. Der bilanzielle
  Wert der Abgänge bleibt in den Schichten (Lager → Bewertung).

Nachweis: `tests/kennzahlen.test.ts` „Echtzeit (0088)",
`tests/auswertungen.test.ts`. Doku: [module/kennzahlen.md](module/kennzahlen.md).

## 2026-09-29 — Arbeitsplätze mit Druckern: jeder Druck kommt am Platz des PCs heraus

ANVIL hat zwei Packtische mit je einem Labeldrucker (verschiedene
Formate), einen Etikettendrucker für Fertigungsaufträge und einen
A4-Drucker. Die Druckbrücke kannte nur zwei feste Ziele — bei zwei Tischen
druckte der Agent, der zuerst abholte; das DHL-Format galt global; zwei
Agenten konnten denselben Auftrag ziehen; der Packtisch öffnete zusätzlich
immer einen Tab (Doppeldruck).

**Entschieden (Interview mit dem Betreiber):**

- **Eine Liste für alles:** Packtische, Montagetische usw. SIND die
  Arbeitsplätze der Fertigung (`work_centers`), erweitert um eine Art
  (Migration 0087). Dazu Tabellen `drucker` (Typ, Maße, DHL-Format,
  Windows-Name, Herzschlag) und `arbeitsplatz_druckwege` (Platz × Druckart
  → Drucker; Platz leer = **Ersatzdrucker**). Gibt es weder Weg noch
  Ersatz, öffnet das PDF im Browser.
- **Der PC merkt sich seinen Platz** (Cookie `erp_arbeitsplatz`, 400
  Tage), sichtbar und umschaltbar im Kopf; jede Anmeldung dort druckt auf
  seinen Druckern. Die Wahl ist eine Rahmen-Aktion (Geräteeinstellung),
  `serverAktion` reicht die ID als `arbeitsplatzId` an die Executoren.
- **Ein Agent je Drucker** (`?drucker=<id>`), Abholen mit `for update skip
  locked` und `abgeholt_am` (nach zwei Minuten ohne Quittung erneut
  angeboten); Paket je Drucker unter Einstellungen → Arbeitsplätze &
  Drucker. Alt-Agenten mit Zielen laufen weiter, bis der erste Drucker
  angelegt ist. Der Dienste-Wächter prüft dann jeden aktiven Drucker.
- **DHL-Format je Drucker** schon beim Erzeugen des Labels; **kein Tab**
  am Packtisch, wenn die Brücke druckt.
- Fertigungsaufträge Montagetischen zuweisen ist der nächste Schritt.

Nachweis: `tests/prozesse/druckwege.test.ts` (zwei Tische, Formate,
Ersatz, Browser-Fallback, parallele Abholer, Alt-Agent, Wächter),
`tests/druck-routing.test.ts`, `tests/druckbruecke-paket.test.ts`,
`tests/demodaten.test.ts`. Doku: [module/versand.md](module/versand.md)
„Druckbrücke", [module/einstellungen.md](module/einstellungen.md).

## 2026-09-29 — Kunden aus Shopify nur mit Bestellung übernehmen

Die Kunden-Erstübernahme holte alle Shopify-Kunden: 7.567 Kontakte, davon
7.464 ohne eine einzige Bestellung. Das waren Newsletter-Anmeldungen,
US-SMS-Gateways (`…@vtext.com`, `…@txt.att.net`) und Bot-Anmeldungen
(`…_generic_…_www.nvil.gg@…`). Shopify führt jede Anmeldung als Kunde.

**Entschieden:** Die Erstübernahme fragt nur Kunden mit mindestens einer
Bestellung an (`orders_count:>0`, Konstante `KUNDEN_MIT_BESTELLUNG` in
`shopify.ts`). Kunden aus Bestellungen legt der Order-Import ohnehin an.
**Bestehende Kontakte bleiben** (Betreiber-Entscheidung); bereinigt wird
beim nächsten Neuaufsetzen bzw. am Stichtag, wenn Prod ohnehin geleert
wird. Nachweis: `tests/prozesse/fakes.test.ts` (der Fake zeichnet die
Anfrage auf). Doku: [module/integrationen.md](module/integrationen.md).

## 2026-09-29 — Druckbrücke als fertiges Paket zum Download im Tool

Der Agent lag nur im Repository (`scripts/druck-agent.ts`); wer einen
Packtisch-PC einrichten wollte, brauchte Repo-Zugang und fünf
Umgebungsvariablen von Hand. Wunsch des Betreibers: im Tool auf den PCs
herunterladen.

**Entschieden:** Einstellungen → Versand & Druck bekommt die Karte
„Druckbrücke auf einem PC einrichten": Name, Ziel und Drucker wählen, ZIP
laden (`GET /api/druck/paket`). Darin der Agent **unverändert aus
`scripts/`** (eine Quelle, per `outputFileTracingIncludes` in die Funktion
gebündelt), ein Startskript mit Adresse, Token, Name, Ziel und Drucker
bereits eingetragen und Neustart-Schleife, ein Autostart-Skript, ein
Shell-Skript für Linux/macOS und eine Anleitung.

- **Nur Administratoren**, weil das Paket das Agent-Token enthält; ohne
  aktive Druckbrücke antwortet die Route 409.
- ZIP ohne Bibliothek (`src/modules/shared/zip.ts`, Node-Bordmittel);
  Freitext wird für die Skripte entschärft (`skriptSicher`).
- Node-Aufruf mit `--experimental-strip-types`: der Agent bleibt
  TypeScript und läuft ab Node 22.6 ohne Übersetzen.

Nachweis `tests/druckbruecke-paket.test.ts` (ZIP-Rücklesen, Skriptinhalt,
Entschärfung, echter Agent-Start mit den Flags des Skripts). Doku:
[module/versand.md](module/versand.md) „Druckbrücke".

## 2026-09-29 — Live-Reservierung in der Datenbank statt Nachlauf in der Inventur

Revidiert den Eintrag „Inventur reserviert wartende Lieferungen neu" vom
selben Tag. Der Nachlauf im Executor deckte nur die Inventur über die App
ab; Wareneingang, Storno, Retoure und Fertigmeldung für andere Aufträge
ließen den Status weiter veralten. Ein Cron (erwogen: alle fünf Minuten)
hätte das nur verzögert repariert. Vorgabe des Betreibers: Status darf nie
veraltet sein — gerade bei Stücklisten und Fertigung.

**Entschieden:** Die Reservierung folgt dem Bestand **live, in der
Datenbank** (Migration 0086). Ein Constraint-Trigger auf `stock_quants`
erkennt, dass an einem internen Ort Ware frei wurde (Bestand rauf oder
Reservierung runter), und ruft `wartende_bewegungen_reservieren(variant,
ort)`: Transfers mit Reservierung „bei Bestätigung" und Komponenten
laufender Fertigungsaufträge, ältester Termin zuerst, sonst
Teilreservierung. `stock_quants` wird nur über `quant_apply` geschrieben —
der Trigger erfasst damit jeden Buchungsweg, auch künftige.

- **INITIALLY DEFERRED**, also am Ende der Transaktion: ausdrückliche
  Reservierungen derselben Buchung haben Vorrang. Ohne das nähme sich bei
  einer Fertigmeldung für Auftrag A ein älterer wartender Auftrag B die
  Ware, und A bliebe trotz Fertigung ohne Reservierung (per Test belegt).
- Transfers mit Reservierung „manuell" und „nach Datum" bleiben unberührt.
- Einmaliger Nachlauf in der Migration für alles, was schon wartet.
- Der Executor-Nachlauf aus `lager.zaehlung_buchen` ist wieder entfernt,
  ein Cron entfällt. Der Versand zeigt live, wie viele Lieferungen auf Ware
  warten.

Nachweis: `tests/prozesse/live-reservierung.test.ts` (Inventur, Storno,
Fertigungskomponenten, Vorrang des eigenen Auftrags; ohne Trigger bzw.
ohne Verzögerung rot). Doku: [module/lager.md](module/lager.md),
[module/fertigung.md](module/fertigung.md),
[module/versand.md](module/versand.md).

## 2026-09-29 — Shopify-Bundles: eine SKU, ein Artikel, Bundle-Listen als Zweitangebot

Gefunden im Parallelbetrieb: Der Produktimport legte „NATIVE 75% (QWERTZ)
Nexus White" nicht an — „duplicate key … product_variants_sku_key". Zehn
seiner SKUs trägt auch „ANVIL NATIVE 75 - Black Week Editions", die
Bestandteil-Liste eines Bundles aus Shopifys Bundles-App (Tastatur +
Deskmat), und die kam in Shopify zuerst. Das ganze Produkt scheiterte,
auch seine 20 eindeutigen Varianten; das Bundle selbst wurde als
SKU-loser Scheinartikel angelegt.

**Entschieden:**

- **Eine SKU ist genau ein Artikel.** Weitere Shop-Angebote mit derselben
  SKU sind *Zweitangebote*: nicht anlegen (bzw. am neuen Produkt
  archivieren), Bestellungen finden den Artikel über die SKU — so ordnet
  `matchVariant` ohnehin schon zu. Doppelte SKUs innerhalb eines Produkts
  ebenso; Varianten ohne SKU sind nie Duplikate.
- **Der Artikel gehört dem normalen Produkt:** Die Erstübernahme läuft in
  zwei Durchgängen, erst eigenständige Produkte, dann Bundle-Bestandteile
  (`productParents`). Shopify liefert beides; ein Tag oder eine Pflege im
  Shop ist nicht nötig.
- **Bundles sind keine Artikel** (`hasVariantsThatRequiresComponents`):
  Bestellungen bringen die Bestandteile als eigene Positionen.
- **Kein Alias-Speicher jetzt.** Die Zuordnung über die SKU reicht für
  Bestellungen. Offen bleibt der Bestands-Push an Zweitangebote — nötig erst
  im Schreibmodus, als Punkt in [go-live.md](go-live.md) §6.

Umgesetzt in `produkt-import.ts`/`produkt-import-logik.ts` und dem Job
`shopify_product_import`; Nachweis `tests/prozesse/produkt-import.test.ts`
(stellt den Fall nach, mit dem alten Code rot) und Unit-Tests in
`tests/produkt-import.test.ts`. Doku:
[module/integrationen.md](module/integrationen.md),
[api-referenz/shopify.md](api-referenz/shopify.md).

## 2026-09-29 — Inventur reserviert wartende Lieferungen neu

Gefunden im Parallelbetrieb: Aufträge aus Shopify wurden bei Bestand 0
bestätigt, ihre Lieferungen warteten auf Ware. Eine Inventur buchte danach
480 Stück ein — die Lieferungen blieben trotzdem auf „wartet" und tauchten
nicht im Versand auf, bis jemand je Lieferung „Verfügbarkeit prüfen"
drückte. `inventory_apply` reserviert nichts; nur die Fertigmeldung zog
bisher wartende Lieferungen nach.

**Entschieden:** Nach dem Buchen einer Zählung (`lager.zaehlung_buchen`)
reserviert KRNL die wartenden Lieferungen dieses Artikels neu — älteste
zuerst, nur Bewegungen im Zustand `confirmed` (wartet auf Ware); `waiting`
(wartet auf einen Vorgänger wie die Fertigung) bleibt unberührt. Reicht die
Ware nicht für alle, gilt die übliche Teilreservierung. Umgesetzt im
Executor (`wartendeLieferungenReservieren`), nicht in `inventory_apply`
selbst: der Odoo-Import bucht Bestand vor den offenen Aufträgen und braucht
das nicht, und die SQL-Funktion bleibt unverändert. Nachweis:
`tests/prozesse/inventur-reservierung.test.ts`; Doku in
[module/lager.md](module/lager.md).

## 2026-09-26 — Einrichtung der Anbindungen in die Einstellungen, der Ereignis-Monitor zeigt nur Betrieb

Der Ereignis-Monitor mischte Betrieb (Outbox, Webhooks, Abgleich) mit
Einrichtung: einen langen Hinweistext zu Scopes und Variablen, eine Karte
„Einrichtung" und die Webhook-Registrierung als Inline-Aktion am Torwächter
vorbei. Zwei Stellen mussten für dieselbe Anbindung besucht werden; ob eine
Variable fehlt, stand nur bei DHL.

**Entschieden:**

- **Einstellungen → Schnittstellen** (`/einstellungen/anbindungen`) zeigt je
  Anbindung (Shopify, DHL, E-Mail, Telegram, KI, Sprache, Betrieb) den Stand
  der Umgebungsvariablen — **nur Namen und gesetzt/fehlt, nie Werte** — aus
  der puren Liste `src/modules/einstellungen/umgebung.ts`, dazu den
  Wächter-Zustand, das Verhalten (Shopify lesen/schreiben) und die
  Einrichtungshinweise. Fehlende Pflichtwerte sind nur bei Shopify, DHL und
  Betrieb eine Warnung; KI, Sprache, Mail und Telegram sind optional.
- **Webhook-Registrierung über die Registry** (`integrationen.webhooks_registrieren`,
  Schema verlangt https) statt Inline-Aktion; `UI_UMGEHUNGEN` −1.
- Der **Ereignis-Monitor** behält Betrieb (Kacheln, Dienste-Wächter, Klärfälle,
  Erstübernahme, Bestandsabgleich, Outbox, Webhooks-Eingang); Kacheln Shopify
  und DHL verlinken auf die Schnittstellen, der Hinweis „nicht konfiguriert"
  ist eine Zeile mit Link. Verworfen: auch Erstübernahme und Bestandsabgleich
  umzuziehen — das sind wiederholbare Betriebsvorgänge mit Fortschritt, keine
  Einstellung.
- Die Fehlermeldung „DHL-Zugangsdaten in den Einstellungen hinterlegen" war
  falsch (es sind Umgebungsvariablen) und verweist jetzt auf die Schnittstellen.

## 2026-09-26 — Stammdaten-Konfiguration in die Einstellungen, nur noch für Administratoren

Kategorien, Steuern, Zahlungsbedingungen und Tags lagen unter Produkte →
Konfiguration — nur über einen Knopf erreichbar, vier Inline-Aktionen am
Torwächter vorbei, Tag löschen ohne Rückfrage.

**Entschieden:** eigener Bereich **Einstellungen → Stammdaten**
(`/einstellungen/stammdaten`, Gruppe Organisation); Schreibwege über die
Registry (`einstellungen.kategorie_anlegen`, `…steuer_anlegen`,
`…zahlungsbedingung_anlegen` mit Skonto-Regel im Schema, `…tag_loeschen` mit
Rückfrage samt Verwendungszahl); doppelte Namen kommen als Klartext zurück.
`UI_UMGEHUNGEN` −4. `/produkte/konfiguration` bleibt als Weiterleitung.

**Bewusste Rechteänderung** (Betreiber hat zugestimmt): bisher durfte jede
Rolle mit Schreibrecht auf Produkte (`requireWrite('produkte')`, also auch
Mitarbeiter) Steuern und Zahlungsbedingungen anlegen — das sind
Firmeneinstellungen mit Wirkung auf jeden Beleg und gehören zum Admin. Der
Knopf auf der Produktliste erscheint nur noch für Admins.

## 2026-09-26 — Einstellungen: ein Bereich je Thema, linke Unternavigation, jeder Schreibweg über die Registry

Die Einstellungsseite war eine Sammelseite mit 774 Zeilen und 13 fachfremden
Karten; vier Speicheraktionen schrieben `settings` roh am Torwächter vorbei
(zwei davon ersetzten den ganzen Wert statt zu mergen), Unterseiten waren nur
über Header-Knöpfe erreichbar, eine Einstellung („Standardprodukt") wurde nie
gelesen. Der Betreiber will Ordnung nach Best Practices.

**Entschieden (Landkarte `src/modules/einstellungen/bereiche.ts`, Doku
[module/einstellungen.md](module/einstellungen.md)):**

- **Ein Bereich je Thema, eine URL je Bereich**, gruppiert in Organisation,
  Abläufe, Anbindungen, Verwaltung; **linke Unternavigation** (verschachteltes
  `einstellungen/layout.tsx`, Client-Komponente mit `aria-current`, auf dem
  Telefon eine Chip-Leiste). Verworfen: Reiter oben — bei 14 Bereichen bricht
  die Reihe um. Bestehende Unterseiten behalten ihre Pfade (Links, Registry-
  `revalidate`, Doku bleiben gültig).
- **Konfiguration getrennt von Persönlichem und Betrieb**: `/konto` bleibt
  die persönliche Seite jeder Rolle, `/prozesse` bleibt eigener Menüpunkt,
  der Ereignis-Monitor zeigt Betrieb. Nutzungsbericht und Registrierungen sind
  keine Einstellungen, bleiben aber (Betreiberwunsch) in der Gruppe
  „Verwaltung" — ohne Rechteänderung.
- **Jede Seite prüft ihren Guard selbst** (`requireArea('einstellungen')`);
  der Guard im Layout ist Komfort, weil Layouts bei Navigation zwischen
  Geschwistern nicht neu laufen.
- **Registry statt Umgehung**: `einstellungen.versand_vorgaben_setzen`,
  `…belegverhalten_setzen`, `…freigaben_setzen`, `…finanz_parameter_setzen`
  ersetzen `saveDhl`, `savePolicies`, `saveFreigaben`, `saveFinanzen`
  (vier Einträge weniger in `UI_UMGEHUNGEN`). Gespeichert wird per **Merge**;
  „Freigabe leer" entfernt nur `einkauf_limit`, künftige Grenzen im selben
  Eintrag bleiben. Die Finanz-Felder leben pur in
  `src/modules/einstellungen/finanz-parameter.ts` (Seite und Schema teilen sie).
- **Tote Einstellung entfernt**: „Standardprodukt" wurde nie gelesen — das
  Produkt kommt aus den Versandregeln bzw. der Zielzone.
- **Wächter** `tests/einstellungen.test.ts`: jede Seite unter
  `/einstellungen` steht in der Landkarte und umgekehrt, jeder Bereich im
  Befehlsfeld, gemeinsamer Kopf und eigener Guard je Seite, Gefahrenzone
  zuletzt — und **kein direkter `settings`-Schreiber in `src/app`** außer dem
  Heartbeat der Druck-Agenten.

## 2026-09-25 — Dienste-Wächter: aktive Sonden alle fünf Minuten, Störung erst beim zweiten Fehlschlag

Bisher prüfte niemand, ob DHL, Shopify, Resend, Anthropic, OpenAI, Telegram
oder die Druckbrücke erreichbar sind — Fehler fielen erst auf, wenn ein Job
endgültig scheiterte. Der Betreiber will Störungen aufs Telefon.

**Entschieden (Migration 0085, `src/modules/integrationen/{wache,
wache-sonden}.ts`, Cron `wache`):**

- **Aktive Sonden statt passiver Fehlerzählung:** je Dienst ein kleiner
  authentifizierter Aufruf (DHL-Token, `{ shop { name } }`, Resend
  `/domains`, Anthropic `models.list`, OpenAI `/v1/models`, Telegram
  `getMe`, Druckbrücke = Agent-Heartbeat jünger als 15 min), alle parallel,
  je 8 s Zeitlimit. Verworfen: Störung aus `api_transactions` ableiten —
  dort stehen auch fachliche Ablehnungen (Validierung, Lesemodus) als
  `ok=false`, und ein Dienst ohne Verkehr wäre nie „gestört".
- **Zustand in `dienst_status`** (ok / gestoert / unbekannt, seit,
  Fehlschläge in Folge). **Störung erst beim zweiten Fehlschlag in Folge**
  (kein Flattern bei einem Aussetzer), **Entstörung beim ersten Erfolg** —
  beides genau eine Meldung mit natürlichem Schlüssel
  (`dienst:<name>:gestoert|ok:<seit>`) über die Outbox (0084). Nicht
  konfigurierte Dienste sind „unbekannt" und melden nie.
- **Takt alle fünf Minuten** (`vercel.json`, Hobby-Hinweis in
  vercel-supabase.md). Kosten: DHL-Token und Shopify-Abfrage schreiben je
  Lauf eine `api_transactions`-Zeile (~600/Tag, 30-Tage-Prune) — bewusst
  in Kauf genommen, der Monitor zeigt damit auch die Sonden.
- **Datenbank selbst weg:** keine Outbox, kein Zustand — der Cron sendet
  direkt an Telegram, aber nur im ersten Fünf-Minuten-Fenster jeder
  Viertelstunde (≤ 4 Meldungen je Stunde, stateless auf Serverless).
- **Projektion:** Header-Status zeigt „Störung: DHL, …" vor jeder Zählerei;
  der Ereignis-Monitor bekommt die Karte „Dienste" mit „Jetzt prüfen"
  (Registry-Aktion `einstellungen.dienste_pruefen`).

Doku: [module/integrationen.md](module/integrationen.md) (Monitoring),
[betrieb.md](betrieb.md) (Cron-Tabelle), [vercel-supabase.md](vercel-supabase.md) §5.

## 2026-09-25 — Telegram als Betriebskanal: Outbox mit natürlichem Schlüssel statt Direktversand

Der Betreiber will Push-Nachrichten auf seinen Telegram-Bot: jede Anmeldung,
jeder Fehlversuch, Ausfälle externer Dienste. Bisher gab es keinen einzigen
Kanal nach außen — Störungen standen nur im Ereignis-Monitor, erfolgreiche
Anmeldungen nirgends.

**Entschieden (Migration 0084, `src/modules/integrationen/{telegram,
benachrichtigungen,benachrichtigungen-versand}.ts`):**

- **Outbox statt Direktversand.** Ereignisse landen in `benachrichtigungen`
  mit *natürlichem Schlüssel* (`login:<sitzung>`,
  `fehlversuch:<konto>:<15-min-Bucket>`, `job:<id>:<versuch>`); der Cron
  `jobs` sendet jede Minute, die Anmelde-Aktionen stoßen den Versand
  zusätzlich per `after()` an. Nichts auf dem Login-Pfad wartet auf einen
  Drittanbieter, und ein liegender Telegram-Dienst kostet keine Anmeldung.
  Verworfen: ein Job-Typ in `integration_jobs` — dessen Dedupe-Schlüssel
  wird nach Erledigung freigegeben und kann kein Zeitfenster blockieren.
- **Bündelung beim Einreihen:** gleicher Schlüssel und noch offen → Text und
  Frist werden erneuert (`benachrichtigung_einreihen`). Fehlversuche warten
  zwei Minuten, damit ein Schwall EINE Nachricht mit Endstand ergibt; ein
  gesendeter Schlüssel blockiert sein Viertelstunden-Fenster. Die Sperr-
  Meldung kommt sofort, sobald der Zähler die Drossel-Grenze erreicht.
- **Schalter gelten beim Senden** (`settings.benachrichtigungen`:
  logins, fehlversuche, jobs, dienste) — eine Stelle, rückwirkend auch für
  schon eingereihte Zeilen; abgeschaltete und unkonfigurierte Meldungen
  enden als „übersprungen", Sendefehler mit Backoff bis fünf Versuche.
- **Zugangsdaten sind Umgebungsvariablen** (`TELEGRAM_BOT_TOKEN`,
  `TELEGRAM_CHAT_ID`), wie bei allen Diensten außer der Druckbrücke; die
  Chat-ID liefert der Knopf „Chat-IDs ermitteln" (getUpdates). `TELEGRAM_FAKE=1`
  für Tests und lokal.
- **Klartext in der Nachricht:** Name, Rolle, IP, Browser/System, Methode
  (TOTP, Backup-Code, vertrautes Gerät); bei Fehlversuchen die eingegebene
  Konto-Adresse. Das ist das Sicherheitsprotokoll des Betreibers und
  verlässt das System nur Richtung Telegram; in der Datenbank steht es nur
  in der Outbox (30 Tage, KI-Sperrliste). Die Login-Drossel bleibt
  pseudonym (2026-09-18).
- Jeder Versand steht im Transaktionslog (`api_transactions`, System
  `telegram`; Check-Constraint erweitert).

Doku: [module/integrationen.md](module/integrationen.md) (Monitoring),
[go-live.md](go-live.md) §1, [vercel-supabase.md](vercel-supabase.md) §3.

## 2026-09-25 — Zweiter Faktor in der App: TOTP als Sitzungszustand, Pflicht per Einstellung, vertraute Geräte

Revidiert den Punkt „kein zweiter Faktor in der Anwendung" aus dem
Sicherheitscheck vom 2026-09-18. Damals hieß die Empfehlung Cloudflare Access
vor der App; der Betreiber will den zweiten Faktor jetzt in KRNL selbst — auch
weil ein Zugangsschutz vor der App das öffentliche Formular-/API-Modell
(Startseite, Reparaturanfrage, Cron) nicht abdecken kann und der Login an
einer öffentlichen URL hängt.

**Entschieden (Migration 0083, `src/modules/auth/{totp,geheimnis,zweifaktor}.ts`):**

- **Verfahren: TOTP** (RFC 6238, SHA1, sechs Stellen, 30 s) für jede
  Authenticator-App, selbst gerechnet mit `node:crypto` und gegen die
  RFC-Vektoren getestet — keine Bibliothek, kein externer Dienst. Verworfen:
  Passkeys (Domain-Bindung, geteilte Lagerrechner, deutlich mehr Aufwand) und
  E-Mail-Codes (hängen an Resend, schwächstes Verfahren).
- **Der zweite Faktor ist ein Zustand der Sitzung**, kein zweites Token-
  Modell: `sessions.zweiter_faktor_ok`. Nach dem Passwort entsteht eine
  *wartende* Sitzung (zehn Minuten), `currentUser()` liefert nur bestätigte —
  alle 33 Konsumenten (Seiten, API-Routen, Torwächter) sind damit ohne eigene
  Änderung geschützt. Bestandssitzungen bleiben gültig (Default `true`); die
  Pflicht greift trotzdem sofort über das Layout-Tor (`/login/einrichten`
  liegt außerhalb der `(erp)`-Gruppe, sonst Redirect-Kreis). Verworfen: ein
  zustandsloser Challenge-Token — die Drossel und der Ausschluss verbrauchter
  Codes brauchen ohnehin Zustand.
- **Pflicht per Einstellung** `settings.sicherheit.zwei_faktor`
  (`alle` | `admins` | `freiwillig`), Standard und Betreiberwunsch: **alle**.
  Registry-Aktion `einstellungen.sicherheit_setzen`, damit das Lockern
  auditiert ist.
- **Vertraute Geräte 30 Tage** (Cookie `erp_geraet`, Tabelle
  `vertraute_geraete` mit Hash) — der Benutzer sieht und widerruft sie unter
  Konto & Sicherheit; der Admin-Reset räumt sie mit.
- **Backup-Codes** (zehn, `xxxx-xxxx`, nur als Hash) — einmal angezeigt über
  eine Einmal-Anzeige an der Sitzung (`sessions.einmal`, beim Lesen gelöscht),
  neu ziehbar gegen den aktuellen App-Code.
- **Falsche Codes zählen in derselben Drossel** wie falsche Passwörter (fünf
  je Konto in 15 Minuten): sechs Ziffern lassen sich sonst raten. Ein Code
  gilt nur einmal (`users.totp_letzter_schritt`, atomar gesetzt).
- **Geheimnisse ruhen verschlüsselt** (AES-256-GCM, Schlüssel
  `ZWEIFAKTOR_SCHLUESSEL` oder `SESSION_SECRET`; ohne Schlüssel scheitert die
  Einrichtung laut). Folge: Rotation des Schlüssels macht alle Einrichtungen
  unlesbar — deshalb die eigene Variable. Verworfen: Klartext wie beim
  Druckbrücken-Token (ein TOTP-Geheimnis ist ein zweites Passwort).
- **Konto-Aktionen sind Rahmen-Aktionen** (`login/code:*`,
  `login/einrichten:*`, `konto:*` in `RAHMEN_AKTIONEN`), wie `login:signIn`:
  Sitzung und Identität, kein Beleg, kein Bereich. Verworfen: ein neuer
  Bereich `konto` in `permissions.ts` nur für zwei Knöpfe. Admin-Seite
  (Reset, Pflicht) bleibt Registry.
- **„Betriebsdaten löschen" verschont** `backup_codes` und
  `vertraute_geraete` (Behalten-Liste in `demodaten_loeschen`, neu deklariert
  mit festem `search_path`; `werkszustand_herstellen` gleich mit).
- Neue Tabellen stehen auf der KI-Sperrliste (`sql-tool.ts`) und in
  `VERSTECKT` (`tests/ki.test.ts`).

Doku: [module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
(Anmeldung), [go-live.md](go-live.md) §1/§4, [vercel-supabase.md](vercel-supabase.md),
[betrieb.md](betrieb.md).

## 2026-09-19 — Reparatur end-to-end: Anfrage als Vorgang, zweiter Schreibweg ohne Sitzung, Reparatur v2 mit Rückversand

Auslöser: Der Reparaturprozess hatte nur die Werkstatt-Mitte (anlegen →
bestätigen → Teile → abschließen → Angebot). Es fehlten der Eingang von
außen (Kunde), das Retourenlabel mit RMA-Nummer (der Code dafür existierte,
wurde aber nie mit Auftragsbezug aufgerufen), der Geräteeingang und der
Rückversand. Vom Betreiber entschieden: Prüfung durch Mitarbeiter (kein
Vollautomat), Wareneingang als Statuswechsel per Scan ohne Lagerbuchung,
Formular mit Kontakt, Adresse, Fehlerbeschreibung und optionaler
Bestellnummer, Rückversand gehört dazu.

Entscheidungen (Migrationen 0081/0082):

- **Die Anfrage ist ein Laufzeit-Prozess auf Vorgängen** (`reparatur_anfrage`,
  Bereich Reparatur, Felder als `feld_definitionen` am Prozess), keine
  Fachtabelle: Sidebar, Liste, Detailmaske, Prozess-Panel und generierte
  Masken gibt es geschenkt; der Reparaturauftrag hängt als Teilprozess
  daran (`repair_orders.origin_*`, Muster 0072). Genau das, wofür der
  Chamäleon-Baukasten gebaut wurde.
- **Zweiter Schreibweg ohne Sitzung** — revidiert den Eintrag 2026-08-21
  („eine solche Stelle, keine zweite"). Die Registrierung bleibt das
  Muster, das den zweiten Weg qualifiziert: genau eine Tabelle
  (`vorgaenge`), ein Insert, pure Prüfregeln geteilt mit dem Formular,
  Honigtopf, Drossel über gesalzenen Absender-Hash, Audit-Eintrag,
  Nebenwirkungen nur über die Outbox, und der Prozess-Schalter ist der
  Formular-Schalter (inaktiver Prozess → 503). Ein Route-Handler, kein
  Server Action, damit die Ausnahme hier benannt steht statt in einer
  Umgehungsliste zu verschwinden. Dafür bekommt `vorgaenge` `quelle` und
  `absender_hash` — der Hash gehört nicht ins `zusatz`, wo er als Feld
  erschiene.
- **Annehmen ist eine Kombi-Aktion**: Kunde per E-Mail wiederverwenden
  (Kundenkonten zuerst, ältestes gewinnt, leere Adressfelder ergänzen,
  nie überschreiben) oder anlegen, Auftrag mit Herkunft, Retourenlabel
  sofort — das Label nach dem Commit, damit ein externer Aufruf nie in
  der Transaktion hängt. Scheitert es, bleibt der Auftrag `new` mit dem
  Grund am Beleg und „Retourenlabel senden" wird erneut angeboten.
- **Reparatur v2** mit `awaiting_device`, `received`, `shipped`; jeder
  Zustand genau ein Schritt. `repair_confirm` wirft jetzt im falschen
  Status (vorher still zurück) — konsistent mit `repair_end`. Der
  Dashboard-Zähler zählt bis `shipped`: ein repariertes, nicht
  zurückgegebenes Gerät ist offene Arbeit.
- **XOR bietet Angebot UND Rückgabe an** (kostenpflichtig): das Modell folgt
  allen Kanten, deren Bedingung hält — der Mitarbeiter entscheidet, ob vor
  der Rückgabe ein Angebot nötig ist. Wer das erzwingen will, macht die
  Kante `kosten→rueckversand` bedingt (Daten, kein Code).
- **`ohne_label` statt eines zweiten Schritts „Abholung"**: je Version nur
  ein Schritt je Zustand, und die XOR-Regel erlaubt nur eine Default-Kante.
- **Sendungen gehören zu genau einem Beleg**: `shipments.picking_id` wird
  optional, `repair_order_id` kommt dazu, ein Check erzwingt genau eins
  (Expand-Contract). Der DHL-Aufruf lebt in einem gemeinsamen Kern
  (`dhlLabelErzeugen`), Lieferung und Reparatur bleiben dünne Aufrufer;
  Tracking-Sync läuft für beide unverändert.
- **Kein Bestand für das Kundengerät**: der Geräteeingang setzt
  `received_at` und ein Ereignis; `return_picking_id` bleibt tot.
- **Werkszustand behält Felder ausgelieferter Prozesse** (0069 löschte alle
  `feld_definitionen`; die Anfrage-Felder wären nach einem Reset weg).
- **`mv_rma_analysis`** zählt `shipped` als repariert.
- Verworfen: Mail als `dienst`-Schritt (Dienstschritte sind Endstationen
  der Schrittsuche und blockierten Nachfolger); `versand.retourenlabel_erstellen`
  um `repair_order_id` erweitern (zwei Wege für dasselbe Label, einer ohne
  Statuswechsel); Vollautomat aus dem Formular (jede Müll-Eingabe würde zum
  Beleg mit DHL-Label).

Umsetzung: Registry `reparatur.anfrage_annehmen`, `reparatur.retourenlabel_senden`,
`reparatur.geraet_eingegangen`, `reparatur.rueckversand_label`;
`createLabelForRepair`; Outbox-Job `send_repair_request_email`; Fixtures
`reparatur-anfrage.ts` (vier Läufe) und `reparatur.ts` (fünf Läufe).
Doku: module/reparatur.md (neu geschrieben), prozesse.md, module/versand.md.
Formular, Route, Scan-Kette und Oberfläche folgen in eigenen Commits.

## 2026-09-18 — Shopify-Lesemodus: ein Schalter, eine Naht, kein Nachlauf

Auslöser: Vor dem Stichtag soll KRNL am Live-Shop hängen und mitlesen
(Bestellungen, Kunden, Produkte), während Odoo den Shop weiter bedient.
Ein zweites System, das nebenbei Fulfillments, Bestände oder
Produktänderungen in den Shop schreibt, wäre der teuerste denkbare
Staging-Unfall. Gewünscht war ein „Schreibfilter", den der Betreiber am
Stichtag einfach umlegt.

Entscheidung:

- **Ein Betreiber-Schalter als Daten**, nicht als Deployment:
  `settings.shopify.modus` ∈ {lesen, schreiben}, gesetzt über die
  Registry-Aktion `einstellungen.shopify_modus_setzen` (nur Admin,
  auditiert), UI unter Einstellungen → Shopify-Anbindung. Gilt sofort.
- **Standard ist „lesen"**, auch ohne Eintrag: Zugangsdaten setzen heißt
  nicht, dass ein zweites System in den Shop schreiben darf.
- **Eine Naht statt vieler Abfragen:** `shopifyGraphQL()` weist jede
  GraphQL-Mutation mit `ShopifyNurLesen` ab — vor der Konfigurations-
  prüfung, damit der Wächter ohne Zugangsdaten und ohne Netz testbar
  ist, und hinter dem Fake, weil der Fake keinen Shop hat, den es zu
  schützen gäbe (der datenbankfreie Fake-Weichen-Test bleibt so
  datenbankfrei). Kein Aufrufer muss den Modus kennen; ein vergessener
  Aufrufer kann ihn nicht umgehen. Der Token-Tausch ist keine Mutation
  und läuft immer.
- **Übersprungen, nicht gescheitert, kein Nachlauf:** Die Outbox hakt
  einen so abgewiesenen Schreibjob als erledigt mit „Übersprungen: …"
  ab, schreibt ein Info-Ereignis an den Beleg und gibt den Dedupe-
  Schlüssel frei. Verworfen: Jobs „pending" lassen und nach dem
  Umschalten nachlaufen lassen — eine Bestellung aus der Lesezeit ist
  bis dahin in Odoo erledigt, ein verspätetes KRNL-Fulfillment würde den
  Kunden ein zweites Mal benachrichtigen und Shopify verwirren. Ebenso
  verworfen: Jobs als fehlgeschlagen führen — im Staging ist das kein
  Fehler, und ein roter Monitor, der Wochen lang rot bleibt, stumpft ab.
  Nach dem Scharfschalten meldet der Betreiber einmal den Bestand und
  registriert die Webhooks (steht im Aktionstext und im Runbook).
- Webhook-Registrierung zählt als Schreiben (sie verändert den Shop);
  im Lesemodus liefert der 15-Minuten-Abgleich die Bestellungen.

Umgesetzt: shopify-modus.ts (rein, getestet), shopify.ts, jobs.ts,
Registry, Einstellungen- und Integrationen-Seite, Harness; Tests
tests/shopify-modus.test.ts und tests/prozesse/shopify-modus.test.ts.
Doku: module/integrationen.md, go-live.md, migration-odoo.md (Runbook
Schritt 7), vercel-supabase.md, lokal-starten.md.

## 2026-09-18 — Go-Live-Plan als Checkliste im Repository

Auslöser: Beim Sicherheitscheck und dem DHL-Umbau sammelten sich Aufgaben
für den Betreiber an (DHL-Produktions-Keys in Vercel, CRON_SECRET,
Supabase-Einstellungen, Verträge, Konten, erste echte Versandtests), die
alle erst zum Go-Live anstehen — nicht jetzt. Im Chat gehen solche Listen
verloren.

Entscheidung: Es gibt [docs/go-live.md](go-live.md), eine Checkliste mit
Zuständigkeit (Betreiber oder KRNL) und Kästchen, die im selben Commit
wie die Umsetzung abgehakt werden. Sie wiederholt nicht das Cutover-
Runbook (Datenübernahme bleibt in migration-odoo.md) und nicht die
Variablen-Doku (vercel-supabase.md), sondern verweist dorthin — eine
Wahrheit je Thema. Geheimnisse stehen dort nie als Wert, nur als Name
und Herkunft. Nebenbei berichtigt: vercel-supabase.md nannte CRON_SECRET
noch „empfohlen" und den Endpunkt ohne Secret „offen"; seit dem
Sicherheitscheck ist er auf Vercel fail-closed, und es sind sechs Crons,
nicht fünf.

## 2026-09-18 — Korrektur 0080: Erweiterungsfunktionen bleiben unangetastet

Befund: Der Build mit dem Sicherheitscheck (Eintrag unten) blieb auf
Vercel stehen — 0079 wurde eingespielt, 0080 brach ab, die Anwendung lief
danach weiter auf dem alten Stand (Washington, ohne Header). Grund: Die
Migration setzte den search_path für ALLE Routinen in public, und dazu
gehören auf Supabase die rund 190 Funktionen der Erweiterung btree_gist.
Die gehören der Rolle supabase_admin, nicht postgres — „must be owner of
function". Lokal fiel das nicht auf, weil die Testrolle Superuser ist.

Entscheidung: 0080 wird in der Datei berichtigt statt durch eine 0081
ergänzt. Das ist eine bewusste, einmalige Ausnahme von „Migrationen sind
unveränderlich": Die Regel schützt Datenbanken, die eine Migration schon
angewendet haben, und das war hier keine außer zwei lokalen Wegwerf-
Datenbanken (kein Eintrag in schema_migrations der Produktion, der
Prüfsummen-Wächter in migrate.ts hat also nichts zu vergleichen). Eine
0081 hätte das Problem nicht gelöst, weil 0080 weiterhin zuerst laufen
und scheitern würde. Die neue Fassung überspringt Erweiterungsmitglieder
(pg_depend, deptype 'e') und alles, was der ausführenden Rolle nicht
gehört — genau das, was auch der Supabase-Linter zählt (166 eigene
Funktionen, nicht 354).

Lehre, als Wächter-Idee notiert: Migrationen, die über Katalogtabellen
iterieren, müssen mit Eigentum und Erweiterungen rechnen, weil die
lokale Superuser-Rolle solche Fehler verdeckt. Bis ein Test mit
Nicht-Superuser-Rolle existiert, gilt: catalog-getriebene DDL immer mit
`pg_has_role(current_user, owner, 'USAGE')` absichern.

## 2026-09-18 — Sendungsverfolgung über Parcel DE Tracking statt Unified API

Auslöser: In der DHL-Produktions-App sind „Parcel DE Shipping", „Parcel DE
Returns" und „Parcel DE Tracking" beantragt — die konzernweite „Shipment
Tracking – Unified API", die der Sync bislang nutzte, ist dort gar nicht
dabei. Der Tracking-Sync wäre in Produktion also mit 401 gestartet.

Entscheidung: Der Sync fragt über die Geschäftskunden-API **Parcel DE
Tracking** ab. Sie ist die für den Labeldruck-Vertrag vorgesehene
Verfolgung, spricht mit demselben GKP-Systembenutzer und ist deutlich
großzügiger: 20 Sendungen je Aufruf, 1.000 Aufrufe und 10.000 Sendungen
je Tag statt 250 Einzelabfragen mit fünf Sekunden Pause. Für ANVIL heißt
das: ein stündlicher Lauf mit bis zu 100 Sendungen kommt ohne Limit-
Erhöhung aus, und der Cron braucht Sekunden statt Minuten.

Umsetzung: Die API spricht XML in beide Richtungen (Anfrage als Query-
Parameter, Anmeldung im XML). Bauen, Lesen und Statusableitung liegen als
reines, netzfreies Modul `dhl-tracking-xml.ts` unter Test
(`tests/dhl-tracking.test.ts`); der HTTP-Aufruf `trackShipments()` in
dhl.ts stapelt zu 20, pausiert 400 ms (3 Aufrufe je Sekunde) und
protokolliert nie die URL, weil sie das Passwort enthält. `syncTracking`
macht eine Sammelabfrage statt der Einzelschleife und meldet einen
DHL-Abbruch (Limit, Anmeldung) im Ergebnis, statt ihn zu schlucken.
Unbekannte Ereigniscodes gelten als „unterwegs" — lieber einmal zu lange
transit als ein falsches failure, das die Shop-Rückmeldung stoppt. Die
Unified API bleibt als Rückfall (`DHL_TRACKING_API=unified`), falls DHL
die Freischaltung verweigert. Doku: api-referenz/dhl.md §3, module/
versand.md „Tracking-Sync", betrieb.md, .env.example.

## 2026-09-18 — Sicherheitscheck vor dem Go-Live: Frankfurt, Header, Login-Drossel

Auslöser: Vor der Ablösung von Odoo und Sendcloud ein vollständiger Blick
darauf, was von KRNL ohne Anmeldung im Netz erreichbar ist. Befund der
Live-Probe gegen die Produktions-URL: alle 24 API-Routen und 75 von 76
Seiten weisen ohne Sitzung ab (401 bzw. Umleitung zu /login); öffentlich
sind allein /start, /login und die gedrosselte Registrierung — gewollt.
Die Supabase Data API gibt mit dem anon-Schlüssel keinen Datensatz her
(Schema-Rechte seit 0074 entzogen). Kein Geheimnis im Repository.

Vier Dinge waren trotzdem nicht in Ordnung, alle behoben:

- **Region.** `vercel.json` setzte keine Region, Vercel legt neue Projekte
  auf Washington D.C. — die App lief in den USA und sprach mit der
  Datenbank in Frankfurt (`x-vercel-id: iad1`). Jetzt `regions: ["fra1"]`:
  Verarbeitung und Speicherung beide in Frankfurt, keine Atlantik-Latenz
  je Datenbankabfrage.
- **Header.** Kein X-Frame-Options, kein nosniff, kein Referrer-Policy;
  jetzt gesetzt (next.config.ts), dazu `poweredByHeader: false`. Bewusst
  keine Content-Security-Policy — die braucht bei react-pdf und React Flow
  eine gepflegte Ausnahmeliste und ist ein eigenes Vorhaben.
- **Login-Drossel (0079).** Die Anmeldung hatte keine Begrenzung von
  Fehlversuchen; scrypt schützt die Hashes, nicht vor Durchprobieren.
  Jetzt: 5 Fehlversuche je Konto oder 30 je Absender in 15 Minuten
  sperren, pseudonym gespeichert (Hash mit SESSION_SECRET), Prüfung vor
  der Passwortprüfung, Aufräumen im Housekeeping.
- **Cron fail-closed.** `/api/cron` war ohne gesetztes CRON_SECRET offen
  (auf Prod ist es gesetzt — aber „zufällig gesichert" reicht nicht). Auf
  Vercel antwortet der Endpunkt ohne Secret jetzt mit 401; der Vergleich
  ist zeitkonstant.

Dazu 0080: fester `search_path` für alle Routinen in public — der
Supabase-Linter meldete 166 Funktionen; ausnutzbar war das ohne anonymen
Zugang nicht, gehärtet ist es jetzt trotzdem.

Bewusst NICHT geändert: kein zweiter Faktor in der Anwendung — die
Empfehlung bleibt ein Zugangsschutz vor der App (Cloudflare Access),
dokumentiert in betrieb.md; und die Data API bei Supabase bleibt
Betreiber-Aufgabe (Dashboard abschalten), der Code kann sie nicht
abschalten. Details der Prüfung: docs/betrieb.md, Modul-Doku Rollen.

## 2026-08-29 — KI-Anlage-Katalog vollständig aufgelöst

Der Plan vom 2026-08-27 ist umgesetzt: `ki/aktionen.ts` und
`ki/aktionen-ausfuehren.ts` sind gelöscht, alle 9 Aktionen laufen als
Registry-Aktionen durch `aktionAusfuehrenGeprueft`, die sechs
`name.includes('.')`-Weichen sind entfernt, `aktionenTool` baut den
Werkzeugkatalog des Agenten rein aus `kiKatalog()` (mit Feldliste je
Aktion — die Prompt-Asymmetrie zwischen beiden Katalogen ist weg).
Zwei neue Wächter sichern den Zustand: der Schreib-SQL-Scan über
`src/modules/ki/**` (prozess-registry.test.ts, Allowlist nur
produkt-anlegen.ts und die Sprachprotokoll-Tabellen) und die
zusammenfassung-Pflicht für freie ki-Aktionen (schema-felder.test.ts —
brachte drei fehlende Bestätigungstexte ans Licht). Offene
Alt-Vorschläge aus der Zeit vor dem Deploy scheitern sichtbar als
„Unbekannte Aktion" — bewusst keine Alias-Map. Doku: prozesse.md
(Phase 6h), rollen-auswertungen-scanner-ki.md, architektur.md,
code-review.md.

## 2026-08-27 — KI-Anlage-Katalog wird aufgelöst: der Torwächter ist der einzige Schreibweg

Aus der MCP-Erkundung: Die 9 KI-Anlage-Aktionen (src/modules/ki/aktionen.ts,
ein Relikt aus Phase 5, vor der Breitenmigration) schreiben per
Direkt-INSERT am Torwächter vorbei — ohne nurAdmin-/Schrittrechte-Prüfung,
ohne Nutzungszählung, teils mit schwächerer Fachlogik (Einkaufszeilen ohne
Staffelpreis/MOQ, Einkaufseinheit und Steuer; Verkaufszeilen ohne
Lieferadress-Vorbelegung und Statusneuberechnung). Das sind zwei Wahrheiten
darüber, was „die KI darf" — gegen den Grundsatz aus AGENTS.md.

Entschieden: Der Katalog wird Aktion für Aktion in die Registry überführt;
danach ist `aktionAusfuehrenGeprueft` der einzige Schreibweg für ALLE
Transporte (Chat, Sprachmodus, UI, künftig MCP). Eckpunkte:

- 6 der 9 Aktionen haben funktionsgleiche Registry-Gegenstücke — sie
  bekommen `ki: true` und die kleinen Deltas (E-Mail-Validierung,
  Duplikatsprüfung Meldebestand, Code-Großschreibung Arbeitsplatz).
- Verkaufsauftrag/Bestellung „mit Positionen" werden NEUE prozessfreie
  Registry-Aktionen, die die bestehenden Einzel-Executoren komponieren —
  ein Aufruf, volle Fachlogik.
- Die Notiz wird EINE Registry-Aktion für KI UND UI-Kommentarfeld — damit
  fallen zwei Torwächter-Umgehungen auf einmal.
- Verweisfelder der Anlage-Aktionen sind „Kennungsfelder": Executoren
  lösen SKU/Barcode/Name über ein gemeinsames Resolver-Modul auf, UUIDs
  aus den Masken bleiben der schnelle Weg.
- Neuer Wächter verbietet Schreib-SQL in src/modules/ki/** außerhalb
  begründeter Ausnahmen — dieselbe Fehlerklasse kann nicht wiederkommen.

Umsetzung in sechs Schritten (je Commit grün); Startpunkt ist das Drehen
des Importkreises Registry ↔ KI-Produktanlage.

## 2026-08-27 — Druckweg ist eine Einstellung, keine Env-Variable

Der Betreiber wollte zum Testen erst PDFs im Browser und lehnte die
Env-Konfiguration ab („solche Settings bitte nicht in envs — das sind
Einstellungen"). Konsequenz, nach dem Muster der KI-Modellwahl vom
25.08.: Der Druckweg (PDF im Browser vs. Druckbrücke) und das
Agent-Token wandern in die App — Einstellungen → „Druckbrücke",
Registry-Aktion `einstellungen.druckbruecke_setzen`, settings-Schlüssel
`druckbruecke` (dort liegen auch die Agenten-Herzschläge). Standard ist
**PDF im Browser** (kein Setup nötig); beim Umstellen auf die Brücke
erzeugt die App das Token automatisch, Umschalten wirkt sofort ohne
Redeploy. `DRUCK_AGENT_TOKEN` bleibt als Env-Notausgang für den Betrieb
(Reihenfolge: Einstellung → Env → Standard). Faustregel ab jetzt:
**Betreiber-Entscheidungen sind settings, Env ist nur für
Infrastruktur-Geheimnisse und Notausgänge.**
Doku: [module/versand.md](module/versand.md).

## 2026-08-27 — Bulk-Fertigung über die Druckbrücke; ein Agent je Drucker (BUG/00003)

Bestätigte Fertigungsaufträge mit vollständigem Material sollen als Serie
laufen: auswählen (Filter Status/Produkt/„nur startbare"), Zettel drucken,
nach Druckbestätigung im Bulk starten. Entscheidungen:

- **Zwei prozessfreie Registry-Werkzeuge** statt neuer Prozessschritte:
  `fertigung.zettel_drucken` und `fertigung.massenstart` (Muster
  Label-Massendruck) — Bulk ist Bedienkomfort über den Einzelaktionen,
  kein zweiter Statusweg. Die 2-Stufen-Maske erzwingt die Reihenfolge
  Drucken → Starten in der Oberfläche; Konfliktfälle werden übersprungen
  und namentlich gemeldet, nie der ganze Lauf abgebrochen.
- **Die Druckbrücke wird mehrstationig** (Migration 0078): Aufträge
  tragen Art (`label`|`zettel`) und **Ziel** (`labeldrucker`|
  `zetteldrucker`); ein Agent = ein Drucker, Agenten ziehen nur ihre
  Ziele (`DRUCK_ZIELE`), beliebig viele PCs. Damit revidiert sich die
  Packtisch-Entscheidung „Zettel nur per Browser-Druck" vom selben Tag —
  der Betreiber wollte ausdrücklich beide Auftragsarten über die Brücke
  und mehrere Geräte.
- **Der Zettel bekommt eine PDF-Ausgabe** (react-pdf, Barcodes als
  bwip-js-PNG) aus derselben Datenquelle wie die HTML-Druckseite
  (`zettel-daten.ts`) — zwei Ausgaben, eine Wahrheit; der
  Browser-Sammeldruck (`/fertigung/druck?ids=…`) bleibt der Fallback
  ohne konfigurierte Brücke.

Doku: [module/fertigung.md](module/fertigung.md) (Bulk + Drucken),
[module/versand.md](module/versand.md) (Druckbrücke mehrstationig).

## 2026-08-27 — Packtisch: ein Prozessschritt, Harness-Ausnahme, Druckbrücke im Pull-Modell

ANVILs Versandablauf am Packtisch (Zettel scannen → Artikel gegenscannen →
Label → Warenausgang → Shopify mit Tracking) ist als Prozess umgesetzt —
mit drei Entscheidungen:

- **Ein Prozessschritt statt drei.** `packtisch` (Migration 0075, Aktion
  `versand.packtisch_abschliessen`) erledigt Abgleich, Label, Buchung,
  Kartonage und Shop-Rückmeldung in einem Zug; Scannen/Label/Buchen als
  getrennte Schritte hätten nur Klickwege erzeugt, die am Tisch niemand
  geht. Der Schritt trägt KEINEN eigenen `zustand` — `done` bleibt beim
  Schritt „buchen" (je Version ein Schritt je Zustand, der Belegstatus
  bleibt die einzige Wahrheit); der Handweg bleibt als Alternative.
- **Harness-Ausnahme für Aktions-Übergänge.** Der Standort-Wächter der
  Prozesstests verbot Schritten ohne `zustand` jede Bewegung — das hätte
  jeden Mehrschritt-in-einem-Zug-Schritt verboten. Neu: die Bewegung ist
  erlaubt, wenn die Aktion einen `uebergang` deklariert und der neue
  Standort auf einem `nach`-Zustand liegt (tests/prozesse/laufen.ts).
- **Druckbrücke im Pull-Modell.** Die App (Vercel) erreicht den
  LAN-Drucker nie — statt Browser-Druckdialog eine Warteschlange
  (`druckauftraege`, 0077) und ein abhängigkeitsfreier Agent auf dem
  Packtisch-PC (scripts/druck-agent.ts), der per Bearer-Token abholt,
  still druckt und quittiert. Ohne Token gilt der Tab-Fallback; Diagnose
  als Karte auf der Integrationen-Seite.

Doku: [module/versand.md](module/versand.md) (Arbeitsplatz + Druckbrücke),
[module/fertigung.md](module/fertigung.md) (Zettel mit zwei Barcodes),
[prozesse.md](prozesse.md) (Abschnitt „Packtisch").

## 2026-08-27 — Nummernkreis-Reparatur: Backing-Sequenz gehört zur Angleichung

Der Odoo-Import zog die Nummernkreise nur über `sequences.next_number`
hoch — seit Migration 0026 ist die Tabelle aber nur der Startwert, vergeben
wird aus der PG-Sequenz `seq_<code>` (der Trigger synchronisiert nur bei
INSERT). Folge auf der importierten Prod-Instanz: der nächste Auftrag hätte
S00001 gezogen und wäre an der Unique-Constraint gescheitert; lokal ließ
derselbe Zustand die Unit-Tests reihenweise mit Duplikat-Nummern platzen.
Dreifache Schließung nach dem Wächter-Prinzip:

- Migration `0076_nummernkreise_angleichen.sql` stellt die Sequenzen von
  sale/purchase/mo vorwärts-idempotent auf den höchsten vorhandenen Beleg
  (No-Op auf frischen Instanzen, nie rückwärts).
- `phaseAbschluss` des Odoo-Imports setzt ab jetzt beide Seiten
  (`next_number` UND `setval` auf die Sequenz).
- Neuer Daten-TÜV-**Befund** „Nummernkreise vor dem Belegbestand": die
  nächste vergebene Nummer je Kreis muss über dem höchsten Beleg liegen —
  damit fällt diese Fehlerklasse künftig in der Import-Abnahme und im
  nächtlichen Lauf auf, nicht erst beim ersten neuen Beleg.

Doku: [migration-odoo.md](migration-odoo.md).

## 2026-08-25 — KI-Kosten: Prompt-Caching und Größenkappung statt Voll-Preis je Runde

Vier Auswertungen über die frisch importierten Echtdaten kosteten ~30 €:
Die API-Logs zeigten Anfragen, die Runde um Runde wuchsen (bis 110.000
Eingabe-Tokens je Runde), weil der Agent je Runde den kompletten
Systemprompt samt Schema-Doku UND den gesamten Verlauf inklusive aller
bisherigen SQL-Ergebnisse voll bezahlt neu schickte — und ein einziges
breites Abfrageergebnis den Verlauf dauerhaft aufblähte. Maßnahmen
(docs/module/rollen-auswertungen-scanner-ki.md):

- **Prompt-Caching** in `agent.ts` (fester Anker auf dem Systemprompt,
  wandernder auf der letzten Nachricht) sowie auf den Systemprompts von
  Interview und Prozess-Aufnahme — Folgerunden zahlen den Cache-Lesepreis
  (10 %) statt des vollen Eingabepreises.
- **Größenkappung** der SQL-Ergebnisse (`ergebnisFuerModell()`, 30.000
  Zeichen) zusätzlich zur bestehenden 500-Zeilen-Grenze, mit Hinweis ans
  Modell, zu aggregieren.
- Die Modellwahl je KI-Ebene (Auswertungen, Prozess-Entwurf, Interview,
  Datenfrage) ist eine **Betreiber-Einstellung in der App** geworden —
  Einstellungen → „KI-Modelle", Registry-Aktion
  `einstellungen.ki_modelle_setzen`, settings-Schlüssel `ki_modelle`,
  wählbar nur aus einem geprüften Katalog. Env-Variablen bleiben als
  Notausgang für den Betrieb (Reihenfolge: Einstellung → Env → Standard).
  Begründung: Kosten/Qualität je Ebene ist eine Fachentscheidung, die der
  Betreiber ohne Deployment treffen können muss.

## 2026-08-25 — Supabase-Data-API wird stillgelegt

Der Security-Advisor des neuen Prod-Projekts meldete 101 Tabellen
„rls_disabled_in_public": Supabase stellt neben Postgres automatisch eine
öffentliche REST-Schnittstelle (PostgREST) bereit und vergibt
Default-Grants an deren Rollen `anon`/`authenticated` — KRNL nutzt aber
bewusst kein RLS, die Anwendung selbst ist die einzige Zugriffsschicht.
Entscheidung: die Data-API wird **zweifach geschlossen** — im Dashboard
deaktiviert UND per Migration 0074 alle Rechte der API-Rollen entzogen
(versioniert, damit auch der Stichtags-Neuaufbau automatisch dicht ist;
auf Instanzen ohne Supabase-Rollen ein No-Op). Die verbleibenden
Advisor-Warnungen (`function_search_path_mutable`) sind ohne erreichbare
API nicht extern ausnutzbar und bleiben bekannter Zustand.

Abgrenzung Netzwerkzugang: ein „nur per VPN"-Zugang wäre bei Vercel erst
im Enterprise-Tarif nativ (Trusted IPs). Bewusst nicht jetzt; notierte
Alternativen, falls später gewünscht: Cloudflare Access vor einer
eigenen Domain oder Self-Hosting per Docker im Firmennetz. Bis dahin
gilt das Odoo.sh-Modell: öffentliche URL, Zugriff ausschließlich über
den Anwendungs-Login mit starken Passwörtern.

## 2026-08-25 — Prod bekommt ein eigenes Supabase-Projekt; der Import läuft vom eigenen Rechner

Zwei Betriebsentscheidungen aus der Cutover-Vorbereitung
([migration-odoo.md](migration-odoo.md)):

- **Eigenes Supabase-Projekt `krnl-anvil`** (eu-central-1) statt des
  bisherigen Nebenschemas im Projekt einer anderen Anwendung. Grund:
  Backups und Point-in-Time-Restore gelten je Projekt — der
  Rollback-Pfad des Runbooks (Restore bei misslungenem Lauf) hätte die
  fremde Anwendung mit zurückgedreht. Dazu getrennte Ressourcen und
  Zugriffe. Das alte Nebenschema bleibt unangetastet, bis der Umstieg
  stabil ist.
- **Der Import läuft vom eigenen Rechner** (`scripts/odoo-import-lokal.sh`,
  nur Docker nötig): Claude-Cloud-Umgebungen lassen ausgehend nur HTTPS
  über einen Proxy zu, rohe Postgres-Verbindungen sind dort technisch
  gesperrt. Probeläufe in der Session bleiben lokal gegen die
  Session-DB; jeder Lauf gegen Supabase braucht einen Rechner mit
  normalem Netzzugang.

## 2026-08-25 — Odoo-Übernahme Phase 7: Odoo ist die Wahrheit über offene Arbeit

Beim Durchbuchen der offenen Belege (Details in
[migration-odoo.md](migration-odoo.md)) erzeugt `confirm_sales_order` je
MTO-Zeile automatisch einen Fertigungsauftrag — nach 77 bestätigten
Aufträgen standen 77 offene MOs im System, Odoo kannte aber nur 12: der
Rest war dort längst ab Lager bedient oder anders erledigt. Entscheidung:
**Odoo ist die Wahrheit über offene Arbeit.** Die auto-erzeugten MOs werden
über den Verkaufsauftrags-Bezug mit den 12 echten offenen Odoo-MOs
verknüpft (Odoo-Nummer in der Notiz); überzählige storniert der Importer
per `mo_cancel` mit Begründungs-Notiz — nicht löschen, der Beleg bleibt
nachvollziehbar. Zweite Konsequenz derselben Probe: der finale Lauf ist
**immer ein kompletter Neulauf auf leergeräumter Prod** — Bestand und
Bewertung sind nur im Leerzustand exakt reproduzierbar, ein Delta-Lauf
über bereits durchgebuchte offene Belege hätte keine saubere Semantik.

## 2026-08-25 — Odoo-Datenübernahme: Wartungsskript, flacher Historien-Schnitt, eigener Mapping-Anker

ANVIL zieht mit ALLEN Daten von Odoo 18 (Odoo.sh) nach KRNL um — Odoo läuft
bis zum Stichtag weiter, der Import ist deshalb wiederholbar gebaut
(Probeläufe lokal, finaler Lauf = frischer Dump auf die leergeräumte
Prod-Instanz). Die Grundsatzentscheidungen, Details in
[migration-odoo.md](migration-odoo.md):

- **Wartungsskript, keine Registry-Aktion.** `scripts/odoo-import.ts` läuft
  vor dem Betrieb gegen die Wartungsverbindung — wie seed/reset, deren
  Direkt-SQL der etablierte Präzedenzfall ist. Niemand klickt „Odoo
  importieren" in der Oberfläche; die Abnahme-Instanz ist der Daten-TÜV
  (Ledger-Invarianten), nicht der Torwächter.
- **Flacher Schnitt für die Historie.** Abgeschlossene Belege werden im
  Endzustand eingefügt (inkl. selbst gesetzter Rückschreibefelder und
  Original-Belegnummern), OHNE Pickings/Moves — Präzedenzfall ist die
  Shopify-Erstübernahme. Offene Belege dagegen laufen als Entwurf durch
  die echten Buchungsfunktionen, damit Reservierungen und Folgebelege
  entstehen. Bestand über `inventory_apply()`, Bewertung über
  `valuation_initialize()`; `stock_quants`/`stock_valuation_layers`
  schreibt der Importer nie direkt. Die Eröffnungs-Wertschichten tragen
  ehrlich das Importdatum — nicht rückdatiert.
- **Mapping-Anker `odoo_verweise`** (0073) statt `zusatz->>'odoo_id'`:
  den zusatz-Sack gibt es nur an vier Tabellen, und nur eine echte Tabelle
  liefert den Unique-Constraint für Upsert-Idempotenz und Delta-Joins.
  Primärschlüssel ist der natürliche Odoo-Schlüssel (tabelle, id) — die
  Tabelle IST die Übersetzung, ein uuid-Kunstschlüssel hätte keinen
  Nutzen. Shopify-IDs (aus Odoo-Studio-Feldern) gehen zusätzlich als GIDs
  in die dedizierten Spalten, damit der Shopify-Sync Bestandsdaten
  wiedererkennt statt Duplikate anzulegen.
- **Bewusste Verzichte:** Produktbilder/Anhänge (kein Zielmodell, Shopify
  bleibt Bildquelle), 935 automatische Journalbuchungen und die eine
  Ausgangsrechnung (kein Zielmodell), Benutzerkonten (manuell),
  historische Arbeitsgänge/Ausschussbuchungen, das Studio-Alert-Log.
  Odoos mehrstufige Lagerorte (Input/Output/Packing) werden auf
  `WH/Stock` konsolidiert — sie sind Routen-Artefakte, KRNL ist einstufig.

## 2026-08-23 — Feldpflege gehört in die Oberfläche, nicht nur in die KI

Eigene Felder waren nur über `prozess_entwerfen` (kompletter Entwurf) oder
gar nicht pflegbar: `einstellungen.feld_anlegen` hatte kein `ki`-Flag, kein
Formular, und sein formdata-Pfad war doppelt kaputt (schritte fehlten,
`[] || undefined` ist immer das leere Array). Entschieden:

- **Feld-Editor auf /prozesse/&lt;code&gt;** (Karte „Eigene Felder", nur
  Admin, nur Modell-Prozesse): Entfernen je Zeile plus Upsert-Formular mit
  Schritt-Checkboxen — die naheliegendste Stelle, denn dort wird auch
  abgenommen, WAS erfasst wird. `feld_anlegen` ist jetzt `ki: true`, damit
  „trag noch ein Feld Liefertermin nach" auch im Werkstatt-Chat geht.
- **Werkstatt-Vorschau zeigt die halbe Maske**: `?code=` rendert neben dem
  Diagramm die echte `MaskenVorschau` des Entwurfs (Versions-ID!) und die
  Feldliste — 0 Felder sind dort ein sichtbarer Hinweis, keine stille Lücke.
- **Editor-Vertrag statt Spezialformular**: Der generische Vorschlags-Editor
  zeigt Arrays/Objekte als Komma-/JSON-Strings (editierbar statt
  „[object Object]") und `felder[]` per Zeilen-Vorlage auch, wenn die KI
  sie wegließ; `normalisiereEntwurf` verwandelt die Strings beim Absenden
  zurück (pur, clientfähig — die harte Validierung bleibt beim Torwächter).
  Wächter: tests/entwurf-normalisieren.test.ts.

## 2026-08-23 — Onboarding-Interview als eigene schlanke KI-Route, nicht als Chat-Agent

Die vier starren Onboarding-Fragen (Auslöser, Schritte, Zuständigkeiten,
Ausnahmen) erhoben nie Felder und ließen nichts nachfragen — die Erhebung
war der Engpass des ganzen „Prozess rein, Maske raus"-Versprechens. Ersetzt
durch ein **echtes Interview**: `interviewRunde` (ki/interview.ts) erzwingt
je Runde das Werkzeug `naechste_frage {frage, optionen, fertig}` — EINE
Frage, 2–4 anklickbare Kurzantworten (Chips), spätestens nach 10 Runden
Schluss. Route `/api/aufnahme/interview` (nurAdmin-Schwelle wie
prozess_entwerfen).

Bewusst NICHT der Chat-Agent der Werkstatt: der hätte im Onboarding die
falsche Werkzeugfläche (sql_abfrage, diagramm, aktion_vorschlagen) und die
Latenz einer Agenten-Schleife. Der Abschluss bleibt deterministisch — die
gesammelten Runden gehen unverändert an dieselbe Strukturierung wie das
Sprach-Interview (`aufnahmeStrukturieren` → `prozess_entwerfen` im
Torwächter); das Interview selbst entwirft nichts.

Dazu repariert: Die **Korrekturrunde** aus Schritt 04 war eine Sackgasse
(kein Eingabefeld) und hätte Duplikat-Prozesse erzeugt. Jetzt expliziter
Korrektur-Zustand im Wizard, „Ergänzen (z. B. Felder)" auch ohne markierte
Schritte, und `/api/aufnahme` nimmt ein optionales `code` —
`aufnahmeStrukturieren(…, bestehenderCode)` reicht den Entwurf unter GENAU
diesem Code neu ein: Version n+1 statt Duplikat. In der Abnahme (Schritt 04)
steht die **echte Maskenvorschau** (`MaskenVorschau`, derselbe Renderer wie
im Betrieb; `startAngebot` nimmt dafür die Entwurfs-Versions-ID, denn der
Entwurf ist nicht aktiv) — abgenommen wird ab jetzt Diagramm UND Maske.

## 2026-08-23 — Standards vorschlagen statt abfragen (Revision von „erfinde nichts")

Die Regel „erfinde nichts, was im Gespräch nicht vorkam" (Prozess-Aufnahme,
seit 08/2026) ist an der Wirklichkeit gescheitert: Kein Kunde diktiert, dass
eine Eingangsrechnung eine Rechnungsnummer braucht — das muss das System
wissen. Ergebnis der alten Regel waren Prozesse ohne ein einziges Feld.

Revidiert zu **„Vorschlagen statt Weglassen"**, mit klarer Grenze:

- **Standard-Bausteine** (`STANDARD_BAUSTEINE` in ki/wissen.ts): sechs
  branchenübliche Prozesstypen mit Schritten UND Feldern (Anfrage/Angebot,
  Eingangsrechnung, Reklamation, Bewerbung, Wareneingang mit Prüfung,
  Vier-Augen-Freigabe). Sie sind ANKER, keine geschlossene Liste: für
  unbekannte Typen (Aufmaß, Baustellenbericht — was ein Handwerker eben
  erzählt) leitet die KI nach demselben Muster ab.
- **Felder** dürfen aus dem Branchenwissen ergänzt werden (als Vorschlag,
  gestrichen wird bei der Abnahme); **Schritte** werden weiterhin nicht frei
  erfunden. Was der Kunde ausdrücklich sagt, hat immer Vorrang.
- Eingeflossen in alle drei Erhebungswege: aufnahmeSystem (Strukturierung),
  werkstattSystemZusatz (Chat) und — im 2000-Zeichen-Budget — ein
  DATEN-Absatz in den Realtime-Interview-Instructions.
- **Rückkanal für die häufigste Lücke**: liefert die Strukturierung 0 Felder
  bei substanziellem Transkript, fragt sie einmal nach; die zweite
  Einreichung wird akzeptiert (manche Abläufe erfassen wirklich nichts).

Wächter: tests/wissen.test.ts erzwingt ≥6 Bausteine mit je ≥3 Feldern,
technischen Namen, Listen-Feld — und wörtlich das Nutzer-Kriterium:
eingangsrechnung enthält rechnungsnummer UND rechnungsdatum als Pflicht.

## 2026-08-23 — Der stille Bastelweg ist zu: Modell- und Verkettbarkeits-Wächter

Nach der Verkettung (0072) blieb ein stiller Weg offen: Fremde Beleg-Aktionen
ließen sich in Prozessschritte eintragen und mit beliebigen Beleg-IDs
aufrufen — der Fehler zeigte sich erst zur Laufzeit, unverständlich oder gar
nicht. Drei Wächter schließen ihn:

1. **Torwächter-Modellprüfung**: Bei beleggebundenen Aktionen wird die
   recordId gegen die Tabelle des Aktionsmodells geprüft
   (`beleg_existiert`, ein PK-Exists). Modelle ohne prozess_modelle-Eintrag
   sind nicht prüfbar und werden bewusst durchgelassen.
2. **Fremdmodell-Wächter im Entwurf**: Ein art='aktion'-Schritt, dessen
   Beleg-Aktion auf ein anderes Modell zeigt als der Prozess, wird
   abgelehnt — fremde Belegaktionen gehören in einen Teilprozess.
   Geschlossene Ausnahmen-Liste `FREMDMODELL_AUSNAHMEN` (heute leer).
3. **Verkettbarkeits-Wächter im Entwurf** (TS-Spiegel der SQL-Prüfung aus
   0072): beleglose Eltern/Kinder und Kindtabellen ohne origin-/Link-Spalte
   scheitern schon in der Entwurfsrunde — dort, wo die KI nachbessern kann.
   Dazu verallgemeinert: JEDE zustandsführende Vorgangs-Aktion braucht einen
   zustand (nicht mehr nur vorgang.anlegen), und zustand ≙ params.state.

Wächter: tests/prozesse/prozesse.test.ts (falsches Modell am Torwächter,
Fremdaktion, belegloser Teilprozess, fehlender/widersprüchlicher zustand).

## 2026-08-23 — Verkettung über die Herkunft am Kind, nicht über einen zweiten Verweis

Der Pilot brachte seinen Angebots-Vorgang bis „Vertrag abgeschlossen" — und das
war buchstäblich das Ende: ein Textzustand, aus dem nichts folgt. Die
Teilprozess-Mechanik (0049) findet Kindbelege über origin-Spalten oder eine
Link-Spalte; beides fehlte an `sales_orders` und `vorgaenge`. Ein
Teilprozess-Schritt auf einen unverkettbaren Beleg ließ sich trotzdem klaglos
aktivieren und fiel erst als SQL-Fehler im Panel des Kunden um.

Entschieden (Migration 0072):

- **origin_model/origin_id/origin_label an `sales_orders` UND `vorgaenge`**
  (Muster stock_pickings). Die Herkunft am KIND ist die eine Wahrheit; der
  Rückblick vom Vorgang auf „seinen" Auftrag ist ein indizierter Select —
  bewusst keine Spiegel-Spalte (zweite Wahrheit, Sync-Pflicht). Mit origin an
  `vorgaenge` sind auch Vorgang↔Vorgang und Fachbeleg↔Vorgang verkettbar —
  jeder künftige Laufzeit-Prozess folgt demselben Muster, ohne Migration.
- **Höchstens EIN Auftrag je Vorgang**, hart per partiellem Unique-Index —
  `vorgang.auftrag_anlegen` ist damit idempotent (zweiter Klick verlinkt).
- **`vorgang.auftrag_anlegen`** (Vorbild repair_create_quotation): legt den
  Verkaufsauftrag mit Herkunft an (Kunde vom Vorgang, Titel als
  Kundenreferenz, Lieferadresse vorbelegt), schaltet den Vorgang auf den
  Zielzustand aus den Schritt-params — der Belegstatus bleibt die einzige
  Zustandswahrheit. Ohne Kunden: verständlicher Fehler mit dem Weg dorthin.
- **`prozess_version_aktivieren` prüft Verkettbarkeit**: ein
  Teilprozess-Schritt, dessen Kindbeleg nicht am Elternbeleg hängen KANN
  (keine origin-Spalten, keine teilprozess_link-Spalte, beleglos), wird beim
  Aktivieren abgelehnt — mit einem Satz, der sagt, was fehlt.
- **Muster-Kette am `anfrage`-Seed** (Version 2): angeboten → Auftrag
  anlegen (gewonnen) → Teilprozess „verkauf" → Ende; daneben „Kein Auftrag"
  (verloren). Da der Verkauf seit 0064 den Versand als Teilprozess führt,
  steht Angebot → Auftrag → Lieferung in EINEM Diagramm. `prozesse.aktiv`
  bleibt unangetastet — wo die Anfrage aus ist, bleibt sie aus.
- Gratis dazu: `prozess_beleg_daten` reichert den Auftrag jetzt um
  `herkunft_*` an — Verkaufs-Bedingungen können auf `herkunft_zusatz.<feld>`
  des Angebots schauen.

Folgeeffekt, bewusst: Pakete ziehen die Anfrage-Kette jetzt transitiv mit
(werkstatt-Paket aktiviert verkauf + Versand) — ein aktiver Prozess
referenziert nie einen abgeschalteten.

Wächter: anfrage-Fixture spielt die Kette end-to-end (origin, Kundenreferenz,
teilprozess_stand, Unique-Index); tests/prozesse/prozesse.test.ts
(Kunde-Pflicht, weiche Idempotenz). Dokumentiert in
[prozesse.md](prozesse.md), [datenmodell.md](datenmodell.md).

## 2026-08-23 — Die Vorgangsseite ist eine Maske, der Ablaufplan ist Kontext

Befund aus dem Pilotbetrieb: Die Detailseite eines Vorgangs bestand aus einem
280–560 px hohen Diagramm und einer read-only-Liste der eigenen Felder. Nichts
war editierbar — Titel, Kunde und zusatz-Werte waren nach dem Anlegen
eingefroren (kein `vorgang.kopf_aendern`; `status_setzen` verlangt zwingend
einen Zustand), Schrittformulare zeigten Ist-Werte nicht, und die Seite lag
mit `requireArea('verkauf')` hinter der falschen Schranke. Für einen
LAUFENDEN Beleg ist der Ablaufplan aber Kontext, nicht Inhalt.

Entschieden (Kanon der Fachbeleg-Seiten, Muster verkauf/[id]):

- **`vorgang.kopf_aendern`** (bindung beleg, prozessfrei): Titel, Kunde und
  eigene Felder ändern — ohne Zustandswechsel, auch im Endzustand. zusatz
  wird gemerged; ein geleertes Feld löscht seinen Wert; die Ausführung
  koerziert Formstrings typgerecht (nummer/schalter), sonst verglichen
  Bedingungen später Text.
- **Details-Karte** mit echtem Formular (Ist-Werte als defaultValue),
  „Als Nächstes möglich" als eigene Arbeitskarte, das Diagramm eingeklappt
  ans Seitenende (`<details>`, ProzessPanel-Prop `nurDiagramm`).
- **Ist-Vorbelegung überall**: `naechsteAngebote` setzt die zusatz-Ist-Werte
  als `vorgabe` an die Schrittfelder — niemand erfasst mehr blind gegen einen
  unsichtbaren Bestand. Wirkt auf allen Panel-Seiten.
- **Ein Feld-Renderer**: `components/feld-eingabe.tsx` (ohne 'use client',
  unkontrollierte Eingaben) bedient Schrittformulare und Details-Karte —
  eine Darstellung je Feldtyp statt zwei Dialekte.
- Erfolgsmeldungen der Schrittformulare tragen jetzt den Ergebnis-Link
  („Öffnen →") statt ihn auf Belegseiten zu verwerfen.

Umgesetzt in registry/vorgang{,-ausfuehren}.ts, (erp)/vorgaenge/[id],
components/feld-eingabe.tsx, prozess-aktionen.tsx, prozess-panel.tsx,
prozesse/angebote.ts. Wächter: tests/prozesse/prozesse.test.ts
(kopf_aendern merged/koerziert/lehnt Unlesbares ab).

## 2026-08-22 — Eigene Felder gehören zum Prozess, und der Entwurf bringt sie mit

Prozesse zur Laufzeit in Formulare zu verwandeln ist der Kern von KRNL: Der
Kunde beschreibt seinen Ablauf, daraus entsteht die Oberfläche. Bei den
Schritten war das eingelöst — bei den Daten nicht, und Daten sind die halbe
Maske.

Zwei Fehler in der bisherigen Architektur:

1. **Felder hingen am MODELL.** Alle Laufzeit-Prozesse teilen sich das Modell
   `vorgang`, sahen also zwangsläufig dieselben Felder; und `unique (modell,
   name)` verbot zwei Abläufen dasselbe Feld.
2. **Der Entwurf kannte keine Felder.** Sie entstanden nur über einen eigenen
   Handgriff (`einstellungen.feld_anlegen`) — eine Stelle, die ein Kunde nie
   findet. Wer seinen Prozess aufnahm, bekam eine Maske, in der er außer
   einem Titel nichts eintragen konnte.

Entschieden, per Architektur statt per Code:

- `feld_definitionen` bekommt `prozess_code` (null = modellweit, wie bisher)
  und `schritte text[]` (leer = überall). Eindeutigkeit jetzt über
  `(modell, coalesce(prozess_code,''), name)`.
- `einstellungen.prozess_entwerfen` nimmt `felder[]` entgegen — Schritte,
  Übergänge und Felder sind EIN Entwurf. Aufnahme und Werkstatt liefern sie
  mit; die Wissensbasis führt die Leitfrage „Was tragen Sie in diesem Schritt
  ein?".
- Felder hängen am PROZESS, nicht an der Version: sie sind Datenstruktur, die
  erfassten Werte stehen im `zusatz` und überleben Versionswechsel. Eine neue
  Version, die ein Feld nicht mehr nennt, LÖSCHT es nicht — sonst verlöre die
  Liste rückwirkend ihre Spalten. Aufräumen ist ein eigener Schritt
  (Expand-Contract).
- Das Startformular eines Laufzeit-Prozesses ist ab jetzt die generierte
  Maske des Anlage-Schritts, nicht ein handgebautes Formular. Sonst fiele
  „beim Anlegen erfasse ich X" genau dort unter den Tisch.

Nicht gewählt: Felder an der Version zu führen. Das wäre sauberer im Modell
und falsch in der Sache — ein Versionswechsel ist eine Ablaufänderung, keine
Datenmigration.

Umgesetzt in Migration 0071, `registry/einstellungen{,-ausfuehren}.ts`,
`prozesse/angebote.ts` (neu: `startAngebot`), `(erp)/vorgaenge/prozess/[code]`,
`(erp)/prozesse/[code]`, `einrichtung/`, `ki/wissen.ts`,
`ki/prozess-aufnahme.ts`. Wächter: tests/prozesse/prozesse.test.ts.
Dokumentiert in [prozesse.md](prozesse.md) („Der Entwurf bringt die Felder
mit").

## 2026-08-22 — Ein Test ohne Datenbank bekommt auch keine

Der CI-Hänger der Prozessläufe ist gefunden: `tests/prozesse/fakes.test.ts`
prüft nur die Fake-Weichen von Shopify und DHL — die Client-Module
protokollieren aber JEDEN Aufruf über `logTransaction`, auch im Fake-Modus.
Das Protokoll schluckt seine Fehler (fire-and-forget, aus gutem Grund), also
fiel nie auf, dass dieser Test bei gesetzter `DATABASE_URL` eine echte
Verbindung zur BASIS-Datenbank aufbaut und dort `api_transactions`-Zeilen
hinterlässt.

Zwei Folgen:

- Der Test verschmutzt eine fremde Datenbank — in der CI die frisch
  migrierte `erp`, im Staging-Lauf die Staging-Datenbank.
- Der Verbindungspool (ohne `idle_timeout`) hält den Testprozess offen.
  node:test wartet bei `--test-concurrency=1` auf dessen Ende: Datei 1 grün,
  danach fünf Minuten Stille bis zum Zeitlimit.

Lokal war beides unsichtbar, weil diese Datei `scripts/env.ts` nicht lädt —
`DATABASE_URL` steht hier in `.env.local`, in der CI in der Umgebung. Genau
dieser Unterschied hat drei Runden Ursachensuche gekostet.

Entschieden: **Ein Test, der keine Datenbank braucht, bekommt auch keine** —
`fakes.test.ts` löscht `DATABASE_URL` vor den Importen, statt darauf zu
hoffen, dass keine gesetzt ist. Dazu ein Wächter im `after()`: bleibt ein
TCP-Handle offen, wird der Test rot statt stumm.

Nicht gewählt: `idle_timeout` im Produktions-Client. Das hätte den Hänger
beseitigt und den eigentlichen Fehler (Test schreibt in fremde Datenbank)
verdeckt.

Dazu `tests/prozesse/spur.ts`: die Fortschrittsspur ist aus dem Harness
herausgezogen, läuft ab dem ersten Import jeder Testdatei und trägt einen
unref()-Wachhund, der alle 10 Sekunden `getActiveResourcesInfo()` mitschreibt.
Er hat den Fehler benannt (`TCPSocketWrap, Timeout`) — und ist ab jetzt die
Standardantwort auf „hängt", statt der nächsten Rateschleife.

## 2026-08-22 — Ein Laufzeit-Prozess bekommt eigenen Menüpunkt und eigene Liste

Bis hierher erzeugte ein aufgenommener Prozess nur die MASKE. Die Navigation
war eine Projektion der aktiven Prozesse — aber nur der einprogrammierten;
jeder selbst gebaute Ablauf landete im Sammelbecken `/vorgaenge`. Das ist die
halbe Zusage: Wer seinen Prozess selbst aufnimmt, erwartet ihn auch im Menü.

Entschieden:

- Der Menüpunkt hängt **im Bereich des Prozesses** (Verkauf, Personal, …),
  nicht in einer Sonderschublade „Meine Abläufe". Dort sucht ein Kaufmann
  ihn. Nur Bereiche ohne eigene Gruppe sammeln sich unter „Abläufe".
- Die Liste `/vorgaenge/prozess/[code]` baut sich aus dem Prozess: Zustände
  aus der aktiven Version als Filter, Zusatzspalten aus `feld_definitionen`
  (`sichtbar_in` enthält `'liste'`, sonst die ersten vier Formularfelder).
  Kein Zähler am Menüpunkt — ein Vorgang hat keinen Erledigt-Zustand, die
  Zahl würde nur wachsen.
- `vorgang.anlegen` braucht ab jetzt einen `zustand` (den Einstiegszustand).
  Ohne ihn startete der Vorgang auf dem Notnagel `neu` — außerhalb des
  eigenen Diagramms; genau so entstand der erste Kundenprozess.

Umgesetzt in `src/app/(erp)/layout.tsx`,
`src/app/(erp)/vorgaenge/prozess/[code]/page.tsx`, `src/modules/befehle.ts`
und `einstellungen.prozess_entwerfen`. Wächter: tests/navigation.test.ts,
tests/prozesse/prozesse.test.ts. Dokumentiert in
[prozesse.md](prozesse.md) („On-demand-Oberfläche").

## 2026-08-21 — jsonb schreibt man über den Treiber, nicht über JSON.stringify

Befund aus dem Pilotbetrieb, gefunden an einem 404 auf einer Vorgangsseite:
Jeder von der KI entworfene Prozess hatte seine jsonb-Felder **doppelt
verpackt**. Gespeichert war ein JSON-STRING (`"{\"prozess_code\":\"x\"}"`)
statt eines Objekts. Ursache war die Schreibweise
`${JSON.stringify(wert)}::jsonb` in `einstellungen.prozess_entwerfen` — der
Treiber verpackt einen bereits serialisierten String noch einmal.

Der Fehler war doppelt unsichtbar: Er entsteht nur auf dem Entwurfsweg (die
Migrationen schreiben ihr JSON direkt in SQL), und er fällt erst auf, wenn
jemand das Feld BENUTZT:

- `params` als String ließ die Vorgangsmaske auf einen TypeError laufen
  („Cannot use 'in' operator") — die Detailseite eines Vorgangs war nicht
  erreichbar.
- `bedingung` als String bekam `bedingung_pruefen` nie als Bedingung zu
  fassen — die XOR-Zweige aller KI-entworfenen Prozesse griffen nicht.
  Das betraf auch den Verkaufsentwurf aus BUG/00015.

Drei Ebenen, damit das nicht wiederkommt:

1. **Code**: jsonb-Parameter gehen über `sql.json(…)` bzw. `t.json(…)`.
   `JSON.stringify(…)::jsonb` ist in diesem Repo ein Fehler, kein Stil.
2. **Datenbank**: Migration 0070 repariert den Bestand (`#>> '{}'` und
   zurück-casten) und schreibt die Felder per CHECK-Constraint als Objekt
   fest. Eine Fehlkodierung scheitert jetzt beim SCHREIBEN, nicht erst beim
   Benutzen.
3. **Test**: tests/prozesse/prozesse.test.ts prüft nach einem echten
   Entwurf, dass `jsonb_typeof(params) = 'object'` ist UND dass der Inhalt
   lesbar zurückkommt. Gegenprobe gemacht: mit der alten Schreibweise wird
   der Test rot.

## 2026-08-21 — Gefahrenzone in zwei Stufen: Betriebsdaten und Werkszustand

Bisher gab es genau einen Knopf, „alle Daten löschen (Neustart)". Er tut das
auch — aber nur für BETRIEBSdaten. Konfiguration, Konten, Firmendaten und vor
allem das ganze Prozessmodell bleiben stehen. Das ist für den ursprünglichen
Zweck richtig (Beispieldaten vor dem echten Betrieb entfernen), heißt aber
nicht, was der Knopf verspricht.

Für den Pilotbetrieb fehlte die Stufe darüber: Wer eine Woche lang Prozesse
ausprobiert hat, sitzt sonst auf vier Versionen des Verkaufsprozesses, einer
halb umgestellten Navigation und einer Ersteinrichtung, die nie wiederkommt.

Zwei Stufen, beide über die Registry (der bisherige Knopf war eine der
UI-Umgehungen aus dem Code Review — die Liste schrumpft um einen weiteren
Eintrag), beide mit Tippbestätigung, **beide bewusst ohne KI-Freigabe**:

- **Stufe 1 `einstellungen.betriebsdaten_loeschen`** — wie gehabt: Belege,
  Produkte, Partner, Bestände, Buchungen, Protokolle; Nummernkreise auf 1.
- **Stufe 2 `einstellungen.werkszustand`** — zusätzlich alles, was diese
  Instanz zu DIESER Instanz gemacht hat: selbst gebaute Prozessversionen und
  Entwürfe (der Auslieferungsstand aus den Migrationen bleibt), eigene
  Felder, Laufzeit-Abschaltungen, die Paketwahl, alle Konten außer dem
  ausführenden, die Firmendaten. Der settings-Schlüssel `einrichtung` fällt —
  die Ersteinrichtung startet danach wieder von vorn.

Bewusst NICHT angefasst: technische Konfiguration (DHL-Absender,
Freigabe-Limits, Finanz-Quoten, Kartonagen, Versandregeln), Lagerorte,
Einheiten, Steuern, Zahlungsbedingungen. Das ist Einrichtung des Betreibers,
kein Datenbestand — und Zugangsdaten stehen ohnehin in Umgebungsvariablen.

Das ausführende Konto überlebt Stufe 2 zwingend (die Funktion prüft, dass es
existiert und Administrator ist). Ohne ein bleibendes Konto wäre die Instanz
nach dem Reset für niemanden mehr erreichbar.

Nebenbefund und mitbehoben: **Registrierungen** von der öffentlichen
Startseite fielen bei Stufe 1 stillschweigend mit. Sie sind kein
Betriebsdatum der Firma, sondern der Vertriebseingang des Betreibers, und es
gibt keine zweite Quelle. Sie stehen jetzt auf der Erhalten-Liste — in beiden
Stufen.

## 2026-08-21 — Strukturregeln gelten schon beim Entwurf, nicht erst beim Schalten

Aus dem Pilotbetrieb (BUG/00015): Der Kunde ließ den Verkaufsprozess von der
KI umbauen. Sie baute einen XOR-Schritt „Fertigung nötig?" mit ZWEI
bedingungslosen Kanten. Der Entwurf entstand klaglos — und ließ sich danach
nie aktivieren, weil `prozess_version_aktivieren` genau das ablehnt
(höchstens eine Default-Kante). Der Fehler kam also an der Stelle, an der
niemand mehr etwas ändern konnte.

Bisher war das Absicht: „die harte Validierung sitzt im Aktivieren". Diese
Entscheidung wird revidiert. **Ein Entwurf, der nicht aktivierbar ist, ist
kein Entwurf — er ist eine Falle.** Die drei Strukturregeln (XOR-Default,
Erreichbarkeit, Azyklik) laufen jetzt schon in
`einstellungen.prozess_entwerfen`, mit denselben Sätzen. Das trifft vor allem
die KI: `aufnahmeStrukturieren` darf dreimal nachbessern — bekommt sie den
Fehler sofort, korrigiert sie ihn in derselben Runde.

Die Regeln liegen als PURES Modul `prozesse/entwurf-pruefen.ts` (kein
Datenbank-Import) und sind einzeln getestet. In SQL bleiben sie unverändert
stehen: **die Datenbank ist die letzte Instanz**, nicht die zweite Meinung —
Entwürfe können auch per Migration oder Handarbeit entstehen. Der
Prozesstest prüft jetzt beide Ebenen.

Zusätzlich: Die Beschreibung von `prozess_entwerfen` sagte „Verzweigungen
sind mehrere ausgehende Übergänge, **optional mit bedingung**" — das lud den
Fehler geradezu ein. Sie benennt die Regel jetzt ausdrücklich.

Und die Bedingung ließ sich für diesen Zweig gar nicht formulieren:
`prozess_beleg_daten` liefert für einen Verkaufsauftrag nur dessen Spalten,
ob eine Position gefertigt werden muss steht aber in den Positionen.
Migration 0068 ergänzt zwei abgeleitete Felder — `fertigung_noetig`
(fertigbare Position vorhanden) und `fertigung_automatisch` (entsteht bei
der Bestätigung wirklich ein Auftrag).

## 2026-08-21 — Kontakte: Vor- und Nachname sind Bestandteile, `name` bleibt die Wahrheit

BUG/00013: Kontakte hatten genau ein Namensfeld. Für Personen ist das zu
wenig — Anrede, Sortierung und der Shop (der first_name/last_name liefert)
brauchen die Teile getrennt. Migration 0068 ergänzt `vorname`/`nachname`;
`name` bleibt der Anzeigename und die eine Wahrheit für Belege, bei Personen
zusammengesetzt aus den Teilen.

Bestandsdaten werden NICHT geraten: „Müller GmbH & Co. KG" oder „Dr. Anna
von Weiz" lassen sich nicht verlässlich zerlegen. Wer die Teile braucht,
pflegt sie beim nächsten Anfassen nach.

Im selben Zug (BUG/00012): `kontakte.partner_anlegen` ist jetzt eine
Registry-Aktion — die Kontaktanlage war eine der UI-Umgehungen aus dem Code
Review, die Liste schrumpft um einen Eintrag. Und weil am Telefon der Kunde
oft neu ist, gibt es `verkauf.auftrag_fuer_neuen_kunden`: Kontakt und
Angebot in einer Aktion, eine Torwächter-Prüfung, ein Protokolleintrag.
Bewusst als alternativer Einstieg in denselben Prozessschritt „anlegen"
(prozessfrei, weil der Beleg in genau demselben Zustand landet) statt als
zweiter Startzweig im Diagramm.

## 2026-08-21 — „Keine Fertigung nötig" darf nicht behauptet werden

BUG/00014: Ein Verkaufsauftrag mit einem Produkt, das eine Stückliste hat,
erzeugte keinen Fertigungsauftrag — und das System schrieb dazu „Keine
Fertigung nötig." Das war schlicht falsch: die Automatik verlangt
`route_manufacture` UND `route_mto` UND eine auflösbare Stückliste; am
Produkt fehlten die Routen.

Neu ist `sales_order_fertigungslage(order)`: sie nennt die Positionen, die
fertigbar wären, mit dem Grund, warum kein Auftrag entsteht („Route ‚auf
Bestellung fertigen' ist am Produkt nicht gesetzt"). Der Auftrag zeigt das
statt der Behauptung.

Die eigentliche Ursache im Pilotbestand war zusätzlich ein DOPPELTES Produkt
gleichen Namens — eines mit Stückliste und Fertigungsroute, eines ohne; im
Auftrag stand das ohne. Das ist ein Datenbefund, kein Codefehler, und bleibt
Sache des Betriebs.

## 2026-08-21 — Registrierung: ein einziger Schreibweg ohne Sitzung

Die Startseite bekommt ein Anmeldeformular („Erzählt uns euren Ablauf").
Damit entsteht die erste Stelle im System, an der **ohne angemeldeten
Nutzer** geschrieben wird — ein Bruch mit der Regel „jede Schreiboperation
läuft über den Torwächter" (AGENTS.md). Der Bruch ist unvermeidbar: der
Torwächter setzt Rolle und Nutzer voraus, ein Interessent hat beides nicht.

Entschieden: **eine** solche Stelle, so eng wie möglich, und keine zweite.
Konkret `POST /api/registrierung` → Tabelle `registrierungen`
(Migration 0066), ohne Verknüpfung zu Belegen und ohne Nebenwirkung.
Geschützt durch serverseitige Prüfung nach denselben Regeln wie im Formular
(eine Quelle: `modules/shared/registrierung.ts`), Längengrenzen je Feld,
Honigtopf gegen Bots, Drosselung von 5 Eingängen je 10 Minuten und einen
Eintrag im Audit-Log. Die IP wird **nicht im Klartext** gespeichert, nur ein
mit `SESSION_SECRET` gesalzener Hash, ausschließlich zur Drosselung.

Alles, was danach mit einem Eingang passiert, läuft wieder über die Registry
(`einstellungen.registrierung_status`, nurAdmin, beleggebunden) und ist damit
protokolliert. Arbeitsliste: /einstellungen/registrierungen.

Verworfen: das Formular als Server Action zu bauen (hätte die Umgehung
unsichtbar in `UI_UMGEHUNGEN` versteckt, statt sie als bewusste Ausnahme zu
benennen) und der Fallback des Design-Prototyps, bei Serverfehlern einen
**simulierten Erfolg** anzuzeigen — wer nichts absetzen kann, muss das
sehen, sonst wartet er auf einen Rückruf, den es nie gab.

Umgesetzt: src/app/api/registrierung/route.ts, src/app/start/registrierung.tsx,
src/modules/shared/registrierung.ts, Migration 0066,
src/app/(erp)/einstellungen/registrierungen/, tests/registrierung.test.ts.
Doku: [website.md](website.md).

## 2026-08-21 — Onboarding als fünf Schritte, mit protokollierter Abnahme

Der Einrichtungs-Assistent wird nach dem Design-Handoff auf eine
Fünf-Schritt-Strecke umgebaut: Instanz → Team → Aufnehmen → Zeichnen →
Läuft. Grund ist nicht die Optik, sondern die **Deckungsgleichheit mit dem
Verkaufsversprechen**: Die Startseite verspricht Aufnehmen, Zeichnen, Läuft —
also muss das Produkt genau das liefern, in derselben Reihenfolge und
Sprache. Ein Onboarding, das stattdessen Stammdatenmasken abfragt, macht
die Startseite zur Behauptung.

Drei Festlegungen dabei:

1. **Schritt 03 nutzt dieselbe Strukturierung wie das Sprach-Interview**
   (`aufnahmeStrukturieren`), nur mit getippten Antworten. Kein zweiter
   Aufnahmeweg, keine zweite Prompt-Quelle — die Route `/api/aufnahme` reicht
   nur das Transkript durch und endet in `einstellungen.prozess_entwerfen`,
   also IM Torwächter.
2. **Schritt 04 zeigt das echte Diagramm** (`versionDiagramm` +
   `ProzessFlow`), nicht eine hübschere Nachbildung. Was der Kunde abnimmt,
   ist exakt das, was er später unter /prozesse sieht. Markierte Schritte
   führen in eine Korrekturrunde zurück nach 03 und erzeugen die nächste
   Version desselben Prozesscodes.
3. **Die Abnahme ist ein Beleg.** Migration 0067 ergänzt
   `prozess_versionen` um `abnahme_am/_durch/_notiz`;
   `einstellungen.prozess_abnahme` schreibt sie. Festgemacht an der Version,
   nicht an der Aktivierung: aktiviert wird vielleicht mehrfach (Rückfall auf
   eine ältere Version), abgenommen wird einmal.

Das Geschäftsmodell-Paket bleibt drin und wandert in Schritt 01 — es ist
weiterhin der folgenreichste Klick der Einrichtung (ohne Wahl sind ALLE
Prozesse aktiv). Die Weiche „erst Beispieldaten ansehen" bleibt als
Vorschritt bestehen; sie ist echt und hat sich bewährt.

Kein Schritt ist eine Sackgasse: Ohne `ANTHROPIC_API_KEY` sagt Schritt 03
das offen, und die Einrichtung lässt sich trotzdem abschließen — der erste
Ablauf entsteht dann in der Werkstatt.

Nicht übernommen aus dem Handoff: die simulierte Provisionierungsanzeige
(„84 %", `<name>.krnl.eu`). Wer diese Seite sieht, hat eine laufende
Instanz — angezeigt wird deshalb der **echte** Host mit der tatsächlichen
Zahl eingespielter Migrationen. Eine erfundene Fortschrittsanzeige wäre die
erste Lüge des Produkts.

Umgesetzt: src/app/einrichtung/ (page, wizard, einrichtung.css, actions),
src/app/api/aufnahme/route.ts, Migration 0067,
registry/einstellungen.ts (`prozess_abnahme`). Doku:
[prozesse.md](prozesse.md), Abschnitt Onboarding.

## 2026-08-21 — Startseite nach dem Design-Handoff, eigenes Farbsystem

Die Startseite wird auf den Handoff „KRNL Sales" gezogen: heller
Chassis-Grund, dunkle eingelassene Anzeigen, Haarlinien-Rhythmus,
Siebensegment nur für echte Zahlen. Dazu drei interaktive Stücke, die die
These belegen statt sie zu behaupten — Prozessversion umschalten,
Bestätigungstor im Sprachdialog, Kostenrechner.

Entschieden: Die Seite bekommt ein **eigenes Farbsystem** in `start.css`
statt der globalen Tokens und folgt damit **nicht** dem
Hell/Dunkel-Umschalter des ERP. Eine Verkaufsseite hat genau ein Gesicht
(dieselbe Begründung wie beim Boot-Splash). Die Tokens stehen in `start.css`
und `einrichtung.css` doppelt — Absicht: start.css soll ohne den Rest in ein
eigenes Deployment umziehen können, und zwei kurze Blöcke sind billiger als
eine Abhängigkeit, die genau beim Herausziehen bricht.

Der **Kostenrechner** bleibt mit ausdrücklich als Platzhalter markierten
Annahmen (Lizenz je Nutzer, Beratungstage je Prozess, Schulungsanteil,
Betrieb je Nutzer) im Code stehen, weil der Abschnitt die eigentliche
Positionierung trägt — der Customizing-Block entfällt. Solange die Zahlen
Hausnummern sind, ist die Disclaimer-Zeile Pflicht („Modellrechnung für
Jahr 1. Kein Angebot"). Die Liste offener Platzhalter steht in
[website.md](website.md).

Nebenbei: `src/middleware.ts` heißt jetzt `src/proxy.ts` — Next 16 hat die
Dateikonvention umbenannt und warnt beim Start. Verhalten unverändert.

## 2026-08-19 — Öffentliche Startseite vor dem Login (später eigenes Deployment)

KRNL braucht für die Piloten-Ansprache eine Seite, die erklärt, was das
Produkt ist. Sie kommt **vor den Login**: Wer die Wurzel ohne Sitzung
aufruft, landet auf `/start`; jede andere geschützte Seite leitet
weiterhin direkt zum Anmeldeformular (wer /verkauf aufruft, will
arbeiten). Die Weiche ist eine schlanke Middleware, die nur das
Sitzungs-Cookie prüft — die echte Prüfung bleibt bei `currentUser()`,
ein abgelaufenes Cookie landet also auf /login und nicht auf der
Werbeseite.

Ziel ist ein **separates Vercel-Deployment**, sobald die Seite steht.
Deshalb ist sie schon jetzt eigenständig gebaut: eigene Route außerhalb
der (erp)-Gruppe, eigenes Stylesheet mit eigenem Namensraum
(`.krnl-start`), keine ERP-Komponenten außer der Marke. Sie nutzt
lediglich die globalen Farbtokens, damit Hell/Dunkel und die Marke
identisch bleiben. Beim Umzug fällt die Middleware ersatzlos weg.

Die Inhalte folgen der **Positionierung**, nicht dem Funktionsumfang:
Prozess First (der Ablauf ist die Software), Sprechen als Einstieg,
Einstieg in drei Schritten (aufnehmen → zeichnen → läuft), eigene Instanz
je Kunde. Bewusst ohne erfundene Referenzen, Kundenzahlen oder
Testimonials — es steht nur da, was das System kann. Die Kontaktadresse
ist ein sichtbar markierter Platzhalter (`KONTAKT_MAIL`), der vor dem
Livegang gesetzt werden muss.

## 2026-08-21 — Code-Review: Wächter scharf stellen statt umbauen

Vollständiger Wartbarkeits-Review vor dem Pilotbetrieb (66.000 Zeilen, 373
Dateien). Befund: **kein Spaghetti** — keine zirkulären Importe, ein
durchgehaltenes Seitenskelett, saubere Server/Client-Grenze, Fachlogik in der
Datenbank. Das eigentliche Problem lag woanders: **die Wächter-Tests, auf
denen die Architektur ruht, waren teilweise blind und liefen in keiner CI.**

Entscheidung: **nicht umbauen, sondern die Absicherung reparieren.** Konkret
- Registry-Wächter scannte nur `actions.ts` und übersah 24 Server Actions,
  die am Torwächter vorbeigehen (21 mit Schreib-SQL) — er meldete dabei grün.
- Migrations-Wächter kannte `drop constraint/trigger/function` nicht; der
  DESTRUKTIV-Marker kam in keiner der 65 Migrationen vor.
- Kein Linter, keine CI auf Pull Requests — aber 25 wirkungslose
  `eslint-disable`-Kommentare, die eine Prüfung vortäuschten.

Statt die 24 Umgehungen sofort zu migrieren, stehen sie jetzt als begründete,
**nur schrumpfende Liste** im Test: Schuld sichtbar machen schlägt Schuld
verschweigen, und die Migration ist ein eigenes Arbeitspaket. Ebenso bewusst:
Biome kommt mit **abgeschaltetem Formatter** (ein erzwungenes Format hätte
311 Dateien angefasst und jede Codearchäologie zerstört) und einer
Regelauswahl, die ab Tag 1 grün ist — ein roter Linter wird ignoriert.
Die a11y-Regeln (40+ Befunde) sind vorerst aus und als eigenes Paket vermerkt.

Nebenbei behoben: ein Produktionsfehler (Kommentarfunktion auf fünf
Detailseiten kaputt, weil `model` ein freier String war), eine echte Race
Condition in der Testsuite, und die Zeitzonenfalle in 17 kopierten
`toISOString().slice(0,10)`-Stellen.

Nicht gemacht und nicht empfohlen: Umstrukturierung nach Fachdomänen
(`modules/verkauf/` …). Die Trennung Schreiben/Buchen/Lesen funktioniert und
ist getestet — sie war nur nicht aufgeschrieben. Das erledigt
[architektur.md](architektur.md) billiger als ein Umbau.

Bericht mit allen Befunden: [code-review.md](code-review.md).
Neue Entwickler-Anleitung: [entwicklung.md](entwicklung.md).

## 2026-08-19 — Verkauf komponiert; Herkunftsfelder für Bedingungen

Der Verkauf bekommt die Lieferung als **Teilprozess** statt als
Nebenprozess (Spiegelbild des Einkaufs-Piloten aus 0050): Der Auftrag ist
erst fertig, wenn die Ware raus ist. Der Versandprozess trägt dafür einen
neutralen Anzeigenamen („Lieferung & Versand") — sein Beleg-Filter deckt
jeden Verkaufsauftrag ab; der Code `shopify_bestellung_versand` bleibt als
technische ID, weil Instanzen und Vorgänge ihn referenzieren (ein
Code-Rename wäre eine Fremdschlüssel-Wanderung ohne fachlichen Gewinn).

Dabei kam ein Fehler heraus, den erst die geschlossene Kette sichtbar
macht: Der Versandprozess verlangte die Shop-Rückmeldung von JEDEM
Ausgangs-Transfer, auch von manuellen Aufträgen ohne Shop. Statt den
Schritt einfach abzuschalten, wurde die Ursache behoben — Bedingungen
sahen bisher nur die Spalten des eigenen Belegs, am Transfer steht die
Herkunft aber nur als origin_model/origin_id. `prozess_beleg_daten()`
reichert Belege mit Herkunft jetzt generisch um die Felder des
Herkunftsbelegs an (Präfix `herkunft_`, rein additiv, Tabellennamen
weiterhin nur über den Modell-Katalog). Damit können Kindprozesse auf den
Elternbeleg bedingen — hier: Rückmeldung nur bei
`herkunft_source = shopify`.

Bewusst offen: Die Kette endet nach der Lieferung. Der
Abrechnungs-Teilprozess kommt erst mit einem Kundenrechnungs-Modul (AR) —
dieselbe Begründung wie 0052 für die entfernte invoice_status-Kachel.
Doku: [prozesse.md](prozesse.md), Abschnitt Verkauf komponiert.

## 2026-08-19 — Nutzungsbericht light: Zählen statt Lizenzieren

Für die ersten zahlenden Piloten gibt es KEIN Lizenz-/Abrechnungsmodul —
nur einen **Nutzungsbericht** als Gesprächsgrundlage:
`nutzungsbericht(monate)` (Migration 0063, rein additiv) liefert je Monat
aktive Nutzer, neue Kernbelege, KI-Fragen und Sprachsitzungen aus
Bestandsdaten (audit_log, Belegtabellen, sprachprotokolle). Einzige neue
Zählstelle: /api/ki schreibt pro Chat-Runde einen log_event-Eintrag
model='ki' — vorher wurden nur ausgeführte KI-Aktionen protokolliert,
die reine Chat-Nutzung war unsichtbar. Die Zahlen bleiben in der
jeweiligen Instanz (kein Phone-Home, passend zur Instanz-pro-Kunde-
Entscheidung); gezogen wird monatlich von Hand auf /einstellungen/nutzung
(nur Admin). Doku: [prozesse.md](prozesse.md), Abschnitt Pilotbetrieb;
Wächter: tests/nutzung.test.ts.

## 2026-08-19 — Onboarding-Weiche: Demo-Modus oder geführte Einrichtung

Eine frische Instanz fragt beim ersten Admin-Login: **Beispieldaten
ansehen oder richtig loslegen.** Die Frisch-Erkennung ist eine Heuristik
ohne Schema-Umbau — settings-Schlüssel `einrichtung` fehlt UND der
Firmenname steht auf dem Migrations-Default UND es gibt genau einen
Nutzer; das ERP-Layout leitet dann nach `/einrichtung` (klassische Route
außerhalb der (erp)-Gruppe, Muster /login). Der Abschluss schreibt den
Schlüssel, und weil die Gefahrenzone (`demodaten_loeschen`) settings
stehen lässt, kommt die Weiche **nie wieder** — auch nicht nach einem
Daten-Neustart. Der Wizard ist bewusst klassisch (Firma → Paket → Team →
Passwort), kein Agent-Gespräch: er muss ohne KI-Schlüssel funktionieren
und VOR jeder Konfiguration liegen; der Abschluss verweist auf die
Werkstatt. Dafür wurden die Demodaten aus `scripts/seed.ts` in das Modul
`src/modules/demo/daten.ts` gezogen (Skript und Server teilen den Code)
und drei Registry-Aktionen ergänzt: `einstellungen.demodaten_einspielen`
(bewusster Admin-Opt-in, Idempotenz-Wächter bleibt),
`einstellungen.firma_speichern` (löst die freie saveCompany-Action ab)
und `einstellungen.einrichtung_abschliessen`. Doku:
[prozesse.md](prozesse.md), Abschnitt Onboarding; Tests:
tests/einrichtung.test.ts.

## 2026-08-19 — Prozess-Werkstatt: Bauen ist ein Einstellungs-Thema, kein Alltagsmodus

Die Prozess-Aufnahme wandert aus dem Alltags-Sprachassistenten (/sprechen)
in die neue **Werkstatt** unter /prozesse/werkstatt: Dort baut der Admin
MIT dem Agenten — Chat mit Tabellen, Entwürfen und Diagramm-Vorschau,
nicht nebenbei. Der Alltags-Assistent bleibt schlank (Zählen, Fragen,
Sammeln). Technisch: gemeinsamer Sitzungs-Hook jetzt in
`src/components/nutze-gespraech.tsx` (drei Verbraucher), der
Aufnahme-Abschluss liefert den Entwurf-Code strukturiert (`beiEntwurf`) —
die Werkstatt springt direkt aufs Diagramm. `werkstatt` ist als
Prozess-Code reserviert (statisches Routensegment schlägt /prozesse/[code]).
Doku: [prozesse.md](prozesse.md), Abschnitt Prozess-Werkstatt.

## 2026-08-19 — Wissensbasis im Code, Kontext-Kanal statt Prompt-Stuffing

Prozess-Best-Practices leben als EINE versionierte Quelle in
`src/modules/ki/wissen.ts` (Muster schema-doku.ts: Konstante + Wächter-Test
`tests/wissen.test.ts`), keine parallele Markdown-Doku (Sync-Drift). Sie
fließt in den Werkstatt-Kontext des Chat-Agenten und in die
Aufnahme-Strukturierung — NICHT in die Realtime-Instructions
(2.000-Zeichen-Budget). Der Agent bekommt dafür einen Kontext-Kanal als
**Enum** (`kontext: 'werkstatt'`), nie Freitext vom Client (kein
Injection-Kanal); nur Werkstatt-Runden zahlen die Wissens-Tokens.
Nebenbefund behoben: der Vorschlagskatalog des Chats bot nurAdmin-Aktionen
auch Nicht-Admins an (Ablehnung kam erst beim Klick) — der Katalog ist
jetzt rollengefiltert.

## 2026-08-19 — Prozess-Aufnahme beim Kunden: Interview per Stimme, Entwurf per Agent

Der Idealfall des Vertriebs: Beim Kunden wird der Ist-Prozess diktiert,
gezeichnet und umgesetzt. Entscheidung: eigener Aufnahme-Modus der
Sprachsitzung (Realtime führt das Interview — primäres Medium ist das
Live-Gespräch), danach strukturiert der Claude-Agent das Transkript in
einen `prozess_entwerfen`-ENTWURF (`vorgang`-Modell, frei definierte
Zustände — kein Code nötig). Sichtprüfung ist das Diagramm auf
/prozesse/&lt;code&gt;, aktiviert wird von Hand. Arbeitsteilung nach
Modellstärke, Wirkung nur über den Torwächter. Doku:
[prozesse.md](prozesse.md), Abschnitt Prozess-Aufnahme.

## 2026-08-19 — Produktname KRNL überall, Arbeitstitel „ERP" abgelöst

Der Arbeitstitel „ERP — Eigenentwicklung (Odoo-Nachbau)" weicht dem
Produktnamen: README und Anleitungen sprechen von **KRNL** (Marke seit
2026-08-17 in der App). Der Odoo-Nachbau bleibt als Herkunft im Text,
ist aber nicht mehr der Titel. Interne Bezeichner (package.json „erp",
Env-Namen wie ERP_PORT) bleiben unverändert — Umbenennen brächte
Migrationsaufwand ohne Nutzen.

## 2026-08-19 — Doku-System: Landkarte, Entscheidungslog, Doku-Wächter

Alle Entscheidungen und Konzepte müssen dauerhaft auffindbar sein und die
Doku muss zusammenhängen. Deshalb: [docs/README.md](README.md) als Landkarte
(jede Doku-Datei ist dort verlinkt), dieses Entscheidungslog, und ein
Doku-Wächter-Test, der Index-Vollständigkeit, tote Links und das
Eintragsformat erzwingt. Die Doku-Pflicht selbst steht in AGENTS.md —
Konventions-Durchsetzung gehört in Wächter-Tests, nicht in Disziplin.

## 2026-08-19 — Kundenbetrieb: Instanz pro Kunde + gestapelte Schutzschicht

KRNL wird an mehrere Kunden verkauft, Updates kommen häufig. Entscheidung:
**eigene Instanz + eigene Datenbank je Kunde** (kein Multi-Tenant in einer
DB), Updates in Ringen (eigene Instanz → Pilotkunde → Rest), PITR je
Kundenprojekt plus vierteljährliche Restore-Probe. Im Code: Migrations-
Wächter (destruktive DDL nur mit `-- DESTRUKTIV:`-Begründung, Regel
Expand-Contract) und nächtlicher Daten-TÜV (Ledger-Invarianten; Befund =
fehlgeschlagener Job im Monitor). Details: [prozesse.md](prozesse.md),
Abschnitt „Schutzschicht für den Kundenbetrieb".

## 2026-08-19 — Shopify Admin-API 2026-07: Laufzeit-Pflichten der Inventur-Mutationen

`inventorySetQuantities` verlangt seit 2026-04/2026-07 zur LAUFZEIT (im
Schema unsichtbar): `changeFromQuantity` in jedem Eintrag (explizit `null` =
kein Vergleich; das ERP ist die Quelle der Wahrheit) und die
`@idempotent(key: …)`-Direktive. Beides hatte in Prod 342 Bestandsabgleiche
scheitern lassen. Der Shopify-Fake erzwingt beide Pflichten wie der echte
Shop; Regressionstests in tests/inventar.test.ts.

## 2026-08-19 — Sprechen ist der Kern-Einstieg, nicht ein Feature

Der Sprachmodus wandert ganz oben in die Navigation (neben die Übersicht),
und der KI-Chat kann beides: tippen UND reden — der Hexcore-Knopf im
Composer öffnet den Buddy-Modus (Vollfläche im Chat, wie der Voice-Mode der
Claude-/ChatGPT-Apps). Die Sitzungslogik lebt einmal im geteilten Hook
`sprechen/nutze-gespraech.tsx`; Seite und Buddy sind zwei Oberflächen
derselben Sitzung. Doku: [prozesse.md](prozesse.md), Abschnitt Sprachmodus.

## 2026-08-19 — KI-Kosten und -Fokus: kurze Regeln statt langer Prompts

Realtime rechnet Audio-Tokens teuer ab und jede Runde trägt die ganze
Session als Input. Deshalb: Instructions unter 2.000 Zeichen (Test wacht),
`reasoning.effort: low` (mit 400-Fallback ohne das Feld), Leerlauf-Leine
nach fünf Minuten Stille, Mini-Modell per `SPRECHEN_MODELL` umschaltbar.
Gesprächsregeln: erst handeln, dann reden; das erste Nutzerziel ist der
rote Faden; ein Satz, wenn er reicht.

## 2026-08-18 — KI kennt das ganze ERP, Rechte wie am Bildschirm

Die Schema-Doku der KI (`src/modules/ki/schema-doku.ts`) deckt alle
Tabellen ab; der Finanzblock hängt nur im Systemprompt, wenn der Fragende
den Bereich sehen darf (Rolle/Befugnis), zusätzlich blockt die
FINANZ_SPERRE die Finanztabellen im Read-only-SQL. Gegen das Veralten wacht
ein Test, der alle DB-Tabellen mit der Doku abgleicht — neue Tabellen machen
die Suite rot, bis sie dokumentiert oder begründet versteckt sind.

## 2026-08-18 — Sprachmodus: OpenAI Realtime + Sammeln statt Sofort-Buchen

Echtzeit-Gespräch (WebRTC, Speech-to-Speech) für die Arbeit mit den Händen
an der Ware. Grundsatz: LESEN antwortet live, SCHREIBEN wird nur GESAMMELT
(`sprach_vorgaenge`, Status offen) und nach der Sitzung in der Prüftabelle
gesichtet und im Bulk gebucht — die Stimme bucht nie direkt. Der Server
mintet nur kurzlebige Client Secrets; alle Wirkung läuft über die
Werkzeug-Route mit Torwächter. Whisper-Stille-Halluzinationen (Amara/Sender-
floskeln) werden gefiltert. Doku: [prozesse.md](prozesse.md).

## 2026-08-17 — Finanzmodul in Ausbaustufen (Zahlungen → Verträge → Darlehen/Steuern → Prognose)

Cashflow-Wahrheit im ERP statt Bankkonto-Raterei: Zahlungsregister mit
Teilzahlungen und Zahlplan, Verträge mit Kündigungsmechanik, Darlehen und
Steuertermine, 13-Wochen-Prognose mit Unterdeckungswarnung und Umsatzplan.
Eigener Bereich `finanzen` mit Befugnis; Chamäleon-Navigation zeigt die
Gruppe nur mit aktivem Finanzprozess. Kein Hauptbuch — Belege statt
Journalbuchungen bleiben Absicht.

## 2026-08-17 — Marke KRNL (Hexcore) als System-Identität

Eigenname statt „das ERP": Wortmarke KRNL, Hexcore-Zeichen (eine Quelle in
`src/components/marke.tsx` für Splash, Sidebar, Login, Icons), Signal-
Orange führt, Kernel-Violett antwortet (violett = Entscheidungs-/
Schreibakzent). Boot-Splash einmal je Sitzung. Das Hexcore ist im
Sprachmodus die Zustandsanzeige (pulsiert beim Hören, atmet beim Antworten).

## 2026-08-17 — Befugnisse: feingranulare Rechte hart im Torwächter

Rollen bleiben grob (admin, mitarbeiter, lager, fertigung); Befugnisse
erweitern sie je Nutzer (z. B. `finanzen:zugriff`, Freigabelimits).
Geprüft wird zentral im Torwächter, nicht in der Oberfläche — die UI blendet
nur aus, verlassen darf man sich allein auf die Server-Prüfung.

## 2026-08-17 — Spracheingabe serverseitig (Whisper), nicht im Browser

Browser-Spracherkennung ist je Gerät verschieden und schwach bei
Fachvokabular. Deshalb: MediaRecorder nimmt auf, `/api/transkription`
transkribiert serverseitig (ein Modell für alle Geräte). Diktat landet im
Eingabefeld — abgeschickt wird bewusst von Hand.

## 2026-08-16 — Prozess-ERP: Registry + Torwächter als einziger Schreibweg

Der große Umbau: jede fachliche Aktion ist ein Eintrag in der Aktions-
Registry (zod-Schema, Rechte, Beleg-Bindung), ausgeführt NUR über den
Torwächter (`aktionAusfuehrenGeprueft` — validiert, prüft Rechte, schreibt
Audit). Prozesse sind Daten in der DB (Versionen, Schritte, Übergänge),
Masken werden aus Schritten generiert, die Navigation ist eine Projektion
der aktiven Prozesse (Chamäleon), Pakete schalten Geschäftsmodelle um.
Vollständigkeits-Wächter: jede Server-Action läuft über die Registry oder
steht begründet auf einer Ausnahme-Liste. Doku: [prozesse.md](prozesse.md).

## 2026-08-16 — Wächter-Tests: Konventionen erzwingen statt erinnern

Grundsatzentscheidung der Codebasis: Jede Konvention, die „immer mitwachsen
muss" (Registry-Abdeckung, KI-Schema-Doku, Job-Katalog, Migrations-Regeln,
Doku-Index), bekommt einen Test, der bei Verstoß die Suite rot macht —
handgepflegt bleibt erlaubt, vergessen nicht. Neue Features folgen dem
Muster, statt neue „bitte dran denken"-Regeln zu erzeugen.

## 2026-08-10 — Demodaten nur auf Knopfdruck, nie automatisch

Kein Seed beim Deploy: Demodaten kommen explizit (`SEED_DEMO=true` bzw.
Seed-Skript), und der Knopf „Demodaten löschen" (Einstellungen, nur Admin)
räumt sie vollständig — mit Behalten-Liste für Systemtabellen. Später
ergänzt: Reset-Skript verweigert Supabase-URLs ohne ausdrückliches
`ALLOW_REMOTE_RESET=yes`.

## 2026-08-07 — Bestandsbewertung als unveränderliche Wertschichten (AVCO)

Gleitender Durchschnitt mit append-only `stock_valuation_layers` (jede
Schicht trägt Laufsummen), Einstandskosten verteilen Fracht/Zoll auf den
Warenwert, Fremdwährung über Wechselkurse. Wie beim Bestands-Ledger gilt:
nie überschreiben, immer anfügen.

## 2026-08-05 — Odoo-Nachbau: Semantik übernehmen, Code nicht

Das ERP baut die bei ANVIL genutzten Odoo-Funktionen nach — mit den
technischen Odoo-18-Statuswerten und -Abläufen als Referenz
([odoo-referenz/](odoo-referenz/)), aber eigenem, schlankem Code. Deutsche
Domänensprache im ganzen System (Code-Bezeichner, UI, Doku, Commits).

## 2026-08-05 — SQL-first: Fachlogik in Postgres, Migrationen unveränderlich

Buchungslogik, Statusmaschinen und Belegnummern leben als Postgres-
Funktionen (atomar, kein halb gebuchter Zustand); der Migrations-Runner
spielt checksummierte SQL-Dateien in je einer Transaktion ein — einmal
eingespielte Migrationen sind unveränderlich. Kein ORM: das wäre eine
zweite Schema-Wahrheit ohne Gegenwert. Details: [architektur.md](architektur.md).

## 2026-08-05 — Versand direkt über DHL, Sendcloud raus

Statt Sendcloud als Zwischenhändler ein eigener typisierter Client gegen
die DHL Parcel DE Shipping API v2 (Labels, Tracking, Retouren, Zoll).
Referenz: [api-referenz/dhl.md](api-referenz/dhl.md); der alte Sendcloud-
Funktionsumfang bleibt als historische Referenz liegen.

## 2026-08-05 — Ein Deployment: Next.js + Postgres, Betrieb wahlweise

Modularer Monolith (Next.js App Router + Postgres/Supabase), Betrieb per
Docker, hinter VPN oder auf Vercel. Eigenständige Auth (scrypt, Cookie-
Sitzungen in Postgres) statt externem Anbieter. Outbox-Pattern für alle
Integrationen. Details: [architektur.md](architektur.md),
[betrieb.md](betrieb.md).
