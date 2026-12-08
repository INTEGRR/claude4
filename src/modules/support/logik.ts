import { htmlZuText } from '../einkauf/mail-zerlegen.ts'

/**
 * Support (0162) — reine Logik des Help-Scout-Abgleichs, ohne Datenbank und
 * ohne Netz: wie eine Help-Scout-Unterhaltung zu einem KRNL-Ticket und ihre
 * Beiträge zu Nachrichten werden. Unter blankem Node testbar.
 */

export type TicketStatus = 'offen' | 'wartend' | 'geschlossen' | 'spam'
export type Richtung = 'kunde' | 'team' | 'notiz'

export interface HsPerson {
  id?: number
  type?: string
  first?: string | null
  last?: string | null
  email?: string | null
}

export interface HsAnhang {
  id?: number
  filename?: string
  mimeType?: string
  size?: number
}

export interface HsBeitrag {
  id: number
  type?: string
  state?: string
  body?: string | null
  createdAt?: string
  createdBy?: HsPerson | null
  customer?: HsPerson | null
  to?: string[] | null
  cc?: string[] | null
  rating?: { rating?: string; comments?: string | null } | null
  _embedded?: { attachments?: HsAnhang[] }
}

export interface HsUnterhaltung {
  id: number
  number?: number
  /** Anzahl der Beiträge laut Help Scout. */
  threads?: number
  status?: string
  subject?: string | null
  mailboxId?: number
  createdAt?: string
  closedAt?: string | null
  assignee?: HsPerson | null
  primaryCustomer?: HsPerson | null
  tags?: { tag?: string }[] | null
  _links?: { web?: { href?: string } }
  _embedded?: { threads?: HsBeitrag[] }
}

/** Help-Scout-Status → Ticketstatus. Unbekanntes gilt als offen (lieber sichtbar als verschluckt). */
export function ticketStatus(hs: string | null | undefined): TicketStatus {
  if (hs === 'pending') return 'wartend'
  if (hs === 'closed') return 'geschlossen'
  if (hs === 'spam') return 'spam'
  return 'offen'
}

/**
 * Art des Beitrags → Richtung. null = wird nicht übernommen: Systemzeilen
 * (lineitem) und alles, was nicht veröffentlicht ist (Entwürfe, Zurückgehaltenes).
 */
export function beitragRichtung(b: Pick<HsBeitrag, 'type' | 'state' | 'createdBy'>): Richtung | null {
  if (b.state && b.state !== 'published') return null
  switch (b.type) {
    case 'customer':
      return 'kunde'
    case 'message':
      return 'team'
    case 'note':
    case 'forwardparent':
    case 'forwardchild':
      return 'notiz'
    case 'chat':
    case 'beaconchat':
    case 'phone':
      return b.createdBy?.type === 'customer' ? 'kunde' : 'team'
    default:
      return null
  }
}

export function personName(p: HsPerson | null | undefined): string | null {
  const name = [p?.first, p?.last].filter(Boolean).join(' ').trim()
  return name || null
}

export function mailNormal(email: string | null | undefined): string | null {
  const e = (email ?? '').trim().toLowerCase()
  return e.includes('@') ? e : null
}

export interface NachrichtDaten {
  extern_id: string
  richtung: Richtung
  von: string | null
  von_name: string | null
  an: string[]
  cc: string[]
  text: string | null
  html: string | null
  datum: Date
  anhaenge: { dateiname: string; mime: string | null; groesse: number | null }[]
  bewertung: string | null
  bewertung_text: string | null
}

export function nachrichtAus(b: HsBeitrag): NachrichtDaten | null {
  const richtung = beitragRichtung(b)
  if (!richtung) return null
  const absender = richtung === 'kunde' ? (b.customer ?? b.createdBy) : b.createdBy
  const html = b.body?.trim() ? b.body : null
  const datum = b.createdAt ? new Date(b.createdAt) : new Date()
  return {
    extern_id: String(b.id),
    richtung,
    von: mailNormal(absender?.email),
    von_name: personName(absender),
    an: (b.to ?? []).filter(Boolean),
    cc: (b.cc ?? []).filter(Boolean),
    text: html ? htmlZuText(html) || null : null,
    html,
    datum: Number.isFinite(datum.getTime()) ? datum : new Date(),
    anhaenge: (b._embedded?.attachments ?? []).map((a) => ({
      dateiname: a.filename ?? 'Anhang',
      mime: a.mimeType ?? null,
      groesse: typeof a.size === 'number' ? a.size : null,
    })),
    bewertung: b.rating?.rating ?? null,
    bewertung_text: b.rating?.comments?.trim() || null,
  }
}

export interface TicketDaten {
  extern_id: string
  extern_nummer: string | null
  extern_link: string | null
  status: TicketStatus
  betreff: string | null
  kunde_email: string | null
  kunde_name: string | null
  bearbeiter: string | null
  schlagworte: string[]
  eroeffnet_am: Date | null
  geschlossen_am: Date | null
}

function zeit(wert: string | null | undefined): Date | null {
  if (!wert) return null
  const d = new Date(wert)
  return Number.isFinite(d.getTime()) ? d : null
}

export function ticketAus(u: HsUnterhaltung): TicketDaten {
  return {
    extern_id: String(u.id),
    extern_nummer: u.number != null ? String(u.number) : null,
    extern_link: u._links?.web?.href ?? null,
    status: ticketStatus(u.status),
    betreff: u.subject?.trim() || null,
    kunde_email: mailNormal(u.primaryCustomer?.email),
    kunde_name: personName(u.primaryCustomer),
    bearbeiter: personName(u.assignee),
    schlagworte: (u.tags ?? []).map((t) => t.tag ?? '').filter(Boolean),
    eroeffnet_am: zeit(u.createdAt),
    geschlossen_am: zeit(u.closedAt),
  }
}

/**
 * Belegnummern, die im Text stehen könnten — Grundlage für den
 * Zuordnungs-VORSCHLAG (ein Mensch bestätigt). Shop-Nummern („#4711"),
 * KRNL-Aufträge („S00042") und Retouren/Rechnungen bleiben Text; gesucht
 * wird später genau, nie unscharf.
 */
export function belegnummernIm(text: string): string[] {
  const treffer = new Set<string>()
  for (const m of text.matchAll(/#\s?(\d{4,7})\b/g)) treffer.add(`#${m[1]}`)
  for (const m of text.matchAll(/\b(S\d{5,})\b/g)) treffer.add(m[1])
  return [...treffer].slice(0, 10)
}

/** Wartezeit bis Help Scout wieder Anfragen annimmt (Kopf X-RateLimit-Retry-After, Sekunden). */
export function wartezeitMs(kopf: string | null | undefined, hoechstens = 15_000): number {
  const s = Number(kopf)
  if (!Number.isFinite(s) || s <= 0) return 1_000
  return Math.min(Math.ceil(s) * 1_000, hoechstens)
}

/** Abgleich-Stand in settings['support_helpscout']. */
export interface SupportStand {
  /** Bis hierhin ist alles Geänderte übernommen (ISO). */
  stand?: string
  /** Laufender Durchgang: Beginn und nächste Seite, falls das Zeitbudget nicht reichte. */
  lauf_beginn?: string
  lauf_seite?: number
  postfach_id?: string
  postfach_name?: string
  letzter_lauf?: string
  letzte_neue?: number
  letzter_fehler?: string | null
  historie?: { seite: number; seiten: number | null; tickets: number; fertig: boolean; gestartet: string }
}

/** modifiedSince im Format der Help-Scout-API (ISO 8601 ohne Millisekunden). */
export function hsZeit(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}
