import 'server-only'
import { sql } from '@/db/client'
import { productForCountry, zoneForCountry } from './dhl-codes'
import {
  type Kartonage,
  type RegelKontext,
  type Regelergebnis,
  type Versandregel,
  type Zone,
  wendeRegelnAn,
} from './regeln-logik'

/** Gepflegte Verpackungen samt Leergewicht aus dem verknüpften Produkt. */
export async function ladeKartonagen(): Promise<Kartonage[]> {
  const rows = await sql<
    {
      id: string
      name: string
      capacity: number
      max_content_g: number
      kleinpaket: boolean
      tare_g: number
    }[]
  >`
    select p.id, p.name, p.capacity, p.max_content_g, p.kleinpaket,
           coalesce(pt.weight_g, 0) as tare_g
    from packagings p
    join product_variants pv on pv.id = p.variant_id
    join product_templates pt on pt.id = pv.template_id
    where p.active
    order by p.sequence, p.capacity`

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    capacity: Number(r.capacity),
    maxContentG: Number(r.max_content_g),
    kleinpaket: r.kleinpaket,
    tareG: Number(r.tare_g),
  }))
}

/** Aktive Regeln in Auswertungsreihenfolge. */
export async function ladeRegeln(): Promise<Versandregel[]> {
  const rows = await sql<
    {
      id: string
      name: string
      min_weight_g: number | null
      max_weight_g: number | null
      zone: Zone | null
      skus: string[] | null
      sku_scope: 'any' | 'all'
      require_kleinpaket_fit: boolean
      dhl_product: string | null
      billing_number: string | null
      insurance_from_value: number | null
    }[]
  >`
    select id, name, min_weight_g, max_weight_g, zone, skus, sku_scope,
           require_kleinpaket_fit, dhl_product, billing_number, insurance_from_value
    from shipping_rules
    where active
    order by sequence, name`

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    minWeightG: r.min_weight_g === null ? null : Number(r.min_weight_g),
    maxWeightG: r.max_weight_g === null ? null : Number(r.max_weight_g),
    zone: r.zone,
    skus: r.skus,
    skuScope: r.sku_scope,
    requireKleinpaketFit: r.require_kleinpaket_fit,
    dhlProduct: r.dhl_product,
    billingNumber: r.billing_number,
    insuranceFromValue: r.insurance_from_value === null ? null : Number(r.insurance_from_value),
  }))
}

export interface Versandvorschlag extends Regelergebnis {
  weightG: number
  zone: Zone
  orderValue: number
  /** Zahl der Auftragspositionen (für den Einzelposition-Filter). */
  positionen: number
  skus: string[]
}

/**
 * Regel-Kontext und -Ergebnis für eine Menge Lieferungen — eine Abfrage für
 * die Zeilen, eine für Land und Auftragswert, Auswertung im Speicher.
 */
