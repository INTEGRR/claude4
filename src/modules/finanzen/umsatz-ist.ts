/**
 * Controlling, Phase 1 (0152, Entscheidungslog 2026-12-01): der Umsatz aus
 * dem Verkauf als Ist — je Monat und Planprodukt, daneben der Plan des
 * laufenden Monats anteilig bis heute. Pur: die Seite zeichnet nur, die
 * Zahlen kommen aus umsatz_ist() und verkauf_ist_monate().
 */

/** Eine Zeile aus umsatz_ist(): Monat JJJJ-MM, Planprodukt (null = Übriges). */
export interface IstZeile {
  monat: string
  planproduktId: string | null
  stueck: number | null
  netto: number
}

/** Eine Zeile aus verkauf_ist_monate(). */
export interface IstMonat {
  monat: string
  bestellungen: number
  netto: number
  brutto: number
}

export interface IstMatrixZeile {
  /** Planprodukt — null ist „Übriges": nicht zugeordnete Artikel, Versand, Rabatte. */
  id: string | null
  name: string
  /** Bei Stück-Produkten stehen die Stück dabei. */
  mitStueck: boolean
  zellen: { stueck: number | null; netto: number }[]
  summe: number
}

export const UEBRIGES = 'Übriges'

/** Monate JJJJ-MM von (laufend − zurueck) bis (laufend + vor), aufsteigend. */
export function monatsListe(laufend: string, zurueck: number, vor = 0): string[] {
  const [jahr, monat] = laufend.split('-').map(Number)
  const liste: string[] = []
  for (let i = -zurueck; i <= vor; i++) {
    const d = new Date(Date.UTC(jahr, monat - 1 + i, 1))
    liste.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`)
  }
  return liste
}

/** „2026-11" → „Nov. 26". */
export function monatsLabel(monat: string): string {
  return new Date(`${monat}-01T00:00:00Z`).toLocaleDateString('de-DE', { month: 'short', year: '2-digit', timeZone: 'UTC' })
}

/** „2026-11" → „11/26" — kurz genug für eine Achse mit 19 Monaten, über den Jahreswechsel eindeutig. */
export function monatKurz(monat: string): string {
  return `${monat.slice(5, 7)}/${monat.slice(2, 4)}`
}

const cent = (n: number) => Math.round(n * 100) / 100

/**
 * Die Ist-Tabelle: je Planprodukt eine Zeile (in der gegebenen Reihenfolge,
 * auch ohne Umsatz), darunter „Übriges". Die Spaltensummen sind die Summe
 * aller Zeilen — und damit der Umsatz des Verkaufs.
 */
export function istMatrix(
  monate: string[],
  zeilen: IstZeile[],
  produkte: { id: string; name: string; art: 'stueck' | 'pauschal' }[],
): { zeilen: IstMatrixZeile[]; summe: number[] } {
  const index = new Map(monate.map((m, i) => [m, i]))
  const leer = () => monate.map(() => ({ stueck: null as number | null, netto: 0 }))
  const je = new Map<string | null, IstMatrixZeile>()
  for (const p of produkte) je.set(p.id, { id: p.id, name: p.name, mitStueck: p.art === 'stueck', zellen: leer(), summe: 0 })
  const uebriges: IstMatrixZeile = { id: null, name: UEBRIGES, mitStueck: false, zellen: leer(), summe: 0 }

  for (const z of zeilen) {
    const i = index.get(z.monat)
    if (i === undefined) continue
    // Ein Planprodukt, das es nicht (mehr) gibt, zählt als Übriges — die Summe bleibt vollständig.
    const ziel = (z.planproduktId !== null ? je.get(z.planproduktId) : undefined) ?? uebriges
    const zelle = ziel.zellen[i]
    zelle.netto = cent(zelle.netto + z.netto)
    if (ziel.mitStueck && z.stueck !== null) zelle.stueck = (zelle.stueck ?? 0) + z.stueck
    ziel.summe = cent(ziel.summe + z.netto)
  }

  const alle = [...je.values(), uebriges]
  return {
    zeilen: alle,
    summe: monate.map((_, i) => cent(alle.reduce((s, z) => s + z.zellen[i].netto, 0))),
  }
}

/** Plan des laufenden Monats anteilig bis heute (nach Tagen). */
export function planBisHeute(planMonat: number, tag: number, tageImMonat: number): number {
  if (!(planMonat > 0) || !(tageImMonat > 0)) return 0
  return cent((planMonat * Math.min(Math.max(tag, 0), tageImMonat)) / tageImMonat)
}

/** Ist gegen Soll: Betrag und Prozent (null, wenn es kein Soll gibt). */
export function abweichung(ist: number, soll: number): { betrag: number; pct: number | null } {
  return { betrag: cent(ist - soll), pct: soll > 0 ? Math.round(((ist - soll) / soll) * 100) : null }
}
