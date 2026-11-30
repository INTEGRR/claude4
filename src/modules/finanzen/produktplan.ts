/**
 * Umsatzplan je Produkt (0151, Entscheidungslog 2026-11-30): die
 * Rechenregeln der Produktplanung — Umsatz einer Zelle, Vorschlag aus dem
 * Ist, Szenario-Band. Pur, damit die Planungstabelle (Browser) und die Tests
 * dieselben Regeln teilen; die Summe in den Umsatzplan schreibt die
 * Datenbank (umsatzplan_aus_produkten).
 */

export const SZENARIEN = ['worst', 'base', 'best'] as const
export type Szenario = (typeof SZENARIEN)[number]
export const SZENARIO_LABEL: Record<Szenario, string> = { worst: 'Worst', base: 'Basis', best: 'Best' }

export type PlanArt = 'stueck' | 'pauschal'

export interface Planprodukt {
  id: string
  name: string
  art: PlanArt
  preis_netto: number
  /** Namen der Artikel, die dazu zählen. */
  artikel: string[]
}

/** Ist-Absatz eines Monats (JJJJ-MM). */
export interface IstMonat {
  monat: string
  stueck: number
  netto: number
}

/** Nettoumsatz einer Zelle: Stück × Preis, bei pauschalen Planprodukten die Menge selbst. */
export function umsatz(art: PlanArt, menge: number, preisNetto: number): number {
  if (!(menge > 0)) return 0
  return Math.round((art === 'pauschal' ? menge : menge * preisNetto) * 100) / 100
}

/**
 * Vorschlag für die Basis-Annahme aus dem Ist: der Schnitt der VOLLEN Monate
 * mit Absatz (der laufende Monat ist unvollständig und zählt nicht).
 * Stück werden gerundet, Beträge auf den Euro. Ohne Ist: null.
 */
export function vorschlagAusIst(ist: readonly IstMonat[], laufenderMonat: string, art: PlanArt): number | null {
  const voll = ist.filter((m) => m.monat < laufenderMonat)
  const werte = voll.map((m) => (art === 'pauschal' ? m.netto : m.stueck)).filter((w) => w > 0)
  if (werte.length === 0) return null
  return Math.round(werte.reduce((s, w) => s + w, 0) / werte.length)
}

/** Durchschnittlicher Nettopreis je Stück aus dem Ist (alle Monate mit Absatz), auf Cent. */
export function preisAusIst(ist: readonly IstMonat[]): number | null {
  const stueck = ist.reduce((s, m) => s + m.stueck, 0)
  const netto = ist.reduce((s, m) => s + m.netto, 0)
  if (!(stueck > 0) || !(netto > 0)) return null
  return Math.round((netto / stueck) * 100) / 100
}

/** Worst und Best aus der Basis über das Szenario-Band der Stellschrauben (Stück: ganze Zahlen). */
export function band(basis: number, bestAufschlagPct: number, worstAbschlagPct: number): Record<Szenario, number> {
  return {
    worst: Math.max(0, Math.round(basis * (1 - worstAbschlagPct / 100))),
    base: basis,
    best: Math.round(basis * (1 + bestAufschlagPct / 100)),
  }
}

/** Steht in allen Monaten dieselbe Menge? Dann ist das die „Annahme je Monat", sonst null. */
export function einheitlich(mengen: readonly (number | undefined)[]): number | null {
  if (mengen.length === 0 || mengen[0] === undefined) return null
  return mengen.every((m) => m !== undefined && Math.abs(m - (mengen[0] as number)) < 0.005) ? (mengen[0] as number) : null
}
