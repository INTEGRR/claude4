import 'server-only'
import { bedingungen, ordnung, type SqlKontext } from '@/modules/listen/sql'
import { type SqlLeser, sqlTag } from '@/modules/listen/sql-laden'
import type { FilterZustand } from '@/modules/listen/zustand'
import { LAGER_TRANSFERS } from './transfers-definition'

/**
 * Transferliste /lager mit der Filterleiste (Schritt 4, Entscheidungslog
 * 2026-12-06): dieselben Spalten wie bisher, gefiltert und sortiert in der
 * Datenbank VOR limit/offset (`count(*) over ()` = Treffer). Der Umschalter
 * „nur offene / alle Zustände" kommt als Kontext (`umschalter.offen`).
 */
export interface TransferZeile {
  id: string
  number: string
  kind: string
  type_name: string
  state: string
  partner: string | null
  partner_id: string | null
  origin_model: string | null
  origin_id: string | null
  origin_label: string | null
  scheduled_date: string
  lines: number
  /** Offene Lieferung zu einem im Shop angehaltenen Auftrag: Grund/Notiz — null, wenn frei. */
  halt: string | null
  gesamt: number
}

export async function lagerTransfers(
  db: SqlLeser,
  zustand: FilterZustand,
  seite: { limit: number; offset: number },
  kontext: SqlKontext = {},
): Promise<TransferZeile[]> {
  const t = sqlTag
  return db<TransferZeile[]>`
    select count(*) over ()::int as gesamt, p.id, p.number, ot.kind, ot.name as type_name, p.state,
           part.name as partner, p.partner_id, p.origin_model, p.origin_id, p.origin_label,
           p.scheduled_date,
           -- Im Shop angehalten (0134, Entscheidungslog 2026-12-06): offene Lieferung zu angehaltenem,
           -- nicht storniertem Auftrag — Grund und Notiz für die rote Marke.
           (select coalesce(nullif(concat_ws(': ', hso.shopify_halt_grund, hso.shopify_halt_notiz), ''), 'ohne Angabe')
              from sales_orders hso
             where p.origin_model = 'sales_order' and hso.id = p.origin_id
               and hso.shopify_halt and hso.state <> 'cancel'
               and ot.kind = 'delivery' and p.state not in ('done', 'cancel')) as halt,
           (select count(*) from stock_moves m where m.picking_id = p.id)::int as lines
    from ${LAGER_TRANSFERS.von(t)}
    where ${bedingungen(t, LAGER_TRANSFERS, zustand, { kontext })}
    order by ${ordnung(t, LAGER_TRANSFERS, zustand)}
    limit ${seite.limit} offset ${seite.offset}`
}
