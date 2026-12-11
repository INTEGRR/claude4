import { z } from 'zod'
import type { RegistrierteAktion } from './typen.ts'
import { plural } from '../../shared/format.ts'
import { MASSENDRUCK_LIMIT } from '../../versand/massendruck-logik.ts'

/**
 * Aktionen des Versands. Kern für den Shopify-Prozess (P4) ist
 * `versand.label_erstellen` — Massendruck, Storno, Tracking und Retouren
 * sind Werkzeuge außerhalb des Prozessflusses (prozessfrei).
 */
export const VERSAND = {
  'versand.label_erstellen': {
    label: 'DHL-Label erstellen',
    bereich: 'versand',
    beschreibung:
      'Erstellt das Versandlabel für eine Lieferung — Produkt und Versicherung nach den ' +
      'Versandregeln (überschreibbar), Zolldaten bei Drittland automatisch — und bucht sie ' +
      'aus: Warenausgang, Kartonage, Shop-Rückmeldung mit Sendungsnummer. Nur mit ' +
      '„nicht ausbuchen" bleibt es beim Label. Eine ausgebuchte Lieferung bekommt nach ' +
      'einem Storno ein Ersatz-Label (die neue Nummer geht an den Shop).',
    bindung: 'beleg',
    modell: 'stock_picking',
    // Entscheidungslog 2026-10-01, „Label bucht aus": das Label IST der
    // Warenausgang — wie beim Packtisch-Abschluss.
    uebergang: { von: ['assigned'], nach: ['done'] },
    schema: z.object({
      weight_g: z.number().positive().optional().describe('Gewicht überschreiben (Gramm)'),
      dhl_product: z.string().max(20).optional().describe('DHL-Produkt überschreiben'),
      nicht_ausbuchen: z.boolean().default(false).describe('Nur das Label, nicht ausbuchen'),
    }),
    formdata: (fd) => ({
      weight_g: fd.get('weight_g') ? Number(fd.get('weight_g')) : undefined,
      dhl_product: String(fd.get('dhl_product') ?? '') || undefined,
      nicht_ausbuchen: fd.get('nicht_ausbuchen') === 'on',
    }),
    revalidate: ['/versand', '/lager', '/lager/:id'],
  },

  // Prüfwerkzeug ohne Zustandswechsel (Entscheidungslog 2026-10-01, „Adresse
  // prüfen"): kein Prozessschritt, sondern ein Knopf neben dem Label — am
  // Auftrag, in der Versandliste und am Packtisch.
  'versand.adresse_pruefen': {
    label: 'Adresse prüfen',
    bereich: 'versand',
    ki: true,
    prozessfrei: true,
    beschreibung:
      'Lässt DHL die Sendung einer Lieferung prüfen, ohne ein Label zu erstellen (Shipping-API ' +
      'validate=true, derselbe Request wie beim Label). Ergebnis in Klartext: „Adresse ok" oder die ' +
      'Beanstandungen (Hausnummer fehlt, PLZ passt nicht zum Ort …). Gespeichert wird nur ein ' +
      'Protokolleintrag an der Lieferung.',
    bindung: 'beleg',
    modell: 'stock_picking',
    schema: z.object({
      weight_g: z.number().positive().optional().describe('Gewicht überschreiben (Gramm)'),
      dhl_product: z.string().max(20).optional().describe('DHL-Produkt überschreiben'),
    }),
    zusammenfassung: () => 'Lieferadresse bei DHL prüfen (ohne Label)',
    formdata: (fd) => ({
      weight_g: fd.get('weight_g') ? Number(fd.get('weight_g')) : undefined,
      dhl_product: String(fd.get('dhl_product') ?? '') || undefined,
    }),
    revalidate: ['/lager/:id'],
  },

  'versand.packzettel_drucken': {
    label: 'Packzettel drucken (Auswahl)',
    bereich: 'versand',
    beschreibung:
      'Druckt die Packzettel der ausgewählten Lieferungen — auf dem A4-Drucker des ' +
      'Arbeitsplatzes, sonst auf dem Ersatzdrucker; ohne Drucker öffnet der Sammeldruck ' +
      'im Browser. Der Packzettel ist zugleich der Kommissionierbeleg.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      ids: z.array(z.string().guid()).min(1, 'Bitte mindestens eine Lieferung auswählen').max(100),
    }),
    zusammenfassung: (p) => `${p.ids.length} Packzettel`,
    formdata: (fd) => ({ ids: fd.getAll('ids').map(String).filter(Boolean) }),
    revalidate: ['/versand'],
  },

  // Neudruck ohne Zustandswechsel (Entscheidungslog 2026-12-11): der Knopf
  // „Erneut drucken" in der Zoll-Abfrage des Packtischs — Label und Buchung
  // bleiben unberührt.
  'versand.zolldokument_drucken': {
    label: 'Zolldokument (CN23) erneut drucken',
    bereich: 'versand',
    prozessfrei: true,
    beschreibung:
      'Druckt das bei DHL schon erzeugte Zolldokument (CN23) der Sendung einer Lieferung noch ' +
      'einmal — auf dem A4-Drucker des Arbeitsplatzes, sonst öffnet das PDF im Browser. Es wird ' +
      'kein neues Label erstellt und nichts gebucht; gespeichert wird nur ein Protokolleintrag ' +
      'an der Lieferung.',
    bindung: 'beleg',
    modell: 'stock_picking',
    schema: z.object({}),
    zusammenfassung: () => 'Zolldokument (CN23) erneut drucken',
    formdata: () => ({}),
  },

  'versand.packtisch_abschliessen': {
    label: 'Packtisch: Sendung abschließen',
    bereich: 'versand',
    beschreibung:
      'Schließt eine gepackte Lieferung in einem Zug ab: prüft die gescannten Positionen ' +
      'gegen die Sollmengen (Schlüssel = SKU oder Artikel-Barcode), erstellt das DHL-Label ' +
      '(bzw. verwendet ein vorhandenes wieder), bucht den Warenausgang, verbraucht die ' +
      'Kartonage und reiht die Shop-Rückmeldung mit Tracking ein — Shopify benachrichtigt ' +
      'den Kunden.',
    bindung: 'beleg',
    modell: 'stock_picking',
    uebergang: { von: ['assigned'], nach: ['done'] },
    schema: z.object({
      gepackt: z
        .record(z.string(), z.number().nonnegative())
        .default({})
        .describe('Gescannte Mengen je SKU/Barcode'),
      weight_g: z.number().positive().optional().describe('Gewicht überschreiben (Gramm)'),
      dhl_product: z.string().max(20).optional().describe('DHL-Produkt überschreiben'),
    }),
    formdata: (fd) => {
      const gepackt: Record<string, number> = {}
      for (const [key, wert] of fd.entries()) {
        if (!key.startsWith('gepackt_')) continue
        const menge = Number(wert)
        if (Number.isFinite(menge)) gepackt[key.slice('gepackt_'.length)] = menge
      }
      return {
        gepackt,
        weight_g: fd.get('weight_g') ? Number(fd.get('weight_g')) : undefined,
        dhl_product: String(fd.get('dhl_product') ?? '') || undefined,
      }
    },
    revalidate: ['/versand', '/scanner', '/lager/:id'],
  },

  'versand.label_stornieren': {
    label: 'Label stornieren',
    bereich: 'versand',
    beschreibung:
      'Storniert eine Sendung bei DHL (bis zum Tagesabschluss) und entfernt sie aus der Liste.',
    bindung: 'beleg',
    modell: 'shipment',
    prozessfrei: true,
    schema: z.object({}),
    revalidate: ['/versand'],
  },

  'versand.tracking_aktualisieren': {
    label: 'Tracking aktualisieren',
    bereich: 'versand',
    ki: true,
    beschreibung: 'Fragt den Sendungsstatus offener Sendungen bei DHL ab (Rate-Limit beachtet).',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({}),
    zusammenfassung: () => 'Sendungsstatus aller offenen Sendungen bei DHL abfragen',
    revalidate: ['/versand'],
  },

  'versand.massendruck': {
    label: 'Massendruck',
    bereich: 'versand',
    beschreibung:
      'Labels für die angezeigten versandbereiten Lieferungen nach Regelvorschlag — mit ' +
      '`ids` genau diese, jede frisch geprüft (was inzwischen ein Label hat, nicht mehr ' +
      'versandbereit oder angehalten ist, wird übersprungen und genannt); ohne `ids` die ' +
      'gefilterte Liste. Jede wird dabei ausgebucht (Warenausgang + Shopify-Rückmeldung); ' +
      'nur mit „nicht ausbuchen" bleibt es bei den Labels.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      // Expand-Contract (2026-12-06): mit ids genau die angezeigten
      // Lieferungen; die Filterfelder bleiben als Rückfall gültig.
      ids: z
        .array(z.string().guid())
        .min(1)
        .max(MASSENDRUCK_LIMIT, `Höchstens ${MASSENDRUCK_LIMIT} Lieferungen je Lauf`)
        .optional()
        .describe('Angezeigte Lieferungen in Anzeige-Reihenfolge; leer = Filter'),
      einzel: z.boolean().default(false).describe('Nur Ein-Positions-Lieferungen'),
      sku: z.string().max(60).default(''),
      land: z.string().max(8).default(''),
      produkt: z.string().max(20).default(''),
      nicht_ausbuchen: z.boolean().default(false).describe('Nur Labels, nicht ausbuchen'),
    }),
    formdata: (fd) => ({
      ids: fd.getAll('ids').map(String).filter(Boolean).length
        ? fd.getAll('ids').map(String).filter(Boolean)
        : undefined,
      einzel: fd.get('einzel') === 'on',
      sku: String(fd.get('sku') ?? ''),
      land: String(fd.get('land') ?? ''),
      produkt: String(fd.get('produkt') ?? ''),
      nicht_ausbuchen: fd.get('nicht_ausbuchen') === 'on',
    }),
    revalidate: ['/versand', '/lager'],
  },

  'versand.artikelgewicht_setzen': {
    label: 'Artikelgewicht setzen',
    bereich: 'versand',
    beschreibung:
      'Setzt das Gewicht eines Artikels (Gramm je Stück) direkt im Versand — für Artikel ohne ' +
      'gepflegtes Gewicht (aus Shopify nicht übernommen). Gilt für alle Varianten des Artikels; ' +
      'Paketgewicht und DHL-Produktvorschlag rechnen danach damit.',
    bindung: 'frei',
    prozessfrei: true,
    ki: true,
    schema: z.object({
      variant_id: z.string().guid(),
      weight_g: z.number().int().min(1, 'Gewicht in Gramm, mindestens 1').max(100000),
    }),
    zusammenfassung: (p) => `Artikelgewicht ${p.weight_g} g`,
    formdata: (fd) => ({
      variant_id: String(fd.get('variant_id') ?? ''),
      weight_g: Math.round(Number(String(fd.get('weight_g') ?? '').replace(',', '.'))),
    }),
    revalidate: ['/versand', '/scanner'],
  },

  'versand.zolldaten_setzen': {
    label: 'Zolldaten setzen',
    bereich: 'versand',
    beschreibung:
      'Setzt Zolltarifnummer (HS-Code) und Herkunftsland eines Artikels direkt im Versand — für ' +
      'Drittland-Pakete (Schweiz, UK …), deren Zolldokument diese Angaben braucht. Gilt für alle ' +
      'Varianten des Artikels.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      template_id: z.string().guid(),
      hs_code: z
        .string()
        .transform((v) => v.replace(/[\s.]/g, ''))
        .pipe(z.string().regex(/^[0-9]{6,11}$/, 'Zolltarifnummer: 6 bis 11 Ziffern')),
      country_of_origin: z
        .string()
        .transform((v) => v.trim().toUpperCase())
        .pipe(z.string().regex(/^[A-Z]{2}$/, 'Herkunftsland als Ländercode, z. B. CN oder DE')),
    }),
    zusammenfassung: (p) => `Zolldaten: HS ${p.hs_code}, Herkunft ${p.country_of_origin}`,
    formdata: (fd) => ({
      template_id: String(fd.get('template_id') ?? ''),
      hs_code: String(fd.get('hs_code') ?? ''),
      country_of_origin: String(fd.get('country_of_origin') ?? ''),
    }),
    revalidate: ['/versand', '/produkte'],
  },

  'versand.adresse_freigeben': {
    label: 'Adresse trotzdem freigeben',
    bereich: 'versand',
    beschreibung:
      'Gibt einen Auftrag, dessen Lieferadresse die Eingangsprüfung beanstandet hat (Packstation ohne ' +
      'Postnummer, DHL lehnt die Adresse ab), bewusst zum Versand frei — etwa wenn der Kunde die Adresse ' +
      'bestätigt hat. Das Label entsteht dann mit der Adresse, wie sie ist.',
    bindung: 'beleg',
    modell: 'sales_order',
    prozessfrei: true,
    schema: z.object({}),
    zusammenfassung: () => 'Lieferadresse trotz Beanstandung zum Versand freigeben',
    revalidate: ['/versand', '/verkauf/:id'],
  },

  'versand.adresse_hinweis_erledigt': {
    label: 'Adressänderung nach dem Label erledigt',
    bereich: 'versand',
    beschreibung:
      'Hakt den Hinweis ab, dass die Lieferadresse in Shopify geändert wurde, nachdem das Label schon ' +
      'erstellt war (KRNL hat sie nicht übernommen) — etwa wenn das Paket geprüft oder das Label neu ' +
      'erstellt ist. Ändert weder Adresse noch Label.',
    bindung: 'beleg',
    modell: 'sales_order',
    prozessfrei: true,
    schema: z.object({}),
    zusammenfassung: () => 'Hinweis „Adresse nach dem Label geändert" abhaken',
    revalidate: ['/versand', '/verkauf/:id'],
  },

  'versand.gewichte_aus_shopify': {
    label: 'Gewichte aus Shopify übernehmen',
    bereich: 'versand',
    beschreibung:
      'Holt je verknüpfter Shop-Variante das Gewicht aus Shopify (nur lesend) und setzt es am ' +
      'Artikel, wo KRNL noch keines führt; mit „überschreiben" auch gepflegte.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({ ueberschreiben: z.boolean().default(false) }),
    zusammenfassung: (p) => (p.ueberschreiben ? 'Gewichte aus Shopify (überschreiben)' : 'Gewichte aus Shopify'),
    formdata: (fd) => ({ ueberschreiben: fd.get('ueberschreiben') === 'on' }),
    revalidate: ['/versand', '/scanner', '/produkte'],
  },

  'versand.gelabelte_ausbuchen': {
    label: 'Gelabelte Lieferungen ausbuchen',
    bereich: 'versand',
    beschreibung:
      'Bucht Lieferungen aus, die schon ein Label haben, aber noch nicht ausgebucht sind ' +
      '(Warenausgang, Kartonage, Shop-Rückmeldung mit Sendungsnummer) — Labels aus der Zeit, ' +
      'als Ausbuchen ein Haken war, oder bewusst „nur Label". Ohne Auswahl alle.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      ids: z.array(z.string().guid()).min(1).max(500).optional().describe('Lieferungen; leer = alle'),
    }),
    zusammenfassung: (p) =>
      p.ids ? `${plural(p.ids.length, 'gelabelte Lieferung', 'gelabelte Lieferungen')} ausbuchen` : 'alle gelabelten Lieferungen ausbuchen',
    formdata: (fd) => {
      const ids = fd.getAll('ids').map(String).filter(Boolean)
      return { ids: ids.length ? ids : undefined }
    },
    revalidate: ['/versand', '/lager'],
  },

  'versand.retourenlabel_erstellen': {
    label: 'Retourenlabel erstellen',
    bereich: 'versand',
    beschreibung: 'Erstellt ein DHL-Retourenlabel für einen Kunden und mailt es ihm zu.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      partner_id: z.string().min(1, 'Bitte einen Kunden auswählen'),
      reference: z.string().max(50).optional(),
    }),
    formdata: (fd) => ({
      partner_id: String(fd.get('partner_id') ?? ''),
      reference: String(fd.get('reference') ?? '') || undefined,
    }),
    revalidate: ['/versand/retouren'],
  },

  // Label ohne Auftrag (0165, Entscheidungslog 2026-12-11): Werkzeug wie das
  // Retourenlabel — kein Beleg, kein Zustandswechsel, kein Warenausgang.
  'versand.label_ohne_auftrag': {
    label: 'Label ohne Auftrag erstellen',
    bereich: 'versand',
    beschreibung:
      'Erstellt ein DHL-Versandlabel an einen Kontakt, ohne Lieferung und ohne Auftrag — z. B. ' +
      'für ein Ersatzteil oder einen Brief mit Sendungsnummer. Die Adresse kommt aus dem Kontakt; ' +
      'mitgegebene Adressfelder gelten nur für dieses Label. Kein Warenausgang, keine Shop-Meldung. ' +
      'Nur Deutschland und EU (Drittland braucht Zolldaten aus einem Auftrag).',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      partner_id: z.string().guid('Bitte einen Kontakt auswählen'),
      weight_g: z.number().positive('Bitte das Gewicht angeben').max(31500, 'Höchstens 31,5 kg je Paket'),
      reference: z.string().max(35).optional().describe('Vermerk auf dem Label, z. B. „Muster Presse"'),
      dhl_product: z.string().max(20).optional().describe('DHL-Produkt überschreiben'),
      empfaenger_name: z.string().max(100).optional().describe('Name auf dem Label (leer = wie im Kontakt)'),
      empfaenger_firma: z.string().max(100).optional(),
      empfaenger_strasse: z.string().max(100).optional(),
      empfaenger_hausnummer: z.string().max(20).optional(),
      empfaenger_zusatz: z.string().max(100).optional(),
      empfaenger_plz: z.string().max(12).optional(),
      empfaenger_ort: z.string().max(100).optional(),
      empfaenger_land: z.string().max(3).optional().describe('Ländercode, z. B. DE'),
    }),
    zusammenfassung: (p) => `Label ohne Auftrag, ${p.weight_g} g${p.reference ? ` — ${p.reference}` : ''}`,
    formdata: (fd) => {
      // Ein Feld, das im Formular steht, gilt — auch leer; fehlt es, gilt der Kontakt.
      const text = (k: string) => (fd.has(k) ? String(fd.get(k) ?? '') : undefined)
      const kg = Number(String(fd.get('gewicht_kg') ?? '').replace(',', '.'))
      return {
        partner_id: String(fd.get('partner_id') ?? ''),
        weight_g: fd.get('weight_g') ? Number(fd.get('weight_g')) : Math.round(kg * 1000),
        reference: String(fd.get('reference') ?? '') || undefined,
        dhl_product: String(fd.get('dhl_product') ?? '') || undefined,
        empfaenger_name: text('empfaenger_name'),
        empfaenger_firma: text('empfaenger_firma'),
        empfaenger_strasse: text('empfaenger_strasse'),
        empfaenger_hausnummer: text('empfaenger_hausnummer'),
        empfaenger_zusatz: text('empfaenger_zusatz'),
        empfaenger_plz: text('empfaenger_plz'),
        empfaenger_ort: text('empfaenger_ort'),
        empfaenger_land: text('empfaenger_land'),
      }
    },
    revalidate: ['/versand', '/versand/label'],
  },

  // --- Kartonagen (Versand-Konfiguration, nur Admin) -------------------------

  'versand.kartonage_speichern': {
    label: 'Kartonage speichern',
    bereich: 'versand',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Legt eine Kartonage an oder ändert sie (mit id) — Bestand, Preis und Leergewicht ' +
      'kommen aus dem verknüpften Bestandsartikel.',
    bindung: 'frei',
    schema: z.object({
      id: z.string().optional().describe('leer = neu anlegen'),
      name: z.string().min(1, 'Die Kartonage braucht einen Namen.').max(120),
      variant_id: z
        .string()
        .min(1, 'Bitte den Bestandsartikel wählen — ohne ihn gibt es keinen Verbrauch zu buchen.'),
      capacity: z.number().positive('Das Fassungsvermögen muss größer als 0 sein.'),
      max_content_g: z.number().int().positive('Das Höchstgewicht muss größer als 0 sein.'),
      kleinpaket: z.boolean().default(false),
      sequence: z.number().int().default(10),
    }),
    zusammenfassung: (p) => `${p.name} (fasst ${p.capacity}, max. ${p.max_content_g} g)`,
    formdata: (fd) => ({
      id: String(fd.get('id') ?? '') || undefined,
      name: String(fd.get('name') ?? '').trim(),
      variant_id: String(fd.get('variant_id') ?? ''),
      capacity: Number(String(fd.get('capacity') ?? '').replace(',', '.')),
      max_content_g: Math.round(Number(fd.get('max_content_g') ?? 0)),
      kleinpaket: fd.get('kleinpaket') === 'on',
      sequence: Math.round(Number(fd.get('sequence') ?? 10)) || 10,
    }),
    revalidate: ['/einstellungen/kartonagen', '/versand'],
  },

  'versand.kartonage_schalten': {
    label: 'Kartonage an/aus',
    bereich: 'versand',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Schaltet eine Kartonage für die automatische Auswahl an oder ab.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/kartonagen', '/versand'],
  },

  'versand.kartonage_loeschen': {
    label: 'Kartonage löschen',
    bereich: 'versand',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Entfernt die Kartonage — der verknüpfte Bestandsartikel bleibt bestehen.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/kartonagen', '/versand'],
  },

  // --- Versandregeln (nur Admin) ---------------------------------------------

  'versand.versandregel_speichern': {
    label: 'Versandregel speichern',
    bereich: 'versand',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Legt eine Versandregel an oder ändert sie (mit id): Bedingungen (Gewicht, Zone, SKUs, ' +
      'Kleinpaket-Passform) und mindestens eine Aktion (DHL-Produkt, Abrechnungsnummer oder ' +
      'Versicherung). Regeln werden nach Reihenfolge von oben ausgewertet.',
    bindung: 'frei',
    schema: z
      .object({
        id: z.string().optional().describe('leer = neu anlegen'),
        name: z.string().min(1, 'Die Regel braucht einen Namen.').max(120),
        sequence: z.number().int().default(10),
        min_weight_g: z.number().nullable().default(null),
        max_weight_g: z.number().nullable().default(null),
        zone: z.string().nullable().default(null),
        skus: z.array(z.string()).nullable().default(null),
        sku_scope: z.string().default('any'),
        require_kleinpaket_fit: z.boolean().default(false),
        dhl_product: z.string().nullable().default(null),
        billing_number: z.string().nullable().default(null),
        insurance_from_value: z.number().nullable().default(null),
      })
      .refine(
        (p) => p.dhl_product !== null || p.billing_number !== null || p.insurance_from_value !== null,
        {
          message:
            'Die Regel braucht mindestens eine Aktion (Produkt, Abrechnungsnummer oder Versicherung).',
          path: ['dhl_product'],
        },
      ),
    zusammenfassung: (p) => p.name,
    formdata: (fd) => {
      const zahl = (name: string): number | null => {
        const raw = String(fd.get(name) ?? '').trim().replace(',', '.')
        return raw === '' ? null : Number(raw)
      }
      const skus = String(fd.get('skus') ?? '')
        .split(/[,\n;]/)
        .map((s) => s.trim())
        .filter(Boolean)
      return {
        id: String(fd.get('id') ?? '') || undefined,
        name: String(fd.get('name') ?? '').trim(),
        sequence: zahl('sequence') ?? 10,
        min_weight_g: zahl('min_weight_g'),
        max_weight_g: zahl('max_weight_g'),
        zone: String(fd.get('zone') ?? '') || null,
        skus: skus.length ? skus : null,
        sku_scope: String(fd.get('sku_scope') ?? 'any'),
        require_kleinpaket_fit: fd.get('require_kleinpaket_fit') === 'on',
        dhl_product: String(fd.get('dhl_product') ?? '') || null,
        billing_number: String(fd.get('billing_number') ?? '').trim() || null,
        insurance_from_value: zahl('insurance_from_value'),
      }
    },
    revalidate: ['/einstellungen/versandregeln', '/versand'],
  },

  'versand.versandregel_schalten': {
    label: 'Versandregel an/aus',
    bereich: 'versand',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Schaltet eine Versandregel an oder ab, ohne sie zu löschen.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/versandregeln', '/versand'],
  },

  'versand.versandregel_loeschen': {
    label: 'Versandregel löschen',
    bereich: 'versand',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung: 'Entfernt die Versandregel endgültig.',
    bindung: 'beleg',
    schema: z.object({}),
    revalidate: ['/einstellungen/versandregeln', '/versand'],
  },

  'versand.versandregel_verschieben': {
    label: 'Versandregel verschieben',
    bereich: 'versand',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Tauscht die Auswertungsreihenfolge mit dem Nachbarn — Regeln gelten von oben nach unten.',
    bindung: 'beleg',
    schema: z.object({ richtung: z.enum(['hoch', 'runter']) }),
    revalidate: ['/einstellungen/versandregeln', '/versand'],
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<string, RegistrierteAktion<any>>
