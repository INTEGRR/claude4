import { sql, tx } from '@/db/client'
import { historieAnstossen, postfachWaehlen, supportAbgleichen } from '@/modules/support/abgleich'
import { helpscoutKonfiguriert } from '@/modules/support/helpscout-token'
import { plural } from '@/modules/shared/format'
import type { AktionsErgebnis, AktionsKontext } from './typen.ts'

/** Ausführung Support (0162): Kunden zuordnen, Handgriffe am Help-Scout-Abgleich. Sendet nichts. */

export async function kundeZuordnen(
  p: { partner_id: string; adresse_merken: boolean },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const ticketId = ctx.recordId!
  const [partner] = await sql<{ id: string; name: string }[]>`
    select coalesce(h.id, p.id) as id, coalesce(h.name, p.name) as name
    from partners p left join partners h on h.id = p.parent_id
    where p.id = ${p.partner_id}`
  if (!partner) throw new Error('Kontakt nicht gefunden.')

  return tx(async (t) => {
    const [ticket] = await t<{ kunde_email: string | null; nummer: string }[]>`
      update support_tickets set partner_id = ${partner.id}, zugeordnet_durch = 'mensch'
      where id = ${ticketId}
      returning kunde_email, nummer`
    if (!ticket) throw new Error('Ticket nicht gefunden.')
    await t`update partners set is_customer = true where id = ${partner.id} and not is_customer`

    let gemerkt = false
    const email = ticket.kunde_email?.trim().toLowerCase()
    if (p.adresse_merken && email) {
      const [stamm] = await t<{ id: string }[]>`
        select id from partners where id = ${partner.id} and lower(email) = ${email}`
      const [vorhanden] = await t<{ partner_id: string; name: string }[]>`
        select a.partner_id, k.name from partner_adressen a join partners k on k.id = a.partner_id
        where a.email = ${email}`
      if (vorhanden && vorhanden.partner_id !== partner.id) {
        throw new Error(`Die Adresse ${email} gehört schon zu ${vorhanden.name} — bitte dort prüfen.`)
      }
      if (!stamm && !vorhanden) {
        await t`insert into partner_adressen (partner_id, email, notiz, erfasst_von)
                values (${partner.id}, ${email}, ${`aus Ticket ${ticket.nummer}`}, ${ctx.actor})`
        gemerkt = true
      }
    }
    return {
      text: `Ticket ${ticket.nummer} ist ${partner.name} zugeordnet${gemerkt ? ' — Adresse gemerkt' : ''}.`,
      recordId: ticketId,
    }
  })
}

export async function zuordnungLoesen(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  const [ticket] = await sql<{ nummer: string }[]>`
    update support_tickets set partner_id = null, sales_order_id = null, zugeordnet_durch = 'mensch'
    where id = ${ctx.recordId!}
    returning nummer`
  if (!ticket) throw new Error('Ticket nicht gefunden.')
  return { text: `Zuordnung von Ticket ${ticket.nummer} gelöst.`, recordId: ctx.recordId }
}

function angebunden() {
  if (!helpscoutKonfiguriert()) {
    throw new Error('Help Scout ist nicht angebunden — HELPSCOUT_APP_ID und HELPSCOUT_APP_SECRET setzen.')
  }
}

export async function supportAbgleichenAusfuehren(_p: object, _ctx: AktionsKontext): Promise<AktionsErgebnis> {
  angebunden()
  const r = await supportAbgleichen(20_000)
  if (r.postfachFehlt) throw new Error('Das Help-Scout-Konto hat mehrere Postfächer — bitte zuerst eines wählen.')
  if (r.erstlauf) {
    return { text: 'Abgleich eingerichtet: Neues wird ab jetzt mitgelesen, die alten Tickets kommen im Hintergrund.', daten: { ...r } }
  }
  const teile = [
    `${plural(r.tickets, 'Ticket', 'Tickets')} gelesen`,
    r.neu ? `${r.neu} neu` : '',
    r.nachrichten ? `${plural(r.nachrichten, 'neue Nachricht', 'neue Nachrichten')}` : '',
    r.zugeordnet ? `${r.zugeordnet} zugeordnet` : '',
    r.weiter ? 'weitere folgen beim nächsten Lauf' : '',
    r.fehler.length ? `${r.fehler.length} Fehler: ${r.fehler[0]}` : '',
  ].filter(Boolean)
  return { text: `Support abgeglichen: ${teile.join(', ')}.`, daten: { ...r } }
}

export async function supportHistorieStarten(_p: object, _ctx: AktionsKontext): Promise<AktionsErgebnis> {
  angebunden()
  await historieAnstossen()
  return { text: 'Die Übernahme der alten Tickets läuft im Hintergrund — der Fortschritt steht auf der Support-Seite.' }
}

export async function supportPostfachWaehlen(p: { postfach_id: string }, _ctx: AktionsKontext): Promise<AktionsErgebnis> {
  angebunden()
  const postfach = await postfachWaehlen(p.postfach_id)
  return { text: `KRNL liest jetzt das Postfach „${postfach.name}" mit.` }
}
