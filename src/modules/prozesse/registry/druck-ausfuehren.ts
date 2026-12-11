import { sql } from '@/db/client'
import { canWrite } from '@/modules/auth/permissions'
import { DRUCK_BEREICHE } from './druck.ts'
import type { AktionsErgebnis, AktionsKontext } from './typen.ts'

/**
 * Ausführung der Warteschlangen-Aktionen (0164). Der Torwächter prüft den
 * Bereich 'fehler' (jede Rolle) — wer wirklich druckt, prüft `darfDrucken`.
 */

function darfDrucken(ctx: AktionsKontext): void {
  const rollen = ctx.rollen ?? ctx.role
  if (!DRUCK_BEREICHE.some((b) => canWrite(rollen, b, ctx.befugnisse ?? []))) {
    throw new Error('Dafür fehlt Ihrer Rolle die Berechtigung')
  }
}

interface AuftragKurz {
  id: string
  status: string
  drucker_id: string | null
  drucker: string | null
  abgeholt: boolean
}

async function auftrag(id: string): Promise<AuftragKurz> {
  const [a] = await sql<AuftragKurz[]>`
    select a.id, a.status, a.drucker_id, d.name as drucker,
           (a.abgeholt_am is not null and a.abgeholt_am > now() - interval '2 minutes') as abgeholt
    from druckauftraege a left join drucker d on d.id = a.drucker_id
    where a.id = ${id}`
  if (!a) throw new Error('Druckauftrag nicht gefunden.')
  return a
}

export async function auftragAbbrechen(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  darfDrucken(ctx)
  const a = await auftrag(ctx.recordId!)
  const r = await sql`
    update druckauftraege
    set status = 'abgebrochen', beendet_von = ${ctx.actor}, fehler = ${`Abgebrochen von ${ctx.actor}`}
    where id = ${a.id} and status = 'offen'`
  if (r.count === 0) throw new Error('Der Auftrag wartet nicht mehr — er ist schon gedruckt oder beendet.')
  return {
    text: a.abgeholt
      ? `Abgebrochen. Der Auftrag lag schon beim Drucker „${a.drucker ?? '?'}" — das Druck-Programm entfernt ihn aus Windows; was der Drucker schon hat, stoppt nur die Abbruch-Taste am Gerät.`
      : 'Abgebrochen — der Auftrag wird nicht gedruckt.',
    recordId: a.id,
  }
}

export async function alleAbbrechen(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  darfDrucken(ctx)
  const [d] = await sql<{ name: string }[]>`select name from drucker where id = ${ctx.recordId!}`
  if (!d) throw new Error('Drucker nicht gefunden.')
  const r = await sql`
    update druckauftraege
    set status = 'abgebrochen', beendet_von = ${ctx.actor}, fehler = ${`Abgebrochen von ${ctx.actor}`}
    where drucker_id = ${ctx.recordId!} and status = 'offen'`
  // Was schon in Windows liegt, räumt der Agent ab.
  await sql`update drucker set reset_angefordert_am = now() where id = ${ctx.recordId!}`
  return {
    text: `${r.count} Auftrag/Aufträge an „${d.name}" abgebrochen; die Windows-Warteschlange wird geleert.`,
    recordId: ctx.recordId,
  }
}

export async function druckerAnhalten(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  darfDrucken(ctx)
  // Beim Fortsetzen zählt die Pause nicht als Ausfall — sonst verfiele alles Gesammelte.
  const [d] = await sql<{ name: string; pausiert: boolean; offen: number }[]>`
    update drucker
    set pausiert = not pausiert,
        zuletzt_abgeholt_am = case when pausiert then now() else zuletzt_abgeholt_am end
    where id = ${ctx.recordId!}
    returning name, pausiert,
      (select count(*) from druckauftraege a
        where a.drucker_id = drucker.id and a.status = 'offen')::int as offen`
  if (!d) throw new Error('Drucker nicht gefunden.')
  return {
    text: d.pausiert
      ? `„${d.name}" ist angehalten — Aufträge sammeln sich, gedruckt wird nach „Weiter".`
      : `„${d.name}" druckt weiter${d.offen > 0 ? ` — ${d.offen} Auftrag/Aufträge warten` : ''}.`,
    recordId: ctx.recordId,
  }
}

export async function auftragVorziehen(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  darfDrucken(ctx)
  const a = await auftrag(ctx.recordId!)
  if (a.status !== 'offen') throw new Error('Nur wartende Aufträge lassen sich vorziehen.')
  await sql`
    update druckauftraege
    set prio = 1 + coalesce((
      select max(prio) from druckauftraege o
      where o.status = 'offen' and o.drucker_id is not distinct from ${a.drucker_id}), 0)
    where id = ${a.id}`
  return { text: 'Vorgezogen — der Auftrag druckt als nächster.', recordId: a.id }
}

export async function auftragNeuDrucken(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  darfDrucken(ctx)
  const a = await auftrag(ctx.recordId!)
  if (a.status === 'offen') throw new Error('Der Auftrag wartet noch — er wird gedruckt, sobald der Drucker frei ist.')
  if (!a.drucker_id) throw new Error('Der Drucker dieses Auftrags existiert nicht mehr — bitte am Beleg neu drucken.')
  const [neu] = await sql<{ id: string }[]>`
    insert into druckauftraege (
      art, shipment_id, mo_id, picking_id, variant_id, anzahl, ziel, drucker_id,
      arbeitsplatz_id, angefordert_von, beleg_ids, neudruck_von)
    select art, shipment_id, mo_id, picking_id, variant_id, anzahl, ziel, drucker_id,
           ${ctx.arbeitsplatzId ?? null}, ${ctx.actor}, beleg_ids, id
    from druckauftraege alt
    where alt.id = ${a.id}
      and not exists (
        select 1 from druckauftraege o
        where o.status = 'offen' and o.neudruck_von = alt.id)
    returning id`
  if (!neu) throw new Error('Der Neudruck dieses Auftrags wartet schon in der Warteschlange.')
  return { text: `Noch einmal an „${a.drucker ?? 'Drucker'}" geschickt.`, recordId: neu.id }
}

export async function druckerZuruecksetzen(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  darfDrucken(ctx)
  const [d] = await sql<{ name: string }[]>`
    update drucker set reset_angefordert_am = now() where id = ${ctx.recordId!} returning name`
  if (!d) throw new Error('Drucker nicht gefunden.')
  return {
    text: `„${d.name}" wird zurückgesetzt — das Druck-Programm am PC leert die Windows-Warteschlange. Das dauert einige Sekunden.`,
    recordId: ctx.recordId,
  }
}
