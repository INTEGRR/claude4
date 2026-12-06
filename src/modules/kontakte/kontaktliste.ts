import 'server-only'
import { bedingungen, ordnung, type SqlKontext } from '@/modules/listen/sql'
import { type SqlLeser, sqlTag } from '@/modules/listen/sql-laden'
import type { FilterZustand } from '@/modules/listen/zustand'
import { KONTAKTE } from './kontakte-definition'

/**
 * Kontaktliste /kontakte mit der Filterleiste (Schritt 4, Entscheidungslog
 * 2026-12-06): dieselben Spalten wie bisher (die Belege nur für die Zeilen
 * der Seite), gefiltert und sortiert in der Datenbank VOR limit/offset.
 * Der Umschalter „Alle inkl. Adressen" kommt als Kontext (`umschalter.adressen`).
 */
export interface KontaktZeile {
  id: string
  name: string
  is_customer: boolean
  is_vendor: boolean
  email: string | null
  city: string | null
  country_code: string
  orders: number
  partner_type: string
  eltern: string | null
  gesamt: number
}

export async function kontaktListe(
  db: SqlLeser,
  zustand: FilterZustand,
  seite: { limit: number; offset: number },
  kontext: SqlKontext = {},
): Promise<KontaktZeile[]> {
  const t = sqlTag
  return db<KontaktZeile[]>`
    select s.*,
           ((select count(*) from sales_orders so where so.partner_id = s.id)
            + (select count(*) from purchase_orders po where po.vendor_id = s.id))::int as orders
    from (
      select count(*) over ()::int as gesamt, p.id, p.name, p.is_customer, p.is_vendor, p.email, p.city, p.country_code,
             p.partner_type, eltern.name as eltern,
             row_number() over (order by ${ordnung(t, KONTAKTE, zustand)}) as rang
      from ${KONTAKTE.von(t)}
      where ${bedingungen(t, KONTAKTE, zustand, { kontext })}
      order by ${ordnung(t, KONTAKTE, zustand)}
      limit ${seite.limit} offset ${seite.offset}
    ) s
    order by s.rang`
}
