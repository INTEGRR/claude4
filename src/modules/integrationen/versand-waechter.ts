import 'server-only'
import { sql } from '@/db/client'
import { einreihen } from './benachrichtigungen'
import { fetchOrderHalt, shopifyConfigured } from './shopify'
import { shopifyModus } from './shopify-modus'
import { type WaechterSendung, pruefErgebnis, waechterText } from './versand-waechter-logik'

/**
 * Versand-Wächter (0155, Entscheidungslog 2026-12-01): unabhängige
 * Gegenprobe zur Versandmeldung. Was in KRNL ausgebucht und gelabelt ist,
 * muss im Shop als versendet stehen — 15 Minuten nach dem Ausbuchen fragt
 * der Wächter den Shop und meldet sich per Benachrichtigung, wenn nicht.
 *
 * Er verlässt sich bewusst NICHT auf das Ergebnis des Meldejobs: am
 * 2026-12-01 hatten sich sieben Meldungen als „erledigt" abgemeldet, ohne
 * etwas gemeldet zu haben. Geprüft wird jede Sendung genau einmal; nur
 * lesend, ein kleiner Shop-Aufruf je Sendung.
 */

/** Wie lange nach dem Ausbuchen geprüft wird — die Meldung braucht normalerweise unter einer Minute. */
export const WAECHTER_WARTEN_MINUTEN = 15
/** Älteres wird nicht mehr nachgeprüft (Stand vor dem Wächter, Probelauf). */
const WAECHTER_FENSTER_TAGE = 3

export async function versandMeldungenPruefen(limit = 5): Promise<{ geprueft: number; gemeldet: number; fehler: number }> {
  const bilanz = { geprueft: 0, gemeldet: 0, fehler: 0 }
  // Nur im Schreibmodus wird überhaupt gemeldet — im Probelauf und bei „lesen" gibt es nichts gegenzuprüfen.
  if (!shopifyConfigured() || (await shopifyModus(sql)) !== 'schreiben') return bilanz

  const kandidaten = await sql<(WaechterSendung & { id: string; shopify_order_id: string })[]>`
    select s.id, so.shopify_order_id, s.shipment_number as sendung,
           coalesce(so.shopify_order_name, so.number) as bestellung, p.number as lieferung,
           (extract(epoch from now() - greatest(p.date_done, s.created_at)) / 60)::int as minuten,
           s.shopify_fulfillment_id is not null as gemeldet,
           (select coalesce(j.last_error, j.last_result) from integration_jobs j
             where j.kind = 'shopify_fulfillment_create' and j.payload ->> 'shipment_id' = s.id::text
             order by j.created_at desc limit 1) as letzter_stand
    from shipments s
    join stock_pickings p on p.id = s.picking_id
    join sales_orders so on so.id = s.sales_order_id
    where so.shopify_order_id is not null
      and s.state <> 'cancelled'
      and s.shop_meldung_geprueft_at is null
      and p.state = 'done'
      and p.extern_versand is null
      and greatest(p.date_done, s.created_at) < now() - make_interval(mins => ${WAECHTER_WARTEN_MINUTEN})
      and greatest(p.date_done, s.created_at) > now() - make_interval(days => ${WAECHTER_FENSTER_TAGE})
      -- Nichts gemeldet — oder der Auftrag ist in KRNL vollständig geliefert:
      -- dann muss der Shop „versendet" zeigen. Eine Teillieferung mit Meldung
      -- wartet, bis der Rest hinaus ist.
      and (s.shopify_fulfillment_id is null
           or not exists (select 1 from sales_order_lines l where l.order_id = so.id and l.qty_delivered < l.qty))
    order by greatest(p.date_done, s.created_at)
    limit ${limit}`

  for (const k of kandidaten) {
    let status: string | null
    try {
      const shop = await fetchOrderHalt(k.shopify_order_id)
      status = shop === null ? 'FEHLT' : shop.displayFulfillmentStatus
    } catch {
      // Shop nicht erreichbar: nicht abhaken — der nächste Lauf prüft wieder.
      bilanz.fehler++
      continue
    }
    const ergebnis = pruefErgebnis(status)
    if (ergebnis === 'unklar') {
      bilanz.fehler++
      continue
    }
    if (ergebnis === 'fehlt') {
      await einreihen(sql, 'job', `versand-ungemeldet:${k.id}`, waechterText(k, status))
      bilanz.gemeldet++
    }
    await sql`update shipments set shop_meldung_geprueft_at = now() where id = ${k.id}`
    bilanz.geprueft++
  }
  return bilanz
}
