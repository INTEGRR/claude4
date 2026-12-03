import 'server-only'
import type { TransactionSql } from 'postgres'
import { sql, tx } from '@/db/client'
import { type LieferAdresse, adresseAusWebhook, adresseZeile, echteAdressAenderung } from './adresse-vergleich'

/**
 * Lieferadresse aus Shopify nachziehen (Entscheidungslog 2026-12-03).
 *
 * Bis dahin galt die Adresse als „eingefroren beim Import" — eine Korrektur
 * in Shopify kam nie an, drei offene Bestellungen wären an die alte Adresse
 * gegangen. Jetzt zieht jede Bestelländerung (Webhook orders/updated, auch
 * der Abgleich) die Adresse nach, solange für die Lieferung noch KEIN Label
 * existiert. Jede echte Änderung steht im Verlauf (alt → neu), danach prüft
 * die Eingangsprüfung neu (0158: Mangel und Freigabe werden zurückgesetzt).
 * Eine reine Schreibweisen-Abweichung zählt nicht (adresse-vergleich.ts).
 * Kontakt, Rechnungsadresse und erstellte Labels bleiben unberührt.
 *
 * Härtungen (2026-12-03): eine Shop-Adresse mit Lücken (Name, Straße, PLZ
 * oder Ort fehlt) überschreibt nie — nur ein Vermerk im Verlauf. Kommt die
 * Änderung nach dem Label, steht sie einmalig im Verlauf UND in
 * sales_orders.adresse_nach_label (Karte im Versand, bis „Erledigt"). Eine
 * Firma, die KRNL nie importiert hat, ist bei einer versendeten Bestellung
 * keine Änderung. Übernehmbar ist alles, was noch nicht bestätigt ist.
 *
 * Rückgabe: Meldung für Webhook/Monitor, null wenn nichts zu tun war.
 */
export async function adresseNachziehen(
  t: TransactionSql,
  auftragId: string,
  neu: LieferAdresse | null,
): Promise<string | null> {
  if (!neu) return null
  const [a] = await t<
    {
      name: string
      state: string
      ship_name: string | null
      ship_company: string | null
      ship_street: string | null
      ship_house_number: string | null
      ship_street2: string | null
      ship_zip: string | null
      ship_city: string | null
      ship_country_code: string | null
      ship_phone: string | null
      offen: number
      offen_mit_label: number
      mit_label: number
    }[]
  >`
    select coalesce(so.shopify_order_name, so.number) as name, so.state::text as state,
           so.ship_name, so.ship_company, so.ship_street, so.ship_house_number, so.ship_street2,
           so.ship_zip, so.ship_city, so.ship_country_code, so.ship_phone,
           count(p.id) filter (where p.state not in ('done', 'cancel'))::int as offen,
           count(p.id) filter (where p.state not in ('done', 'cancel') and exists (
             select 1 from shipments s where s.picking_id = p.id and s.state not in ('cancelled', 'failure')))::int as offen_mit_label,
           count(p.id) filter (where exists (
             select 1 from shipments s where s.picking_id = p.id and s.state not in ('cancelled', 'failure')))::int as mit_label
    from sales_orders so
    left join stock_pickings p on p.origin_model = 'sales_order' and p.origin_id = so.id
      and p.operation_type_id in (select id from operation_types where kind = 'delivery')
    where so.id = ${auftragId}
    group by so.id`
  if (!a || a.state === 'cancel') return null

  const alt: LieferAdresse = {
    name: a.ship_name,
    company: a.ship_company,
    street: a.ship_street,
    houseNumber: a.ship_house_number,
    street2: a.ship_street2,
    zip: a.ship_zip,
    city: a.ship_city,
    countryCode: a.ship_country_code,
    phone: a.ship_phone,
  }
  if (!echteAdressAenderung(alt, neu)) return null
  const aenderung = `${adresseZeile(alt)} → ${adresseZeile(neu)}`

  // Je Text nur einmal in den Verlauf — derselbe Webhook kommt oft mehrfach
  // (orders/updated, Abgleich). true = neu geschrieben.
  const einmalVermerken = async (art: 'note' | 'error', text: string): Promise<boolean> => {
    const message = text.slice(0, 1000)
    const [schon] = await t<{ n: number }[]>`
      select count(*)::int as n from audit_log
      where model = 'sales_order' and record_id = ${auftragId} and message = ${message}`
    if (Number(schon.n) > 0) return false
    await t`select log_event('sales_order', ${auftragId}, ${art}, ${message}, 'shopify')`
    return true
  }

  // Nie mit Lücken überschreiben (2026-12-03): fehlt in der Shop-Adresse
  // Name, Straße, PLZ oder Ort, bleibt die KRNL-Adresse — nur ein Vermerk.
  const fehlt = (
    [
      ['Name', neu.name],
      ['Straße', neu.street],
      ['PLZ', neu.zip],
      ['Ort', neu.city],
    ] as const
  )
    .filter(([, wert]) => !wert)
    .map(([feld]) => feld)
  if (fehlt.length > 0) {
    await einmalVermerken(
      'note',
      `Lieferadresse in Shopify geändert, aber unvollständig (fehlt: ${fehlt.join(', ')}) — NICHT übernommen: ${aenderung}.`,
    )
    return null
  }

  // Label vorhanden (oder alles schon unterwegs): nichts ändern — aber
  // festhalten, damit jemand das Paket abfängt. Je Änderung nur einmal.
  // Übernehmbar ist alles Unbestätigte (Entwurf, Angebot) — „zu spät" ohne
  // offene Lieferung nur für bestätigte Aufträge.
  const zuSpaet = a.offen_mit_label > 0 || (a.offen === 0 && a.state === 'sale')
  if (zuSpaet) {
    if (a.mit_label === 0 && a.offen === 0) return null // nichts zu versenden, nichts versendet
    // Kein Fehlalarm bei alten Bestellungen (2026-12-03): die Firma kam erst
    // mit 0158 — hat KRNL nie eine importiert und ist sie der EINZIGE
    // Unterschied, ist das keine Änderung nach dem Label.
    if (!alt.company && !echteAdressAenderung(alt, { ...neu, company: null })) return null
    const text =
      `Lieferadresse in Shopify geändert, aber das Label besteht schon — NICHT übernommen: ${aenderung}. ` +
      'Paket prüfen; bei Bedarf Label stornieren, dann neu erstellen.'
    if (await einmalVermerken('error', text)) {
      // Sichtbar im Versand (Karte „Adresse nach dem Label geändert"), bis
      // jemand „Erledigt" drückt — nur beim ersten Auftreten, ein erneuter
      // Webhook mit derselben Änderung holt ihn nicht zurück.
      await t`update sales_orders set adresse_nach_label = ${aenderung.slice(0, 1000)} where id = ${auftragId}`
    }
    return `${a.name}: Adresse in Shopify geändert, Label besteht schon — nicht übernommen`
  }

  await t`
    update sales_orders set
      ship_name = ${neu.name}, ship_company = ${neu.company},
      ship_street = ${neu.street}, ship_house_number = ${neu.houseNumber}, ship_street2 = ${neu.street2},
      ship_zip = ${neu.zip}, ship_city = ${neu.city}, ship_country_code = ${neu.countryCode ?? 'DE'},
      ship_phone = ${neu.phone},
      adresse_mangel = null, adresse_geprueft_at = null, adresse_freigabe_at = null, adresse_freigabe_von = null
    where id = ${auftragId}`
  await t`select log_event('sales_order', ${auftragId}, 'note',
    ${`Lieferadresse in Shopify geändert — übernommen: ${aenderung}. Die Adresse wird neu geprüft.`.slice(0, 1000)}, 'shopify')`
  return `${a.name}: Lieferadresse aus Shopify übernommen`
}

