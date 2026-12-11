import 'server-only'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sql } from '@/db/client'
import {
  type CreateShipmentInput,
  type CreatedShipment,
  DhlError,
  type TrackingResult,
  type ZollDaten,
  cancelShipment,
  createReturnLabel,
  createShipment,
  dhlConfig,
  dhlConfigured,
  productForCountry,
  toAlpha3,
  trackShipments,
  trackingUrl,
  unifiedTracking,
  validateShipment,
} from './dhl'
import { brauchtZoll, istBekanntesLand } from './dhl-codes'
import { type AdressPruefung, adresseEinzeilig, fehlendeAdressfelder } from './dhl-validierung'
import { type FirmaAdresse, versandAbsender } from './absender'
import { billingNumberForProduct } from './regeln-logik'
import { packstationErkennen, packstationVollstaendig } from './packstation'
import { hsFuerDhl } from './zoll-vorschlag'
import { vorschlaegeFuerPickings } from './regeln'
import { money } from '@/modules/shared/format'

/**
 * Labels werden bei uns gespeichert, weil DHL sie nur rund drei Tage vorhält.
 *
 * Die verlässliche Ablage ist die Datenbank (Spalte label_pdf) — sie
 * überlebt auch eine zustandslose Umgebung wie Vercel, wo nur /tmp
 * beschreibbar ist und beim nächsten Aufruf leer sein kann. Zusätzlich legen
 * wir die Datei ab, wenn ein dauerhaftes Verzeichnis konfiguriert ist; das
 * ist der Docker-Betrieb mit gemountetem Volume.
 */
const STORAGE_DIR = process.env.STORAGE_DIR
const DATEIABLAGE = Boolean(STORAGE_DIR) || !process.env.VERCEL

async function storeLabel(name: string, base64: string): Promise<string | null> {
  if (!DATEIABLAGE) return null
  const dir = path.join(STORAGE_DIR ?? path.join(process.cwd(), 'storage'), 'labels')
  try {
    await mkdir(dir, { recursive: true })
    const file = path.join(dir, name)
    await writeFile(file, Buffer.from(base64, 'base64'))
    return path.relative(process.cwd(), file)
  } catch {
    // Kein Schreibrecht: das PDF liegt ohnehin in der Datenbank, der Versand
    // darf daran nicht scheitern.
    return null
  }
}

interface CompanySettings extends FirmaAdresse {
  country: string
  email?: string
  phone?: string
}

async function companySettings(): Promise<CompanySettings> {
  const [row] = await sql<{ value: CompanySettings }[]>`
    select value from settings where key = 'company'`
  return versandAbsender(row.value)
}


export interface CreateLabelResult {
  shipmentId: string
  shipmentNumber: string
  labelPath: string | null
  warnings: string[]
  product: string
  ruleName: string | null
  /** DHL hat ein Zolldokument (CN23) geliefert — es muss mit ins Paket (0157). */
  zolldokument: boolean
}

/**
 * Zolldaten (CN23) für Drittland-Sendungen: Positionen aus den Bewegungen
 * der Lieferung, Werte aus den Auftragszeilen (sonst Listenpreis).
 */
async function zolldatenFuerPicking(
  pickingId: string,
  salesOrderId: string | null,
  invoiceNo: string,
): Promise<{ customs: ZollDaten; hinweise: string[] }> {
  // Je Variante eine Zollposition — der Wert kommt aus der Auftragszeile
  // DIESER Variante. Bis 2026-12-02 war nach Produkt gruppiert, die
  // Unterabfrage griff aber auf die Variante zu: Postgres lehnte jede
  // Drittland-Sendung ab („subquery uses ungrouped column"), Adressprüfung
  // wie Label.
  const positionen = await sql<
    {
      name: string
      hs_code: string | null
      country_of_origin: string | null
      weight_g: number
      qty: number
      value: number
    }[]
  >`
    select pt.name, pt.hs_code, pt.country_of_origin, pt.weight_g,
           sum(m.qty)::float as qty,
           coalesce(
             (select sol.price_unit from sales_order_lines sol
               where sol.order_id = ${salesOrderId} and sol.variant_id = m.variant_id
               order by sol.sequence
               limit 1),
             pt.list_price, 1)::float as value
    from stock_moves m
    join product_variants pv on pv.id = m.variant_id
    join product_templates pt on pt.id = pv.template_id
    where m.picking_id = ${pickingId} and m.state <> 'cancel'
    group by m.variant_id, pt.name, pt.hs_code, pt.country_of_origin, pt.weight_g, pt.list_price
    order by pt.name`

  // Versandkosten, die der Kunde bezahlt hat — laut DHL Pflicht und „müssen
  // zur Rechnung passen" (sie zählen zum Zollwert). Bis 2026-12-02 stand hier 0.
  const [auftrag] = salesOrderId
    ? await sql<{ versand: number | null; shop_nummer: string | null }[]>`
        select coalesce(versand_brutto, versandkosten)::float as versand, shopify_order_name as shop_nummer
        from sales_orders where id = ${salesOrderId}`
    : []
  const versand = Math.max(0, Math.round(Number(auftrag?.versand ?? 0) * 100) / 100)
  // Rechnungsnummer im CN23: die Bestellnummer, die auch der Kunde kennt (#45270), sonst die Auftragsnummer.
  const rechnungsnummer = auftrag?.shop_nummer || invoiceNo

  const ohneHsCode = positionen.filter((p) => !p.hs_code).map((p) => p.name)
  // Gepflegt, aber so nicht sendbar (DHL: nur Ziffern, 6/8/10 Stellen) — geht ohne Nummer raus, mit Hinweis.
  const hsUngueltig = positionen.filter((p) => p.hs_code && !hsFuerDhl(p.hs_code)).map((p) => `${p.name} („${p.hs_code}")`)
  return {
    customs: {
      invoiceNo: rechnungsnummer.slice(0, 35),
      exportType: 'COMMERCIAL_GOODS',
      postalCharges: { currency: 'EUR', value: versand },
      items: positionen.map((p) => ({
        itemDescription: p.name.slice(0, 50),
        // Ein unbekannter Ländercode fiele in toAlpha3 still auf DEU zurück — dann lieber weglassen (optional bei DHL).
        countryOfOrigin: p.country_of_origin && istBekanntesLand(p.country_of_origin) ? toAlpha3(p.country_of_origin) : undefined,
        hsCode: hsFuerDhl(p.hs_code) ?? undefined,
        packagedQuantity: Math.max(Math.round(Number(p.qty)), 1),
        itemValue: { currency: 'EUR', value: Math.round(Number(p.value) * 100) / 100 },
        itemWeight: { uom: 'g', value: Math.max(Number(p.weight_g), 1) },
      })),
    },
    hinweise: [
      ...(ohneHsCode.length
        ? [`Zoll: HS-Code fehlt bei ${ohneHsCode.join(', ')} — am Produkt pflegen, sonst drohen Verzögerungen.`]
        : []),
      ...(hsUngueltig.length
        ? [`Zoll: HS-Code ungültig bei ${hsUngueltig.join(', ')} — DHL nimmt nur 6, 8 oder 10 Ziffern; ohne Nummer gesendet, bitte am Produkt berichtigen.`]
        : []),
      ...positionen
        .filter((p) => !p.country_of_origin || !istBekanntesLand(p.country_of_origin))
        .map((p) => `Zoll: Herkunftsland fehlt bei ${p.name} — am Produkt pflegen.`),
    ],
  }
}

