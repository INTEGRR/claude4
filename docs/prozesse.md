# Prozessorientiertes ERP — Architektur des Umbaus

Ziel: Das ERP orientiert sich an **Prozessen statt Masken**. Prozesse sind
Daten (designbar, zur Laufzeit je Firma anpassbar), Knöpfe sind registrierte,
API-aufrufbare Aktionen, und jeder gemeldete Fehler wird automatisiert am
Prozess getestet — ohne Knöpfe zu drücken.

Der Umbau läuft in 7 Phasen (Plan beim Betreiber); dieses Dokument hält den
umgesetzten Stand fest.

## Phase 1 — Aktions-Registry (umgesetzt)

**Idee:** Das Muster des KI-Aktionskatalogs (benannte Aktion + zod-Schema +
Bereich + getrennte Ausführung + Torwächter) wird auf alle Server Actions
des Hauses verallgemeinert.

```
src/modules/prozesse/
  registry/typen.ts        RegistrierteAktion: label, bereich, schema,
                           modell, bindung (beleg|frei), uebergang {von[], nach[]},
                           formdata-Adapter, revalidate-Pfade, nurAdmin, prozessfrei
  registry/<modul>.ts      Katalog je Modul (DB-frei, unter Node testbar)
  registry/<modul>-ausfuehren.ts   Fachlogik (SQL) — aus den Alt-Actions umgezogen
  registry/index.ts        REGISTRY (satisfies Record — Vollständigkeit zur Compile-Zeit)
  ausfuehren.ts            AUSFUEHRUNG satisfies Record<AktionsName, Fn>
  torwaechter.ts           aktionPruefen (DB-frei) + aktionErlaubt + aktionAusfuehrenGeprueft
  server-aktion.ts         serverAktion(): Wrapper-Kern für Server Actions
  jobs-katalog.ts          Metadaten der Outbox-Jobs (Fähigkeit statt Anbieter)
  ereignisse.ts            Katalog eingehender Ereignisse (Webhooks, Tracking)
  introspektion.ts         Selbstauskunft für /prozesse und GET /api/aktion
```

- **Ein schreibender HTTP-Endpunkt**: `POST /api/aktion/<name>` (JSON
  `{parameter, record_id}` oder FormData). Antwort im ActionResult-Format;
  400 = fachlich, 403 = Rechte. `GET /api/aktion` liefert das komplette
  Repository. Bestehende Knöpfe bleiben Server Actions — als Dreizeiler um
  `serverAktion()`, denselben Torwächter.
- **Repository-Seite `/prozesse`**: alle registrierten Aktionen (Name, Knopf,
  Bereich, Beleg, Statusübergang, Felder) plus Dienste & Ereignisse.
- **Wächter-Tests** (`tests/prozess-registry.test.ts`): Katalog-Konsistenz,
  Rechte je Rolle, FormData-Adapter, und die statische Abdeckungsanalyse mit
  **schrumpfender Restliste** — eine migrierte Action, die nicht von der
  Liste gestrichen wird, macht die Suite rot.
- Migriert: **fehler** (Tickets) und **lager** (inkl. der
  Warenausgangs-Kette Lose → Buchen → Kartonage → Shopify-Meldung).
  Es folgen: reparatur → produkte/kontakte/personal → verkauf/versand →
  einkauf/fertigung → einstellungen/integrationen.

## Phase 2 — Prozessmodell in der Datenbank (umgesetzt)

