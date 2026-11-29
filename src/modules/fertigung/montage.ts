import { sql } from '@/db/client'
import {
  type MontageEinstellung,
  type MontageKnoten,
  type MontageZeile,
  MONTAGE_STANDARD,
  mitGehaeuse,
  montageBaum,
  montageBuendel,
} from './montage-logik.ts'

/**
 * Montage-Übersicht (0141): liest die offenen Fertigungsaufträge und baut
 * daraus den Baum. Wahrheit ist der Belegstatus — gezählt wird, was in
 * bestätigten oder laufenden Aufträgen noch nicht fertig gemeldet ist.
 */
export interface MontageStand {
  stand: string
  gesamt: number
  /** Heute fertig gemeldet (Stück), Ortszeit Berlin. */
  fertigHeute: number
  /** Offene Fertigungsaufträge, die in die Zahl eingehen. */
  auftraege: number
  /**
   * Stück in Aufträgen, deren Bestellung im Shop angehalten ist (2026-11-29) —
   * sie werden nicht gebaut und zählen nicht mit, stehen aber als Zahl dabei.
   */
  angehalten: number
  knoten: MontageKnoten[]
  buendel: { schluessel: string; pfad: string[]; offen: number }[]
  einstellung: MontageEinstellung
  /** Alle Attributnamen der offenen Aufträge — Vorschlag für die Einstellung. */
  attributeBekannt: string[]
  /**
   * Die Zeilen hinter dem Baum (je Variante): das Brett filtert und gruppiert
   * daraus selbst, wenn oben ein Filter gewählt ist (2026-11-29).
   */
  zeilen: MontageZeile[]
}

export async function montageEinstellung(): Promise<MontageEinstellung> {
  const [row] = await sql<{ value: { name_teile?: unknown; attribute?: unknown } | null }[]>`
    select value from settings where key = 'montage'`
  const liste = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])
  if (!row?.value) return MONTAGE_STANDARD
  return { nameTeile: liste(row.value.name_teile), attribute: liste(row.value.attribute) }
}

export async function montageStand(): Promise<MontageStand> {
  const [einstellung, zeilen, [kopf]] = await Promise.all([
    montageEinstellung(),
    sql<{ produkt: string; werte: Record<string, string> | null; offen: number; auftraege: number; gehaeuse: string | null }[]>`
      with o as (
        select pt.name as produkt, pv.id as variant_id,
               sum(greatest(mo.qty_to_produce - mo.qty_produced, 0))::float as offen,
               count(*) filter (where mo.qty_to_produce > mo.qty_produced)::int as auftraege,
               (array_agg(mo.id order by mo.created_at))[1] as mo_id
        from manufacturing_orders mo
        join product_variants pv on pv.id = mo.variant_id
        join product_templates pt on pt.id = pv.template_id
        left join sales_orders so on so.id = mo.sales_order_id
        where mo.state in ('confirmed', 'progress')
          -- Im Shop angehalten: wird nicht gebaut, zählt nicht mit.
          and not (coalesce(so.shopify_halt, false) and so.state <> 'cancel')
        group by pt.name, pv.id
        having sum(greatest(mo.qty_to_produce - mo.qty_produced, 0)) > 0
      )
      select o.produkt, o.offen, o.auftraege,
             (select jsonb_object_agg(a.name, av.name)
                from product_variant_attribute_values pvav
                join product_template_attribute_values ptav on ptav.id = pvav.ptav_id
                join product_template_attribute_lines al on al.id = ptav.line_id
                join product_attributes a on a.id = al.attribute_id
                join product_attribute_values av on av.id = ptav.value_id
               where pvav.variant_id = o.variant_id) as werte,
             -- Case-Farbe (2026-11-29): das Gehäuse-Teil aus dem Komponentenverbrauch eines
             -- Auftrags der Variante — dieselbe Regel wie auf dem Fertigungszettel.
             (select kt.name
                from stock_moves m
                join product_variants kv on kv.id = m.variant_id
                join product_templates kt on kt.id = kv.template_id
               where m.production_id = o.mo_id and m.reference = 'Komponentenverbrauch' and m.state <> 'cancel'
                 and (kv.sku like 'CS-%' or kt.name ~* '\\m(case|gehäuse|gehaeuse)\\M')
               order by m.created_at limit 1) as gehaeuse
      from o`,
    sql<{ auftraege: number; fertig_heute: number; angehalten: number }[]>`
      select (select count(*)::int from manufacturing_orders mo
               left join sales_orders so on so.id = mo.sales_order_id
               where mo.state in ('confirmed', 'progress') and mo.qty_to_produce > mo.qty_produced
                 and not (coalesce(so.shopify_halt, false) and so.state <> 'cancel')) as auftraege,
             (select coalesce(sum(greatest(mo.qty_to_produce - mo.qty_produced, 0)), 0)::float
                from manufacturing_orders mo join sales_orders so on so.id = mo.sales_order_id
               where mo.state in ('confirmed', 'progress') and so.shopify_halt and so.state <> 'cancel') as angehalten,
             (select coalesce(sum(qty_produced), 0)::float from manufacturing_orders
               where state = 'done'
                 and (date_done at time zone 'Europe/Berlin')::date = (now() at time zone 'Europe/Berlin')::date) as fertig_heute`,
  ])
  const daten: MontageZeile[] = zeilen.map((z) =>
    mitGehaeuse({ produkt: z.produkt, werte: z.werte ?? {}, offen: Number(z.offen), auftraege: Number(z.auftraege) }, z.gehaeuse))
  const { gesamt, knoten } = montageBaum(daten, einstellung)
  return {
    stand: new Date().toISOString(),
    gesamt,
    fertigHeute: Number(kopf?.fertig_heute ?? 0),
    auftraege: kopf?.auftraege ?? 0,
    angehalten: Number(kopf?.angehalten ?? 0),
    knoten,
    buendel: montageBuendel(knoten),
    einstellung,
    attributeBekannt: [...new Set(daten.flatMap((z) => Object.keys(z.werte)))].sort((a, b) => a.localeCompare(b, 'de')),
    zeilen: daten,
  }
}
