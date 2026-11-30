/**
 * Einkaufsplanung im Cashflow (0150, Entscheidungslog 2026-11-30): die
 * Rechenregeln der Planungsfläche — in welcher Periode eine Planbestellung
 * zählt, welchen Zahltag ein Ablegen in einer Periode bedeutet, Bedarf und
 * Betrag eines Teils. Pur, damit die Fläche (Browser) und die Tests dieselben
 * Regeln teilen; gerechnet wird die Prognose selbst weiter in der Datenbank.
 *
 * Alle Daten sind ISO-Tage (JJJJ-MM-TT) — sie lassen sich als Text vergleichen.
 */

export interface PlanPeriode {
  von: string
  bis: string
  /** Endsaldo MIT Planbestellungen. */
  endsaldo: number
  /** Endsaldo OHNE Planbestellungen — die Differenz ist die Wirkung der Planung. */
  ohnePlanung: number
}

export interface Planbestellung {
  id: string
  bezeichnung: string
  betrag: number
  zahlung_am: string
  menge: number | null
  preis: number | null
}

/**
 * Die Periode, in der eine Planbestellung zählt. Ein Zahltag vor heute zählt
 * wie alles Überfällige in der ersten Periode (so rechnet auch die
 * Prognose); nach dem Zeitraum: -1.
 */
export function periodenIndex(
  zahlungAm: string,
  perioden: readonly Pick<PlanPeriode, 'von' | 'bis'>[],
  heute: string,
): number {
  const tag = zahlungAm < heute ? heute : zahlungAm
  return perioden.findIndex((p) => tag >= p.von && tag <= p.bis)
}

/** Der Zahltag, den ein Ablegen in dieser Periode bedeutet: ihr erster Tag, aber nie vor heute. */
export function zahltagIn(periode: Pick<PlanPeriode, 'von' | 'bis'>, heute: string): string {
  return periode.von < heute ? heute : periode.von
}

/** Bedarf eines Teils: Stückzahl × Menge je Stück. */
export function bedarf(stueckzahl: number, jeStueck: number): number {
  if (!(stueckzahl > 0) || !(jeStueck > 0)) return 0
  return Math.round(stueckzahl * jeStueck * 10000) / 10000
}

/** Betrag einer Position: Menge × EK-Preis, auf Cent. 0, solange Menge oder Preis fehlen. */
export function betragAus(menge: number, preis: number): number {
  if (!(menge > 0) || !(preis > 0)) return 0
  return Math.round(menge * preis * 100) / 100
}

/** Wirkung der Planung auf den Endsaldo einer Periode (negativ = die Planung kostet hier Kasse). */
export function wirkung(periode: PlanPeriode): number {
  return Math.round((periode.endsaldo - periode.ohnePlanung) * 100) / 100
}
