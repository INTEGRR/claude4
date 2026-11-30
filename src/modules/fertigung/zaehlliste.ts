import { sql } from '@/db/client'
import { type ZaehlAuftrag, type Zaehlliste, zaehlliste } from './zaehlliste-logik.ts'

/**
 * Montage-Zählliste (Entscheidungslog 2026-11-30): liest dieselben offenen
 * Fertigungsaufträge wie die Montage-Übersicht (bestätigt oder in Arbeit,
 * noch nicht fertig gemeldet, nicht im Shop angehalten) — je Auftrag mit den
 * Teilen aus seinem Komponentenverbrauch. Nur lesend.
 */
export interface ZaehllisteStand extends Zaehlliste {
  stand: string
  /** Offene Fertigungsaufträge, die in die Listen eingehen. */
  auftraege: number
  /** Stück in Aufträgen, deren Bestellung im Shop angehalten ist — nicht enthalten. */
  angehalten: number
}

export async function montageZaehlliste(): Promise<ZaehllisteStand> {
  const [zeilen, [kopf]] = await Promise.all([
    sql<{ offen: number; werte: Record<string, string> | null; teile: { name: string; sku: string | null }[] | null }[]>`
      select greatest(mo.qty_to_produce - mo.qty_produced, 0)::float as offen,
             (select jsonb_object_agg(a.name, av.name)
                from product_variant_attribute_values pvav
                join product_template_attribute_values ptav on ptav.id = pvav.ptav_id
                join product_template_attribute_lines al on al.id = ptav.line_id
                join product_attributes a on a.id = al.attribute_id
                join product_attribute_values av on av.id = ptav.value_id
               where pvav.variant_id = mo.variant_id) as werte,
             (select jsonb_agg(distinct jsonb_build_object(
                       'name', coalesce(nullif(kv.display_name, ''), kt.name),
                       'sku', nullif(kv.sku, '')))
                from stock_moves m
                join product_variants kv on kv.id = m.variant_id
                join product_templates kt on kt.id = kv.template_id
               where m.production_id = mo.id and m.reference = 'Komponentenverbrauch' and m.state <> 'cancel') as teile
      from manufacturing_orders mo
      left join sales_orders so on so.id = mo.sales_order_id
      where mo.state in ('confirmed', 'progress') and mo.qty_to_produce > mo.qty_produced
        -- Im Shop angehalten: wird nicht gebaut, zählt nicht mit (wie in der Montage-Übersicht).
        and not (coalesce(so.shopify_halt, false) and so.state <> 'cancel')`,
    sql<{ angehalten: number }[]>`
      select coalesce(sum(greatest(mo.qty_to_produce - mo.qty_produced, 0)), 0)::float as angehalten
      from manufacturing_orders mo join sales_orders so on so.id = mo.sales_order_id
      where mo.state in ('confirmed', 'progress') and so.shopify_halt and so.state <> 'cancel'`,
  ])
  const auftraege: ZaehlAuftrag[] = zeilen.map((z) => ({ offen: Number(z.offen), werte: z.werte ?? {}, teile: z.teile ?? [] }))
  return {
    ...zaehlliste(auftraege),
    stand: new Date().toISOString(),
    auftraege: auftraege.length,
    angehalten: Number(kopf?.angehalten ?? 0),
  }
}
