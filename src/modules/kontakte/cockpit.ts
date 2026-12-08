import 'server-only'
import { sql } from '@/db/client'
import { textPasst } from '@/modules/shared/schnellsuche'
import { type ZeitleistenArt, likeWoertlich, spurSuche } from './cockpit-logik.ts'

/**
 * Kunden-Cockpit (0161): alles, was an einem Kunden hängt, für die
 * Kontaktseite. Liest nur — Quelle sind die Belege selbst und die Sichten
 * kunden_zeitleiste, kunden_geraete und kunden_spuren. Ein Kunde ist dabei
 * der Kontakt samt seiner Unterkontakte (Liefer-, Rechnungsadressen).
 */

export interface CockpitKopf {
  kunde_seit: string | null
  bestellungen: number
  umsatz: number
  offen: number
  max_mahnstufe: number
}

export interface CockpitWarnung {
  text: string
  ziel_modell: string
  ziel_id: string
}

export interface OffenerPunkt {
  art: string
  nummer: string
  text: string
  status: string
  datum: string | null
  betrag: string | null
  waehrung: string | null
  ziel_modell: string
  ziel_id: string
  extern_link: string | null
}

export interface ZeitleistenZeile {
  art: ZeitleistenArt
  datum: string | null
  nummer: string | null
  titel: string
  status: string | null
  betrag: string | null
  waehrung: string | null
  ziel_modell: string
  ziel_id: string | null
  extern_link: string | null
}

export interface Geraet {
  lot_id: string
  los: string
  produkt: string
  auftrag: string
  sales_order_id: string
  geliefert_am: string | null
}

export interface KundenAdresse {
  id: string | null
  email: string
  herkunft: 'stammdaten' | 'zweitadresse' | 'bestellung' | 'retoure'
}

export async function kundenKreis(partnerId: string): Promise<string[]> {
  const zeilen = await sql<{ id: string }[]>`
    select id from partners where id = ${partnerId} or parent_id = ${partnerId}`
  return zeilen.map((z) => z.id)
}

export async function cockpitKopf(kreis: string[]): Promise<CockpitKopf> {
  const [kopf] = await sql<CockpitKopf[]>`
    select
      (select min(order_date)::text from sales_orders
        where partner_id = any(${kreis}::uuid[]) and state = 'sale') as kunde_seit,
      (select count(*)::int from sales_orders
        where partner_id = any(${kreis}::uuid[]) and state = 'sale') as bestellungen,
      (select coalesce(sum(case when art = 'gutschrift' then -brutto else brutto end), 0)::float
        from kundenrechnungen
        where partner_id = any(${kreis}::uuid[]) and status <> 'storniert') as umsatz,
      (select coalesce(sum(brutto), 0)::float from kundenrechnungen
        where partner_id = any(${kreis}::uuid[]) and status = 'offen' and art = 'rechnung') as offen,
      (select coalesce(max(mahnstufe), 0)::int from kundenrechnungen
        where partner_id = any(${kreis}::uuid[]) and status = 'offen') as max_mahnstufe`
  return kopf
}

export async function cockpitWarnungen(kreis: string[]): Promise<CockpitWarnung[]> {
  return sql<CockpitWarnung[]>`
    select 'Im Shop angehalten: ' || coalesce(shopify_order_name, number)
             || coalesce(' (' || shopify_halt_grund || ')', '') as text,
           'sales_order' as ziel_modell, id as ziel_id
      from sales_orders
      where partner_id = any(${kreis}::uuid[]) and state = 'sale' and shopify_halt
    union all
    select 'Adresse unklar: ' || coalesce(shopify_order_name, number) || ' (' || adresse_mangel || ')',
           'sales_order', id
      from sales_orders
      where partner_id = any(${kreis}::uuid[]) and state = 'sale'
        and adresse_mangel is not null and adresse_freigabe_at is null and delivery_status <> 'full'
    union all
    select 'Mahnstufe ' || mahnstufe || ': Rechnung ' || nummer, 'kundenrechnung', id
      from kundenrechnungen
      where partner_id = any(${kreis}::uuid[]) and status = 'offen' and mahnstufe > 0`
}

export async function jetztOffen(kreis: string[]): Promise<OffenerPunkt[]> {
  return sql<OffenerPunkt[]>`
    select 'bestellung' as art, coalesce(so.shopify_order_name, so.number) as nummer,
           coalesce(
             case when sh.id is not null
               then 'Sendung ' || sh.shipment_number || ': '
                    || coalesce(nullif(sh.last_tracking_event ->> 'description', ''), sh.state::text)
             end,
             'noch keine Sendung'
           ) as text,
           coalesce(sh.state::text, so.delivery_status::text) as status,
           coalesce(sh.created_at, so.order_date)::text as datum,
           null::text as betrag, null::text as waehrung,
           'sales_order' as ziel_modell, so.id as ziel_id, sh.tracking_url as extern_link
      from sales_orders so
      left join lateral (
        select s.* from shipments s
        where s.sales_order_id = so.id and s.state not in ('cancelled')
        order by s.created_at desc limit 1
      ) sh on true
      where so.partner_id = any(${kreis}::uuid[]) and so.state = 'sale' and not so.historisch
        and (so.delivery_status <> 'full' or sh.state in ('created', 'manifested', 'transit', 'failure'))
    union all
    select 'retoure', r.nummer, 'Retoure' || coalesce(': ' || r.grund, ''), r.status::text,
           r.created_at::text, null, null, 'retoure', r.id, null
      from retouren r
      where r.partner_id = any(${kreis}::uuid[])
        and r.status in ('angefragt', 'genehmigt', 'eingegangen', 'geprueft')
    union all
    select 'reparatur', r.number, 'Reparatur · ' || variant_display_name(r.variant_id), r.state::text,
           r.created_at::text, null, null, 'repair_order', r.id, null
      from repair_orders r
      where r.partner_id = any(${kreis}::uuid[]) and r.state not in ('shipped', 'cancel')
    union all
    select 'rechnung', k.nummer,
           'Rechnung offen' || coalesce(' · fällig ' || to_char(k.faellig_am, 'DD.MM.YYYY'), ''),
           k.status::text, k.rechnungsdatum::text, k.brutto::text, k.waehrung, 'kundenrechnung', k.id, null
      from kundenrechnungen k
      where k.partner_id = any(${kreis}::uuid[]) and k.status = 'offen' and k.art = 'rechnung'
    order by datum desc nulls last`
}

