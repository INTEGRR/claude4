import 'server-only'
import { sql } from '@/db/client'
import { DhlError, dhlConfigured } from './dhl'
import { ohneHarmloseHinweise, pruefText } from './dhl-validierung'
import { packstationErkennen, packstationMangel } from './packstation'

/**
 * Adresse klären bei Bestelleingang (0158, Entscheidungslog 2026-12-02).
 *
 * Die Lieferadresse wird gleich nach dem Eingang geprüft, nicht erst am
 * Packtisch: der Kunde soll nicht warten, bis jemand beim Packen merkt, dass
 * die Postnummer fehlt — und am Packtisch muss kein Paket zur Seite. Geprüft
 * wird zuerst ohne DHL (Packstation vollständig?), dann bei DHL mit
 * validate=true — derselbe Request wie beim Label, ohne Label und ohne
 * Kosten. Ein Mangel steht am Auftrag, oben im Versand („Adresse klären")
 * und hält das Label an, bis die Adresse stimmt oder jemand bewusst
 * freigibt (versand.adresse_freigeben). Keine Benachrichtigung — so
 * gewünscht: nur der Hinweis im Versand.
 */

interface AuftragsAdresse {
  name: string | null
  ship_name: string | null
  ship_company: string | null
  ship_street: string | null
  ship_house_number: string | null
  ship_street2: string | null
  ship_country_code: string | null
}

/** Der Mangel, den KRNL ohne DHL sieht (Packstation unvollständig) — oder null. */
export function adressMangelOhneDhl(a: AuftragsAdresse): string | null {
  const p = packstationErkennen({
    name: a.ship_name,
    company: a.ship_company,
    street: a.ship_street,
    houseNumber: a.ship_house_number,
    addition: a.ship_street2,
  })
  return packstationMangel(p, a.ship_country_code ?? 'DE')
}

/**
 * Vor dem Label (createLabelForPicking): wirft, solange die Adresse zu
 * klären ist und niemand freigegeben hat. Der Packstation-Mangel wird dabei
 * frisch berechnet — auch ein Auftrag, den die Eingangsprüfung noch nicht
 * erreicht hat, geht so nicht mit halber Packstation-Adresse hinaus.
 */
export async function adresseSperrePruefen(pickingId: string): Promise<void> {
  const [a] = await sql<(AuftragsAdresse & { mangel: string | null; freigegeben: boolean })[]>`
    select coalesce(so.shopify_order_name, so.number) as name,
           so.ship_name, so.ship_company, so.ship_street, so.ship_house_number, so.ship_street2,
           so.ship_country_code, so.adresse_mangel as mangel,
           so.adresse_freigabe_at is not null as freigegeben
    from stock_pickings p
    join sales_orders so on so.id = p.origin_id and p.origin_model = 'sales_order'
    where p.id = ${pickingId}`
  if (!a || a.freigegeben) return
  const mangel = adressMangelOhneDhl(a) ?? a.mangel
  if (mangel) {
    throw new Error(
      `${a.name}: Adresse klären — ${mangel} Erst die Adresse korrigieren oder den Auftrag ` +
        'unter Versand › „Adresse klären" freigeben.',
    )
  }
}

/**
 * Die Eingangsprüfung — läuft im minütlichen Cron (jobs), wenige Aufträge je
 * Lauf, die jüngsten zuerst: eine neue Bestellung ist binnen Minuten
 * geprüft, der Bestand davor wird nach und nach abgearbeitet. Geprüft wird
 * jeder Auftrag mit offener Lieferung ohne Label genau einmal.
 */
