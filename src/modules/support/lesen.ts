import 'server-only'
import { sql } from '@/db/client'
import { belegnummernIm } from './logik.ts'

/**
 * Support (0162): Lesewege für Ticketliste und Ticketansicht. Liest nur —
 * der Stand der Tickets kommt aus dem Abgleich (abgleich.ts).
 */

export const ANSICHTEN = [
  { key: 'offen', label: 'Offen' },
  { key: 'uns', label: 'Wartet auf uns' },
  { key: 'wartend', label: 'Wartet auf Kunde' },
  { key: 'ohne', label: 'Nicht zugeordnet' },
  { key: 'geschlossen', label: 'Geschlossen' },
  { key: 'alle', label: 'Alle' },
] as const
export type Ansicht = (typeof ANSICHTEN)[number]['key']

export function istAnsicht(wert: unknown): wert is Ansicht {
  return ANSICHTEN.some((a) => a.key === wert)
}

const wartetAufUnsFilter = () => sql`t.status = 'offen' and t.letzte_kundenmail_am is not null
  and t.letzte_kundenmail_am > coalesce(t.letzte_teamantwort_am, '-infinity')`

function ansichtFilter(ansicht: Ansicht) {
  return {
    offen: sql`t.status = 'offen'`,
    uns: wartetAufUnsFilter(),
    wartend: sql`t.status = 'wartend'`,
    ohne: sql`t.partner_id is null and t.status <> 'spam'`,
    geschlossen: sql`t.status = 'geschlossen'`,
    alle: sql`t.status <> 'spam'`,
  }[ansicht]
}

export interface TicketZeile {
  id: string
  nummer: string
  extern_nummer: string | null
  status: string
  betreff: string | null
  kunde_email: string | null
  kunde_name: string | null
  partner_id: string | null
  kunde: string | null
  bearbeiter: string | null
  anzahl: number
  datum: string | null
  wartet_auf_uns: boolean
  vorschau: string | null
  gesamt: number
}

export async function ticketListe(o: { ansicht: Ansicht; q: string; limit: number; offset: number }): Promise<TicketZeile[]> {
  const muster = `%${o.q.replace(/[\\%_]/g, (z) => `\\${z}`)}%`
  return sql<TicketZeile[]>`
    select count(*) over ()::int as gesamt, t.id, t.nummer, t.extern_nummer, t.status::text as status, t.betreff,
           t.kunde_email, t.kunde_name, t.partner_id, p.name as kunde, t.bearbeiter, t.anzahl,
           coalesce(greatest(t.letzte_kundenmail_am, t.letzte_teamantwort_am), t.eroeffnet_am)::text as datum,
           (${wartetAufUnsFilter()}) as wartet_auf_uns,
           left(regexp_replace(coalesce(l.text, ''), '\\s+', ' ', 'g'), 160) as vorschau
    from support_tickets t
    left join partners p on p.id = t.partner_id
    left join lateral (
      select n.text from support_nachrichten n
      where n.ticket_id = t.id and n.richtung <> 'notiz' order by n.datum desc limit 1
    ) l on true
    where ${ansichtFilter(o.ansicht)}
      and (${o.q === ''} or t.betreff ilike ${muster} or t.nummer ilike ${muster} or t.extern_nummer = ${o.q}
           or t.kunde_email ilike ${muster} or t.kunde_name ilike ${muster} or p.name ilike ${muster}
           or exists (select 1 from support_nachrichten n
                      where n.ticket_id = t.id and n.suche @@ plainto_tsquery('simple', ${o.q})))
    order by coalesce(greatest(t.letzte_kundenmail_am, t.letzte_teamantwort_am), t.eroeffnet_am) desc nulls last
    limit ${o.limit} offset ${o.offset}`
}

export async function ticketZahlen(): Promise<Partial<Record<Ansicht, number>>> {
  const [z] = await sql<{ offen: number; uns: number; wartend: number; ohne: number }[]>`
    select count(*) filter (where t.status = 'offen')::int as offen,
           count(*) filter (where ${wartetAufUnsFilter()})::int as uns,
           count(*) filter (where t.status = 'wartend')::int as wartend,
           count(*) filter (where t.partner_id is null and t.status <> 'spam')::int as ohne
    from support_tickets t`
  return z
}