/** Empfänger eines Labels — Adresse ohne Beleg-Bezug (Lieferung ODER Reparatur). */
export interface LabelEmpfaenger {
  name: string
  /** Firma (0158) — zweite Namenszeile; bei Packstation-Kunden steht hier mitunter „Packstation 577". */
  company?: string
  street: string
  houseNumber: string
  addition?: string
  zip: string
  city: string
  /** ISO alpha-2 (wie in partners/sales_orders geführt). */
  countryAlpha2: string
  email?: string
  phone?: string
}

/** Was eine Sendung für DHL braucht — ohne Beleg-Bezug (Lieferung ODER Reparatur). */
interface SendungsDaten {
  empfaenger: LabelEmpfaenger
  reference: string
  weightG: number
  product: string
  billingNumber: string
  insuredValue: number | null
  customs: ZollDaten | null
  /** Format des Zieldruckers (0087); sonst der Standard aus settings.dhl. */
  printFormat?: string
}

/**
 * Der eine DHL-Kern, Teil 1: der Request — Absender aus den Firmendaten,
 * Druckformat aus den DHL-Einstellungen. Labeldruck und Adressprüfung bauen
 * ihn hierüber, damit geprüft wird, was gedruckt würde.
 */
async function dhlEingabe(input: SendungsDaten): Promise<{ eingabe: CreateShipmentInput; printFormat: string }> {
  const company = await companySettings()
  const [settings] = await sql<{ print_format: string | null }[]>`
    select value ->> 'print_format' as print_format from settings where key = 'dhl'`
  const printFormat = input.printFormat || settings?.print_format || '910-300-700'
  const e = input.empfaenger
  const packstation = packstationVollstaendig(packstationErkennen(e), e.countryAlpha2)
  return {
    printFormat,
    eingabe: {
      product: input.product,
      billingNumber: input.billingNumber,
      insuredValue: input.insuredValue,
      customs: input.customs,
      reference: input.reference,
      weightG: input.weightG,
      printFormat,
      shipper: {
        name: company.name,
        street: company.street,
        houseNumber: company.house,
        zip: company.zip,
        city: company.city,
        country: toAlpha3(company.country),
        email: company.email,
        phone: company.phone,
      },
      // Packstation (0158): vollständig erkannt → DHL-Format „Locker";
      // sonst die Hausadresse wie bisher, mit der Firma als zweiter Zeile.
      consignee: {
        name: e.name,
        company: packstation ? undefined : e.company,
        packstation: packstation ?? undefined,
        street: e.street,
        houseNumber: e.houseNumber,
        addition: e.addition,
        zip: e.zip,
        city: e.city,
        country: toAlpha3(e.countryAlpha2),
        email: e.email,
        phone: e.phone,
      },
    },
  }
}

/**
 * Der eine DHL-Kern, Teil 2: Aufruf und PDF-Ablage. Kein Datenbank-Insert —
 * den macht der Aufrufer, weil Lieferung und Reparatur an verschiedenen
 * Belegen hängen.
 */
async function dhlLabelErzeugen(
  input: SendungsDaten,
): Promise<{ result: CreatedShipment; labelPath: string | null; printFormat: string }> {
  const { eingabe, printFormat } = await dhlEingabe(input)
  const result = await createShipment(eingabe)
  const labelPath = result.labelBase64
    ? await storeLabel(`${result.shipmentNumber}.pdf`, result.labelBase64)
    : null
  return { result, labelPath, printFormat }
}

type Versandvorschlag = Awaited<ReturnType<typeof vorschlaegeFuerPickings>> extends Map<string, infer V> ? V : never

/** Die Lieferung, wie DHL sie bekommt — samt Regelvorschlag und Zolldaten. */
interface LieferSendung extends SendungsDaten {
  state: string
  pickingNumber: string
  salesOrderId: string | null
  ruleName: string | null
  vorschlag: Versandvorschlag | undefined
  zollHinweise: string[]
}

