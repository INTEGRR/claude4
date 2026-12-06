/**
 * Filterleiste: SQL-Baustein (Schritt 3, Entscheidungslog 2026-12-06) — für
 * Listen, die in der Datenbank blättern (z. B. /fertigung mit limit/offset).
 * Aus Definition und Zustand entstehen parametrisierte postgres.js-Fragmente
 * für `where` und `order by` sowie die Zähler je Haken-Wert; gefiltert wird
 * VOR limit/offset, Seiten und Zähler stimmen damit überein.
 *
 * Regeln (Wächter in tests/filterleiste-sql.test.ts):
 * - Geschlossene Tabelle Bedienung → SQL je Feldtyp; jede SQL-Zeichenkette
 *   steht hier oder in einer Definition als Vorlagentext.
 * - Nutzerwerte NUR als Parameter und erst nach Prüfung ({@link zustandPruefen}:
 *   UUID, gültige Option, endliche Zahl, ISO-Tag, Text ≤ 100 Zeichen).
 * - LIKE mit Escaping wie src/modules/shared/auswahl-suche.ts (\ % _ wörtlich).
 * - Kein `.unsafe` unter src/modules/listen; Sortierung nur über feste
 *   Fragmente, die ID der Zeile als Stabilisator.
 * - Datum als Bereichsvergleich mit deutschen Tagesgrenzen
 *   (`(tag::date)::timestamp at time zone 'Europe/Berlin'`, sommerzeitsicher).
 * - Positions-/Produktbedingungen als `exists`.
 *
 * Rein: der SQL-Tag wird hereingereicht (postgres.js `sql` oder im Test eine
 * Attrappe) — unter blankem Node testbar.
 */
import { hakenWert, isoTag } from './adresse.ts'
import { normalisiere, suchWoerter } from './auswerten.ts'
import type { FeldOption, ListenBeschreibung } from './typen.ts'
import { type FeldFilter, type FilterZustand, TEXT_OPS, brauchtText, filterWirkt } from './zustand.ts'

/** Ein SQL-Tag: postgres.js `sql` oder im Test eine Attrappe. */
export type SqlTag<F> = (teile: TemplateStringsArray, ...werte: unknown[]) => F

/** Ein fester SQL-Ausdruck einer Definition — erst mit dem Tag wird er ein Fragment. */
export type SqlAusdruck = <F>(t: SqlTag<F>) => F

/** Wer schaut — für Werte wie „ich" beim Sammler. */
export interface SqlKontext {
  benutzer?: string
  /**
   * Umschalter der Grundmenge, die der Seite gehören (fremde Parameter wie
   * `offen=0` auf /lager oder `archiv=1` auf /produkte) — die `basis` einer
   * Liste darf sie lesen. Nur feste Fragmente wählen, nie den Wert einsetzen.
   */
  umschalter?: Readonly<Record<string, string>>
}

/** Die Grundmenge einer Liste — darf den Kontext lesen (Umschalter der Seite). */
export type SqlBasisAusdruck = <F>(t: SqlTag<F>, kontext: SqlKontext) => F

interface SqlBasis {
  schluessel: string
  label: string
  standard?: boolean
  hinweis?: string
  /** Betragsfeld: nur mit diesem Recht (src/modules/listen/rechte.ts). */
  recht?: 'kosten'
}

