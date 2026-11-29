/**
 * Rollen- und Bereichsmatrix. Bewusst ohne 'server-only' und ohne
 * Datenbankzugriff, damit Sidebar (Server) und Tests sie gleichermaßen
 * nutzen können.
 *
 * Zuschnitt: Lager- und Fertigungsmitarbeiter sehen nur ihre eigenen
 * Arbeitslisten plus Scanner und Zeiterfassung. 'mitarbeiter' ist die
 * Büro-Rolle: alles außer Verwaltung.
 *
 * Werker-Sicht (Entscheidungslog 2026-11-29): Lager und Fertigung arbeiten
 * Belege ab — Fertigungsaufträge, Montage, Versand, Kommissionieren,
 * Retouren, Reparaturen, Transfers. Stammdaten, Bestandsübersichten und
 * alles mit Geld sind eigene, feine Bereiche, die nur Büro und Admin haben:
 * 'stuecklisten' (Stücklisten, Arbeitsplätze), 'bestand' (Bestand,
 * Bewertung, Beschaffung, Lose & Serien, Inventur), 'tickets' (Ticketliste
 * — melden darf jeder über 'fehler'), 'vorgaenge' (Anfragen wie die
 * Reparaturanfrage) und 'kosten' (Preise, Kosten, Umsätze sehen).
 *
 * 'personal' und 'zeiterfassung' sind bewusst getrennt: an der Stempeluhr
 * darf jeder stehen, an den Personalstammdaten (Kostensätze, Urlaubstage,
 * Genehmigungen) nur das Büro.
 */

export type Role = 'admin' | 'mitarbeiter' | 'lager' | 'fertigung'

/**
 * Ein Benutzer hat eine Hauptrolle und beliebig viele Zusatzrollen (0096 —
 * wer im Lager UND in der Fertigung arbeitet, bekommt beide). Die
 * Rechteprüfungen nehmen deshalb eine Rolle oder eine Rollenliste; es gilt
 * die Vereinigung. Administrator ist nur als Hauptrolle vorgesehen.
 */
export type Rollen = Role | readonly Role[]

export function rollenListe(rollen: Rollen): readonly Role[] {
  return typeof rollen === 'string' ? [rollen] : rollen
}

export function hatRolle(rollen: Rollen, rolle: Role): boolean {
  return rollenListe(rollen).includes(rolle)
}

/**
 * Beschränkt ein Prozessschritt auf Rollen (prozess_schritte.rollen), reicht
 * EINE der Rollen des Benutzers; Administratoren bestehen immer, keine
 * Beschränkung heißt frei.
 */
export function schrittRollenErfuellt(rollen: Rollen, schrittRollen: readonly string[] | null | undefined): boolean {
  if (hatRolle(rollen, 'admin')) return true
  if (!schrittRollen || schrittRollen.length === 0) return true
  return rollenListe(rollen).some((r) => schrittRollen.includes(r))
}

export type Area =
  | 'verkauf'
  | 'einkauf'
  | 'fertigung'
  | 'lager'
  | 'versand'
  | 'reparatur'
  | 'produkte'
  | 'kontakte'
  | 'auswertungen'
  | 'finanzen'
  | 'ki'
  | 'scanner'
  | 'personal'
  | 'zeiterfassung'
  | 'integrationen'
  | 'einstellungen'
  | 'fehler'
  | 'aufgaben'
  // Feine Bereiche der Werker-Sicht (2026-11-29) — siehe Kopfkommentar.
  | 'stuecklisten'
  | 'bestand'
  | 'tickets'
  | 'vorgaenge'
  | 'kosten'

const ALL_AREAS: Area[] = [
  'verkauf', 'einkauf', 'fertigung', 'lager', 'versand', 'reparatur',
  'produkte', 'kontakte', 'auswertungen', 'finanzen', 'ki', 'scanner',
  'personal', 'zeiterfassung', 'integrationen', 'einstellungen', 'fehler',
  'aufgaben', 'stuecklisten', 'bestand', 'tickets', 'vorgaenge', 'kosten',
]

/** Bereiche, in denen die Rolle arbeiten (schreiben) darf. */
const WRITE_AREAS: Record<Role, Area[]> = {
  admin: ALL_AREAS,
  mitarbeiter: ALL_AREAS.filter(
    (a) => a !== 'integrationen' && a !== 'einstellungen' && a !== 'finanzen',
  ),
  // 'fehler' hat jede Rolle: wer am Packtisch auf einen Fehler läuft, soll
  // ihn dort melden können, wo er auftritt — nicht per Zettel ans Büro.
  // 'aufgaben' ebenso (0104): jeder hakt seine Aufgaben ab und darf einem
  // Kollegen eine geben; wer was erledigen/verwerfen darf, prüft die Aktion.
  lager: ['lager', 'versand', 'reparatur', 'scanner', 'zeiterfassung', 'fehler', 'aufgaben'],
  fertigung: ['fertigung', 'reparatur', 'scanner', 'zeiterfassung', 'fehler', 'aufgaben'],
}