/**
 * Stellt die Sendung einer Lieferung zusammen — EINE Quelle für „Label
 * erstellen" und „Adresse prüfen". Adresse aus dem Auftrag (eingefroren beim
 * Import), sonst aus dem Kontakt; Produkt, Abrechnungsnummer und
 * Versicherung aus den Versandregeln (Vorschlag); explizite opts
 * überschreiben sie.
 */
async function sendungFuerPicking(
  pickingId: string,
  opts: { weightG?: number; product?: string; printFormat?: string },
): Promise<LieferSendung> {
  const [picking] = await sql<
    {
      id: string
      number: string
      state: string
      sales_order_id: string | null
      sales_order_number: string | null
      ship_name: string | null
      ship_company: string | null
      ship_street: string | null
      ship_house_number: string | null
      ship_street2: string | null
      ship_zip: string | null
      ship_city: string | null
      ship_country_code: string | null
      ship_email: string | null
      ship_phone: string | null
      partner_name: string | null
      partner_street: string | null
      partner_house: string | null
      partner_zip: string | null
      partner_city: string | null
      partner_country: string | null
      partner_email: string | null
      weight_g: number
    }[]
  >`
    select p.id, p.number, p.state,
           so.id as sales_order_id, so.number as sales_order_number,
           so.ship_name, so.ship_company, so.ship_street, so.ship_house_number, so.ship_street2,
           so.ship_zip, so.ship_city, so.ship_country_code, so.ship_email, so.ship_phone,
           part.name as partner_name, part.street as partner_street,
           part.house_number as partner_house, part.zip as partner_zip,
           part.city as partner_city, part.country_code as partner_country,
           part.email as partner_email,
           (select coalesce(sum(pt.weight_g * m.qty), 0)::int
              from stock_moves m
              join product_variants pv on pv.id = m.variant_id
              join product_templates pt on pt.id = pv.template_id
             where m.picking_id = p.id and m.state <> 'cancel') as weight_g
    from stock_pickings p
    left join sales_orders so on so.id = p.origin_id and p.origin_model = 'sales_order'
    left join partners part on part.id = p.partner_id
    where p.id = ${pickingId}`

  if (!picking) throw new Error('Lieferung nicht gefunden')
  if (picking.state === 'cancel') throw new Error('Die Lieferung ist storniert')

  const empfaenger: LabelEmpfaenger = {
    name: picking.ship_name ?? picking.partner_name ?? '',
    company: picking.ship_company ?? undefined,
    street: picking.ship_street ?? picking.partner_street ?? '',
    houseNumber: picking.ship_house_number ?? picking.partner_house ?? '',
    addition: picking.ship_street2 ?? undefined,
    zip: picking.ship_zip ?? picking.partner_zip ?? '',
    city: picking.ship_city ?? picking.partner_city ?? '',
    countryAlpha2: picking.ship_country_code ?? picking.partner_country ?? 'DE',
    email: picking.ship_email ?? picking.partner_email ?? undefined,
    phone: picking.ship_phone ?? undefined,
  }
  const fehlt = fehlendeAdressfelder(empfaenger)
  if (fehlt.length > 0) {
    throw new Error(
      `Die Lieferadresse ist unvollständig — es fehlt: ${fehlt.join(', ')} ` +
        '(Name, Straße, PLZ und Ort werden benötigt).',
    )
  }

  const vorschlag = (await vorschlaegeFuerPickings([pickingId])).get(pickingId)
  // Gewogen wird das Paket, nicht der Inhalt: ohne Handeingabe zählt das
  // Warengewicht plus Leergewicht der gewählten Kartonage.
  const weightG = Math.max(
    opts.weightG ?? vorschlag?.versandgewichtG ?? Number(picking.weight_g) ?? 0,
    1,
  )
  const product = opts.product ?? vorschlag?.product ?? productForCountry(empfaenger.countryAlpha2)
  // Bei Handwahl zählt die Regel nicht mehr als Urheber.
  const ruleName = opts.product ? null : (vorschlag?.productRegel ?? null)
  // Verfahren in der Abrechnungsnummer muss zum Produkt passen (Kleinpaket
  // bucht auf 62, Paket auf 01) — eine Regel darf sie explizit vorgeben.
  const billingNumber =
    vorschlag?.billingNumber ?? billingNumberForProduct(product, dhlConfig().billingNumber)
  const insuredValue = vorschlag?.insuredValue ?? null
  const reference = picking.sales_order_number ?? picking.number

  const zoll = brauchtZoll(empfaenger.countryAlpha2)
    ? await zolldatenFuerPicking(pickingId, picking.sales_order_id, reference)
    : null

  return {
    state: picking.state,
    pickingNumber: picking.number,
    salesOrderId: picking.sales_order_id,
    empfaenger,
    reference,
    weightG,
    product,
    billingNumber,
    insuredValue,
    customs: zoll?.customs ?? null,
    printFormat: opts.printFormat,
    ruleName,
    vorschlag,
    zollHinweise: zoll?.hinweise ?? [],
  }
}

/**
 * „Adresse prüfen" (2026-10-01): derselbe DHL-Request wie „Label erstellen"
 * (sendungFuerPicking + dhlEingabe), nur mit validate=true — kein Label,
 * keine Buchung, nichts gespeichert. Das Protokoll schreibt der Aufrufer.
 */
export async function adresseFuerPickingPruefen(
  pickingId: string,
  opts: { weightG?: number; product?: string; printFormat?: string } = {},
): Promise<{ pruefung: AdressPruefung; adresse: string; pickingNumber: string }> {
  if (!dhlConfigured()) {
    throw new DhlError(
      'DHL ist nicht konfiguriert — API-Key, GKP-Zugang und Abrechnungsnummer sind Umgebungsvariablen; was fehlt, zeigt Einstellungen → Schnittstellen.',
    )
  }
  const sendung = await sendungFuerPicking(pickingId, opts)
  const { eingabe } = await dhlEingabe(sendung)
  const pruefung = await validateShipment(eingabe)
  return { pruefung, adresse: adresseEinzeilig(sendung.empfaenger), pickingNumber: sendung.pickingNumber }
}

