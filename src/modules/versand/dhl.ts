import 'server-only'
import { productForCountry, toAlpha3, trackingUrl } from './dhl-codes'
import {
  type AdressPruefung,
  type DhlAntwort,
  ablehnungsText,
  meldungLesbar,
  pruefAntwortAuswerten,
  warnungenLesbar,
} from './dhl-validierung'
import {
  MAX_SENDUNGEN_JE_AUFRUF,
  parseZtAntwort,
  trackingStatusAus,
  ztAnfrageXml,
  ztKopfzeilen,
} from './dhl-tracking-xml'

export { productForCountry, toAlpha3, trackingUrl }

/**
 * DHL Parcel DE Shipping API v2 (Post & Parcel Germany).
 *
 * Auth über OAuth2 ROPC: GKP-Systembenutzer + API-Key/Secret der App aus dem
 * DHL Developer Portal. Basic Auth ist bei DHL deprecated und wird hier nicht
 * mehr unterstützt.
 */

export interface DhlConfig {
  base: string
  apiKey: string
  apiSecret: string
  user: string
  password: string
  billingNumber: string
  returnReceiverId: string
}

export function dhlConfig(): DhlConfig {
  return {
    base: process.env.DHL_API_BASE ?? 'https://api-sandbox.dhl.com',
    apiKey: process.env.DHL_API_KEY ?? '',
    apiSecret: process.env.DHL_API_SECRET ?? '',
    user: process.env.DHL_GKP_USER ?? '',
    password: process.env.DHL_GKP_PASSWORD ?? '',
    billingNumber: process.env.DHL_BILLING_NUMBER ?? '',
    returnReceiverId: process.env.DHL_RETURN_RECEIVER_ID ?? 'deu',
  }
}

export function dhlConfigured(): boolean {
  // Im Fake-Betrieb (Prozesstests, Staging) gilt DHL als konfiguriert —
  // Labelerstellung und Tracking laufen dann deterministisch (dhl-fake.ts).
  if (process.env.DHL_FAKE === '1') return true
  const c = dhlConfig()
  return Boolean(c.apiKey && c.user && c.password && c.billingNumber)
}

/**
 * Welche Pflicht-Variablen fehlen — nur die NAMEN, nie Werte. „Nicht
 * konfiguriert" ohne Grund kostet den Betreiber sonst eine Rätselrunde
 * je Tippfehler im Variablennamen.
 */
export function dhlFehlendeVariablen(): string[] {
  if (process.env.DHL_FAKE === '1') return []
  return (['DHL_API_KEY', 'DHL_GKP_USER', 'DHL_GKP_PASSWORD', 'DHL_BILLING_NUMBER'] as const)
    .filter((name) => !process.env[name])
}

export class DhlError extends Error {
  // Keine Parameter-Properties: die Prozesstests laden dieses Modul unter
  // node --experimental-strip-types, und der kann nur löschbare Syntax.
  readonly status?: number
  readonly detail?: unknown

  constructor(message: string, status?: number, detail?: unknown) {
    super(message)
    this.name = 'DhlError'
    this.status = status
    this.detail = detail
  }
}

/** Transaktionslog-Anbindung (fire-and-forget, nie mit Zugangsdaten). */
async function protokoll(t: {
  kind: string
  reference?: string | null
  request?: unknown
  response?: unknown
  ok: boolean
  statusCode?: number | null
  error?: string | null
  durationMs?: number
}) {
  const { logTransaction } = await import('../integrationen/transaktionen')
  await logTransaction({ system: 'dhl', ...t })
}

/**
 * Sonde des Dienste-Wächters: Anmeldung am Token-Endpunkt — scheitert ohne
 * Zugangsdaten, mit abgelaufenem GKP-Passwort oder wenn DHL nicht antwortet.
 * Im Fake-Betrieb erreichbar.
 */
export async function dhlErreichbar(): Promise<void> {
  if (process.env.DHL_FAKE === '1') return
  await accessToken()
}

// --- Token-Verwaltung ------------------------------------------------------

