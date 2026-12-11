import 'server-only'
import { sql } from '@/db/client'
import { druckbrueckeAktiv } from '@/modules/versand/druckbruecke'
import { type DruckerLage, type DruckerZustand, druckerLage } from './lage'
import { type Druckart, DRUCKART_LABELS, type Druckweg, druckerFuer } from './routing'

/**
 * Drucken über die Druckbrücke — ein Weg für alle Dokumente (0087,
 * Entscheidungslog 2026-09-29): Arbeitsplatz des Geräts → Druckweg der
 * Druckart → Drucker; ohne eigenen Weg der Ersatzdrucker; ohne beides öffnet
 * das PDF im Browser (der Aufrufer liefert dann den Link).
 *
 * Solange noch KEIN Drucker angelegt ist, läuft die Brücke wie vor 0087 über
 * die alten Ziele („labeldrucker"/„zetteldrucker") — bestehende Agenten
 * drucken weiter, bis die Arbeitsplätze eingerichtet sind.
 */

export interface ZielDrucker {
  id: string
  name: string
  typ: 'label' | 'a4'
  breiteMm: number | null
  hoeheMm: number | null
  dhlFormat: string | null
  /** Arbeitsplatz, an dem der Drucker steht. */
  ort: string | null
  /** true = der Platz hat keinen eigenen Weg, der Ersatzdrucker springt ein. */
  ersatz: boolean
  druckart: Druckart
  /** Arbeitsplatz, von dem gedruckt wird (für Meldung und Auftrag). */
  arbeitsplatzId: string | null
  arbeitsplatzName: string | null
  /** Lage des Druckers beim Einreihen (0164) — die Meldung sagt ehrlich, ob er gerade druckt. */
  lage: DruckerLage
  /** Offene Aufträge, die schon vor diesem am Drucker warten. */
  wartend: number
}

export type Beleg =
  | { art: 'label'; shipmentId: string }
  /** Zolldokument CN23 einer Drittland-Sendung (0157) — A4, kommt mit ins Paket. */
  | { art: 'zolldokument'; shipmentId: string }
  /** `belegIds` = Sammeldruck (0164): mehrere Zettel in EINEM Auftrag, moId ist der erste. */
  | { art: 'zettel' | 'fertigungsetikett'; moId: string; belegIds?: string[] }
  | { art: 'packzettel'; pickingId: string; belegIds?: string[] }
  | { art: 'artikeletikett'; variantId: string; anzahl?: number }

/**
 * Der Zieldrucker für eine Druckart am Arbeitsplatz des Geräts — oder null,
 * wenn nicht über konfigurierte Drucker gedruckt wird (Brücke aus, noch
 * keine Drucker angelegt, oder weder eigener Weg noch Ersatz).
 */
export async function zielDrucker(
  arbeitsplatzId: string | null | undefined,
  druckart: Druckart,
): Promise<ZielDrucker | null> {
  if (!(await druckbrueckeAktiv())) return null

  // Ein abgeschalteter oder gelöschter Arbeitsplatz zählt wie keiner.
  const [platz] = arbeitsplatzId
    ? await sql<{ id: string; name: string }[]>`
        select id, name from work_centers where id = ${arbeitsplatzId} and active`
    : []

  const wege = await sql<Druckweg[]>`
    select w.work_center_id, w.druckart, w.drucker_id
    from arbeitsplatz_druckwege w
    join drucker d on d.id = w.drucker_id and d.aktiv
    where w.druckart = ${druckart}`
  const treffer = druckerFuer(wege, platz?.id ?? null, druckart)
  if (!treffer) return null

  const [d] = await sql<
    {
      id: string
      name: string
      typ: 'label' | 'a4'
      breite_mm: string | null
      hoehe_mm: string | null
      dhl_format: string | null
      ort: string | null
      pausiert: boolean
      zuletzt_gesehen: string | null
      zustand: DruckerZustand | null
      zustand_am: string | null
      offen: number
    }[]
  >`
    select d.id, d.name, d.typ, d.breite_mm, d.hoehe_mm, d.dhl_format, w.name as ort,
           d.pausiert, d.zuletzt_gesehen::text as zuletzt_gesehen, d.zustand,
           d.zustand_am::text as zustand_am,
           (select count(*) from druckauftraege a
             where a.drucker_id = d.id and a.status = 'offen')::int as offen
    from drucker d left join work_centers w on w.id = d.work_center_id
    where d.id = ${treffer.druckerId}`
  if (!d) return null
  return {
    id: d.id,
    name: d.name,
    typ: d.typ,
    breiteMm: d.breite_mm === null ? null : Number(d.breite_mm),
    hoeheMm: d.hoehe_mm === null ? null : Number(d.hoehe_mm),
    dhlFormat: d.dhl_format,
    ort: d.ort,
    ersatz: treffer.ersatz,
    druckart,
    arbeitsplatzId: platz?.id ?? null,
    arbeitsplatzName: platz?.name ?? null,
    lage: druckerLage({ aktiv: true, ...d }),
    wartend: d.offen,
  }
}