/**
 * Erstellt ein DHL-Label für eine Lieferung. Läuft bewusst synchron (nicht
 * über die Outbox): am Packtisch wird das Label sofort gebraucht.
 *
 * Produkt, Abrechnungsnummer und Versicherung kommen aus den Versandregeln
 * (Vorschlag); explizite opts überschreiben sie.
 */
export async function createLabelForPicking(
  pickingId: string,
  opts: { weightG?: number; product?: string; printFormat?: string } = {},
): Promise<CreateLabelResult> {
  if (!dhlConfigured()) {
    throw new DhlError(
      'DHL ist nicht konfiguriert — API-Key, GKP-Zugang und Abrechnungsnummer sind Umgebungsvariablen; was fehlt, zeigt Einstellungen → Schnittstellen.',
    )
  }
  // Schutz gegen doppelte Labels (0160): die Sperre deckt Prüfung, DHL-Aufruf
  // und Speichern ab — zwei Arbeitsplätze können nicht gleichzeitig für
  // dieselbe Lieferung ein Label kaufen.
  const sperre = await labelSperreNehmen(pickingId)
  try {
    return await labelFuerPickingUnterSperre(pickingId, opts)
  } finally {
    await labelSperreFreigeben(pickingId, sperre)
  }
}

/** Nach so vielen Minuten gilt eine Label-Sperre als verwaist (Absturz im DHL-Aufruf, der höchstens 25 s dauert). */
export const LABEL_SPERRE_MINUTEN = 5

/**
 * Label-Sperre nehmen (0160): Einfügen in label_sperren — der Primärschlüssel
 * entscheidet atomar, auch über den Transaktions-Pooler (kein Session-Lock,
 * keine Transaktion über den DHL-Aufruf). Eine verwaiste Sperre wird
 * übernommen. Liefert den Zeitstempel, an dem die eigene Sperre erkannt wird.
 */
async function labelSperreNehmen(pickingId: string): Promise<string> {
  const [neu] = await sql<{ seit: string }[]>`
    insert into label_sperren (picking_id) values (${pickingId})
    on conflict (picking_id) do update set seit = now()
      where label_sperren.seit < now() - make_interval(mins => ${LABEL_SPERRE_MINUTEN})
    returning seit::text as seit`
  if (neu) return neu.seit
  throw new Error(
    'Für diese Lieferung wird gerade schon ein Label erstellt (anderer Arbeitsplatz oder doppelter Klick). ' +
      'Bitte kurz warten und die Liste neu laden.',
  )
}

/** Nur die EIGENE Sperre freigeben — eine inzwischen übernommene bleibt stehen. */
async function labelSperreFreigeben(pickingId: string, seit: string): Promise<void> {
  // Als Text vergleichen: ein Zeitstempel-Parameter verlöre in postgres.js
  // die Mikrosekunden und träfe die eigene Sperre nie.
  await sql`delete from label_sperren where picking_id = ${pickingId} and seit::text = ${seit}`.catch(
    () => undefined,
  )
}

/** Verstoß gegen den eindeutigen Teil-Index shipments_picking_gueltig_uq (0160)? */
function istDoppelLabel(err: unknown): boolean {
  const e = err as { code?: string; constraint_name?: string } | null
  return e?.code === '23505' && e.constraint_name === 'shipments_picking_gueltig_uq'
}

