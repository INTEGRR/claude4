# Entwicklung: die ersten Handgriffe

Diese Datei beantwortet die Fragen, die beim ersten Beitrag auftauchen. Das
WARUM steht in [architektur.md](architektur.md) und
[entscheidungen.md](entscheidungen.md), der fachliche Stand in
[prozesse.md](prozesse.md).

## Einrichten

```bash
npm install
npm run db:migrate          # Schema einspielen
npm run db:seed -- --demo   # Beispieldaten (optional, aber empfohlen)
npm run dev
```

Details und Fehlerbehebung: [lokal-starten.md](lokal-starten.md).

## Vor jedem Commit

```bash
npm run check   # Linter + Typprüfung + 312 Tests + 46 Prozessläufe (~1 Min)
```

Dasselbe läuft in der CI auf jedem Push und jedem Pull Request
(`.github/workflows/check.yml`), dort zusätzlich `npm audit
--audit-level=high` und der Build. Wer das lokal ausführt, erlebt keine
Überraschung im Pull Request. Dependabot-PRs (Abhängigkeiten, wöchentlich
montags) werden nach grüner Prüfung gemergt; `npm run audit:stand` schreibt
den Audit-Stand für den Produktivgang — die geänderte
`audit-stand.json` gehört nicht in den Commit.

## Die drei Regeln, die wirklich zählen

1. **Jede Fachfunktion ist eine Aktion in der Registry**, ausgeführt über den
   Torwächter — nie eine freie Server Action. Ein Wächter-Test erzwingt das.
2. **Jeder Ablauf ist ein Prozess in der Datenbank**, kein Sonderweg im Code.
3. **Jede Entscheidung bekommt im selben Commit** einen Eintrag in
   [entscheidungen.md](entscheidungen.md), jedes Feature die passende
   Fachdoku.

Vollständig in [AGENTS.md](../AGENTS.md).

## Wie füge ich eine Aktion hinzu?

Drei Stellen, alle typgeprüft — vergisst man eine, bricht `tsc`:

1. **Katalog:** `src/modules/prozesse/registry/<bereich>.ts` — Name
   (`<bereich>.<verb_objekt>`), Label, zod-Schema, Rechte, `revalidate`.
   Diese Datei bleibt **DB-frei**; sie wird unter blankem Node geladen.
2. **Ausführung:** `src/modules/prozesse/registry/<bereich>-ausfuehren.ts` —
   hier läuft das SQL.
3. **Dispatch:** `src/modules/prozesse/ausfuehren.ts` — ein Eintrag.

Aufrufen aus der Oberfläche über einen Einzeiler in der `actions.ts` des
Bereichs:

```ts
export async function bestaetigen(id: string): Promise<ActionResult> {
  return serverAktion('verkauf.bestaetigen', { recordId: id })
}
```

## Wie schreibe ich eine Migration?

Neue Datei `src/db/migrations/00NN_thema.sql`, fortlaufend nummeriert.

- **Migrationen sind unveränderlich.** Der Runner prüft Prüfsummen; eine
  nachträgliche Änderung bricht jede bestehende Instanz. Korrekturen kommen
  als neue Migration.
- **Expand-Contract:** neue Struktur zuerst anlegen und befüllen, Altes erst
  Releases später wegräumen — nie beides im selben Deploy.
- Destruktive Statements (`drop`, `truncate`, `delete`, `alter column type`)
  brauchen eine Zeile `-- DESTRUKTIV: <warum gefahrlos>`, sonst wird die
  Suite rot.
- Neue Tabellen: prüfen, ob sie in die Behalten-Liste von
  `demodaten_loeschen()` gehören — was nicht daraufsteht, wird beim
  Daten-Neustart mitgelöscht.

## Wo ist die aktuelle Fassung einer SQL-Funktion?

```bash
npm run funktion confirm_sales_order   # aktuelle Fassung + DB-Definition
npm run funktion                       # alle mehrfach definierten
```

**Nicht `grep` benutzen.** Weil Migrationen unveränderlich sind, ist jede
Weiterentwicklung ein neues `create or replace` in einer neuen Datei — 31
Funktionen liegen in bis zu fünf Fassungen vor, und die alten sehen genauso
gültig aus. `grep confirm_sales_order` liefert vier Treffer, drei davon tot.

## Welche Wächter gibt es?

Sie sind der Grund, warum die Konventionen mitwachsen statt zu verrotten:

| Wächter | Erzwingt |
|---|---|
| `tests/prozess-registry.test.ts` | Jede Server Action läuft über die Registry — Ausnahmen nur als schrumpfende Liste |
| `tests/prozesse/vollstaendigkeit.test.ts` | Jede Aktion in einem Schritt, jeder Schrittverweis gültig, jeder Belegzustand abgebildet |
| `tests/migrationen.test.ts` | Destruktives SQL nur mit Begründung |
| `tests/doku.test.ts` | Jede Doku-Datei in der Landkarte, keine toten Links, Log-Format |
| `tests/navigation.test.ts` | Befehlsfeld und Navigation bleiben deckungsgleich |
| `tests/ki.test.ts` (Schema-Doku) | Jede Tabelle ist für die KI beschrieben oder begründet versteckt |
| `tests/daten-tuev.test.ts` | Die Invariantenprüfung findet echte Korruption |
| `tests/actions.test.ts` | Server Actions werfen nicht (Next schwärzt Fehler in Produktion) |
| `tests/formularfelder.test.ts` | `min` ist ein Vielfaches von `step` — sonst sperrt der Browser glatte Werte |
| `tests/theme-tokens.test.ts` | Dunkelmodus auf beiden Wegen gleich; Text erreicht 4,5:1 Kontrast in hell und dunkel (KRNL-Stil, `--accent-fill` für weiße Schrift auf Orange); Versalien nur für Marke und Display (Beschriftungen in Satzschreibung) |
| `tests/auswahl.test.ts` | Kein natives `<select>` im internen Teil — Auswahlfelder sind `<Auswahl>` mit Suche (Ausnahmen: zwei öffentliche Formulare) |
| `tests/tooltips.test.ts` | Jeder Knopf, Link-Knopf und Haken hat einen `title` — ein kurzer Satz, was beim Klick passiert |
| `tests/protokoll.test.ts` | Jede Belegart, die `log_event` ruft, hat einen Namen fürs Protokoll; der Torwächter schreibt auch Abweisungen mit |
| `tests/rollen-system.test.ts` | Systemaktionen und Systemseiten sind geschlossene Listen — nur der Systemadministrator |
| `tests/db-client.test.ts` | App-Client ohne Pipelining (Supavisor), kein `.begin(` — Transaktionen über `tx()`/`transaktion()` |
| `tests/prozesse/fakes.test.ts` (`after`) | Ein Test ohne Datenbank lässt keine Verbindung offen |
| `npm audit --audit-level=high` in `.github/workflows/check.yml` | Keine bekannte hohe oder kritische Lücke in einer Abhängigkeit — rot auch ohne Push (wöchentlicher Lauf); Updates kommen von Dependabot als PR, der Produktivgang zeigt den Stand der ausgelieferten Fassung |
| `tests/abnahme-modell.test.ts` + `tests/prozesse/abnahme*.test.ts` | Der Abnahmetest: drei Monate Belege, vorher im Modell gerechnet, live wiederholt — fest (97 Schritte) und zufällig in zehnfachem Umfang (seedbar); Soll = Ist in jedem Feld ([abnahmetest.md](abnahmetest.md)) |

Neue Konvention, die immer mitwachsen muss? Dann gehört ein Wächter dazu.

### Wenn die Prozessläufe „hängen"

`npm run test:prozesse` startet je Testdatei einen eigenen Prozess und läuft
seriell (`--test-concurrency=1`). node:test gibt die Ausgabe einer Datei erst
aus, wenn sie FERTIG ist — bleibt etwas stecken, sieht man deshalb gar
nichts. Dafür gibt es `tests/prozesse/spur.ts`:

    HARNESS_SPUR=1 npm run test:prozesse   # lokal; in der CI immer an
    cat prozess-harness.log

Die Spur nennt Datei, Aufbauschritt und Prozessende. Endet eine Datei nicht,
schreibt der Wachhund alle 10 Sekunden die offenen Handles mit — ein
`TCPSocketWrap` heißt: irgendetwas hat eine Datenbankverbindung geöffnet und
nicht geschlossen. Genau das war der CI-Hänger (Entscheidungslog 2026-08-22).

## Wo liegt was?

- **Schreiben** → `modules/prozesse/registry/`
- **Buchen** → `db/migrations/*.sql`
- **Lesen** → `app/(erp)/<bereich>/**/page.tsx` (Server Components)
- **Wiederverwendbare UI** → `components/`
- **Auswahlfelder** → `<Auswahl>` aus `components/auswahl.tsx` statt
  `<select>`: gleiche Kinder (`<option>`, `<optgroup>`) und Props (`name`,
  `defaultValue`, `required`, `multiple`, `disabled`), dazu Suche ab acht
  Optionen; `data-suche` an einer Option sucht mit (z. B. E-Mail, Ort). In
  Client-Komponenten gesteuert über `value` + `onAuswahl(wert)`.
