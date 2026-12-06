/**
 * Filterleiste: Auswertung im Speicher (Entscheidungslog 2026-12-06) — für
 * Listen, die ihre Zeilen ohnehin vollständig laden und anreichern (z. B.
 * Versandbereit: der Regelvorschlag entsteht erst in TypeScript). Eine
 * datenbankgefilterte Liste (Schritt 3) nimmt stattdessen den SQL-Baustein;
 * Adresse und Zustand sind dieselben.
 */
import type { ListenDefinition, ListenFeld, ProduktPosition } from './typen.ts'
import { type DatumSchnell, type FeldFilter, type FilterZustand, type TextOp, filterWirkt } from './zustand.ts'

const BERLIN = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' })

/** Kalendertag eines Zeitpunkts nach deutscher Zeit (`JJJJ-MM-TT`); ein reines Datum bleibt, wie es ist. */
export function berlinTag(wert: string | Date): string | null {
  if (typeof wert === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(wert)) return wert
  const d = typeof wert === 'string' ? new Date(wert) : wert
  return Number.isNaN(d.getTime()) ? null : BERLIN.format(d)
}

const tagPlus = (tag: string, tage: number) => {
  const d = new Date(`${tag}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + tage)
  return d.toISOString().slice(0, 10)
}

/**
 * Tage einer Schnellwahl (beide inklusive) relativ zu `heute` (deutscher
 * Kalendertag) — dieselben Grenzen wie die festen SQL-Fragmente in
 * src/modules/listen/sql.ts (Woche Montag bis Sonntag).
 */
export function schnellTage(schnell: DatumSchnell, heute: string): { ab: string; bis: string } {
  const d = new Date(`${heute}T00:00:00Z`)
  switch (schnell) {
    case 'heute':
      return { ab: heute, bis: heute }
    case 'gestern':
      return { ab: tagPlus(heute, -1), bis: tagPlus(heute, -1) }
    case 'woche': {
      const montag = tagPlus(heute, -((d.getUTCDay() + 6) % 7))
      return { ab: montag, bis: tagPlus(montag, 6) }
    }
    case '7tage':
      return { ab: tagPlus(heute, -6), bis: heute }
    case 'monat': {
      const erster = `${heute.slice(0, 7)}-01`
      const naechster = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10)
      return { ab: erster, bis: tagPlus(naechster, -1) }
    }
    case 'vormonat': {
      const erster = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10)
      return { ab: erster, bis: tagPlus(`${heute.slice(0, 7)}-01`, -1) }
    }
  }
}

/** Suchtext normalisieren: klein, ohne Akzente, ß → ss. */
export function normalisiere(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase()
}

/** Wörter der Schnellsuche (höchstens zwölf). */
export function suchWoerter(q: string): string[] {
  return normalisiere(q).split(/\s+/).filter(Boolean).slice(0, 12)
}

/** Jedes Wort muss irgendwo vorkommen. */
export function sucheTrifft(text: string, woerter: string[]): boolean {
  if (woerter.length === 0) return true
  const t = normalisiere(text)
  return woerter.every((w) => t.includes(w))
}

function textTrifft(op: TextOp, nadel: string, wert: string): boolean {
  switch (op) {
    case 'enthaelt':
    case 'ohne':
      return wert.includes(nadel)
    case 'beginnt':
      return wert.startsWith(nadel)
    case 'endet':
      return wert.endsWith(nadel)
    case 'genau':
      return wert === nadel
    default:
      return false
  }
}

/** Passt die Produktauswahl zu den Positionen einer Zeile? */
export function produktPasst(
  f: { artikel: string[]; varianten: string[]; nur: boolean },
  positionen: ProduktPosition[],
): boolean {
  if (f.artikel.length === 0 && f.varianten.length === 0) return true
  const a = new Set(f.artikel)
  const v = new Set(f.varianten)
  const trifft = (p: ProduktPosition) => a.has(p.artikel) || v.has(p.variante)
  if (f.nur) return positionen.length > 0 && positionen.every(trifft)
  return positionen.some(trifft)
}

/** Ein Feldfilter gegen eine Zeile. Ein Filter, der nicht zum Feldtyp passt, wirkt nicht. */
export function feldPasst<Z>(feld: ListenFeld<Z>, f: FeldFilter, zeile: Z): boolean {
  if (!filterWirkt(f)) return true
  switch (feld.typ) {
    case 'auswahl':
      if (f.typ !== 'auswahl') return true
      return f.werte.includes(feld.wert(zeile) ?? '-')
    case 'janein':
      if (f.typ !== 'janein') return true
      return feld.wert(zeile) === f.wert
    case 'zahl':
    case 'gewicht': {
      if (f.typ !== 'bereich') return true
      const n = feld.wert(zeile)
      if (n === null || !Number.isFinite(n)) return false
      return (f.ab === null || n >= f.ab) && (f.bis === null || n <= f.bis)
    }
    case 'datum': {
      if (f.typ !== 'datum') return true
      const roh = feld.wert(zeile)
      const tag = roh ? berlinTag(roh) : null
      if (!tag) return false
      const g = f.schnell ? schnellTage(f.schnell, berlinTag(new Date()) ?? tag) : f
      return (g.ab === null || tag >= g.ab) && (g.bis === null || tag <= g.bis)
    }
    case 'text': {
      if (f.typ !== 'text') return true
      const roh = feld.werte(zeile).map((w) => (w ?? '').trim())
      const werte = roh.map((w) => normalisiere(feld.ohneRaute ? w.replace(/^#/, '') : w))
      if (f.op === 'leer') return feld.jePosition ? werte.length === 0 || werte.some((w) => w === '') : werte.every((w) => w === '')
      if (f.op === 'gesetzt') return werte.some((w) => w !== '')
      let nadel = normalisiere(f.text.trim())
      if (feld.ohneRaute) nadel = nadel.replace(/^#/, '')
      const belegt = werte.filter((w) => w !== '')
      if (f.op === 'ohne') return !belegt.some((w) => textTrifft('ohne', nadel, w))
      return belegt.some((w) => textTrifft(f.op, nadel, w))
    }
    case 'produkt':
      if (f.typ !== 'produkt') return true
      return produktPasst(f, feld.positionen(zeile))
  }
}

/** Gefilterte Zeilen; `ohne` lässt ein Feld aus (für die Zähler „unter allen übrigen Filtern"). */
export function filtere<Z>(def: ListenDefinition<Z>, zeilen: readonly Z[], zustand: FilterZustand, ohne?: string): Z[] {
  const woerter = suchWoerter(zustand.q)
  const aktiv = def.felder
    .map((feld) => ({ feld, f: zustand.filter[feld.schluessel] }))
    .filter((x): x is { feld: ListenFeld<Z>; f: FeldFilter } => !!x.f && x.feld.schluessel !== ohne && filterWirkt(x.f))
  return zeilen.filter((z) => {
    if (woerter.length && !sucheTrifft(def.suchtext(z), woerter)) return false
    for (const { feld, f } of aktiv) if (!feldPasst(feld, f, z)) return false
    return true
  })
}

/** Anzahl je Wert eines Haken-Feldes, gezählt unter allen übrigen Filtern. */
export function zaehle<Z>(def: ListenDefinition<Z>, zeilen: readonly Z[], zustand: FilterZustand, schluessel: string): Map<string, number> {
  const feld = def.felder.find((f) => f.schluessel === schluessel)
  const zahlen = new Map<string, number>()
  if (!feld || feld.typ !== 'auswahl') return zahlen
  for (const z of filtere(def, zeilen, zustand, schluessel)) {
    const w = feld.wert(z) ?? '-'
    zahlen.set(w, (zahlen.get(w) ?? 0) + 1)
  }
  return zahlen
}

export interface ZaehlOption {
  wert: string
  label: string
  anzahl: number
  gewaehlt: boolean
}

/**
 * Haken eines Feldes für den Editor: feste Optionen, dazu jeder Wert, der in
 * den geladenen Zeilen vorkommt, und jeder gewählte — je mit Anzahl unter
 * allen übrigen Filtern. Feste Optionen in ihrer Reihenfolge, die übrigen
 * nach Anzahl.
 */
export function optionenFuer<Z>(
  def: ListenDefinition<Z>,
  zeilen: readonly Z[],
  zustand: FilterZustand,
  schluessel: string,
): ZaehlOption[] {
  const feld = def.felder.find((f) => f.schluessel === schluessel)
  if (!feld || feld.typ !== 'auswahl') return []
  const zahlen = zaehle(def, zeilen, zustand, schluessel)
  const f = zustand.filter[schluessel]
  const gewaehlt = new Set(f?.typ === 'auswahl' ? f.werte : [])
  const labels = new Map<string, string>()
  for (const z of zeilen) {
    const w = feld.wert(z) ?? '-'
    if (!labels.has(w)) labels.set(w, feld.beschriftung ? feld.beschriftung(z) : feld.wertLabel ? feld.wertLabel(w) : w)
  }
  const fest = (feld.optionen ?? []).map((o) => o.wert)
  const label = (w: string) =>
    feld.optionen?.find((o) => o.wert === w)?.label ?? labels.get(w) ?? (w === '-' ? 'ohne' : feld.wertLabel ? feld.wertLabel(w) : w)
  const weitere = [...new Set([...labels.keys(), ...gewaehlt])].filter((w) => !fest.includes(w))
  weitere.sort((a, b) => (zahlen.get(b) ?? 0) - (zahlen.get(a) ?? 0) || a.localeCompare(b))
  return [...fest, ...weitere].map((w) => ({ wert: w, label: label(w), anzahl: zahlen.get(w) ?? 0, gewaehlt: gewaehlt.has(w) }))
}

/** Zeilen je Artikel und je Variante (eine Zeile zählt je Artikel einmal), unter allen übrigen Filtern. */
export function zaehleProdukte<Z>(
  def: ListenDefinition<Z>,
  zeilen: readonly Z[],
  zustand: FilterZustand,
  schluessel: string,
): { artikel: Map<string, number>; varianten: Map<string, number> } {
  const artikel = new Map<string, number>()
  const varianten = new Map<string, number>()
  const feld = def.felder.find((f) => f.schluessel === schluessel)
  if (!feld || feld.typ !== 'produkt') return { artikel, varianten }
  for (const z of filtere(def, zeilen, zustand, schluessel)) {
    const pos = feld.positionen(z)
    for (const a of new Set(pos.map((p) => p.artikel))) artikel.set(a, (artikel.get(a) ?? 0) + 1)
    for (const v of new Set(pos.map((p) => p.variante))) varianten.set(v, (varianten.get(v) ?? 0) + 1)
  }
  return { artikel, varianten }
}

const vergleich = new Intl.Collator('de', { numeric: true, sensitivity: 'base' })

/** Stabil sortiert; ohne Wahl bleibt die Reihenfolge der Liste. Leere Werte stehen hinten. */
export function sortiere<Z>(def: ListenDefinition<Z>, zeilen: readonly Z[], zustand: FilterZustand): Z[] {
  const s = zustand.sort
  const sortierung = s ? def.sortierungen.find((x) => x.schluessel === s.schluessel) : undefined
  if (!s || !sortierung) return [...zeilen]
  const richtung = s.absteigend ? -1 : 1
  return zeilen
    .map((z, i) => ({ z, i, w: sortierung.wert(z) }))
    .sort((a, b) => {
      const leerA = a.w === null || a.w === ''
      const leerB = b.w === null || b.w === ''
      if (leerA || leerB) return leerA === leerB ? a.i - b.i : leerA ? 1 : -1
      const c =
        typeof a.w === 'number' && typeof b.w === 'number' ? a.w - b.w : vergleich.compare(String(a.w), String(b.w))
      return c === 0 ? a.i - b.i : c * richtung
    })
    .map((x) => x.z)
}
