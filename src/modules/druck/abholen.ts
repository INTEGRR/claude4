import { sql } from '@/db/client'
import { type DruckerZustand, VERFALL_MINUTEN } from './lage'

/**
 * Abholen für die Agenten der Druckbrücke (0087): jeder Agent bedient
 * genau EINEN Drucker und zieht nur dessen Aufträge. Abgeholt wird mit
 * Sperre (`for update skip locked` + `abgeholt_am`) — zwei Agenten oder
 * zwei überlappende Abrufe desselben Agenten bekommen nie denselben
 * Auftrag. Bleibt die Quittung aus (Agent abgestürzt, Netz weg), wird der
 * Auftrag nach ABHOL_SPERRE_MINUTEN erneut angeboten.
 *
 * Alt-Agenten ohne Drucker-ID (vor 0087, `?ziele=`) ziehen weiterhin die
 * Aufträge ohne Drucker — mit derselben Sperre.
 *
 * Seit 0164 lebt die Warteschlange hier und nicht mehr in Windows: ein
 * angehaltener Drucker bekommt nichts, die Vorfahrt (`prio`) geht vor dem
 * Alter, und was liegen blieb, während der Agent länger als
 * VERFALL_MINUTEN weg war, verfällt, statt Stunden später still zu drucken.
 */

export const ABHOL_SPERRE_MINUTEN = 2
const JE_ABRUF = 3

export type Abholer = { druckerId: string } | { ziele: string[] | null }

export interface AbgeholterAuftrag {
  id: string
  art: string
  ziel: string
  shipment_id: string | null
  mo_id: string | null
  picking_id: string | null
  variant_id: string | null
  anzahl: number
  /** Sammeldruck (0164): alle Belege des Auftrags, sonst null. */
  beleg_ids: string[] | null
  shipment_number: string | null
  mo_number: string | null
  variant_sku: string | null
  label_pdf: Uint8Array | null
  zoll_pdf: Uint8Array | null
  drucker_typ: 'label' | 'a4' | null
  breite_mm: string | null
  hoehe_mm: string | null
}

/**
 * Offene Aufträge für einen Agenten sperren und liefern (älteste zuerst).
 * `limit` (1–3): der PowerShell-Agent holt je Abruf genau einen — Windows
 * PowerShell liest große JSON-Antworten sonst nicht.
 */
export async function auftraegeAbholen(wer: Abholer, limit = JE_ABRUF): Promise<AbgeholterAuftrag[]> {
  const menge = Math.min(Math.max(Math.trunc(limit) || JE_ABRUF, 1), JE_ABRUF)
  const druckerId = 'druckerId' in wer ? wer.druckerId : null
  const ziele = 'ziele' in wer ? wer.ziele : null
  if (druckerId) {
    await verfallenLassen(druckerId)
    const [d] = await sql<{ pausiert: boolean }[]>`
      update drucker set zuletzt_abgeholt_am = now() where id = ${druckerId} returning pausiert`
    if (d?.pausiert) return []
  }
  const gesperrt = await sql<{ id: string }[]>`
    with frei as (
      select id from druckauftraege
      where status = 'offen'
        and (abgeholt_am is null
             or abgeholt_am < now() - make_interval(mins => ${ABHOL_SPERRE_MINUTEN}))
        and (case when ${druckerId}::uuid is not null
               then drucker_id = ${druckerId}::uuid
               else drucker_id is null
                    and (${ziele}::text[] is null or ziel = any(${ziele}::text[])) end)
      order by prio desc, created_at
      limit ${menge}
      for update skip locked)
    update druckauftraege d set abgeholt_am = now()
    from frei where d.id = frei.id
    returning d.id`
  if (gesperrt.length === 0) return []

  return sql<AbgeholterAuftrag[]>`
    select d.id, d.art, d.ziel, d.shipment_id, d.mo_id, d.picking_id, d.variant_id, d.anzahl,
           d.beleg_ids, s.shipment_number, mo.number as mo_number, pv.sku as variant_sku, s.label_pdf, s.zoll_pdf,
           dr.typ as drucker_typ, dr.breite_mm, dr.hoehe_mm
    from druckauftraege d
    left join shipments s on s.id = d.shipment_id
    left join manufacturing_orders mo on mo.id = d.mo_id
    left join product_variants pv on pv.id = d.variant_id
    left join drucker dr on dr.id = d.drucker_id
    where d.id = any(${gesperrt.map((g) => g.id)}::uuid[])
    order by d.prio desc, d.created_at`
}

/**
 * Verfall (0164): war der Agent eines Druckers länger als VERFALL_MINUTEN
 * weg (PC aus, Programm beendet, Drucker stand), werden die offenen Aufträge
 * aus der Zeit davor nicht mehr still nachgedruckt — am 10.12.2026 kamen so
 * 25 Zettel nachts um 00:13 Uhr. Sie stehen als „verfallen" in der
 * Warteschlange und lassen sich dort mit einem Klick neu drucken. Solange der
 * Agent abholt (auch angehalten), verfällt nichts.
 */