const NACHHOLEN_SCHLUESSEL = 'adresse_nachholen_0158'

/**
 * Einmal nachholen (Entscheidungslog 2026-12-03): offene Bestellungen (und
 * unbestätigte Shop-Aufträge, 2026-12-03), deren Adresse in Shopify geändert
 * wurde, bevor KRNL nachzog — aus dem jüngsten
 * gespeicherten Webhook je Bestellung, ohne Shop-Aufruf. Läuft im Cron, bis
 * es einmal durch ist; danach kostet es eine Abfrage.
 */
export async function adressenAusWebhooksNachholen(): Promise<{ geprueft: number; meldungen: string[] } | null> {
  const [erledigt] = await sql<{ n: number }[]>`
    select count(*)::int as n from settings where key = ${NACHHOLEN_SCHLUESSEL}`
  if (Number(erledigt.n) > 0) return null

  const offene = await sql<{ id: string; shopify_order_id: string; adresse: Record<string, unknown> | null }[]>`
    select so.id, so.shopify_order_id,
           (select w.payload -> 'shipping_address' from shopify_webhook_events w
             where w.shopify_order_id = so.shopify_order_id and w.payload ? 'shipping_address'
             order by w.received_at desc limit 1) as adresse
    from sales_orders so
    where so.shopify_order_id is not null and so.state <> 'cancel'
      and (so.state <> 'sale'
           or exists (select 1 from stock_pickings p
                      join operation_types ot on ot.id = p.operation_type_id and ot.kind = 'delivery'
                      where p.origin_model = 'sales_order' and p.origin_id = so.id
                        and p.state not in ('done', 'cancel')))`

  const meldungen: string[] = []
  for (const o of offene) {
    const neu = adresseAusWebhook(o.adresse)
    if (!neu) continue
    const m = await tx(async (t) => {
      // Dieselbe Sperre wie der Import — kein Wettlauf mit einem Webhook.
      await t`select pg_advisory_xact_lock(hashtextextended(${o.shopify_order_id}, 0))`
      return adresseNachziehen(t, o.id, neu)
    })
    if (m) meldungen.push(m)
  }
  await sql`insert into settings (key, value)
            values (${NACHHOLEN_SCHLUESSEL}, ${sql.json({ am: new Date().toISOString(), geprueft: offene.length, meldungen })})
            on conflict (key) do nothing`
  return { geprueft: offene.length, meldungen }
}