async function labelFuerPickingUnterSperre(
  pickingId: string,
  opts: { weightG?: number; product?: string; printFormat?: string },
): Promise<CreateLabelResult> {
  // Fulfillment-Halt (0134): frisch im Shop nachsehen, bevor ein Label Geld
  // kostet und ausbucht — angehaltene Bestellungen gehen nicht raus.
  const { versandHaltPruefen } = await import('@/modules/integrationen/shop-halt')
  await versandHaltPruefen(pickingId)
  // Adresse klären (0158): ein Mangel aus der Eingangsprüfung hält das
  // Label an, bis die Adresse stimmt oder der Auftrag freigegeben ist.
  const { adresseSperrePruefen } = await import('./adress-eingang')
  await adresseSperrePruefen(pickingId)

  const sendung = await sendungFuerPicking(pickingId, opts)
  if (sendung.state === 'done') {
    // Das Label bucht aus (2026-10-01) — ein storniertes Label muss sich
    // trotzdem ersetzen lassen: eine ausgebuchte Lieferung bekommt ein
    // neues Label nur, wenn ihr letztes storniert wurde.
    const [storniert] = await sql<{ n: number }[]>`
      select count(*)::int as n from shipments
      where picking_id = ${pickingId} and state = 'cancelled'`
    if (Number(storniert.n) === 0) throw new Error('Die Lieferung ist bereits abgeschlossen')
  }

  const [open] = await sql<{ count: number }[]>`
    select count(*)::int as count from shipments
    where picking_id = ${pickingId} and state not in ('cancelled', 'failure')`
  if (Number(open.count) > 0) {
    throw new Error('Für diese Lieferung existiert bereits ein Label. Bitte zuerst stornieren.')
  }

  const { product, billingNumber, weightG, insuredValue, ruleName, vorschlag } = sendung
  const { result, labelPath, printFormat } = await dhlLabelErzeugen(sendung)

  const warnings = [...result.warnings, ...sendung.zollHinweise]
  let shipment: { id: string }
  try {
    const [neu] = await sql<{ id: string }[]>`
    insert into shipments (
      picking_id, sales_order_id, dhl_product, billing_number, weight_g,
      insured_value, rule_name, packaging_id,
      shipment_number, tracking_url, label_path, label_pdf, label_format, dhl_warnings, zoll_pdf)
    values (
      ${pickingId}, ${sendung.salesOrderId}, ${product}, ${billingNumber},
      ${weightG}, ${insuredValue}, ${ruleName}, ${vorschlag?.kartonage?.id ?? null},
      ${result.shipmentNumber}, ${result.trackingUrl}, ${labelPath},
      ${result.labelBase64 ? Buffer.from(result.labelBase64, 'base64') : null},
      ${printFormat},
      ${warnings.length ? sql.json(warnings) : null},
      ${result.zollBase64 ? Buffer.from(result.zollBase64, 'base64') : null})
    returning id`
    shipment = neu
  } catch (err) {
    // Das Label ist bei DHL schon gekauft, aber nicht in KRNL — es darf nicht
    // unbemerkt bleiben: sofort stornieren, sonst laut melden (0160).
    let storniert = false
    try {
      await cancelShipment(result.shipmentNumber)
      storniert = true
    } catch {
      storniert = false
    }
    const grund = istDoppelLabel(err)
      ? 'Für diese Lieferung gibt es inzwischen schon ein gültiges Label (doppeltes Label verhindert).'
      : `Das Label ließ sich nicht speichern: ${err instanceof Error ? err.message : String(err)}.`
    const folge = storniert
      ? ` Das eben erzeugte DHL-Label ${result.shipmentNumber} wurde wieder storniert.`
      : ` ACHTUNG: Das eben erzeugte DHL-Label ${result.shipmentNumber} ließ sich nicht stornieren — ` +
        'bitte im DHL-Geschäftskundenportal stornieren, sonst wird es berechnet.'
    await sql`select log_event('stock_picking', ${pickingId}, 'error',
      ${`${grund}${folge}`.slice(0, 1000)}, 'system')`.catch(() => undefined)
    throw new Error(`${grund}${folge}`)
  }

  await sql`select log_event('stock_picking', ${pickingId}, 'note',
    ${`DHL-Label erstellt: ${result.shipmentNumber} (${product}` +
      `${ruleName ? `, Regel „${ruleName}"` : ''}` +
      `${vorschlag?.kartonage ? `, Kartonage ${vorschlag.kartonage.name}` : ''}` +
      `${insuredValue ? `, versichert ${money(insuredValue)}` : ''})`}, 'system')`

  return {
    shipmentId: shipment.id,
    shipmentNumber: result.shipmentNumber,
    labelPath,
    warnings,
    product,
    ruleName,
    zolldokument: Boolean(result.zollBase64),
  }
}

/**
 * Rückversand eines reparierten Geräts an den Kunden: eine Sendung ohne
 * Lieferung (shipments.repair_order_id). Adresse vom Kunden, Referenz die
 * RMA-Nummer, Gewicht das Produktgewicht (oder Handeingabe), Produkt nach
 * Land. Keine Kartonage, keine Versicherung, kein Bestand — das Gerät gehört
 * dem Kunden. Tracking läuft über syncTracking wie bei jeder Sendung.
 */
export async function createLabelForRepair(
  repairId: string,
  opts: { weightG?: number; product?: string; printFormat?: string } = {},
): Promise<CreateLabelResult> {
  if (!dhlConfigured()) {
    throw new DhlError(
      'DHL ist nicht konfiguriert — API-Key, GKP-Zugang und Abrechnungsnummer sind Umgebungsvariablen; was fehlt, zeigt Einstellungen → Schnittstellen.',
    )
  }

  const [r] = await sql<
    {
      number: string
      state: string
      qty: number
      name: string | null
      street: string | null
      house_number: string | null
      street2: string | null
      zip: string | null
      city: string | null
      country_code: string | null
      email: string | null
      phone: string | null
      produkt: string
      weight_g: number | null
      hs_code: string | null
      country_of_origin: string | null
      list_price: number | null
    }[]
  >`
    select r.number, r.state, r.qty,
           p.name, p.street, p.house_number, p.street2, p.zip, p.city, p.country_code,
           p.email, p.phone,
           pt.name as produkt, pt.weight_g, pt.hs_code, pt.country_of_origin, pt.list_price
    from repair_orders r
    join partners p on p.id = r.partner_id
    join product_variants pv on pv.id = r.variant_id
    join product_templates pt on pt.id = pv.template_id
    where r.id = ${repairId}`
  if (!r) throw new Error('Reparaturauftrag nicht gefunden')
  if (r.state !== 'repaired') {
    throw new Error(`Rückversand nur nach abgeschlossener Reparatur (Status ${r.state})`)
  }

  const [open] = await sql<{ count: number }[]>`
    select count(*)::int as count from shipments
    where repair_order_id = ${repairId} and state not in ('cancelled', 'failure')`
  if (Number(open.count) > 0) {
    throw new Error('Für diese Reparatur existiert bereits ein Label. Bitte zuerst stornieren.')
  }

  const name = r.name ?? ''
  const street = r.street ?? ''
  const houseNumber = r.house_number ?? ''
  const zip = r.zip ?? ''
  const city = r.city ?? ''
  const countryAlpha2 = r.country_code ?? 'DE'
  if (!name || !street || !zip || !city) {
    throw new Error('Die Kundenadresse ist unvollständig (Name, Straße, PLZ und Ort werden benötigt).')
  }

  const qty = Math.max(Math.round(Number(r.qty)) || 1, 1)
  const weightG = Math.max(opts.weightG ?? Math.round(Number(r.weight_g ?? 0) * qty), 1)
  const product = opts.product ?? productForCountry(countryAlpha2)
  const billingNumber = billingNumberForProduct(product, dhlConfig().billingNumber)

  const customs: ZollDaten | null = brauchtZoll(countryAlpha2)
    ? {
        invoiceNo: r.number.slice(0, 35),
        exportType: 'RETURN_OF_GOODS',
        postalCharges: { currency: 'EUR', value: 0 },
        items: [
          {
            itemDescription: r.produkt.slice(0, 50),
            countryOfOrigin: r.country_of_origin ? toAlpha3(r.country_of_origin) : undefined,
            hsCode: r.hs_code ?? undefined,
            packagedQuantity: qty,
            itemValue: { currency: 'EUR', value: Math.round(Number(r.list_price ?? 1) * 100) / 100 },
            itemWeight: { uom: 'g', value: Math.max(Number(r.weight_g ?? 0), 1) },
          },
        ],
      }
    : null

  const { result, labelPath, printFormat } = await dhlLabelErzeugen({
    printFormat: opts.printFormat,
    empfaenger: {
      name,
      street,
      houseNumber,
      addition: r.street2 ?? undefined,
      zip,
      city,
      countryAlpha2,
      email: r.email ?? undefined,
      phone: r.phone ?? undefined,
    },
    reference: r.number,
    weightG,
    product,
    billingNumber,
    insuredValue: null,
    customs,
  })

  const warnings = [...result.warnings, ...(customs && !r.hs_code ? [`Zoll: HS-Code fehlt bei ${r.produkt} — am Produkt pflegen.`] : [])]
  const [shipment] = await sql<{ id: string }[]>`
    insert into shipments (
      repair_order_id, dhl_product, billing_number, weight_g,
      shipment_number, tracking_url, label_path, label_pdf, label_format, dhl_warnings, zoll_pdf)
    values (
      ${repairId}, ${product}, ${billingNumber}, ${weightG},
      ${result.shipmentNumber}, ${result.trackingUrl}, ${labelPath},
      ${result.labelBase64 ? Buffer.from(result.labelBase64, 'base64') : null},
      ${printFormat},
      ${warnings.length ? sql.json(warnings) : null},
      ${result.zollBase64 ? Buffer.from(result.zollBase64, 'base64') : null})
    returning id`

  await sql`select log_event('repair_order', ${repairId}, 'note',
    ${`DHL-Label für den Rückversand erstellt: ${result.shipmentNumber} (${product}, ${weightG} g)`}, 'system')`

  return {
    shipmentId: shipment.id,
    shipmentNumber: result.shipmentNumber,
    labelPath,
    warnings,
    product,
    ruleName: null,
    zolldokument: Boolean(result.zollBase64),
  }
}

