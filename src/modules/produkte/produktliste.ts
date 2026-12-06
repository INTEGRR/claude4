import 'server-only'
import { bedingungen, ordnung, type SqlKontext, type SqlListe } from '@/modules/listen/sql'
import { type SqlLeser, sqlTag } from '@/modules/listen/sql-laden'
import type { FilterZustand } from '@/modules/listen/zustand'
import { PRODUKTE } from './produkte-definition'

/**
 * Produktliste /produkte mit der Filterleiste (Schritt 4, Entscheidungslog
 * 2026-12-06): dieselben Spalten wie bisher, gefiltert und sortiert in der
 * Datenbank VOR limit/offset (`count(*) over ()` = Treffer). Die Schilder
 * „Aktive / Archivierte" kommen als Kontext (`umschalter.archiv`).
 */
export interface ProduktZeile {
  id: string
  name: string
  uom: string
  list_price: number
  variants: number
  on_hand: number
  has_bom: boolean
  route_manufacture: boolean
  route_buy: boolean
  projekt: string | null
  auflage: string | null
  gesamt: number
}

export async function produktListe(
  db: SqlLeser,
  zustand: FilterZustand,
  seite: { limit: number; offset: number },
  kontext: SqlKontext = {},
  def: SqlListe = PRODUKTE,
): Promise<ProduktZeile[]> {
  const t = sqlTag
  const archiv = kontext.umschalter?.archiv === '1'
  return db<ProduktZeile[]>`
    select s.*,
           (select count(*) from product_variants pv where pv.template_id = s.id and (pv.active or ${archiv}))::int as variants,
           coalesce((select sum(on_hand_qty(pv.id)) from product_variants pv
                      where pv.template_id = s.id and (pv.active or ${archiv})), 0) as on_hand,
           exists (select 1 from boms b where b.template_id = s.id and b.active) as has_bom,
           (select a.name || ' ' || a.von || '–' || a.bis from auflagen a where a.id = s.auflage_id) as auflage
    from (
      select count(*) over ()::int as gesamt, pt.id, pt.name, u.name as uom, pt.list_price,
             pt.route_manufacture, pt.route_buy, pt.projekt, pt.auflage_id,
             row_number() over (order by ${ordnung(t, def, zustand)}) as rang
      from ${def.von(t)}
      where ${bedingungen(t, def, zustand, { kontext })}
      order by ${ordnung(t, def, zustand)}
      limit ${seite.limit} offset ${seite.offset}
    ) s
    order by s.rang`
}