export async function vorschlaegeFuerPickings(
  pickingIds: string[],
): Promise<Map<string, Versandvorschlag>> {
  const ergebnis = new Map<string, Versandvorschlag>()
  if (pickingIds.length === 0) return ergebnis

  const [regeln, kartonagen] = await Promise.all([ladeRegeln(), ladeKartonagen()])

  const zeilen = await sql<
    {
      picking_id: string
      sku: string | null
      qty: number
      weight_g: number
      kleinpaket: boolean
      platzbedarf: number
    }[]
  >`
    select m.picking_id, pv.sku, sum(m.qty)::float as qty,
           coalesce(sum(m.qty * pt.weight_g), 0)::int as weight_g,
           pt.kleinpaket, pt.platzbedarf
    from stock_moves m
    join product_variants pv on pv.id = m.variant_id
    join product_templates pt on pt.id = pv.template_id
    where m.picking_id = any(${pickingIds}) and m.state <> 'cancel'
    group by m.picking_id, pv.sku, pt.kleinpaket, pt.platzbedarf`

  const koepfe = await sql<
    { id: string; country: string | null; order_value: number }[]
  >`
    select p.id,
           coalesce(so.ship_country_code, part.country_code, 'DE') as country,
           -- sales_order_total liefert eine ZEILE (net/tax/gross) — skalar
           -- verwendet ergäbe das einen Record und coalesce bricht. Der
           -- Versicherungswert ist der Bruttowert des Auftrags.
           coalesce((select gross from sales_order_total(so.id)), 0)::float as order_value
    from stock_pickings p
    left join sales_orders so on so.id = p.origin_id and p.origin_model = 'sales_order'
    left join partners part on part.id = p.partner_id
    where p.id = any(${pickingIds})`

  // Einmal gruppieren statt je Kopf über alle Zeilen zu filtern — bei
  // 2.000 Lieferungen wäre das quadratisch (Entscheidungslog 2026-12-06).
  const zeilenJeLieferung = new Map<string, (typeof zeilen)[number][]>()
  for (const z of zeilen) {
    const liste = zeilenJeLieferung.get(z.picking_id)
    if (liste) liste.push(z)
    else zeilenJeLieferung.set(z.picking_id, [z])
  }

  for (const kopf of koepfe) {
    const meine = zeilenJeLieferung.get(kopf.id) ?? []
    const kontext: RegelKontext = {
      weightG: meine.reduce((sum, z) => sum + Number(z.weight_g), 0),
      zone: zoneForCountry(kopf.country),
      orderValue: Number(kopf.order_value),
      zeilen: meine.map((z) => ({
        sku: z.sku,
        qty: Number(z.qty),
        kleinpaket: z.kleinpaket,
        platzbedarf: Number(z.platzbedarf),
      })),
      kartonagen,
    }
    ergebnis.set(kopf.id, {
      ...wendeRegelnAn(regeln, kontext),
      weightG: kontext.weightG,
      zone: kontext.zone,
      orderValue: kontext.orderValue,
      positionen: meine.length,
      skus: meine.map((z) => z.sku ?? '').filter(Boolean),
    })
  }

  return ergebnis
}

export interface VersandbereitFilter {
  nurEinzelposition?: boolean
  sku?: string
  land?: string
  produkt?: string
}

export interface VersandbereitZeile {
  picking_id: string
  picking_number: string
  sales_order_id: string | null
  sales_order_number: string | null
  shopify_order_name: string | null
  customer_name: string | null
  ship_zip: string | null
  ship_city: string | null
  ship_country_code: string | null
  weight_g: number
  shipment_count: number
  vorschlag: Versandvorschlag | undefined
}

/**
 * Sicherheitsdeckel der Versandbereit-Liste (Entscheidungslog 2026-12-06):
 * geladen werden ALLE versandbereiten Lieferungen, gefiltert wird danach im
 * Speicher — bis zu diesem Deckel. Wird er erreicht, sagt die Karte das
 * sichtbar (nie still abgeschnitten wie früher bei 200).
 */
export const VERSANDBEREIT_DECKEL = 2000

export interface VersandbereitListe {
  /** Gefilterte Zeilen in Anzeige-Reihenfolge (Termin, dann Nummer). */
  zeilen: VersandbereitZeile[]
  /** Versandbereit insgesamt (ohne „Adresse klären") — wie der Navi-Zähler. */
  gesamt: number
  /** Der Deckel ist erreicht: es gibt mehr, als geladen wurde. */
  gekappt: boolean
}

/**
 * Versandbereite Lieferungen samt Regelvorschlag, gefiltert — dieselbe
 * Funktion speist die Packtisch-Liste und den Massendruck, damit „was ich
 * sehe" und „was gedruckt wird" nie auseinanderlaufen.
 *
 * „Adresse klären" (0158) steht in der Abfrage VOR dem Deckel — dieselbe
 * Bedingung wie der Navi-Zähler; SKU, Land, Einzelposition und Produkt
 * hängen am Regelvorschlag und laufen im Speicher (keine gespeicherten
 * Regel-Ergebnisse, die veralten könnten).
 */
