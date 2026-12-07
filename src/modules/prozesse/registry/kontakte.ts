import { z } from 'zod'
import type { RegistrierteAktion } from './typen.ts'

/** Aktionen der Kontakte: Stammdatenpflege — prozessfreie Werkzeuge. */
export const KONTAKTE = {
  'kontakte.partner_anlegen': {
    label: 'Kontakt anlegen',
    bereich: 'kontakte',
    ki: true,
    beschreibung:
      'Legt einen Kontakt an (Kunde und/oder Lieferant). Bei Personen bitte vorname ' +
      'UND nachname angeben — daraus entsteht der Anzeigename; bei Firmen genügt ' +
      'name mit is_company = true.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z
      .object({
        name: z.string().max(200).optional(),
        vorname: z.string().max(100).optional(),
        nachname: z.string().max(100).optional(),
        is_company: z.boolean().default(false),
        is_customer: z.boolean().default(true),
        is_vendor: z.boolean().default(false),
        email: z.string().email('Bitte eine gültige E-Mail-Adresse angeben').max(200).optional(),
        phone: z.string().max(60).optional(),
        street: z.string().max(200).optional(),
        house_number: z.string().max(20).optional(),
        zip: z.string().max(20).optional(),
        city: z.string().max(100).optional(),
        country_code: z.string().max(2).default('DE').describe('ISO-Code, z. B. DE'),
        vat: z.string().max(30).optional(),
      })
      // BUG/00013: Eine Person ohne Nachname ist kein Kontakt, sondern ein
      // Merkzettel. Firmen haben dagegen genau einen Namen.
      .refine((k) => (k.is_company ? Boolean(k.name?.trim()) : Boolean(k.nachname?.trim())), {
        message: 'Personen brauchen Vor- und Nachname, Firmen einen Firmennamen',
        path: ['nachname'],
      }),
    zusammenfassung: (p) =>
      p.is_company ? (p.name ?? '') : `${p.vorname ?? ''} ${p.nachname ?? ''}`.trim(),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim() || undefined,
      vorname: String(fd.get('vorname') ?? '').trim() || undefined,
      nachname: String(fd.get('nachname') ?? '').trim() || undefined,
      is_company: fd.get('is_company') === 'on',
      is_customer: fd.get('is_customer') === 'on',
      is_vendor: fd.get('is_vendor') === 'on',
      email: String(fd.get('email') ?? '').trim() || undefined,
      phone: String(fd.get('phone') ?? '').trim() || undefined,
      street: String(fd.get('street') ?? '').trim() || undefined,
      house_number: String(fd.get('house_number') ?? '').trim() || undefined,
      zip: String(fd.get('zip') ?? '').trim() || undefined,
      city: String(fd.get('city') ?? '').trim() || undefined,
      country_code: String(fd.get('country_code') ?? 'DE'),
      vat: String(fd.get('vat') ?? '').trim() || undefined,
    }),
    revalidate: ['/kontakte'],
  },

  'kontakte.partner_aendern': {
    label: 'Kontakt ändern',
    bereich: 'kontakte',
    beschreibung: 'Ändert Stammdaten, Adresse, Rollen (Kunde/Lieferant) und Zahlungsbedingungen.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      name: z.string().min(1, 'Bitte einen Namen angeben').max(200),
      vorname: z.string().max(100).optional(),
      nachname: z.string().max(100).optional(),
      is_company: z.boolean().default(false),
      is_customer: z.boolean().default(false),
      is_vendor: z.boolean().default(false),
      email: z.string().max(200).optional(),
      phone: z.string().max(60).optional(),
      mobile: z.string().max(60).optional(),
      website: z.string().max(200).optional(),
      street: z.string().max(200).optional(),
      house_number: z.string().max(20).optional(),
      street2: z.string().max(200).optional(),
      zip: z.string().max(20).optional(),
      city: z.string().max(100).optional(),
      country_code: z.string().max(2).default('DE'),
      vat: z.string().max(30).optional(),
      ref: z.string().max(60).optional(),
      job_title: z.string().max(100).optional(),
      company_registry: z.string().max(60).optional(),
      user_id: z.string().optional(),
      customer_payment_term_id: z.string().optional(),
      supplier_payment_term_id: z.string().optional(),
    }),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim(),
      vorname: String(fd.get('vorname') ?? '').trim() || undefined,
      nachname: String(fd.get('nachname') ?? '').trim() || undefined,
      is_company: fd.get('is_company') === 'on',
      is_customer: fd.get('is_customer') === 'on',
      is_vendor: fd.get('is_vendor') === 'on',
      email: String(fd.get('email') ?? '').trim() || undefined,
      phone: String(fd.get('phone') ?? '').trim() || undefined,
      mobile: String(fd.get('mobile') ?? '').trim() || undefined,
      website: String(fd.get('website') ?? '').trim() || undefined,
      street: String(fd.get('street') ?? '').trim() || undefined,
      house_number: String(fd.get('house_number') ?? '').trim() || undefined,
      street2: String(fd.get('street2') ?? '').trim() || undefined,
      zip: String(fd.get('zip') ?? '').trim() || undefined,
      city: String(fd.get('city') ?? '').trim() || undefined,
      country_code: String(fd.get('country_code') ?? 'DE').trim().toUpperCase(),
      vat: String(fd.get('vat') ?? '').trim() || undefined,
      ref: String(fd.get('ref') ?? '').trim() || undefined,
      job_title: String(fd.get('job_title') ?? '').trim() || undefined,
      company_registry: String(fd.get('company_registry') ?? '').trim() || undefined,
      user_id: String(fd.get('user_id') ?? '') || undefined,
      customer_payment_term_id: String(fd.get('customer_payment_term_id') ?? '') || undefined,
      supplier_payment_term_id: String(fd.get('supplier_payment_term_id') ?? '') || undefined,
    }),
    revalidate: ['/kontakte/:id', '/kontakte'],
  },

  'kontakte.unterkontakt_anlegen': {
    label: 'Unterkontakt anlegen',
    bereich: 'kontakte',
    beschreibung:
      'Legt einen Ansprechpartner oder eine abweichende Adresse an — fehlende Adressteile kommen vom Hauptkontakt.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      name: z.string().min(1, 'Bitte einen Namen angeben').max(200),
      partner_type: z.string().default('contact'),
      email: z.string().max(200).optional(),
      phone: z.string().max(60).optional(),
      street: z.string().max(200).optional(),
      house_number: z.string().max(20).optional(),
      zip: z.string().max(20).optional(),
      city: z.string().max(100).optional(),
    }),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim(),
      partner_type: String(fd.get('partner_type') ?? 'contact'),
      email: String(fd.get('email') ?? '').trim() || undefined,
      phone: String(fd.get('phone') ?? '').trim() || undefined,
      street: String(fd.get('street') ?? '').trim() || undefined,
      house_number: String(fd.get('house_number') ?? '').trim() || undefined,
      zip: String(fd.get('zip') ?? '').trim() || undefined,
      city: String(fd.get('city') ?? '').trim() || undefined,
    }),
    revalidate: ['/kontakte/:id'],
  },

  'kontakte.adresse_hinzufuegen': {
    label: 'Weitere E-Mail-Adresse zuordnen',
    bereich: 'kontakte',
    beschreibung:
      'Ordnet dem Kontakt eine weitere E-Mail-Adresse zu (z. B. dienstlich und privat). ' +
      'Die Schnellsuche und das Kunden-Cockpit finden ihn danach auch über diese Adresse. ' +
      'Jede Adresse gehört genau einem Kontakt.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      email: z.string().trim().toLowerCase().email('Bitte eine gültige E-Mail-Adresse angeben').max(200),
      notiz: z.string().max(200).optional(),
    }),
    zusammenfassung: (p) => p.email,
    formdata: (fd) => ({
      email: String(fd.get('email') ?? '').trim(),
      notiz: String(fd.get('notiz') ?? '').trim() || undefined,
    }),
    revalidate: ['/kontakte/:id'],
  },

  'kontakte.adresse_entfernen': {
    label: 'Weitere E-Mail-Adresse entfernen',
    bereich: 'kontakte',
    beschreibung: 'Nimmt eine zugeordnete weitere E-Mail-Adresse wieder vom Kontakt.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({ adresse_id: z.guid() }),
    formdata: (fd) => ({ adresse_id: String(fd.get('adresse_id') ?? '') }),
    revalidate: ['/kontakte/:id'],
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<string, RegistrierteAktion<any>>