/** Adresse eines Kontakts als Vorgabe für das Label ohne Auftrag (0165). */
export interface KontaktAdresse {
  name: string
  company: string
  street: string
  house_number: string
  addition: string
  zip: string
  city: string
  country_code: string
}

export async function adresseVonKontakt(partnerId: string): Promise<KontaktAdresse | null> {
  const [p] = await sql<KontaktAdresse[]>`
    select name, '' as company, coalesce(street, '') as street, coalesce(house_number, '') as house_number,
           coalesce(street2, '') as addition, coalesce(zip, '') as zip, coalesce(city, '') as city,
           coalesce(country_code, 'DE') as country_code
    from partners where id = ${partnerId}`
  return p ?? null
}

/**
 * Versandlabel ohne Auftrag (0165, Entscheidungslog 2026-12-11): eine Sendung
 * direkt an einen Kontakt — Muster, Ersatzteil, Brief mit Sendungsnummer.
 * Die Adresse kommt aus dem Kontakt; was im Formular geändert wurde
 * (`adresse`), gilt für dieses eine Label und steht an der Sendung. Kein
 * Warenausgang, keine Shop-Meldung. Drittland braucht Zolldaten je Artikel —
 * die gibt es ohne Auftrag nicht, deshalb nur Deutschland und EU.
 */
