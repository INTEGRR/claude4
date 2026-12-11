import 'server-only'
import { bedingungen, ordnung } from '@/modules/listen/sql'
import { type SqlLeser, sqlTag } from '@/modules/listen/sql-laden'
import type { FilterZustand } from '@/modules/listen/zustand'
import { VERKAUF_AUFTRAEGE } from './auftraege-definition'

/**
 * Auftragsliste /verkauf mit der Filterleiste (Schritt 4, Entscheidungslog
 * 2026-12-06): dieselben Spalten wie bisher, gefiltert und sortiert in der
 * Datenbank VOR limit/offset (`count(*) over ()` = Treffer).
 */
export interface VerkaufZeile {
  id: string
  number: string
  state: string
  locked: boolean
  ohne_berechnung: 'muster' | 'leihgabe' | null
  delivery_status: string
  source: string
  shopify_order_name: string | null
  partner_id: string
  partner_name: string
  order_date: string
  gross: number
  open_mos: number
  lieferungen: number
  lieferungen_offen: number
  lieferung_id: string | null
  /** Im Shop angehalten (nicht storniert): Grund/Notiz — null, wenn frei. */
  halt: string | null
  gesamt: number
}

export async function verkaufAuftraege(
  db: SqlLeser,
  zustand: FilterZustand,
  seite: { limit: number; offset: number },
  def = VERKAUF_AUFTRAEGE,
): Promise<VerkaufZeile[]> {
  const t = sqlTag
  return db<VerkaufZeile[]>`
    select count(*) over ()::int as gesamt, so.id, so.number, so.state, so.locked, so.ohne_berechnung, so.delivery_status,
           so.source, so.shopify_order_name, so.partner_id, p.name as partner_name, so.order_date,
           (select gross from sales_order_total(so.id)) as gross,
           (select count(*) from manufacturing_orders mo
             where mo.sales_order_id = so.id and mo.state not in ('done','cancel'))::int as open_mos,
           coalesce(lf.anzahl, 0) as lieferungen,
           coalesce(lf.offen, 0) as lieferungen_offen,
           lf.ziel as lieferung_id,
           -- Im Shop angehalten (0134, Entscheidungslog 2026-12-06): Grund und Notiz für die rote Marke.
           case when so.shopify_halt and so.state <> 'cancel'
                then coalesce(nullif(concat_ws(': ', so.shopify_halt_grund, so.shopify_halt_notiz), ''), 'ohne Angabe') end as halt
    from ${def.von(t)}
    left join lateral (
      select count(*)::int as anzahl,
             (count(*) filter (where sp.state not in ('done', 'cancel')))::int as offen,
             (array_agg(sp.id order by (sp.state in ('done', 'cancel')), sp.scheduled_date desc))[1] as ziel
      from stock_pickings sp
      join operation_types ot on ot.id = sp.operation_type_id and ot.kind = 'delivery'
      where sp.origin_model = 'sales_order' and sp.origin_id = so.id
    ) lf on true
    where ${bedingungen(t, def, zustand)}
    order by ${ordnung(t, def, zustand)}
    limit ${seite.limit} offset ${seite.offset}`
}
