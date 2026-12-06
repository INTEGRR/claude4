/**
 * Massendruck nur für die angezeigten Lieferungen (Entscheidungslog
 * 2026-12-06): die Versandseite schickt die IDs mit, die der Knopf
 * verarbeiten würde — die angezeigten ohne Label, in Anzeige-Reihenfolge,
 * höchstens {@link MASSENDRUCK_LIMIT}. Der Server prüft jede neu; was nicht
 * mehr passt, wird übersprungen und genannt. Nie wird etwas gedruckt, das
 * nicht angezeigt war. Reine Logik — die Befunde liest der Aufrufer.
 */

/** Höchstzahl je Massendruck-Lauf — DHL-Aufrufe laufen nacheinander. */
export const MASSENDRUCK_LIMIT = 25

/** Zustand einer angefragten Lieferung, frisch aus der Datenbank. */
export interface MassendruckBefund {
  id: string
  number: string
  /** Steht in shipping_ready (reserviert, nicht angehalten, bezahlt, keine offene Fertigung). */
  versandbereit: boolean
  /** Hat eine gültige Sendung (nicht storniert, nicht fehlgeschlagen). */
  label: boolean
  /** Adresse klären (0158): Mangel, nicht freigegeben. */
  klaeren: boolean
  /** Im Shop angehalten (0134). */
  halt: boolean
}

export interface MassendruckAuswahl {
  /** Zu druckende Lieferungen in der Reihenfolge der Anfrage. */
  stapel: { id: string; number: string }[]
  uebersprungen: { id: string; number: string | null; grund: string }[]
}

/** Warum eine Lieferung übersprungen wird — null, wenn sie gedruckt werden darf. */
export function sprungGrund(b: MassendruckBefund | undefined): string | null {
  if (!b) return 'nicht gefunden'
  if (b.label) return 'hat schon ein Label'
  if (b.klaeren) return 'Adresse klären'
  if (b.halt) return 'im Shop angehalten'
  if (!b.versandbereit) return 'nicht mehr versandbereit'
  return null
}

export function massendruckAuswahl(ids: string[], befunde: MassendruckBefund[]): MassendruckAuswahl {
  const jeId = new Map(befunde.map((b) => [b.id, b]))
  const gesehen = new Set<string>()
  const auswahl: MassendruckAuswahl = { stapel: [], uebersprungen: [] }
  for (const id of ids) {
    if (gesehen.has(id)) continue
    gesehen.add(id)
    const b = jeId.get(id)
    const grund = sprungGrund(b)
    if (grund) auswahl.uebersprungen.push({ id, number: b?.number ?? null, grund })
    else auswahl.stapel.push({ id, number: b!.number })
  }
  return auswahl
}

/** „3 übersprungen: L-1 (hat schon ein Label) | …" — höchstens fünf Namen. */
export function sprungText(uebersprungen: MassendruckAuswahl['uebersprungen']): string | null {
  if (uebersprungen.length === 0) return null
  const namen = uebersprungen.slice(0, 5).map((u) => `${u.number ?? u.id} (${u.grund})`)
  return `${uebersprungen.length} übersprungen: ${namen.join(' | ')}${uebersprungen.length > 5 ? ' …' : ''}`
}