/** Offene Tickets, die auf eine Antwort des Teams warten — Zähler im Menü. */
export async function wartetAufUns(): Promise<number> {
  const [z] = await sql<{ n: number }[]>`select count(*)::int as n from support_tickets t where ${wartetAufUnsFilter()}`
  return z.n
}

export interface Ticket {
  id: string
  nummer: string
  extern_nummer: string | null
  extern_link: string | null
  quelle: string
  status: string
  betreff: string | null
  kunde_email: string | null
  kunde_name: string | null
  partner_id: string | null
  kunde: string | null
  zugeordnet_durch: string | null
  bearbeiter: string | null
  schlagworte: string[]
  eroeffnet_am: string | null
  geschlossen_am: string | null
}

export async function ticketLaden(id: string): Promise<Ticket | null> {
  const [t] = await sql<Ticket[]>`
    select t.id, t.nummer, t.extern_nummer, t.extern_link, t.quelle, t.status::text as status, t.betreff,
           t.kunde_email, t.kunde_name, t.partner_id, p.name as kunde, t.zugeordnet_durch::text as zugeordnet_durch,
           t.bearbeiter, t.schlagworte, t.eroeffnet_am::text as eroeffnet_am, t.geschlossen_am::text as geschlossen_am
    from support_tickets t left join partners p on p.id = t.partner_id
    where t.id = ${id}`
  return t ?? null
}

export interface Nachricht {
  id: string
  richtung: 'kunde' | 'team' | 'notiz'
  von: string | null
  von_name: string | null
  an: string[]
  cc: string[]
  text: string | null
  datum: string
  anhaenge: { dateiname: string; mime: string | null; groesse: number | null }[]
  bewertung: string | null
  bewertung_text: string | null
}

export async function nachrichtenLaden(ticketId: string): Promise<Nachricht[]> {
  return sql<Nachricht[]>`
    select id, richtung, von, von_name, an, cc, text, datum::text as datum, anhaenge, bewertung, bewertung_text
    from support_nachrichten where ticket_id = ${ticketId}
    order by datum, created_at`
}

export interface KundenVorschlag {
  partner_id: string
  name: string
  grund: string
}

/**
 * Vorschläge für die Zuordnung eines noch nicht zugeordneten Tickets — ein
 * Mensch bestätigt mit einem Klick. Quellen: die Absenderadresse (wenn sie
 * auf mehrere Kunden zeigt, sonst hätte die Regel schon zugeordnet) und
 * Bestellnummern in Betreff und Kundenmails.
 */
export async function kundenVorschlaege(t: Pick<Ticket, 'id' | 'kunde_email' | 'betreff'>): Promise<KundenVorschlag[]> {
  const email = t.kunde_email?.trim().toLowerCase() ?? ''
  const texte = await sql<{ text: string | null }[]>`
    select text from support_nachrichten where ticket_id = ${t.id} and richtung = 'kunde' order by datum limit 5`
  const nummern = belegnummernIm([t.betreff ?? '', ...texte.map((x) => x.text ?? '')].join('\n'))
  return sql<KundenVorschlag[]>`
    select distinct on (partner_id) partner_id, name, grund from (
      select coalesce(p.parent_id, p.id) as partner_id, coalesce(h.name, p.name) as name,
             'gleiche E-Mail-Adresse' as grund, 1 as rang
        from partners p left join partners h on h.id = p.parent_id
        where ${email} <> '' and lower(p.email) = ${email} and p.active
      union all
      select coalesce(p.parent_id, p.id), coalesce(h.name, p.name), 'Lieferadresse einer Bestellung', 2
        from sales_orders so join partners p on p.id = so.partner_id left join partners h on h.id = p.parent_id
        where ${email} <> '' and lower(so.ship_email) = ${email}
      union all
      select coalesce(p.parent_id, p.id), coalesce(h.name, p.name),
             'Bestellung ' || coalesce(so.shopify_order_name, so.number) || ' im Text', 3
        from sales_orders so join partners p on p.id = so.partner_id left join partners h on h.id = p.parent_id
        where so.shopify_order_name = any(${nummern}::text[]) or so.number = any(${nummern}::text[])
    ) k
    order by partner_id, rang
    limit 6`
}
