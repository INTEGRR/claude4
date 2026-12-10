import 'server-only'
import { sql } from '@/db/client'
import {
  MAIL_ANLAESSE,
  type MailAnlass,
  type MailBelegModell,
} from '@/modules/shared/mail-verlauf'

/**
 * Mailverlauf (0163): jede E-Mail, die KRNL über sendMail verschickt oder
 * verschicken wollte — mit Inhalt, Anlass und Beleg. Geschrieben wird an
 * genau einer Stelle (sendMail ruft mailProtokollieren), gelesen von der
 * Karte „E-Mails vom System" an den Belegen und im Kunden-Cockpit.
 *
 * Wie das Transaktionsprotokoll darf der Verlauf den Versand nie brechen:
 * Fehler beim Schreiben werden verschluckt.
 */

export interface MailBezug {
  anlass: MailAnlass
  modell?: MailBelegModell
  recordId?: string | null
}

export type MailStatus = 'gesendet' | 'nicht_versendet' | 'fehler'

export interface SystemMail {
  id: string
  an: string
  betreff: string
  html: string | null
  anhaenge: string[]
  anlass: string
  empfaenger: string
  modell: string | null
  record_id: string | null
  beleg_nummer: string | null
  status: MailStatus
  fehler: string | null
  created_at: string
}

/** Nummer und Kontakt des Belegs — für die Anzeige und das Kunden-Cockpit. */
async function belegInfo(
  modell: MailBelegModell,
  id: string,
): Promise<{ nummer: string | null; partner_id: string | null }> {
  const lesen: Record<MailBelegModell, () => Promise<{ nummer: string | null; partner_id: string | null }[]>> = {
    vorgang: () => sql`select number as nummer, partner_id from vorgaenge where id = ${id}`,
    repair_order: () => sql`select number as nummer, partner_id from repair_orders where id = ${id}`,
    sales_order: () => sql`select number as nummer, partner_id from sales_orders where id = ${id}`,
    stock_picking: () => sql`select number as nummer, partner_id from stock_pickings where id = ${id}`,
    retoure: () => sql`select nummer, partner_id from retouren where id = ${id}`,
    purchase_order: () => sql`select number as nummer, vendor_id as partner_id from purchase_orders where id = ${id}`,
  }
  const [zeile] = await lesen[modell]()
  return zeile ?? { nummer: null, partner_id: null }
}

export async function mailProtokollieren(
  mail: { to: string; subject: string; html: string; attachments?: { filename: string }[]; bezug: MailBezug },
  status: MailStatus,
  fehler?: string | null,
): Promise<void> {
  try {
    const { anlass, modell, recordId } = mail.bezug
    const beleg = modell && recordId ? await belegInfo(modell, recordId) : null
    await sql`
      insert into system_mails
        (an, betreff, html, anhaenge, anlass, empfaenger, modell, record_id, beleg_nummer,
         partner_id, status, fehler)
      values (${mail.to}, ${mail.subject}, ${mail.html},
              ${(mail.attachments ?? []).map((a) => a.filename)},
              ${anlass}, ${MAIL_ANLAESSE[anlass].empfaenger},
              ${beleg ? modell! : null}, ${beleg ? recordId! : null}, ${beleg?.nummer ?? null},
              ${beleg?.partner_id ?? null}, ${status}, ${fehler?.slice(0, 2000) ?? null})`
  } catch (err) {
    console.warn('[mail] Verlauf konnte nicht geschrieben werden', err)
  }
}

const SPALTEN = sql`
  m.id, m.an, m.betreff, m.html, m.anhaenge, m.anlass, m.empfaenger, m.modell, m.record_id,
  m.beleg_nummer, m.status, m.fehler, m.created_at`

/**
 * Mails eines Belegs — samt denen der Belege, die fachlich dazugehören:
 * die Reparaturanfrage zeigt auch die Mails ihres Reparaturauftrags (und
 * umgekehrt), der Verkaufsauftrag die seiner Rücksendungen, die Lieferung
 * die der Rücksendung, deren Rück-Transfer sie ist.
 */
export async function mailsZuBeleg(modell: MailBelegModell, id: string): Promise<SystemMail[]> {
  return sql<SystemMail[]>`
    with bezug (modell, id) as (
      select ${modell}::text, ${id}::uuid
      union
      select 'repair_order', r.id from repair_orders r
       where ${modell} = 'vorgang' and r.origin_model = 'vorgang' and r.origin_id = ${id}
      union
      select 'vorgang', r.origin_id from repair_orders r
       where ${modell} = 'repair_order' and r.id = ${id} and r.origin_model = 'vorgang'
      union
      select 'retoure', rt.id from retouren rt
       where (${modell} = 'sales_order' and rt.sales_order_id = ${id})
          or (${modell} = 'stock_picking' and rt.picking_id = ${id})
    )
    select ${SPALTEN}
    from system_mails m
    join bezug b on b.modell = m.modell and b.id = m.record_id
    order by m.created_at desc
    limit 100`
}

/**
 * Alle Mails an einen Kunden: über den Kontakt am Beleg (auch Unterkontakte)
 * oder über eine seiner Mail-Adressen — eine Reparaturanfrage hat noch
 * keinen Kontakt, ihre Eingangsbestätigung gehört trotzdem zum Kunden.
 */
export async function mailsZuKunde(partnerId: string): Promise<SystemMail[]> {
  return sql<SystemMail[]>`
    with kunde as (
      select id, lower(email) as email from partners where id = ${partnerId} or parent_id = ${partnerId}
    ), adressen as (
      select email from kunde where email is not null and email <> ''
      union
      select lower(a.email) from partner_adressen a where a.partner_id in (select id from kunde)
    )
    select ${SPALTEN}
    from system_mails m
    where m.partner_id in (select id from kunde)
       or lower(m.an) in (select email from adressen)
    order by m.created_at desc
    limit 100`
}
