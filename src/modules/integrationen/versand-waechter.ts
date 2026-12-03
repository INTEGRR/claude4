import 'server-only'
import { sql } from '@/db/client'
import { einreihen } from './benachrichtigungen'
import { fetchOrderHalt, shopifyConfigured } from './shopify'
import { shopifyModus } from './shopify-modus'
import {
  UNGEPRUEFT_MELDEN_BIS_TAGE,
  type UngeprueftSendung,
  WAECHTER_FENSTER_TAGE,
  WAECHTER_SEIT,
  type WaechterSendung,
  pruefErgebnis,
  ungeprueftText,
  waechterText,
} from './versand-waechter-logik'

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
 *
 * Nichts fällt still heraus (Entscheidungslog 2026-12-03): antwortet der
 * Shop in den drei Tagen des Fensters nie auswertbar, wird die Sendung
 * danach einmal per Benachrichtigung gemeldet und abgehakt.
 */

/** Wie lange nach dem Ausbuchen geprüft wird — die Meldung braucht normalerweise unter einer Minute. */
export const WAECHTER_WARTEN_MINUTEN = 15
/**
 * `gemeldet` zählt alle eingereihten Benachrichtigungen — auch die für
 * Sendungen, die das Fenster ungeprüft verlassen haben. `seit` (Untergrenze
 * des Anlagedatums für diese Nachmeldung) nur für Tests.
 */
export async function versandMeldungenPruefen(
  limit = 5,
  { seit = WAECHTER_SEIT }: { seit?: string } = {},
): Promise<{ geprueft: number; gemeldet: number; fehler: number }> {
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

  // Ungeprüft aus dem Fenster gefallen (Shop antwortete drei Tage lang nicht
  // auswertbar): einmal melden und abhaken — ohne weiteren Shop-Aufruf.
  // Dieselbe Auswahl wie oben, nur jenseits des Fensters; höchstens 14 Tage
  // alt und erst ab Einführung des Wächters angelegt.
  const herausgefallen = await sql<(UngeprueftSendung & { id: string })[]>`
    select s.id, s.shipment_number as sendung,
           coalesce(so.shopify_order_name, so.number) as bestellung, p.number as lieferung,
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
      and s.created_at >= ${seit}::date
      and greatest(p.date_done, s.created_at) <= now() - make_interval(days => ${WAECHTER_FENSTER_TAGE})
      and greatest(p.date_done, s.created_at) > now() - make_interval(days => ${UNGEPRUEFT_MELDEN_BIS_TAGE})
      and (s.shopify_fulfillment_id is null
           or not exists (select 1 from sales_order_lines l where l.order_id = so.id and l.qty_delivered < l.qty))
    order by greatest(p.date_done, s.created_at)
    limit ${limit}`

  for (const k of herausgefallen) {
    await einreihen(sql, 'job', `versand-ungeprueft:${k.id}`, ungeprueftText(k))
    await sql`update shipments set shop_meldung_geprueft_at = now() where id = ${k.id} and shop_meldung_geprueft_at is null`
    bilanz.gemeldet++
  }
  return bilanz
}