/**
 * Zeitleiste des Kunden. Support-Tickets (0162) kommen aus der eigenen Sicht
 * support_zeitleiste dazu — nur mit `mitSupport` (Befugnis support:zugriff),
 * sonst bleibt Kundenpost draußen.
 */
export async function zeitleiste(
  kreis: string[],
  filter: { art?: ZeitleistenArt; suche?: string; mitSupport?: boolean },
): Promise<ZeitleistenZeile[]> {
  return sql<ZeitleistenZeile[]>`
    select art, datum::text as datum, nummer, titel, status, betrag::text as betrag, waehrung,
           ziel_modell, ziel_id, extern_link
    from (
      select partner_id, art, datum, nummer, titel, status, betrag, waehrung, ziel_modell, ziel_id, extern_link
        from kunden_zeitleiste
      union all
      select partner_id, art, datum, nummer, titel, status, betrag, waehrung, ziel_modell, ziel_id, extern_link
        from support_zeitleiste where ${filter.mitSupport === true}
    ) z
    where partner_id = any(${kreis}::uuid[])
      and (${filter.art ?? null}::text is null or art = ${filter.art ?? null})
      and ${textPasst(filter.suche, [sql`coalesce(nummer, '')`, sql`titel`])}
    order by datum desc nulls last
    limit 200`
}

/** Offene Support-Tickets des Kunden (0162) für „Jetzt offen" — nur für Benutzer mit support:zugriff aufrufen. */
export async function offeneTickets(kreis: string[]): Promise<OffenerPunkt[]> {
  return sql<OffenerPunkt[]>`
    select 'ticket' as art, t.nummer,
           coalesce(nullif(t.betreff, ''), '(ohne Betreff)')
             || case when t.letzte_kundenmail_am is not null
                          and t.letzte_kundenmail_am > coalesce(t.letzte_teamantwort_am, '-infinity')
                     then ' · wartet auf uns' else ' · wartet auf Kunde' end as text,
           t.status::text as status,
           coalesce(t.letzte_kundenmail_am, t.eroeffnet_am, t.created_at)::text as datum,
           null::text as betrag, null::text as waehrung,
           'support_ticket' as ziel_modell, t.id as ziel_id, null::text as extern_link
    from support_tickets t
    where t.partner_id = any(${kreis}::uuid[]) and t.status in ('offen', 'wartend')
    order by datum desc nulls last`
}

export async function geraete(kreis: string[]): Promise<Geraet[]> {
  return sql<Geraet[]>`
    select g.lot_id, g.los, variant_display_name(g.variant_id) as produkt, g.auftrag,
           g.sales_order_id, g.geliefert_am::text as geliefert_am
    from kunden_geraete g
    where g.partner_id = any(${kreis}::uuid[])
    order by g.geliefert_am desc nulls last`
}

export async function kundenAdressen(kreis: string[]): Promise<KundenAdresse[]> {
  return sql<KundenAdresse[]>`
    select distinct on (lower(email)) id, lower(email) as email, herkunft from (
      select null::uuid as id, email, 'stammdaten' as herkunft, 1 as rang
        from partners where id = any(${kreis}::uuid[]) and email is not null
      union all
      select id, email, 'zweitadresse', 2 from partner_adressen where partner_id = any(${kreis}::uuid[])
      union all
      select null, ship_email, 'bestellung', 3
        from sales_orders where partner_id = any(${kreis}::uuid[]) and ship_email is not null
      union all
      select null, email, 'retoure', 4
        from retouren where partner_id = any(${kreis}::uuid[]) and email is not null
    ) a
    where trim(email) <> ''
    order by lower(email), rang`
}

export interface SpurTreffer {
  partner_id: string
  name: string
  art: string
  wert: string
  ziel_modell: string
  ziel_id: string
  is_customer: boolean
  is_vendor: boolean
}

/** Schnellsuche: findet Kontakte über jede Spur (0161), je Kontakt der beste Treffer. */
export async function spurenSuchen(eingabe: string, limit = 5): Promise<SpurTreffer[]> {
  const { text, ziffern } = spurSuche(eingabe)
  const genau = likeWoertlich(text)
  const muster = `%${genau}%`
  const ziffernMuster = ziffern ? `%${ziffern}%` : null
  return sql<SpurTreffer[]>`
    select partner_id, name, art, wert, ziel_modell, ziel_id, is_customer, is_vendor from (
      select distinct on (s.partner_id) s.partner_id, p.name, s.art, s.wert, s.ziel_modell, s.ziel_id,
             p.is_customer, p.is_vendor,
             case when s.wert ilike ${genau} then 0 when s.wert ilike ${`${genau}%`} then 1 else 2 end as rang
      from kunden_spuren s
      join partners p on p.id = s.partner_id and p.active
      where s.wert ilike ${muster}
         or (${ziffernMuster}::text is not null and s.art = 'telefon' and s.wert like ${ziffernMuster})
      order by s.partner_id, rang, (s.art = 'name') desc
    ) t
    order by rang, name
    limit ${limit}`
}
