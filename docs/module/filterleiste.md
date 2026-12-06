# Filterleiste — ein Baustein für Listen

Stand 2026-12-06 (Entscheidungslog „Filterleiste: gemeinsamer Baustein,
erste Liste Versandbereit"). Erste angeschlossene Liste: die Karte
**Versandbereit** auf `/versand`, per Einstellung eingeschaltet (Standard
aus, siehe [Umschalter](#umschalter)).

## Bedienung

Von oben nach unten:

1. **Ansichten** als Schilder — fertige Filter der Liste (Versandbereit:
   Alle, Einzelpositionen, Kleinpaket, Welt (zollpflichtig), Am Packtisch).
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
| Text (`text`) | Nur hier eine Bedingung: enthält · beginnt mit · endet mit · ist genau · enthält nicht · ist leer · ist nicht leer. Felder mit mehreren Werten (SKU je Position, Kunde/Empfänger/Firma): positive Bedingungen genügen mit einem Treffer, „enthält nicht" verlangt, dass keiner passt. „ist leer" bei der SKU = mindestens eine Position ohne SKU. |
| Produkt (`produkt`) | Baum Eltern-Artikel → Varianten. Haken am Artikel = alle Varianten, auch archivierte und künftige (über die Artikel-ID); aufklappen für einzelne Varianten. Sind alle aktiven Varianten einzeln gewählt, wird daraus der Artikel. Zusatzhaken „nur Lieferungen, die ausschließlich Gewähltes enthalten". Suchfeld über Name, Merkmal und SKU. Merkmal-Filter über alle Artikel: Phase 2. |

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
| `feld=text` | Text enthält |
| `feld.beginnt=` · `.endet=` · `.genau=` · `.ohne=` | weitere Textbedingungen |
| `feld.leer=1` · `feld.gesetzt=1` | ist leer / ist nicht leer |
| `produkt=t:<artikel-id>,v:<varianten-id>` | Artikel (alle Varianten) bzw. einzelne Varianten |
| `produkt.nur=…` | dasselbe, nur Lieferungen ausschließlich aus Gewähltem |
| `sort=feld` · `sort=-feld` | Sortierung (− = absteigend) |

- Feldschlüssel: `^[a-z][a-z0-9_]*$`, eindeutig je Liste; `q`, `sort` und
  die fremden Parameter der Seite sind reserviert.
- **Kanonische Form**: `q`, dann die Felder in Definitionsreihenfolge, dann
  `sort`, dann fremde Parameter; Haken-Werte sortiert. Gleicher Zustand =
  gleiche Adresse (Rundlauf-Test).
- **Fremde Parameter** (Versand: `seite`, `pro` der Karte „Sendungen")
  werden nie gelesen und reisen unverändert mit.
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

Der Prozesstest `tests/prozesse/filterleiste-versand.test.ts` gleicht für
200 Kombinationen der vier alten Parameter die neue Auswertung gegen die
alte Funktion ab. Zwei bewusste Unterschiede: das Lieferland folgt der
Formel des Labels (ohne Land am Auftrag gilt das Land des Kunden, `DEU` =
`DE`), und „Positionen"/Einzelposition zählen verschiedene Varianten (wie
Kommissionieren; die alte Funktion zählte Gruppen gleicher SKU).

## Eine Liste anschließen

1. **Definition** (rein, ohne Server) nach dem Muster
   `src/modules/versand/versandbereit-definition.ts`: `id`, Felder
   (`schluessel`, `label`, `typ`, `standard`, `hinweis`, Getter je Typ:
   `wert`/`werte`/`positionen`; Haken mit festen `optionen` oder `pruefe`),
   `sortierungen`, `ansichten` (kanonische Abfrage), `suchtext`,
   `fremdeParameter`, ggf. `aliase`. Höchstens Standardfelder plus zwölf.
2. In `src/modules/listen/katalog.ts` eintragen und die Schlüssel in den
   Schnappschuss von `tests/filterleiste.test.ts`.
3. Seite: `leseAdresse(def, searchParams)` → `filtere`/`sortiere`
   (`src/modules/listen/auswerten.ts`) → `<Filterleiste definition={…}
   zeilen={…} treffer={…} zustand={…} fremde={fremdeAus(…)}
   ignoriert={…} />` und `SortKopf`/`SortWahl` für die Spaltenköpfe
   (`src/components/filterleiste.tsx`). Tabelle mit `TableWrap karten`
   und `data-label` je Zelle für das Handy.
4. Hängt an der Liste eine Client-Auswahl (Haken je Zeile), leert sie sich,
   sobald sich die kanonische Abfrage ändert (Versand: `AuswahlBereich
   schluessel=…`) — sonst blieben bei einem Filterwechsel Haken an Zeilen
   stehen, die nicht mehr angezeigt werden. Kein React-`key` um die Leiste:
   der würde den offenen Editor bei jeder Änderung schließen.

Heute rechnet die Auswertung im Speicher (Versandbereit braucht den
Regelvorschlag aus TypeScript). **Schritt 3** ergänzt für Listen, die in
der Datenbank filtern, einen SQL-Baustein: ein Feld bekommt dann einen
SQL-Ausdruck, Adresse, Zustand, Chips und Editor bleiben dieselben (sie
kennen nur das `ListenSchema`).

## Umschalter

`settings.filterleiste.versand` (Standard aus), geschrieben über die
Registry-Aktion `einstellungen.filterleiste_setzen` (Torwächter, Admin),
bedienbar unter Einstellungen → Versand → „Filterleiste (Versandbereit)".
Aus: `/versand` zeigt das bisherige GET-Formular mit vier Feldern und
rechnet mit `versandbereitListe` wie vorher. Ein: Filterleiste, neue
Spalten „Positionen" (Menge × Artikel · SKU) und „Versandmethode",
höchstens 200 gerenderte Zeilen mit Hinweis „200 von N angezeigt — Filter
eingrenzen" (Zähler und Filter rechnen über alle geladenen, bis zum Deckel
von 2.000). Massendruck und Packzettel arbeiten mit den angezeigten
Lieferungen.

## Dateien

- `src/modules/listen/` — Typen, Zustand, Adresse, Auswertung, Chips,
  Katalog (rein, `tests/filterleiste.test.ts`).
- `src/components/filterleiste.tsx` — Server-Hülle (Ansichten, Suche,
  Ergebnis, Sortierköpfe); `src/components/filterleiste-insel.tsx` —
  Client-Insel (Chips, Feldwahl, Editoren, Produktbaum).
- `src/modules/versand/versandbereit-definition.ts`,
  `versandbereit-eintraege.ts` (Zeilen und Produktbaum aus der Datenbank),
  `dhl-produkte.ts` (die eine DHL-Produktliste).
