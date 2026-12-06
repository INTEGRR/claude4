# Filterleiste — ein Baustein für Listen

Stand 2026-12-06 (Entscheidungslog „Filterleiste: ein Baustein für alle
Listen", „… SQL-Baustein und Datumsfeld", „Fertigungsaufträge …",
„Kommissionieren …"). Angeschlossene Listen, je per Einstellung
eingeschaltet (Standard aus, siehe [Umschalter](#umschalter)):

| Liste | Seite | ausgewertet |
|---|---|---|
| **Versandbereit** (`versand-bereit`) | `/versand` | im Speicher (der Regelvorschlag entsteht in TypeScript) |
| **Kommissionieren** (`kommissionieren`) | `/kommissionieren` | in der Datenbank ([SQL-Baustein](#sql-baustein)), vor der Grenze von 200 |
| **Fertigungsaufträge** (`fertigung-auftraege`) | `/fertigung` | in der Datenbank, vor `limit/offset` (die Liste blättert) |

## Bedienung

Von oben nach unten:

1. **Ansichten** als Schilder — fertige Filter der Liste (Versandbereit:
   Alle, Einzelpositionen, Kleinpaket, Welt (zollpflichtig), Am Packtisch;
   Kommissionieren: Alle, Meine, Einzelpositionen, Dringend, Papierweg
   offen; Fertigung: Alle, Bestätigt, In Bearbeitung, Startbar, Material
   fehlt, Überfällig, Erledigt).
   Die aktive ist dunkel gefüllt. Eine Ansicht ersetzt Filter und Suche;
   die Sortierung bleibt. Gespeicherte eigene Ansichten kommen in Phase 2.
2. **Schnellsuche** — durchsucht alle Textspalten der Zeile; jedes Wort
   muss irgendwo vorkommen (Groß/klein und Akzente egal). Versandbereit:
   Lieferung, Auftrag, Shop-Nummer, Kunde, Empfänger, Firma, PLZ, Ort,
   Land, Versandmethode (Code und Name), Artikelname, Merkmale und SKU der
   Positionen.
3. **Chips** — ein Chip je aktivem Feld („Produkt · NATIVE 1800 HE · 3 von
   6 Varianten"). Klick öffnet den Editor, ✕ entfernt den Filter. Die
   Standardfelder stehen als gestrichelte Chips bereit, „+ Filter" bietet
   die übrigen an.
4. **Ergebniszeile** „37 von 89 Lieferungen · Filter zurücksetzen".
5. **Sortieren** per Klick auf den Spaltenkopf (auf, ab, zurück zur
   Standardreihenfolge); am Handy, wo die Spaltenköpfe fehlen, als Zeile
   „Sortieren: …" über der Liste.

Editor je Feldtyp — überall gleich:

| Typ | Bedienung |
|---|---|
| Haken (`auswahl`) | Nur Haken, keine Bedingung: angehakt = gezeigt, mehrere Haken = eines davon. Je Wert die Anzahl, gezählt unter allen übrigen Filtern. Kein „ist keines von". Wirkt sofort. |
| Ja/Nein (`janein`) | Zwei Knöpfe; nochmal klicken hebt den Filter auf. Wirkt sofort. |
| Zahl (`zahl`) | „von … bis …", ein Feld reicht, Grenzen inklusive. „Übernehmen". |
| Gewicht (`gewicht`) | wie Zahl, Eingabe in g oder kg, deutsches Komma („1,5" kg). In der Adresse immer Gramm. |
| Datum (`datum`) | Schnellwahl als Knöpfe — heute · gestern · diese Woche (Montag bis Sonntag) · letzte 7 Tage (heute und die sechs davor) · dieser Monat · letzter Monat; wirkt sofort, nochmal klicken hebt auf. Oder „von … bis …" (ein Tag reicht, beide Tage zählen mit), „Übernehmen". Tage immer nach deutscher Zeit (Europe/Berlin). |
| Text (`text`) | Nur hier eine Bedingung: enthält · beginnt mit · endet mit · ist genau · enthält nicht · ist leer · ist nicht leer. Felder mit mehreren Werten (SKU je Position, Kunde/Empfänger/Firma): positive Bedingungen genügen mit einem Treffer, „enthält nicht" verlangt, dass keiner passt. „ist leer" bei der SKU = mindestens eine Position ohne SKU. |
| Produkt (`produkt`) | Baum Eltern-Artikel → Varianten. Haken am Artikel = alle Varianten, auch archivierte und künftige (über die Artikel-ID); aufklappen für einzelne Varianten. Sind alle aktiven Varianten einzeln gewählt, wird daraus der Artikel. Zusatzhaken „nur Lieferungen, die ausschließlich Gewähltes enthalten" — nur, wo eine Zeile mehrere Positionen hat (Versandbereit, Kommissionieren; nicht bei den Fertigungsaufträgen, dort ist es genau ein Erzeugnis je Zeile). Suchfeld über Name, Merkmal und SKU. Merkmal-Filter über alle Artikel: Phase 2. |

Jede Änderung ist eine Navigation auf die neue Adresse — die Zurück-Taste
nimmt sie zurück, der Link lässt sich teilen. Kein Scan-Sonderverhalten,
keine Tastenkürzel (Phase 2).

## Adress-Grammatik

Der ganze Zustand steht in der Adresse (`src/modules/listen/adresse.ts`):

| Parameter | Bedeutung |
|---|---|
| `q=wörter` | Schnellsuche |
| `feld=wert1,wert2` | Haken — nur Codes/IDs (`methode=V62KP,V66WPI`, `land=CH`) |
| `feld=ja` / `feld=nein` | Ja/Nein (gelesen werden auch `on/1/true`, `off/0/false`) |
| `feld.ab=1` · `feld.bis=3` | Zahl/Gewicht (Gewicht in g); `feld=1` heißt genau 1 |
| `feld=heute` · `gestern` · `woche` · `7tage` · `monat` · `vormonat` | Datum: Schnellwahl |
| `feld.ab=2026-12-01` · `feld.bis=2026-12-06` | Datum: von–bis (ISO-Tage, inklusive); `feld=2026-12-01` heißt genau dieser Tag |
| `feld=text` | Text enthält |
| `feld.beginnt=` · `.endet=` · `.genau=` · `.ohne=` | weitere Textbedingungen |
| `feld.leer=1` · `feld.gesetzt=1` | ist leer / ist nicht leer |
| `produkt=t:<artikel-id>,v:<varianten-id>` | Artikel (alle Varianten) bzw. einzelne Varianten |
| `produkt.nur=…` | dasselbe, nur Zeilen ausschließlich aus Gewähltem (wo die Liste das kennt; sonst Hinweis) |
| `sort=feld` · `sort=-feld` | Sortierung (− = absteigend) |

- Feldschlüssel: `^[a-z][a-z0-9_]*$`, eindeutig je Liste; `q`, `sort` und
  die fremden Parameter der Seite sind reserviert.
- **Kanonische Form**: `q`, dann die Felder in Definitionsreihenfolge, dann
  `sort`, dann fremde Parameter; Haken-Werte sortiert. Gleicher Zustand =
  gleiche Adresse (Rundlauf-Test).
- **Fremde Parameter** (Versand: `seite`, `pro` der Karte „Sendungen";
  Fertigung: `seite`, `pro` der eigenen Seitenleiste) werden nie als
  Filter gelesen. Auf `/versand` reisen sie unverändert mit; auf
  `/fertigung` beginnt eine Filteränderung wieder auf Seite 1 (`seite`
  fällt weg, `pro` bleibt), Blättern behält alle Filter.
- **Unbekanntes oder Ungültiges** führt nie zu einem Fehler: es fällt weg
  und steht als Hinweis über der Liste („Filter „land=XYZ1" ignoriert —
  Lieferland kennt „XYZ1" nicht."). Leere Werte (`sku=` aus alten
  Formularen) fallen still weg. Grenzen: Wert ≤ 2.000 Zeichen, Text ≤ 100,
  Suche ≤ 200, ≤ 100 Haken.
- **Aliase**: ein Schlüssel verschwindet nur über einen Alias der
  Definition (Wächter mit Schnappschuss in `tests/filterleiste.test.ts`).

### Alte Adressen von /versand

Sie behalten ihre Bedeutung in beiden Stellungen des Umschalters:

| alt | neu gelesen als |
|---|---|
| `einzel=on` | Einzelposition = ja |
| `sku=X` | SKU enthält X (Groß/klein egal) |
| `land=CH` | Lieferland = CH (auch `ch`, `CHE`) |
| `produkt=V53WPAK` | Versandmethode = V53WPAK (Alias: ohne `t:`/`v:` und ein DHL-Code) |

### Alte Adressen von /fertigung

Gelesen über Aliase der Definition (`src/modules/fertigung/auftraege-definition.ts`),
in beiden Stellungen des Umschalters gleich:

| alt | neu gelesen als |
|---|---|
| `status=confirmed` (jeder Belegstatus) | Status = Bestätigt (gleicher Schlüssel) |
| `status=ueberfaellig` | Überfällig = ja (es ist kein Belegstatus) |
| `material=bereit` | Startbar = ja (bestätigt, Material vollständig — genau der alte Filter) |
| `produkt=<Varianten-ID>` | Produkt = diese Variante (`v:`) |
| `auftrag=<Verkaufsauftrag-ID>` | Verkaufsauftrag = dieser Beleg (Chip „S00811 · #1234"); Querverweise aus Verkauf und Kommissionieren |
| `seite`, `pro` | Seitenleiste wie bisher |

Der Prozesstest `tests/prozesse/filterleiste-sql.test.ts` gleicht 144
Kombinationen von `status`, `produkt`, `material` und `auftrag` (und drei
Seiten) gegen die alte Abfrage ab — dieselben Aufträge in derselben
Reihenfolge. Was früher ein Fehler 500 war (`status=erfunden`) oder still
ignoriert wurde (`produkt=keine-uuid`), ist jetzt ein Hinweis; `auftrag=`
ohne ID ist ein Textfilter „Auftrag enthält …".

### Alte Adressen von /verkauf

| alt | neu gelesen als |
|---|---|
| `status=draft` (jeder Belegstatus) | Status = Angebot (gleicher Schlüssel; „Angebot gesendet" bleibt draußen wie bisher) |
| `q=…` | Schnellsuche — wortweise, `%`/`_` wörtlich; eine Obermenge der alten Teilstring-Suche (Nummer, Shop-Nummer, Kunde), dazu Empfänger, Firma, E-Mail, Kundenreferenz |
| `seite`, `pro` | Seitenleiste wie bisher |

Der Prozesstest `tests/prozesse/filterleiste-listen.test.ts` gleicht 40
Kombinationen von `status` und `q` (und vier Seiten) gegen die alte
Abfrage ab. `status=erfunden` war ein Fehler 500 (Enum-Cast), jetzt ein
Hinweis. Der Link vom Kontakt (`/verkauf?q=<Kundenname>`) wirkt weiter.

### Alte Adressen von /lager

| alt | neu gelesen als |
|---|---|
| ohne `offen` | wie bisher nur offene Transfers (Grundmenge) |
| `offen=0` | alle Zustände — Umschalter der Seite (fremder Parameter), kein Feld; jede Filteränderung, Ansicht und „Filter zurücksetzen" nehmen ihn mit |
| `art=receipt` (jede Art) | Art = Wareneingang (gleicher Schlüssel) |
| `ueberfaellig=1` | Überfällig = ja (gleicher Schlüssel) |
| `auftrag=<Verkaufsauftrag-ID>` | Verkaufsauftrag = dieser Beleg (Chip „S00811 · #1234", wie in der Fertigung); `auftrag=` ohne ID ist ein Textfilter „Auftrag enthält …" |
| `seite`, `pro` | Seitenleiste wie bisher |

Alt gegen neu: 60 Kombinationen von `art`, `offen`, `auftrag`,
`ueberfaellig` (und fünf Seiten) liefern dieselben Transfers in derselben
Reihenfolge. `art=erfunden` war ein Fehler 500. Einziger Unterschied:
`ueberfaellig=0` hieß früher „kein Filter" (nur `1` galt), jetzt „nicht
überfällig" — die Seite hat diesen Wert nie erzeugt.

### Alte Adressen von /lager/bestand

| alt | neu gelesen als |
|---|---|
| `filter=unterdeckung` | Unterdeckung = ja (Prognose unter null — genau der alte Filter) |
| `q=…` | Schnellsuche über Produkt, Variante, Artikelnummer, Barcode (wie `artikelPasst`), dazu Shop-Projekt; Akzente egal |
| `seite`, `pro` | Seitenleiste wie bisher |

Alt gegen neu: 12 Kombinationen von `q` und `filter` (und drei Seiten).
Andere Werte von `filter` waren schon immer wirkungslos, jetzt ein
sichtbarer Hinweis. Die Grenzen von Zahlen sind nicht negativ — „unter
null" ist das Feld Unterdeckung.

### Alte Adressen von /produkte

| alt | neu gelesen als |
|---|---|
| `q=…` | Schnellsuche über Name, Shop-Projekt, Artikelnummern und Barcodes aller Varianten (wie `produktPasst`), dazu Variantennamen |
| ohne `archiv` / `archiv=1` | aktive / nur archivierte Produkte — Umschalter der Seite (Schilder „Aktive / Archivierte"), kein Feld |
| `seite`, `pro` | Seitenleiste wie bisher |

Alt gegen neu: 14 Kombinationen von `q` und `archiv` (und drei Seiten).

### Alte Adressen von /kontakte

| alt | neu gelesen als |
|---|---|
| `art=kunden` / `art=lieferanten` | Rolle = Kunde / Lieferant (Alias) |
| `q=…` | Schnellsuche — wortweise über Name und E-Mail wie bisher, dazu Ort, PLZ, Telefon, Referenz, USt-ID, übergeordneter Kontakt |
| `seite`, `pro` | Seitenleiste wie bisher |

**Bewusste Änderung (Betreiber 2026-12-06), nur mit Schalter ein:** die
nackte Adresse zeigt keine Unterkontakte mehr (`parent_id` gesetzt —
Liefer-/Rechnungsadressen, Ansprechpartner). Die alte Gesamtmenge ist das
Schild „Alle inkl. Adressen" (`adressen=1`, Umschalter der Seite). Alt
gegen neu: 18 Kombinationen von `q` und `art` — mit `adressen=1` dieselben
Kontakte in derselben Reihenfolge, ohne genau diese minus die
Unterkontakte. `art=xyz` hieß früher „keine Treffer", jetzt Hinweis und
kein Filter (die Seite hat solche Werte nie erzeugt).

### Alte Adressen von /versand: Abgleich

Der Prozesstest `tests/prozesse/filterleiste-versand.test.ts` gleicht für
200 Kombinationen der vier alten Parameter die neue Auswertung gegen die
alte Funktion ab. Zwei bewusste Unterschiede: das Lieferland folgt der
Formel des Labels (ohne Land am Auftrag gilt das Land des Kunden, `DEU` =
`DE`), und „Positionen"/Einzelposition zählen verschiedene Varianten (wie
Kommissionieren; die alte Funktion zählte Gruppen gleicher SKU).

## Eine Liste anschließen

1. **Definition** (rein, ohne Server). Im Speicher nach dem Muster
   `src/modules/versand/versandbereit-definition.ts`: `id`, Felder
   (`schluessel`, `label`, `typ`, `standard`, `hinweis`, Getter je Typ:
   `wert`/`werte`/`positionen`; Haken mit festen `optionen` oder `pruefe`),
   `sortierungen`, `ansichten` (kanonische Abfrage), `suchtext`,
   `fremdeParameter`, ggf. `aliase`. In der Datenbank nach dem Muster
   `src/modules/fertigung/auftraege-definition.ts` (`SqlListe`): dieselbe
   Beschreibung, aber je Feld ein SQL-Ausdruck statt Getter, dazu `von`,
   `basis`, `idSpalte`, `standardOrdnung`, `suchtext` als SQL
   ([SQL-Baustein](#sql-baustein)). Höchstens Standardfelder plus zwölf.
2. In `src/modules/listen/katalog.ts` eintragen und die Schlüssel in den
   Schnappschuss von `tests/filterleiste.test.ts`.
3. Seite: `leseAdresse(def, searchParams)`, dann im Speicher
   `filtere`/`sortiere` (`src/modules/listen/auswerten.ts`) →
   `<Filterleiste definition={…} zeilen={…} …/>`; in der Datenbank
   `sqlZaehlung` (`src/modules/listen/sql-laden.ts`, Zähler, Produktbaum,
   Gesamtzahl) und die eigene Zeilenabfrage mit `bedingungen`/`ordnung`
   → `<Filterleiste definition={…} zaehlung={…} …/>`. Gemeinsam: `treffer`,
   `zustand`, `fremde`, `ignoriert`, `SortKopf`/`SortWahl`
   (`src/components/filterleiste.tsx`). Tabelle mit `TableWrap karten`
   (Handy: Karten, Beschriftung aus dem Spaltenkopf).
4. Hängt an der Liste eine Client-Auswahl (Haken je Zeile), leert sie sich,
   sobald sich die kanonische Abfrage ändert (Versand: `AuswahlBereich
   schluessel=…`; Fertigung: `FertigungBulk schluessel=…` mit Filter,
   Sortierung und Seite — auch die Druckstufe „Zettel gedruckt" und die
   Sitzungsablage gelten nur für genau diese Adresse) — sonst blieben bei
   einem Filterwechsel Haken an Zeilen stehen, die nicht mehr angezeigt
   werden. Kein React-`key` um die Leiste: der würde den offenen Editor bei
   jeder Änderung schließen.

## SQL-Baustein

`src/modules/listen/sql.ts` (rein; der SQL-Tag wird hereingereicht —
postgres.js `sql` oder im Test eine Attrappe) baut aus Definition und
Zustand parametrisierte Fragmente; `sql-laden.ts` führt die Zähler aus.

- **`bedingungen(t, def, zustand, { ohne, kontext })`** — `where`:
  Grundmenge (`basis`), Schnellsuche (jedes Wort als `like` über
  `suchtext`), alle Felder. `ohne` lässt ein Feld aus (Zähler).
- **`ordnung(t, def, zustand)`** — `order by`: die gewählte Sortierung als
  festes Fragment `asc nulls last`/`desc nulls last`, dann die
  Standardreihenfolge, zuletzt die ID der Zeile (stabil beim Blättern).
- **`zaehlAbfrage`/`produktZaehlAbfrage`** — Anzahl je Haken-Wert per
  `group by` unter allen übrigen Bedingungen; je Artikel und Variante per
  `grouping sets`, eine Zeile zählt je Artikel einmal.
- **Geschlossene Tabelle Bedienung → SQL**:

| Typ | SQL |
|---|---|
| Haken | `coalesce(ausdruck::text, '-') = any($werte::text[])` (`-` = „ohne"); mehrere Werte je Zeile: `exists (select 1 from (werte) w where w.wert = any(…))`, „ohne" = `not exists` |
| Ja/Nein | `coalesce(bedingung, false)` bzw. `not …` |
| Zahl/Gewicht | `ausdruck >= $ab::numeric` / `<= $bis::numeric` |
| Datum | `ausdruck >= (tag::timestamp at time zone 'Europe/Berlin')` und `< (folgetag …)` — Schnellwahl als feste Fragmente über `(now() at time zone 'Europe/Berlin')::date`, von–bis mit `$tag::date`; sommerzeitsicher |
| Text | normalisiert (klein, Akzente weg, ß → ss — wie die Suche im Speicher) und `like $muster` mit Escaping wie `auswahl-suche.ts`; „ist genau" mit `=`; mehrere Spalten: positive Bedingungen mit `or`, „enthält nicht" als `not (… or …)`, „ist leer" = alle leer; je Position über `exists` auf eine Unterabfrage `wert` |
| Produkt | `exists (select 1 from (positionen) pos where pos.artikel = any($t) or pos.variante = any($v))`; „nur" zusätzlich `not exists (… where not …)` |

- **Nutzerwerte nur als Parameter**, vorher geprüft (`zustandPruefen`):
  gültige Option oder Prüffunktion, UUID, endliche Zahl, echter ISO-Tag,
  Text ≤ 100 Zeichen, Suche ≤ 200. Kein `.unsafe` unter
  `src/modules/listen` (Wächter). Ein Test mit Attrappen-Tag
  (`tests/filterleiste-sql.test.ts`) prüft für jede Feld×Bedienung einer
  Testliste und jeder SQL-Liste des Katalogs, dass kein Nutzerwert im
  SQL-Text steht; der Prozesstest
  `tests/prozesse/filterleiste-sql.test.ts` lässt jede Kombination gegen
  eine echte Datenbank laufen.
- **Kontext**: Werte wie „ich" beim Sammler ersetzt `imKontext` durch den
  Namen des Benutzers — als Parameter.
- **Lieferland in SQL** (`src/modules/versand/lieferland-sql.ts`):
  dieselbe Formel wie `lieferland()` und das Label (Auftragsland, sonst
  Partnerland, sonst DE; Alpha-3 → Alpha-2 über die eine Ländertabelle
  als Parameter).

## Schritt 4: lesende Listen

Ab Schritt 4 (2026-12-06) schließen lesende Listen nach dem Muster von
`/fertigung` an — je Liste ein Schalter, Standard aus. Dazu kam im
Baustein:

- **Eine Ladefunktion** `leisteLaden` (`src/modules/listen/seite-laden.ts`):
  Adresse lesen, Zähler und Produktbaum, Zeilen der Seite und Treffer —
  in EINER Nur-Lese-Transaktion mit `set local statement_timeout = '5s'`
  (`listenLesen`, `src/modules/listen/sql-laden.ts`; `set local` endet mit
  der Transaktion und ist damit sicher hinter dem Transaktions-Pooler, Muster
  `src/modules/ki/sql-tool.ts`). Reißt eine Abfrage das Limit (57014),
  zeigt die Seite die Leiste mit der Meldung „Die Liste brauchte zu lange …
  Bitte enger filtern" statt eines Fehlers.
- **Haken mit mehreren Werten je Zeile** (`werte` statt `ausdruck`):
  Unterabfrage mit `wert` und `label` — Tags, Rollen, Shop-Projekte der
  Positionen, Beschaffungswege. Haken = mindestens ein Wert trifft (`exists`),
  „ohne" = kein Wert; der Zähler zählt jede Zeile je Wert einmal
  (`count(distinct id)` über `cross join lateral`, „ohne" per `union all`).
- **Betragsfelder verlangen das Recht „kosten"** (`recht: 'kosten'` an Feld
  und Sortierung; `fuerRechte(def, { kosten })` in
  `src/modules/listen/rechte.ts`). Ohne das Recht fehlt das Feld im
  Feldmenü, in Chips, Zählern und Sortierung, Ansichten mit ihm fallen weg;
  steht es in der Adresse, meldet die Leiste „Filter „summe.ab=30" ignoriert
  — nur mit dem Recht „Preise, Kosten und Umsätze"" und wendet ihn nicht an.
  Wächter (früher „keine Betragsfelder"): jedes Feld und jede Sortierung,
  deren Name nach Betrag klingt (Preis, Summe, Wert, Kosten, Einstand, €),
  trägt `recht: 'kosten'`; Test mit der Rolle Lager.
- **Umschalter der Grundmenge** (`offen=0` auf `/lager`, `archiv=1` auf
  `/produkte`, `adressen=1` auf `/kontakte`): Was heute eine
  Vorgabe mit Ausnahme ist („nur offene", sonst alles), bleibt ein
  Umschalter der Seite — ein fremder Parameter, den die Seite als
  `kontext.umschalter` an die `basis` der Definition gibt (die wählt nur
  zwischen festen Fragmenten). Ein Ja/Nein-Feld könnte „fehlt = nur offene"
  nicht ausdrücken, ohne die Bedeutung alter Links zu ändern.
- **Teure Felder**: Ausdrücke mit einer SQL-Funktion je Zeile (Summe über
  `sales_order_total`; Frei/Bestand/Prognose/Unterdeckung über
  `free_to_use`/`on_hand_qty`/`forecasted_qty` — die Bestandsliste rechnet
  die Mengen der Spalten erst nach `limit` für die Zeilen der Seite) stehen als Unterabfrage im Feld — gerechnet wird
  nur, wenn nach ihnen gefiltert oder sortiert wird, einmal je Zeile und
  Abfrage; nie als Haken (keine Gruppierung über sie).

| Liste | Pfad | Schalter | Standardfelder | weitere |
|---|---|---|---|---|
| Verkaufsaufträge | `/verkauf` | `verkauf` | Kunde, Status, Lieferstatus, Bestelldatum, Produkt | Lieferland, Herkunft, Shop-Projekt, Positionen, Auftrag, Tag, SKU, Fertigung offen, Im Shop angehalten, Gesperrt, Summe (kosten) |
| Bestand | `/lager/bestand` | `bestand` | Produkt, SKU, Kategorie, Shop-Projekt, Beschaffung | Frei, Bestand, Prognose, Unterdeckung, Eingehend, Ausgehend, Auf Bestellung gefertigt, Artikelgewicht, Tag |
| Produkte | `/produkte` | `produkte` | Produkt, SKU, Kategorie, Shop-Projekt, Beschaffung | Name, Verkaufbar, Einkaufbar, Auf Bestellung gefertigt, Produktart, Artikelgewicht, Varianten, Tag, Nummerierte Auflage, Preis (kosten) |
| Kontakte | `/kontakte` | `kontakte` | Rolle, Land, Ort, Tag | Firma, Kontaktart, Shopify-Kunde, E-Mail, PLZ, Gehört zu, Angelegt |
| Transfers | `/lager` | `lager` | Art, Status, Termin, Partner, Produkt | Überfällig, Quellbeleg, Verkaufsauftrag, Auftrag, Lieferland, Dringend, Positionen, SKU, Verantwortlich, Erledigt am |

Abweichungen vom Katalog-Entwurf (Quellen am Code geprüft): Herkunft ist
`manual`/`shopify` (nicht `manuell`); Produkt, SKU, Shop-Projekt und
Positionen zählen nur Produktpositionen ohne Dienstleistungen;
Versandmethode, Versandart (Shop) und Versandhindernis fehlen (Methode nur
mit Label belastbar, Versandart nicht gespeichert); Termin/Historisch
weggelassen (zwölf weitere Felder).

## Schritt 5: Schnellsuche der übrigen Listen

Listen ohne Filterleiste bekommen eine einheitliche Schnellsuche
(2026-12-06, ohne Schalter — sie erweitert nur das bisherige Verhalten):
`textPasst(eingabe, spalten)` in `src/modules/shared/schnellsuche.ts` —
dieselbe Regel wie die Artikelsuche (`suchMuster`): jedes Wort muss in
einer der Textspalten vorkommen, Groß-/Kleinschreibung und Reihenfolge
egal, `%`/`_`/`\` wörtlich, höchstens sechs Wörter. Die Spalten sind feste
SQL-Fragmente der Seite, die Wörter Parameter. Gefiltert wird in der
Abfrage vor `limit/offset` (bzw. vor der Grenze von 100/200). Das Suchfeld
`<Schnellsuche>` (`src/components/schnellsuche.tsx`) ist ein GET-Formular
mit `q`; alle übrigen Parameter (Schilder, Seitengröße) reisen versteckt
mit, eine neue Suche beginnt auf Seite 1, die Seitenleiste behält `q`.

| Liste | Parameter | durchsucht |
|---|---|---|
| `/versand`, Karte „Sendungen" | `sq` | Sendungsnummer, Lieferung, Reparatur, Kunde, Auftrag, Shop-Nummer |
| `/versand/retouren` | `q` | Nummer, Kunde/Empfänger, Bestellung, Positionen |
| `/verkauf/rechnungen` | `q` | Nummer, Kunde, Auftrag, Shop-Nummer, Kundenreferenz |
| `/einkauf` | `q` | Nummer, Lieferant, Projekt, Spediteur, Tracking |
| `/einkauf/sendungen` | `q` | Nummer, Bezeichnung, Spediteur, Träger, HBL/AWB, Container, Bestellung + Lieferant |
| `/einkauf/rechnungen` | `q` | Nummer, Lieferant, Rechnungsnummer des Lieferanten, Zahlungsreferenz, Bestellung |
| `/einkauf/projekte` | `q` | Nummer, Titel, Art, Verantwortlich, gewählter Lieferant, Positionen |
| `/einkauf/lieferanten` | `q` (bestand) | Name, Maildomain — dazu Ort, Einkäufer |
| `/reparatur` | `q` | Nummer, Kunde, Produkt, Auftrag, Shop-Nummer, Herkunft, Notiz |
| `/lager/lose` | `q` (bestand) | Los-/Seriennummer, Produkt — dazu Referenz, SKU |
| `/lager/inventur` | `q` | Produkt, SKU, Barcode, Lagerort, Notiz, Bucher (offene und gebuchte Zählungen) |
| `/produkte/zuordnung` | `q` (bestand) | Name, Artikelnummer, Barcode, Shop-ID, Shop-Angebote, Odoo-ID |
| `/aufgaben` | `q` | Titel, Beschreibung, Notiz, Zuständig, Ersteller, Erlediger |
| `/tickets` | `q` | Nummer, Titel, Seite, Meldender, Beschreibung, Auflösung |

- **Bestehende Suchen** (Lieferanten, Lose, Zuordnungen) laufen über
  dieselbe Funktion; ein bisheriger Suchbegriff trifft weiter (wortweise
  ist eine Obermenge des alten `ILIKE '%begriff%'`). Unterschied: `%` und
  `_` sind keine Platzhalter mehr (bei Lieferanten und Losen waren sie es
  ungewollt); die Odoo-ID der Zuordnungen trifft auch als Teil.
- **/versand**: `q` gehört der Schnellsuche von Versandbereit; die Karte
  „Sendungen" sucht mit `sq` (Versandbereit führt `sq` als fremden
  Parameter, sonst wäre er dort ein Hinweis „unbekanntes Feld").
- Filter-Schilder dieser Seiten sind unverändert (sie setzen wie bisher
  alle übrigen Parameter zurück, also auch die Suche).
- Wächter `tests/schnellsuche.test.ts`: diese Listen importieren
  `textPasst`, enthalten kein `ilike ${…}` und kein handgebautes
  `'%' + …`; neue Suchfelder sind `<Schnellsuche>`.

## Umschalter

`settings.filterleiste.versand`, `.kommissionieren`, `.fertigung`,
`.verkauf` (je Standard aus; die Liste der Schalter steht in
`src/modules/listen/schalter.ts`), geschrieben über die Registry-Aktion
`einstellungen.filterleiste_setzen` (Torwächter, Admin; nur die
übergebenen Listen ändern sich), bedienbar unter Einstellungen → Versand →
„Filterleiste (Listen)". Aus verhält sich jede Seite wie vorher.

**Kommissionieren** ein: Leiste über „Nächste Bestellung" (die Chips
bleiben dort sichtbar), Sortieren als Zeile; gefiltert vor der Grenze von
200 („200 von N angezeigt — Filter eingrenzen"). „Nächste Bestellung"
zieht aus der gefilterten Menge (eigene angefangene zuerst, sonst die
erste freie in der Standardreihenfolge, `naechsteImFilter`); Sperre und
Reservierung (`lager.kommissionierung_starten`) sind unverändert.

**Fertigung** ein: Leiste statt Status-Schildern, Produkt-Auswahl und
„nur startbare"; Spaltenköpfe sortieren, Karten am Handy; gefiltert in
SQL vor `limit/offset`, Seitenleiste und „N von M" stimmen überein. Die
Karte „Versendet — Fertigung noch durchführen?" wird nie mitgefiltert. Die
Sammelaktionen (Zettel, Etiketten, Start) arbeiten weiter mit den
ausdrücklich angehakten IDs; nach jeder Änderung der Adresse sind Haken und
Druckstufe leer.

**Verkauf** ein: Leiste statt Status-Schildern (mit Zählern über alle
Aufträge) und Suchfeld; Spaltenköpfe sortieren, Karten am Handy; die
Spalte „Summe" bleibt. Die Haken-Zähler rechnen unter den übrigen Filtern.

**Transfers** ein: Leiste statt Art-Schildern und Überfällig-Knopf; der
Knopf „Auch erledigte zeigen / Nur offene zeigen" bleibt unter der Leiste
und behält die Filter. Die Spalte „Positionen" und das gleichnamige Feld
zählen alle Bewegungen (wie bisher, auch stornierte).

**Bestand** ein: Leiste statt Suchfeld; Spaltenköpfe Produkt,
Artikelnr., Bestand, Frei, Prognose sortieren; Karten am Handy. Die Karte
„Ausschuss buchen" und der Unterdeckungs-Hinweis bleiben ungefiltert.

**Produkte** ein: Leiste statt Suchfeld; Name, Shop-Projekt, Varianten
und Preis (mit Recht) sortieren. Die Schilder „Aktive / Archivierte"
nehmen die Filter mit; die Haken der Sammelaktion gelten den angezeigten
Zeilen.

**Kontakte** ein: Leiste statt Schildern und Suchfeld; darunter die
Schilder „Ohne Adressen / Alle inkl. Adressen"; Unterkontakte zeigen in
der Namensspalte „Lieferadresse von …". Die Spalte „Belege" bleibt
(nur für die Zeilen der Seite gerechnet), als Feld weggelassen (teuer).

**Versandbereit** aus: `/versand` zeigt das bisherige GET-Formular mit vier Feldern und
rechnet mit `versandbereitListe` wie vorher. Ein: Filterleiste, neue
Spalten „Positionen" (Menge × Artikel · SKU) und „Versandmethode",
höchstens 200 gerenderte Zeilen mit Hinweis „200 von N angezeigt — Filter
eingrenzen" (Zähler und Filter rechnen über alle geladenen, bis zum Deckel
von 2.000). Massendruck und Packzettel arbeiten mit den angezeigten
Lieferungen.

## Dateien

- `src/modules/listen/` — Typen, Zustand, Adresse, Auswertung, Chips,
  Katalog (rein, `tests/filterleiste.test.ts`); `sql.ts` (SQL-Baustein,
  rein, `tests/filterleiste-sql.test.ts`), `sql-laden.ts` (Zähler gegen
  die Datenbank).
- `src/components/filterleiste.tsx` — Server-Hülle (Ansichten, Suche,
  Ergebnis, Sortierköpfe); `src/components/filterleiste-insel.tsx` —
  Client-Insel (Chips, Feldwahl, Editoren, Produktbaum).
- `src/modules/versand/versandbereit-definition.ts`,
  `versandbereit-eintraege.ts` (Zeilen und Produktbaum aus der Datenbank),
  `dhl-produkte.ts` (die eine DHL-Produktliste),
  `kommissionieren-definition.ts`, `kommissionieren.ts`
  (`sammelVorratGefiltert`, `naechsteImFilter`), `lieferland-sql.ts`.
- `src/modules/fertigung/auftraege-definition.ts`, `auftragsliste.ts`.
- Schritt 4: `src/modules/listen/seite-laden.ts` (`leisteLaden`),
  `rechte.ts` (`fuerRechte`), `schalter.ts` (Liste der Schalter);
  `src/modules/verkauf/auftraege-definition.ts`, `auftragsliste.ts`;
  `src/modules/lager/transfers-definition.ts`, `transferliste.ts`,
  `bestand-definition.ts`, `bestandsliste.ts`;
  `src/modules/produkte/produkte-definition.ts`, `produktliste.ts`;
  `src/modules/kontakte/kontakte-definition.ts`, `kontaktliste.ts`;
  Prozesstest `tests/prozesse/filterleiste-listen.test.ts`.
- Schritt 5: `src/modules/shared/schnellsuche.ts` (`textPasst`),
  `src/components/schnellsuche.tsx`; Wächter `tests/schnellsuche.test.ts`.