export async function versandbereitListe(
  filter: VersandbereitFilter = {},
  /** Nur für Tests: kleinerer Deckel, um das Kappen ohne 2.000 Lieferungen zu prüfen. */
  deckel: number = VERSANDBEREIT_DECKEL,
): Promise<VersandbereitListe> {
  const geladen = await versandbereitGeladen(deckel)
  return { ...geladen, zeilen: geladen.zeilen.filter((r) => alterFilterPasst(r, filter)) }
}

/**
 * Alle versandbereiten Lieferungen samt Regelvorschlag, UNgefiltert (bis zum
 * Deckel) — Grundlage der alten Filter ({@link alterFilterPasst}) und der
 * Filterleiste (Entscheidungslog 2026-12-06, versandbereit-eintraege.ts).
 */
export async function versandbereitGeladen(deckel: number = VERSANDBEREIT_DECKEL): Promise<VersandbereitListe> {
  const rows = await sql<Omit<VersandbereitZeile, 'vorschlag'>[]>`
    select r.picking_id, r.picking_number, r.sales_order_id, r.sales_order_number,
           r.shopify_order_name, r.customer_name, r.ship_zip, r.ship_city,
           r.ship_country_code, r.weight_g, r.shipment_count
    from shipping_ready r
    -- Adresse klären (0158): beanstandete, nicht freigegebene Aufträge sind
    -- angehalten — sie stehen oben in „Adresse klären", nicht hier.
    where not exists (select 1 from sales_orders so where so.id = r.sales_order_id
                        and so.adresse_mangel is not null and so.adresse_freigabe_at is null)
    order by r.scheduled_date, r.picking_number
    limit ${deckel + 1}`

  const gekappt = rows.length > deckel
  const geladen = gekappt ? rows.slice(0, deckel) : rows
  let gesamt = geladen.length
  if (gekappt) {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from shipping_ready r
      where not exists (select 1 from sales_orders so where so.id = r.sales_order_id
                          and so.adresse_mangel is not null and so.adresse_freigabe_at is null)`
    gesamt = Number(n)
  }

  const vorschlaege = await vorschlaegeFuerPickings(geladen.map((r) => r.picking_id))
  const zeilen = geladen.map((r) => ({ ...r, vorschlag: vorschlaege.get(r.picking_id) }))
  return { zeilen, gesamt, gekappt }
}

/**
 * Die vier alten Filter (GET-Formular einzel/sku/land/produkt) — unverändert
 * die Bedeutung von vor der Filterleiste; der Massendruck-Rückfall und die
 * ausgeschaltete Filterleiste nutzen sie. Der Prozesstest
 * tests/prozesse/filterleiste-versand.test.ts gleicht die Filterleiste
 * dagegen ab.
 */
export function alterFilterPasst(r: VersandbereitZeile, filter: VersandbereitFilter): boolean {
  const skuFilter = (filter.sku ?? '').trim().toLowerCase()
  const land = (filter.land ?? '').trim().toUpperCase()
  const v = r.vorschlag
  if (filter.nurEinzelposition && (v?.positionen ?? 0) !== 1) return false
  if (skuFilter && !v?.skus.some((s) => s.toLowerCase().includes(skuFilter))) return false
  if (land && (r.ship_country_code ?? 'DE').toUpperCase() !== land) return false
  // Der Produktfilter vergleicht das WIRKSAME Produkt: Regelvorschlag,
  // sonst die Länder-Rückfallebene — genau das käme aufs Label.
  const wirksam = v?.product ?? productForCountry(r.ship_country_code)
  if (filter.produkt && wirksam !== filter.produkt) return false
  return true
}

/** Nur die Zeilen von {@link versandbereitListe} — für Aufrufer ohne Deckel-Hinweis. */
export async function versandbereitMitVorschlag(
  filter: VersandbereitFilter = {},
): Promise<VersandbereitZeile[]> {
  return (await versandbereitListe(filter)).zeilen
}