export type SqlFeld =
  | (SqlBasis & {
      typ: 'auswahl'
      optionen?: readonly FeldOption[]
      pruefe?: (roh: string) => string | null
      wertLabel?: (wert: string) => string
      /** Wert der Zeile als Text (null = „ohne", Option `-`). Genau eines von `ausdruck` und `werte`. */
      ausdruck?: SqlAusdruck
      /**
       * Mehrere Werte je Zeile (Tags, Rollen, Shop-Projekte der Positionen):
       * Unterabfrage mit den Spalten `wert` (Text) und `label` (Text oder
       * null), bezogen auf die Zeile. Haken = mindestens ein Wert trifft;
       * „ohne" (`-`) = die Zeile hat keinen Wert. Zähler zählen jede Zeile
       * je Wert einmal.
       */
      werte?: SqlAusdruck
      /** Beschriftung des Werts für die Haken (z. B. Benutzername zur ID). */
      beschriftung?: SqlAusdruck
      /** Ersetzt einen Wert aus dem Kontext (z. B. `ich` → Name des Benutzers). */
      imKontext?: (wert: string, kontext: SqlKontext) => string
    })
  | (SqlBasis & { typ: 'janein'; bedingung: SqlAusdruck })
  | (SqlBasis & { typ: 'zahl' | 'gewicht'; ausdruck: SqlAusdruck })
  /** Ausdruck muss ein Zeitpunkt (timestamptz) sein. */
  | (SqlBasis & { typ: 'datum'; ausdruck: SqlAusdruck })
  | (SqlBasis & {
      typ: 'text'
      /** Werte der Zeile (mehrere: positive Bedingungen genügen mit einem Treffer). */
      spalten?: readonly SqlAusdruck[]
      /**
       * Je Position: Unterabfrage mit der Spalte `wert`, bezogen auf die Zeile —
       * „ist leer" = mindestens eine Position ohne Wert.
       */
      positionWerte?: SqlAusdruck
      jePosition?: boolean
      ohneRaute?: boolean
      beispiel?: string
    })
  | (SqlBasis & {
      typ: 'produkt'
      /** Unterabfrage mit den Spalten `variante` und `artikel` (uuid), bezogen auf die Zeile. */
      positionen: SqlAusdruck
      nurText?: string
    })

export interface SqlSortierung {
  schluessel: string
  label: string
  ausdruck: SqlAusdruck
  /** Sortierung nach einem Betrag: nur mit diesem Recht. */
  recht?: 'kosten'
}

