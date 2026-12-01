import 'server-only'
import { sql, tx } from '@/db/client'
import { positionsBrutto, versandBrutto } from './import'
import { fetchOrder, shopifyConfigured } from './shopify'

/**
 * Bruttopreise für Aufträge von vor 0156 nachziehen (Entscheidungslog
 * 2026-12-01). Neue Aufträge bekommen den Bruttopreis beim Import; bei
 * älteren steht nur der gerundete Nettopreis — daraus lässt sich 9,99 €
 * nicht zurückrechnen (8,39 passt zu 9,98 und zu 9,99). Also einmal aus dem
 * Shop nachlesen, nur lesend, je Auftrag ein Abruf.
 *
 * Nachgezogen wird nur, was noch abgerechnet wird: bestätigte Shop-Aufträge
 * mit offenen Mengen, die ältesten zuerst. Läuft im Minutenlauf mit (fünf
 * je Lauf), bis nichts mehr offen ist — danach kostet der Aufruf eine Abfrage.
 */

/** Toleranz zwischen gespeichertem Netto und dem Netto aus dem Shop-Brutto — mehr heißt: falsche Zeile. */
const TOLERANZ = 0.011

export async function bruttoNachziehen(limit = 20): Promise<{ nachgezogen: number; fehler: number; offen: number }> {
  const bilanz = { nachgezogen: 0, fehler: 0, offen: 0 }
  if (!shopifyConfigured()) return bilanz

  const kandidaten = await sql<{ id: string; gid: string }[]>`
    select so.id, so.shopify_order_id as gid
    from sales_orders so
    where so.source = 'shopify' and so.shopify_order_id is not null
      and so.state = 'sale' and not so.historisch
      and not (so.zusatz ? 'brutto_0156')
      and exists (select 1 from sales_order_lines l
                  where l.order_id = so.id and l.preis_brutto is null and l.qty_delivered < l.qty)
    order by so.order_date
    limit ${limit}`

  for (const auftrag of kandidaten) {
    try {
      const order = await fetchOrder(auftrag.gid)
      if (!order) {
        await sql`update sales_orders set zusatz = zusatz || '{"brutto_0156": "nicht im Shop"}'::jsonb where id = ${auftrag.id}`
        continue
      }
      await tx(async (t) => {
        for (const item of order.lineItems.nodes) {
          const brutto = positionsBrutto(item, order.taxesIncluded)
          if (brutto.stueckBrutto === null) continue
          const gid = item.variant?.id ?? null
          const sku = item.sku ?? null
          // Dieselbe Reihenfolge wie beim Import: Verknüpfung, aufgelöster Klärfall der Bestellung, Artikelnummer.
          const [variante] = await t<{ id: string | null }[]>`
            select coalesce(
              (select pv.id from product_variants pv where ${gid}::text is not null and pv.shopify_variant_id = ${gid} limit 1),
              (select u.resolved_variant from shopify_unmatched_lines u
                where u.shopify_order_id = ${order.id} and u.resolved_variant is not null
                  and ((${gid}::text is not null and u.variant_gid = ${gid}) or (${sku}::text is not null and u.sku = ${sku}))
                limit 1),
              (select pv.id from product_variants pv where ${sku}::text is not null and pv.sku = ${sku} limit 1)
            ) as id`
          if (!variante?.id) continue
          // Nur setzen, wenn Brutto und gespeichertes Netto zusammenpassen — sonst ist es nicht diese Zeile.
          await t`
            update sales_order_lines l
            set preis_brutto = ${brutto.stueckBrutto}, listenpreis_brutto = ${brutto.listenBrutto}
            where l.order_id = ${auftrag.id} and l.variant_id = ${variante.id} and l.preis_brutto is null
              and abs(round(${brutto.stueckBrutto}::numeric / (1 + l.tax_rate / 100.0), 2) - l.price_unit) <= ${TOLERANZ}`
        }
        const versand = versandBrutto(order)
        await t`
          update sales_orders
          set versand_brutto = case
                when ${versand}::numeric is not null
                     and abs(round(${versand}::numeric / 1.19, 2) - versandkosten) <= ${TOLERANZ} then ${versand}::numeric
                else versand_brutto end,
              zusatz = zusatz || '{"brutto_0156": true}'::jsonb
          where id = ${auftrag.id}`
      })
      bilanz.nachgezogen++
    } catch {
      // Shop nicht erreichbar oder Auftrag gesperrt: der nächste Lauf versucht es wieder.
      bilanz.fehler++
    }
  }

  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from sales_orders so
    where so.source = 'shopify' and so.shopify_order_id is not null and so.state = 'sale' and not so.historisch
      and not (so.zusatz ? 'brutto_0156')
      and exists (select 1 from sales_order_lines l
                  where l.order_id = so.id and l.preis_brutto is null and l.qty_delivered < l.qty)`
  bilanz.offen = n
  return bilanz
}
