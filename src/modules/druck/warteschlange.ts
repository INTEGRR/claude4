import 'server-only'
import { sql } from '@/db/client'
import { type DruckerLage, type DruckerZustand, druckerLage } from './lage'

/**
 * Die Druck-Warteschlange zum Ansehen (0164): je Drucker seine Lage und seine
 * Aufträge — wartende zuerst, danach die jüngsten erledigten. Quelle für die
 * Seite „Druck" und die Kurzanzeige im Kopf.
 */

export interface DruckerZeile {
  id: string
  name: string
  ort: string | null
  typ: 'label' | 'a4'
  pausiert: boolean
  offen: number
  /** Fehlgeschlagene, verfallene und abgebrochene Aufträge der letzten zwei Stunden. */
  nichtGedruckt: number
  inWindows: number | null
  agent: string | null
  admin: boolean | null
  zuletztGesehen: string | null
  /** Ein Zurücksetzen ist verlangt und vom Agenten noch nicht erledigt. */
  resetOffen: boolean
  lage: DruckerLage
  /** Der Arbeitsplatz dieses PCs druckt auf diesem Drucker. */
  amPlatz: boolean
}

export interface AuftragZeile {
  id: string
  drucker_id: string | null
  art: string
  status: 'offen' | 'gedruckt' | 'fehler' | 'abgebrochen' | 'verfallen'
  /** Liegt gerade beim Drucker (vom Agenten abgeholt, noch nicht quittiert). */
  laeuft: boolean
  beleg: string
  link: string | null
  fehler: string | null
  von: string | null
  platz: string | null
  created_at: string
  gedruckt_am: string | null
  prio: number
  neudruck: boolean
}

const ART_WORT: Record<string, string> = {
  label: 'Versandlabel',
  zolldokument: 'Zolldokument (CN23)',
  zettel: 'Fertigungszettel',
  packzettel: 'Packzettel',
  fertigungsetikett: 'Fertigungsetikett',
  artikeletikett: 'Artikel-Etikett',
}
export const artWort = (art: string): string => ART_WORT[art] ?? art

export async function druckerMitLage(arbeitsplatzId: string | null): Promise<DruckerZeile[]> {
  const zeilen = await sql<
    {
      id: string
      name: string
      ort: string | null
      typ: 'label' | 'a4'
      aktiv: boolean
      pausiert: boolean
      zuletzt_gesehen: string | null
      zustand: DruckerZustand | null
      zustand_am: string | null
      reset_offen: boolean
      offen: number
      nicht_gedruckt: number
      am_platz: boolean
    }[]
  >`
    select d.id, d.name, w.name as ort, d.typ, d.aktiv, d.pausiert,
           d.zuletzt_gesehen::text as zuletzt_gesehen, d.zustand, d.zustand_am::text as zustand_am,
           (d.reset_angefordert_am is not null
             and (d.reset_erledigt_am is null or d.reset_erledigt_am < d.reset_angefordert_am)) as reset_offen,
           (select count(*) from druckauftraege a
             where a.drucker_id = d.id and a.status = 'offen')::int as offen,
           (select count(*) from druckauftraege a
             where a.drucker_id = d.id and a.status in ('fehler', 'verfallen')
               and a.created_at > now() - interval '2 hours'
               and not exists (select 1 from druckauftraege n where n.neudruck_von = a.id))::int as nicht_gedruckt,
           exists (select 1 from arbeitsplatz_druckwege g
             where g.drucker_id = d.id
               and (g.work_center_id = ${arbeitsplatzId}::uuid or g.work_center_id is null)) as am_platz
    from drucker d left join work_centers w on w.id = d.work_center_id
    where d.aktiv
    order by d.name`
  return zeilen.map((d) => ({
    id: d.id,
    name: d.name,
    ort: d.ort,
    typ: d.typ,
    pausiert: d.pausiert,
    offen: d.offen,
    nichtGedruckt: d.nicht_gedruckt,
    inWindows: typeof d.zustand?.in_windows === 'number' ? d.zustand.in_windows : null,
    agent: d.zustand?.agent ?? null,
    admin: typeof d.zustand?.admin === 'boolean' ? d.zustand.admin : null,
    zuletztGesehen: d.zuletzt_gesehen,
    resetOffen: d.reset_offen,
    lage: druckerLage(d),
    amPlatz: d.am_platz,
  }))
}