/** Eine Liste, die in der Datenbank filtert — dieselbe Beschreibung wie eine im Speicher. */
export interface SqlListe extends ListenBeschreibung {
  felder: readonly SqlFeld[]
  sortierungen: readonly SqlSortierung[]
  /** `from` samt Joins (je Zeile genau eine Ergebniszeile). */
  von: SqlAusdruck
  /** Bedingung, die immer gilt (die Grundmenge der Liste); ohne: alles. */
  basis?: SqlBasisAusdruck
  /** ID der Zeile — Stabilisator jeder Sortierung, Zähler je Artikel. */
  idSpalte: SqlAusdruck
  /** Standardreihenfolge (ohne die ID). */
  standardOrdnung: SqlAusdruck
  /** Alle Textspalten der Zeile für die Schnellsuche (ein Textausdruck). */
  suchtext: SqlAusdruck
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_TEXT = 100
const MAX_HAKEN = 100

/** Wie normalisiere(): klein, ohne Akzente, ß → ss — als feste Zeichentabelle für translate(). */
const AKZENTE = 'àáâãäåāăąçćĉċčďèéêëēĕėęěĝğġģĥìíîïĩīĭįĵķĺļľńņňñòóôõöōŏőŕŗřśŝşšţťùúûüũūŭůűųŵýÿŷźżž'
const OHNE_AKZENT = [...AKZENTE].map((z) => normalisiere(z)).join('')

/** Text normalisiert wie die Schnellsuche im Speicher. */
function norm<F>(t: SqlTag<F>, x: F): F {
  return t`replace(translate(lower(${x}), ${AKZENTE}::text, ${OHNE_AKZENT}::text), 'ß', 'ss')`
}

/** LIKE-Platzhalter des Nutzers wörtlich (wie suchMuster in auswahl-suche.ts). */
export function likeWoertlich(s: string): string {
  return s.replace(/[\\%_]/g, (z) => `\\${z}`)
}

function verbinde<F>(t: SqlTag<F>, teile: F[], mit: 'and' | 'or'): F {
  if (teile.length === 0) return mit === 'and' ? t`true` : t`false`
  return teile.slice(1).reduce((a, b) => (mit === 'and' ? t`${a} and ${b}` : t`${a} or ${b}`), teile[0])
}

/**
 * Prüft einen Zustand gegen die Definition, bevor ein Wert die Datenbank
 * erreicht — was nicht passt, fällt weg (die Adresse hat es schon als
 * Hinweis gemeldet; ein Zustand aus anderer Quelle wird hier entschärft).
 */
export function zustandPruefen(def: SqlListe, zustand: FilterZustand): FilterZustand {
  const filter: Record<string, FeldFilter> = {}
  for (const feld of def.felder) {
    const f = zustand.filter[feld.schluessel]
    if (!f || !filterWirkt(f)) continue
    const g = feldFilterPruefen(feld, f)
    if (g && filterWirkt(g)) filter[feld.schluessel] = g
  }
  const sort =
    zustand.sort && def.sortierungen.some((s) => s.schluessel === zustand.sort?.schluessel)
      ? { schluessel: zustand.sort.schluessel, absteigend: zustand.sort.absteigend === true }
      : null
  return { q: String(zustand.q ?? '').slice(0, 200), filter, sort }
}

function feldFilterPruefen(feld: SqlFeld, f: FeldFilter): FeldFilter | null {
  switch (feld.typ) {
    case 'auswahl': {
      if (f.typ !== 'auswahl' || !Array.isArray(f.werte)) return null
      const werte = [...new Set(f.werte.map((w) => hakenWert(feld, String(w))).filter((w): w is string => w !== null))]
      return { typ: 'auswahl', werte: werte.slice(0, MAX_HAKEN) }
    }
    case 'janein':
      return f.typ === 'janein' ? { typ: 'janein', wert: f.wert === true } : null
    case 'zahl':
    case 'gewicht': {
      if (f.typ !== 'bereich') return null
      const zahl = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e12 ? n : null)
      return { typ: 'bereich', ab: zahl(f.ab), bis: zahl(f.bis) }
    }
    case 'datum': {
      if (f.typ !== 'datum') return null
      const schnell = TAGE_SCHNELL.has(f.schnell as string) ? f.schnell : null
      const tag = (s: unknown) => (typeof s === 'string' ? isoTag(s) : null)
      return schnell ? { typ: 'datum', schnell, ab: null, bis: null } : { typ: 'datum', schnell: null, ab: tag(f.ab), bis: tag(f.bis) }
    }
    case 'text': {
      if (f.typ !== 'text' || !TEXT_OPS.some((o) => o.op === f.op)) return null
      return { typ: 'text', op: f.op, text: brauchtText(f.op) ? String(f.text ?? '').trim().slice(0, MAX_TEXT) : '' }
    }
    case 'produkt': {
      if (f.typ !== 'produkt') return null
      const ids = (l: unknown) => (Array.isArray(l) ? [...new Set(l.filter((x) => typeof x === 'string' && UUID.test(x)).map((x) => x.toLowerCase()))] : [])
      return { typ: 'produkt', artikel: ids(f.artikel).slice(0, MAX_HAKEN), varianten: ids(f.varianten).slice(0, MAX_HAKEN), nur: f.nur === true && !!feld.nurText }
    }
  }
}

const TAGE_SCHNELL = new Set(['heute', 'gestern', 'woche', '7tage', 'monat', 'vormonat'])

/** Beginn eines deutschen Kalendertags als Zeitpunkt (sommerzeitsicher). */
function tagBeginn<F>(t: SqlTag<F>, tag: F): F {
  return t`((${tag})::timestamp at time zone 'Europe/Berlin')`
}