**Grundsatz: kein doppelter Zustand.** Der Belegstatus (die ~20 vorhandenen
Statusmaschinen) bleibt die einzige Wahrheit. Ein Prozessschritt trägt ein
`zustand`-Feld und mappt damit auf den Status seiner Belegtabelle — es gibt
kein Token-Modell, das aus dem Tritt geraten könnte. Nur beleglose
Assistenten (künftig „Artikel anlegen") bekommen eine eigene Instanzzeile.

**Migration `0036_prozesse.sql`** — das Modell:

- `prozess_modelle`: Whitelist Modell → Tabelle/Statusspalte/Routenmuster.
  `prozess_beleg_daten(modell, id)` liest ausschließlich diese Tabellen
  (Bezeichner über `format %I`, nie Nutzertext).
- `prozesse` + `prozess_versionen` (entwurf|aktiv|archiviert, genau eine
  aktive je Prozess) + `prozess_schritte` (code stabil über Versionen; Art
  start|aktion|dienst|ereignis|matching|xor|ende; `aktion` = Registry-Name,
  `zustand` = Belegstatus nach dem Schritt, `rollen`, `params`, `optional`)
  + `prozess_uebergaenge` (sequence = XOR-Reihenfolge, `bedingung` jsonb).
- **Bedingungssprache** `bedingung_pruefen(daten, bedingung)`: rekursives
  jsonb — `{"alle":[…]}`, `{"eine":[…]}`, `{"nicht":…}` und Blätter
  `{"feld","op","wert"}` mit `= != in > >= < <= leer nicht_leer beginnt_mit`
  (numerischer Vergleich, wenn beide Seiten Zahlen sind). Kein eval.
- **Laufzeitänderung** = `prozess_version_kopieren(code)` → editieren →
  `prozess_version_aktivieren(id)`. Die Aktivierung validiert: genau ein
  Start, mindestens ein Ende, alles erreichbar, azyklisch (Kahn),
  XOR-Default-Regeln, `zustand` je Version eindeutig. Seeds bleiben
  unangetastet — verträgt sich mit checksummierten Migrationen.
- `prozess_overrides` binden an **Codes** (nicht Versions-IDs), überleben
  also Versionswechsel: optionale Schritte je Firma abschalten, Rollen und
  params übersteuern. `prozess_naechste_schritte` überspringt abgeschaltete
  Schritte und liefert deren Nachfolger — mit Dedupe, wenn ein Schritt auf
  zwei Wegen erreichbar würde.
- Auskunftsfunktionen: `prozess_aktive_version`, `prozess_aktueller_schritt`
  (Schritt, dessen `zustand` = Belegstatus), `prozess_naechste_schritte`
  (ausgehende Übergänge, Bedingungen gegen die Belegdaten ausgewertet,
  Overrides angewandt), `prozess_instanz_starten/_weiter` (nur beleglos,
  Nummernkreis `PRZ/`).
- `demodaten_loeschen()` behandelt die Prozessdefinitionen als Struktur
  (BEHALTEN) — Tickets und Instanzen sind Bewegung und fallen weg.

**Migration `0037_prozess_seeds.sql`** — die ersten Prozesse als Daten:
`bug_ticket` (melden → übernehmen → beheben|verwerfen; Nutzerwahl als
mehrere Übergänge, kein XOR) und `reparatur` (anlegen → bestätigen →
beginnen → optional Teile → abschließen → **XOR Garantie**: kostenpflichtig
→ Angebot, sonst Ende; Storno von überall erreichbar).

**Viewer + Panel:**

```
src/modules/prozesse/diagramm-layout.ts   pures Layout: Kahn-Topologie,
                                          Zeile = längster Pfad, Spalten je Zweig
src/components/prozess-diagramm.tsx       SVG (Server Component): Kreis Start/Ende,
                                          Rechteck Aktion, Raute XOR; aktueller
                                          Schritt mit Akzent + LED, Erledigtes
                                          gedimmt + Häkchen, Abgeschaltetes gestrichelt
src/components/prozess-panel.tsx          Statusleiste + „Als Nächstes möglich"
                                          (prozess_naechste_schritte × Rolle);
                                          nurDiagramm = eingeklappter „Ablauf"
src/components/statusleiste.tsx           Stufen aus der aktiven Version (2026-10-18)
src/modules/prozesse/statusleiste.ts      pur: Hauptpfad, Stand, Abbruch, Folgestufen
src/components/mehr-menue.tsx             ⋯-Menü für Seltenes und Zerstörendes
```

**Beleg-Kopf seit 2026-10-18 (Layout-Umbau U3):** oben die Statusleiste —
die Stufen sind die nicht optionalen Schritte mit Zustand (nach `sequence`,
ohne Abbruch-Zustände), der Belegstatus markiert die aktuelle Stufe. Rechts
die nächsten Schritte: der erste erlaubte reguläre ist primär, Abbruch-Wege
(Storno, Ablehnen) stehen im ⋯-Menü. Das Diagramm steht eingeklappt als
„Ablauf" am Seitenende. Wer einen Prozess umbaut, ändert damit auch die
Leiste — Chamäleon bis in den Kopf der Belegseite.

Eingebaut auf `/tickets/[id]` und `/reparatur/[id]`: der Beleg zeigt, wo er
im Prozess steht und was jetzt möglich ist. Die Reparatur ist dafür komplett
auf die Registry migriert (9 Aktionen, `reparatur.*`).

**Tests:** `tests/prozesse-modell.test.ts` (Bedingungsmatrix, Ticket- und
Reparatur-Durchlauf, Overrides, Versionskopie + Aktivierungs-Validierung,
Instanzen), `tests/prozess-diagramm.test.ts` (Layout, DB-frei),
`tests/demodaten.test.ts` (Prozessdefinitionen überleben den Neustart).

## Phase 3 — Prozesstest-Harness + Testdatensatz (umgesetzt)

**Ein Befehl spielt jeden Kernprozess nachweisbar durch:** `npm run
test:prozesse`. Knöpfe drückt dabei niemand — jeder Schritt ist ein
Aktionsaufruf über den Torwächter, also exakt der Weg, den auch Server
Actions und `/api/aktion` nehmen.

```
src/modules/prozesse/fixtures/    der mit den Prozessen VERSIONIERTE Testdatensatz
  typen.ts                        ProzessFixture: prozess, benoetigt, aufbauen,
                                  laeufe [{pfad, eingaben, pruefen, …}]
  basis.ts                        Kunde, Gerät, Ersatzteil mit Bestand (find-or-create,
                                  Aufbau nur über die Buchungswege)
  bug-ticket.ts / reparatur.ts    Läufe: Happy Path, Verwerfen, Garantie-XOR, Storno
  index.ts                        FIXTURES satisfies Record + topologische Reihenfolge
tests/prozesse/
  harness.ts                      Wegwerf-DB je Testdatei (echte Commits — die Outbox
                                  braucht `for update skip locked`); PROZESS_DB_URL
                                  gesetzt ⇒ Staging-Modus, nichts wird angelegt/gelöscht
  laufen.ts                       der Interpreter: liest die AKTIVE Version aus der DB,
                                  prüft je Schritt Angebot (prozess_naechste_schritte),
                                  Rollen, Statusübergang (zustand) und die Ledger-Invariante
  prozesse.test.ts                alle Fixture-Läufe
  vollstaendigkeit.test.ts        die Reißleinen (s. u.)
  fakes.test.ts                   Fake-Weichen gegen die echten Client-Typen
scripts/prozessdaten.ts           baut den Fixture-Grundbestand in einer Ziel-DB auf;
                                  --reset NUR wenn settings.umgebung = {"name":"staging"}
scripts/prozess-loader.mjs        Node-Loader: löst '@/…' auf, stubbt server-only,
                                  probiert bei endungslosen relativen Importen .ts nach
```

**Vollständigkeits-Reißleinen** (tests/prozesse/vollstaendigkeit.test.ts):
jede Registry-Aktion sitzt in einem Schritt, ist `prozessfrei` oder steht
auf der SCHRUMPFENDEN Restliste `NOCH_OHNE_PROZESS` (ein Eintrag, dessen
Aktion inzwischen einen Schritt hat, macht die Suite rot); jeder
Schrittverweis (Aktion/Dienst/Ereignis/Rolle) existiert; jeder Enum-Wert
der Belegstatusmaschine ist einem Schritt zugeordnet oder ausdrücklich als
tot gelistet; jeder aktive Prozess hat eine Fixture mit gültigen Pfaden —
**ein neuer Prozess ohne Fixture bricht die Suite, der Testdatensatz wächst
also zwangsläufig mit.**

**Fake-Adapter** für Betrieb ohne echte Konten (Prozesstests, Staging):
`SHOPIFY_FAKE=1` beantwortet die GraphQL-Kapselung deterministisch
(unbekannte Operation wirft laut), `DHL_FAKE=1` liefert deterministische
Labels/Tracking/Retouren, getypt gegen die echten Client-Schnittstellen.
Mail braucht keine Weiche — ohne RESEND_API_KEY wird ohnehin nur
protokolliert. `npm run prozesse:staging` = Prozesstests mit Fakes gegen
`PROZESS_DB_URL`.

**Erster Fang des Harness** (Migration 0038): Teile, die nach dem
Bestätigen erfasst wurden, bekamen nie eine Lagerbewegung — repair_confirm
legte Moves nur beim Bestätigen an, repair_end buchte nur Teile mit Move.
`repair_add_part` zieht die Bewegung jetzt sofort nach (samt Reservierung);
die Reparaturmaske erlaubt das Nachtragen bis zum Abschluss.

`npm run check` fährt seitdem beides: die klassische Suite und die
Prozessläufe.

## Phase 4 — Maskengenerierung (umgesetzt)

**Eine Aktion beschreibt ihre Eingaben genau einmal (im zod-Schema der
Registry) — die Maske fällt daraus ab.**

```
src/modules/prozesse/schema-felder.ts   formulartaugliche Ableitung: Typ
                                        (text/mehrzeilig/nummer/schalter/auswahl/
                                        verweis/json), Pflicht, Vorgabe, Enum-Werte;
                                        *_id-Felder werden Verweise mit Quelle
src/modules/prozesse/angebote.ts        prozess_naechste_schritte → Schrittangebote:
                                        Felder, fixierte Schritt-params, Auswahllisten
                                        (Partner/Varianten/Benutzer), Rollen-Freigabe
src/components/prozess-aktionen.tsx     Client: Schritte als Tasten, dahinter das
                                        GENERIERTE Formular; Absenden an /api/aktion
                                        (Torwächter), dann router.refresh()
```

- **Das Panel ist jetzt aktiv**: auf `/tickets/[id]` und `/reparatur/[id]`
  führen die angebotenen Schritte wirklich aus. Felder, die der Schritt per
  `params` festlegt (etwa `status=behoben` am Schritt „Beheben"), erscheinen
  nicht als Eingabe — der Schritt definiert sie, das Formular zeigt nur die
  offenen Angaben. Schritte ohne offene Felder laufen nach Rückfrage direkt.
- **Beleglose Assistenten unter `/p/[prozess]`** (generisch, kennt keinen
  Prozess beim Namen): Läufe-Übersicht + Start; `/p/[prozess]/[instanz]`
  zeigt Diagramm, die möglichen Schritte als generierte Formulare und die
  gesammelten Ergebnisse. Nach jedem Aktionsschritt schaltet `/api/aktion`
  die Instanz weiter (`instanz_id` + `schritt` im Aufruf; vorher wird
  geprüft, dass der Schritt gerade angeboten wird und zur Aktion gehört).
  Führt vom Stand eine Kante zum Ende, gibt es „Assistent abschließen".
- **Pilot `artikel_anlegen`** (Migration 0039): Produkt mit Variantenmatrix
  anlegen (Schema und Fachlogik geteilt mit der KI-Aktion `produkt_anlegen` —
  eine Definition, drei Transporte: KI-Chat, generierte Maske, Prozesstest),
  optional gleich den Meldebestand einrichten. Verlinkt von /produkte
  („Anlage-Assistent"). Der XOR-Beschaffungsweg und der Shopify-Push als
  Dienstschritt folgen, sobald Einkaufs-/Fertigungs-Aktionen registriert
  bzw. Dienstschritte für Instanzen ausführbar sind (Phase 5/6).
- **Prozesstest deckt Instanzen ab**: der Interpreter erkennt beleglose
  Prozesse (modell null), startet eine Instanz, führt Schritte über den
  Torwächter aus und schaltet weiter — die Fixture `artikel_anlegen` prüft
  Variantenmatrix und Meldebestand. `tests/schema-felder.test.ts` sichert,
  dass KEIN Registry-Schema in einem Feldtyp landet, den das generierte
  Formular nicht darstellen kann.

## Phase 5a — Bug-Loop + Staging-Automation (umgesetzt)

**Jeder gemeldete Fehler kennt seinen Prozess, und jeder Fix wird im
Staging automatisiert durch die Prozesse gespielt — das Ergebnis hängt
samt Commit am Ticket.**

- **Zuordnung beim Melden** (`prozess_fuer_pfad`, Migration 0040): die
  Seite, von der das Slide-out meldet, bestimmt den betroffenen Prozess —
  über `prozess_routen` (Seiten ohne Beleg-ID) und die `routen_muster`
  der Modelle (`:id` = ein Pfadsegment), längster Treffer gewinnt.
  `fehler.ticket_melden` schreibt `prozess_code`/`schritt_code` ans Ticket.
- **Ticketseite**: Karte „Betroffener Prozess" mit Prozess, Schritt und
  dem Testlauf-Stand — grün/rot/nie gelaufen, Commit-Link, Zeitpunkt,
  Befund. Die Testfelder stammen aus 0036 (`test_ok`, `test_befund`,
  `test_commit_sha`, `test_gelaufen_am`).
- **`scripts/ticket-abschliessen.ts BUG/… <sha> [--rot] [--befund]`**
  schreibt das Ergebnis eines Prozesstest-Laufs ans Ticket und in die
  Ereignisleiste. Es setzt NUR die Testfelder — den Status „behoben"
  setzt weiterhin ein Mensch oder Claude auf Zuruf: der Test beweist,
  er entscheidet nicht.
- **GitHub-Action `.github/workflows/prozesse-staging.yml`**
  (workflow_dispatch mit Ticket/„nur"-Filter, Push auf `staging`):
  Migrationsstand → Reset mit Umgebungs-Riegel → Fixture-Grundbestand →
  alle Prozessläufe mit Fakes → Ergebnis ans Ticket (grün wie rot).
  Voraussetzung: Secret `STAGING_DATABASE_URL` + Staging-Merker
  `settings.umgebung = {"name":"staging"}` in der Zieldatenbank.
- **Der Loop ist getestet**: der bug_ticket-Prozesslauf meldet von
  `/reparatur`, prüft die automatische Zuordnung und lässt
  ticket-abschliessen.ts einmal komplett gegen die Harness-Datenbank
  laufen (test_ok + Commit am Ticket).

## Phase 5b — Externe Schritte: P4 Shop-Bestellung → Versand (umgesetzt)

**Der erste Prozess mit Außenwelt** (`shopify_bestellung_versand`,
Migration 0041; Beleg = die Lieferung/stock_picking):

```
start → ereignis „Bestellung eingegangen" (shop:bestellung_eingegangen, confirmed)
      → aktion  „Verfügbarkeit prüfen"    (assigned; mit Bestand reserviert
                                           schon die Bestätigung — der Beleg
                                           steht dann direkt HIER)
      → aktion  „DHL-Label erstellen"     (versand.label_erstellen)
      → aktion  „Warenausgang buchen"     (lager.transfer_buchen, done)
      → dienst  „Shop-Rückmeldung"        (Outbox-Job shopify_fulfillment_create)
      → ende
```

- **Seit 0103 bucht das Label aus** (Entscheidungslog 2026-10-01): der
  Label-Schritt erklärt `assigned → done` wie der Packtisch, die Kante
  Label → Buchen heißt „bucht automatisch mit"; „nur Label" lässt den
  Buchen-Schritt offen. Neu prozessfrei: `versand.gelabelte_ausbuchen`.
- **Adresse prüfen** (2026-10-01, `versand.adresse_pruefen`, prozessfrei):
  ein Prüfwerkzeug neben dem Label-Schritt, ohne Zustandswechsel — DHL
  prüft denselben Request mit `validate=true`; nur ein Protokolleintrag an
  der Lieferung ([module/versand.md](module/versand.md)).
- **Massendruck mit IDs** (2026-12-06, `versand.massendruck`): die
  Versandseite schickt die angezeigten Lieferungen ohne Label mit, die
  Aktion verarbeitet nur diese und prüft jede neu; Abweichungen werden
  übersprungen und genannt. Das Filter-Schema bleibt als Rückfall
  (Expand-Contract, [module/versand.md](module/versand.md)).
- **Filterleiste** (2026-12-06): die Karte „Versandbereit" ist die erste
  Liste mit dem gemeinsamen Baustein ([module/filterleiste.md](module/filterleiste.md)).
  Lesend — sie filtert nur die Anzeige; der Zustand steht in der Adresse.
  Einziger Schreibweg ist der Umschalter `einstellungen.filterleiste_setzen`
  (prozessfrei, Torwächter, Admin; Standard aus). Massendruck und
  Packzettel bekommen weiter die angezeigten IDs.
  Seit Schritt 3 auch `/kommissionieren` und `/fertigung`, je mit eigenem
  Schalter (`settings.filterleiste.kommissionieren/.fertigung`) und in der
  Datenbank gefiltert (SQL-Baustein `src/modules/listen/sql.ts`). Auch
  dort nur lesend: „Nächste Bestellung" ruft weiter
  `lager.kommissionierung_starten` (Sperre unverändert), die Sammelaktionen
  der Fertigung (`fertigung.zettel_drucken`, `.etikett_drucken`,
  `.massenstart`) bekommen weiter die ausdrücklich angehakten IDs. Der
  Status der Fertigungsaufträge wird nur gelesen (Belegstatus bleibt die
  einzige Zustandswahrheit).
  Schritt 4 schließt lesende Listen an, je mit eigenem Schalter (Standard
  aus): `/verkauf` (Verkaufsaufträge), `/lager` (Transfers), `/lager/bestand` (Bestand), `/produkte` (Produkte), `/kontakte` (Kontakte). Sie lesen nur — Status bleiben
  Belegstatus, keine neue Aktion außer dem Umschalter; die Listenabfragen
  laufen in einer Nur-Lese-Transaktion mit Zeitlimit 5 s.
  Schritt 5: die übrigen Listen (Sendungen, Retouren, Kunden- und
  Lieferantenrechnungen, Bestellungen, Eingangssendungen, Projekte,
  Lieferanten, Reparaturen, Lose, Inventur, Zuordnungen, Aufgaben, Tickets)
  suchen mit EINER Regel (`textPasst`, `src/modules/shared/schnellsuche.ts`)
  — lesend, ohne Schalter, nur eine Erweiterung der bisherigen Suchen.
- **Versand in der Registry** (`versand.*`): label_erstellen (im Prozess),
  massendruck/label_stornieren/tracking_aktualisieren/retourenlabel als
  prozessfreie Werkzeuge; versand/actions.ts sind Dreizeiler um
  serverAktion(), die Restliste ist um den Versand kürzer.
- **Interpreter kann jetzt alle Schrittarten**: `ereignis`-Schritte speist
  die Fixture ein (Webhook-Zeile + hinterlegte Bestellung im Shopify-Fake —
  der Import verwirft den Payload und holt die Wahrheit per fetchOrder,
  genau wie im Betrieb), `dienst`-Schritte arbeiten die Outbox mit Fakes ab
  und prüfen den Job. Der Harness erzwingt die Fakes (Tests sprechen NIE
  echte Dienste an).
- **Der P4-Lauf beweist die ganze Kette**: künstlicher orders/paid →
  processPendingWebhooks → Auftrag (sale) + Lieferung → Label (Fake-DHL,
  20-stellige Sendungsnummer) → Warenausgang (Ledger-Invariante) →
  Fulfillment gemeldet (shopify_fulfillment_id) → Auftrag voll geliefert.
- **Zwei echte Fänge des Prozesstests** in dieser Phase: nachträglich
  erfasste Reparaturteile ohne Lagerbewegung (0038) und
  `sales_order_total()` skalar verwendet (liefert aber eine Zeile) — damit
  brach JEDE Einzellabel-Erstellung für Auftrags-Lieferungen
  (regeln.ts, Versicherungswert jetzt über `select gross from …`).
- Noch offen für später: der matching-Schritt (Klärliste als Prozessschritt,
  sobald die Auflöse-Aktion registriert ist) und ein Storno-Zweig.
- **Versand außerhalb von KRNL** (0111, Entscheidungslog 2026-10-15): der
  optionale Ereignisschritt „Im Shop versendet (extern)"
  (`shop:bestellung_versendet`) hängt an Bestellung, Fertigung,
  Verfügbarkeit und Kommissionieren (nur Shop-Aufträge) und führt zum
  gebuchten Warenausgang; die Kante Buchen → Shop-Rückmeldung gilt nur noch
  ohne `extern_versand`, sonst geht es direkt zum Ende. Die Fixture spielt
  beide Fälle (mit und ohne offene Fertigung) über den künstlichen
  `orders/updated`-Webhook durch.

## Phase 6a — Laufzeit-Overrides mit Verwaltung (umgesetzt)

Das Chamäleon-Stellwerk: **eine Firma passt ihre Abläufe zur Laufzeit an,
ohne Code anzufassen.** `/prozesse` hat jetzt den Reiter „Abläufe" (alle
aktiven Prozesse mit Version, Schrittzahl, Testabdeckung und
Override-Stand); die Detailseite `/prozesse/[code]` zeigt Diagramm und
Schritte und schaltet OPTIONALE Schritte je Firma ab/an — über die
Registry-Aktion `einstellungen.prozessschritt_schalten` (nur Admin,
validiert gegen die aktive Version). Overrides binden an Schritt-Codes,
überleben Versionswechsel; Nachfolger rücken in „Als Nächstes möglich"
automatisch nach (Dedupe in prozess_naechste_schritte).

## Phase 6b–e — Breitenmigration der Aktionen (umgesetzt)

**Die Restliste ist leer:** alle actions.ts-Module laufen über die
Registry — verkauf (8), einkauf (18), fertigung (20), personal +
zeiterfassung (11), kontakte (2), produkte (7), einstellungen/benutzer
(4, nur Admin), auswertungen (1). Zusammen mit fehler, lager, reparatur,
versand, produkte.produkt_anlegen und den Prozess-Verwaltungsaktionen
sind das **104 registrierte Aktionen** — jede mit Schema, Bereich,
Formdata-Adapter und API-Adresse, jede über `/api/aktion/<name>`
aufrufbar. Die statische Abdeckungsanalyse erzwingt: neue Server Actions
nutzen serverAktion() oder stehen auf der geschlossenen
Rahmenaktionen-Liste.

Statusübergänge ohne gesäten Prozess (manueller Verkauf, Einkauf P6,
Fertigung P5, Inventur P7) stehen auf der schrumpfenden
`NOCH_OHNE_PROZESS`-Liste des Vollständigkeitstests — sobald der Seed
kommt, zwingt der Test die Einträge von der Liste.

## Phase 6f — P5/P6-Seeds: Fertigung, Einkauf, Lieferantenrechnung (umgesetzt)

**Sieben Prozesse laufen end-to-end im Prozesstest** (Migration 0042):

- **`fertigung`** (manufacturing_order): anlegen → bestätigen → optional
  Verfügbarkeit → starten → fertig melden (Backflush, Ledger geprüft);
  „direkt fertig melden" aus der Bestätigung; Storno überall erreichbar.
  `to_close` steht als toter Zustand auf der Unabgebildet-Liste.
- **`einkauf_wareneingang_rechnung`** (purchase_order): anlegen → optional
  Positionen (wie „Teile" bei der Reparatur — der Standort bleibt stehen,
  der Schritt bleibt anbietbar) → bestellen (Wareneingang entsteht) →
  Rechnung erstellen. Der Wareneingang selbst wird über picking_validate
  gebucht — im Fixture-Lauf genau vor dem Rechnungs-Schritt
  (bill_policy 'received').
- **`lieferantenrechnung`** (vendor_bill): erfassen (draft) → buchen →
  bezahlen; Storno mit Gegenrechnung. Die Fixture steigt mit
  `lauf.beleg` MITTEN im Prozess ein (Rechnung entsteht vorab über die
  Buchungswege) — der Interpreter kann das jetzt.
- Die Inventur (P7) bleibt bewusst offen: inventory_counts hat keine
  Statusmaschine — sie wird ein belegloser Assistent, sobald die
  Instanz-Ausführung beleggebundene Folgeschritte beherrscht.
- Basis-Fixture erweitert um den Lieferanten; der Interpreter legt die
  Beleg-ID jedes Laufs im Kontext ab (`<prozess>_beleg_id`) — Eingabe-
  Funktionen späterer Schritte erreichen damit den Beleg (Wareneingang
  vor der Rechnung).

## Phase 6g — KI-Katalog aus der Registry (umgesetzt)

Registry-Aktionen mit **`ki: true`** erscheinen im Werkzeugkatalog des
KI-Agenten (mit Feldliste je Aktion). Beleg-IDs schlägt der Agent per
sql_abfrage nach und übergibt sie als `record_id`; ausgeführt wird
**erst nach Bestätigung im Chat**, und zwar über den Torwächter (Schema,
Rechte inkl. nurAdmin, Audit) — derselbe Weg wie Knöpfe, generierte
Masken und Prozesstest. Auch das KI-Umschreiben von Vorschlägen („die
Menge auf 5") funktioniert (record_id bleibt dabei unangetastet). Der
Katalog-Helfer lebt in `prozesse/introspektion.kiKatalog()`.

## Phase 6h — KI-Anlage-Katalog aufgelöst (umgesetzt)

Der namensbasierte Anlage-Katalog (`ki/aktionen.ts`: `produkt_anlegen`,
`bestellung_anlegen`, …) schrieb mit Direkt-INSERTs am Torwächter vorbei
— eigenes Rechtemodell, kein `nurAdmin`, kein Nutzungszähler,
unterschieden an sechs Stellen über den Punkt im Namen. Er ist komplett
in die Registry überführt (Entscheidungslog 2026-08-27); die
Dispatch-Weichen sind gelöscht, `aktionAusfuehrenGeprueft` ist der
einzige Schreibweg für jeden Transport (Maske, KI-Chat, Sprachmodus,
Prozesstest, künftig MCP). Eckpunkte:

- **Kennungsfelder** (`registry/aufloesen.ts`): Verweisfelder der
  Anlage-Aktionen nehmen UUID, SKU, Barcode, Referenz oder Namen —
  exakte Treffer gewinnen, mehrdeutige Namen werden abgewiesen.
- **Kombi-Aktionen** `verkauf.auftrag_mit_positionen` und
  `einkauf.bestellung_mit_positionen` legen Kopf + Zeilen in einem Zug
  an und **komponieren** die bestehenden Aktionen (auftragAnlegen/
  bestellungAnlegen + positionHinzufuegen) — Lieferadresse, Einheit,
  Listen-/Staffelpreis und Steuersatz kommen dadurch mit. Alle
  Kennungen werden VOR dem Kopf-Insert aufgelöst (kein halber Beleg).
- **`notiz.anlegen`** vereint KI-Notiz und UI-Kommentarfeld
  (`registry/notizen.ts`, KOMMENTAR_MODELLE-Allowlist; Bereich
  'fehler' + canAccess je Modell im Executor = die alte
  Kommentar-Semantik). `comments-action.ts` ist nur noch ein Wrapper
  um `serverAktion('notiz.anlegen', …)`.
- **Zwei neue Wächter**: Schreib-SQL-Scan über `src/modules/ki/**`
  (geschlossene Allowlist, prozess-registry.test.ts) und
  zusammenfassung-Pflicht für freie ki-Aktionen (schema-felder.test.ts).

## Phase 7 — Chamäleon-Fundament (umgesetzt)

**Pivot heißt „andere Prozesse aktivieren", nicht „Code umschreiben"**
(Migration 0043):

- **Eigene Felder ohne Migration**: `feld_definitionen` (Modell, Name,
  Typ text/nummer/schalter/auswahl/datum, Pflicht, Auswahlwerte) +
  `zusatz jsonb` auf partners, product_templates, sales_orders,
  repair_orders und vorgaenge. Die generierten Masken mischen sie
  automatisch ein (angebote.ts → `zusatz.<name>`, der Client
  verschachtelt), und die Bedingungssprache erreicht sie über PFADE
  (`{"feld": "zusatz.budget", "op": ">", "wert": 1000}`) — eigene Felder
  sind sofort prozessfähig. Verwaltung über die Registry-Aktionen
  `einstellungen.feld_anlegen`/`feld_loeschen` (nur Admin).
- **Generische Vorgänge** (`vorgaenge`, Nummernkreis VG/): der Beleg für
  neue Business-Linien. `state` ist TEXT — die Zustände definiert die
  Prozessdefinition, kein Enum, keine Fachtabelle. Aktionen
  `vorgang.anlegen` (Startzustand aus der Definition) und
  `vorgang.status_setzen` (Zielzustand aus den Schritt-params). Seiten
  `/vorgaenge` (+ Detail mit Prozess-Panel und eigenen Feldern) kennen
  keinen Prozess beim Namen. Bei Erfolg „graduiert" eine Linie zur
  Fachtabelle, sonst Archiv.
- **Muster-Prozess `anfrage`** (gesät, Bereich verkauf): erfassen →
  prüfen → anbieten|ablehnen — komplett zur Laufzeit definiert. Der
  Prozesstest spielt ihn end-to-end durch und beweist dabei das eigene
  Feld (budget in Maske UND als Bedingungspfad).
- **`prozess_pakete`**: Geschäftsmodell-Vorlagen als Bündel
  (D2C-Hersteller, Händler, Werkstatt/Service).
- **Paketwechsel** (Pivot = andere Prozesse aktivieren, kein Code-Umbau):
  Registry-Aktionen `einstellungen.paket_aktivieren` (exakt die
  Paket-Prozesse aktiv, Rest aus) und `einstellungen.prozess_schalten`
  (einzeln an/aus), beide nur Admin. Der Bug-Loop (`bug_ticket`) ist
  Infrastruktur und nicht abschaltbar. UI: Paket-Karten auf
  /prozesse?reiter=ablaeufe (LEDs je enthaltenem Prozess, „aktiv"-Badge
  wenn der Ist-Zustand exakt dem Paket entspricht), Einzel-Schalter auf
  /prozesse/[code] — die Detailseite zeigt auch abgeschaltete Prozesse
  (Badge statt 404), nur /p-Assistenten verlangen aktiv.
- **Navigation als Projektion**: die Sidebar blendet klar prozessgebundene
  Gruppen (Versand, Fertigung, Einkauf, Service) aus, wenn ihr Bereich
  keinen aktiven Prozess hat — Belege bleiben per URL erreichbar,
  Grundfunktionen (Verkauf, Lager, Personal, Auswertungen, Stammdaten,
  System) bleiben immer. Rechte (Areas) bleiben das Sicherheitsraster
  darunter. Der Prozesstest spielt den Paketwechsel durch
  (werkstatt → fertigung aus, anfrage an, bug_ticket an → restauriert).
- **KI-Prozessentwurf** (`einstellungen.prozess_entwerfen`, ki: true):
  der Agent entwirft eine Prozessversion — aber immer nur als ENTWURF,
  und für neue Codes entsteht der Prozess INAKTIV. Neue Prozesse sind
  Laufzeit-Prozesse ohne Fachtabelle (modell `vorgang` oder beleglos);
  BESTEHENDE Prozesse (beliebiger Beleg) lassen sich UMBAUEN — die
  nächste Version erbt das Modell, der Agent schlägt sie vollständig neu
  vor (aktuelle Schritte per sql_abfrage nachschlagen). Erlaubte Arten:
  start/aktion/dienst/ereignis/xor/ende — Aktionsnamen werden gegen die
  Registry geprüft, job_kind gegen den Job-Katalog, Topics gegen den
  Ereignis-Katalog, Übergangs-Enden gegen die Schritt-Codes, genau ein
  Start / mindestens ein Ende schon beim Entwurf. Die harte Validierung (erreichbar, azyklisch, XOR-Regeln,
  eindeutige Zustände) sitzt in `prozess_version_aktivieren` und läuft
  erst beim bewussten Klick des Menschen:
  `einstellungen.prozessversion_aktivieren` (ohne ki!) schaltet die
  Version aktiv, archiviert die bisherige und setzt den Prozess aktiv.
  /prozesse/[code] zeigt Entwürfe per `?version=N` (Diagramm + Badge),
  listet alle Versionen mit Aktivieren-Knopf und kommt jetzt auch ohne
  aktive Version aus (reiner KI-Entwurf). Der Prozesstest beweist den
  ganzen Bogen: Entwurf → inaktiv → aktivieren → der designte Prozess
  läuft sofort auf Vorgängen; Unfug (unbekannte Aktion, unerreichbare
  Schritte) wird abgefangen.
- Neustart-Riegel: feld_definitionen und prozess_pakete sind Struktur
  (BEHALTEN), vorgaenge sind Bewegung.

## Manueller Verkauf + Arbeitsgänge (Migration 0044, umgesetzt)

- **P: `verkauf`** (sales_order): Angebot anlegen → Positionen erfassen
  (optional, wiederholbar — der Zustand bleibt draft, der Schritt wird
  erneut angeboten) → bestätigen (Lieferung entsteht) | stornieren.
  `verkauf.zurueck_auf_angebot` ist bewusst prozessfrei: cancel → draft
  wäre eine Schleife im Graphen — es ist eine Korrektur, kein Ablauf.
  Toter Zustand `sent` steht auf der Unabgebildet-Liste. Das Paket
  gehört zu D2C-Hersteller und Händler (die Werkstatt bleibt schlank).
- **Fertigung, Version 2**: die Arbeitsgang-Schritte
  (`arbeitsgang_starten`/`_beenden`, optional, ohne Belegzustand — die
  Arbeitsgänge haben ihre eigene Maschine in mo_operations). Bewusst
  NICHT als Seed-Änderung, sondern als neue Version über
  `prozess_version_kopieren` → ergänzen → `prozess_version_aktivieren`
  IN der Migration — der erste Kunde der eigenen Versionsmaschine.
  Beide Schritte hängen direkt an „beginnen" (Zustand progress bleibt
  der Standort, solange gearbeitet wird; Wiederholung ergibt sich ohne
  Graph-Schleife). Fixture mit Arbeitsplatz + Arbeitsplan beweist
  Start/Ende samt verbuchter Ist-Zeit.
- NOCH_OHNE_PROZESS enthält nur noch die Lager-Aktionen (Transfers,
  Zählung/Inventur, Ausschuss, Beschaffung).

## Inline-Aktionen registriert (umgesetzt)

Die drei dokumentierten Inline-Seiten-Actions laufen jetzt über die
Registry: `versand.kartonage_speichern/_schalten/_loeschen`,
`versand.versandregel_speichern/_schalten/_loeschen/_verschieben`
(alle nur Admin, prozessfrei — Versand-Konfiguration) und
`integrationen.klaerfall_aufloesen` (neuer Katalog integrationen.ts) —
Letztere ist genau die Auflöse-Aktion, die der matching-Schritttyp der
Prozesse künftig referenziert. Die Seiten sind reine Transporte
(serverAktion); Validierung, Rechte und Audit sitzen im Torwächter, alle
drei sind über POST /api/aktion erreichbar. Die übrigen Inline-Actions
der Integrationen-Seite (Queue-Wartung: runJobs, retry, …) bleiben
bewusst außerhalb — sie schalten die Infrastruktur, keine Fachlichkeit.

## Inventur-Assistent + beleggebundene Folgeschritte (Migration 0045, umgesetzt)

Assistenten (beleglose Prozesse) können jetzt MITTEN im Ablauf auf einem
im Vorschritt erzeugten Beleg weiterarbeiten: das Ergebnis jedes Schritts
wandert in die Instanz (`daten->>'beleg_id'`), und eine beleggebundene
Aktion ohne explizite record_id nimmt diesen Beleg als Bezug — in
/api/aktion (instanz_id) genauso wie im Prozesstest-Interpreter. Erster
Kunde ist der **Inventur-Assistent** (`/p/inventur`, Bereich lager, in
allen Paketen): Zählung erfassen (erzeugt inventory_count) → Differenz
buchen (arbeitet auf genau dieser Zählung) → fertig; den
Shop-Inventarabgleich stößt der Quants-Trigger als Infrastruktur selbst
an. Die Fixture beweist, dass der Bestand exakt der Zählung folgt.
NOCH_OHNE_PROZESS: nur noch Transfers, Ausschuss, Beschaffung.

Auch die Dashboard-Kacheln sind seither eine Projektion der aktiven
Prozesse (Fertigung/Versand/Reparatur verschwinden mit ihrem Prozess;
Verkauf und Lager bleiben als Grundfunktionen) — Navigation und
Startseite folgen demselben Muster.

## Klärliste als Prozessschritt + Nachzügler-Heilung (Migration 0046, umgesetzt)

Der Shopify-Prozess hat als Version 2 (wieder über die Versionsmaschine)
seinen **matching-Schritt**: „Klärliste auflösen" zwischen Bestellung und
Verfügbarkeit, Klärtabelle `shopify_unmatched_lines`, Auflöse-Aktion
`integrationen.klaerfall_aufloesen`. Dazu die fehlende **Heilung**: ein
Auftrag, der wegen unbekannter SKU unbestätigt liegen blieb, bekommt beim
erneuten Import (Auflösung ruft ihn sofort an; sonst der nächste
Abgleich) die geklärten Positionen mit dem ECHTEN Shop-Preis nachgezogen
(`attached_at` hält die Übernahme idempotent fest) und wird bei Bezahlung
bestätigt — das deckt auch „erst importiert, später bezahlt" ab, was
vorher schlicht liegen blieb. Der Interpreter spielt matching-Schritte
durch (offene Zeile muss provoziert sein, Auflösung über den Torwächter,
Liste danach leer; ein Folge-Auslöser liefert den geheilten Beleg), und
die Fixture beweist den ganzen Weg: unbekannte SKU → Klärfall → Auflösung
→ Auftrag bestätigt → Label → Warenausgang → Shop-Rückmeldung, inklusive
gemerkter Zuordnung an der Variante.

**Die Restliste ist leer**: `NOCH_OHNE_PROZESS` enthält nichts mehr —
jede der Aktionen hat einen Prozessschritt oder ist BEGRÜNDET prozessfrei
(Korrekturen wie Transfer-Storno/-Retoure, Verwaltung, alternative
Einstiege wie die Beschaffung; Begründung als Kommentar am Katalogeintrag).

## Komponierte Prozesse (Migrationen 0049/0050, umgesetzt)

Drei BPMN-Konzepte im Beleg-als-Token-Modell — ohne Token-Engine:

- **Mehrfach-Starts**: ein Prozess darf mehrere Einstiege haben; die
  Validierung verlangt nur noch MINDESTENS einen Start, erreichbar sein
  muss jeder Schritt von irgendeinem Start aus.
- **Teilprozesse** (Schrittart `prozess`, Call-Activity-Äquivalent): ein
  Schritt verweist auf einen Kindprozess; der Kindbeleg hängt über die
  Beleg-Herkunft (origin) oder eine Fremdschlüsselspalte
  (`teilprozess_link {"spalte": …}`) am Elternbeleg. Solange der
  Teilprozess läuft, wird der Schritt wartend angeboten; sind alle
  Kindbelege am Ende (Semantik: ihr Prozess bietet nichts mehr an —
  `teilprozess_stand()`), rücken die Nachfolger nach. Jeder Teil bleibt
  einzeln testbar.
- **Beleg-Filter** (`prozesse.beleg_filter`, Bedingungssprache): mehrere
  Prozesse je Belegart; `prozess_fuer_beleg()` wählt (spezifische Filter
  gewinnen). Eingangs-Transfers → Wareneingang, Ausgangs-Transfers →
  Shop-Versand; die Transfer-Detailseite zeigt das passende Panel.

Pilot ist der **Einkauf** (V2): zwei Starts („Meldebestand erreicht" →
`lager.beschaffung_ausfuehren` mit der Regel als record_id | „Bedarf
erkannt" → Bestellung anlegen) laufen bei „Bestellen" zusammen; danach
Teilprozess **Wareneingang** (eigener Prozess am Eingangs-Transfer:
validieren/buchen, Storno als Ausstieg), Rechnung erstellen, Teilprozess
**Lieferantenrechnung** (bestehender Prozess bis „bezahlt"), Ende. Die
Fixtures spielen beide Starts und die ganze Kette end-to-end durch; der
Interpreter kennt Teilprozess-Schritte (Auslöser treibt den Kindbeleg,
danach müssen ALLE Kindbelege fertig sein) und die
record_id-Konvention für Anlage-Schritte an fremden Belegen.

Bewusste Grenzen: `purchase_orders.done` bleibt der manuelle
Sperr-Zustand (kein Automatik-Mapping); direkte Teilprozess-Rekursion
ist verboten, tiefere Zyklen zwischen Prozessen prüft die Aktivierung
noch nicht.

## Verkauf komponiert: Auftrag → Lieferung (Migrationen 0064/0065, umgesetzt)

Das Spiegelbild des Einkaufs-Piloten: Der Verkauf endete bisher an einer
offenen Kante („Lieferung läuft") — der Versand lief als eigener Prozess
DANEBEN, nicht IN der Kette. Jetzt hängt er als Teilprozess am
Ausgangs-Transfer, den `confirm_sales_order` mit der Bestätigung ohnehin
anlegt (genau wie die Bestellbestätigung den Eingangs-Transfer):
**Angebot → Positionen → Bestätigen → Teilprozess Lieferung → Ende**, der
Storno-Ausstieg bleibt. Der Auftrag ist erst fertig, wenn die Ware raus
ist, und das Diagramm zeigt dem Kunden seinen Ablauf von Anfang bis Ende.
Der Versandprozess heißt jetzt neutral **„Lieferung & Versand"** — sein
Beleg-Filter (origin_model = sales_order) deckt seit 0050 jeden
Verkaufsauftrag ab, nicht nur Shop-Bestellungen; der Code
`shopify_bestellung_versand` bleibt als technische ID (Instanzen und
Vorgänge referenzieren ihn).

Der Umbau legte einen echten Fehler frei: Der Versandprozess verlangte die
**Shop-Rückmeldung von jedem** Ausgangs-Transfer — auch von manuell
erfassten Aufträgen, die nie eine bekommen. Unsichtbar, solange der
Verkauf vorher endete; mit der Kette hätte jeder manuelle Auftrag ewig
gewartet. Die Kante konnte nicht danach fragen, ob der Auftrag aus dem
Shop kam, weil Bedingungen nur die Spalten des eigenen Belegs sehen — am
Transfer steht die Herkunft nur als origin_model/origin_id. Deshalb
reichert `prozess_beleg_daten()` Belege mit Herkunft jetzt generisch um
die Felder des Herkunftsbelegs an, flach unter dem Präfix **`herkunft_`**
(rein additiv, Tabellennamen weiter nur über den Modell-Katalog). Damit
trägt die Kante zur Rückmeldung die Bedingung
`herkunft_source = shopify`, der Schritt ist optional, und manuelle
Lieferungen sind mit dem gebuchten Warenausgang fertig.

Bewusste Grenze: Nach der Lieferung endet die Kette. Eine Abrechnung
fehlt, weil es kein Kundenrechnungs-Modul gibt (aus demselben Grund flog
in 0052 die invoice_status-Kachel). Kommt ein AR-Modul, kommt der
Abrechnungs-Teilprozess dahinter — wie im Einkauf.

## Belegsignale folgen dem Prozessschritt (Migration 0052, umgesetzt)

Felder wie `billing_status` bleiben als **Fakten** am Beleg (Historie,
Wieder-Einschalten findet alles wieder), aber ihre **Signalwirkung** —
„hier fehlt noch etwas" — gilt nur, solange der zugehörige Schritt Teil
des Ablaufs ist. `prozessschritt_aktiv(prozess, schritt)` ist die eine
Frage, die Oberflächen dafür stellen (Schritt in der aktiven Version
vorhanden und nicht per Override abgeschaltet). Gekoppelt sind bisher:

- Einkaufsliste + Bestelldetail: Spalte „Abrechnung", Karte „Rechnungen"
  und „Rechnung erstellen" hängen an
  `prozessschritt_aktiv('einkauf_wareneingang_rechnung','rechnung')`.
- Navigation: der Punkt **Beschaffung** (samt Zähler) erscheint nur mit
  aktivem Einkaufs- oder Fertigungsprozess — Vorschläge, die nirgendwo
  münden können, sind kein Signal. Meldebestände bleiben Daten.
- Verkaufsdetail: die Abrechnungs-Kachel (`invoice_status`) ist raus —
  es gibt kein Kundenrechnungs-Modul, das Signal zeigte ins Leere. Das
  Feld bleibt am Beleg; kommt ein AR-Modul, kommt die Kachel mit
  `prozessschritt_aktiv()` zurück.

## Konsistenz-Wächter beim Schalten (umgesetzt)

Teilprozess-Kanten sind harte Abhängigkeiten. Zwei Wächter in
`einstellungen.prozess_schalten` / `einstellungen.paket_aktivieren`:

- **Abschalten blockt**: ein Prozess, den ein aktiver Elternprozess als
  Teilprozess einbindet, lässt sich nicht abschalten — die Meldung nennt
  Elternprozess und Schritt. Erst den Eltern abschalten (oder den Schritt
  aus der Version nehmen).
- **Einschalten und Paketwechsel ziehen mit**: das Aktivieren eines
  Prozesses (und jedes Paket) aktiviert seine Teilprozesse transitiv
  mit — ein Paket, das den Einkauf nennt, bekommt Wareneingang und
  Lieferantenrechnung automatisch dazu; das Ergebnis nennt die
  mitgezogenen Prozesse. Zusätzlich weist der Paketwechsel (weich, kein
  Fehler) auf Schritte hin, deren Aktion in einen Bereich ohne aktiven
  Prozess zeigt — Belege daraus laufen ohne Prozessbegleitung.

Der statische Vollständigkeitstest prüft dieselbe Invariante am
Auslieferungszustand; die Wächter halten sie unter Laufzeit-Schaltungen.

## Werker-Sicht: was Lager- und Fertigungsmitarbeiter sehen (umgesetzt, ohne Migration)

Lager- und Fertigungsmitarbeiter arbeiten Belege ab; Stammdaten,
Bestandsübersichten und alles mit Geld gehören dem Büro (Entscheidungslog
2026-11-29). Geregelt ist das in der Rollenmatrix
(`src/modules/auth/permissions.ts`) über **feine Bereiche**, die nur
Administrator und Büro haben:

| Feiner Bereich | Was dahinter liegt |
|---|---|
| `stuecklisten` | Stücklisten, Arbeitsplätze |
| `bestand` | Bestand, Bewertung, Beschaffung, Lose & Serien, Inventur |
| `tickets` | Ticketliste und Ticket (melden darf weiter jeder: `fehler`) |
| `vorgaenge` | Anfragen/Vorgänge, z. B. die Reparaturanfrage |
| `kosten` | Preise, Kosten, Umsätze auf Belegseiten |

Dazu sehen beide Rollen die **Produkte** nicht mehr (früher lesend).

**Was bleibt:** Übersicht (ohne Umsatz), Scannen, Aufgaben, Zeiterfassung,
„Fehler melden"; Lager: Transfers, Zulauf, Versand, Kommissionieren,
Retouren, Reparaturen; Fertigung: Fertigungsaufträge, Montage-Übersicht,
Reparaturen.

**Wo es greift — überall dieselbe Matrix:**

- **Seiten:** `requireArea(<feiner Bereich>)` — auch die direkte Adresse
  führt zurück auf die Übersicht („dafür fehlt die Berechtigung").
- **Menü, Befehlsfeld, Übersicht, Suche, Scan-Feld:** zeigen nur, was die
  Rolle sehen darf; ein gescannter Artikel-Barcode oder eine
  Anfragenummer öffnet für Werker nichts.
- **Aktionen:** die Aktionen der gesperrten Seiten tragen in der Registry
  `verlangt: <feiner Bereich>` — der Torwächter weist sie auf jedem
  Transportweg ab (geschlossene Liste in `tests/werker-sicht.test.ts`:
  Stücklisten- und Arbeitsplatzpflege, Zählung/Inventur, Meldebestände,
  Beschaffen, Eröffnungsbewertung, Ticketstatus, Anfrage annehmen).
- **Beträge auf den verbleibenden Seiten** (`kosten`): Lohn- und
  Herstellkosten am Fertigungsauftrag, Nebenkosten am Wareneingang,
  Shop-Betrag an der Retoure, Versicherungswert am Versand.
- **Links:** Artikel-, Kontakt-, Los- und Anfragenamen bleiben als Text
  stehen, sind aber nur für die Rollen ein Link, die das Ziel sehen
  (`BereichsLink`).
- **Kundensuche in Auswahlfeldern** (seit 2026-12-06): `GET /api/auswahl`
  gibt die E-Mail eines Partners nur mit dem Recht `kontakte` aus und
  durchsucht sie nur dann (`partnerSuche` in
  `src/modules/kontakte/partner-auswahl.ts`). Werker finden Kunden für
  „Neue Reparatur" und „Retoure anlegen" weiter über Name und Ort.

Folge im Ablauf: eine **Reparaturanfrage nimmt das Büro an**; Lager und
Fertigung sehen erst den Reparaturauftrag (RMA-Nummer, Retourenlabel).

Wächter: `tests/werker-sicht.test.ts` (Matrix, Schranke jeder gesperrten
Seite, Aktionsliste, „die Arbeit am Beleg bleibt erlaubt") und
`tests/prozesse/werker-sicht.test.ts` (Befehlsfeld).

## Befugnisse + Bestellfreigabe (Migration 0056, umgesetzt)

Rechte auf Prozessschritte, personengebunden — die Bereichsmatrix bleibt
der Sicherheitsboden darunter:

- **users.befugnisse** (z. B. `einkauf:freigabe`): Zusatzrechte je
  Benutzer, vergeben in der Benutzerverwaltung (Katalog in
  `permissions.ts` → BEFUGNISSE). Orthogonal zur Rolle — ein
  Büro-Mitarbeiter kann Freigeber sein, ein anderer nicht.
- **prozess_schritte.befugnis** (+ Override je Firma): ein Schritt kann
  neben `rollen` eine Befugnis verlangen. Der **Torwächter erzwingt das
  hart auf jedem Transportweg** (Knopf auf der Belegseite, /api/aktion,
  KI-Chat) — nicht nur im Prozess-Panel. Admin besteht immer. Die
  Versionskopie nimmt die Spalte mit; der KI-Entwurf kann sie setzen.
- **Pilot Bestellfreigabe**: Limit als Einstellung
  (`settings freigaben.einkauf_limit`, netto; leer = aus — nichts ist
  hartkodiert, Pflege auf /einstellungen). Der Riegel sitzt als Trigger
  an der Statusmaschine: draft/sent → purchase geht über dem Limit nur
  mit vorliegender Freigabe. `purchase_order_approve()` gibt frei (einmal,
  nur offene Bestellungen, mit Audit); Positionsänderungen lassen die
  Freigabe erlöschen — freigegeben wurde eine Summe, kein Beleg. Der
  Schritt „Bestellung freigeben" (Einkauf V6, optional, Befugnis
  `einkauf:freigabe`) macht das im Diagramm sichtbar und konfigurierbar.

Jede künftige Freigabe (Gutschrift, Rabatt, Fertigungsstorno) ist damit
nur noch: Befugnis in den Katalog, Schritt mit Befugnis in den Prozess.

## Daily Routine: Befehlsfeld, Ad-hoc-Masken, Lern-Gedächtnis (0057, umgesetzt)

Task-first statt Kachel-Moloch — man kommt ins System, um EINEN Task zu
machen:

- **Befehlsfeld** im Zentrum der Übersicht: Aktionen und Seiten matchen
  sofort und lokal (kein LLM im heißen Pfad), Belege per entprellter
  Suche (`/api/suche`, rollengefiltert), und wenn nichts passt, geht der
  Freitext an den KI-Agenten (`/ki?frage=…`, stellt die Frage
  automatisch).
- **Ad-hoc-Masken** `/aktion/<name>`: jede frei gebundene Registry-Aktion
  bekommt ihre GENERIERTE Maske (dieselbe Feldmaschine wie das
  Prozess-Panel, `aktionsAngebot()`), sofort offen, abgeschickt über den
  Torwächter. Deterministisch und in Millisekunden — die KI ist
  Dolmetscher (Absicht → Aktion), nicht Maskenbauer.
- **Lern-Gedächtnis je Benutzer** (`nutzungs_zaehler`): der Torwächter
  zählt ausgeführte Aktionen, das Befehlsfeld gemeldete Seiten
  (`/api/nutzung`, nur 'seite' — Aktionszähler sind nicht von außen
  hochtreibbar). Häufiges steht als Chips unterm Feld und boostet das
  Ranking. Überlebt den Demodaten-Neustart (BEHALTEN-Liste), fällt mit
  dem Benutzer.
- **Signalkarten „Heute anstehend"**: nur Karten mit Handlungsbedarf
  (Freigaben, überfälliger Zulauf, Integrationsfehler, Versandbereit,
  Beschaffung, Abwesenheitsanträge, Tickets) — rollen- und
  prozessgefiltert. Keine Signale: eine grüne Zeile, sonst nichts.
- **Seit 2026-10-01 auch Reparaturen, Fertigung und Anfragen:** je
  Vorgangs-Prozess mit offenen Vorgängen eine Karte (z. B. „Reparaturanfrage:
  offen", violett — wartet auf Entscheidung), dazu Reparaturen erwartet
  (angenommen, Gerät noch nicht da: „neu", „wartet auf Gerät"), in Arbeit
  (Gerät da, bestätigt, in Reparatur) und fertig zum Rückversand, fällige bzw. offene Fertigungsaufträge, „Label da,
  nicht ausgebucht", heute erwartete Wareneingänge, neue Lieferanten-Mails
  und fällige Wiedervorlagen. „Offen" leitet `offeneVorgaenge()` aus dem
  Prozessgraphen ab (der Zustand bietet noch eine Aktion an) — dieselbe Zahl
  steht als Zähler am Prozess-Menüpunkt und an „Vorgänge".
- **„Deine Aufgaben" (0104)** ist die erste Kachel unter „Heute anstehend":
  was ein Mensch dir oder deinem Team aufgetragen hat — als Zahl (plus
  „n fällig"), Klick führt auf `/aufgaben` zum Abhaken (seit 2026-10-15; die
  Liste auf der Übersicht war zu unübersichtlich; Details:
  [module/personal.md](module/personal.md#aufgaben-für-mitarbeiter-aufgaben-0104)).
- **Strg/Cmd+K überall**: dasselbe Befehlsfeld als Overlay auf jeder
  Seite (Knopf ⌘K in der Kopfleiste), gemeinsamer Katalog in
  `modules/befehle.ts`.
- **Beleg + Aktion in einem Zug**: „P01670 freigeben" matcht die JETZT
  möglichen Prozessschritte des Belegs (`prozess_naechste_schritte`,
  rollengefiltert). Parameterlose Schritte laufen nach Rückfrage direkt
  (Torwächter prüft), mit Feldern geht es zur Belegseite.
- **KI-Zuruf an der Ad-hoc-Maske**: „ist aber Lieferant" →
  `/api/ki/aktion/aendern` schreibt den Feldsatz um (gegen dasselbe
  Schema geprüft), die Maske baut sich in Echtzeit um — ausgeführt wird
  weiterhin nur über den Absende-Knopf.

## PWA, Spracheingabe, deutsche Feldbeschriftungen (umgesetzt)

Das ERP fühlt sich installiert wie eine native App an — und man kann
hineinsprechen:

- **PWA-Installation**: `src/app/manifest.ts` liefert das Web-App-Manifest
  (`display: standalone`, Icons 192/512 + maskable, generiert in
  `public/`), `layout.tsx` trägt die `appleWebApp`-Metadaten und den
  Viewport (`viewportFit: cover`, Theme-Farbe hell/dunkel). Damit bieten
  Chrome/Edge den Installieren-Knopf an, auf iOS „Zum Startbildschirm" —
  randlos, ohne Browserleiste. Bewusst OHNE Service-Worker-Caching: ein
  ERP zeigt live Daten, nie einen alten Bestand aus dem Cache.
- **Composer im Claude-App-Stil** (`.composer` in `globals.css`): eine
  runde Kapsel mit Eingabefeld, Mikrofon und Senden-Pfeil INNEN — benutzt
  vom Befehlsfeld (Übersicht + Strg/Cmd+K), vom KI-Chat und von der
  Zuruf-Zeile der Ad-hoc-Masken. Auf dem Handy sitzt das
  Dashboard-Befehlsfeld fixiert unten am Daumen (Safe-Area beachtet), die
  Treffer klappen nach oben auf.
- **Spracheingabe über Whisper** (`src/components/spracheingabe.tsx` +
  `/api/transkription`): der Browser nimmt nur noch AUF (MediaRecorder,
  Auto-Stopp nach 90 s), transkribiert wird serverseitig über die
  OpenAI-Audio-API (`modules/ki/transkription.ts`, Modell per
  `TRANSKRIPTION_MODELL`, Standard `whisper-1`) — keine
  Browser-Raterei, ein Modell für alle Geräte. Klick startet die
  Aufnahme (Puls), zweiter Klick stoppt, der Text landet im Feld;
  abgeschickt wird bewusst per Hand (Enter oder Pfeil). Ohne
  `OPENAI_API_KEY` oder Mikrofon-API erscheint der Knopf gar nicht.
- **Deutsche Feldbeschriftungen**: das `TEXTE`-Wörterbuch in
  `schema-felder.ts` deckt alle ~175 Formularfelder der Registry ab
  (`list_price` → „Verkaufspreis (netto)", `uom_id` → „Einheit",
  `street` → „Straße" …) — generierte Masken sprechen durchgehend
  Deutsch, nicht mehr Spaltennamen-Englisch.

## Finanzen: Cashflow, Verträge, Darlehen, Steuern, Prognose (0058–0061, umgesetzt)

Die Geldseite des ERP — gebaut für eine Frage: **wie viel Fremdkapital
braucht der Wareneinkauf in den nächsten 12 Monaten?** Vier Migrationen,
je einzeln releasebar:

- **Zahlungsregister (0058)**: `zahlungen` ist das Ist — jede Bewegung mit
  eingefrorenem Kurs und `betrag_eur` als Rechenwahrheit, Storno statt
  Löschen. `bankkonten` + manuelle `kontostaende`-Anker (kein Bankimport);
  `finanz_saldo()` = Anker + Zahlungen danach. Teilzahlungen auf
  Lieferantenrechnungen mit **Anrechnungsregel**: Zahlplan-Raten derselben
  Bestellung mindern den offenen Rechnungsbetrag (30/70-Fälle zählen nie
  doppelt). `zahlplan_raten` je Bestellung (Anteil ODER Betrag, Auslöser
  Bestellung/Verschiffung/Ankunft/Termin, Versatz); `pay_vendor_bill` ist
  jetzt ein Wrapper um `zahlung_erfassen` — der Prozess „Lieferantenrechnung"
  schreibt unverändert, aber ins Register. `finanz_faellig(bis)` sammelt
  alles Anstehende (exists-Weiche: je Bestellung zählt ENTWEDER Zahlplan
  ODER Rechnung).
- **Verträge (0059)**: Fixkosten als `vertraege` (VT/, Intervall, Zahltag,
  Mindestlaufzeit = rollierende Verlängerung, Kündigungsfrist). Die
  Kündigungs-Mathematik (`vertrag_naechstes_kuendbar_zum`,
  `vertrag_kuendigung_ansteht` mit Vorlauf aus settings) speist das violette
  Signal „Kündigungsfrist läuft ab"; `vertrag_zahlungen_bis` projiziert die
  Termine in die Prognose. Ein Prozess `vertrag_fixkosten`
  (anlegen → kündigen) in allen Paketen; „beendet" setzt der Tageslauf.
- **Darlehen + Steuern (0060)**: `darlehen` mit generiertem Tilgungsplan
  (Annuität A=S·i/(1−(1+i)^−n), lineare Rate, endfällig;
  Regenerier-Riegel sobald Raten bezahlt sind), Auszahlung bucht die
  Einzahlung ins Register. `steuerzahlungen` (USt/GewSt/KSt, negativ =
  Erstattung, unique je Art+Zeitraum); `ust_zahllast_vorschlag(monat)`
  rechnet Umsatzsteuer − Vorsteuer aus den Belegen und wird per Klick (oder
  Cron) als Termin übernommen — gebucht wird nie automatisch.
- **Umsatzplan + Prognose (0061)**: `umsatzplan` (Monat × best/base/worst,
  Vorschlag = Vorjahresmonat × Trend, Handeingaben gewinnen dauerhaft; der
  Trend gilt seit 0126 nur bei vollständigem Vorjahresfenster, sonst 1).
  `finanz_prognose(szenario, raster)` über 13 Wochen oder 12 Monate:
  Planumsatz taggenau mit Kanal-Split (historische Shopify-Quote) und
  Zahlungsversatz; Bestellabflüsse aus drei DISJUNKTEN Quellen (offene
  Zahlplan-Raten, offene Rechnungen ohne Zahlplan, Restobligo bestätigter
  Bestellungen — Raten und Restobligo seit 0123 nur aus bestätigten, auch
  gesperrten Bestellungen, nie aus Anfragen/Entwürfen);
  Verträge/Darlehen/Steuern; USt-Automatik
  (`ust_zahllast_quote_pct` × Planumsatz) nur für Monate ohne erfasste
  Zeile. Herzstück ist das **kumulative Deckungskonto** der
  Wareneinsatz-Quote: Soll C_t = Σ Quote × Planumsatz, Deckung D =
  Bestandswert + Zulaufwert bestätigter Bestellungen, Abfluss = ΔR mit
  R_t = max(0, C_t − D). Ware, die da oder konkret bestellt ist, zählt
  nie doppelt — eine neu erfasste Bestellung wandert von der Quote zu den
  konkreten Zahlungen. `finanz_unterdeckung()` = Fremdkapitalbedarf
  (Tiefpunkt gegen Liquiditätspuffer) — violett im Cockpit und als
  Dashboard-Signal. Alle Quoten/Sätze/Zahltage im settings-Schlüssel
  `finanzen`, pflegbar unter Einstellungen → Finanzen; nichts ist im Code
  festgelegt.

Rechte: Bereich `finanzen` sehen nur Admins oder Träger der Befugnis
`finanzen:zugriff` (`BEFUGNIS_AREAS` in `permissions.ts` — Gehälter gehen
nicht jede Büro-Rolle an). Cron `?task=finanzen` (täglich 5 Uhr) beendet
abgelaufene Verträge, legt den USt-Vorschlag des Vormonats an und zieht
die Umsatzplan-Vorschläge nach — idempotent. Tests: Anrechnung,
Fälligkeits-Auslöser, Kündigungsfristen, Tilgungs-Mathematik,
USt-Nachrechnung und die vier Deckungskonto-Prüffälle auf neutralisierter
Datenlage (`tests/finanzen.test.ts`).

Querverweise (seit 2026-10-01): Partner (Fällig-Liste, Register, Darlehens-
geber, Vertragspartner) führen zum Kontakt; die Partner-ID der Fällig-Liste
leitet die Seite aus `quelle`/`ref` von `finanz_faellig` ab (ein Join je
Art, die Funktion bleibt unverändert). Im Register führt die Quelle zum
Beleg der Zahlung (Lieferantenrechnung, Bestellung des Zahlplans, Vertrag,
Darlehen, Steuern).

## Finanz-Import: Grunddaten Zeile für Zeile (umgesetzt, ohne Migration)

Wie die Finanz-Grunddaten einer Firma in KRNL kommen, ohne vierzig Masken
von Hand auszufüllen und ohne etwas ungesehen einzuspielen
(Entscheidungslog 2026-11-30). Seite: **Finanzen → Import**
(`/finanzen/import`).

**Ablauf.** Importdatei wählen — gelesen wird sie im Browser, gespeichert
wird dabei nichts. Danach steht jede Zeile einzeln zur Prüfung: Herkunft,
Quelle und Hinweis oben, die Felder zum Ändern darunter, darunter die
Rechenprobe (Rate eines Darlehens, Monatsbetrag eines Jahresvertrags,
Brutto des Planumsatzes) und der Vergleich mit dem Bestand („bisher 30",
„schon in KRNL: VT/00006"). Je Zeile **Übernehmen** oder **Auslassen**; ein
Sammelknopf fehlt mit Absicht. Der Prüfstand liegt im Browser
(`localStorage`), ein Neuladen wirft die Arbeit nicht weg.

**Zeilenarten** (`src/modules/finanzen/import-format.ts`):

| Art | Entsteht | Doppelt? |
|---|---|---|
| `konto` | Bankkonto, mit Betrag auch der Kontostands-Anker (Stichtag leer = heute) | Konto je Name einmal; ein neuer Stand überschreibt |
| `vertrag` | Fixkosten-Vertrag wie „Vertrag anlegen" | je Name einmal (beendete zählen nicht) |
| `darlehen` | Darlehen mit Tilgungsplan; `stand: geplant` oder `laufend` | je Name einmal |
| `steuer` | Steuertermin | je Art und Zeitraum einmal |
| `plan` | Planumsatz netto für jeden Monat `von`–`bis` eines Szenarios (höchstens 36) | überschreibt, gilt danach als Handeingabe |
| `parameter` | eine Stellschraube der Prognose | überschreibt nur diese eine |

**Laufendes Darlehen.** `stand: laufend` übernimmt ein Darlehen, das es
schon gibt: Raten bis `raten_bezahlt_bis` gelten als bezahlt, **ohne**
Eintrag im Zahlungsregister — Auszahlung und alte Raten lägen sonst als
Zahlungen vor dem Kontostands-Anker und verfälschten den Kassenstand. Ist
die Restlaufzeit unbekannt, trägt man die Restschuld von heute als Betrag
und die restlichen Monate als Laufzeit ein. `stand: geplant` ist der
Normalfall der Einzelseite: die Auszahlung zählt als Zufluss der Prognose.

**Datei.** JSON, Format `krnl-finanzimport`, Version 1; Beispiel mit jeder
Zeilenart: `docs/vorlagen/finanzimport-beispiel.json` (ein Wächter-Test
hält es lesbar). Jede Zeile hat `schluessel` (stabil, daran hängt der
Prüfstand), `art`, `herkunft` (`angabe` | `rechnung` | `schaetzung` |
`offen`), optional `quelle` und `hinweis`, und `daten` mit den Feldern der
Art. Werte dürfen fehlen (`null`) — eine offene Zeile wird in der Prüfliste
ausgefüllt. Streng ist erst die Zeile, die übernommen wird: dieselben
Regeln wie die Einzelaktionen, geprüft im Browser und noch einmal im
Torwächter.

**Aktion.** `finanzen.import_zeile_uebernehmen` (frei, prozessfrei, nur
Administratoren): eine Zeile, eine Transaktion, ein Eintrag im
Aktionsverlauf. Angelegt wird über die Funktionen der Einzelaktionen
(`finanzen-ausfuehren.ts` nimmt dafür wahlweise eine Transaktion entgegen).

## Einkaufsplanung im Cashflow + EK-Preise je Stückliste (Migration 0150, umgesetzt)

„Was macht diese Bestellung mit der Kasse?" — beantwortet auf der
Cashflow-Seite, bevor im Einkauf irgendetwas entsteht (Entscheidungslog
2026-11-30).

**Planbestellungen** (`planbestellungen`): Bezeichnung, optional Artikel ×
Menge × EK-Preis, Betrag in Euro, Zahltag. Sie sind keine Belege — kein
Einkauf, kein Lager, kein Shop; sie zählen nur in der Prognose. Aktionen
(Bereich Finanzen, frei, prozessfrei): `finanzen.planbestellung_anlegen`
(fester Betrag ODER Artikel und Menge; ohne Preisangabe gilt der
Einkaufspreis des Artikels, ohne Preis wird abgewiesen),
`…_verschieben` (neuer Zahltag), `…_entfernen`. Ein Zahltag in der
Vergangenheit wird abgewiesen.

**Die Fläche** (Karte „Einkaufsplanung" unter der Prognose): eine
Zeitleiste mit einem Feld je Monat bzw. Woche — Endsaldo, darunter
„−X durch Planung", darin die Planbestellungen. Unten die Ablage: Stückliste
wählen, Stückzahl angeben, die Teile erscheinen mit Bedarf (Stückzahl ×
Menge je Stück, überschreibbar), EK-Preis und Betrag; daneben ein freier
Betrag. Ziehen in ein Feld plant ein, Ziehen in ein anderes verschiebt.
Ohne Ziehen: „einplanen in" am Teil, ◀ ▶ × an der Planbestellung. Ablegen
heißt: Zahltag = erster Tag des Zeitraums, im laufenden nie vor heute
(`src/modules/finanzen/einkaufsplanung.ts`).

**Rechenweise** (`finanz_prognose_kern`, voller Körper aus 0123 plus
Schalter `p_mit_planung`): eine Planbestellung zählt wie eine bestätigte
Bestellung — die Zahlung im Zahlmonat (Spalte `aus_bestellungen`), ihr Wert
im Deckungskonto der Wareneinsatz-Quote. Der Einkauf wird vorgezogen, nicht
verdoppelt: die Summe der Auszahlungen im Zeitraum bleibt gleich, der
Verlauf dazwischen sinkt. Was nach dem Zeitraum bezahlt würde, deckt und
zahlt nicht. `finanz_prognose(szenario, raster, perioden)` ist unverändert
aufrufbar und rechnet MIT Planung (Seite, `finanz_unterdeckung`, KI); die
Seite fragt den Kern zusätzlich ohne Planung — daraus die Wirkung je
Zeitraum und die gestrichelte Vergleichslinie im Diagramm.

**EK-Preise je Stückliste** (`/fertigung/stuecklisten/<id>/preise`, Knopf
„EK-Preise" an der Stückliste): je Artikel der Stückliste eine Zeile mit
Menge je Stück, Bestand, heutigem Wert und einem Preisfeld; „Wert neu"
zeigt, was der Bestand nach dem Speichern wert ist; oben die
Materialkosten je gefertigtem Stück als Spanne über die Ausführungen.
Gespeichert wird alles Geänderte in einem Zug mit
`produkte.ek_preise_setzen` (alles oder nichts, je Artikel ein Eintrag im
Verlauf, kein Shop-Nachzug). Das Feld ist der „Einkaufspreis (Standard)"
des Artikels — er gilt in allen Stücklisten, wird auf den Cent geführt,
und sein Setzen bewertet vorhandenen Bestand neu (0088). Ein leeres Feld
ändert nichts. Eine eingefügte Liste „Artikelnummer, Preis" (aus Excel
kopiert, mit Semikolon oder Doppelpunkt) füllt die Felder vor
(`src/modules/finanzen/ek-preise.ts`); Unbekanntes und Unlesbares wird
genannt.

## Umsatzplan je Produkt (Migration 0151, umgesetzt)

Der Umsatzplan lässt sich je Produkt planen — Stück im Monat mal Nettopreis
— statt nur als Monatssumme (Entscheidungslog 2026-11-30). Seite:
**Finanzen → Umsatzplan**, Karte „Planung je Produkt" über den Planwerten.

**Planprodukte** (`planprodukte`, `planprodukt_artikel`): Name, Nettopreis
und die Artikel, die dazu zählen (z. B. alle Farben einer Tastatur). Art
`stueck` rechnet Menge × Preis, Art `pauschal` ist ein Nettobetrag je Monat
für das übrige Sortiment. Ein Artikel zählt in genau einem Planprodukt.
Ohne Preisangabe setzt die Anlage den Durchschnittspreis aus dem Ist
(`planprodukt_ist(monate)`: bestätigte Aufträge der zugehörigen Artikel,
Stück und Nettoumsatz je Monat).

**Die Tabelle:** oben das Szenario (Worst · Basis · Best) und der
Planumsatz im Zeitraum. Je Produkt: Preis netto, der Ist der letzten
Monate, die Annahme je Monat für alle drei Szenarien mit „Für alle Monate",
darunter „Schnitt aus dem Ist vorschlagen" (Basis = Schnitt der vollen
Monate, Worst/Best über `best_aufschlag_pct`/`worst_abschlag_pct`), dann 13
Monatsfelder für das gewählte Szenario. Gespeichert wird beim Verlassen
eines Feldes. Die Fußzeile zeigt den Nettoumsatz je Monat — genau der Wert,
der im Umsatzplan steht (`src/modules/finanzen/produktplan.ts`).

**Aktionen** (Bereich Finanzen, frei, prozessfrei):
`finanzen.planprodukt_anlegen`, `…_aendern` (nur die angegebenen Felder;
das Formular schickt die Artikelliste mit einem Marker, damit Umbenennen sie
nicht leert), `…_entfernen`, `…_mengen_setzen` (Monat oder Zeitraum, je
Szenario; höchstens 36 Monate, nicht in der Vergangenheit).

**Wirkung:** nach jeder Änderung schreibt `umsatzplan_aus_produkten` die
Summe je Monat für alle drei Szenarien als Handwert in `umsatzplan` — für
den laufenden und alle künftigen Monate, in denen es Produktmengen gibt.
Hat ein Planprodukt für Worst oder Best keine eigene Menge, gilt seine
Basis (im Feld steht sie blass) — sonst fehlte es dort ganz, und „Best"
könnte unter „Basis" liegen. Der Cashflow
(`finanz_prognose`) liest unverändert nur den Umsatzplan. Wer eine
Monatssumme unten von Hand überschreibt, verliert sie mit der nächsten
Änderung an einem Planprodukt dieses Monats.

## Controlling: Ist, Fest, Plan — Phase 1 (Migration 0152, umgesetzt)

Finanzen rechnete nur mit Plan; der Umsatz aus dem Verkauf stand nirgends
(Entscheidungslog 2026-12-01). **Grundsatz:** jede Zahl ist **Ist** (aus
Belegen), **Fest** (steht fest, kommt noch) oder **Plan** (Annahme).
Vergangenheit ist Ist, der laufende Monat ist Ist bis heute plus Plan für
den Rest, die Zukunft ist Fest plus Plan. Phase 1 macht das Ist sichtbar;
die weiteren Phasen stehen im Entscheidungslog.

**Ein Monatsbegriff.** `bestelltag(zeitstempel)` ist der Tag einer
Bestellung in deutscher Zeit. Umsatz-Ist, USt-Vorschlag und das Ist je
Planprodukt schneiden damit gleich. Umsatz zählt nach **Bestelldatum**
(der Kunde zahlt bei der Bestellung), bestätigte Bestellungen, netto.

**Finanzen → Umsatz** (vorher „Umsatzplan", `/finanzen/plan`):

- **Ist und Plan (Basis)**: eine Zeitachse — sechs Monate zurück das Ist,
  der laufende Monat mit beidem, zwölf Monate voraus der Plan.
- **Ist aus dem Verkauf**: je Monat und Planprodukt (`umsatz_ist()`), bei
  Stück-Produkten mit Stückzahl. Was keinem Planprodukt zugeordnet ist —
  andere Artikel, Versand, Rabatte —, steht in **„Übriges"**; die Summe ist
  damit immer der Umsatz des Verkaufs (`verkauf_ist_monate()`). Darunter
  Bestellungen und Brutto. Eine aufklappbare Liste zeigt die größten nicht
  zugeordneten Artikel — der Hinweis, welche Planprodukte fehlen.
- **Laufender Monat**: Ist bis heute gegen den Plan anteilig bis heute
  (nach Tagen), mit Abweichung in Euro und Prozent.
- Planung je Produkt und Planwerte wie bisher darunter.

**Finanzen → Cashflow** (`finanz_cashflow()`; `finanz_prognose()` und
`finanz_prognose_kern()` rechnen mit denselben Regeln weiter):

- **Verkauf (Ist)**: die letzten Monate mit Bestellungen, netto,
  Umsatzsteuer, brutto — und was seit dem jüngsten Kontostand bestellt wurde.
- **Feste Einzahlungen**: Bestellungen **nach dem Stichtag der
  Kontostände** kommen mit dem Auszahlungsversatz (Shop-Zahlungen:
  `shopify_versatz_tage`, PayPal und Shopify Payments wöchentlich = 7;
  sonst `rechnung_versatz_tage`). Was bis zum Stichtag bestellt wurde,
  steckt in den Kontoständen — dazu gehören das PayPal- und das
  Shopify-Payments-Konto. Ohne Kontostand zählen Bestellungen ab heute. Die
  Spalte Einzahlungen nennt „davon fest".
- **Plan ab morgen**: bis heute zählt das Ist, der Planumsatz erst ab dem
  Folgetag — nichts zählt doppelt.
- **Umsatzsteuer aus dem Ist**: für Monate ohne USt-Termin (Vormonat,
  laufender Monat) gilt bis heute die Umsatzsteuer der Bestellungen minus
  Vorsteuer, für die Tage ab morgen die Quote auf den Plan. Vorher sprang
  die Zahl am Monatsersten vom Plan auf das Ist.
- **Versand und Gebühren** (Quote) fallen auch auf die festen Bestellungen
  an.
- **Warnungen**: überfällige, nicht abgehakte Steuertermine (sie zählen als
  sofort fällig) und Kontostände, die älter als 14 Tage sind oder
  unterschiedliche Stichtage haben.

**Grenze:** Auszahlungen der Vergangenheit kennt KRNL nur aus dem
Zahlungsregister — es gibt keinen Bankimport. Der Rückblick zeigt deshalb
den Verkauf, keinen vollständigen Ist-Cashflow; der Anker bleibt der
Kontostand.

**Fehler behoben:** `ust_zahllast_vorschlag()` verglich den Zeitstempel der
Bestellung mit dem Datum des Monatsletzten und ließ den letzten Tag des
Monats aus. Die Migration rechnet offene, noch nicht fällige Vorschläge neu
(mit Vermerk in der Notiz); fällige und bezahlte Termine bleiben.

Rein und getestet: `finanzen/umsatz-ist.ts` (`tests/umsatz-ist.test.ts`),
Datenbank `tests/prozesse/controlling-ist.test.ts`.

## Sprachmodus /sprechen: Echtzeit-Gespräch mit Sammel-Transaktion (0062, umgesetzt)

Freisprech-Dialog wie mit einem Gaming-Assistenten — „Ich zähle 788 Switches
Gateron Blue, was hast du im System?" → gesprochene Sofort-Antwort. Technik:
**OpenAI Realtime** (Speech-to-Speech), WebRTC direkt Browser ↔ OpenAI; der
Server (`/api/sprechen/session`) mintet nur kurzlebige Client Secrets
(`SPRECHEN_MODELL`, Standard gpt-realtime-2.1; `SPRECHEN_STIMME`). Kein
API-Key im Client. **Achtung Kosten:** Realtime rechnet Audio-Tokens ab
(Input je 100 ms, Output je 50 ms) — lange Gespräche kosten spürbar; nach
fünf Minuten Stille trennt der Client selbst.

Kernprinzip **Sammeln statt Sofort-Buchen**: Lesewerkzeuge antworten live
(`produkt_bestand` — unscharfer Resolver mit Wortstamm-Suche und Bestand;
`aktionen_suchen` — der Registry-Katalog (ki-Aktionen), rechtegefiltert,
Felder mit deutschen Labels; `datenfrage` — kleines Anthropic-Modell mit Schema-Doku +
Read-only-SQL, nur bei gesetztem ANTHROPIC_API_KEY). Schreibwünsche landen
über `vorgang_sammeln` NUR in der Sammel-Transaktion der Sitzung
(`sprach_vorgaenge`, Status offen) — Schema und Rechte werden beim Sammeln
sofort geprüft (Torwächter, die Stimme meldet Lücken), gebucht wird nichts.
Nach dem Beenden zeigt `/sprechen` die **Prüftabelle**: Zeilen mit
angesagter Zusammenfassung, Zählmengen korrigierbar, Verwerfen je Zeile,
dann **„Alle offenen buchen"** — sequenziell über
`aktionAusfuehrenGeprueft`, Zählungen als Kette erfassen → buchen (der
Bestands-Wächter von `inventory_apply` greift im Buchungsmoment). Nicht
gebuchte Sammlungen warten beim nächsten Besuch als „offene Sammlung".

Oberfläche: das KRNL-Hexcore ist die einzige Zustandsanzeige (pulsiert beim
Hören, atmet beim Antworten), darunter ein kompaktes Live-Log mit den
besprochenen Werten statt eines Volltranskripts. **Hosentaschen-Modus** für
In-Ears: app-seitig schwarz + berührungsgesperrt (Doppeltipp entsperrt),
Wake Lock hält den Schirm — bewusst keine echte OS-Sperre, die würde auf
iOS das Mikrofon kappen. Jede Sitzung hinterlässt ein Protokoll
(`sprachprotokolle` + `…_eintraege`: Transkript client-gepuffert,
Werkzeug-Einträge serverseitig); die KI-SQL-Sperrliste deckt die
Protokolltabellen ab. Sichtbar für Bereich `ki`, Aktionen können nie mehr
als die Rolle des Sprechers (Torwächter, nurAdmin, Befugnisse).

Das Sprechen ist der **Kern-Einstieg** ins ERP, keine Randnotiz: der
Sidebar-Eintrag steht ganz oben neben der Übersicht, und der KI-Chat
(Slide-out im Header wie Seite `/ki`) kann beides — tippen UND reden. Der
Hexcore-Knopf im Composer öffnet den **Buddy-Modus**: dieselbe Sprachsitzung
als Vollfläche im Chat (wie der Voice-Mode der Claude-/ChatGPT-Apps), nach
dem Beenden führt ein Hinweis zur Prüftabelle auf `/sprechen`. Die
Sitzungslogik lebt dafür in einem geteilten Hook
(`sprechen/nutze-gespraech.tsx`) — Seite und Buddy sind nur zwei
Oberflächen derselben Sitzung.

## Prozess-Werkstatt (/prozesse/werkstatt): mit dem Agenten bauen

Prozesse entstehen nicht nebenbei im Alltags-Chat, sondern in der
**Werkstatt** (Einstieg: violetter Knopf auf /prozesse, Befehlsfeld
„Prozess-Werkstatt"; Bereich `einstellungen`): Der KI-Chat läuft dort im
**Werkstatt-Kontext** — der Agent wird zum Prozess-Architekten
(`werkstattSystemZusatz()` aus `src/modules/ki/wissen.ts`: Bestand per SQL
nachschlagen und als Tabelle zeigen, Schrittliste bestätigen lassen,
Entwürfe NUR über `aktion_vorschlagen` mit `einstellungen.prozess_entwerfen`).
Der Kontext ist ein serverseitig geprüftes Enum (nur Admins), kein Freitext.
Auf der Seite: die Entwurfsliste aller Prozesse, und per `?code=` die
**Diagramm-Vorschau der neuesten Entwurfsversion** (React Flow, geteiltes
Lese-Modul `version-diagramm.ts`) — bei Modell-Prozessen samt der **echten
Maskenvorschau** (`MaskenVorschau` mit der Entwurfs-Versions-ID) und der
Feldliste, bei 0 Feldern mit Hinweis — mit Sprung zur Detailseite, wo nach
Sichtprüfung von Hand aktiviert wird. `werkstatt` ist als Prozess-Code
reserviert (Routen-Kollision, per Schema-refine + Test abgesichert).

Der **Vorschlags-Editor** des Chats zeigt beim Prozessentwurf `felder[]`
auch dann als bedienbare Tabelle, wenn die KI die Liste weggelassen hat
(Zeilen-Vorlage + Hinweis „0 Felder"); Arrays und verschachtelte Objekte
stehen als Komma- bzw. JSON-Strings in den Zellen und werden beim Absenden
von `normalisiereEntwurf` (ki/entwurf-normalisieren.ts, Wächter:
tests/entwurf-normalisieren.test.ts) zurückverwandelt — vorher zeigten
solche Zellen „[object Object]" und eine fehlende Feldliste war
unsichtbar.

## Prozess-Aufnahme beim Kunden (Sprachinterview → Entwurf → Diagramm)

Die Spitze des Prozess-First-Ansatzes: Beim Kunden wird der **Ist-Prozess im
Gespräch aufgenommen** — der violette Knopf „Sprach-Interview starten" in
der **Werkstatt** (nur Admin, braucht OPENAI_API_KEY + ANTHROPIC_API_KEY;
bewusst NICHT im Alltags-Assistenten /sprechen) startet eine
Realtime-Sitzung mit Interview-Anleitung: die KI fragt nach Auslöser,
Schritten, Zuständigkeiten, Entscheidungen und Ausnahmen, fasst
abschnittsweise zusammen und lässt bestätigen. Bewusst nur zwei Werkzeuge
(`aufnahme_abschliessen`, `sitzung_beenden`) — interviewt wird, nicht im ERP
hantiert.

Beim Abschluss übernimmt die Arbeitsteilung nach Stärke: Das
Sitzungstranskript (serverseitig in `sprachprotokoll_eintraege`, der Client
spült seinen Puffer vor dem Abschluss) geht an den Claude-Agenten
(`AUFNAHME_MODELL`, Standard = Agentenmodell), der es — angeleitet von der
versionierten Wissensbasis `src/modules/ki/wissen.ts` (Schritt-Granularität,
XOR-Muster, Abbruchwege, Interview-Leitfragen) — in einen
`einstellungen.prozess_entwerfen`-Aufruf strukturiert — Ist-Prozesse immer
als `vorgang`-Modell mit frei definierten Zuständen, also **ohne eine Zeile
Entwicklung**. Ausführung über denselben geprüften Weg wie jede KI-Aktion
(Torwächter, nurAdmin, log_event); lehnt die Validierung ab, darf das
Modell bis zu dreimal nachbessern. Ergebnis ist IMMER nur ein **Entwurf**
(inaktive Prozessversion): der Entwurf-Code geht strukturiert an die
Oberfläche zurück (`beiEntwurf`-Callback des Hooks), die Werkstatt springt
direkt auf die Diagramm-Vorschau — die Sichtprüfung mit dem Kunden ist das
BPMN-Diagramm, aktiviert wird auf /prozesse/&lt;code&gt; von Hand.

## Onboarding einer frischen Instanz (Weiche + fünf Schritte)

Jede neue Kundeninstanz startet leer (Deploy migriert und seedet nur den
Administrator). Der **erste Admin-Login** landet automatisch in der
Ersteinrichtung `/einrichtung` — erkannt an drei Merkmalen zugleich:
settings-Schlüssel `einrichtung` fehlt, Firmenname steht noch auf dem
Migrations-Default, genau ein Nutzer. Dort steht zuerst die Weiche:

- **Demo-Modus**: spielt per Registry-Aktion
  `einstellungen.demodaten_einspielen` die komplette Beispielfirma ein
  (Tastaturfertigung mit Varianten, Betriebshistorie, Finanzen) — zum
  Ausprobieren und für den Rundgang. Der Idempotenz-Wächter verweigert
  das, sobald echte Produkte existieren; die Gefahrenzone räumt die
  Beispieldaten später restlos ab.
- **Richtig loslegen**: die fünf Schritte unten.

Die fünf Schritte lösen ein, was die öffentliche Startseite verspricht
(Aufnehmen → Zeichnen → Läuft) — [website.md](website.md) beschreibt die
Gegenseite:

| # | Schritt | Was passiert | Aktionen |
|---|---|---|---|
| 01 | **Instanz** | Firmendaten und Geschäftsmodell-Paket. Rechts steht, was an der Instanz schon wahr ist: echter Host, Region, Anzahl eingespielter Migrationen, Rückholpunkt und Daten-TÜV. Keine erfundene Fortschrittsanzeige. | `einstellungen.firma_speichern`, `einstellungen.paket_aktivieren` |
| 02 | **Team** | Personen und Rollen (Rollen entscheiden später, wer welchen Prozessschritt sehen und buchen darf — auch per Sprache), dazu das Ersetzen des Start-Passworts. | `einstellungen.benutzer_anlegen`, `einstellungen.benutzer_passwort` |
| 03 | **Aufnehmen** | Geführtes Interview: die erste Frage ist statisch, danach stellt `/api/aufnahme/interview` (→ `interviewRunde`, ki/interview.ts) die jeweils NÄCHSTE Frage — mit 2–4 anklickbaren Kurzantworten (Chips), Mikrofon-Diktat und „Jetzt zeichnen lassen" ab Runde 3; spätestens nach 10 Runden ist Schluss. Die Runden gehen als Transkript an **dieselbe** Strukturierung wie das Sprach-Interview der Werkstatt (`/api/aufnahme` → `aufnahmeStrukturieren`) und enden in einem Entwurf. | `einstellungen.prozess_entwerfen` (aus der Strukturierung heraus) |
| 04 | **Zeichnen** | Das **echte** Diagramm des Entwurfs (`versionDiagramm` + `ProzessFlow`, dieselbe Ansicht wie unter /prozesse) — und darunter die **echte Maskenvorschau** (`MaskenVorschau` mit dem Betriebs-Renderer `FeldEingabe`; `startAngebot` bekommt dafür die Entwurfs-Versions-ID). Jeder Schritt lässt sich als „stimmt nicht" markieren, „Ergänzen (z. B. Felder)" geht auch ohne Markierung: beides führt in die Korrekturrunde nach 03, die den Entwurf unter GENAU demselben Code neu einreicht (Version n+1, kein Duplikat — `/api/aufnahme` mit `code`). Ohne Einwände wird die Abnahme protokolliert. | `einstellungen.prozess_abnahme` |
| 05 | **Läuft** | Kennzahlen des Entwurfs (Schritte, Rollen, generierte Masken) und das Schalten der Version. Danach ist der Ablauf das System. | `einstellungen.prozessversion_aktivieren` |

Das Paket in Schritt 01 ist weiterhin der folgenreichste Klick: ohne Wahl
bleiben ALLE Prozesse aktiv und die Navigation zeigt das Maximum (Chamäleon).

**Die Abnahme ist ein Beleg, keine Bildschirmgeste.** Migration 0067 gibt
`prozess_versionen` die Spalten `abnahme_am`, `abnahme_durch`,
`abnahme_notiz`; `einstellungen.prozess_abnahme` schreibt sie und
protokolliert im Audit-Log. Bewusst an der Version festgemacht und nicht an
der Aktivierung: aktiviert wird eine Version vielleicht mehrfach
(Rückfall auf eine ältere), abgenommen wird sie einmal.

Nach der Aufnahme lädt die Seite mit `?entwurf=<code>` neu — der Server
kennt den Entwurf, der Assistent steigt in Schritt 04 ein. Die
Interview-Runden überleben das in der `sessionStorage` (für
Korrekturrunden); sie gehören weder in die Datenbank noch in die URL. Ist
die sessionStorage leer (neuer Tab), beschreibt eine Ersatzrunde aus
Schrittnamen und Feldern den bisherigen Entwurf, damit die Korrektur nicht
bei null anfängt. Das Interview selbst entwirft nichts — es sammelt nur;
warum es eine eigene Route und kein Chat-Agent ist:
[Entscheidungslog 2026-08-23](entscheidungen.md).

**Ohne KI-Schlüssel** bleiben die Schritte 01/02 vollständig nutzbar,
Schritt 03 sagt das offen und die Einrichtung lässt sich trotzdem
abschließen — der erste Ablauf entsteht dann später in der Werkstatt. Kein
Schritt ist eine Sackgasse.

**Noch einmal ansehen**: Nach dem Abschluss ist `/einrichtung` zu. Mit
`?erneut=1` kommen Administratoren wieder hinein (Einstellungen → Firma →
„Einrichtung erneut ansehen") — für Vorführungen und zum Prüfen. Der Durchlauf ist
ECHT und nicht simuliert: was dort gespeichert wird, ist gespeichert. Die
Kopfleiste sagt das auch. Wer nur schauen will, lässt die Karte
„Geschäftsmodell" in Schritt 01 in Ruhe (sie schaltet Prozesse um) und
nimmt in Schritt 03 einen Wegwerf-Ablauf auf — der Entwurf bleibt inaktiv,
bis jemand in Schritt 05 bewusst schaltet.

Der Abschluss (`einstellungen.einrichtung_abschliessen`) schreibt den
settings-Schlüssel `einrichtung` — der überlebt auch die Gefahrenzone,
die Weiche erscheint also nie wieder. Alle Aktionen sind nurAdmin,
prozessfrei und laufen durch den Torwächter; Nicht-Admins sehen bis zur
Einrichtung nur einen Hinweis. Wächter: tests/einrichtung.test.ts
(Registry-Statik, Demodaten-Guard, Weichen-Heuristik) und
tests/demodaten.test.ts (kein automatischer Beispieldaten-Pfad).

## Strukturregeln eines Prozessentwurfs (BUG/00015)

Drei Regeln entscheiden, ob eine Prozessversion geschaltet werden kann:

1. **XOR-Default** — an einer Verzweigung darf höchstens EINE ausgehende
   Kante ohne Bedingung sein (der Standardweg), und sie muss die LETZTE
   sein. Sonst greift sie, bevor die Bedingungen geprüft werden.
2. **Erreichbarkeit** — jeder Schritt braucht einen Weg von einem Start aus.
3. **Azyklik** — Schleifen sind verboten; Wiederholungen bildet man als
   eigenen Zustand oder als neuen Vorgang ab.

Sie stehen an **zwei** Stellen, und das ist Absicht:

- `prozess_version_aktivieren` (SQL) ist die **letzte Instanz** — Entwürfe
  können auch per Migration oder Handarbeit entstehen.
- `prozesse/entwurf-pruefen.ts` (pur, ohne Datenbank) prüft dieselben Regeln
  schon in `einstellungen.prozess_entwerfen`. Grund: ein Entwurf, der nicht
  aktivierbar ist, ist kein Entwurf, sondern eine Falle — und die KI
  (`aufnahmeStrukturieren`, drei Runden) kann den Fehler nur beheben, wenn
  sie ihn beim Entwerfen bekommt.

Wächter: tests/entwurf.test.ts (die Regeln einzeln) und
tests/prozesse/prozesse.test.ts (beide Ebenen: Entwurf lehnt ab, und an der
Aktion vorbei greift der SQL-Wächter).

**Bedingungsfelder**: Was in einer `bedingung` stehen darf, liefert
`prozess_beleg_daten` — die Spalten des Belegs, `zusatz.*`, die
`herkunft_*`-Felder (Migration 0065) und beim Verkaufsauftrag zusätzlich
`fertigung_noetig` und `fertigung_automatisch` (Migration 0068). Der
Unterschied zwischen beiden ist genau BUG/00014: fertigbar ist eine Position
mit Stückliste und Route „fertigen"; automatisch angelegt wird nur, was
zusätzlich „auf Bestellung fertigen" trägt. `sales_order_fertigungslage()`
nennt die Lücke mit Grund, und der Auftrag zeigt sie an.

## Der Entwurf bringt die Felder mit (Migration 0071, umgesetzt)

Das Chamäleon-Versprechen ist: der Kunde beschreibt seinen Ablauf, und daraus
entsteht die Oberfläche. Bei den Schritten war das eingelöst, bei den DATEN
nicht — und Daten sind die halbe Maske.

**Was vorher fehlte.** `feld_definitionen` hing am MODELL. Alle
Laufzeit-Prozesse teilen sich das Modell `vorgang`, also sahen sie
zwangsläufig dieselben Felder: ein „Budget" für die Angebotsaufnahme
erschien auch im Reklamations- und im Bewerbungsablauf. Ein zweiter Prozess
konnte „budget" nicht einmal anlegen — `unique (modell, name)` stand im Weg.
Und Felder entstanden ausschließlich über einen eigenen Handgriff
(`einstellungen.feld_anlegen`), den ein Kunde nie findet: Wer seinen Prozess
im Onboarding oder in der Werkstatt aufnahm, bekam Schritte und Zustände
geschenkt und musste die Felder danach von Hand nachtragen.

**Jetzt gehören Felder zum Prozess.** `prozess_entwerfen` nimmt sie als
`felder[]` entgegen — im selben Entwurf wie Schritte und Übergänge:

```json
{ "name": "ruecksendenummer", "label": "Rücksendenummer", "typ": "text",
  "pflicht": true, "schritte": ["annehmen"], "in_liste": true }
```

- **`prozess_code`** trennt die Abläufe: zwei Prozesse dürfen dasselbe Feld
  führen (Eindeutigkeit ist jetzt `(modell, coalesce(prozess_code,''), name)`
  — ein Ausdrucks-Index, `on conflict` braucht dieselbe Schreibweise).
  `prozess_code` leer = das Feld gilt für ALLE Belege des Modells, etwa ein
  Feld an jedem Kontakt.
- **`schritte`** entscheidet, in welcher Maske das Feld auftaucht. Leer =
  in jeder. So erfasst jeder Schritt genau das, was dort anfällt.
- **`in_liste`** macht daraus zusätzlich eine Spalte der Vorgangsliste.
- In Bedingungen sind die Felder sofort als `zusatz.<name>` ansprechbar —
  ohne Migration, ohne Code.

**Felder hängen am PROZESS, nicht an der Version.** Sie sind Datenstruktur,
keine Ablaufdefinition: die erfassten Werte stehen im `zusatz`-jsonb der
Belege und überleben jeden Versionswechsel. Ein Feld, das eine neue Version
nicht mehr nennt, wird deshalb nicht gelöscht — sonst verlöre die Liste
rückwirkend ihre Spalten. Aufräumen ist ein bewusster eigener Schritt
(`einstellungen.feld_loeschen`). Expand-Contract auch hier.

**Wo die Felder auftauchen:**

| Ort | Was |
|---|---|
| Startformular `/vorgaenge/prozess/<code>` | Die generierte Maske des Anlage-Schritts — samt seiner Felder. Vorher fiel „beim Anlegen erfasse ich X" genau dort unter den Tisch. |
| Prozess-Panel am Vorgang | Je Folgeschritt genau dessen Felder. |
| Liste des Prozesses | Die Felder mit `in_liste` als Spalten. |
| `/prozesse/<code>` | Karte „Eigene Felder" — wer ein Diagramm abnimmt, nimmt auch ab, WAS erfasst wird. Für Administratoren bedienbar: „Entfernen" je Zeile, darunter das Formular „Feld speichern" (Name, Beschriftung, Art, Auswahlwerte, Schritt-Checkboxen, Pflicht, Liste; derselbe Name überschreibt = Upsert). |
| Onboarding Schritt 04 | Die echte Maskenvorschau (`MaskenVorschau`) plus „Erfasst wird: …" unter der Schrittliste, im selben Abnahmeblatt. |
| Befehlsfeld / `/aktion/<name>` | Nur die modellweiten Felder — die eines bestimmten Ablaufs gehören in dessen Maske. |
| Vorgangs-Detailseite | Alle Felder des Ablaufs, auch die noch leeren („noch offen") — ein Vorgang durchläuft mehrere Schritte, und man muss sehen, was insgesamt erfasst wird. |

Der rohe `zusatz`-Sack erscheint dabei **nie** als Eingabefeld. Er steht als
`z.record(...)` im Schema von `vorgang.anlegen`/`vorgang.status_setzen` und
wurde deshalb als JSON-Textarea gerendert — ein Kästchen „Eigene Felder
(JSON)" mit einem `{}` darin, direkt neben den sauber erfassten Feldern.
`formularFelder()` lässt es weg, sobald die Aktion ein `modell` trägt; andere
Record-Felder (Ist-Mengen beim Reparaturabschluss) bleiben als JSON
erfassbar, weil sie keine Felddefinitionen haben, die sie ersetzen. Wächter:
tests/schema-felder.test.ts.

**Die KI fragt aktiv danach — und schlägt Standards vor.** Wissensbasis
(`ki/wissen.ts`) und Aufnahme-Strukturierung (`ki/prozess-aufnahme.ts`)
führen die Leitfrage „Was tragen Sie in diesem Schritt ein?"; ein Prozess
ohne ein einziges Feld gilt als unvollständiges Interview. Felder dürfen
dabei aus dem Branchenwissen ergänzt werden (Standard-Bausteine als Anker,
gestrichen wird bei der Abnahme); Schritte werden weiterhin nicht frei
erfunden — [Entscheidungslog 2026-08-23](entscheidungen.md).

Wächter: tests/prozesse/prozesse.test.ts (Entwurf mit Feldern → gespeichert
je Schritt und Liste; Feld auf einen unbekannten Schritt wird abgelehnt;
Startformular und Folgeschritt führen je genau ihre Felder).

## On-demand-Oberfläche: eigener Menüpunkt, eigene Liste (umgesetzt)

Ein aufgenommener Ablauf bekam bisher nur die halbe Oberfläche: die **Maske**
entstand aus den Schritten, die **Navigation** aber nicht. Jeder Laufzeit-
Prozess (`modell = 'vorgang'`) landete im Sammelbecken `/vorgaenge`. Für den
Kunden sah das aus wie „mein Prozess ist nicht wirklich da".

Jetzt projiziert die Navigation auch die Laufzeit-Prozesse:

- **Menüpunkt im Bereich des Prozesses** ((erp)/layout.tsx): ein
  Personalablauf steht unter Personal, ein Verkaufsablauf unter Verkauf —
  dort sucht ein Kaufmann ihn. Bereiche ohne eigene Gruppe (Kontakte,
  Versand, …) sammeln sich unter **Abläufe**; ganz ohne Zuhause wäre der
  Prozess unsichtbar. Bewusst OHNE Zähler: ein Vorgang hat keinen
  Erledigt-Zustand, eine Gesamtzahl würde nur wachsen und wäre kein Signal.
- **Eigene Liste** `/vorgaenge/prozess/[code]`: Zustandsfilter aus der
  aktiven Version des Prozesses (mit Anzahl je Zustand), Zusatzspalten aus
  den eigenen Feldern, Startformular für einen neuen Vorgang. Rechte prüft
  `requireArea(prozess.bereich)` — nicht pauschal Verkauf.
  Die Spalten wählt `sichtbar_in` (`'liste'`); solange das niemand gesetzt
  hat, zeigt die Tabelle die ersten vier Formularfelder. Die Felder hängen
  am Modell `vorgang`, gelten also für alle Laufzeit-Prozesse gemeinsam —
  so ist das Chamäleon-Modell gebaut.
- **Befehlsfeld** (befehle.ts): die Laufzeit-Seiten kommen zum statischen
  Katalog dazu, sonst wäre der frisch aufgenommene Ablauf das Einzige, was
  sich nicht tippen lässt.
- Der Sammelblick `/vorgaenge` bleibt daneben bestehen — er zeigt alle
  Laufzeit-Prozesse zusammen.
- **Die Detailseite ist eine Maske** (seit 08/2026): editierbare
  Details-Karte (Titel, Kunde, alle eigenen Felder mit Ist-Werten —
  `vorgang.kopf_aendern`, ohne Zustandswechsel, auch im Endzustand),
  „Als Nächstes möglich" als Arbeitskarte mit vorbefüllten Schrittformularen,
  Zustands-Badge in Kundensprache (Schrittname), Rücklink zur Prozessliste;
  das Diagramm liegt eingeklappt am Seitenende. Rechte über
  `requireArea(prozess.bereich)`.

**Pflicht am Anlage-Schritt**: `vorgang.anlegen` braucht einen `zustand` —
er ist der Einstiegszustand des Vorgangs. Fehlt er, startet der Beleg auf dem
Notnagel `neu`, einem Zustand, den sein eigener Prozess nicht kennt: das
Panel findet keinen nächsten Schritt, die Liste keinen Filter. Genau so ist
der erste selbst aufgenommene Kundenprozess entstanden.
`einstellungen.prozess_entwerfen` weist das jetzt ab, und die
Aktionsbeschreibung sagt es dem Agenten vorher.

Wächter: tests/navigation.test.ts (Menü und Befehlsfeld bauen denselben
Pfad, die Route existiert) und tests/prozesse/prozesse.test.ts
(Entwurf ohne Einstiegszustand wird abgewiesen).

## Verkettung Vorgang ↔ Fachbeleg (Migration 0072, umgesetzt)

Ein Laufzeit-Prozess endet nicht mehr an einem Textzustand: über die
Herkunft am KIND (`origin_model`/`origin_id`/`origin_label`, Muster
stock_pickings) hängen Fachbelege an Vorgängen — und Vorgänge aneinander.

- **`vorgang.auftrag_anlegen`** erzeugt aus dem Vorgang einen
  Verkaufsauftrag (Kunde vom Vorgang, Titel als Kundenreferenz,
  Lieferadresse vorbelegt, origin gesetzt) und schaltet den Vorgang auf den
  Zielzustand des Schritts. Idempotent: höchstens ein Auftrag je Vorgang
  (partieller Unique-Index); der zweite Klick verlinkt den bestehenden.
- **Teilprozess-Schritt danach**: `art='prozess'` mit `teilprozess:
  'verkauf'` — `teilprozess_stand` findet den Auftrag über origin, und weil
  der Verkauf den Versand als Teilprozess führt (0064), steht **Angebot →
  Auftrag → Lieferung in einem Diagramm**. Muster: der `anfrage`-Seed,
  Version 2 (angeboten → Auftrag anlegen | Kein Auftrag → Ende).
- **Verkettbarkeits-Wächter**: `prozess_version_aktivieren` lehnt
  Teilprozess-Schritte ab, deren Kindbeleg nicht am Elternbeleg hängen kann
  (keine origin-Spalten und keine `teilprozess_link`-Spalte, oder beleglos)
  — mit einem Satz, der benennt, was der Tabelle fehlt. So sagt das System
  selbst, was ein Beleg braucht, um verkettbar zu sein.
- **Bedingungen über die Kette**: der Auftrag trägt `herkunft_*`-Felder aus
  dem Vorgang (0068-Mechanik) — z. B. `herkunft_zusatz.budget`.
- Die Vorgangsseite zeigt den verketteten Auftrag als Knopf im Kopf und die
  eigene Herkunft („entstanden aus …") im Untertitel.

## Schutzschicht für den Kundenbetrieb (Entscheidung 08/2026)

KRNL wird an mehrere Kunden ausgerollt, mit häufigen Feature-Updates. Der
Schutz gegen Datenverlust ist gestapelt — kein einzelner Mechanismus, sondern
vier Schichten:

- **Instanz pro Kunde**: jeder Kunde bekommt ein eigenes Deployment und eine
  eigene Datenbank (eigenes Supabase-Projekt). Updates rollen in Ringen aus:
  erst die eigene ANVIL-Instanz, dann ein Pilotkunde, dann der Rest. Ein
  fehlerhaftes Update trifft so höchstens einen Kunden, Restore geht pro
  Kunde, und es gibt kein mandantenübergreifendes Leck-Szenario.
- **Point-in-Time-Recovery** je Kundenprojekt aktivieren (Supabase-Add-on)
  und den Restore vierteljährlich in ein Wegwerf-Projekt PROBEN — ein
  ungetestetes Backup zählt nicht. (Betriebsaufgabe, kein Code.)
- **Migrations-Wächter** (tests/migrationen.test.ts): Migrationen sind der
  einzige Schreibweg am Torwächter vorbei. Destruktive Statements (drop,
  truncate, delete außerhalb von Funktionskörpern) machen die Suite rot,
  außer die Migration begründet sie ausdrücklich mit `-- DESTRUKTIV: …`.
  Regel dazu: **Expand-Contract** — neue Struktur zuerst anlegen und
  befüllen, Altes erst Releases später wegräumen, nie beides im selben
  Deploy.
- **Daten-TÜV** (`daten_tuev`-Job, nächtlich über den housekeeping-Cron):
  prüft die Kern-Invarianten — Bestand = Move-Ledger, Reservierungs-Cache =
  offene Moves, Wertschichten = bewerteter Bestand, fertige Moves
  vollständig. Befunde lassen den Job absichtlich FEHLSCHLAGEN (roter Badge,
  Integrationen-Monitor); Betriebszustände wie negativer Bestand oder nicht
  mehr gedeckte Reservierungen laufen als Warnungen im Ergebnistext mit.
  Neue Invarianten kommen als weitere Prüfung in
  src/modules/lager/daten-tuev.ts dazu.

## Pilotbetrieb: Provisionierung, Ringe, Nutzungsbericht

Phase 1 der Monetarisierung: **2–3 zahlende Pilotkunden**, Instanz pro
Kunde. Kein Lizenzmodul — stattdessen **Nutzungs-Reporting light** als
Grundlage der Preisgespräche.

**Provisionierungs-Checkliste je Kunde** (Betriebsaufgaben, kein Code):

1. Supabase-Projekt (EU) anlegen, PITR + Retention aktivieren.
2. Vercel-Projekt auf den Ring-Branch des Kunden zeigen lassen.
3. Env-Satz setzen — eigene KI-Schlüssel je Kunde (Kostentrennung),
   eigene Shopify-/DHL-Zugänge, `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD`.
4. Deploy: migriert und seedet nur den Administrator.
5. Erstlogin **mit dem Kunden**: die Onboarding-Weiche (oben) durchgehen —
   geführt, Paket wählen, Team, Passwort.
6. Prozess-Aufnahme in der Werkstatt als Onboarding-Ritual: die
   Ist-Prozesse des Kunden im Gespräch aufnehmen, Diagramm gemeinsam
   prüfen, aktivieren.
7. Restore-Probe VOR Go-Live (PITR in Wegwerf-Projekt zurückspielen).
8. Support-Kanal = bug_ticket-Prozess der Instanz.

**Ringe**: Ring 0 = eigene ANVIL-Instanz, Ring 1 = Pilot A, Ring 2 =
Piloten B/C. Updates rollen ringweise mit Soak-Zeit; Details in der
Schutzschicht (oben).

**Nutzungsbericht** (`/einstellungen/nutzung`, nur Admin): die
SQL-Funktion `nutzungsbericht(monate)` (Migration 0063) liefert je Monat
aktive Nutzer (Audit-Log-Akteure mit Konto + Sprachsitzungs-Nutzer),
neue Kernbelege (Verkauf, Einkauf, Fertigung, Reparatur,
Lieferantenrechnung), KI-Fragen (audit_log model='ki': jede Chat-Runde —
Zählpunkt in /api/ki — und jede ausgeführte KI-Aktion) und
Sprachsitzungen. Die Zahlen **bleiben in der Instanz** (kein Phone-Home);
für Pilotverträge werden sie monatlich von Hand gezogen. Pilotstruktur
(Platzhalter, mit den Piloten zu füllen): Pilotvertrag + AV, Preis /
Laufzeit / Ausstieg, Metriken = die drei Berichtsgrößen,
Wochen-Feedback über bug_ticket. Wächter: tests/nutzung.test.ts.

## Packtisch: ein Scan-Schritt statt Label+Buchen (Migration 0075, umgesetzt)

ANVILs realer Versandablauf am Packtisch (Zettel scannen → Positionen
gegenscannen → Label → Warenausgang → Shop-Rückmeldung) ist EIN
Prozessschritt in `shopify_bestellung_versand` geworden: `packtisch`
(Aktion `versand.packtisch_abschliessen`), erreichbar aus „Verfügbarkeit"
neben dem bestehenden Handweg label → buchen. Drei Modellentscheidungen:

- **Der Schritt trägt keinen eigenen `zustand`** — `done` gehört weiter
  dem Schritt „buchen" (je Version genau ein Schritt je Zustand, der
  Belegstatus bleibt die einzige Wahrheit). Die Kante `packtisch → buchen`
  („bucht automatisch mit") macht im Diagramm sichtbar, dass der Beleg
  nach dem Packtisch dort steht.
- **Die Aktion deklariert `uebergang {von: assigned, nach: done}`** und
  erledigt Positionsabgleich (`packtischAbgleich` in
  src/modules/versand/packtisch-logik.ts — gescannt ⊇ Soll, SKU ODER
  Barcode, sonst Klartext-Fehler), Label (vorhandene Sendung wird
  wiederverwendet), `picking_validate`, Kartonage-Verbrauch und
  Fulfillment-Job in einem Zug — dieselben Bausteine wie die Einzelwege.
- **Der Standort-Wächter des Harness kennt jetzt Aktions-Übergänge**: ein
  Schritt ohne `zustand` darf den Standort genau dann bewegen, wenn seine
  Aktion einen `uebergang` deklariert und der neue Standort-Schritt auf
  einem `nach`-Zustand liegt (tests/prozesse/laufen.ts). Vorher galt
  strikt „ohne zustand keine Bewegung" — das hätte jeden
  Mehrschritt-in-einem-Zug-Schritt verboten.

Fixture-Lauf 4 („Packtisch: MTO-Bestellung, Scan-Abschluss in einem Zug")
beweist die Kette Bestellung → Fertigung → Packtisch-Scan → picking done +
Label + shopify_fulfillment_id + voll geliefert. Arbeitsplatz-Seite und
Druckbrücke: docs/module/versand.md (folgt mit den nächsten Paketen).

## Einkauf: Weiche „Lagerware dabei?" (Migration 0092, umgesetzt)

Der Bestellprozess `einkauf_wareneingang_rechnung` hat nach „Bestätigen"
die XOR-Weiche `lagerware`. Mit Lagerware (`hat_lagerware` aus
`prozess_beleg_daten`, abgeleitet aus den Positionen) geht es wie bisher in
den Teilprozess Wareneingang. Ohne Lagerware stehen „Rechnung erstellen"
und die Abrechnung sofort nebeneinander — beide Kanten bedingt, damit der
Lagerweg sie nicht vorzeitig anbietet. Anlass: `confirm_purchase_order`
legt für Dienstleistungen keinen Eingang mehr an; ohne Weiche hätte der
Teilprozess Wareneingang ohne Kindbeleg ewig gewartet. Fixture-Lauf
„Betriebsausstattung: nur Dienstleistung, ohne Wareneingang" beweist den
Weg bis zur bezahlten Rechnung. Das Einkaufstool insgesamt:
[module/einkaufstool.md](module/einkaufstool.md).

## Einkaufspostfach: Threads als Beleg ohne Prozess (Migration 0093, umgesetzt)

`mail_thread` steht in `prozess_modelle` (Tabelle `mail_threads`,
Statusspalte `status` offen/erledigt/ignoriert, Route
`/einkauf/posteingang/:id`), damit Kommentare, Dokumente, Wiedervorlagen und
beleggebundene Aktionen (`einkauf.mail_zuordnen`,
`einkauf.mail_status_setzen`) den Existenz-Check des Torwächters nutzen. Einen
Prozess hat der Thread bewusst nicht: er ist Kommunikation **am** Beleg
(Lieferant, Bestellung), kein eigener Ablauf — alle Postfach-Aktionen sind
`prozessfrei`. Der Abgleich selbst ist ein Cron-Dienst (kein Knopf), die
Ablage der Anhänge der Outbox-Job `gmail_anhang_ablegen`
(Fähigkeit `ablage:mailanhang_ablegen`). Details:
[module/einkaufstool.md](module/einkaufstool.md) (Stufe 2a).

## Mail an Lieferanten: Prozess `mail_versand` (Migration 0094, umgesetzt)

Beleg `mail_entwurf` (`mail_entwuerfe`, Enum-Status). Schritte: Start →
**Entwurf schreiben** (`einkauf.mail_entwurf_anlegen`, Zustand `entwurf`) →
**Freigeben und senden** (`einkauf.mail_freigeben`, `freigegeben`) →
Dienst **Über das Postfach senden** (`gmail_senden`, `gesendet`) → Ende;
Nebenweg **Verwerfen** (`einkauf.mail_verwerfen`, `verworfen`). Der
Dienstschritt hat einen eigenen Zustand, den der Job setzt — so wandert der
Beleg nach dem Senden weiter, statt „wartet" stehen zu bleiben. Bearbeiten,
Übersetzen und das Übersetzen eingegangener Nachrichten sind prozessfrei.
Fixture: `fixtures/einkauf-mail.ts` (Harness mit `GOOGLE_FAKE=1`,
`KI_FAKE=1`). Paket: überall, wo der Bestellprozess aktiv ist. Details:
[module/einkaufstool.md](module/einkaufstool.md) (Stufe 2b).

## Einkaufsprojekt: Prozess `einkaufsprojekt` (Migration 0097, umgesetzt)

Beleg `einkaufsprojekt` (`einkaufsprojekte`, Enum-Status).

Schritte:

1. Start → **Projekt mit Positionen anlegen** (`einkauf.projekt_anlegen`,
   Zustand `bedarf`).
2. **Anfragen freigeben und senden** (`einkauf.anfragen_freigeben`,
   `angefragt`) — oder direkt weiter, wenn ein Angebot schon vorliegt.
3. **Angebot wählen** (`einkauf.projekt_entscheiden`, `entschieden`).
4. **Bestellen** (`einkauf.projekt_bestellen`, `bestellt`).
5. **Abschließen** (`einkauf.projekt_abschliessen`, `abgeschlossen`) → Ende.

Von jedem Schritt vor dem Abschluss führt **Abbrechen**
(`einkauf.projekt_abbrechen`, `abgebrochen`); nach dem Bestellen erst,
wenn die Bestellungen storniert sind.

Den Abschluss setzt meist die Datenbank selbst: der Trigger ruft
`einkaufsprojekt_pruefen`, sobald die Ware aller Projekt-Bestellungen
eingegangen ist. Das ist derselbe Zustand, den auch die Schrittaktion
setzt — kein zweites Token-Modell.

Die Bestellung läuft danach ihren eigenen Prozess (Freigabe, Wareneingang,
Rechnung); das Projekt verweist nur auf sie (`purchase_orders.einkaufsprojekt_id`).

Prozessfrei sind:

- Positionen pflegen;
- Anfrage-Entwürfe vorbereiten (die Mails selbst sind Belege im Prozess
  `mail_versand`);
- Angebote erfassen, ändern und verwerfen;
- Bestellung zuordnen;
- Fracht- und Zollsätze;
- EZB-Kurse (Job `ezb_kurse_abrufen`, Fähigkeit `finanzen:wechselkurse`).

Nicht `ki` sind Sammelfreigabe, Entscheidung und Bestellung.

Fixture: `fixtures/einkaufsprojekt.ts` (drei Läufe). Paket: überall, wo der
Bestellprozess aktiv ist. Details:
[module/einkaufstool.md](module/einkaufstool.md) (Stufe 3).

## Bemusterung: Prozess `bemusterung` und Musterpflicht im Einkaufsprojekt (Migration 0107, umgesetzt)

Beleg `bemusterung` (`bemusterungen`, Enum-Status offen/freigegeben/
abgelehnt/nachbessern) — je Muster-Runde ein Beleg, Route
`/einkauf/muster/:id`.

| Schritt | Art | Aktion / Bedingung | Zustand |
|---|---|---|---|
| Muster nötig | start | | |
| Muster anfordern | aktion | `einkauf.muster_anfordern` | `offen` |
| Muster da? | xor | `erhalten_am` leer → Eingang erfassen; gesetzt → Bewertung; Ablehnen immer (Default) | |
| Eingang erfassen | aktion | `einkauf.muster_erhalten` | — |
| Freigeben (Golden Sample) | aktion | `einkauf.muster_bewerten`, params `ergebnis: freigeben` | `freigegeben` |
| Nachbessern lassen (neue Runde) | aktion | `einkauf.muster_bewerten`, params `ergebnis: nachbessern` | `nachbessern` |
| Ablehnen | aktion | `einkauf.muster_bewerten`, params `ergebnis: ablehnen` | `abgelehnt` |
| Bewertet | ende | | |

- **Der Eingang ist kein Zustand**, sondern eine Tatsache an der Runde
  (`erhalten_am`): „Eingang erfassen" trägt keinen `zustand`, bewegt den
  Standort nicht, und die Weiche schaltet danach auf die Bewertung —
  dasselbe Muster wie „Lagerware dabei?" (0092).
- **Eine Aktion, drei Schritte:** die Bewertung ist eine Registry-Aktion,
  die Schritt-params legen das Ergebnis fest (je Zustand genau ein Schritt,
  wie bei `vorgang.status_setzen`).
- **Nachbessern endet die Runde** und legt die nächste als neuen Beleg an
  (Start bei `offen`) — die Prozesse bleiben azyklisch.
- Prozessfrei: Daten nachtragen (`einkauf.muster_aendern`).

**Einkaufsprojekt, Version 2:** nach „Angebot wählen" die XOR-Weiche
`muster` „Musterpflicht?":

- `muster_pflicht = false` **oder** `golden_sample = true` → Bestellen;
- `muster_pflicht = true` **und** `golden_sample = false` → Teilprozess
  **Bemusterung (Golden Sample)** (`bemusterung`, `teilprozess_link
  {"spalte": "projekt_id"}`) → Bestellen (oder Abbrechen).

`golden_sample` liefert `prozess_beleg_daten` für Einkaufsprojekte
(`einkaufsprojekt_golden_sample`: freigegebenes Golden Sample des
Lieferanten des gewählten Angebots). Die Weiche ist Führung — die harte
Regel steht im Trigger am Statuswechsel nach `bestellt`: ohne Golden Sample
des gewählten Lieferanten keine Bestellung, über jeden Weg. Kein zweites
Token-Modell: der Projektstatus bleibt die Wahrheit, die Runden haben ihren
eigenen.

Werkzeuge (`werkzeug`) und Lieferantenverträge (`lieferantenvertrag`)
stehen in `prozess_modelle` (Kommentare, Dokumente, Existenz-Check des
Torwächters), haben aber bewusst **keinen Prozess**: Betriebsmittel und
Register, alle Aktionen `prozessfrei` (wie Mail-Threads, 0093).

Fixtures: `fixtures/bemusterung.ts` (Golden Sample, Nachbessern, Absage vor
dem Eingang) und der Lauf „Musterpflicht" in `fixtures/einkaufsprojekt.ts`
(Bestellung abgewiesen → Runden → Golden Sample → bestellen, Werkzeug
entsteht). Paket: überall, wo das Einkaufsprojekt aktiv ist. Details:
[module/einkaufstool.md](module/einkaufstool.md) (Stufe 4).

## Eingangssendung: Prozess `eingangs_sendung` (Migration 0108, umgesetzt)

Beleg `eingangs_sendung` (`eingangs_sendungen`, ES/…, Enum-Status
geplant/verschifft/verzollt/angekommen/abgerechnet/storniert), Route
`/einkauf/sendungen/:id` — Sammelfracht mit einer oder mehreren
Bestellungen (n:m über `eingangs_sendung_bestellungen`).

| Schritt | Art | Aktion / Teilprozess | Zustand |
|---|---|---|---|
| Ware ist bestellt | start | | |
| Sendung anlegen | aktion | `einkauf.sendung_anlegen` | `geplant` |
| Verschifft (Raten fällig) | aktion | `einkauf.sendung_verschiffen` | `verschifft` |
| Verzollt | aktion | `einkauf.sendung_verzollen` | `verzollt` |
| Angekommen | aktion | `einkauf.sendung_ankommen` | `angekommen` |
| Wareneingänge buchen | prozess | `wareneingang`, `teilprozess_link {"spalte": "eingangs_sendung_id"}` | |
| Abrechnen (Kosten verteilen) | aktion | `einkauf.sendung_abrechnen` | `abgerechnet` |
| Stornieren | aktion | `einkauf.sendung_stornieren` (aus geplant/verschifft) | `storniert` |
| Erledigt | ende | | |

- Kanten: verschifft → verzollt („See/Luft: Spediteur verzollt") oder
  direkt → angekommen („Kurier verzollt selbst", Express).
- **Teilprozess Wareneingang:** die Eingänge der Bestellungen hängen über
  `stock_pickings.eingangs_sendung_id` an der Sendung; „abrechnen" bietet
  der Prozess erst an, wenn alle am Ende ihres Prozesses sind. Damit ist
  `wareneingang` jetzt Teilprozess von zwei Prozessen (auch
  `einkauf_wareneingang_rechnung`) — der Konsistenz-Wächter lässt ihn nur
  abschalten, wenn beide Eltern aus sind.
- **Kein zweites Token-Modell:** „Verschifft" schreibt den Tag als
  `purchase_orders.verschifft_am` an die Bestellungen — die Zahlplan-Raten
  „bei Verschiffung" rechnet `zahlplan_faelligkeit` daraus wie bisher; der
  Bestellprozess selbst läuft unverändert.
- Prozessfrei (Arbeit an der Sendung): bearbeiten, Bestellungen zuordnen
  und herausnehmen, Kosten erfassen/stornieren, schätzen, verteilen,
  Zollbescheid erfassen; dazu `einkauf.pflichtdokumente_nachfragen` (nur
  ein Mail-Entwurf, gesendet im Prozess `mail_versand`) und
  `einkauf.einstand_vorschlag_uebernehmen`.
- Job `einkauf_digest` (Fähigkeit `einkauf:zusammenfassung`): die tägliche
  Cockpit-Zusammenfassung in den Telegram-Kanal — kein Prozessschritt,
  Cron `?task=einkauf`.
- `prozess_beleg_daten` liefert neu für Bestellungen `drittland`,
  `hat_anzahlung`, `ware_eingegangen`, `eingang_am` und für Sendungen
  `zoll_noetig` — die Bedingungen der Pflichtdokument-Regeln
  (`pflichtdokument_regeln`) lesen sie mit derselben Bedingungssprache wie
  die Weichen.

Fixture: `fixtures/eingangs-sendung.ts` (See mit Verzollung, Wareneingang
und Abrechnung; Express ohne Verzollung; Storno vor dem Verschiffen).
Paket: überall, wo das Einkaufsprojekt aktiv ist. Details:
[module/einkaufstool.md](module/einkaufstool.md) (Stufe 5).

## Einkaufs-Agent: Vorschläge als Beleg ohne Prozess, eigene KI-Spur (Migration 0109, umgesetzt)

Der Agent ist **kein Prozessschritt** und schaltet keinen Belegstatus. Er
bereitet vor; was daraus wird, entscheidet ein Mensch über bestehende
Aktionen — der Belegstatus bleibt die einzige Wahrheit:

- `ki_vorschlag` steht in `prozess_modelle` (Tabelle `ki_vorschlaege`,
  Statusspalte `status` offen/angenommen/verworfen/fehler, ohne Route — die
  Karte hängt an Thread, Projekt, Bestellung, Lieferant), damit
  `einkauf.vorschlag_annehmen`/`_verwerfen`/`_aendern` den Existenz-Check
  des Torwächters nutzen. Einen Prozess hat der Vorschlag bewusst nicht
  (Arbeitsvorrat am Beleg, wie Mail-Threads); alle drei Aktionen sind
  `prozessfrei` und **nicht `ki`**.
- **Annehmen ruft die vorgeschlagene Registry-Aktion über den Torwächter
  auf — als der annehmende Mensch.** Gehört sie zu einem Prozessschritt
  (heute keine der vorschlagbaren: alle `prozessfrei`), gelten dessen
  Schritt-Rechte wie bei jedem Klick.
- KI-Entwürfe sind gewöhnliche Belege im Prozess `mail_versand` (Zustand
  `entwurf`); Freigabe und Senden laufen unverändert.
- Jobs `ki_mail_triage` (Fähigkeit `ki:mail_sichten`) und
  `ki_dokument_lesen` (`ki:dokument_lesen`) laufen in der **Spur „ki"**
  (`JobEintrag.spur`, `runDueJobs(…, 'ki')`, Cron `?task=ki`) — kein
  Dienstschritt eines Prozesses, sondern Begleitung jeder eingehenden
  Nachricht bzw. jedes neuen Dokuments.

Details: [module/einkaufstool.md](module/einkaufstool.md) (Stufe 6).

## Kommissionieren: optionaler Sammelschritt vor dem Packtisch (Migration 0091, umgesetzt)

Zwischen „Verfügbarkeit" und „Packtisch" liegt im Versandprozess der
**optionale** Schritt `kommissionieren` (Aktion `lager.kommissionieren`,
Kanten „Ware sammeln" und „zum Packtisch"). Wie der Packtisch trägt er
**keinen eigenen `zustand`** und deklariert **keinen `uebergang`**: die
Lieferung bleibt `assigned`, gesammelt ist eine Tatsache am Beleg
(`stock_pickings.kommissioniert_am/_von`, je Bewegung
`qty_kommissioniert`) — kein zweites Token-Modell. Der direkte Weg
Verfügbarkeit → Packtisch bleibt; abgeschaltet
(`einstellungen.prozessschritt_schalten`) verschwinden Schritt und
Menüpunkt, `prozessschritt_aktiv` steuert beides.

Die Knöpfe sind registrierte Aktionen: `lager.kommissionierung_starten`
(prozessfrei, Sperre gegen zwei Sammler), `lager.kommissionieren`
(Schrittaktion, harter Mengenabgleich aus `kommissionier-logik.ts` —
derselbe, den der Handy-Screen rechnet) und `versand.packzettel_drucken`
(prozessfrei, Auswahl in der Versand-Liste). Fixture-Lauf 5 („Ware
sammeln, dann Packtisch") beweist Bestellung → Sammeln → Packtisch →
Shop-Rückmeldung mit gesetzter Marke. Oberfläche und Bedienung:
docs/module/versand.md, Abschnitt „Kommissionieren".

## Reparatur end-to-end: Kundenformular → Anfrage → Reparatur → Rückversand (Migrationen 0081/0082, umgesetzt)

Der Reparaturprozess bekommt beide Enden per Post, und die Anfrage des
Kunden wird ein eigener Laufzeit-Prozess. Entscheidungslog 2026-09-19,
Fachdoku [module/reparatur.md](module/reparatur.md).

**Prozess `reparatur_anfrage`** (modell `vorgang`, Bereich Reparatur; Felder
`kontakt_name`, `email`, `telefon`, `strasse`, `hausnummer`, `plz`, `ort`,
`land`, `fehlerbeschreibung`, `bestellnummer` als `feld_definitionen` am
Prozess, sichtbar nur im Anlage-Schritt):

| Schritt | Art | Aktion / Verknüpfung | Zustand |
|---|---|---|---|
| Anfrage eingegangen | start | | |
| Anfrage erfassen | aktion | `vorgang.anlegen` | `neu` |
| Rückfrage beim Kunden (optional) | aktion | `vorgang.status_setzen` | `rueckfrage` |
| Annehmen → Reparaturauftrag | aktion | `reparatur.anfrage_annehmen` | `angenommen` |
| Ablehnen | aktion | `vorgang.status_setzen` | `abgelehnt` |
| Reparatur & Rückversand | prozess | Teilprozess `reparatur` (über `repair_orders.origin_*`) | |
| Erledigt | ende | | |

Das öffentliche Formular `/service/reparatur` legt den Vorgang ohne Sitzung
an (Quelle `kundenformular`, Absender-Hash zur Drosselung) — der zweite
sanktionierte Schreibweg neben der Registrierung.

**Seit 2026-10-01 auch im Shop:** dasselbe Formular unter
`https://<shop>/apps/reparatur` über den Shopify App Proxy (Route
`/api/shopify/proxy`, Signatur mit dem Client Secret, Antwort als Liquid im
Theme, Quelle `shop`). Beide Kanäle rufen denselben Eingang
`reparaturanfrageAufnehmen` (`modules/reparatur/anfrage-eingang.ts`) — die
Ausnahme vom Torwächter bleibt ein Codepfad; danach läuft alles wie oben
über die Registry. Dubletten (gleiche E-Mail und Beschreibung binnen
10 Minuten) bekommen die Nummer der ersten Anfrage. Entscheidungslog
2026-10-01, Einrichtung in [website.md](website.md).

**Seit 2026-12-10 (0163):** Die Details-Karte der Anfrage gliedert die
Felder in Kontakt, Adresse und Anliegen, die Fehlerbeschreibung ist ein
mehrzeiliges Textfeld (`feld_definitionen.gruppe`, Typ `mehrzeilig` — für
jeden Vorgangs-Prozess nutzbar). Die Karte „E-Mails vom System" zeigt, was
KRNL dem Kunden zu Anfrage und Reparaturauftrag geschickt hat
(Eingangsbestätigung, Retourenlabel) — siehe
[module/integrationen.md](module/integrationen.md), Abschnitt Mailverlauf.

**Prozess `reparatur` v2** (per `prozess_version_kopieren`, v1 archiviert):
neue Schritte `retourenlabel` (`reparatur.retourenlabel_senden` →
`awaiting_device`, optional), `eingang` (`reparatur.geraet_eingegangen` →
`received`) und `rueckversand` (`reparatur.rueckversand_label` → `shipped`);
Kanten anlegen→retourenlabel („Gerät kommt per Post"), anlegen→bestaetigen
(„Gerät liegt vor"), retourenlabel→eingang→bestaetigen, kosten→rueckversand
(Default „Garantie / ohne Angebot"), angebot→rueckversand, rueckversand→ende;
Storno zusätzlich aus `awaiting_device`/`received`. Angebot und Rückgabe
werden nach `repaired` bei kostenpflichtigen Reparaturen beide angeboten.

**Scan-Kette am Wareneingang:** Retouren-Sendungsnummer oder RMA-Nummer im
Kopf-Scanfeld → Reparaturseite mit geöffnetem Formular „Gerät eingegangen"
→ Enter (`/api/scan` liefert `?schritt=eingang`, das Prozess-Panel reicht
es als `sofortOffen` an die generierten Formulare durch — nur wenn der
Schritt gerade angeboten wird). Auch Vorgangsnummern (`VG/…`) sind
scannbar und führen zum Vorgang. Keine Bestandsbuchung; erwartete
Rücksendungen im Zulauf.

**Sendungen ohne Lieferung:** `shipments.picking_id` ist optional,
`repair_order_id` kommt dazu (genau eins per Check). Der DHL-Aufruf lebt im
gemeinsamen Kern `dhlLabelErzeugen`; `createLabelForRepair` ist der zweite
Aufrufer neben `createLabelForPicking`. Tracking-Sync unverändert.

**Fixtures:** `reparatur-anfrage.ts` (annehmen mit Label, bekannter Kunde,
annehmen ohne Label, ablehnen) und `reparatur.ts` (kostenpflichtig mit
Angebot, Garantie mit DHL-Rückversand, per Post mit Retourenlabel/Eingang/
Angebot/Rückversand, Abholung ohne Label, Storno). `tests/reparatur.test.ts`
prüft die SQL-Statusfunktionen, `tests/reparatur-anfrage.test.ts` die
Eingangsregeln, Felder und Registry-Statik.

## Etiketten: Fertigungs- und Artikel-Etikett (umgesetzt, ohne Migration)

Die Druckarten `fertigungsetikett`/`artikeletikett` aus 0087 haben jetzt
ihre Aktionen: `fertigung.etikett_drucken` (ids; Knopf am Auftrag, Auswahl
der Auftragsliste) und `lager.artikeletikett_drucken` (Positionen Variante ×
Anzahl; Variante, erledigter Wareneingang, `ki: true`). Beide
**prozessfrei** — Drucken ändert keinen Belegstatus — und mit demselben
Druckweg wie Zettel und Packzettel (Platz → Ersatz → PDF im Browser).
**Kein Autodruck beim Bestätigen**: ein automatischer Druck würde, wenn
gewünscht, ein Schritt im Fertigungsprozess, keine Nebenwirkung von
`fertigung.bestaetigen` (Entscheidungslog 2026-10-01). Aufbau der Etiketten:
[module/versand.md](module/versand.md) „Etiketten".

## Storno von Shop-Aufträgen führt Shopify (Migration 0110, umgesetzt)

Betreiber 2026-10-02: „Keine Stornofunktion in KRNL — Shopify führt." Der
Verkaufsprozess bekommt einen Storno-Zweig je Herkunft:

- **Manuelle Aufträge:** Aktion `verkauf.stornieren` wie bisher (Kanten
  `anlegen/bestaetigen → stornieren` nur, wenn `source` nicht `shopify`).
- **Shop-Aufträge:** Ereignis `shop_storniert` (`shop:bestellung_storniert`).
  Storniert und erstattet wird im Shopify-Admin; der Webhook ruft
  `cancel_sales_order` auf. Der Dienstschritt „Storno an den Shop melden"
  (0047, Job `shopify_order_cancel`) ist weg — KRNL schreibt keinen Storno
  mehr an Shopify. `verkauf.stornieren` und `verkauf.zurueck_auf_angebot`
  lehnen Shop-Aufträge ab; am Auftrag steht statt des Knopfs der Link
  „In Shopify stornieren".

Nachgelagert zieht der Storno (beide Wege) mit:
- `cancel_sales_order`: offene Lieferungen samt Reservierung (die frei
  gewordene Ware geht an Wartende, 0086, und als Bestand an den Shop),
  nicht begonnene Fertigung (angebrochene bleibt mit Hinweis), offene
  Druckaufträge, wartende Shop-Rückmeldungen.
- `verkauf/storno-nachlauf.ts` nach der Transaktion: DHL-Labels stornierter
  Lieferungen werden bei DHL storniert. Ist die Lieferung schon ausgebucht,
  das Paket aber nicht übergeben, gibt es eine Aufgabe fürs Lager
  („nicht verschicken, Label stornieren, per Retoure zurückbuchen").

Der Belegstatus bleibt die Wahrheit: Nach dem Shop-Storno steht der Auftrag
auf dem Schritt mit Zustand `cancel` („Stornieren"). Das Ereignis ist der
sichtbare Zweig, kein zweiter Zustand. Tests: Fixture `verkauf` (Lauf
„Shop-Auftrag: Storno kommt aus Shopify"), `tests/prozesse/shop-storno.test.ts`.

## Kundenrechnung: Prozess `kundenrechnung` (Migration 0115, umgesetzt)

**Probelauf (0117):** Vorgabe jeder Instanz ist `settings.rechnung.modus =
'test'` — Belege entstehen als Testrechnungen (`probe = true`,
PROBE-Nummern) mit denselben Schritten und Übergängen, zählen aber nirgends
und werden vor dem Scharfschalten gelöscht; Details in
[module/verkauf.md](module/verkauf.md) „Probelauf".

Beleg `kundenrechnung` (`kundenrechnungen`, RE-/GU-Nummern, Status
offen → bezahlt / storniert, Route `/verkauf/rechnungen/:id`). Der Prozess
beginnt meist mitten drin: die Rechnung entsteht von selbst mit der
gebuchten Lieferung (Trigger), der Schritt `rechnung` gilt nur ohne
Automatik (Knopf an der Lieferung).

| Schritt | Art | Aktion | Bemerkung |
|---|---|---|---|
| rechnung | aktion | `verkauf.rechnung_erstellen` | aus der gebuchten Lieferung, `record_id` = Lieferung |
| zahlen | aktion | `verkauf.rechnung_zahlen` | Bankkonto + Betrag (Register, Teilzahlung) oder ohne Konto (bar/Shop) |
| stornieren | aktion | `verkauf.rechnung_stornieren` | volle Gutschrift mit Bezug; aus `rechnung` und `zahlen` erreichbar |
| ende | ende | — | |

Prozessfrei an der Rechnung: `verkauf.gutschrift_erstellen` (Teilgutschrift,
Rechnung bleibt), `verkauf.rechnung_mahnen` (Stufen 1–3, nur fällig),
`verkauf.rechnung_details`, `verkauf.datev_uebergeben`; Einstellungen
`einstellungen.rechnungen_setzen`, `einstellungen.nummernkreis_setzen`.
Fixture `kundenrechnung` (Shop-Lieferung → bezahlt → Storno mit
Gutschrift; Firmenkunde → offen → Zahlung über das Register; Automatik aus
→ Rechnung von Hand). Fachlich: [Modul Verkauf](module/verkauf.md),
Entscheidungslog 2026-10-16.

## Einrichtungsaufgaben: Betreiber-Todos, die den Reset überleben (Migration 0116, umgesetzt)

Was der Betreiber vor dem Stichtag tun muss, stand im Chat und im
Go-Live-Plan — und war nach „Betriebsdaten löschen" weg. Jetzt ist die Liste
**Struktur** (Tabelle `einrichtungsaufgaben`: Schlüssel, Titel, Text, Link
auf die Seite in KRNL, Rolle, Frist in Tagen) und jede Zeile wird eine
normale **Aufgabe** für das Team Verwaltung (Rolle `admin`): sie steht in
der Übersicht und auf `/aufgaben`, mit Knopf **Öffnen** zur Seite
(`aufgaben.link`) und wird über `aufgaben.erledigen` abgehakt.

- `einrichtungsaufgaben_anlegen()` legt für jede aktive Zeile ohne Aufgabe
  eine offene an (idempotent; `aufgaben.einrichtung_schluessel` ist je
  Datengeneration eindeutig, auch erledigte zählen). Läuft am Ende der
  Migration, die Einträge bringt, und in `demodaten_loeschen()` — damit
  stehen die Todos nach jedem Reset (Stufe 1 und Werkszustand) wieder offen.
- Neue Betreiber-Todos = neue Zeilen per Migration plus der Funktionsaufruf;
  keine freie Server Action, kein zweiter Aufgabentyp.
- Erste Liste (Kundenrechnungen aus KRNL, 0115): Nummernkreise RE-/GU-
  setzen, Firmendaten für den Rechnungsfuß, sevDesk-Rechnungsausgang
  abschalten, DATEV-Konten abstimmen, Rechnungsversand per Mail festlegen.
- Geprüft in `tests/demodaten.test.ts`: nach dem Reset vollständig offen,
  kein Doppel beim zweiten Aufruf, erledigt bleibt bis zum Reset erledigt.

## Noch offen (Kurzfassung)

- **Kundenrechnungen (AR)** — das einzige fehlende Glied der Verkaufskette:
  Ausgangsrechnung, Zahlungseingang, Mahnwesen. Erst damit bekommt der
  Verkauf seinen Abrechnungs-Teilprozess (siehe oben).
- **Signal-Kopplung deklarativ machen**, sobald ~5 Stellen von Hand
  verdrahtet sind: Signale als Schritt-Metadaten deklarieren (welcher
  Schritt trägt welches Beleg-Signal), Oberflächen fragen generisch, ein
  Vollständigkeitstest findet vergessene Kopplungen. Heute sind es drei
  Stellen (Einkaufs-Abrechnung, Beschaffungs-Navigation, Verkaufs-
  Abrechnung entfernt) — Handverdrahtung ist noch billiger.
- Fähigkeits-Umbenennung der Job-Kinds — bewusst zurückgestellt: die
  Fähigkeits-Schicht liegt bereits im JOB_KATALOG (anbieterneutral,
  getestet), ein Umbenennen der persistierten Kinds (integration_jobs,
  Dedupe-Schlüssel) brächte Datenmigration ohne Verhaltensgewinn.

## Retoure: Prozess `retoure` (Migration 0119, umgesetzt)

Beleg `retoure` (`retouren`, Nummern `RT/…`, Status `angefragt` →
`genehmigt` → `eingegangen` → `geprueft` → `abgeschlossen`, Zweige
`abgelehnt` und `storniert`), Bereich Versand, nur Shop-Aufträge. Schritte:
Retoure anfragen (`versand.retoure_anlegen`, Beleg = Verkaufsauftrag; das
Portal im Shop ruft dieselbe SQL-Funktion) → Genehmigen + Retourenlabel →
Ware eingegangen (auch direkt aus „angefragt") → Prüfen und zurückbuchen →
Ereignis „Im Shop erstattet" (`shop:bestellung_erstattet`, Bestell-Webhook)
→ Abschließen (Fertigung anpassen; von Hand nur mit Bestätigung der
Erstattung). Die Erstattung ist ein Ereignis mit Zeitstempel, kein zweiter
Zustand; kommt sie vor der Prüfung, schließt die Prüfung ab.
Fachdoku: [module/retouren.md](module/retouren.md). Fixture `retoure`
(drei Läufe), `tests/prozesse/retouren.test.ts`.