- **Tooltips** → jeder `<button>`, `<ActionButton>`, Link-Knopf (`btn`)
  und Haken bekommt `title="…"`: ein Satz, Verb vorn, was beim Klick
  passiert („Bestätigt den Auftrag und legt die Lieferung an."); beim Haken
  am `<label>`. Folgen nennen, wenn es endgültig ist oder nach außen geht.
- **Kurzanlage** → `kurzanlage={kurzLieferant(user)}` (bzw. `kurzKunde`,
  `kurzArtikel(user, 'einkauf'|'verkauf')`, `kurzKategorie`) aus
  `app/(erp)/kurzanlage.ts` an der Auswahlbox: „+ Neu anlegen" am
  Listenende (ohne Treffer gleich aktiv, Enter genügt), Mini-Formular im
  Panel, angelegt über die vorhandene Registry-Aktion
  (`serverAktion(…, { mitBeleg: true })` liefert die neue ID), danach
  gewählt. Ohne Schreibrecht im Bereich kein Angebot. Neues Thema: eine
  Server Action in `kurzanlage-actions.ts` plus Beschreibung in
  `kurzanlage.ts`.
- **Formatierung** → `modules/shared/format.ts` (`qty`, `money`, `pct`,
  `kurs`, `date`, `isoDatum` — bitte nichts davon lokal nachbauen). In SQL
  heißen die Gegenstücke `money_text(betrag)` und `zahl_text(wert, stellen)`
  (0127): nie `format('%s €', …)`, nie `to_char` mit G/D (hängt an
  `lc_numeric`). Der Wächter `tests/zahlen-format.test.ts` prüft beides.
- **Uhrzeiten** → Anzeige immer in `Europe/Berlin` (seit 2026-12-03; die
  Server laufen in UTC): `date`/`dateTime`/`belegDatum`/`stundeBerlin` aus
  `format.ts`; eigene `toLocale…String`/`Intl.DateTimeFormat` nur mit
  `timeZone: 'Europe/Berlin'`, in SQL `to_char(ts at time zone
  'Europe/Berlin', …)`. Reine Datumswerte (Spaltentyp `date`) bleiben
  derselbe Kalendertag (`tests/format.test.ts`).
- **Listen** → Seitenaufteilung statt hartem `limit`: `seitenParameter()`
  und `gesamtAus()` aus `modules/shared/seiten.ts`, in der Abfrage
  `count(*) over () as gesamt` und `limit ${seite.limit} offset
  ${seite.offset}`, unter der Tabelle `<Seiten …/>`
  (`components/seiten.tsx`, „21–30 von 158 · Anzeigen 10 · 25 · 100 ·
  1 … 4 5 6 … 16“; Größe als `?pro=`, Standard 25; GET-Suchformulare
  tragen sie mit `<GroesseBehalten params={params} />` weiter). Filter und Zähler gehören
  in die Abfrage, nicht als `rows.filter` auf die Seite. Der Wächter
  `tests/seiten.test.ts` lässt neue Listen-Seiten mit `limit ≥ 100` ohne
  Helfer nicht zu (Auswahllisten `order by name/label` sind ausgenommen).
- **Eingabeschemas (zod 4)** → IDs mit `.guid()`, nicht `.uuid()` (prüft
  streng nach RFC); Typ-Meldung als `error: typFehler('…')`; „ändern"-
  Aktionen mit `ohneVorgaben(felder)` statt `.partial()` (das füllt
  Standardwerte); `z.record(z.string(), wert)`. Hilfen und Begründung in
  `modules/prozesse/registry/zod-hilfen.ts`, festgehalten in
  `tests/zod-hilfen.test.ts`.
- **Mengen im Text** → `plural(n, 'Position', 'Positionen')` (SQL:
  `plural_text`, 0128) — nie „Position(en)“ oder „Auftrag/-aufträge“
  (Wächter `tests/plural.test.ts`). Folgt ein Verb, gehört es in beide
  Formen: `plural(n, 'Lieferung wartet', 'Lieferungen warten')`.
- **Überfällig** → `ueberfaellig(termin, erledigt)` bzw. `<Ueberfaellig
  termin erledigt />` (Berliner Kalendertag, „überfällig · 12 Tage“); in
  SQL `< date_trunc('day', now() at time zone 'Europe/Berlin')`. Keine
  eigenen Vergleiche wie `new Date(x) < new Date()` — der Wächter
  `tests/ueberfaellig.test.ts` prüft das und das Schild in den Terminlisten.
- **Schreibschutz** → `ENDZUSTAENDE` in `format.ts`: Server-Aktionen rufen
  `schreibschutzPruefen(art, zustand, beleg)`, Seiten zeigen bei
  `schreibschutzGrund()` nur noch an (z. B. `<ResponsibleForm gesperrt>`).
- **Statuswerte** → die Zustandstabelle `LABELS` in `format.ts`:
  `<Badge kind="…" state={…} />` bzw. `label(art, wert)` und
  `tone(wert, art)`. Ein neues Status-Enum bekommt dort seine Art und
  Beschriftungen und in `tests/zustandstabelle.test.ts` seinen Eintrag in
  `ENUM_ART`; lokale Status-Maps in Seiten lässt der Wächter nicht zu.

Der aktuelle Zustand der Codebasis samt offener Punkte:
[code-review.md](code-review.md).
