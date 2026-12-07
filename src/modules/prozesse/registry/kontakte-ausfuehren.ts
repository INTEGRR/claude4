import { sql } from '@/db/client'
import type { AktionsErgebnis, AktionsKontext } from './typen.ts'

/** Ausführung der Kontakt-Aktionen — Fachlogik unverändert aus kontakte/actions.ts. */

/**
 * Anzeigename aus den Teilen: Firmen tragen genau einen Namen, Personen
 * setzen sich aus Vor- und Nachname zusammen (BUG/00013). `name` bleibt die
 * eine Wahrheit für Belege — die Teile sind das, woraus er entsteht.
 */
export function anzeigename(p: {
  name?: string
  vorname?: string
  nachname?: string
  is_company?: boolean
}): string {
  if (p.is_company) return (p.name ?? '').trim()
  const zusammen = `${p.vorname ?? ''} ${p.nachname ?? ''}`.trim()
  return zusammen || (p.name ?? '').trim()
}

export async function partnerAnlegen(
  p: {
    name?: string
    vorname?: string
    nachname?: string
    is_company: boolean
    is_customer: boolean
    is_vendor: boolean
    email?: string
    phone?: string
    street?: string
    house_number?: string
    zip?: string
    city?: string
    country_code: string
    vat?: string
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const name = anzeigename(p)
  const [zeile] = await sql<{ id: string }[]>`
    insert into partners (
      name, vorname, nachname, is_company, is_customer, is_vendor,
      email, phone, street, house_number, zip, city, country_code, vat)
    values (
      ${name}, ${p.is_company ? null : (p.vorname ?? null)},
      ${p.is_company ? null : (p.nachname ?? null)},
      ${p.is_company}, ${p.is_customer}, ${p.is_vendor},
      ${p.email ?? null}, ${p.phone ?? null}, ${p.street ?? null},
      ${p.house_number ?? null}, ${p.zip ?? null}, ${p.city ?? null},
      ${p.country_code.toUpperCase()}, ${p.vat ?? null})
    returning id`

  await sql`select log_event('partner', ${zeile.id}, 'state',
    ${'Kontakt angelegt'}, ${ctx.actor})`
  return { text: `Kontakt „${name}" angelegt.`, recordId: zeile.id, link: `/kontakte/${zeile.id}` }
}

export async function partnerAendern(
  p: {
    name: string
    vorname?: string
    nachname?: string
    is_company: boolean
    is_customer: boolean
    is_vendor: boolean
    email?: string
    phone?: string
    mobile?: string
    website?: string
    street?: string
    house_number?: string
    street2?: string
    zip?: string
    city?: string
    country_code: string
    vat?: string
    ref?: string
    job_title?: string
    company_registry?: string
    user_id?: string
    customer_payment_term_id?: string
    supplier_payment_term_id?: string
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    update partners set
      name = ${anzeigename({ ...p, name: p.name })},
      vorname = ${p.is_company ? null : (p.vorname ?? null)},
      nachname = ${p.is_company ? null : (p.nachname ?? null)},
      is_company = ${p.is_company},
      is_customer = ${p.is_customer},
      is_vendor = ${p.is_vendor},
      email = ${p.email ?? null},
      phone = ${p.phone ?? null},
      mobile = ${p.mobile ?? null},
      website = ${p.website ?? null},
      street = ${p.street ?? null},
      house_number = ${p.house_number ?? null},
      street2 = ${p.street2 ?? null},
      zip = ${p.zip ?? null},
      city = ${p.city ?? null},
      country_code = ${p.country_code},
      vat = ${p.vat ?? null},
      ref = ${p.ref ?? null},
      job_title = ${p.job_title ?? null},
      company_registry = ${p.company_registry ?? null},
      user_id = ${p.user_id ?? null},
      customer_payment_term_id = ${p.customer_payment_term_id ?? null},
      supplier_payment_term_id = ${p.supplier_payment_term_id ?? null}
    where id = ${ctx.recordId!}`
  return { recordId: ctx.recordId }
}

export async function unterkontaktAnlegen(
  p: {
    name: string
    partner_type: string
    email?: string
    phone?: string
    street?: string
    house_number?: string
    zip?: string
    city?: string
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    insert into partners (
      name, parent_id, partner_type, is_company, email, phone,
      street, house_number, zip, city, country_code)
    select
      ${p.name}, ${ctx.recordId!}, ${p.partner_type}, false,
      ${p.email ?? null}, ${p.phone ?? null},
      -- Adresse vom Hauptkontakt übernehmen, wenn nichts angegeben ist
      coalesce(${p.street ?? null}, pa.street),
      coalesce(${p.house_number ?? null}, pa.house_number),
      coalesce(${p.zip ?? null}, pa.zip),
      coalesce(${p.city ?? null}, pa.city),
      pa.country_code
    from partners pa where pa.id = ${ctx.recordId!}`
  return { recordId: ctx.recordId }
}

/** Kunden-Cockpit (0161): weitere Mail-Adresse am Kontakt — je Adresse genau ein Kontakt. */
export async function adresseHinzufuegen(
  p: { email: string; notiz?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [vorhanden] = await sql<{ partner_id: string; name: string }[]>`
    select a.partner_id, p.name from partner_adressen a join partners p on p.id = a.partner_id
    where a.email = ${p.email}`
  if (vorhanden && vorhanden.partner_id !== ctx.recordId) {
    throw new Error(`Die Adresse ${p.email} gehört schon zu ${vorhanden.name}`)
  }
  if (vorhanden) {
    return { recordId: ctx.recordId }
  }
  await sql`
    insert into partner_adressen (partner_id, email, notiz, erfasst_von)
    values (${ctx.recordId!}, ${p.email}, ${p.notiz ?? null}, ${ctx.actor})`
  return { recordId: ctx.recordId }
}

export async function adresseEntfernen(
  p: { adresse_id: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const geloescht = await sql`
    delete from partner_adressen where id = ${p.adresse_id} and partner_id = ${ctx.recordId!}
    returning id`
  if (geloescht.length === 0) {
    throw new Error('Diese Adresse gehört nicht zu diesem Kontakt')
  }
  return { recordId: ctx.recordId }
}