export async function createLabelForPartner(
  partnerId: string,
  opts: {
    weightG: number
    adresse?: Partial<KontaktAdresse>
    reference?: string
    product?: string
    printFormat?: string
    actor?: string
  },
): Promise<CreateLabelResult> {
  if (!dhlConfigured()) {
    throw new DhlError(
      'DHL ist nicht konfiguriert — API-Key, GKP-Zugang und Abrechnungsnummer sind Umgebungsvariablen; was fehlt, zeigt Einstellungen → Schnittstellen.',
    )
  }
  const kontakt = await adresseVonKontakt(partnerId)
  if (!kontakt) throw new Error('Kontakt nicht gefunden')
  const [mail] = await sql<{ email: string | null; phone: string | null }[]>`
    select email, phone from partners where id = ${partnerId}`

  // Formularwert gewinnt, wo einer mitkommt — auch ein bewusst geleertes Feld.
  const feld = (k: keyof KontaktAdresse) => (opts.adresse?.[k] ?? kontakt[k]).trim()
  const a: KontaktAdresse = {
    name: feld('name'),
    company: feld('company'),
    street: feld('street'),
    house_number: feld('house_number'),
    addition: feld('addition'),
    zip: feld('zip'),
    city: feld('city'),
    country_code: feld('country_code').toUpperCase() || 'DE',
  }
  const fehlt = [
    !a.name && 'Name',
    !a.street && 'Straße',
    !a.zip && 'PLZ',
    !a.city && 'Ort',
  ].filter(Boolean)
  if (fehlt.length) throw new Error(`Die Adresse ist unvollständig — es fehlt: ${fehlt.join(', ')}.`)
  if (!istBekanntesLand(a.country_code)) throw new Error(`Unbekanntes Land „${a.country_code}" — bitte den zweistelligen Ländercode angeben (z. B. DE, AT, FR).`)
  if (brauchtZoll(a.country_code)) {
    throw new Error(
      'Außerhalb der EU geht das Label ohne Auftrag nicht: DHL verlangt dafür Zolldaten je Artikel. Bitte einen Verkaufsauftrag anlegen und von dort versenden.',
    )
  }

  const weightG = Math.round(opts.weightG)
  if (!(weightG > 0)) throw new Error('Bitte das Gewicht angeben.')
  const product = opts.product ?? productForCountry(a.country_code)
  const billingNumber = billingNumberForProduct(product, dhlConfig().billingNumber)
  const reference = (opts.reference ?? '').trim().slice(0, 35)

  const { result, labelPath, printFormat } = await dhlLabelErzeugen({
    printFormat: opts.printFormat,
    empfaenger: {
      name: a.name,
      company: a.company || undefined,
      street: a.street,
      houseNumber: a.house_number,
      addition: a.addition || undefined,
      zip: a.zip,
      city: a.city,
      countryAlpha2: a.country_code,
      email: mail?.email ?? undefined,
      phone: mail?.phone ?? undefined,
    },
    reference: reference || 'Versand',
    weightG,
    product,
    billingNumber,
    insuredValue: null,
    customs: null,
  })

  const warnings = result.warnings
  let shipment: { id: string }
  try {
    ;[shipment] = await sql<{ id: string }[]>`
      insert into shipments (
        partner_id, empfaenger, referenz, dhl_product, billing_number, weight_g,
        shipment_number, tracking_url, label_path, label_pdf, label_format, dhl_warnings)
      values (
        ${partnerId}, ${sql.json({ ...a })}, ${reference || null}, ${product}, ${billingNumber}, ${weightG},
        ${result.shipmentNumber}, ${result.trackingUrl}, ${labelPath},
        ${result.labelBase64 ? Buffer.from(result.labelBase64, 'base64') : null},
        ${printFormat},
        ${warnings.length ? sql.json(warnings) : null})
      returning id`
  } catch (err) {
    // Das Label ist bei DHL schon gekauft — ohne Zeile in KRNL fände es niemand wieder.
    const storniert = await cancelShipment(result.shipmentNumber).then(() => true, () => false)
    throw new Error(
      `Das Label ${result.shipmentNumber} ließ sich nicht speichern` +
        (storniert ? ' und wurde bei DHL wieder storniert.' : ' — bitte im DHL-Portal stornieren.') +
        ` (${err instanceof Error ? err.message : String(err)})`,
    )
  }

  await sql`select log_event('partner', ${partnerId}, 'note',
    ${`DHL-Label ohne Auftrag erstellt: ${result.shipmentNumber} (${product}, ${weightG} g)${reference ? ` — ${reference}` : ''}`},
    ${opts.actor ?? 'system'})`

  return {
    shipmentId: shipment.id,
    shipmentNumber: result.shipmentNumber,
    labelPath,
    warnings,
    product,
    ruleName: null,
    zolldokument: false,
  }
}

/** Storniert eine Sendung bei DHL (nur vor dem Tagesabschluss möglich). */
export async function cancelShipmentById(shipmentId: string): Promise<void> {
  const [shipment] = await sql<
    {
      shipment_number: string
      state: string
      picking_id: string | null
      repair_order_id: string | null
      partner_id: string | null
    }[]
  >`
    select shipment_number, state, picking_id, repair_order_id, partner_id from shipments where id = ${shipmentId}`
  if (!shipment) throw new Error('Sendung nicht gefunden')
  if (shipment.state === 'cancelled') return
  if (shipment.state === 'delivered') throw new Error('Zugestellte Sendungen können nicht storniert werden')

  await cancelShipment(shipment.shipment_number)
  await sql`update shipments set state = 'cancelled' where id = ${shipmentId}`
  // Woran die Sendung hängt: Lieferung, Reparatur oder Kontakt (genau eins, 0081/0165).
  const beleg = shipment.picking_id
    ? { model: 'stock_picking', id: shipment.picking_id }
    : shipment.repair_order_id
      ? { model: 'repair_order', id: shipment.repair_order_id }
      : { model: 'partner', id: shipment.partner_id! }
  await sql`select log_event(${beleg.model}, ${beleg.id}, 'note',
    ${`DHL-Sendung ${shipment.shipment_number} storniert`}, 'system')`
}

/**
 * Verpackungsverbrauch buchen — nach dem Warenausgang, nicht beim
 * Etikettieren: ein storniertes Label verbraucht keinen Karton, ein
 * ausgeliefertes Paket schon.
 *
 * Der Verbrauch darf den Warenausgang nie blockieren; scheitert er (Karton
 * nicht auf Bestand), bleibt ein Fehler am Beleg stehen.
 */
export async function consumePackagingForPicking(pickingId: string): Promise<number> {
  const shipments = await sql<{ id: string }[]>`
    select id from shipments
    where picking_id = ${pickingId}
      and packaging_id is not null
      and packaging_move_id is null
      and state <> 'cancelled'`

  let gebucht = 0
  for (const shipment of shipments) {
    try {
      await sql`select packaging_consume(${shipment.id})`
      gebucht++
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await sql`select log_event('stock_picking', ${pickingId}, 'error',
        ${`Verpackungsverbrauch nicht gebucht: ${message.slice(0, 300)}`}, 'system')`
        .catch(() => undefined)
    }
  }
  return gebucht
}

/**
 * Nach der Validierung der Lieferung: Fulfillment an Shopify melden.
 * Wird als Job eingereiht, damit ein Shopify-Ausfall den Warenausgang nicht
 * blockiert.
 */
export async function queueFulfillmentForPicking(pickingId: string): Promise<void> {
  const shipments = await sql<{ id: string }[]>`
    select s.id from shipments s
    join sales_orders so on so.id = s.sales_order_id
    where s.picking_id = ${pickingId}
      and s.state not in ('cancelled')
      and s.shopify_fulfillment_id is null
      and so.shopify_order_id is not null`

  for (const shipment of shipments) {
    await sql`select enqueue_job('shopify_fulfillment_create',
      ${sql.json({ shipment_id: shipment.id })}, ${`fulfillment:${shipment.id}`})`
  }
}

