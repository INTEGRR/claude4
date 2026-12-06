import 'server-only'
import { sql } from '@/db/client'
import { bedingungen, ordnung } from '@/modules/listen/sql'
import { sqlTag } from '@/modules/listen/sql-laden'
import type { FilterZustand } from '@/modules/listen/zustand'
import type { Seite } from '@/modules/shared/seiten'
import { FERTIGUNG_AUFTRAEGE } from './auftraege-definition'

/**
 * Auftragsliste /fertigung mit der Filterleiste (Schritt 3, Entscheidungslog
 * 2026-12-06): dieselben Spalten wie bisher, gefiltert und sortiert in der
 * Datenbank VOR limit/offset (Zähler `count(*) over ()` = Treffer).
 */
export interface FertigungZeile {
  id: string
  number: string
  product: string
  qty_to_produce: number
  qty_produced: number
  state: string
  scheduled_date: string
  sales_order_number: string | null
  sales_order_id: string | null
  template_id: string
  lieferung_id: string | null
  lieferung_number: string | null
  missing: number
  auflage: string | null
  halt: string | null
  gesamt: number
}

export async function fertigungAuftraege(zustand: FilterZustand, seite: Pick<Seite, 'limit' | 'offset'>): Promise<FertigungZeile[]> {
  const t = sqlTag
  return sql<FertigungZeile[]>`
    select count(*) over ()::int as gesamt, mo.id, mo.number, variant_display_name(mo.variant_id) as product,
           auflage_nummern_fertigung(mo.id) as auflage,
           case when so.shopify_halt and so.state <> 'cancel'
                then coalesce(nullif(concat_ws(': ', so.shopify_halt_grund, so.shopify_halt_notiz), ''), 'ohne Angabe') end as halt,
           mo.qty_to_produce, mo.qty_produced, mo.state, mo.scheduled_date,
           so.number as sales_order_number, so.id as sales_order_id,
           pv.template_id, lf.id as lieferung_id, lf.number as lieferung_number,
           (select count(*) from stock_moves m
             where m.production_id = mo.id and m.state not in ('done','cancel')
               and m.reserved_qty < m.qty)::int as missing
    from ${FERTIGUNG_AUFTRAEGE.von(t)}
    left join lateral (
      select sp.id, sp.number
      from stock_pickings sp
      join operation_types ot on ot.id = sp.operation_type_id and ot.kind = 'delivery'
      where sp.origin_model = 'sales_order' and sp.origin_id = so.id
      order by (sp.state in ('done', 'cancel')), sp.scheduled_date desc
      limit 1
    ) lf on true
    where ${bedingungen(t, FERTIGUNG_AUFTRAEGE, zustand)}
    order by ${ordnung(t, FERTIGUNG_AUFTRAEGE, zustand)}
    limit ${seite.limit} offset ${seite.offset}`
}

/** Treffer unter dem Filter — für eine Seite hinter dem Ende (dort liefert `count(*) over ()` nichts). */
export async function fertigungTreffer(zustand: FilterZustand): Promise<number> {
  const t = sqlTag
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from ${FERTIGUNG_AUFTRAEGE.von(t)} where ${bedingungen(t, FERTIGUNG_AUFTRAEGE, zustand)}`
  return Number(n)
}
