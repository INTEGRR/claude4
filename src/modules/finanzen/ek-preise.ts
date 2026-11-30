import { zahlAusText } from './import-format.ts'

/**
 * EK-Preise je Stückliste (Entscheidungslog 2026-11-30): eine eingefügte
 * Preisliste — „Artikelnummer, Preis" je Zeile, aus Excel kopiert
 * (Tabulator), mit Semikolon oder Doppelpunkt — den Teilen der Stückliste
 * zuordnen. Pur; gespeichert wird erst, was der Mensch in der Liste sieht.
 */

export interface PreisTeil {
  template_id: string
  /** Artikelnummern des Teils, kommagetrennt (mehrere Varianten). */
  skus: string | null
  name: string
}

export interface PreisTreffer {
  template_id: string
  preis: number
}

export function preiseAusText(
  text: string,
  teile: readonly PreisTeil[],
): { treffer: PreisTreffer[]; unbekannt: string[]; unlesbar: string[] } {
  const jeNummer = new Map<string, string>()
  for (const t of teile) {
    for (const sku of (t.skus ?? '').split(',')) {
      const nummer = sku.trim().toLowerCase()
      if (nummer) jeNummer.set(nummer, t.template_id)
    }
    // Teile ohne Artikelnummer lassen sich über den genauen Namen ansprechen.
    jeNummer.set(t.name.trim().toLowerCase(), t.template_id)
  }

  const treffer = new Map<string, number>()
  const unbekannt: string[] = []
  const unlesbar: string[] = []
  for (const roh of text.split(/\r?\n/)) {
    const zeile = roh.trim()
    if (!zeile || zeile.startsWith('#')) continue
    // Der Preis ist das letzte Feld; davor steht die Artikelnummer (oder der Name).
    const m = zeile.match(/^(.+?)\s*(?:\t|;|:|=|\s{2,}|\s)\s*(-?[\d.,]+)\s*(?:€|eur)?$/i)
    const preis = m ? zahlAusText(m[2]) : Number.NaN
    if (!m || Number.isNaN(preis) || preis < 0) {
      unlesbar.push(`„${zeile}"`)
      continue
    }
    const schluessel = m[1].trim().replace(/[\t;:=]+$/, '').trim().toLowerCase()
    const template = jeNummer.get(schluessel)
    if (!template) {
      unbekannt.push(m[1].trim())
      continue
    }
    treffer.set(template, preis) // doppelte Zeilen: die letzte gilt
  }
  return {
    treffer: [...treffer].map(([template_id, preis]) => ({ template_id, preis })),
    unbekannt,
    unlesbar,
  }
}