/**
 * Bereiche, die die Rolle zusätzlich nur lesend sieht. Lager und Fertigung
 * sahen hier bis 2026-11-29 die Produkte — seit der Werker-Sicht nicht mehr.
 */
const READ_AREAS: Record<Role, Area[]> = {
  admin: [],
  mitarbeiter: [],
  lager: [],
  fertigung: [],
}

/**
 * Bereiche, die eine persönliche Befugnis statt der Rollenmatrix verlangen:
 * Finanzen (Gehälter-Summen, Kontostände) ist keine Frage der Rolle, sondern
 * des Vertrauens — Admin immer, alle anderen nur mit vergebener Befugnis.
 */
const BEFUGNIS_AREAS: Partial<Record<Area, Befugnis>> = {
  finanzen: 'finanzen:zugriff',
}

export function canAccess(rollen: Rollen, area: Area, befugnisse: readonly string[] = []): boolean {
  const noetig = BEFUGNIS_AREAS[area]
  if (noetig) return hatRolle(rollen, 'admin') || befugnisse.includes(noetig)
  return rollenListe(rollen).some((r) => WRITE_AREAS[r].includes(area) || READ_AREAS[r].includes(area))
}

export function canWrite(rollen: Rollen, area: Area, befugnisse: readonly string[] = []): boolean {
  const noetig = BEFUGNIS_AREAS[area]
  if (noetig) return hatRolle(rollen, 'admin') || befugnisse.includes(noetig)
  return rollenListe(rollen).some((r) => WRITE_AREAS[r].includes(area))
}

/**
 * Ein Laufzeit-Prozess (Vorgang, z. B. die Reparaturanfrage) ist Büroarbeit:
 * sichtbar nur mit Zugriff auf seinen Bereich UND auf 'vorgaenge'. Eine
 * Stelle für Menü, Befehlsfeld, Übersicht und die Seiten selbst.
 */
export function siehtVorgaenge(rollen: Rollen, bereich: Area, befugnisse: readonly string[] = []): boolean {
  return canAccess(rollen, bereich, befugnisse) && canAccess(rollen, 'vorgaenge', befugnisse)
}

/** Klartext je Bereich — für die Meldung „dafür fehlt die Berechtigung". */
export const AREA_LABELS: Record<Area, string> = {
  verkauf: 'Verkauf',
  einkauf: 'Einkauf',
  fertigung: 'Fertigung',
  lager: 'Lager',
  versand: 'Versand',
  reparatur: 'Reparaturen',
  produkte: 'Produkte',
  kontakte: 'Kontakte',
  auswertungen: 'Auswertungen',
  finanzen: 'Finanzen',
  ki: 'KI',
  scanner: 'Scannen',
  personal: 'Personal',
  zeiterfassung: 'Zeiterfassung',
  integrationen: 'Integrationen',
  einstellungen: 'Einstellungen',
  fehler: 'Fehler melden',
  aufgaben: 'Aufgaben',
  stuecklisten: 'Stücklisten und Arbeitsplätze',
  bestand: 'Bestand, Bewertung, Beschaffung, Lose und Inventur',
  tickets: 'Tickets',
  vorgaenge: 'Anfragen und Vorgänge',
  kosten: 'Preise, Kosten und Umsätze',
}

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  mitarbeiter: 'Mitarbeiter (Büro)',
  lager: 'Lagermitarbeiter',
  fertigung: 'Fertigungsmitarbeiter',
}

export const ALL_ROLES = Object.keys(ROLE_LABELS) as Role[]

/**
 * BEFUGNISSE: personengebundene Zusatzrechte, orthogonal zur Rollenmatrix.
 * Die Rolle beschreibt den Bereichszuschnitt („darf im Einkauf arbeiten"),
 * eine Befugnis eine besondere Verantwortung („darf Bestellungen freigeben").
 * Vergeben werden sie je Benutzer in der Benutzerverwaltung; verlangt werden
 * sie von Prozessschritten (prozess_schritte.befugnis), geprüft im
 * Torwächter. Administratoren bestehen jede Befugnisprüfung.
 */
export const BEFUGNISSE = {
  'einkauf:freigabe': 'Bestellungen freigeben',
  'finanzen:zugriff': 'Finanzen einsehen und buchen (Cashflow, Verträge, Zahlungen)',
} as const

export type Befugnis = keyof typeof BEFUGNISSE

export const ALLE_BEFUGNISSE = Object.keys(BEFUGNISSE) as Befugnis[]