/**
 * Tracking-Abgleich über die Sammelabfrage (Parcel DE Tracking: 20 Sendungen
 * je Aufruf, 1.000 Aufrufe je Tag). Älteste Prüfung zuerst, jede Sendung
 * höchstens alle zwei Stunden. Mit DHL_TRACKING_API=unified läuft die
 * Einzelabfrage mit 5,5 s Pause — dann bleibt der Stapel klein, sonst
 * überschreitet der Cron-Aufruf die Laufzeitgrenze der Plattform.
 *
 * Ein Fehler der Abfrage (Limit, Anmeldung) bricht den Lauf ab; alle
 * Sendungen des Laufs gelten als geprüft, damit nicht jede Stunde derselbe
 * Stapel dieselbe Fehlermeldung erzeugt, und der Grund steht im Ergebnis.
 */
export async function syncTracking(
  limit?: number,
): Promise<{ checked: number; updated: number; fehler?: string }> {
  const stapel = limit ?? (unifiedTracking() ? 20 : 100)
  const shipments = await sql<{ id: string; shipment_number: string; state: string }[]>`
    select id, shipment_number, state from shipments
    where state in ('created', 'manifested', 'transit')
      and shipment_number is not null
      and (last_tracking_check is null or last_tracking_check < now() - interval '2 hours')
    order by last_tracking_check nulls first
    limit ${stapel}`
  if (shipments.length === 0) return { checked: 0, updated: 0 }

  let lagen: Map<string, TrackingResult | null>
  try {
    lagen = await trackShipments(shipments.map((s) => s.shipment_number))
  } catch (err) {
    await sql`update shipments set last_tracking_check = now()
      where id in ${sql(shipments.map((s) => s.id))}`
    const fehler = err instanceof DhlError ? err.message : 'Tracking-Abfrage fehlgeschlagen'
    return { checked: shipments.length, updated: 0, fehler }
  }

  let updated = 0
  for (const shipment of shipments) {
    const result = lagen.get(shipment.shipment_number) ?? null
    if (!result) {
      await sql`update shipments set last_tracking_check = now() where id = ${shipment.id}`
      continue
    }

    const state =
      result.status === 'delivered'
        ? 'delivered'
        : result.status === 'transit'
          ? 'transit'
          : result.status === 'failure'
            ? 'failure'
            : shipment.state

    await sql`
      update shipments set
        state = ${state}::shipment_state,
        last_tracking_event = ${sql.json({ ...result })},
        last_tracking_check = now(),
        delivered_at = case when ${result.status} = 'delivered' then now() else delivered_at end
      where id = ${shipment.id}`
    if (state !== shipment.state) updated++
  }

  return { checked: shipments.length, updated }
}

/**
 * Löscht Trackingdaten 30 Tage nach Zustellung - Auflage aus dem
 * DHL-Nutzungsvertrag.
 */
export async function pruneTrackingData(): Promise<number> {
  const rows = await sql`
    update shipments set last_tracking_event = null
    where state = 'delivered' and delivered_at < now() - interval '30 days'
      and last_tracking_event is not null
    returning id`
  return rows.length
}

/** Retourenlabel für einen Kunden erzeugen und per E-Mail schicken. */
export async function createReturnLabelForPartner(
  partnerId: string,
  opts: {
    repairOrderId?: string
    salesOrderId?: string
    retoureId?: string
    reference?: string
    /** Absender des Pakets statt der Kontaktadresse — Retoure: die Lieferadresse der Bestellung (0119). */
    absender?: {
      name: string
      street: string | null
      house_number: string | null
      zip: string | null
      city: string | null
      country_code: string
      email: string | null
    }
  } = {},
): Promise<{ id: string; shipmentNumber: string }> {
  if (!dhlConfigured()) throw new DhlError('DHL ist nicht konfiguriert')

  const [kontakt] = await sql<
    {
      name: string
      street: string | null
      house_number: string | null
      zip: string | null
      city: string | null
      country_code: string
      email: string | null
    }[]
  >`select name, street, house_number, zip, city, country_code, email
     from partners where id = ${partnerId}`
  if (!kontakt) throw new Error('Kontakt nicht gefunden')
  const partner = opts.absender?.street ? opts.absender : kontakt
  if (!partner.street || !partner.zip || !partner.city) {
    throw new Error('Die Adresse des Kunden ist unvollständig')
  }

  const result = await createReturnLabel(
    {
      name: partner.name,
      street: partner.street,
      houseNumber: partner.house_number ?? '',
      zip: partner.zip,
      city: partner.city,
      country: toAlpha3(partner.country_code),
      email: partner.email ?? undefined,
    },
    opts.reference ?? 'Retoure',
  )

  const labelPath = result.labelBase64
    ? await storeLabel(`retoure-${result.shipmentNumber}.pdf`, result.labelBase64)
    : null

  const [row] = await sql<{ id: string }[]>`
    insert into return_labels (
      repair_order_id, sales_order_id, retoure_id, partner_id, shipment_number,
      label_path, label_pdf, qr_link)
    values (${opts.repairOrderId ?? null}, ${opts.salesOrderId ?? null}, ${opts.retoureId ?? null}, ${partnerId},
            ${result.shipmentNumber},
            ${labelPath},
            ${result.labelBase64 ? Buffer.from(result.labelBase64, 'base64') : null},
            ${result.qrLink ?? null})
    returning id`

  await sql`select enqueue_job('send_return_label_email',
    ${sql.json({ return_label_id: row.id, pdf_base64: result.labelBase64 ?? null })},
    ${`return-label:${row.id}`})`

  return { id: row.id, shipmentNumber: result.shipmentNumber }
}

export { trackingUrl }
