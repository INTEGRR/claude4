import 'server-only'
import { sql } from '@/db/client'
import { lieferland, productForCountry, zoneForCountry } from './dhl-codes'
import type { VersandbereitZeile } from './regeln'
import type { KommissionierStand, VersandbereitEintrag, VersandbereitPosition } from './versandbereit-definition'

/**
 * Zeilen der Filterleiste „Versandbereit" (Entscheidungslog 2026-12-06):
 * die geladenen Lieferungen (versandbereitGeladen) angereichert um
 * Positionen, Lieferland nach der Label-Formel, Empfänger, Dringend und
 * Kommissionier-Stand — zwei Abfragen über alle Zeilen, nicht je Zeile.
 */
export type VersandbereitAnzeige = VersandbereitEintrag & { zeile: VersandbereitZeile }

/** „Artikel (Layout: ISO-DE)" → „Layout: ISO-DE"; ohne Merkmale leer. */
function merkmale(artikel: string, anzeige: string | null): string {
  if (!anzeige) return ''
  if (anzeige.startsWith(`${artikel} (`) && anzeige.endsWith(')')) return anzeige.slice(artikel.length + 2, -1)
  return anzeige === artikel ? '' : anzeige
}

export async function versandbereitEintraege(zeilen: VersandbereitZeile[]): Promise<VersandbereitAnzeige[]> {
  const ids = zeilen.map((z) => z.picking_id)
  if (ids.length === 0) return []
  const koepfe = await sql<
    {
      id: string
      ship_country_code: string | null
      partner_country: string | null
      ship_name: string | null
      ship_company: string | null
      dringend: boolean
      kommissioniert: boolean
      gesammelt: number
      termin: string | null
    }[]
  >`
    select p.id, so.ship_country_code, part.country_code as partner_country,
           so.ship_name, so.ship_company, (p.priority = '1') as dringend,
           (p.kommissioniert_am is not null) as kommissioniert,
           (select coalesce(sum(m.qty_kommissioniert), 0)::float from stock_moves m
             where m.picking_id = p.id and m.state <> 'cancel') as gesammelt,
           p.scheduled_date::text as termin
    from stock_pickings p
    left join sales_orders so on so.id = p.origin_id and p.origin_model = 'sales_order'
    left join partners part on part.id = p.partner_id
    where p.id = any(${ids}::uuid[])`
  const positionen = await sql<
    {
      picking_id: string
      variante: string
      artikel: string
      artikel_name: string
      anzeige: string | null
      sku: string | null
      menge: number
    }[]
  >`
    select m.picking_id, m.variant_id as variante, pv.template_id as artikel,
           pt.name as artikel_name, variant_display_name(pv.id) as anzeige, pv.sku,
           sum(m.qty)::float as menge
    from stock_moves m
    join product_variants pv on pv.id = m.variant_id
    join product_templates pt on pt.id = pv.template_id
    where m.picking_id = any(${ids}::uuid[]) and m.state <> 'cancel'
    group by m.picking_id, m.variant_id, pv.template_id, pt.name, pv.sku, pv.id
    order by pt.name, pv.sku nulls last`

  const kopfJe = new Map(koepfe.map((k) => [k.id, k]))
  const posJe = new Map<string, VersandbereitPosition[]>()
  for (const p of positionen) {
    const liste = posJe.get(p.picking_id) ?? []
    liste.push({
      variante: p.variante,
      artikel: p.artikel,
      artikelName: p.artikel_name,
      varianteName: merkmale(p.artikel_name, p.anzeige),
      sku: p.sku,
      menge: Number(p.menge),
    })
    posJe.set(p.picking_id, liste)
  }

  return zeilen.map((z) => {
    const k = kopfJe.get(z.picking_id)
    const v = z.vorschlag
    // Dieselbe Länderformel wie das Label — auch für die Rückfallebene.
    const land = lieferland(k?.ship_country_code ?? z.ship_country_code, k?.partner_country)
    const pos = posJe.get(z.picking_id) ?? []
    const stand: KommissionierStand = k?.kommissioniert ? 'kommissioniert' : (k?.gesammelt ?? 0) > 0 ? 'teilweise' : 'offen'
    return {
      zeile: z,
      id: z.picking_id,
      lieferung: z.picking_number,
      auftrag: z.sales_order_number,
      shopNummer: z.shopify_order_name,
      kunde: z.customer_name,
      empfaenger: k?.ship_name ?? null,
      firma: k?.ship_company ?? null,
      plz: z.ship_zip,
      ort: z.ship_city,
      land,
      zone: zoneForCountry(land),
      methode: v?.product ?? productForCountry(land),
      versandgewichtG: v?.versandgewichtG ?? Number(z.weight_g),
      positionen: pos,
      stueck: pos.reduce((s, p) => s + p.menge, 0),
      label: Number(z.shipment_count) > 0,
      kommissionierung: stand,
      kartonage: v?.kartonage ? { id: v.kartonage.id, name: v.kartonage.name } : null,
      dringend: Boolean(k?.dringend),
      termin: k?.termin ?? null,
    }
  })
}

export interface ProduktBaumArtikel {
  id: string
  name: string
  /** Aktive Varianten — Nenner von „3 von 6 Varianten". */
  variantenAktiv: number
  varianten: { id: string; name: string; sku: string | null; aktiv: boolean }[]
}

/**
 * Artikel und Varianten für den Produktbaum: die Artikel der geladenen
 * Lieferungen und alles Gewählte (auch archivierte Varianten, solange sie
 * gewählt sind oder in einer Lieferung stecken).
 */
export async function produktBaum(
  artikelIds: string[],
  variantenIds: string[],
  /** Varianten in den geladenen Lieferungen — archivierte bleiben so wählbar. */
  inLieferungen: ReadonlySet<string> = new Set(),
): Promise<ProduktBaumArtikel[]> {
  if (artikelIds.length === 0 && variantenIds.length === 0) return []
  const rows = await sql<
    { id: string; template_id: string; artikel: string; anzeige: string | null; sku: string | null; active: boolean }[]
  >`
    select pv.id, pv.template_id, pt.name as artikel, variant_display_name(pv.id) as anzeige,
           pv.sku, pv.active
    from product_variants pv
    join product_templates pt on pt.id = pv.template_id
    where pv.template_id = any(${artikelIds}::uuid[])
       or pv.template_id in (select template_id from product_variants where id = any(${variantenIds}::uuid[]))
    order by pt.name, pv.sku nulls last, pv.id`
  const je = new Map<string, ProduktBaumArtikel>()
  const gewaehlt = new Set(variantenIds)
  for (const r of rows) {
    const a = je.get(r.template_id) ?? { id: r.template_id, name: r.artikel, variantenAktiv: 0, varianten: [] }
    if (r.active) a.variantenAktiv++
    if (r.active || gewaehlt.has(r.id) || inLieferungen.has(r.id)) {
      a.varianten.push({ id: r.id, name: merkmale(r.artikel, r.anzeige) || 'Standard', sku: r.sku, aktiv: r.active })
    }
    je.set(r.template_id, a)
  }
  return [...je.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))
}