let cachedToken: { value: string; expiresAt: number } | undefined

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value

  const c = dhlConfig()
  const start = Date.now()
  const res = await fetch(`${c.base}/parcel/de/account/auth/ropc/v1/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      username: c.user,
      password: c.password,
      client_id: c.apiKey,
      client_secret: c.apiSecret,
    }),
  })

  if (!res.ok) {
    await protokoll({
      kind: 'oauth_token', ok: false, statusCode: res.status,
      error: `Anmeldung fehlgeschlagen (${res.status})`, durationMs: Date.now() - start,
    })
    throw new DhlError(
      `DHL-Anmeldung fehlgeschlagen (${res.status}). Bitte Zugangsdaten prüfen — ` +
        `das Passwort des GKP-Systembenutzers läuft nach 365 Tagen ab.`,
      res.status,
    )
  }
  await protokoll({ kind: 'oauth_token', ok: true, statusCode: res.status, durationMs: Date.now() - start })

  const body = (await res.json()) as { access_token: string; expires_in: number }
  cachedToken = {
    value: body.access_token,
    expiresAt: Date.now() + body.expires_in * 1000,
  }
  return cachedToken.value
}

/**
 * Aufruf der DHL-API mit Bearer-Token. `timeoutS` (optional, 2026-12-03):
 * nach so vielen Sekunden ohne Antwort abbrechen und eine DhlError mit
 * Klartext werfen — sonst hängt ein Cron-Lauf oder der Packtisch, bis die
 * Plattform die Funktion abschießt.
 */
async function dhlFetch(path: string, init: RequestInit = {}, timeoutS?: number): Promise<Response> {
  const c = dhlConfig()
  const token = await accessToken()
  // NUR der Bearer-Token, ohne dhl-api-key-Header: DHL lehnt die
  // Kombination aus beidem ab („Use EITHER Bearer Token or (Apikey and
  // Basic Auth)", 401 im Sandbox-Test 2026-08-27).
  try {
    return await fetch(`${c.base}${path}`, {
      ...init,
      ...(timeoutS ? { signal: AbortSignal.timeout(timeoutS * 1000) } : {}),
      headers: {
        ...init.headers,
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        // Meldungen (validationMessages) auf Deutsch — die stehen 1:1 vor dem
        // Packer bzw. am Beleg (dhl-validierung.ts übersetzt nur noch Reste).
        'Accept-Language': 'de-DE',
      },
    })
  } catch (err) {
    throw zeitueberschreitung(err, timeoutS) ?? err
  }
}

/** Abbruch durch das Zeitlimit von dhlFetch → DhlError mit Klartext, sonst null. */
function zeitueberschreitung(err: unknown, timeoutS?: number): DhlError | null {
  if (!timeoutS || !(err instanceof Error) || (err.name !== 'TimeoutError' && err.name !== 'AbortError')) return null
  return new DhlError(`DHL antwortet nicht (Zeitüberschreitung nach ${timeoutS} s) — bitte erneut versuchen.`)
}

/**
 * Antwort als JSON, null wenn keins kam — außer das Zeitlimit greift
 * mitten im Lesen: dann DhlError, nicht „leere Antwort" (die bei validate
 * sonst als „in Ordnung" gälte).
 */
async function jsonOderNull<T>(res: Response, timeoutS?: number): Promise<T | null> {
  try {
    return (await res.json()) as T
  } catch (err) {
    const z = zeitueberschreitung(err, timeoutS)
    if (z) throw z
    return null
  }
}

// --- Sendungen -------------------------------------------------------------

export interface DhlAddress {
  name: string
  /** Firma (2026-12-02) — zweite Namenszeile (name2) auf dem Label. */
  company?: string
  /**
   * Packstation (2026-12-02): vollständig erkannt (Stationsnummer +
   * Postnummer, Deutschland) — dann geht der Empfänger im DHL-Format
   * „Locker" raus statt als Hausadresse.
   */
  packstation?: { nummer: number; postnummer: string }
  street: string
  houseNumber: string
  addition?: string
  zip: string
  city: string
  /** ISO 3166-1 alpha-3, z. B. DEU - seit v2.1.13 Pflicht. */
  country: string
  email?: string
  phone?: string
}

export interface ZollPosition {
  itemDescription: string
  countryOfOrigin?: string
  hsCode?: string
  packagedQuantity: number
  itemValue: { currency: string; value: number }
  itemWeight: { uom: string; value: number }
}

export interface ZollDaten {
  invoiceNo?: string
  exportType: 'COMMERCIAL_GOODS' | 'COMMERCIAL_SAMPLE' | 'DOCUMENT' | 'RETURN_OF_GOODS' | 'PRESENT' | 'OTHER'
  postalCharges: { currency: string; value: number }
  items: ZollPosition[]
}

export interface CreateShipmentInput {
  product: string
  billingNumber?: string
  reference: string
  weightG: number
  shipper: DhlAddress
  consignee: DhlAddress
  printFormat?: string
  /** Transportversicherung (Warenwert in EUR). */
  insuredValue?: number | null
  /** Zolldaten (CN23) — Pflicht bei Drittland-Versand (V53WPAK/V66WPI). */
  customs?: ZollDaten | null
}

export interface CreatedShipment {
  shipmentNumber: string
  trackingUrl: string
  labelBase64?: string
  labelUrl?: string
  /** Zolldokument CN23 (0157) — nur bei Drittland-Sendungen; gehört ausgedruckt ins Paket. */
  zollBase64?: string
  warnings: string[]
}

/**
 * Leere Felder WEGLASSEN statt mitschicken: DHL validiert vorhandene
 * Felder auch dann, wenn sie leer sind („email must be between 3 and 80
 * characters") — ein fehlendes optionales Feld ist dagegen erlaubt.
 */
function ohneLeere<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, wert]) => wert !== '' && wert !== null && wert !== undefined),
  ) as Partial<T>
}

/**
 * Pflichtfelder des Absenders VOR dem Aufruf prüfen — die kommen aus den
 * Firmendaten, und ein klarer Hinweis erspart die DHL-Fehlerrunde.
 */
function absenderPruefen(input: CreateShipmentInput): void {
  const fehltBeimAbsender = (
    [
      ['Name', input.shipper.name],
      ['Straße', input.shipper.street],
      ['PLZ', input.shipper.zip],
      ['Ort', input.shipper.city],
    ] as const
  )
    .filter(([, wert]) => !wert)
    .map(([feld]) => feld)
  if (fehltBeimAbsender.length > 0) {
    throw new DhlError(
      `Absenderdaten unvollständig (${fehltBeimAbsender.join(', ')}) — bitte unter ` +
        'Einstellungen → Firma pflegen.',
    )
  }
}

/**
 * Der Empfänger, wie DHL ihn erwartet (2026-12-02): eine vollständige
 * Packstation als „Locker" (Name, Stationsnummer, Postnummer, PLZ, Ort —
 * Straße und Zusatz gehören dort nicht hin), sonst die Hausadresse mit der
 * Firma als zweiter Namenszeile.
 */
export function empfaengerFuerDhl(c: DhlAddress): Record<string, unknown> {
  if (c.packstation) {
    return ohneLeere({
      name: c.name,
      lockerID: c.packstation.nummer,
      postNumber: c.packstation.postnummer,
      postalCode: c.zip,
      city: c.city,
      country: c.country,
    })
  }
  return ohneLeere({
    name1: c.name,
    // DHL: höchstens 50 Zeichen je Namenszeile.
    name2: c.company?.trim().slice(0, 50),
    addressStreet: c.street,
    addressHouse: c.houseNumber,
    additionalAddressInformation1: c.addition,
    postalCode: c.zip,
    city: c.city,
    country: c.country,
    email: c.email,
    phone: c.phone,
  })
}

/**
 * Der Request für POST /orders — EINE Zusammenstellung für Labeldruck und
 * Adressprüfung (validate=true): geprüft wird exakt, was gedruckt würde.
 */
function sendungsAnfrage(input: CreateShipmentInput, validate: boolean): { pfad: string; body: unknown } {
  const c = dhlConfig()
  const printFormat = input.printFormat ?? '910-300-700'
  const body = {
    profile: 'STANDARD_GRUPPENPROFIL',
    shipments: [
      {
        product: input.product,
        billingNumber: input.billingNumber ?? c.billingNumber,
        // DHL verlangt 8–35 Zeichen — kurze Belegnummern (S01873) auffüllen.
        refNo: input.reference.padEnd(8, '-'),
        shipper: ohneLeere({
          name1: input.shipper.name,
          addressStreet: input.shipper.street,
          addressHouse: input.shipper.houseNumber,
          postalCode: input.shipper.zip,
          city: input.shipper.city,
          country: input.shipper.country,
          email: input.shipper.email,
          phone: input.shipper.phone,
        }),
        consignee: empfaengerFuerDhl(input.consignee),
        details: { weight: { uom: 'g', value: input.weightG } },
        ...(input.insuredValue
          ? { services: { additionalInsurance: { currency: 'EUR', value: input.insuredValue } } }
          : {}),
        ...(input.customs ? { customs: input.customs } : {}),
      },
    ],
  }
  const pfad =
    `/parcel/de/shipping/v2/orders?${validate ? 'validate=true&' : ''}includeDocs=include` +
    `&printFormat=${encodeURIComponent(printFormat)}&docFormat=PDF`
  return { pfad, body }
}

export async function createShipment(input: CreateShipmentInput): Promise<CreatedShipment> {
  if (process.env.DHL_FAKE === '1') {
    return (await import('./dhl-fake')).fakeCreateShipment(input)
  }
  absenderPruefen(input)
  const { pfad, body } = sendungsAnfrage(input, false)

  const start = Date.now()
  const res = await dhlFetch(
    pfad,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    25,
  )

  const json = await jsonOderNull<DhlAntwort>(res, 25)

  // Fürs Protokoll ohne Label- und Zoll-PDF (Base64 wäre nur Ballast); dass
  // ein Zolldokument kam, bleibt sichtbar.
  const responseOhneLabel = json
    ? {
        ...json,
        items: json.items?.map((i) => ({
          ...i,
          label: i.label?.url ? { url: i.label.url } : undefined,
          customsDoc: i.customsDoc ? { url: i.customsDoc.url, b64: i.customsDoc.b64 ? '(PDF)' : undefined } : undefined,
        })),
      }
    : null
  const logCreate = (ok: boolean, error?: string) =>
    protokoll({
      kind: 'label_create', reference: input.reference, request: body,
      response: responseOhneLabel, ok, statusCode: res.status, error, durationMs: Date.now() - start,
    })

  if (!res.ok || !json) {
    // Die brauchbaren Gründe stehen in den validationMessages der einzelnen
    // Sendung — in Klartext („Hausnummer fehlt", „PLZ passt nicht zum Ort")
    // statt „consignee.postalCode: …" (dhl-validierung.ts).
    const message = ablehnungsText(res.status, json)
    await logCreate(false, message)
    throw new DhlError(message, res.status, json)
  }

  const item = json.items?.[0]
  if (!item?.shipmentNo) {
    const messages = (item?.validationMessages ?? []).map(meldungLesbar)
    const message = `DHL hat keine Sendungsnummer geliefert: ${messages.join(' · ') || item?.sstatus?.detail || 'unbekannter Fehler'}`
    await logCreate(false, message)
    throw new DhlError(message, res.status, json)
  }
  await logCreate(true)

  return {
    shipmentNumber: item.shipmentNo,
    trackingUrl: trackingUrl(item.shipmentNo),
    labelBase64: item.label?.b64,
    labelUrl: item.label?.url,
    zollBase64: item.customsDoc?.b64,
    // Weiche Adressvalidierung: DHL warnt, bucht aber trotzdem. Nicht
    // leitcodierbare Adressen kosten Nachcodierungs-Entgelt.
    warnings: warnungenLesbar(item),
  }
}

/**
 * Adresse prüfen: derselbe Request wie beim Labeldruck, nur mit
 * `validate=true` — DHL prüft die Sendung samt Adresse und erzeugt KEIN
 * Label (nichts wird gebucht oder berechnet). Beanstandungen kommen als
 * Ergebnis zurück; geworfen wird nur, wenn DHL gar keine Aussage trifft
 * (Anmeldung, Rechte, Störung).
 */
export async function validateShipment(input: CreateShipmentInput): Promise<AdressPruefung> {
  if (process.env.DHL_FAKE === '1') {
    return (await import('./dhl-fake')).fakeValidateShipment(input)
  }
  absenderPruefen(input)
  const { pfad, body } = sendungsAnfrage(input, true)

  const start = Date.now()
  const res = await dhlFetch(
    pfad,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    8,
  )
  const json = await jsonOderNull<DhlAntwort>(res, 8)
  const pruefung = pruefAntwortAuswerten(res.status, json)
  await protokoll({
    kind: 'address_validate', reference: input.reference, request: body, response: json,
    ok: pruefung !== null, statusCode: res.status,
    error: pruefung === null ? `Prüfung fehlgeschlagen (${res.status})` : undefined,
    durationMs: Date.now() - start,
  })
  if (!pruefung) {
    const kopf = json?.status?.detail ?? json?.detail ?? json?.status?.title ?? json?.title
    throw new DhlError(
      `DHL-Adressprüfung fehlgeschlagen (${res.status})${kopf ? `: ${kopf}` : ''}`,
      res.status,
      json,
    )
  }
  return pruefung
}

/** Storniert eine Sendung. Möglich nur bis zum Tagesabschluss (Manifest). */
export async function cancelShipment(shipmentNumber: string): Promise<void> {
  if (process.env.DHL_FAKE === '1') {
    return (await import('./dhl-fake')).fakeCancelShipment(shipmentNumber)
  }
  const start = Date.now()
  const res = await dhlFetch(
    `/parcel/de/shipping/v2/orders?shipment=${encodeURIComponent(shipmentNumber)}`,
    { method: 'DELETE' },
  )
  if (!res.ok) {
    const message = `Storno abgelehnt (${res.status}). Nach dem Tagesabschluss lässt sich ein Label nicht mehr stornieren.`
    await protokoll({
      kind: 'label_cancel', reference: shipmentNumber, ok: false,
      statusCode: res.status, error: message, durationMs: Date.now() - start,
    })
    throw new DhlError(message, res.status)
  }
  await protokoll({
    kind: 'label_cancel', reference: shipmentNumber, ok: true,
    statusCode: res.status, durationMs: Date.now() - start,
  })
}

// --- Tracking --------------------------------------------------------------

export type TrackingStatus = 'pre-transit' | 'transit' | 'delivered' | 'failure' | 'unknown'

export interface TrackingResult {
  status: TrackingStatus
  description: string
  timestamp: string | null
}

/**
 * Einzelabfrage über die konzernweite „Shipment Tracking – Unified API".
 * Nur noch der Umschalter `DHL_TRACKING_API=unified` (oder ein direkter
 * Aufruf) landet hier — der Sync nutzt trackShipments() und damit die
 * Geschäftskunden-API. Rate Limit der Unified API: initial 250 Abfragen pro
 * Tag und max. 1 Abfrage alle 5 Sekunden.
 */
export async function trackShipment(shipmentNumber: string): Promise<TrackingResult | null> {
  if (process.env.DHL_FAKE === '1') {
    return (await import('./dhl-fake')).fakeTrackShipment(shipmentNumber)
  }
  const c = dhlConfig()
  const start = Date.now()
  const res = await fetch(
    `${c.base}/track/shipments?trackingNumber=${encodeURIComponent(shipmentNumber)}` +
      `&service=parcel-de&requesterCountryCode=DE&language=de`,
    { headers: { 'DHL-API-Key': c.apiKey, Accept: 'application/json' } },
  )
  const logTrack = (ok: boolean, error?: string) =>
    protokoll({
      kind: 'tracking', reference: shipmentNumber, ok,
      statusCode: res.status, error, durationMs: Date.now() - start,
    })

  if (res.status === 404) {
    await logTrack(true, 'Sendung (noch) nicht im Tracking')
    return null
  }
  if (res.status === 429) {
    await logTrack(false, 'Tracking-Limit erreicht')
    throw new DhlError('DHL-Tracking-Limit erreicht (Unified API: 250 Abfragen/Tag, 1 alle 5 s)', 429)
  }
  if (!res.ok) {
    await logTrack(false, `Tracking fehlgeschlagen (${res.status})`)
    throw new DhlError(`Tracking fehlgeschlagen (${res.status})`, res.status)
  }
  await logTrack(true)

  const json = (await res.json()) as {
    shipments?: {
      status?: { statusCode?: string; status?: string; description?: string; timestamp?: string }
    }[]
  }
  const status = json.shipments?.[0]?.status
  if (!status) return null

  const code = (status.statusCode ?? 'unknown') as TrackingStatus
  return {
    status: ['pre-transit', 'transit', 'delivered', 'failure'].includes(code) ? code : 'unknown',
    description: status.description ?? status.status ?? '',
    timestamp: status.timestamp ?? null,
  }
}

/** Unified statt Parcel DE Tracking — nur auf ausdrücklichen Wunsch. */
export function unifiedTracking(): boolean {
  return process.env.DHL_TRACKING_API === 'unified'
}

/**
 * Sammelabfrage — der Weg für den Tracking-Sync. Standard ist die
 * Geschäftskunden-API „Parcel DE Tracking" (bis 20 Sendungen je Aufruf,
 * 1.000 Aufrufe und 10.000 Sendungen je Tag, 3 Aufrufe je Sekunde); mit
 * DHL_TRACKING_API=unified läuft stattdessen die Einzelabfrage in Schleife
 * (5,5 s Pause), mit DHL_FAKE=1 der deterministische Fake.
 *
 * Ergebnis: je angefragter Nummer ein Eintrag — TrackingResult oder null
 * („noch keine Sendungsdaten"). Fehler, die die ganze Abfrage betreffen
 * (Limit, Anmeldung, HTTP-Fehler), werfen DhlError; was bis dahin
 * beantwortet war, verfällt — der Aufrufer fragt beim nächsten Lauf neu.
 */
export async function trackShipments(
  shipmentNumbers: string[],
): Promise<Map<string, TrackingResult | null>> {
  const ergebnis = new Map<string, TrackingResult | null>()
  if (shipmentNumbers.length === 0) return ergebnis
  if (process.env.DHL_FAKE === '1') {
    return (await import('./dhl-fake')).fakeTrackShipments(shipmentNumbers)
  }
  if (unifiedTracking()) {
    for (const [index, nummer] of shipmentNumbers.entries()) {
      if (index > 0) await new Promise((r) => setTimeout(r, 5500))
      ergebnis.set(nummer, await trackShipment(nummer))
    }
    return ergebnis
  }

  const c = dhlConfig()
  // Die Sandbox der Tracking-API hat eigene Zugangsdaten (zt12345/geheim);
  // in Produktion ist es derselbe GKP-Systembenutzer wie beim Labeldruck.
  const benutzer = process.env.DHL_TRACKING_USER || c.user
  const passwort = process.env.DHL_TRACKING_PASSWORD || c.password
  for (let i = 0; i < shipmentNumbers.length; i += MAX_SENDUNGEN_JE_AUFRUF) {
    if (i > 0) await new Promise((r) => setTimeout(r, 400)) // 3 Aufrufe/s
    const stapel = shipmentNumbers.slice(i, i + MAX_SENDUNGEN_JE_AUFRUF)
    for (const [nummer, lage] of await parcelDeTracking(c, benutzer, passwort, stapel)) {
      ergebnis.set(nummer, lage)
    }
  }
  return ergebnis
}

/** Ein Aufruf der Parcel DE Tracking API für höchstens 20 Sendungen. */
async function parcelDeTracking(
  c: DhlConfig,
  benutzer: string,
  passwort: string,
  stapel: string[],
): Promise<Map<string, TrackingResult | null>> {
  const start = Date.now()
  // Anmeldung UND Sendungsnummern stecken im XML im Query-Parameter — die
  // URL enthält also das GKP-Passwort und darf nie ins Protokoll.
  const xml = ztAnfrageXml({ benutzer, passwort, sendungsnummern: stapel })
  const res = await fetch(
    `${c.base}/parcel/de/tracking/v0/shipments?xml=${encodeURIComponent(xml)}`,
    { headers: ztKopfzeilen(c.apiKey, c.apiSecret) },
  )
  const text = await res.text()
  const log = (ok: boolean, error?: string) =>
    protokoll({
      kind: 'tracking',
      reference: stapel.length === 1 ? stapel[0] : `${stapel.length} Sendungen`,
      request: { sendungen: stapel },
      ok, statusCode: res.status, error, durationMs: Date.now() - start,
    })

  if (res.status === 429) {
    await log(false, 'Tracking-Limit erreicht')
    throw new DhlError('DHL-Tracking-Limit erreicht (1.000 Aufrufe/Tag, 3 je Sekunde)', 429)
  }
  if (!res.ok) {
    // 401/403 kommen vom Gateway, vor der Fachprüfung: Key/Secret falsch
    // oder die App ist für „Parcel DE Tracking" nicht freigeschaltet. Die
    // Antwort des Gateways (ohne Zugangsdaten) gehört ins Protokoll.
    const grund = text.replace(/\s+/g, ' ').trim().slice(0, 200)
    const hinweis =
      res.status === 401 || res.status === 403
        ? ' — DHL lehnt die Anmeldung ab: DHL_API_KEY/DHL_API_SECRET prüfen und ob die App im DHL Developer Portal für „Parcel DE Tracking" freigeschaltet ist'
        : ''
    await log(false, `Tracking fehlgeschlagen (${res.status})${hinweis}${grund ? ` · DHL: ${grund}` : ''}`)
    throw new DhlError(`Tracking fehlgeschlagen (${res.status})${hinweis}`, res.status, text.slice(0, 500))
  }

  const antwort = parseZtAntwort(text)
  if (antwort.code === 5) {
    await log(false, 'Anmeldung abgelehnt (DHL-Code 5)')
    throw new DhlError(
      'Tracking-Anmeldung abgelehnt — GKP-Benutzer und Passwort prüfen (DHL_GKP_USER bzw. DHL_TRACKING_USER)',
      401,
    )
  }

  const ergebnis = new Map<string, TrackingResult | null>()
  for (const nummer of stapel) ergebnis.set(nummer, null)
  if (antwort.code === 100 || antwort.code === 200) {
    // Keine Daten zu keiner der Nummern — typisch direkt nach dem Labeldruck.
    await log(true, 'Noch keine Sendungsdaten')
    return ergebnis
  }
  if (antwort.code !== 0) {
    await log(false, `DHL-Rückgabecode ${antwort.code}`)
    throw new DhlError(`Tracking fehlgeschlagen (DHL-Code ${antwort.code})`, res.status, antwort.code)
  }
  for (const sendung of antwort.sendungen) {
    const nummer = stapel.find((n) => n.trim() === sendung.pieceCode) ?? sendung.pieceCode
    ergebnis.set(nummer, trackingStatusAus(sendung))
  }
  await log(true)
  return ergebnis
}

// --- Retouren --------------------------------------------------------------

export interface ReturnLabelResult {
  shipmentNumber: string
  labelBase64?: string
  qrLabelBase64?: string
  qrLink?: string
}

export async function createReturnLabel(
  customer: DhlAddress,
  reference: string,
): Promise<ReturnLabelResult> {
  if (process.env.DHL_FAKE === '1') {
    return (await import('./dhl-fake')).fakeCreateReturnLabel(customer, reference)
  }
  const c = dhlConfig()
  const start = Date.now()
  const res = await dhlFetch(`/parcel/de/shipping/returns/v1/orders?labelType=BOTH`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      receiverId: c.returnReceiverId,
      customerReference: reference,
      shipper: ohneLeere({
        name1: customer.name,
        addressStreet: customer.street,
        addressHouse: customer.houseNumber,
        postalCode: customer.zip,
        city: customer.city,
        country: customer.country,
        email: customer.email,
      }),
    }),
  })

  const json = (await res.json().catch(() => null)) as {
    shipmentNo?: string
    label?: { b64?: string }
    qrLabel?: { b64?: string }
    qrLink?: string
    status?: { detail?: string; title?: string }
    title?: string
    detail?: string
  } | null

  if (!res.ok || !json?.shipmentNo) {
    const grund = json?.status?.detail ?? json?.status?.title ?? json?.detail ?? json?.title ?? 'unbekannter Fehler'
    // „recipient is not available" heißt: diese receiverId kennt DHL für das
    // Konto nicht — dann genau sagen, welche gesendet wurde und wo sie herkommt.
    const empfaengerFehlt = /recipient|receiver|empf/i.test(grund)
    const message =
      `Retourenlabel abgelehnt (${res.status}): ${grund}. ` +
      (empfaengerFehlt
        ? `Gesendet wurde der Retourenempfänger „${c.returnReceiverId}" (DHL_RETURN_RECEIVER_ID` +
          `${process.env.DHL_RETURN_RECEIVER_ID ? '' : ', nicht gesetzt — Standard'}). Im Geschäftskundenportal ` +
          `unter Retouren einen Retourenempfänger mit Retouren-Abrechnungsnummer (Verfahren 07) anlegen ` +
          `und dessen Empfänger-ID als DHL_RETURN_RECEIVER_ID setzen.`
        : `Voraussetzung ist ein Retouren-Vertrag mit im GKP angelegtem Retourenempfänger.`)
    await protokoll({
      kind: 'return_label', reference, ok: false, statusCode: res.status,
      error: message, response: json?.status, durationMs: Date.now() - start,
    })
    throw new DhlError(message, res.status, json)
  }
  await protokoll({
    kind: 'return_label', reference, ok: true, statusCode: res.status,
    response: { shipmentNo: json.shipmentNo, qrLink: json.qrLink },
    durationMs: Date.now() - start,
  })

  return {
    shipmentNumber: json.shipmentNo,
    labelBase64: json.label?.b64,
    qrLabelBase64: json.qrLabel?.b64,
    qrLink: json.qrLink,
  }
}
