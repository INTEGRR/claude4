/**
 * Der Vorname des Kunden für Fertigungszettel und Scan-Ansichten
 * (2026-12-08): das Feld `vorname` am Kontakt, sonst das erste Wort des Anzeigenamens — der Shop-Import füllt
 * bisher nur den Anzeigenamen „Vorname Nachname". Firmen, Mail-Adressen als
 * Name, „Unbekannt" und Titel/Anreden ergeben null: lieber kein Name als ein
 * falscher.
 */
export function kundenVorname(d: {
  vorname?: string | null
  kunde?: string | null
  firma?: boolean | null
}): string | null {
  if (d.firma) return null
  const gepflegt = d.vorname?.trim()
  if (gepflegt) return gepflegt
  const erstes = d.kunde?.trim().split(/\s+/)[0] ?? ''
  if (!erstes || erstes.includes('@') || erstes.endsWith('.')) return null
  if (/^(unbekannt|herr|frau|dr|prof|mr|mrs|ms|firma)$/i.test(erstes)) return null
  return erstes
}