export async function adressenBeiEingangPruefen(
  limit = 3,
): Promise<{ geprueft: number; mangel: number; uebersprungen: number }> {
  const bilanz = { geprueft: 0, mangel: 0, uebersprungen: 0 }
  const kandidaten = await sql<(AuftragsAdresse & { id: string; picking_id: string; vorher: string | null })[]>`
    select distinct on (so.order_date, so.id)
           so.id, p.id as picking_id, coalesce(so.shopify_order_name, so.number) as name,
           so.ship_name, so.ship_company, so.ship_street, so.ship_house_number, so.ship_street2,
           so.ship_country_code, so.adresse_mangel as vorher
    from sales_orders so
    join stock_pickings p on p.origin_model = 'sales_order' and p.origin_id = so.id
    join operation_types ot on ot.id = p.operation_type_id and ot.kind = 'delivery'
    where so.adresse_geprueft_at is null
      and so.state <> 'cancel'
      and p.state not in ('done', 'cancel')
      and not exists (select 1 from shipments s
                      where s.picking_id = p.id and s.state not in ('cancelled', 'failure'))
    order by so.order_date desc, so.id, p.number
    limit ${limit}`

  const { adresseFuerPickingPruefen } = await import('./service')
  for (const k of kandidaten) {
    let mangel = adressMangelOhneDhl(k)
    if (!mangel && dhlConfigured()) {
      try {
        const r = await adresseFuerPickingPruefen(k.picking_id)
        // Harmlose DHL-Hinweise (Vorausverfügung bei Paket International …)
        // sind kein Adressmangel und halten nicht an.
        const pruefung = ohneHarmloseHinweise(r.pruefung)
        if (!pruefung.ok) mangel = pruefText(pruefung, r.adresse)
      } catch (err) {
        // DHL gestört, Zugang oder Absender falsch: kein Mangel des Kunden —
        // nicht abhaken, der nächste Lauf prüft wieder.
        if (err instanceof DhlError) {
          bilanz.uebersprungen++
          break
        }
        // Alles andere (Adresse unvollständig …) hielte auch das Label auf.
        mangel = err instanceof Error ? err.message : String(err)
      }
    }
    await sql`update sales_orders set adresse_mangel = ${mangel}, adresse_geprueft_at = now() where id = ${k.id}`
    if (mangel && mangel !== k.vorher) {
      await sql`select log_event('sales_order', ${k.id}, 'error',
        ${`Adresse klären: ${mangel}`.slice(0, 1000)}, 'system')`
    } else if (!mangel && k.vorher) {
      await sql`select log_event('sales_order', ${k.id}, 'note', 'Adresse erneut geprüft — in Ordnung.', 'system')`
    }
    bilanz.geprueft++
    if (mangel) bilanz.mangel++
  }
  return bilanz
}

export interface AdressKlaerfall {
  id: string
  name: string
  kunde: string
  adresse: string
  mangel: string
  seit: Date
}

export interface AdresseNachLabelFall {
  id: string
  name: string
  kunde: string
  aenderung: string
}

/**
 * Die Karte „Adresse nach dem Label geändert" im Versand (2026-12-03): die
 * Adresse wurde in Shopify geändert, als das Label schon bestand — KRNL hat
 * sie nicht übernommen. Steht, bis jemand „Erledigt" drückt
 * (versand.adresse_hinweis_erledigt).
 */
export async function adressAenderungenNachLabel(): Promise<AdresseNachLabelFall[]> {
  return sql<AdresseNachLabelFall[]>`
    select so.id, coalesce(so.shopify_order_name, so.number) as name,
           coalesce(so.ship_name, pa.name, '') as kunde,
           so.adresse_nach_label as aenderung
    from sales_orders so
    left join partners pa on pa.id = so.partner_id
    where so.adresse_nach_label is not null
    order by so.order_date`
}

/** Die Karte „Adresse klären" oben im Versand: offene Aufträge mit Mangel, nicht freigegeben. */
export async function adressKlaerfaelle(): Promise<AdressKlaerfall[]> {
  return sql<AdressKlaerfall[]>`
    select so.id, coalesce(so.shopify_order_name, so.number) as name,
           coalesce(so.ship_name, pa.name, '') as kunde,
           concat_ws(', ', nullif(so.ship_company, ''),
                     nullif(trim(concat_ws(' ', so.ship_street, so.ship_house_number)), ''),
                     nullif(so.ship_street2, ''),
                     nullif(trim(concat_ws(' ', so.ship_zip, so.ship_city)), ''),
                     so.ship_country_code) as adresse,
           so.adresse_mangel as mangel, so.adresse_geprueft_at as seit
    from sales_orders so
    left join partners pa on pa.id = so.partner_id
    where so.adresse_mangel is not null
      and so.adresse_freigabe_at is null
      and so.state <> 'cancel'
      and exists (select 1 from stock_pickings p
                  join operation_types ot on ot.id = p.operation_type_id and ot.kind = 'delivery'
                  where p.origin_model = 'sales_order' and p.origin_id = so.id
                    and p.state not in ('done', 'cancel'))
    order by so.order_date`
}