/** [von, bis) einer Schnellwahl als Tagesausdrücke — feste Fragmente, kein Nutzerwert. */
function schnellGrenzen<F>(t: SqlTag<F>, schnell: string): [F, F] {
  const heute = t`((now() at time zone 'Europe/Berlin')::date)`
  switch (schnell) {
    case 'heute':
      return [heute, t`(${heute} + 1)`]
    case 'gestern':
      return [t`(${heute} - 1)`, heute]
    case 'woche':
      return [t`(date_trunc('week', ${heute}::timestamp)::date)`, t`(date_trunc('week', ${heute}::timestamp)::date + 7)`]
    case '7tage':
      return [t`(${heute} - 6)`, t`(${heute} + 1)`]
    case 'monat':
      return [
        t`(date_trunc('month', ${heute}::timestamp)::date)`,
        t`((date_trunc('month', ${heute}::timestamp) + interval '1 month')::date)`,
      ]
    default:
      return [
        t`((date_trunc('month', ${heute}::timestamp) - interval '1 month')::date)`,
        t`(date_trunc('month', ${heute}::timestamp)::date)`,
      ]
  }
}

/** Eine Feldbedingung — die geschlossene Tabelle Bedienung → SQL. */
function feldBedingung<F>(t: SqlTag<F>, feld: SqlFeld, f: FeldFilter, kontext: SqlKontext): F | null {
  if (!filterWirkt(f)) return null
  switch (feld.typ) {
    case 'auswahl': {
      if (f.typ !== 'auswahl') return null
      const werte = f.werte.map((w) => (feld.imKontext ? feld.imKontext(w, kontext) : w))
      if (feld.werte) {
        const trifft = t`exists (select 1 from (${feld.werte(t)}) w where w.wert::text = any(${werte}::text[]))`
        return werte.includes('-') ? t`(${trifft} or not exists (select 1 from (${feld.werte(t)}) w))` : trifft
      }
      if (!feld.ausdruck) return null
      return t`(coalesce((${feld.ausdruck(t)})::text, '-') = any(${werte}::text[]))`
    }
    case 'janein':
      if (f.typ !== 'janein') return null
      return f.wert ? t`(coalesce((${feld.bedingung(t)}), false))` : t`(not coalesce((${feld.bedingung(t)}), false))`
    case 'zahl':
    case 'gewicht': {
      if (f.typ !== 'bereich') return null
      const x = feld.ausdruck(t)
      const teile: F[] = []
      if (f.ab !== null) teile.push(t`(${x}) >= ${f.ab}::numeric`)
      if (f.bis !== null) teile.push(t`(${x}) <= ${f.bis}::numeric`)
      return t`(${verbinde(t, teile, 'and')})`
    }
    case 'datum': {
      if (f.typ !== 'datum') return null
      const x = feld.ausdruck(t)
      if (f.schnell) {
        const [von, bis] = schnellGrenzen(t, f.schnell)
        return t`((${x}) >= ${tagBeginn(t, von)} and (${x}) < ${tagBeginn(t, bis)})`
      }
      const teile: F[] = []
      if (f.ab !== null) teile.push(t`(${x}) >= ${tagBeginn(t, t`${f.ab}::date`)}`)
      if (f.bis !== null) teile.push(t`(${x}) < ${tagBeginn(t, t`(${f.bis}::date + 1)`)}`)
      return t`(${verbinde(t, teile, 'and')})`
    }
    case 'text': {
      if (f.typ !== 'text') return null
      return textBedingung(t, feld, f.op, f.text)
    }
    case 'produkt': {
      if (f.typ !== 'produkt') return null
      const trifft = t`(pos.artikel = any(${f.artikel}::uuid[]) or pos.variante = any(${f.varianten}::uuid[]))`
      const enthaelt = t`exists (select 1 from (${feld.positionen(t)}) pos where ${trifft})`
      if (!f.nur || !feld.nurText) return enthaelt
      return t`(${enthaelt} and not exists (select 1 from (${feld.positionen(t)}) pos where not ${trifft}))`
    }
  }
}