/** Aufträge eines Druckers: alle wartenden, dazu die jüngsten beendeten. */
export async function auftraegeVon(druckerId: string, beendete = 25): Promise<AuftragZeile[]> {
  return sql<AuftragZeile[]>`
    with basis as (
      (select a.* from druckauftraege a
        where a.drucker_id = ${druckerId} and a.status = 'offen'
        order by a.prio desc, a.created_at limit 200)
      union all
      (select a.* from druckauftraege a
        where a.drucker_id = ${druckerId} and a.status <> 'offen'
        order by a.created_at desc limit ${beendete})
    )
    select a.id, a.drucker_id, a.art, a.status,
           (a.status = 'offen' and a.abgeholt_am is not null
             and a.abgeholt_am > now() - interval '2 minutes') as laeuft,
           case
             when a.art in ('label', 'zolldokument')
               then coalesce(p.number || ' · ', '') || coalesce(s.shipment_number, 'Sendung')
             when a.beleg_ids is not null and a.art = 'zettel'
               then cardinality(a.beleg_ids) || ' Zettel ab ' || coalesce(mo.number, '?')
             when a.beleg_ids is not null and a.art = 'packzettel'
               then cardinality(a.beleg_ids) || ' Packzettel ab ' || coalesce(pp.number, '?')
             when a.art in ('zettel', 'fertigungsetikett') then coalesce(mo.number, 'Fertigungsauftrag')
             when a.art = 'packzettel' then coalesce(pp.number, 'Lieferung')
             when a.art = 'artikeletikett'
               then a.anzahl || ' × ' || coalesce(pv.sku, 'Artikel')
             else a.art
           end as beleg,
           case
             when a.art in ('label', 'zolldokument') and s.picking_id is not null then '/lager/' || s.picking_id
             when a.art in ('zettel', 'fertigungsetikett') and a.beleg_ids is null then '/fertigung/' || a.mo_id
             when a.art = 'packzettel' and a.beleg_ids is null then '/lager/' || a.picking_id
             else null
           end as link,
           a.fehler, a.angefordert_von as von, w.name as platz,
           a.created_at::text as created_at, a.gedruckt_am::text as gedruckt_am, a.prio,
           a.neudruck_von is not null as neudruck
    from basis a
    left join shipments s on s.id = a.shipment_id
    left join stock_pickings p on p.id = s.picking_id
    left join stock_pickings pp on pp.id = a.picking_id
    left join manufacturing_orders mo on mo.id = a.mo_id
    left join product_variants pv on pv.id = a.variant_id
    left join work_centers w on w.id = a.arbeitsplatz_id
    order by (a.status = 'offen') desc,
             (a.status = 'offen' and a.abgeholt_am is not null
               and a.abgeholt_am > now() - interval '2 minutes') desc,
             case when a.status = 'offen' then a.prio end desc,
             case when a.status = 'offen' then a.created_at end asc,
             a.created_at desc`
}

/** Die Kurzanzeige im Kopf: die Drucker des Platzes, sonst alle. */
export interface DruckKurz {
  ampel: 'ok' | 'warn' | 'fehler'
  wort: string
  text: string
  drucker: { name: string; ampel: 'ok' | 'warn' | 'fehler'; wort: string; text: string; offen: number }[]
}

export function druckKurz(alle: DruckerZeile[]): DruckKurz | null {
  if (alle.length === 0) return null
  const eigene = alle.some((d) => d.amPlatz) ? alle.filter((d) => d.amPlatz) : alle
  const drucker = eigene.map((d) => {
    // Liegen gebliebene Aufträge färben den Drucker gelb, auch wenn er wieder läuft.
    const ampel = d.lage.ampel === 'ok' && d.nichtGedruckt > 0 ? 'warn' : d.lage.ampel
    const text =
      d.nichtGedruckt > 0 ? `${d.lage.text} ${d.nichtGedruckt} Auftrag/Aufträge nicht gedruckt.` : d.lage.text
    return { name: d.name, ampel, wort: d.lage.wort, text, offen: d.offen }
  })
  const ampel = drucker.some((d) => d.ampel === 'fehler')
    ? 'fehler'
    : drucker.some((d) => d.ampel === 'warn')
      ? 'warn'
      : 'ok'
  const offen = drucker.reduce((n, d) => n + d.offen, 0)
  const wort =
    ampel === 'fehler'
      ? 'Drucker steht'
      : ampel === 'warn'
        ? 'Drucker prüfen'
        : offen > 0
          ? `druckt (${offen})`
          : 'Drucker bereit'
  return { ampel, wort, text: drucker.map((d) => `${d.name}: ${d.text}`).join(' · '), drucker }
}