export async function verfallenLassen(druckerId: string): Promise<number> {
  const r = await sql`
    update druckauftraege a
    set status = 'verfallen', beendet_von = 'system',
        fehler = ${`Nicht gedruckt: der Drucker war länger als ${VERFALL_MINUTEN} Minuten nicht erreichbar`}
    from drucker d
    where d.id = ${druckerId} and a.drucker_id = d.id and a.status = 'offen'
      and a.created_at < now() - make_interval(mins => ${VERFALL_MINUTEN})
      and (d.zuletzt_abgeholt_am is null
           or d.zuletzt_abgeholt_am < now() - make_interval(mins => ${VERFALL_MINUTEN}))`
  return r.count
}

/** Wie viele Seiten bzw. Etiketten ein Auftrag etwa hat — der Agent bemisst daran seine Geduld. */
export function seitenVon(job: Pick<AbgeholterAuftrag, 'beleg_ids' | 'anzahl'>): number {
  return Math.max(1, job.beleg_ids?.length ?? 0, job.anzahl ?? 1)
}

/** Das druckfertige PDF eines Auftrags samt Dateiname. */
export async function auftragsPdf(
  job: AbgeholterAuftrag,
): Promise<{ pdf: Buffer; dateiname: string }> {
  switch (job.art) {
    case 'label':
      // Ein Label-Auftrag ohne gespeichertes PDF ist nicht druckbar — der
      // Aufrufer quittiert ihn sofort als Fehler.
      if (!job.label_pdf) throw new Error('Kein Label-PDF an der Sendung gespeichert')
      return { pdf: Buffer.from(job.label_pdf), dateiname: `${job.shipment_number}.pdf` }
    case 'zolldokument':
      if (!job.zoll_pdf) throw new Error('Kein Zolldokument an der Sendung gespeichert')
      return { pdf: Buffer.from(job.zoll_pdf), dateiname: `zoll-${job.shipment_number}.pdf` }
    case 'zettel': {
      // Der A4-Fertigungszettel ist seit 2026-11-29 derselbe Zettel wie auf dem
      // großen Etikett (Kacheln, zwei Barcodes), auf DIN A4 gezogen — die alte
      // Seite mit der ganzen Stückliste war in der Werkstatt zu überladen.
      // Erst hier geladen: das PDF-Modul braucht nur, wer wirklich rendert.
      const { fertigungsetiketten } = await import('./etiketten')
      const { A4_FORMAT_MM, etikettFormat } = await import('./etikett-layout')
      const moIds = job.beleg_ids?.length ? job.beleg_ids : [job.mo_id!]
      return {
        pdf: await fertigungsetiketten(moIds, etikettFormat(A4_FORMAT_MM.breite, A4_FORMAT_MM.hoehe)),
        dateiname:
          moIds.length > 1
            ? `${moIds.length}-zettel-ab-${(job.mo_number ?? 'zettel').replaceAll('/', '-')}.pdf`
            : `${(job.mo_number ?? 'zettel').replaceAll('/', '-')}.pdf`,
      }
    }
    case 'packzettel': {
      const { packzettelPdf } = await import('@/modules/versand/packzettel-pdf')
      const pickingIds = job.beleg_ids?.length ? job.beleg_ids : [job.picking_id!]
      return {
        pdf: await packzettelPdf(pickingIds),
        dateiname:
          pickingIds.length > 1
            ? `${pickingIds.length}-packzettel-${job.picking_id!.slice(0, 8)}.pdf`
            : `packzettel-${job.picking_id!.slice(0, 8)}.pdf`,
      }
    }
    case 'fertigungsetikett': {
      // Etiketten im Format des Zieldruckers (breite_mm × hoehe_mm), sonst 100 × 50 mm.
      const { fertigungsetiketten } = await import('./etiketten')
      const { etikettFormat } = await import('./etikett-layout')
      return {
        pdf: await fertigungsetiketten([job.mo_id!], etikettFormat(job.breite_mm, job.hoehe_mm)),
        dateiname: `etikett-${(job.mo_number ?? 'fertigung').replaceAll('/', '-')}.pdf`,
      }
    }
    case 'artikeletikett': {
      // Die Kopien stecken als Seiten im PDF — die Agenten drucken jedes PDF einmal.
      const { artikeletiketten } = await import('./etiketten')
      const { etikettFormat } = await import('./etikett-layout')
      return {
        pdf: await artikeletiketten(
          [{ variantId: job.variant_id!, anzahl: job.anzahl }],
          etikettFormat(job.breite_mm, job.hoehe_mm),
        ),
        dateiname: `artikeletikett-${job.variant_sku ?? job.variant_id!.slice(0, 8)}-${job.anzahl}x.pdf`,
      }
    }
    default:
      throw new Error(`Druckart „${job.art}" kann diese Version noch nicht drucken`)
  }
}