function textBedingung<F>(t: SqlTag<F>, feld: Extract<SqlFeld, { typ: 'text' }>, op: string, text: string): F | null {
  const wert = (x: F) => (feld.ohneRaute ? norm(t, t`regexp_replace(trim(${x}), '^#', '')`) : norm(t, t`trim(${x})`))
  let nadel = normalisiere(text.trim())
  if (feld.ohneRaute) nadel = nadel.replace(/^#/, '')
  const muster =
    op === 'enthaelt' || op === 'ohne'
      ? `%${likeWoertlich(nadel)}%`
      : op === 'beginnt'
        ? `${likeWoertlich(nadel)}%`
        : op === 'endet'
          ? `%${likeWoertlich(nadel)}`
          : nadel
  const passt = (x: F) => (op === 'genau' ? t`coalesce(${wert(x)} = ${muster}, false)` : t`coalesce(${wert(x)} like ${muster}, false)`)
  const belegt = (x: F) => t`(nullif(trim(${x}), '') is not null)`

  if (feld.positionWerte) {
    const sub = () => feld.positionWerte!(t)
    switch (op) {
      case 'leer':
        return t`(not exists (select 1 from (${sub()}) w) or exists (select 1 from (${sub()}) w where not ${belegt(t`w.wert`)}))`
      case 'gesetzt':
        return t`exists (select 1 from (${sub()}) w where ${belegt(t`w.wert`)})`
      case 'ohne':
        return t`not exists (select 1 from (${sub()}) w where ${passt(t`w.wert`)})`
      default:
        return t`exists (select 1 from (${sub()}) w where ${passt(t`w.wert`)})`
    }
  }
  const spalten = (feld.spalten ?? []).map((s) => s(t))
  if (spalten.length === 0) return null
  switch (op) {
    case 'leer':
      return t`(${verbinde(t, spalten.map((x) => t`not ${belegt(x)}`), 'and')})`
    case 'gesetzt':
      return t`(${verbinde(t, spalten.map(belegt), 'or')})`
    case 'ohne':
      return t`(not (${verbinde(t, spalten.map(passt), 'or')}))`
    default:
      return t`(${verbinde(t, spalten.map(passt), 'or')})`
  }
}

/**
 * Die `where`-Bedingung: Grundmenge, Schnellsuche und alle Felder; `ohne`
 * lässt ein Feld aus (Zähler „unter allen übrigen Filtern").
 */
export function bedingungen<F>(
  t: SqlTag<F>,
  def: SqlListe,
  zustandRoh: FilterZustand,
  { ohne, kontext = {} }: { ohne?: string; kontext?: SqlKontext } = {},
): F {
  const zustand = zustandPruefen(def, zustandRoh)
  const teile: F[] = []
  if (def.basis) teile.push(t`(${def.basis(t, kontext)})`)
  for (const w of suchWoerter(zustand.q)) {
    teile.push(t`(${norm(t, t`coalesce(${def.suchtext(t)}, '')`)} like ${`%${likeWoertlich(w)}%`})`)
  }
  for (const feld of def.felder) {
    if (feld.schluessel === ohne) continue
    const f = zustand.filter[feld.schluessel]
    if (!f) continue
    const b = feldBedingung(t, feld, f, kontext)
    if (b) teile.push(b)
  }
  return verbinde(t, teile, 'and')
}

/** `order by`: gewählte Sortierung (leere Werte hinten), Standardreihenfolge, ID. */
export function ordnung<F>(t: SqlTag<F>, def: SqlListe, zustandRoh: FilterZustand): F {
  const zustand = zustandPruefen(def, zustandRoh)
  const s = zustand.sort ? def.sortierungen.find((x) => x.schluessel === zustand.sort?.schluessel) : undefined
  const standard = t`${def.standardOrdnung(t)}, ${def.idSpalte(t)}`
  if (!s || !zustand.sort) return standard
  const x = s.ausdruck(t)
  return zustand.sort.absteigend ? t`(${x}) desc nulls last, ${standard}` : t`(${x}) asc nulls last, ${standard}`
}

/** Anzahl je Wert eines Haken-Feldes unter allen übrigen Filtern (group by). */
export function zaehlAbfrage<F>(t: SqlTag<F>, def: SqlListe, zustand: FilterZustand, schluessel: string, kontext: SqlKontext = {}): F | null {
  const feld = def.felder.find((f) => f.schluessel === schluessel)
  if (!feld || feld.typ !== 'auswahl') return null
  const wo = () => bedingungen(t, def, zustand, { ohne: schluessel, kontext })
  if (feld.werte) {
    // Je Wert die Zeilen mit diesem Wert, dazu „ohne" = Zeilen ganz ohne Wert.
    return t`select w.wert::text as wert, max(w.label) as label, count(distinct ${def.idSpalte(t)})::int as anzahl
      from ${def.von(t)} cross join lateral (${feld.werte(t)}) w
      where ${wo()}
      group by 1
      union all
      select '-' as wert, null::text as label, count(*)::int as anzahl
      from ${def.von(t)}
      where ${wo()} and not exists (select 1 from (${feld.werte(t)}) w)
      having count(*) > 0`
  }
  if (!feld.ausdruck) return null
  const label = feld.beschriftung ? t`max(${feld.beschriftung(t)})` : t`null::text`
  return t`select coalesce((${feld.ausdruck(t)})::text, '-') as wert, ${label} as label, count(*)::int as anzahl
    from ${def.von(t)}
    where ${bedingungen(t, def, zustand, { ohne: schluessel, kontext })}
    group by 1`
}

/** Zeilen je Artikel und je Variante unter allen übrigen Filtern (eine Zeile zählt je Artikel einmal). */
export function produktZaehlAbfrage<F>(t: SqlTag<F>, def: SqlListe, zustand: FilterZustand, schluessel: string, kontext: SqlKontext = {}): F | null {
  const feld = def.felder.find((f) => f.schluessel === schluessel)
  if (!feld || feld.typ !== 'produkt') return null
  return t`select pos.artikel::text as artikel, pos.variante::text as variante, count(distinct ${def.idSpalte(t)})::int as anzahl
    from ${def.von(t)} cross join lateral (${feld.positionen(t)}) pos
    where ${bedingungen(t, def, zustand, { ohne: schluessel, kontext })}
    group by grouping sets ((pos.artikel), (pos.variante))`
}

export interface ZaehlZeile {
  wert: string
  label: string | null
  anzahl: number
}

export interface ZaehlOption {
  wert: string
  label: string
  anzahl: number
}

/**
 * Haken eines Feldes aus den Zählzeilen: feste Optionen in ihrer
 * Reihenfolge, dann die übrigen Werte nach Anzahl, dazu jeder gewählte.
 */
export function optionenAusZaehlung(
  feld: Extract<SqlFeld, { typ: 'auswahl' }>,
  zeilen: readonly ZaehlZeile[],
  gewaehlt: readonly string[],
  kontext: SqlKontext = {},
): ZaehlOption[] {
  const zahlen = new Map(zeilen.map((z) => [z.wert, Number(z.anzahl)]))
  const labels = new Map(zeilen.filter((z) => z.label).map((z) => [z.wert, String(z.label)]))
  const fest = (feld.optionen ?? []).map((o) => o.wert)
  const anzahl = (w: string) => zahlen.get(feld.imKontext ? feld.imKontext(w, kontext) : w) ?? zahlen.get(w) ?? 0
  const label = (w: string) =>
    feld.optionen?.find((o) => o.wert === w)?.label ?? labels.get(w) ?? (w === '-' ? 'ohne' : feld.wertLabel ? feld.wertLabel(w) : w)
  const weitere = [...new Set([...zahlen.keys(), ...gewaehlt])].filter((w) => !fest.includes(w))
  weitere.sort((a, b) => anzahl(b) - anzahl(a) || label(a).localeCompare(label(b), 'de'))
  return [...fest, ...weitere].map((w) => ({ wert: w, label: label(w), anzahl: anzahl(w) }))
}