/** Gibt es überhaupt eingerichtete Drucker? Sonst gilt der Brückenweg vor 0087. */
async function druckerEingerichtet(): Promise<boolean> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from drucker where aktiv`
  return n > 0
}

/**
 * Klartext für die Meldung nach dem Einreihen. Ehrlich seit 2026-12-11: der
 * Auftrag ist GESCHICKT, nicht gedruckt — ob Papier kommt, zeigt die Seite
 * „Druck". Steht der Drucker, sagt es die Meldung gleich dazu.
 */
export function druckMeldung(z: ZielDrucker): string {
  const wo = z.ort ? ` (${z.ort})` : ''
  const platz = z.arbeitsplatzName
    ? `${z.arbeitsplatzName} hat keinen Drucker für ${DRUCKART_LABELS[z.druckart]}`
    : 'dieser PC hat keinen Arbeitsplatz'
  const ziel = z.ersatz
    ? `An ${z.name}${wo} geschickt — Ersatzdrucker, ${platz}.`
    : `An ${z.name}${wo} geschickt.`
  if (z.lage.ampel === 'fehler') return `${ziel} ACHTUNG, der Drucker druckt gerade nicht: ${z.lage.text}`
  if (z.lage.wort === 'angehalten') return `${ziel} Der Drucker ist angehalten — gedruckt wird nach „Weiter" (Seite „Druck").`
  if (z.wartend > 0) return `${ziel} ${z.wartend} davor in der Warteschlange.`
  return ziel
}

/**
 * Reiht einen Druckauftrag für den Zieldrucker ein — idempotent, solange für
 * denselben Beleg am selben Drucker noch ein offener Auftrag wartet
 * (Doppelklick druckt nicht doppelt; nach dem Druck darf erneut gedruckt
 * werden). Liefert false, wenn der Auftrag schon wartete.
 */
export async function druckEinreihen(
  ziel: ZielDrucker,
  beleg: Beleg,
  von: string,
): Promise<boolean> {
  const shipmentId = beleg.art === 'label' || beleg.art === 'zolldokument' ? beleg.shipmentId : null
  const moId = beleg.art === 'zettel' || beleg.art === 'fertigungsetikett' ? beleg.moId : null
  const pickingId = beleg.art === 'packzettel' ? beleg.pickingId : null
  const variantId = beleg.art === 'artikeletikett' ? beleg.variantId : null
  const belegIds =
    (beleg.art === 'zettel' || beleg.art === 'packzettel') && beleg.belegIds && beleg.belegIds.length > 1
      ? beleg.belegIds
      : null
  const anzahl = beleg.art === 'artikeletikett' ? Math.max(1, Math.min(500, beleg.anzahl ?? 1)) : 1
  const altesZiel = beleg.art === 'label' ? 'labeldrucker' : beleg.art === 'zettel' ? 'zetteldrucker' : beleg.art

  const eingefuegt = await sql`
    insert into druckauftraege (
      art, shipment_id, mo_id, picking_id, variant_id, anzahl, ziel,
      drucker_id, arbeitsplatz_id, angefordert_von, beleg_ids)
    select ${beleg.art}, ${shipmentId}, ${moId}, ${pickingId}, ${variantId}, ${anzahl},
           ${altesZiel}, ${ziel.id}, ${ziel.arbeitsplatzId}, ${von}, ${belegIds}::uuid[]
    where not exists (
      select 1 from druckauftraege
      where status = 'offen' and drucker_id = ${ziel.id} and art = ${beleg.art}
        and shipment_id is not distinct from ${shipmentId}
        and mo_id is not distinct from ${moId}
        and picking_id is not distinct from ${pickingId}
        and variant_id is not distinct from ${variantId}
        and beleg_ids is not distinct from ${belegIds}::uuid[])`
  return eingefuegt.count > 0
}

/**
 * Ergebnis eines Druckwunschs: eingereiht (mit Meldung) oder PDF im Browser.
 * Das Feld heißt aus der Zeit vor 0164 `gedruckt` — gemeint ist „am Drucker
 * eingereiht"; ob Papier kommt, weiß erst die Warteschlange.
 * `wartete` = derselbe Auftrag lag schon offen am Drucker (nicht doppelt eingereiht).
 */
export type DruckErgebnis =
  | { gedruckt: true; meldung: string; wartete?: true }
  | { gedruckt: false }

/**
 * Der eine Einstieg für Druckaktionen: am Zieldrucker einreihen, sonst — nur
 * für Labels und Fertigungszettel, und nur solange keine Drucker angelegt
 * sind — über die alten Ziele, sonst Browser. `ziel` darf vorab ermittelt
 * übergeben werden (das DHL-Label braucht das Format schon beim Erzeugen).
 */
export async function drucken(
  druckart: Druckart,
  beleg: Beleg,
  kontext: { arbeitsplatzId?: string | null; von: string },
  ziel?: ZielDrucker | null,
): Promise<DruckErgebnis> {
  const z = ziel === undefined ? await zielDrucker(kontext.arbeitsplatzId, druckart) : ziel
  if (z) {
    const neu = await druckEinreihen(z, beleg, kontext.von)
    const meldung = druckMeldung(z)
    return neu ? { gedruckt: true, meldung } : { gedruckt: true, meldung, wartete: true }
  }

  if ((beleg.art === 'label' || beleg.art === 'zettel') && (await druckbrueckeAktiv())) {
    if (!(await druckerEingerichtet())) {
      const shipmentId = beleg.art === 'label' ? beleg.shipmentId : null
      const moId = beleg.art === 'zettel' ? beleg.moId : null
      const altesZiel = beleg.art === 'label' ? 'labeldrucker' : 'zetteldrucker'
      await sql`
        insert into druckauftraege (art, shipment_id, mo_id, ziel, angefordert_von)
        select ${beleg.art}, ${shipmentId}, ${moId}, ${altesZiel}, ${kontext.von}
        where not exists (
          select 1 from druckauftraege
          where status = 'offen' and drucker_id is null and art = ${beleg.art}
            and shipment_id is not distinct from ${shipmentId}
            and mo_id is not distinct from ${moId})`
      return { gedruckt: true, meldung: 'An die Druckbrücke geschickt.' }
    }
  }
  return { gedruckt: false }
}

/**
 * Zolldokument (CN23) einer Drittland-Sendung drucken (0157): auf dem
 * A4-Drucker des Platzes — derselbe Weg wie der Packzettel. Ohne Drucker
 * steht in der Meldung, dass es von Hand ausgedruckt werden muss; das PDF
 * liegt an der Sendung (/api/label/<id>?dok=zoll). Nie still: das CN23
 * gehört ins Paket.
 */
export async function zolldokumentDrucken(
  shipmentId: string,
  kontext: { arbeitsplatzId?: string | null; von: string },
): Promise<string> {
  const druck = await drucken('packzettel', { art: 'zolldokument', shipmentId }, kontext)
  return druck.gedruckt
    ? `Zolldokument (CN23): ${druck.meldung.replace(/^An /, 'an ')} Bitte ins Paket legen.`
    : 'Zolldokument (CN23) liegt an der Sendung — bitte ausdrucken (Versand › Sendungen › „Zoll") und ins Paket legen.'
}
