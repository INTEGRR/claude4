import { z } from 'zod'
import { geld, type RegistrierteAktion } from './typen.ts'

/**
 * Aktionen des Produktbereichs. Die Produktanlage hat EINE Definition und
 * drei Transporte (KI-Chat, generierte Maske, Prozesstest) — seit der
 * Auflösung des KI-Anlage-Katalogs lebt sie hier, die Fachlogik weiter in
 * ki/produkt-anlegen.ts (Entscheidungslog 2026-08-27).
 */

interface Attribut {
  name: string
  werte: { name: string; aufpreis?: number; kuerzel?: string; farbe?: string }[]
}

export const PRODUKTE = {
  'produkte.produkt_anlegen': {
    label: 'Produkt anlegen',
    bereich: 'produkte',
    ki: true,
    beschreibung:
      'Legt ein Produkt an — mit Attributen entsteht daraus sofort die komplette ' +
      'Variantenmatrix (z. B. 3 Farben × 4 Schaltertypen = 12 Varianten). Fehlende Attribute ' +
      'und Attributwerte werden dabei mit angelegt, vorhandene wiederverwendet (Abgleich über ' +
      'den Namen). Taugt auch für Einkaufsteile: verkaufbar=false, einkaufbar=true.',
    bindung: 'frei',
    schema: z.object({
      name: z.string().min(1).max(200),
      verkaufspreis: z.number().nonnegative().optional().describe('Listenpreis netto'),
      einstandspreis: z.number().nonnegative().optional().describe('Plankosten je Stück'),
      gewicht_g: z.number().nonnegative().max(1_000_000).optional(),
      verkaufbar: z.boolean().default(true),
      einkaufbar: z.boolean().default(false),
      route: z.enum(['kaufen', 'fertigen']).optional(),
      einheit: z.string().max(20).optional().describe('Mengeneinheit über den Namen, z. B. Stück, m, g (Standard: Stück)'),
      sku: z
        .string()
        .max(40)
        .optional()
        .describe('Artikelnummer; mit Attributen als Präfix, ergänzt um die Kürzel je Wert'),
      beschreibung: z.string().max(500).optional().describe('Belegtext Verkauf'),
      attribute: z
        .array(
          z.object({
            name: z.string().min(1).max(60).describe('z. B. Farbe oder Switch'),
            werte: z
              .array(
                z.object({
                  name: z.string().min(1).max(60),
                  aufpreis: z.number().optional().describe('Aufschlag auf den Listenpreis'),
                  kuerzel: z.string().max(8).optional().describe('für die SKU, z. B. BK'),
                  farbe: z
                    .string()
                    .regex(/^#[0-9a-fA-F]{6}$/, 'Farbe als Hex-Wert, z. B. #1a1a1a')
                    .optional(),
                }),
              )
              .min(1)
              .max(40),
          }),
        )
        .max(3)
        .default([])
        .describe('Höchstens drei Attribute — die Matrix wächst multiplikativ'),
    }).refine(
      (p) => p.attribute.reduce((n, a) => n * a.werte.length, 1) <= 200,
      { message: 'Mehr als 200 Varianten — bitte die Attributwerte eingrenzen', path: ['attribute'] },
    ),
    zusammenfassung: (p) => {
      const varianten = p.attribute.reduce((n: number, a: Attribut) => n * a.werte.length, 1)
      const teile = p.attribute
        .map((a: Attribut) => `${a.name} (${a.werte.map((w) => w.name).join(', ')})`)
        .join(' × ')
      return (
        `${p.name}${p.verkaufspreis ? `, ${geld(p.verkaufspreis)}` : ''}` +
        (p.attribute.length > 0 ? ` — ${teile} ⇒ ${varianten} Varianten` : ' — ohne Varianten')
      )
    },
    revalidate: ['/produkte'],
  },

  'produkte.produkt_erfassen': {
    label: 'Produkt erfassen',
    bereich: 'produkte',
    beschreibung:
      'Einfache Anlage über das Formular (Preise, Routen, Artikelnummer) — für die ' +
      'Variantenmatrix den Anlage-Assistenten oder produkt_anlegen nutzen.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      name: z.string().min(1, 'Bitte einen Namen angeben').max(200),
      uom_id: z.string().min(1),
      list_price: z.number().nonnegative().default(0),
      standard_cost: z.number().nonnegative().default(0),
      weight_g: z.number().nonnegative().default(0),
      can_be_sold: z.boolean().default(false),
      can_be_purchased: z.boolean().default(false),
      route_buy: z.boolean().default(false),
      route_manufacture: z.boolean().default(false),
      route_mto: z.boolean().default(false),
      sku: z.string().max(40).optional(),
    }),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim(),
      uom_id: String(fd.get('uom_id') ?? ''),
      list_price: Number(fd.get('list_price') ?? 0),
      standard_cost: Number(fd.get('standard_cost') ?? 0),
      weight_g: Number(fd.get('weight_g') ?? 0),
      can_be_sold: fd.get('can_be_sold') === 'on',
      can_be_purchased: fd.get('can_be_purchased') === 'on',
      route_buy: fd.get('route_buy') === 'on',
      route_manufacture: fd.get('route_manufacture') === 'on',
      route_mto: fd.get('route_mto') === 'on',
      sku: String(fd.get('sku') ?? '').trim() || undefined,
    }),
    revalidate: ['/produkte'],
  },

  'produkte.produkt_aendern': {
    label: 'Produkt ändern',
    bereich: 'produkte',
    beschreibung:
      'Ändert Preise, Routen, Steuern, Belegtexte, Zolldaten und Versandmerkmale. ' +
      'An Shopify geht dabei nichts — Produktdaten pflegt der Shop selbst.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      name: z.string().min(1).max(200),
      list_price: z.number().nonnegative().default(0),
      standard_cost: z.number().nonnegative().default(0),
      weight_g: z.number().nonnegative().default(0),
      purchase_uom_id: z.string().optional(),
      invoice_policy: z.string().default('order'),
      bill_policy: z.string().default('received'),
      can_be_sold: z.boolean().default(false),
      can_be_purchased: z.boolean().default(false),
      route_buy: z.boolean().default(false),
      route_manufacture: z.boolean().default(false),
      route_mto: z.boolean().default(false),
      category_id: z.string().optional(),
      sale_delay: z.number().nonnegative().default(0),
      hs_code: z.string().max(20).optional(),
      country_of_origin: z.string().max(2).optional(),
      sale_tax_id: z.string().optional(),
      purchase_tax_id: z.string().optional(),
      // Bei Shop-Produkten steht hier die Shop-Beschreibung (HTML, oft viele
      // tausend Zeichen) — die Grenze darf das Speichern von Routen nicht verhindern.
      description_sale: z.string().max(100_000).optional(),
      description_purchase: z.string().max(2000).optional(),
      description_picking: z.string().max(2000).optional(),
      responsible_id: z.string().optional(),
      tracking: z.string().default('none'),
      kleinpaket: z.boolean().default(false),
      platzbedarf: z.number().positive().default(1),
    }),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim(),
      list_price: Number(fd.get('list_price') ?? 0),
      standard_cost: Number(fd.get('standard_cost') ?? 0),
      weight_g: Number(fd.get('weight_g') ?? 0),
      purchase_uom_id: String(fd.get('purchase_uom_id') ?? '') || undefined,
      invoice_policy: String(fd.get('invoice_policy') ?? 'order'),
      bill_policy: String(fd.get('bill_policy') ?? 'received'),
      can_be_sold: fd.get('can_be_sold') === 'on',
      can_be_purchased: fd.get('can_be_purchased') === 'on',
      route_buy: fd.get('route_buy') === 'on',
      route_manufacture: fd.get('route_manufacture') === 'on',
      route_mto: fd.get('route_mto') === 'on',
      category_id: String(fd.get('category_id') ?? '') || undefined,
      sale_delay: Number(fd.get('sale_delay') ?? 0),
      hs_code: String(fd.get('hs_code') ?? '').trim() || undefined,
      country_of_origin:
        String(fd.get('country_of_origin') ?? '').trim().toUpperCase() || undefined,
      sale_tax_id: String(fd.get('sale_tax_id') ?? '') || undefined,
      purchase_tax_id: String(fd.get('purchase_tax_id') ?? '') || undefined,
      description_sale: String(fd.get('description_sale') ?? '').trim() || undefined,
      description_purchase: String(fd.get('description_purchase') ?? '').trim() || undefined,
      description_picking: String(fd.get('description_picking') ?? '').trim() || undefined,
      responsible_id: String(fd.get('responsible_id') ?? '') || undefined,
      tracking: String(fd.get('tracking') ?? 'none'),
      kleinpaket: fd.get('kleinpaket') === 'on',
      platzbedarf: Math.max(Number(fd.get('platzbedarf') ?? 1) || 1, 0.01),
    }),
    revalidate: ['/produkte/:id'],
  },

  'produkte.attribut_zuweisen': {
    label: 'Attribut zuweisen',
    bereich: 'produkte',
    beschreibung: 'Weist der Vorlage ein Attribut mit Werten zu und erzeugt die Variantenmatrix.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      attribute_id: z.string().min(1, 'Bitte ein Attribut auswählen'),
      value_ids: z.array(z.string()).min(1, 'Bitte mindestens einen Wert auswählen'),
    }),
    formdata: (fd) => ({
      attribute_id: String(fd.get('attribute_id') ?? ''),
      value_ids: fd.getAll('value_ids').map(String).filter(Boolean),
    }),
    revalidate: ['/produkte/:id'],
  },

  'produkte.variante_codes': {
    label: 'Variantencodes setzen',
    bereich: 'produkte',
    beschreibung: 'Artikelnummer, Barcode und Shopify-Verknüpfung einer Variante.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      sku: z.string().max(60).optional(),
      barcode: z.string().max(60).optional(),
      shopify_variant_id: z.string().max(80).optional(),
    }),
    formdata: (fd) => ({
      sku: String(fd.get('sku') ?? '').trim() || undefined,
      barcode: String(fd.get('barcode') ?? '').trim() || undefined,
      shopify_variant_id: String(fd.get('shopify_variant_id') ?? '').trim() || undefined,
    }),
    revalidate: ['/produkte/variante/:id', '/produkte/:ergebnis'],
  },

  'produkte.varianten_codes': {
    label: 'Artikelnummern und Barcodes pflegen',
    bereich: 'produkte',
    beschreibung:
      'Setzt Artikelnummer (SKU) und Barcode (EAN) mehrerer Varianten eines Produkts in einem Schritt — ' +
      'die Tabelle auf der Produktseite. Leer = kein Code. Doppelte Codes werden mit Namen abgelehnt.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      zeilen: z
        .array(
          z.object({
            variant_id: z.string().guid(),
            sku: z.string().max(60).optional(),
            barcode: z.string().max(60).optional(),
          }),
        )
        .min(1)
        .max(500),
    }),
    formdata: (fd) => ({
      zeilen: fd.getAll('variant_id').map((id) => ({
        variant_id: String(id),
        sku: String(fd.get(`sku:${id}`) ?? '').trim() || undefined,
        barcode: String(fd.get(`barcode:${id}`) ?? '').trim() || undefined,
      })),
    }),
    revalidate: ['/produkte/:id'],
  },

  'produkte.variante_herausloesen': {
    label: 'Variante als eigenes Produkt herauslösen',
    bereich: 'produkte',
    nurSystem: true,
    beschreibung:
      'Macht aus einer Variante ein eigenes Produkt mit neuem Namen (record_id = product_variants.id). Die ' +
      'Variante behält ihre ID: Bestand, Lagerbewegungen, Stücklistenzeilen, Belege und die Artikelnummer ' +
      'bleiben unverändert an ihr. Das bisherige Produkt verliert den Attributwert. Eine Shop-Verknüpfung ' +
      'bleibt — im Shop ist der Artikel weiter Variante des alten Produkts; Titel und Preise werden dann in ' +
      'keiner Richtung abgeglichen. Nicht für gefertigte Produkte mit Stückliste und nicht für die einzige Variante.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      name: z.string().trim().min(1, 'Bitte den Namen des neuen Produkts angeben').max(200),
    }),
    zusammenfassung: (p) => `Variante herauslösen als „${p.name}"`,
    formdata: (fd) => ({ name: String(fd.get('name') ?? '') }),
    revalidate: ['/produkte', '/produkte/:ergebnis', '/produkte/variante/:id'],
  },

  'produkte.varianten_herausloesen': {
    label: 'Alle Varianten als eigene Produkte führen',
    bereich: 'produkte',
    nurSystem: true,
    ki: true,
    beschreibung:
      'Macht aus JEDER Variante eines Produkts ein eigenes Produkt (record_id = product_templates.id) — für ' +
      'Teile, die in Stücklisten stecken (Switches, Gehäuse, Plates, PCBs): ein Teil, ein Artikel. Jede ' +
      'Variante behält ihre ID: Bestand, Zählungen, Lagerbewegungen, Stücklistenzeilen, Belege und ' +
      'Artikelnummer bleiben unverändert an ihr. namen ist optional (Varianten-ID → neuer Produktname); ' +
      'ohne Angabe heißt das Produkt „<Produktname> <Attributwerte>". Lieferantenpreise und Schlagworte ' +
      'des alten Produkts gehen auf alle neuen über, das alte Produkt wird archiviert. Shop-Verknüpfungen ' +
      'bleiben — im Shop sind die Artikel weiter Varianten des alten Produkts; Titel und Preise werden ' +
      'dann in keiner Richtung abgeglichen. Nicht für gefertigte Produkte mit Stückliste.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      namen: z.record(z.string(), z.string().trim().max(200)).optional().describe('Varianten-ID → Name des neuen Produkts'),
    }),
    zusammenfassung: () => 'Alle Varianten als eigene Produkte führen',
    formdata: (fd) => {
      const namen: Record<string, string> = {}
      for (const [k, v] of fd.entries()) {
        if (k.startsWith('name:') && String(v).trim()) namen[k.slice(5)] = String(v).trim()
      }
      return { namen }
    },
    revalidate: ['/produkte', '/produkte/:id'],
  },

  'produkte.produkt_loeschen': {
    label: 'Produkt löschen',
    bereich: 'produkte',
    nurAdmin: true,
    beschreibung:
      'Löscht ein Produkt mit seinen Varianten und seiner Stückliste endgültig — sofern es in keinem Beleg ' +
      'vorkommt (keine Aufträge, Lagerbewegungen, Rechnungen). Kommt es in Belegen vor, wird es stattdessen ' +
      'archiviert: es verschwindet aus Listen und Auswahlfeldern, die Belege bleiben lesbar, und es lässt sich ' +
      'wiederherstellen. Abgelehnt wird, solange Bestand da ist, Bewegungen offen sind oder das Produkt ' +
      'Komponente einer aktiven Stückliste ist.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({}),
    revalidate: ['/produkte'],
  },

  'produkte.produkt_wiederherstellen': {
    label: 'Archiviertes Produkt wiederherstellen',
    bereich: 'produkte',
    nurAdmin: true,
    beschreibung: 'Macht ein archiviertes Produkt mit seinen Varianten wieder aktiv.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({}),
    revalidate: ['/produkte', '/produkte/:id'],
  },

  'produkte.shop_projekt_setzen': {
    label: 'Shop-Projekt für mehrere Produkte setzen',
    bereich: 'produkte',
    prozessfrei: true,
    beschreibung:
      'Gibt mehreren Produkten auf einmal dasselbe Shop-Projekt (der gemeinsame Name, unter dem z. B. die ' +
      'Farben einer Tastatur in der Shop-Verfügbarkeit als eine Karte stehen). Leer = Projekt entfernen. ' +
      'Ändert nichts an Bestand oder Regeln.',
    bindung: 'frei',
    schema: z.object({
      template_ids: z.array(z.string().guid()).min(1, 'Bitte erst Produkte anhaken').max(200),
      projekt: z.string().trim().max(100).nullable().describe('leer = kein Projekt'),
    }),
    zusammenfassung: (p) => `${p.template_ids.length} Produkte: Shop-Projekt ${p.projekt ?? '—'}`,
    formdata: (fd) => ({
      template_ids: fd.getAll('template_id').map(String),
      projekt: String(fd.get('projekt') ?? '').trim() || null,
    }),
    revalidate: ['/produkte', '/verkauf/shop-verfuegbarkeit'],
  },

  'produkte.auflage_setzen': {
    label: 'Nummerierte Auflage für Produkte setzen',
    bereich: 'produkte',
    prozessfrei: true,
    ki: true,
    beschreibung:
      'Legt eine nummerierte Auflage fest (z. B. „Founders Edition", Nr. 1 bis 96) und hängt die gewählten ' +
      'Produkte daran. Jedes verkaufte Stück dieser Produkte — egal in welcher Variante — bekommt die nächste ' +
      'Nummer in der Reihenfolge der Bestellungen; mehrere Produkte teilen sich eine Auflage über den ' +
      'gleichen Namen. name leer = die Produkte aus ihrer Auflage nehmen. Vergebene Nummern bleiben, die ' +
      'Auflage lässt sich nicht unter eine schon vergebene Nummer kürzen.',
    bindung: 'frei',
    schema: z
      .object({
        template_ids: z.array(z.string().guid()).min(1, 'Bitte erst Produkte anhaken').max(200),
        name: z.string().trim().max(60).nullable().describe('leer = keine Auflage'),
        von: z.number().int().min(1).max(100000).optional().describe('erste Nummer, Standard 1'),
        bis: z.number().int().min(1).max(100000).optional().describe('letzte Nummer'),
      })
      .refine((p) => !p.name || p.bis !== undefined, 'Bitte die letzte Nummer angeben (z. B. 96)')
      .refine((p) => !p.name || (p.bis ?? 0) >= (p.von ?? 1), 'Die letzte Nummer liegt vor der ersten'),
    zusammenfassung: (p) =>
      p.name
        ? `${p.template_ids.length} Produkte: Auflage „${p.name}" Nr. ${p.von ?? 1}–${p.bis}`
        : `${p.template_ids.length} Produkte: keine Auflage`,
    formdata: (fd) => {
      const zahl = (k: string) => {
        const v = String(fd.get(k) ?? '').trim()
        return v === '' ? undefined : Number(v)
      }
      return {
        template_ids: fd.getAll('template_id').map(String),
        name: String(fd.get('auflage') ?? '').trim() || null,
        von: zahl('von'),
        bis: zahl('bis'),
      }
    },
    revalidate: ['/produkte', '/verkauf/abverkauf'],
  },

  'produkte.attribut_anlegen': {
    label: 'Attribut anlegen',
    bereich: 'produkte',
    beschreibung: 'Legt ein Attribut mit Werten an (vorhandene Namen werden wiederverwendet).',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      name: z.string().min(1, 'Bitte einen Namen angeben').max(60),
      werte: z.array(z.string()).min(1, 'Bitte mindestens einen Wert angeben (kommagetrennt)'),
    }),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim(),
      werte: String(fd.get('values') ?? '')
        .split(/[,\n]/)
        .map((v) => v.trim())
        .filter(Boolean),
    }),
    revalidate: ['/produkte/attribute'],
  },

  'produkte.lieferantenpreis_anlegen': {
    label: 'Lieferantenpreis anlegen',
    bereich: 'produkte',
    beschreibung:
      'Preisliste je Lieferant am Produkt: je Zeile eine Staffel ab Mindestmenge (MOQ), ' +
      'mit Rabatt, Lieferzeit und Gültigkeit. Die Beschaffung empfiehlt Mengen ab der ' +
      'MOQ und zieht den Staffelpreis der bestellten Menge.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      vendor_id: z.string().min(1, 'Bitte einen Lieferanten auswählen'),
      preis: z.number().nonnegative(),
      rabatt: z.number().min(0).max(100).default(0),
      moq: z.number().nonnegative().default(0),
      lieferzeit_tage: z.number().int().nonnegative().default(0),
      gueltig_von: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      gueltig_bis: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }),
    formdata: (fd) => ({
      vendor_id: String(fd.get('vendor_id') ?? ''),
      preis: Number(fd.get('preis') ?? 0),
      rabatt: Number(fd.get('rabatt') ?? 0),
      moq: Number(fd.get('moq') ?? 0),
      lieferzeit_tage: Number(fd.get('lieferzeit_tage') ?? 0),
      gueltig_von: String(fd.get('gueltig_von') ?? '') || undefined,
      gueltig_bis: String(fd.get('gueltig_bis') ?? '') || undefined,
    }),
    revalidate: ['/produkte/:id', '/lager/beschaffung'],
  },

  'produkte.lieferantenpreis_loeschen': {
    label: 'Lieferantenpreis löschen',
    bereich: 'produkte',
    beschreibung: 'Entfernt eine Staffelzeile aus der Lieferanten-Preisliste des Produkts.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      preis_id: z.string().min(1),
    }),
    formdata: (fd) => ({
      preis_id: String(fd.get('preis_id') ?? ''),
    }),
    revalidate: ['/produkte/:id', '/lager/beschaffung'],
  },

  'produkte.ek_preise_setzen': {
    label: 'Einkaufspreise setzen',
    bereich: 'produkte',
    beschreibung:
      'Setzt den Einkaufspreis (Standard) mehrerer Artikel in einem Zug — gedacht für die Teile einer ' +
      'Stückliste. Vorhandener Bestand wird dabei zum neuen Preis bewertet (wie beim Ändern am Artikel); ' +
      'Mengen bleiben unberührt, an den Shop geht nichts.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      preise: z
        .array(
          z.object({
            template_id: z.string().guid(),
            preis: z.number().nonnegative('Der Preis darf nicht negativ sein').max(1_000_000),
          }),
        )
        .min(1, 'Bitte mindestens einen Preis angeben')
        .max(500),
    }),
    zusammenfassung: (p) => `${p.preise.length} Einkaufspreise setzen`,
    revalidate: ['/lager/bewertung', '/finanzen'],
  },

  'produkte.zu_shopify': {
    label: 'In Shopify anlegen',
    bereich: 'produkte',
    beschreibung:
      'Legt das Produkt samt Varianten in Shopify an und verknüpft beide Seiten — danach laufen Bestandsabgleich und Bestellzuordnung automatisch.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({}),
    revalidate: ['/produkte/:id'],
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<string, RegistrierteAktion<any>>
