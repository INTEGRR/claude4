/**
 * Filterzustand einer Liste (Entscheidungslog 2026-12-06) — serialisierbar,
 * steht vollständig in der Adresse (src/modules/listen/adresse.ts).
 */

export type TextOp = 'enthaelt' | 'beginnt' | 'endet' | 'genau' | 'ohne' | 'leer' | 'gesetzt'

/** Bedingungen der Textfelder: Beschriftung und Endung des Adress-Schlüssels. */
export const TEXT_OPS: readonly { op: TextOp; label: string; endung: string; ohneText?: boolean }[] = [
  { op: 'enthaelt', label: 'enthält', endung: '' },
  { op: 'beginnt', label: 'beginnt mit', endung: 'beginnt' },
  { op: 'endet', label: 'endet mit', endung: 'endet' },
  { op: 'genau', label: 'ist genau', endung: 'genau' },
  { op: 'ohne', label: 'enthält nicht', endung: 'ohne' },
  { op: 'leer', label: 'ist leer', endung: 'leer', ohneText: true },
  { op: 'gesetzt', label: 'ist nicht leer', endung: 'gesetzt', ohneText: true },
]

export const brauchtText = (op: TextOp): boolean => !TEXT_OPS.find((t) => t.op === op)?.ohneText

/** Schnellwahl des Datumsfelds — Tage nach deutscher Zeit, Woche Montag bis Sonntag. */
export type DatumSchnell = 'heute' | 'gestern' | 'woche' | '7tage' | 'monat' | 'vormonat'

export const DATUM_SCHNELL: readonly { wert: DatumSchnell; label: string }[] = [
  { wert: 'heute', label: 'heute' },
  { wert: 'gestern', label: 'gestern' },
  { wert: 'woche', label: 'diese Woche' },
  { wert: '7tage', label: 'letzte 7 Tage' },
  { wert: 'monat', label: 'dieser Monat' },
  { wert: 'vormonat', label: 'letzter Monat' },
]

export type FeldFilter =
  | { typ: 'auswahl'; werte: string[] }
  | { typ: 'janein'; wert: boolean }
  /** Grenzen inklusive; beim Gewicht in Gramm. */
  | { typ: 'bereich'; ab: number | null; bis: number | null }
  /** Schnellwahl ODER von–bis (ISO-Tage `JJJJ-MM-TT`, beide inklusive). */
  | { typ: 'datum'; schnell: DatumSchnell | null; ab: string | null; bis: string | null }
  | { typ: 'text'; op: TextOp; text: string }
  /** Artikel-IDs (alle Varianten) und einzelne Varianten-IDs. */
  | { typ: 'produkt'; artikel: string[]; varianten: string[]; nur: boolean }

export interface Sortierwahl {
  schluessel: string
  absteigend: boolean
}

export interface FilterZustand {
  /** Schnellsuche: jedes Wort muss irgendwo in der Zeile vorkommen. */
  q: string
  filter: Record<string, FeldFilter>
  /** null = Standardreihenfolge der Liste. */
  sort: Sortierwahl | null
}

export const OHNE_FILTER: FilterZustand = { q: '', filter: {}, sort: null }

/** Hat der Filter eine Wirkung? (Leere Haken, leerer Text … zählen nicht.) */
export function filterWirkt(f: FeldFilter): boolean {
  switch (f.typ) {
    case 'auswahl':
      return f.werte.length > 0
    case 'janein':
      return true
    case 'bereich':
      return f.ab !== null || f.bis !== null
    case 'datum':
      return f.schnell !== null || f.ab !== null || f.bis !== null
    case 'text':
      return !brauchtText(f.op) || f.text.trim() !== ''
    case 'produkt':
      return f.artikel.length > 0 || f.varianten.length > 0
  }
}

/** Ist irgendetwas gefiltert oder gesucht (Sortierung zählt nicht)? */
export function istGefiltert(z: FilterZustand): boolean {
  return z.q.trim() !== '' || Object.values(z.filter).some(filterWirkt)
}
