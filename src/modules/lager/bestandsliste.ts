import 'server-only'
import { bedingungen, ordnung } from '@/modules/listen/sql'
import { type SqlLeser, sqlTag } from '@/modules/listen/sql-laden'
import type { FilterZustand } from '@/modules/listen/zustand'
import { LAGER_BESTAND } from './bestand-definition'

/**
 * Bestandsliste /lager/bestand mit der Filterleiste (Schritt 4,
 * Entscheidungslog 2026-12-06): dieselben Spalten wie bisher (die Mengen
 * nur für die Zeilen der Seite), gefiltert und sortiert in der Datenbank
 * VOR limit/offset (`count(*) over ()` = Treffer).
 */
export interface BestandZeile {
  id: string
  product: string
  sku: string | null
  uom: string
  on_hand: number
  free: number
  incoming: number
  outgoing: number
  forecasted: number
  gesamt: number
}

export async function lagerBestand(db: SqlLeser, zustand: FilterZustand, seite: { limit: number; offset: number }): Promise<BestandZeile[]> {
  const t = sqlTag
  // Erst die Seite (Filter und Sortierung), dann die fünf Mengen nur für ihre Zeilen.
  return db<BestandZeile[]>`
    select s.gesamt, s.id, s.product, s.sku, s.uom,
           on_hand_qty(s.id) as on_hand, free_to_use(s.id) as free,
           incoming_qty(s.id) as incoming, outgoing_qty(s.id) as outgoing, forecasted_qty(s.id) as forecasted
    from (
      select count(*) over ()::int as gesamt, pv.id, coalesce(pv.display_name, pt.name) as product, pv.sku, u.name as uom,
             row_number() over (order by ${ordnung(t, LAGER_BESTAND, zustand)}) as rang
      from ${LAGER_BESTAND.von(t)}
      where ${bedingungen(t, LAGER_BESTAND, zustand)}
      order by ${ordnung(t, LAGER_BESTAND, zustand)}
      limit ${seite.limit} offset ${seite.offset}
    ) s
    order by s.rang`
}