/** Nicht druckbar: sofort als Fehler quittieren, damit er nicht ewig kreist. */
export async function auftragFehlgeschlagen(id: string, err: unknown): Promise<void> {
  await sql`update druckauftraege
    set status = 'fehler',
        fehler = ${(err instanceof Error ? err.message : String(err)).slice(0, 500)}
    where id = ${id}`
}

/**
 * Herzschlag eines Drucker-Agenten; liefert den Drucker oder null, wenn es
 * ihn nicht (mehr) gibt. Ein abgeschalteter Drucker meldet sich weiter,
 * bekommt aber keine Aufträge.
 */
export async function druckerMeldetSich(
  druckerId: string,
): Promise<{ id: string; aktiv: boolean } | null> {
  const [d] = await sql<{ id: string; aktiv: boolean }[]>`
    update drucker set zuletzt_gesehen = now()
    where id = ${druckerId}
    returning id, aktiv`
  return d ?? null
}

/**
 * Aktive Drucker, deren Agent sich länger als `minuten` nicht gemeldet hat
 * (oder nie) — die Druckbrücken-Sonde des Dienste-Wächters meldet sie.
 */
export async function stilleDrucker(
  minuten: number,
): Promise<{ name: string; zuletzt_gesehen: string | null }[]> {
  return sql<{ name: string; zuletzt_gesehen: string | null }[]>`
    select name, zuletzt_gesehen::text as zuletzt_gesehen from drucker
    where aktiv
      and (zuletzt_gesehen is null
           or zuletzt_gesehen < now() - make_interval(mins => ${minuten}))
    order by name`
}

/** Gibt es aktive Drucker? Dann zählt deren Herzschlag, nicht der der Alt-Agenten. */
export async function aktiveDruckerVorhanden(): Promise<boolean> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from drucker where aktiv`
  return n > 0
}

/**
 * Zustandsmeldung eines Agenten (0164): was Windows über den Drucker sagt und
 * welchen Auftrag der Agent gerade druckt. Hält den Herzschlag und die Sperre
 * des laufenden Auftrags frisch (ein langer Sammeldruck wird nicht nach zwei
 * Minuten ein zweites Mal angeboten) und antwortet mit den Befehlen aus KRNL:
 * angehalten, zurücksetzen, den laufenden Auftrag abbrechen.
 */
export async function zustandMelden(
  druckerId: string,
  zustand: DruckerZustand,
  laufendId: string | null,
): Promise<{
  aktiv: boolean
  pausiert: boolean
  zuruecksetzen: boolean
  /** Der laufende Auftrag wurde in KRNL abgebrochen — aus Windows entfernen. */
  abbrechen: boolean
  /** Offene Aufträge am Drucker (für das Tray-Programm). */
  wartend: number
  /** Name unter Windows laut KRNL — der Agent übernimmt ihn, ein neues Paket braucht es dafür nicht. */
  druckername: string | null
} | null> {
  // Erst verfallen lassen (zählt die Zeit seit der letzten Druckbereitschaft),
  // dann die Bereitschaft fortschreiben: Agenten mit Zustandsmeldung fragen
  // die Abholstelle nur, wenn etwas wartet — ihre Bereitschaft steht hier.
  await verfallenLassen(druckerId)
  const druckbereit = zustand.bereit !== false
  const [d] = await sql<{ aktiv: boolean; pausiert: boolean; zuruecksetzen: boolean; wartend: number; druckername: string | null }[]>`
    update drucker
    set zustand = ${sql.json({ ...zustand, laufend: laufendId })}, zustand_am = now(), zuletzt_gesehen = now(),
        zuletzt_abgeholt_am = case when ${druckbereit} then now() else zuletzt_abgeholt_am end
    where id = ${druckerId}
    returning aktiv, pausiert, druckername,
      (reset_angefordert_am is not null
        and (reset_erledigt_am is null or reset_erledigt_am < reset_angefordert_am)) as zuruecksetzen,
      (select count(*) from druckauftraege a
        where a.drucker_id = drucker.id and a.status = 'offen')::int as wartend`
  if (!d) return null
  let abbrechen = false
  if (laufendId) {
    const [job] = await sql<{ status: string }[]>`
      update druckauftraege set abgeholt_am = case when status = 'offen' then now() else abgeholt_am end
      where id = ${laufendId} and drucker_id = ${druckerId}
      returning status`
    abbrechen = !job || job.status !== 'offen'
  }
  return { ...d, abbrechen }
}

/** Der Agent hat die Windows-Warteschlange des Druckers geleert (0164). */
export async function zuruecksetzenErledigt(druckerId: string): Promise<void> {
  await sql`update drucker set reset_erledigt_am = now() where id = ${druckerId}`
}
