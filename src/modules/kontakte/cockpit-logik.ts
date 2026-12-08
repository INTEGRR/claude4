/**
 * Kunden-Cockpit (0161), reine Logik ohne Datenbank: wohin eine Zeile der
 * Zeitleiste führt, wie eine Spur heißt und wie aus einer Eingabe der
 * Suchwert wird. Bewusst app-frei, damit tests/kunden-cockpit.test.ts sie
 * direkt prüft.
 */

export const ZEITLEISTE_ARTEN = [
  // Support-Tickets (0162) — nur sichtbar mit der Befugnis support:zugriff.
  { key: 'ticket', label: 'Tickets' },
  { key: 'bestellung', label: 'Bestellungen' },
  { key: 'sendung', label: 'Versand' },
  { key: 'rechnung', label: 'Geld' },
  { key: 'retoure', label: 'Retoure' },
  { key: 'reparatur', label: 'Reparatur' },
  { key: 'vorgang', label: 'Vorgänge' },
  { key: 'notiz', label: 'Notizen' },
  { key: 'hinweis', label: 'Hinweise' },
] as const

export type ZeitleistenArt = (typeof ZEITLEISTE_ARTEN)[number]['key']

export function istZeitleistenArt(wert: unknown): wert is ZeitleistenArt {
  return ZEITLEISTE_ARTEN.some((a) => a.key === wert)
}

export const SPUR_LABEL: Record<string, string> = {
  name: 'Name',
  mail: 'E-Mail',
  telefon: 'Telefon',
  bestellung: 'Bestellung',
  rechnung: 'Rechnung',
  sendung: 'Sendung',
  retoure: 'Retoure',
  reparatur: 'Reparatur',
  los: 'Los',
}

const ZIEL_PFAD: Record<string, string> = {
  partner: '/kontakte/',
  sales_order: '/verkauf/',
  kundenrechnung: '/verkauf/rechnungen/',
  retoure: '/versand/retouren/',
  repair_order: '/reparatur/',
  vorgang: '/vorgaenge/',
  support_ticket: '/support/',
}

/** Detailseite hinter einer Zeile der Zeitleiste oder einer Spur; null, wenn es keine gibt. */
export function zielHref(modell: string, id: string | null): string | null {
  const pfad = ZIEL_PFAD[modell]
  if (!pfad || !id) return null
  return `${pfad}${id}`
}

/**
 * Suchwert für kunden_spuren. Telefonnummern stehen dort nur als Ziffern;
 * sieht die Eingabe wie eine Nummer aus, wird sie genauso zerlegt und die
 * Vorwahl (+49, 0049, führende 0) abgeschnitten, damit „0151 2345678" und
 * „+49 151 2345678" dieselben Treffer liefern.
 */
export function spurSuche(eingabe: string): { text: string; ziffern: string | null } {
  const text = eingabe.trim()
  if (!/^[\d\s+()/.-]+$/.test(text)) return { text, ziffern: null }
  const roh = text.replace(/\D/g, '')
  if (roh.length < 6) return { text, ziffern: null }
  return { text, ziffern: roh.replace(/^(?:0049|49|0)/, '') }
}

/** Eingabe für LIKE: Platzhalter des Nutzers (% _ \\) gelten wörtlich. */
export function likeWoertlich(eingabe: string): string {
  return eingabe.replace(/[\\%_]/g, (z) => `\\${z}`)
}

/** Mail-Adresse so, wie partner_adressen sie speichert. */
export function adresseNormalisieren(eingabe: string): string {
  return eingabe.trim().toLowerCase()
}

/** Gesetzliche Gewährleistung für Verbraucher: zwei Jahre ab Lieferung. */
export function gewaehrleistungBis(geliefert: Date): Date {
  const ende = new Date(geliefert)
  ende.setFullYear(ende.getFullYear() + 2)
  return ende
}
