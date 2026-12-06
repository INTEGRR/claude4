import { z } from 'zod'
import { typFehler } from './zod-hilfen.ts'
import { MODELL_KATALOG, type ModellId } from '../../ki/modelle.ts'
import { KI_REGIONEN, type KiRegion } from '../../ki/region.ts'
import type { RegistrierteAktion } from './typen.ts'
import { DRUCKFORMATE, FINANZ_FELDER, optionaleZahl, zahlAusFormular } from '../../einstellungen/finanz-parameter.ts'
import { DRUCKART_LABELS, DRUCKARTEN, type Druckart } from '../../druck/routing.ts'
import { money } from '../../shared/format.ts'

// Nur geprüfte Katalog-Modelle sind wählbar — ein Freitextfeld wäre eine
// stille Tippfehler-Falle, die erst beim nächsten KI-Aufruf explodiert.
const kiModellEnum = z.enum(MODELL_KATALOG.map((m) => m.id) as [ModellId, ...ModellId[]])

/**
 * Verwaltungsaktionen der Prozesse selbst — das Chamäleon-Stellwerk:
 * eine Firma passt ihre Abläufe zur Laufzeit an, ohne Code anzufassen.
 */
export const EINSTELLUNGEN = {
  'einstellungen.prozessschritt_schalten': {
    label: 'Prozessschritt an/aus',
    bereich: 'einstellungen',
    beschreibung:
      'Schaltet einen OPTIONALEN Prozessschritt für diese Firma ab oder wieder an. ' +
      'Der Override bindet an den Schritt-Code und überlebt damit Versionswechsel; ' +
      'Nachfolger rücken im Ablauf automatisch nach.',
    bindung: 'frei',
    nurSystem: true,
    prozessfrei: true,
    schema: z.object({
      prozess_code: z.string().min(1),
      schritt_code: z.string().min(1),
      aktiv: z.boolean(),
    }),
    zusammenfassung: (p) =>
      `${p.prozess_code}/${p.schritt_code} → ${p.aktiv ? 'aktiv' : 'abgeschaltet'}`,
    formdata: (fd) => ({
      prozess_code: String(fd.get('prozess_code') ?? ''),
      schritt_code: String(fd.get('schritt_code') ?? ''),
      aktiv: fd.get('aktiv') === 'on' || fd.get('aktiv') === 'true',
    }),
    revalidate: ['/prozesse', '/prozesse/:ergebnis'],
  },

  'einstellungen.prozess_schalten': {
    label: 'Prozess an/aus',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Schaltet einen ganzen Prozess für diese Firma ab oder wieder an. Abgeschaltete ' +
      'Prozesse verschwinden aus Navigation und Assistenten; Belege und Historie bleiben ' +
      'lesbar. Der Bug-Loop (bug_ticket) ist Infrastruktur und nicht abschaltbar.',
    bindung: 'frei',
    schema: z.object({
      prozess_code: z.string().min(1),
      aktiv: z.boolean(),
    }),
    zusammenfassung: (p) => `${p.prozess_code} → ${p.aktiv ? 'aktiv' : 'abgeschaltet'}`,
    formdata: (fd) => ({
      prozess_code: String(fd.get('prozess_code') ?? ''),
      aktiv: fd.get('aktiv') === 'on' || fd.get('aktiv') === 'true',
    }),
    revalidate: ['/prozesse', '/prozesse/:ergebnis', '/'],
  },

  'einstellungen.paket_aktivieren': {
    label: 'Geschäftsmodell-Paket aktivieren',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    ki: true,
    beschreibung:
      'Aktiviert ein Geschäftsmodell-Paket: genau die Prozesse des Pakets werden aktiv, ' +
      'alle anderen abgeschaltet (Pivot = Paketwechsel). Der Bug-Loop bleibt immer an; ' +
      'Belege und Historie abgeschalteter Prozesse bleiben lesbar.',
    bindung: 'frei',
    schema: z.object({
      paket_code: z.string().min(1),
    }),
    zusammenfassung: (p) => `Paket ${p.paket_code}`,
    formdata: (fd) => ({ paket_code: String(fd.get('paket_code') ?? '') }),
    revalidate: ['/prozesse', '/'],
  },

  // --- Einrichtung (Onboarding-Weiche + Firmendaten) ------------------------

  'einstellungen.firma_speichern': {
    label: 'Firmendaten speichern',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Speichert Name und Anschrift der Firma (settings.company) — genutzt von ' +
      'Belegen, Absenderadressen und der Sidebar. Optional ein abweichender ' +
      'Versandabsender (Lager/Halle) für die Versandlabels.',
    bindung: 'frei',
    schema: z.object({
      name: z.string().min(1).max(120),
      street: z.string().max(120).default(''),
      house: z.string().max(20).default(''),
      zip: z.string().max(12).default(''),
      city: z.string().max(80).default(''),
      country: z.string().length(3).default('DEU'),
      email: z.string().max(120).default(''),
      phone: z.string().max(40).default(''),
      // Einkauf/Zoll (0092): EORI-Nummer und USt-IdNr. für Spediteur und Zoll.
      eori: z.string().trim().max(17).regex(/^([A-Z]{2}[A-Z0-9]{1,15})?$/, 'EORI: Länderkürzel + bis zu 15 Zeichen, z. B. DE123456789012345').optional(),
      ust_id: z.string().trim().max(20).optional(),
      // Kundenrechnungen (0115): Pflichtangaben im Rechnungsfuß und Bankverbindung.
      registergericht: z.string().trim().max(80).optional(),
      handelsregister: z.string().trim().max(40).optional(),
      steuernummer: z.string().trim().max(30).optional(),
      geschaeftsfuehrung: z.string().trim().max(200).optional(),
      web: z.string().trim().max(120).optional(),
      iban: z.string().trim().max(42).optional(),
      bic: z.string().trim().max(16).optional(),
      bank: z.string().trim().max(80).optional(),
      // Versandabsender (2026-11-28): Lager/Halle, wenn sie nicht am Firmensitz
      // liegt — steht als Absender auf dem Label, dorthin kommen Rückläufer.
      // Leer = Firmensitz.
      versand_name: z.string().trim().max(120).optional(),
      versand_street: z.string().trim().max(120).optional(),
      versand_house: z.string().trim().max(20).optional(),
      versand_zip: z.string().trim().max(12).optional(),
      versand_city: z.string().trim().max(80).optional(),
    }),
    zusammenfassung: (p) => `Firma ${p.name}`,
    formdata: (fd) => ({
      name: String(fd.get('name') ?? ''),
      street: String(fd.get('street') ?? ''),
      house: String(fd.get('house') ?? ''),
      zip: String(fd.get('zip') ?? ''),
      city: String(fd.get('city') ?? ''),
      country: String(fd.get('country') ?? 'DEU'),
      email: String(fd.get('email') ?? ''),
      phone: String(fd.get('phone') ?? ''),
      // Nur mitsenden, wenn das Formular die Felder hat (die Einrichtung hat sie nicht).
      eori: fd.has('eori') ? String(fd.get('eori') ?? '').trim().toUpperCase() : undefined,
      ust_id: fd.has('ust_id') ? String(fd.get('ust_id') ?? '').trim().toUpperCase() : undefined,
      registergericht: fd.has('registergericht') ? String(fd.get('registergericht') ?? '').trim() : undefined,
      handelsregister: fd.has('handelsregister') ? String(fd.get('handelsregister') ?? '').trim() : undefined,
      steuernummer: fd.has('steuernummer') ? String(fd.get('steuernummer') ?? '').trim() : undefined,
      geschaeftsfuehrung: fd.has('geschaeftsfuehrung') ? String(fd.get('geschaeftsfuehrung') ?? '').trim() : undefined,
      web: fd.has('web') ? String(fd.get('web') ?? '').trim() : undefined,
      iban: fd.has('iban') ? String(fd.get('iban') ?? '').replace(/\s+/g, '').toUpperCase() : undefined,
      bic: fd.has('bic') ? String(fd.get('bic') ?? '').trim().toUpperCase() : undefined,
      bank: fd.has('bank') ? String(fd.get('bank') ?? '').trim() : undefined,
      versand_name: fd.has('versand_name') ? String(fd.get('versand_name') ?? '').trim() : undefined,
      versand_street: fd.has('versand_street') ? String(fd.get('versand_street') ?? '').trim() : undefined,
      versand_house: fd.has('versand_house') ? String(fd.get('versand_house') ?? '').trim() : undefined,
      versand_zip: fd.has('versand_zip') ? String(fd.get('versand_zip') ?? '').trim() : undefined,
      versand_city: fd.has('versand_city') ? String(fd.get('versand_city') ?? '').trim() : undefined,
    }),
    revalidate: ['/einstellungen', '/'],
  },

  'einstellungen.druckbruecke_setzen': {
    label: 'Druckbrücke umstellen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Betreiber-Einstellung für den Labeldruck (settings.druckbruecke): „pdf" öffnet Labels ' +
      'und Fertigungszettel als PDF im Browser (zum Testen und ohne Agenten), „bruecke" reiht ' +
      'sie als Druckaufträge für die Agenten an den Arbeitsplatz-PCs ein. Beim Umstellen auf ' +
      'die Brücke wird ohne vorhandenes Token automatisch eines erzeugt.',
    bindung: 'frei',
    schema: z.object({
      modus: z.enum(['pdf', 'bruecke']).describe('pdf = im Browser öffnen, bruecke = stiller Druck'),
      token: z.string().max(200).optional().describe('Agent-Token (leer = behalten bzw. erzeugen)'),
    }),
    zusammenfassung: (p) => `Modus ${p.modus}`,
    formdata: (fd) => ({
      modus: String(fd.get('modus') ?? 'pdf'),
      token: String(fd.get('token') ?? '').trim() || undefined,
    }),
    revalidate: ['/einstellungen/versand', '/integrationen'],
  },

  'einstellungen.shopify_modus_setzen': {
    label: 'Shopify-Anbindung: lesen oder schreiben',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Betreiber-Schalter für die Shopify-Anbindung (settings.shopify): „lesen" ist der ' +
      'Staging-Modus — Bestellungen, Kunden und Produkte kommen herein, aber nichts geht ' +
      'hinaus (keine Fulfillments, kein Tracking, keine Bestände, keine Produktänderungen, ' +
      'keine Webhook-Registrierung); „schreiben" schaltet alle Rückmeldungen scharf. ' +
      'Standard ohne Eintrag ist lesen. „probe" (Probelauf) verhält sich wie schreiben, sendet aber ' +
      'nichts — jede Mutation wird als „würde senden" protokolliert und in der Debug-Box gezeigt. ' +
      'Schreibjobs aus der Lese- bzw. Probezeit laufen nach dem Umschalten nicht nach.',
    bindung: 'frei',
    schema: z.object({
      modus: z
        .enum(['lesen', 'probe', 'schreiben'])
        .describe('lesen = Staging (nur lesend), probe = wie scharf, aber nur protokollieren, schreiben = scharf'),
    }),
    zusammenfassung: (p) =>
      `Shopify ${p.modus === 'schreiben' ? 'schreibend (scharf)' : p.modus === 'probe' ? 'im Probelauf (nichts gesendet)' : 'nur lesend'}`,
    formdata: (fd) => ({ modus: String(fd.get('modus') ?? 'lesen') }),
    revalidate: ['/einstellungen/anbindungen', '/integrationen'],
  },

  'einstellungen.shopify_mto_setzen': {
    label: 'Shopify: Made-to-Order-Meldung',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Was Shopify für Made-to-Order-Artikel (Route Fertigen + Auf Auftrag) bekommt (settings.shopify.mto): ' +
      '„baubar" = baubare Menge aus freiem Material minus Puffer, höchstens der Deckel; „fest" = der Deckel, ' +
      'solange mehr als der Puffer baubar ist, sonst 0 (ausverkauft). Stößt sofort einen Abgleich an.',
    bindung: 'frei',
    schema: z.object({
      modus: z.enum(['baubar', 'fest']).describe('baubar = echte Menge (gedeckelt), fest = Deckel oder 0'),
      puffer: z.number({ error: typFehler('Puffer: ganze Zahl') }).int().min(0).max(100),
      deckel: z.number({ error: typFehler('Deckel: ganze Zahl') }).int().min(1).max(10000),
    }),
    zusammenfassung: (p) =>
      p.modus === 'fest'
        ? `Made-to-Order: ${p.deckel}, solange mehr als ${p.puffer} baubar`
        : `Made-to-Order: baubare Menge − ${p.puffer}, höchstens ${p.deckel}`,
    formdata: (fd) => ({
      modus: String(fd.get('modus') ?? 'baubar'),
      puffer: Number(String(fd.get('puffer') ?? '2').trim() || '0'),
      deckel: Number(String(fd.get('deckel') ?? '99').trim() || '0'),
    }),
    revalidate: ['/einstellungen/anbindungen', '/integrationen'],
  },

  'einstellungen.versand_vorgaben_setzen': {
    label: 'Versand: Labelformat',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Druckformat der DHL-Labels (settings.dhl.print_format). Das Versandprodukt kommt ' +
      'nicht von hier, sondern aus den Versandregeln bzw. der Zielzone.',
    bindung: 'frei',
    schema: z.object({
      print_format: z.enum(DRUCKFORMATE.map((f) => f.wert) as [string, ...string[]]),
    }),
    zusammenfassung: (p) => `Labelformat ${p.print_format}`,
    formdata: (fd) => ({ print_format: String(fd.get('print_format') ?? '910-300-700') }),
    revalidate: ['/einstellungen/versand'],
  },

  'einstellungen.kommissionieren_setzen': {
    label: 'Kommissionieren: ohne Scan bestätigen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Ob beim Kommissionieren jeder Artikel per Knopf bestätigt werden darf („+1" und ' +
      '„alle") statt gescannt — für den Start, solange die Artikel keine Barcodes tragen ' +
      '(settings.kommissionieren.manuell_bestaetigen). Aus: nur Artikel ohne SKU und Barcode.',
    bindung: 'frei',
    schema: z.object({ manuell_bestaetigen: z.boolean() }),
    zusammenfassung: (p) => `ohne Scan bestätigen ${p.manuell_bestaetigen ? 'an' : 'aus'}`,
    formdata: (fd) => ({ manuell_bestaetigen: fd.get('manuell_bestaetigen') === 'on' }),
    revalidate: ['/einstellungen/versand', '/kommissionieren'],
  },

  'einstellungen.filterleiste_setzen': {
    label: 'Filterleiste ein/aus',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Schaltet die neue Filterleiste je Liste ein oder aus (settings.filterleiste): „Versandbereit" auf ' +
      '/versand, der Sammelvorrat auf /kommissionieren und die Fertigungsaufträge auf /fertigung — ' +
      'Ansichten, Schnellsuche, Filter je Feld, alles in der Adresse. Aus (Standard): die Seite wie bisher. ' +
      'Nur die übergebenen Listen werden geändert. Alte Links wirken in beiden Stellungen.',
    bindung: 'frei',
    schema: z
      .object({
        versand: z.boolean().optional().describe('Filterleiste auf /versand (Versandbereit)'),
        kommissionieren: z.boolean().optional().describe('Filterleiste auf /kommissionieren (Sammelvorrat)'),
        fertigung: z.boolean().optional().describe('Filterleiste auf /fertigung (Fertigungsaufträge)'),
      })
      .refine((p) => p.versand !== undefined || p.kommissionieren !== undefined || p.fertigung !== undefined, {
        message: 'Mindestens eine Liste angeben.',
      }),
    zusammenfassung: (p) =>
      `Filterleiste ${(['versand', 'kommissionieren', 'fertigung'] as const)
        .filter((k) => p[k] !== undefined)
        .map((k) => `${k} ${p[k] ? 'ein' : 'aus'}`)
        .join(', ')}`,
    // Das Formular nennt in `listen` die Listen, deren Haken es zeigt —
    // ein fehlender Haken heißt dann „aus". Ohne `listen`: nur Versand (alte Form).
    formdata: (fd) => {
      const listen = fd.getAll('listen').map(String)
      const je = (k: 'versand' | 'kommissionieren' | 'fertigung') =>
        listen.length === 0 ? (k === 'versand' ? fd.get(k) === 'on' : undefined) : listen.includes(k) ? fd.get(k) === 'on' : undefined
      return { versand: je('versand'), kommissionieren: je('kommissionieren'), fertigung: je('fertigung') }
    },
    revalidate: ['/einstellungen/versand', '/versand', '/kommissionieren', '/fertigung'],
  },

  'einstellungen.belegverhalten_setzen': {
    label: 'Belegverhalten: Sperren beim Bestätigen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Ob bestätigte Verkaufsaufträge bzw. Bestellungen automatisch gesperrt werden ' +
      '(settings.sales / settings.purchase, lock_confirmed) — die Datenbank-Trigger lesen es.',
    bindung: 'frei',
    schema: z.object({ sales_lock: z.boolean(), purchase_lock: z.boolean() }),
    zusammenfassung: (p) =>
      `Verkauf ${p.sales_lock ? 'sperrt' : 'offen'}, Einkauf ${p.purchase_lock ? 'sperrt' : 'offen'}`,
    formdata: (fd) => ({
      sales_lock: fd.get('sales_lock') === 'on',
      purchase_lock: fd.get('purchase_lock') === 'on',
    }),
    revalidate: ['/einstellungen/belege'],
  },

  'einstellungen.rechnungen_setzen': {
    label: 'Kundenrechnungen: Modus, Zahlungsziel, Konten',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Einstellungen der Kundenrechnungen (settings.rechnung): Modus „aus" (keine Automatik), „test" (Probelauf: ' +
      'Testrechnungen PROBE-RE-… parallel zum Rechnungsausgang in sevDesk, zählen nirgends) oder „scharf" (echte ' +
      'Rechnungen RE-… mit jeder Lieferung; nur möglich, wenn kein Probelauf mehr in der Datenbank steht), ' +
      'Zahlungsziel und Mahnfrist in Tagen, Kontenrahmen und Konten für den DATEV-Buchungsstapel.',
    bindung: 'frei',
    schema: z.object({
      modus: z.enum(['aus', 'test', 'scharf']),
      zahlungsziel_tage: z.number().int().min(0).max(120),
      mahnfrist_tage: z.number().int().min(0).max(60),
      kontenrahmen: z.enum(['SKR03', 'SKR04']),
      debitorenkonto: z.string().trim().min(1).max(10),
      erloeskonto_19: z.string().trim().min(1).max(10),
      erloeskonto_7: z.string().trim().min(1).max(10),
      erloeskonto_0: z.string().trim().min(1).max(10),
    }),
    zusammenfassung: (p) =>
      `Rechnung ${p.modus === 'scharf' ? 'scharf' : p.modus === 'test' ? 'im Probelauf' : 'von Hand'}, Zahlungsziel ${p.zahlungsziel_tage} Tage`,
    formdata: (fd) => ({
      modus: String(fd.get('modus') ?? 'test'),
      zahlungsziel_tage: Number(fd.get('zahlungsziel_tage') ?? 14),
      mahnfrist_tage: Number(fd.get('mahnfrist_tage') ?? 7),
      kontenrahmen: String(fd.get('kontenrahmen') ?? 'SKR03'),
      debitorenkonto: String(fd.get('debitorenkonto') ?? '10000'),
      erloeskonto_19: String(fd.get('erloeskonto_19') ?? '8400'),
      erloeskonto_7: String(fd.get('erloeskonto_7') ?? '8300'),
      erloeskonto_0: String(fd.get('erloeskonto_0') ?? '8120'),
    }),
    revalidate: ['/einstellungen/belege'],
  },

  'einstellungen.nummernkreis_setzen': {
    label: 'Nummernkreis: nächste Nummer setzen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Setzt die nächste Nummer (und optional das Präfix) eines Nummernkreises — für den Anschluss an eine ' +
      'bisherige Nummerierung bei der Umstellung (z. B. Kundenrechnungen RE-7813).',
    bindung: 'frei',
    schema: z.object({
      code: z.string().min(1).max(40),
      naechste: z.number().int().positive(),
      prefix: z.string().max(10).optional(),
    }),
    zusammenfassung: (p) => `${p.code}: nächste Nummer ${p.prefix ?? ''}${p.naechste}`,
    formdata: (fd) => ({
      code: String(fd.get('code') ?? ''),
      naechste: Number(fd.get('naechste') ?? 0),
      prefix: fd.has('prefix') && String(fd.get('prefix') ?? '') !== '' ? String(fd.get('prefix')) : undefined,
    }),
    revalidate: ['/einstellungen/belege'],
  },

  'einstellungen.freigaben_setzen': {
    label: 'Freigaben: Grenze im Einkauf',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Ab welcher Bestellsumme (netto) eine Bestellung erst nach Freigabe bestätigt werden kann ' +
      '(settings.freigaben.einkauf_limit). Leer = keine Freigabepflicht; andere Schlüssel im ' +
      'selben Eintrag bleiben erhalten.',
    bindung: 'frei',
    schema: z.object({
      einkauf_limit: z
        .number({ error: typFehler('Das Limit muss eine Zahl sein — oder leer für „keine Freigabepflicht"') })
        .nonnegative('Das Limit muss ≥ 0 sein')
        .nullable(),
    }),
    zusammenfassung: (p) =>
      p.einkauf_limit == null ? 'keine Freigabepflicht' : `Freigabe ab ${money(p.einkauf_limit)}`,
    formdata: (fd) => {
      const roh = String(fd.get('einkauf_limit') ?? '').trim()
      return { einkauf_limit: roh === '' ? null : zahlAusFormular(roh) }
    },
    revalidate: ['/einstellungen/belege'],
  },

  'einstellungen.finanz_parameter_setzen': {
    label: 'Finanzen: Stellschrauben der Prognose',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Quoten, Sätze, Zahltage, Szenario-Band und Puffer der Cashflow-Prognose ' +
      '(settings.finanzen, gemergt — vertrag_kategorien u. a. bleiben).',
    bindung: 'frei',
    schema: z.object(
      Object.fromEntries(
        FINANZ_FELDER.map((f) => [
          f.name,
          z
            .number({ error: typFehler(`„${f.label}" muss eine Zahl sein`) })
            .min(f.min ?? Number.NEGATIVE_INFINITY, `„${f.label}" muss mindestens ${f.min} sein`)
            .max(f.max ?? Number.POSITIVE_INFINITY, `„${f.label}" darf höchstens ${f.max} sein`),
        ]),
      ) as Record<string, z.ZodNumber>,
    ),
    zusammenfassung: () => 'Prognose-Stellschrauben gespeichert',
    formdata: (fd) =>
      Object.fromEntries(FINANZ_FELDER.map((f) => [f.name, zahlAusFormular(fd.get(f.name))])),
    revalidate: ['/einstellungen/finanzen', '/finanzen'],
  },

  // --- Stammdaten-Konfiguration (Entscheidungslog 2026-09-26: admin-only) -----

  'einstellungen.kategorie_anlegen': {
    label: 'Produktkategorie anlegen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Legt eine Produktkategorie an, optional unter einer übergeordneten (Pfad pflegt ein Trigger).',
    bindung: 'frei',
    schema: z.object({
      name: z.string().trim().min(1, 'Bitte einen Namen angeben').max(100),
      parent_id: z.string().guid().optional(),
    }),
    zusammenfassung: (p) => `Kategorie ${p.name}`,
    formdata: (fd) => ({
      name: String(fd.get('name') ?? ''),
      parent_id: String(fd.get('parent_id') ?? '') || undefined,
    }),
    revalidate: ['/einstellungen/stammdaten'],
  },

  'einstellungen.steuer_anlegen': {
    label: 'Steuer anlegen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Legt einen Steuersatz für Verkauf oder Einkauf an (Name eindeutig).',
    bindung: 'frei',
    schema: z.object({
      name: z.string().trim().min(1, 'Bitte einen Namen angeben').max(100),
      amount: z
        .number({ error: typFehler('Der Satz muss eine Zahl sein') })
        .min(0, 'Der Satz muss ≥ 0 sein')
        .max(100, 'Der Satz darf höchstens 100 % sein'),
      type_tax_use: z.enum(['sale', 'purchase']),
      price_include: z.boolean(),
      description: z.string().trim().max(200).optional(),
    }),
    zusammenfassung: (p) => `Steuer ${p.name} (${p.amount} %)`,
    formdata: (fd) => ({
      name: String(fd.get('name') ?? ''),
      amount: zahlAusFormular(fd.get('amount')),
      type_tax_use: String(fd.get('type_tax_use') ?? 'sale'),
      price_include: fd.get('price_include') === 'on',
      description: String(fd.get('description') ?? '').trim() || undefined,
    }),
    revalidate: ['/einstellungen/stammdaten'],
  },

  'einstellungen.zahlungsbedingung_anlegen': {
    label: 'Zahlungsbedingung anlegen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Legt eine Zahlungsbedingung an: Tage nach Rechnung oder nach Monatsende, optional mit Skonto.',
    bindung: 'frei',
    schema: z
      .object({
        name: z.string().trim().min(1, 'Bitte einen Namen angeben').max(100),
        nb_days: z
          .number({ error: typFehler('Tage müssen eine Zahl sein') })
          .int('Tage bitte ganzzahlig')
          .min(0)
          .max(365),
        delay_type: z.enum(['days_after', 'days_after_end_of_month']),
        early_discount: z.boolean(),
        discount_percentage: z
          .number({ error: typFehler('Skonto-Prozent müssen eine Zahl sein') })
          .min(0)
          .max(100, 'Skonto höchstens 100 %')
          .optional(),
        discount_days: z
          .number({ error: typFehler('Skonto-Tage müssen eine Zahl sein') })
          .int('Skonto-Tage bitte ganzzahlig')
          .min(0)
          .max(365)
          .optional(),
      })
      .refine((p) => !p.early_discount || (p.discount_percentage != null && p.discount_days != null), {
        message: 'Mit Skonto bitte Prozent und Tage angeben',
      }),
    zusammenfassung: (p) => `Zahlungsbedingung ${p.name} (${p.nb_days} Tage)`,
    formdata: (fd) => {
      const skonto = fd.get('early_discount') === 'on'
      return {
        name: String(fd.get('name') ?? ''),
        nb_days: zahlAusFormular(fd.get('nb_days')),
        delay_type: String(fd.get('delay_type') ?? 'days_after'),
        early_discount: skonto,
        discount_percentage: skonto ? optionaleZahl(fd.get('discount_percentage')) : undefined,
        discount_days: skonto ? optionaleZahl(fd.get('discount_days')) : undefined,
      }
    },
    revalidate: ['/einstellungen/stammdaten'],
  },

  'einstellungen.tag_loeschen': {
    label: 'Tag löschen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Löscht einen Tag; er verschwindet von allen Kontakten, Produkten, Aufträgen und Reparaturen.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/stammdaten'],
  },

  'einstellungen.ki_modelle_setzen': {
    label: 'KI-Modelle je Ebene festlegen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Legt fest, welches Sprachmodell jede KI-Ebene nutzt (Auswertungen, Prozess-Entwurf, ' +
      'Onboarding-Interview, schnelle Datenfrage, Übersetzung im Einkauf, Einkaufs-Agent) — eine ' +
      'Kosten-/Qualitätsentscheidung des Betreibers (settings.ki_modelle). Nur Modelle aus dem geprüften ' +
      'Katalog sind wählbar.',
    bindung: 'frei',
    schema: z.object({
      auswertung: kiModellEnum,
      prozess: kiModellEnum,
      interview: kiModellEnum,
      datenfrage: kiModellEnum,
      // Seit 0094; optional, damit ältere Aufrufe ohne diese Ebene gültig bleiben.
      uebersetzung: kiModellEnum.optional(),
      // Seit 0109 (Einkaufs-Agent); ebenso optional.
      einkauf: kiModellEnum.optional(),
    }),
    zusammenfassung: (p) =>
      `Auswertung ${p.auswertung} · Prozess ${p.prozess} · Interview ${p.interview} · Datenfrage ${p.datenfrage}` +
      (p.uebersetzung ? ` · Übersetzung ${p.uebersetzung}` : '') +
      (p.einkauf ? ` · Einkaufs-Agent ${p.einkauf}` : ''),
    formdata: (fd) => ({
      auswertung: String(fd.get('auswertung') ?? ''),
      prozess: String(fd.get('prozess') ?? ''),
      interview: String(fd.get('interview') ?? ''),
      datenfrage: String(fd.get('datenfrage') ?? ''),
      uebersetzung: fd.has('uebersetzung') ? String(fd.get('uebersetzung') ?? '') : undefined,
      einkauf: fd.has('einkauf') ? String(fd.get('einkauf') ?? '') : undefined,
    }),
    revalidate: ['/einstellungen/ki'],
  },

  'einstellungen.ki_region_setzen': {
    label: 'Region der KI-Verarbeitung festlegen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Legt fest, wo die KI rechnet (settings.ki_region): „standard" = Anthropic-API direkt und OpenAI global ' +
      '(bisheriger Weg, Vorgabe); „eu" = Claude über Amazon Bedrock mit EU-Inferenzprofil (AWS-Zugang nötig) und ' +
      'OpenAI über den EU-Endpunkt. Kein stiller Rückfall: fehlt der Zugang der gewählten Region, melden KI-Aufrufe ' +
      'und der Dienste-Wächter den Fehler.',
    bindung: 'frei',
    schema: z.object({
      region: z.enum(KI_REGIONEN.map((r) => r.id) as [KiRegion, ...KiRegion[]]),
    }),
    zusammenfassung: (p) => `KI-Region ${p.region === 'eu' ? 'EU (Bedrock + OpenAI-EU)' : 'Standard'}`,
    formdata: (fd) => ({ region: String(fd.get('region') ?? '') }),
    revalidate: ['/einstellungen/ki', '/integrationen'],
  },

  'einstellungen.ki_einkauf_setzen': {
    label: 'Einkaufs-Agent ein- oder ausschalten',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Schaltet die KI-Ebene „Einkauf" (0109): ist sie an und ANTHROPIC_API_KEY gesetzt, sichtet der Agent jede ' +
      'eingehende Lieferanten-Mail und liest PDFs und Bilder — er legt nur Vorschläge und Mail-Entwürfe an, ' +
      'gesendet und entschieden wird von Menschen. Optional eine Obergrenze in Token je Kalendermonat ' +
      '(settings.ki_einkauf); ist sie erreicht, überspringt der Agent bis zum Monatsersten.',
    bindung: 'frei',
    schema: z.object({
      aktiv: z.boolean(),
      monats_tokens: z
        .number({ error: typFehler('Bitte eine ganze Zahl angeben') })
        .int('Bitte eine ganze Zahl angeben')
        .positive('Die Obergrenze muss größer als 0 sein')
        .nullable()
        .default(null),
    }),
    zusammenfassung: (p) =>
      `Einkaufs-Agent ${p.aktiv ? 'an' : 'aus'}` +
      (p.monats_tokens ? ` · höchstens ${p.monats_tokens} Token je Monat` : ''),
    formdata: (fd) => {
      // Tausenderpunkte und Leerzeichen erlaubt („2.000.000").
      const roh = String(fd.get('monats_tokens') ?? '').replace(/[.\s']/g, '').trim()
      return { aktiv: fd.get('aktiv') === 'on', monats_tokens: roh ? Number(roh) : null }
    },
    revalidate: ['/einstellungen/ki'],
  },

  'einstellungen.demodaten_einspielen': {
    imPeak: 'gesperrt',
    label: 'Beispieldaten einspielen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Spielt die kompletten Beispieldaten ein (Tastatur mit Varianten, Stückliste, ' +
      'Historie, Finanzen) — nur in eine leere Instanz: existieren Produkte, lehnt die ' +
      'Aktion ab. Bewusster Admin-Opt-in, nie automatisch (Demo-Modus des Onboardings).',
    bindung: 'frei',
    schema: z.object({}),
    zusammenfassung: () => 'Beispieldaten einspielen',
    formdata: () => ({}),
    revalidate: ['/'],
  },

  'einstellungen.einrichtung_abschliessen': {
    label: 'Einrichtung abschließen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Markiert die Ersteinrichtung als abgeschlossen (settings.einrichtung) — die ' +
      'Onboarding-Weiche erscheint danach nie wieder, auch nach „alle Daten löschen" nicht.',
    bindung: 'frei',
    schema: z.object({
      modus: z.enum(['demo', 'gefuehrt']),
    }),
    zusammenfassung: (p) => `Einrichtung (${p.modus}) abgeschlossen`,
    formdata: (fd) => ({ modus: String(fd.get('modus') ?? 'gefuehrt') }),
    revalidate: ['/'],
  },

  // --- Gefahrenzone: zwei Stufen ------------------------------------------

  'einstellungen.betriebsdaten_loeschen': {
    imPeak: 'gesperrt',
    label: 'Betriebsdaten löschen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Löscht Belege, Produkte, Partner, Bestände, Buchungen und Protokolle und setzt die ' +
      'Nummernkreise auf 1 — gedacht, um Beispieldaten vor dem echten Betrieb zu entfernen. ' +
      'Konfiguration, Benutzerkonten, Firmendaten, das Prozessmodell und die Registrierungen ' +
      'der Startseite bleiben. Bewusst NICHT für die KI freigegeben.',
    bindung: 'frei',
    schema: z.object({
      bestaetigung: z.literal('ALLES LÖSCHEN', {
        error: 'Zur Bestätigung muss im Feld exakt „ALLES LÖSCHEN" stehen.',
      }),
    }),
    zusammenfassung: () => 'Betriebsdaten gelöscht',
    formdata: (fd) => ({ bestaetigung: String(fd.get('bestaetigung') ?? '').trim() }),
    revalidate: ['/'],
  },

  'einstellungen.werkszustand': {
    imPeak: 'gesperrt',
    label: 'Werkszustand herstellen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Zweite Stufe: zusätzlich zu den Betriebsdaten fallen die selbst gebauten ' +
      'Prozessversionen, eigene Felder, Laufzeit-Abschaltungen, alle Benutzerkonten außer ' +
      'dem eigenen und die Firmendaten. Die Ersteinrichtung erscheint danach wieder — die ' +
      'Instanz ist wie frisch provisioniert. Bewusst NICHT für die KI freigegeben.',
    bindung: 'frei',
    schema: z.object({
      bestaetigung: z.literal('WERKSZUSTAND', {
        error: 'Zur Bestätigung muss im Feld exakt „WERKSZUSTAND" stehen.',
      }),
    }),
    zusammenfassung: () => 'Werkszustand hergestellt',
    formdata: (fd) => ({ bestaetigung: String(fd.get('bestaetigung') ?? '').trim() }),
    revalidate: ['/'],
  },

  // --- Prozessentwurf (Chamäleon: KI entwirft, Mensch aktiviert) ------------

  'einstellungen.prozess_entwerfen': {
    label: 'Prozess entwerfen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    ki: true,
    beschreibung:
      'Legt eine Prozessversion als ENTWURF an — es wird nichts aktiv: der Mensch prüft das ' +
      'Diagramm auf /prozesse/<code> und aktiviert bewusst. Für einen BESTEHENDEN Prozess ' +
      '(code existiert, egal welcher Beleg) entsteht die nächste Version — zum Umbauen erst ' +
      'die aktuellen Schritte/Übergänge nachschlagen (sql_abfrage auf prozess_schritte/' +
      'prozess_uebergaenge der aktiven Version) und VOLLSTÄNDIG mit Änderungen wieder ' +
      "einreichen. NEUE Prozesse: modell 'vorgang' (Belege VG/… mit frei definierten " +
      "Zuständen) oder ohne modell (beleglose Assistenten). Schritte: genau ein start, " +
      "mindestens ein ende; art 'aktion' braucht eine registrierte Aktion (bei Vorgängen " +
      'zuerst vorgang.anlegen mit params {"prozess_code": "<code>"} UND einem zustand ' +
      '(dem Einstiegszustand, z. B. "aufgenommen"), danach ' +
      'vorgang.status_setzen mit params {"state": "<zustand>"} und demselben Wert als ' +
      "zustand), art 'dienst' einen job_kind aus dem Katalog, art 'ereignis' ein Topic, " +
      "art 'prozess' einen teilprozess (Kindprozess-Code; teilprozess_link nur wenn der " +
      'Kindbeleg über eine Fremdschlüsselspalte statt über origin hängt). Übergänge ' +
      'verbinden Schritt-Codes (von/nach). Verzweigung = xor-Schritt mit mehreren ' +
      'ausgehenden Übergängen: HÖCHSTENS EINER davon darf ohne bedingung sein (der ' +
      'Standardweg), und dieser muss als LETZTER kommen — alle anderen brauchen eine ' +
      'bedingung {"feld","op","wert"} auf einem Feld des Belegs (Pfade wie zusatz.budget ' +
      'erlaubt; welche Felder es gibt, zeigt prozess_beleg_daten). Zwei bedingungslose ' +
      'Kanten an derselben Verzweigung werden abgelehnt. Jeder Schritt muss vom Start ' +
      'erreichbar sein; Schleifen sind verboten. ' +
      'FELDER: Ein Ablauf besteht nicht nur aus Schritten, sondern auch aus den DATEN, ' +
      'die er erfasst — die gehören in denselben Entwurf (felder[]). Jedes Feld nennt ' +
      'name (technisch), label (Kundensprache), typ und die schritte, in deren Maske es ' +
      'erscheint; in_liste macht daraus zusätzlich eine Spalte der Vorgangsliste. Die ' +
      'Felder gehören dem Prozess, nicht dem Modell — zwei Abläufe dürfen dasselbe Feld ' +
      'führen. In Bedingungen sind sie sofort als zusatz.<name> ansprechbar. Frage beim ' +
      'Aufnehmen aktiv danach: „Was tragen Sie in diesem Schritt ein?"',
    bindung: 'frei',
    schema: z.object({
      code: z
        .string()
        .min(1)
        .max(40)
        .regex(/^[a-z][a-z0-9_]*$/, 'Kleinbuchstaben, Ziffern und Unterstriche')
        // Statisches Routen-Segment /prozesse/werkstatt gewinnt gegen
        // /prozesse/[code] — ein Prozess dieses Namens wäre unerreichbar.
        .refine((c) => c !== 'werkstatt', "'werkstatt' ist als Code reserviert (Werkstatt-Seite)"),
      name: z.string().min(1).max(120),
      beschreibung: z.string().max(500).optional(),
      bereich: z.enum([
        'verkauf', 'einkauf', 'fertigung', 'lager', 'versand', 'reparatur',
        'produkte', 'kontakte', 'personal', 'fehler',
      ]),
      modell: z
        .string()
        .max(40)
        .optional()
        .describe(
          "NEUE Prozesse: 'vorgang' (generische Belege VG/…) oder leer (belegloser " +
            'Assistent). Bestehende Prozesse dürfen ihr vorhandenes Modell nennen — ' +
            'wechseln lässt es sich nicht.',
        ),
      schritte: z
        .array(
          z.object({
            code: z
              .string()
              .min(1)
              .max(40)
              .regex(/^[a-z][a-z0-9_]*$/, 'Kleinbuchstaben, Ziffern und Unterstriche'),
            name: z.string().min(1).max(80),
            art: z.enum(['start', 'aktion', 'dienst', 'ereignis', 'prozess', 'xor', 'ende']),
            aktion: z.string().optional().describe('Registry-Name, Pflicht bei art=aktion'),
            job_kind: z.string().optional().describe('Job aus dem Katalog, Pflicht bei art=dienst'),
            ereignis: z.string().optional().describe('Topic aus dem Katalog, Pflicht bei art=ereignis'),
            teilprozess: z
              .string()
              .optional()
              .describe('Kindprozess-Code, Pflicht bei art=prozess (Teilprozess/Call Activity)'),
            teilprozess_link: z
              .record(z.string(), z.unknown())
              .optional()
              .describe(
                'Kindbeleg-Verknüpfung: leer = origin zeigt auf den Elternbeleg, ' +
                  '{"spalte": "purchase_order_id"} = Fremdschlüsselspalte',
              ),
            zustand: z
              .string()
              .max(60)
              .optional()
              .describe('Belegzustand nach dem Schritt (je Version eindeutig)'),
            rollen: z.array(z.enum(['admin', 'verwaltung', 'mitarbeiter', 'lager', 'fertigung'])).optional(),
            befugnis: z
              .string()
              .max(60)
              .optional()
              .describe('Verlangte Benutzer-Befugnis, z. B. einkauf:freigabe (Torwächter prüft hart)'),
            params: z
              .record(z.string(), z.unknown())
              .optional()
              .describe('Vorbelegte Aktionsfelder, z. B. {"state": "geprueft"}'),
            optional: z.boolean().default(false),
          }),
        )
        .min(2)
        .max(30),
      uebergaenge: z
        .array(
          // Nachsichtig gegenüber den DB-Spaltennamen: wer die Übergänge per
          // sql_abfrage nachgeschlagen hat, schickt von_code/nach_code — das
          // wird hier stillschweigend auf von/nach abgebildet.
          z.preprocess(
            (u) => {
              if (u && typeof u === 'object') {
                const o = u as Record<string, unknown>
                return { ...o, von: o.von ?? o.von_code, nach: o.nach ?? o.nach_code }
              }
              return u
            },
            z.object({
              von: z.string().min(1),
              nach: z.string().min(1),
              bedingung: z
                .unknown()
                .optional()
                .describe('{"feld","op","wert"} oder {"alle"/"eine"/"nicht": …}'),
              beschriftung: z.string().max(80).optional(),
            }),
          ),
        )
        .min(1)
        .max(60),
      felder: z
        .array(
          z.object({
            name: z
              .string()
              .min(1)
              .max(40)
              .regex(/^[a-z][a-z0-9_]*$/, 'Kleinbuchstaben, Ziffern und Unterstriche'),
            label: z.string().min(1).max(80).describe('Beschriftung in der Maske, in Kundensprache'),
            typ: z.enum(['text', 'nummer', 'schalter', 'auswahl', 'datum']),
            pflicht: z.boolean().default(false),
            auswahl: z.array(z.string()).optional().describe('Werte bei typ=auswahl'),
            schritte: z
              .array(z.string())
              .optional()
              .describe(
                'Schritt-Codes, in deren Maske das Feld erscheint — leer = in jedem Schritt',
              ),
            in_liste: z
              .boolean()
              .default(false)
              .describe('Zusätzlich als Spalte in der Vorgangsliste des Prozesses'),
          }),
        )
        .max(40)
        .optional()
        .describe(
          'Die Daten, die dieser Ablauf erfasst — sie entstehen MIT dem Prozess, ohne ' +
            'Migration, und sind über Bedingungspfade zusatz.<name> sofort prozessfähig.',
        ),
    }),
    zusammenfassung: (p) =>
      `${p.code} („${p.name}"): ${p.schritte.length} Schritte, ` +
      `${p.uebergaenge.length} Übergänge` +
      (p.felder?.length ? `, ${p.felder.length} eigene Felder` : '') +
      ' — als Entwurf, aktiviert erst nach Prüfung',
    revalidate: ['/prozesse', '/prozesse/:ergebnis'],
  },

  'einstellungen.prozess_abnahme': {
    label: 'Diagramm abnehmen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Hält die Kundenabnahme einer Prozessversion fest (wer, wann, mit welcher ' +
      'Anmerkung) — der Beleg, den die Startseite verspricht: „Das ist die Abnahme, ' +
      'kein Lastenheft." Schaltet NICHTS; das Aktivieren bleibt ein eigener Schritt.',
    bindung: 'frei',
    schema: z.object({
      prozess_code: z.string().min(1),
      version: z.number().int().positive(),
      notiz: z.string().max(1000).optional(),
    }),
    zusammenfassung: (p) => `${p.prozess_code} Version ${p.version} abgenommen`,
    formdata: (fd) => ({
      prozess_code: String(fd.get('prozess_code') ?? ''),
      version: Number(fd.get('version') ?? 0),
      notiz: String(fd.get('notiz') ?? '').trim() || undefined,
    }),
    revalidate: ['/prozesse/:ergebnis'],
  },

  'einstellungen.prozessversion_aktivieren': {
    label: 'Prozessversion aktivieren',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Prüft einen Entwurf (genau ein Start, alles erreichbar, azyklisch, XOR-Regeln, ' +
      'eindeutige Zustände) und schaltet ihn aktiv — die bisher aktive Version wird ' +
      'archiviert, der Prozess selbst aktiv. Bewusst OHNE ki: das Aktivieren bleibt ein ' +
      'menschlicher Klick nach Blick aufs Diagramm.',
    bindung: 'frei',
    schema: z.object({
      prozess_code: z.string().min(1),
      version: z.number().int().positive(),
    }),
    zusammenfassung: (p) => `${p.prozess_code} → Version ${p.version} aktiv`,
    formdata: (fd) => ({
      prozess_code: String(fd.get('prozess_code') ?? ''),
      version: Number(fd.get('version') ?? 0),
    }),
    revalidate: ['/prozesse', '/prozesse/:ergebnis'],
  },

  // --- Eigene Felder (Chamäleon) --------------------------------------------

  'einstellungen.feld_anlegen': {
    label: 'Eigenes Feld anlegen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    // KI-fähig: „lass uns noch ein Feld Liefertermin nachtragen" ist genau
    // die Sorte Nacharbeit, für die der Werkstatt-Chat da ist.
    ki: true,
    beschreibung:
      'Trägt ein einzelnes eigenes Feld nach (landet im zusatz-jsonb, erscheint in ' +
      'generierten Masken, ist über Bedingungspfade zusatz.<name> prozessfähig). Der ' +
      'REGELWEG ist prozess_entwerfen mit felder[] — dort entstehen die Felder MIT dem ' +
      'Ablauf. Diese Aktion ist für den Nachtrag: prozess_code setzen = Feld gehört zu ' +
      'genau diesem Ablauf, leer lassen = Feld gilt für ALLE Belege des Modells ' +
      '(z. B. ein Feld an jedem Kontakt).',
    bindung: 'frei',
    schema: z.object({
      modell: z.string().min(1),
      prozess_code: z
        .string()
        .max(40)
        .optional()
        .describe('Nur für diesen Prozess — leer = für alle Belege des Modells'),
      name: z
        .string()
        .min(1)
        .max(40)
        .regex(/^[a-z][a-z0-9_]*$/, 'Kleinbuchstaben, Ziffern und Unterstriche'),
      label: z.string().min(1).max(80),
      typ: z.enum(['text', 'nummer', 'schalter', 'auswahl', 'datum']),
      pflicht: z.boolean().default(false),
      auswahl: z.array(z.string()).optional().describe('Werte für typ auswahl'),
      schritte: z
        .array(z.string())
        .optional()
        .describe('Schritt-Codes, in deren Maske das Feld erscheint — leer = in jedem'),
      in_liste: z.boolean().default(false).describe('Zusätzlich als Spalte in der Vorgangsliste'),
    }),
    zusammenfassung: (p) => `${p.prozess_code ?? p.modell}.${p.name} (${p.typ})`,
    formdata: (fd) => {
      // `[] || undefined` wäre IMMER das Array (leer ist truthy) — deshalb
      // die length-Weiche: kein Wert soll auch kein Parameter sein.
      const auswahl = String(fd.get('auswahl') ?? '')
        .split(/[,\n]/)
        .map((v) => v.trim())
        .filter(Boolean)
      const schritte = fd
        .getAll('schritte')
        .map((v) => String(v).trim())
        .filter(Boolean)
      return {
        modell: String(fd.get('modell') ?? ''),
        prozess_code: String(fd.get('prozess_code') ?? '').trim() || undefined,
        name: String(fd.get('name') ?? '').trim(),
        label: String(fd.get('label') ?? '').trim(),
        typ: String(fd.get('typ') ?? 'text'),
        pflicht: fd.get('pflicht') === 'on',
        auswahl: auswahl.length ? auswahl : undefined,
        schritte: schritte.length ? schritte : undefined,
        in_liste: fd.get('in_liste') === 'on',
      }
    },
    revalidate: ['/prozesse'],
  },

  'einstellungen.feld_loeschen': {
    label: 'Eigenes Feld löschen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Entfernt die Felddefinition — bereits erfasste Werte bleiben im zusatz-jsonb stehen.',
    bindung: 'frei',
    schema: z.object({
      modell: z.string().min(1),
      name: z.string().min(1),
      prozess_code: z
        .string()
        .max(40)
        .optional()
        .describe('Feld dieses Prozesses — leer trifft das modellweite Feld gleichen Namens'),
    }),
    formdata: (fd) => ({
      modell: String(fd.get('modell') ?? ''),
      name: String(fd.get('name') ?? '').trim(),
      prozess_code: String(fd.get('prozess_code') ?? '').trim() || undefined,
    }),
    revalidate: ['/prozesse'],
  },

  // --- Benutzerverwaltung (nur Admin) ---------------------------------------

  'einstellungen.benutzer_anlegen': {
    label: 'Benutzer anlegen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Legt ein Benutzerkonto an: Anmeldung per E-Mail oder — für Lager und Fertigung ohne ' +
      'E-Mail — per Benutzername (beides eindeutig), Hauptrolle und optionale Zusatzrollen.',
    bindung: 'frei',
    schema: z
      .object({
        email: z.string().trim().toLowerCase().email('Bitte eine gültige E-Mail-Adresse angeben').optional(),
        benutzername: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9][a-z0-9._-]{1,39}$/, 'Benutzername: 2–40 Zeichen, a–z, 0–9, Punkt, Strich, Unterstrich')
          .optional(),
        name: z.string().min(1, 'Bitte einen Namen angeben').max(100),
        password: z.string().min(8, 'Das Passwort braucht mindestens 8 Zeichen'),
        role: z.enum(['admin', 'verwaltung', 'mitarbeiter', 'lager', 'fertigung']),
        zusatz_rollen: z.array(z.enum(['mitarbeiter', 'lager', 'fertigung'])).default([]),
      })
      .refine((p) => p.email || p.benutzername, 'Bitte E-Mail oder Benutzername angeben.'),
    zusammenfassung: (p) => `${p.email ?? p.benutzername} (${[p.role, ...p.zusatz_rollen].join(' + ')})`,
    formdata: (fd) => ({
      email: String(fd.get('email') ?? '').trim() || undefined,
      benutzername: String(fd.get('benutzername') ?? '').trim() || undefined,
      name: String(fd.get('name') ?? '').trim(),
      password: String(fd.get('password') ?? ''),
      role: String(fd.get('role') ?? ''),
      zusatz_rollen: fd.getAll('zusatz_rollen').map(String),
    }),
    revalidate: ['/einstellungen/benutzer'],
  },

  'einstellungen.benutzer_rolle': {
    label: 'Rolle ändern',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Ändert Hauptrolle und Zusatzrollen eines Benutzers (Rechte = Vereinigung, z. B. Lager + ' +
      'Fertigung) — der letzte aktive Administrator ist geschützt.',
    bindung: 'beleg',
    schema: z.object({
      role: z.enum(['admin', 'verwaltung', 'mitarbeiter', 'lager', 'fertigung']),
      zusatz_rollen: z.array(z.enum(['mitarbeiter', 'lager', 'fertigung'])).optional(),
    }),
    formdata: (fd) => ({
      role: String(fd.get('role') ?? ''),
      zusatz_rollen: fd.has('zusatz_gezeigt') ? fd.getAll('zusatz_rollen').map(String) : undefined,
    }),
    revalidate: ['/einstellungen/benutzer'],
  },

  'einstellungen.benutzer_aktiv': {
    label: 'Aktivieren/Deaktivieren',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Aktiviert oder deaktiviert ein Konto; beim Deaktivieren enden laufende Sitzungen sofort.',
    bindung: 'beleg',
    schema: z.object({ active: z.boolean() }),
    revalidate: ['/einstellungen/benutzer'],
  },

  'einstellungen.benutzer_loeschen': {
    label: 'Benutzer löschen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Löscht ein Konto endgültig (z. B. das Seed-Konto oder ein Testkonto): Sitzungen, ' +
      'zweiter Faktor und Geräte verschwinden, Zuständigkeiten an Belegen werden geleert — ' +
      'der Verlauf behält den Namen. Wer im Betrieb gearbeitet hat, besser deaktivieren. ' +
      'Nicht das eigene Konto, nie der letzte aktive Administrator.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/benutzer'],
  },

  'einstellungen.benutzer_befugnisse': {
    label: 'Befugnisse setzen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Setzt die personengebundenen Befugnisse eines Benutzers (z. B. „Bestellungen ' +
      'freigeben") — Prozessschritte verlangen sie, der Torwächter prüft sie.',
    bindung: 'beleg',
    schema: z.object({
      befugnisse: z.array(z.enum(['einkauf:freigabe'])).default([]),
    }),
    formdata: (fd) => ({
      befugnisse: fd.getAll('befugnisse').map(String).filter(Boolean),
    }),
    revalidate: ['/einstellungen/benutzer'],
  },

  'einstellungen.benutzer_passwort': {
    label: 'Passwort zurücksetzen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Setzt ein neues Passwort und beendet alle Sitzungen des Kontos.',
    bindung: 'beleg',
    schema: z.object({
      password: z.string().min(8, 'Das Passwort braucht mindestens 8 Zeichen'),
    }),
    formdata: (fd) => ({ password: String(fd.get('password') ?? '') }),
    revalidate: ['/einstellungen/benutzer'],
  },

  'einstellungen.benutzer_zweifaktor_zuruecksetzen': {
    label: 'Zweiten Faktor zurücksetzen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Entfernt TOTP-Geheimnis, Backup-Codes und vertraute Geräte eines Kontos und beendet ' +
      'seine Sitzungen — für Telefon verloren oder Wechsel. Der nächste Login richtet neu ein ' +
      '(bei Pflicht) bzw. läuft ohne zweiten Faktor (freiwillig).',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/benutzer'],
  },

  'einstellungen.sicherheit_setzen': {
    label: 'Sicherheit: Pflicht für den zweiten Faktor',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Betreiber-Schalter (settings.sicherheit): „alle" = jeder Benutzer richtet den zweiten ' +
      'Faktor beim nächsten Login ein, „admins" = nur Administratoren müssen, „freiwillig" = ' +
      'niemand muss. Standard ohne Eintrag ist alle.',
    bindung: 'frei',
    schema: z.object({
      zwei_faktor: z
        .enum(['alle', 'admins', 'freiwillig'])
        .describe('alle | admins | freiwillig'),
    }),
    zusammenfassung: (p) => `Zweiter Faktor: ${p.zwei_faktor}`,
    formdata: (fd) => ({ zwei_faktor: String(fd.get('zwei_faktor') ?? 'alle') }),
    revalidate: ['/einstellungen/sicherheit', '/einstellungen/benutzer'],
  },
  // --- Benachrichtigungen (Telegram) ------------------------------------------

  'einstellungen.benachrichtigungen_setzen': {
    label: 'Benachrichtigungen: was geht an Telegram',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Schalter je Ereignisart (settings.benachrichtigungen): Anmeldungen, Fehlversuche/Sperren, ' +
      'endgültig fehlgeschlagene Jobs, Dienststörungen, tägliche Einkaufs-Zusammenfassung. Gilt beim Senden — auch für schon ' +
      'eingereihte Meldungen. Zugangsdaten (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID) sind Umgebungsvariablen.',
    bindung: 'frei',
    schema: z.object({
      logins: z.boolean().default(true),
      fehlversuche: z.boolean().default(true),
      jobs: z.boolean().default(true),
      dienste: z.boolean().default(true),
      einkauf: z.boolean().default(true),
      zulauf: z.boolean().default(true),
      sicherheit: z.boolean().default(true),
      ueberverkauf: z.boolean().default(true),
      aufgaben: z.boolean().default(true),
    }),
    zusammenfassung: (p) =>
      `Telegram: ${(['logins', 'fehlversuche', 'jobs', 'dienste', 'einkauf', 'zulauf', 'sicherheit', 'ueberverkauf', 'aufgaben'] as const)
        .filter((k) => p[k])
        .join(', ') || 'alles aus'}`,
    formdata: (fd) => ({
      logins: fd.get('logins') === 'on',
      fehlversuche: fd.get('fehlversuche') === 'on',
      jobs: fd.get('jobs') === 'on',
      dienste: fd.get('dienste') === 'on',
      einkauf: fd.get('einkauf') === 'on',
      zulauf: fd.get('zulauf') === 'on',
      sicherheit: fd.get('sicherheit') === 'on',
      ueberverkauf: fd.get('ueberverkauf') === 'on',
      aufgaben: fd.get('aufgaben') === 'on',
    }),
    revalidate: ['/einstellungen/benachrichtigungen'],
  },

  'einstellungen.telegram_test': {
    label: 'Telegram-Testnachricht senden',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Reiht eine Testnachricht ein und sendet sie sofort — prüft Token, Chat-ID und Erreichbarkeit. ' +
      'Das Ergebnis steht im Transaktionslog (System telegram).',
    bindung: 'frei',
    schema: z.object({}),
    revalidate: ['/einstellungen/benachrichtigungen', '/integrationen/transaktionen'],
  },

  'einstellungen.dienste_pruefen': {
    label: 'Dienste jetzt prüfen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Lässt den Dienste-Wächter sofort laufen (sonst alle fünf Minuten per Cron): DHL, Shopify, ' +
      'Resend, Anthropic, OpenAI, Telegram, Druckbrücke. Ergebnis in dienst_status; Störungen ' +
      'ab dem zweiten Fehlschlag in Folge als Telegram-Meldung.',
    bindung: 'frei',
    schema: z.object({}),
    revalidate: ['/integrationen', '/einstellungen/produktivgang'],
  },

  'einstellungen.peak_starten': {
    label: 'Peak-Modus einschalten',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Peak-Modus (Entscheidungslog 2026-11-29) für ein Zeitfenster einschalten oder planen — für ' +
      'Produktstarts und Aktionen. Zuerst läuft der Vorab-Check (Datenbank, Shopify-Verbindung und ' +
      'Schreibmodus, Webhooks, Eingang, Warteschlange, Zeitplaner, Sperre, Abweichungen Shop/KRNL, ' +
      'DHL, Druck, Telegram). Bei grünem oder gelbem Licht wird der Peak aktiv bzw. geplant; bei ' +
      'Rot nur mit „trotzdem". Im Fenster hat der Shop-Weg Vorrang: Nebenarbeiten (Postfach, ' +
      'KI-Spur, Sendungsverfolgung, Importe im Hintergrund) ruhen und werden danach nachgeholt, ' +
      'schwere Handgriffe (Importe, Übernahmen, Abgleiche von Hand, KI-Chat) sind gesperrt. Das ' +
      'Fenster endet von selbst, höchstens 12 Stunden.',
    bindung: 'frei',
    schema: z.object({
      von: z.string().optional().describe('Beginn als ISO-Zeitpunkt; leer oder vergangen = ab sofort'),
      bis: z.string().describe('Ende als ISO-Zeitpunkt, höchstens 12 Stunden nach dem Beginn'),
      trotzdem: z.boolean().optional().describe('true = auch bei rotem Vorab-Check einschalten'),
    }),
    zusammenfassung: (p) => `Peak-Modus ${p.von ? `ab ${p.von}` : 'ab sofort'} bis ${p.bis}${p.trotzdem ? ' (trotz rotem Check)' : ''}`,
    revalidate: ['/'],
  },

  'einstellungen.peak_pruefen': {
    label: 'Peak-Modus: Vorab-Check wiederholen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Lässt den Vorab-Check des Peak-Modus noch einmal laufen, ohne am Fenster etwas zu ändern. ' +
      'Läuft oder ist ein Peak geplant, wird das Ergebnis daran gemerkt.',
    bindung: 'frei',
    schema: z.object({}),
    revalidate: ['/'],
  },

  'einstellungen.peak_beenden': {
    label: 'Peak-Modus beenden',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Beendet den laufenden Peak sofort bzw. verwirft den geplanten. Ruhende Nebenarbeiten laufen ' +
      'mit dem nächsten Minutentakt wieder an und holen nach, was liegen blieb.',
    bindung: 'frei',
    schema: z.object({}),
    revalidate: ['/'],
  },

  'einstellungen.telegram_chats': {
    label: 'Telegram: Chat-IDs ermitteln',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Fragt beim Bot nach (getUpdates), welche Chats ihm zuletzt geschrieben haben — daraus liest ' +
      'der Betreiber die TELEGRAM_CHAT_ID ab. Vorher den Bot anschreiben bzw. in die Gruppe holen.',
    bindung: 'frei',
    schema: z.object({}),
    revalidate: [],
  },

  // --- Registrierungen von der öffentlichen Startseite ----------------------

  'einstellungen.registrierung_status': {
    label: 'Registrierung bearbeiten',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Setzt den Bearbeitungsstand einer Registrierung von der Startseite (offen, ' +
      'kontaktiert, erledigt, abgelehnt) und hält eine Notiz fest. Der Eingang selbst ' +
      'läuft ohne Sitzung über /api/registrierung — alles danach über diesen Weg.',
    bindung: 'beleg',
    schema: z.object({
      status: z.enum(['offen', 'kontaktiert', 'erledigt', 'abgelehnt']),
      notiz: z.string().max(2000).optional(),
    }),
    zusammenfassung: (p) => `Registrierung → ${p.status}`,
    formdata: (fd) => ({
      status: String(fd.get('status') ?? 'offen'),
      notiz: String(fd.get('notiz') ?? '').trim() || undefined,
    }),
    revalidate: ['/einstellungen/registrierungen'],
  },

  // --- Arbeitsplätze und Drucker (0087) --------------------------------------
  // Die Arbeitsplätze selbst pflegen fertigung.arbeitsplatz_anlegen/_aendern
  // (eine Liste für alles); hier kommen Drucker und Druckwege dazu.

  'einstellungen.drucker_speichern': {
    label: 'Drucker speichern',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Legt einen Drucker der Druckbrücke an oder ändert ihn (mit id): Standort, Name unter ' +
      'Windows, Typ (Etikett oder A4), Etikettenmaße und das DHL-Format für Versandlabels, ' +
      'die auf ihm gedruckt werden.',
    bindung: 'frei',
    schema: z.object({
      id: z.string().guid().optional().describe('leer = neu anlegen'),
      name: z.string().min(1, 'Der Drucker braucht einen Namen.').max(100),
      work_center_id: z.string().guid().optional().describe('Standort (Arbeitsplatz)'),
      druckername: z.string().max(200).optional().describe('Name unter Windows; leer = Standarddrucker'),
      typ: z.enum(['label', 'a4']),
      breite_mm: z.number().positive().max(1000).optional(),
      hoehe_mm: z.number().positive().max(1000).optional(),
      dhl_format: z
        .enum(DRUCKFORMATE.map((f) => f.wert) as [string, ...string[]])
        .optional()
        .describe('leer = Standardformat aus Versand & Druck'),
    }),
    zusammenfassung: (p) =>
      `${p.name} (${p.typ === 'a4' ? 'A4' : `Etikett ${p.breite_mm ?? '?'} × ${p.hoehe_mm ?? '?'} mm`})`,
    formdata: (fd) => ({
      id: String(fd.get('id') ?? '') || undefined,
      name: String(fd.get('name') ?? '').trim(),
      work_center_id: String(fd.get('work_center_id') ?? '') || undefined,
      druckername: String(fd.get('druckername') ?? '').trim() || undefined,
      typ: String(fd.get('typ') ?? 'label'),
      breite_mm: optionaleZahl(fd.get('breite_mm')),
      hoehe_mm: optionaleZahl(fd.get('hoehe_mm')),
      dhl_format: String(fd.get('dhl_format') ?? '') || undefined,
    }),
    revalidate: ['/einstellungen/arbeitsplaetze'],
  },

  'einstellungen.drucker_schalten': {
    label: 'Drucker an/aus',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Schaltet einen Drucker ab oder wieder an. Abgeschaltet bekommt er keine Aufträge — ' +
      'seine Druckwege fallen auf den Ersatzdrucker bzw. den Browser zurück.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/arbeitsplaetze'],
  },

  'einstellungen.drucker_loeschen': {
    label: 'Drucker löschen',
    bereich: 'einstellungen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Löscht einen Drucker samt seiner Druckwege. Offene Aufträge an ihm werden storniert ' +
      '(als Fehler vermerkt); erledigte behalten ihren Verlauf ohne Drucker.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/arbeitsplaetze'],
  },

  'einstellungen.druckweg_setzen': {
    label: 'Druckweg setzen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Legt fest, auf welchem Drucker ein Arbeitsplatz eine Druckart druckt — ohne ' +
      'Arbeitsplatz ist es der Ersatzdrucker für alle Plätze ohne eigenen Weg. Ohne Drucker ' +
      'wird der Weg entfernt.',
    bindung: 'frei',
    schema: z.object({
      work_center_id: z.string().guid().optional().describe('leer = Ersatz für alle Plätze'),
      druckart: z.enum(DRUCKARTEN),
      drucker_id: z.string().guid().optional().describe('leer = Weg entfernen'),
    }),
    zusammenfassung: (p) =>
      `${DRUCKART_LABELS[p.druckart as Druckart]}: ${p.drucker_id ? 'Drucker gesetzt' : 'Weg entfernt'}` +
      (p.work_center_id ? '' : ' (Ersatz)'),
    formdata: (fd) => ({
      work_center_id: String(fd.get('work_center_id') ?? '') || undefined,
      druckart: String(fd.get('druckart') ?? ''),
      drucker_id: String(fd.get('drucker_id') ?? '') || undefined,
    }),
    revalidate: ['/einstellungen/arbeitsplaetze'],
  },

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  'einstellungen.sendungsverfolgung_setzen': {
    label: '17TRACK: Anmeldung der Zulauf-Sendungen',
    bereich: 'einstellungen',
    nurSystem: true,
    prozessfrei: true,
    beschreibung:
      'Ob Sendungsnummern des Einkaufs automatisch bei 17TRACK angemeldet werden (kostet je Sendung Kontingent) ' +
      'oder nur von Hand per „Verfolgen" (Standard, schont das Kontingent). Reserve: unter dieser Restmenge ' +
      'meldet KRNL nicht mehr automatisch an (settings.track17).',
    bindung: 'frei',
    schema: z.object({
      automatisch: z.boolean().default(false),
      reserve: z.number({ error: typFehler('Reserve: ganze Zahl') }).int().min(0).max(100000).default(20),
    }),
    zusammenfassung: (p) =>
      p.automatisch ? `17TRACK: automatisch anmelden, Reserve ${p.reserve}` : '17TRACK: Anmeldung nur von Hand',
    formdata: (fd) => ({
      automatisch: fd.get('automatisch') === 'on',
      reserve: Number(String(fd.get('reserve') ?? '20').trim() || '0'),
    }),
    revalidate: ['/einstellungen/anbindungen'],
  },
} satisfies Record<string, RegistrierteAktion<any>>
