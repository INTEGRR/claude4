import 'server-only'
import { sql } from '@/db/client'
import { imProbelaufErlaubt, istMutation, shopifyModus } from './shopify-modus'

export { verifyWebhookHmac } from './shopify-hmac'
export { type ShopifyModus, shopifyModus } from './shopify-modus'

/**
 * Shopify Admin API (GraphQL). Die REST-API ist Legacy; alles läuft über
 * GraphQL gegen die in SHOPIFY_API_VERSION gepinnte Version.
 */

export interface ShopifyConfig {
  shop: string
  /** Statisches Admin-Token (shpat_…) — nur noch bei Alt-Apps von vor 2026. */
  token: string
  /** Dev-Dashboard-App: Client ID + Secret, Token kommt per OAuth-Grant. */
  clientId: string
  clientSecret: string
  apiVersion: string
  webhookSecret: string
}

export function shopifyConfig(): ShopifyConfig {
  return {
    shop: process.env.SHOPIFY_SHOP_DOMAIN ?? '',
    token: process.env.SHOPIFY_ADMIN_TOKEN ?? '',
    clientId: process.env.SHOPIFY_CLIENT_ID ?? '',
    clientSecret: process.env.SHOPIFY_CLIENT_SECRET ?? '',
    apiVersion: process.env.SHOPIFY_API_VERSION ?? '2026-07',
    // Webhooks der eigenen App signiert Shopify mit dem Client Secret —
    // ein eigenes Secret ist nur noch für Admin-Seiten-Webhooks nötig.
    webhookSecret: process.env.SHOPIFY_WEBHOOK_SECRET || (process.env.SHOPIFY_CLIENT_SECRET ?? ''),
  }
}

export function shopifyConfigured(): boolean {
  // Im Fake-Betrieb (Prozesstests, Staging) gilt Shopify als konfiguriert —
  // sonst würden die Ketten (Fulfillment melden usw.) nie bis zum Fake kommen.
  if (process.env.SHOPIFY_FAKE === '1') return true
  const c = shopifyConfig()
  return Boolean(c.shop && (c.token || (c.clientId && c.clientSecret)))
}

// --- Access Token ------------------------------------------------------------
//
// Seit 2026 zeigt Shopify für neue Apps kein statisches Admin-Token mehr an.
// Stattdessen wird die Client ID samt Secret über den Client-Credentials-Grant
// gegen ein Token getauscht, das 24 Stunden gilt. Voraussetzung: App und Shop
// gehören derselben Organisation — für eine Eigen-App auf dem eigenen Shop
// (unser Fall) ist das immer erfüllt.

let tokenCache: { token: string; gueltigBis: number } | null = null

async function accessToken(): Promise<string> {
  const c = shopifyConfig()
  if (c.token) return c.token // Alt-App mit statischem Token

  if (tokenCache && Date.now() < tokenCache.gueltigBis) return tokenCache.token

  const start = Date.now()
  let res: Response
  try {
    res = await fetch(`${apiBasis(c)}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: c.clientId,
        client_secret: c.clientSecret,
        grant_type: 'client_credentials',
      }),
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await protokollToken(false, null, `Netzwerkfehler: ${message}`, start)
    throw new ShopifyError(`Shopify-Token nicht erreichbar: ${message}`, true)
  }

  if (!res.ok) {
    const text = (await res.text()).slice(0, 300)
    await protokollToken(false, res.status, text, start)
    throw new ShopifyError(
      `Shopify-Token abgelehnt (${res.status}): ${text} — stimmen Client ID/Secret, und ist die App im Shop installiert?`,
      res.status >= 500,
    )
  }

  const body = (await res.json()) as { access_token?: string; expires_in?: number | string }
  if (!body.access_token) {
    await protokollToken(false, res.status, 'Antwort ohne access_token', start)
    throw new ShopifyError('Shopify-Token: Antwort ohne access_token', true)
  }

  // Fünf Minuten Sicherheitsabstand: lieber einmal zu früh erneuern als mit
  // einem gerade abgelaufenen Token in einen 401 laufen.
  const sekunden = Number(body.expires_in ?? 86399)
  tokenCache = { token: body.access_token, gueltigBis: Date.now() + (sekunden - 300) * 1000 }
  await protokollToken(true, res.status, undefined, start)
  return body.access_token
}

/** Tokenholung protokollieren — ohne Request-Body: da stünde das Secret drin. */
async function protokollToken(ok: boolean, statusCode: number | null, error: string | undefined, start: number) {
  const { logTransaction } = await import('./transaktionen')
  await logTransaction({
    system: 'shopify', kind: 'oauth_token', request: null,
    response: null, ok, statusCode, error, durationMs: Date.now() - start,
  })
}

export class ShopifyError extends Error {
  // Keine Parameter-Properties: die Prozesstests laden dieses Modul unter
  // node --experimental-strip-types, und der kann nur löschbare Syntax.
  readonly retryable: boolean

  constructor(message: string, retryable: boolean) {
    super(message)
    this.name = 'ShopifyError'
    this.retryable = retryable
  }
}

/**
 * Die Anbindung steht auf „nur lesen" und eine Mutation wurde verlangt.
 * Nicht wiederholbar — der Job-Runner hakt solche Jobs als übersprungen ab,
 * statt sie stündlich gegen die Wand laufen zu lassen (jobs.ts).
 */
/**
 * Probelauf (0102): die Mutation wurde NICHT gesendet, sondern als „würde
 * senden" protokolliert. Für den Job-Runner wie „nur lesen": übersprungen.
 */
export class ShopifyProbelauf extends ShopifyError {
  readonly operation: string

  constructor(operation: string) {
    super(`Probelauf — ${operation} würde jetzt an Shopify gehen (nicht gesendet).`, false)
    this.name = 'ShopifyProbelauf'
    this.operation = operation
  }
}

export class ShopifyNurLesen extends ShopifyError {
  readonly operation: string

  constructor(operation: string) {
    super(
      `Shopify steht auf „nur lesen" — ${operation} wurde nicht ausgeführt. ` +
        'Umstellen: Einstellungen → Schnittstellen.',
      false,
    )
    this.name = 'ShopifyNurLesen'
    this.operation = operation
  }
}

interface GraphQLResponse<T> {
  data?: T
  errors?: { message: string; extensions?: { code?: string } }[]
}

/** Operationsname fürs Transaktionslog: erstes Feld hinter der öffnenden Klammer. */
function operationName(query: string): string {
  return /(?:query|mutation)[^{]*\{\s*(\w+)/.exec(query)?.[1] ?? 'anonym'
}

/** Wartezeiten bei Drosselung, je Anlauf (S4). */
const DROSSEL_PAUSEN_MS = [700, 1500, 3000]
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Adresse der Admin-API. Im Betrieb immer der Shop. SHOPIFY_API_BASE lenkt
 * auf einen Nachbau um — nur für den Lasttest (lasttest/), der die echte
 * App gegen einen eigenständigen Shop-Nachbau fährt; in Produktion ist die
 * Variable nicht gesetzt.
 */
function apiBasis(c: ShopifyConfig): string {
  return (process.env.SHOPIFY_API_BASE || `https://${c.shop}`).replace(/\/+$/, '')
}

export async function shopifyGraphQL<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  // Prozesstests und Staging ohne echten Shop: deterministische Antworten an
  // derselben Naht — alles oberhalb (Jobs, Handler, Belege) läuft unverändert.
  if (process.env.SHOPIFY_FAKE === '1') {
    const { fakeShopifyGraphQL } = await import('./shopify-fake')
    return fakeShopifyGraphQL<T>(query, variables)
  }

  // Lese-/Schreibmodus: EINE Naht für alle Mutationen — Fulfillment,
  // Tracking, Bestand, Produkte, Webhooks. Vor der Konfigurationsprüfung,
  // damit der Wächter ohne Zugangsdaten und ohne Netz testbar ist; hinter
  // dem Fake, weil der Fake keinen Shop hat, den es zu schützen gäbe.
  const modus = istMutation(query) ? await shopifyModus(sql) : null
  if (modus === 'probe' && !imProbelaufErlaubt(query)) {
    const operation = operationName(query)
    const { logTransaction } = await import('./transaktionen')
    await logTransaction({
      system: 'shopify', kind: `probe:${operation}`, request: { variables },
      ok: true, error: 'Probelauf: nicht gesendet',
    })
    throw new ShopifyProbelauf(operation)
  }
  if (modus !== null && modus !== 'schreiben' && modus !== 'probe') {
    const operation = operationName(query)
    const { logTransaction } = await import('./transaktionen')
    await logTransaction({
      system: 'shopify', kind: `graphql:${operation}`, request: { variables },
      ok: false, error: 'Übersprungen: Shopify steht auf „nur lesen"',
    })
    throw new ShopifyNurLesen(operation)
  }

  const c = shopifyConfig()
  if (!shopifyConfigured()) throw new ShopifyError('Shopify ist nicht konfiguriert', false)

  const start = Date.now()
  const kind = `graphql:${operationName(query)}`
  const protokoll = async (ok: boolean, statusCode: number | null, response: unknown, error?: string) => {
    const { logTransaction } = await import('./transaktionen')
    await logTransaction({
      system: 'shopify', kind, request: { variables }, response,
      ok, statusCode, error, durationMs: Date.now() - start,
    })
  }

  const anfrage = async () =>
    fetch(`${apiBasis(c)}/admin/api/${c.apiVersion}/graphql.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': await accessToken(),
      },
      body: JSON.stringify({ query, variables }),
    })

  // Drosselung (S4): Shopify füllt sein Kontingent binnen Sekunden wieder
  // auf. Kurz warten und wiederholen statt das Ereignis für Minuten in die
  // Warteschlange zu schicken — erst nach drei Anläufen ist es ein Fehler.
  let res!: Response
  let body!: GraphQLResponse<T>
  for (let versuch = 0; ; versuch++) {
    try {
      res = await anfrage()
      // 401 mit Grant-Token: Token kann widerrufen oder gerade abgelaufen sein —
      // einmal frisch holen und wiederholen, erst dann ist es ein echter Fehler.
      if (res.status === 401 && !c.token) {
        tokenCache = null
        res = await anfrage()
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      await protokoll(false, null, null, `Netzwerkfehler: ${message}`)
      throw new ShopifyError(`Shopify nicht erreichbar: ${message}`, true)
    }

    if (res.status === 429 && versuch < DROSSEL_PAUSEN_MS.length) {
      await pause(DROSSEL_PAUSEN_MS[versuch])
      continue
    }
    // 429/5xx sind vorübergehend - der Job-Runner versucht es später erneut.
    if (res.status === 429 || res.status >= 500) {
      await protokoll(false, res.status, null, `Shopify antwortete mit ${res.status}`)
      throw new ShopifyError(`Shopify antwortete mit ${res.status}`, true)
    }
    if (!res.ok) {
      const text = await res.text()
      await protokoll(false, res.status, null, text.slice(0, 500))
      throw new ShopifyError(`Shopify antwortete mit ${res.status}: ${text}`, false)
    }

    body = (await res.json()) as GraphQLResponse<T>
    if (body.errors?.length) {
      const throttled = body.errors.some((e) => e.extensions?.code === 'THROTTLED')
      if (throttled && versuch < DROSSEL_PAUSEN_MS.length) {
        await pause(DROSSEL_PAUSEN_MS[versuch])
        continue
      }
      const message = body.errors.map((e) => e.message).join('; ')
      await protokoll(false, res.status, body.errors, message)
      throw new ShopifyError(message, throttled)
    }
    break
  }
  if (!body.data) {
    await protokoll(false, res.status, null, 'Shopify lieferte keine Daten')
    throw new ShopifyError('Shopify lieferte keine Daten', true)
  }
  await protokoll(true, res.status, body.data)
  return body.data
}

// --- Orders lesen ----------------------------------------------------------

export interface ShopifyOrder {
  id: string
  name: string
  createdAt: string
  /** Für den Abgleich: bis wohin gelesen wurde (0089). */
  updatedAt?: string
  /** Preise inkl. Steuer? (0089 — Netto-Preise am Beleg) */
  taxesIncluded?: boolean | null
  shippingLine?: {
    discountedPriceSet: { shopMoney: { amount: string } }
    taxLines: { rate: number | null }[]
  } | null
  email: string | null
  tags: string[]
  displayFinancialStatus: string | null
  displayFulfillmentStatus: string | null
  /** Fulfillments des Shops — bei Versand außerhalb von KRNL (Sendcloud) die einzige Spur mit Tracking. */
  fulfillments?: {
    id: string
    status: string
    createdAt: string
    trackingInfo: { company: string | null; number: string | null; url: string | null }[]
  }[]
  cancelledAt: string | null
  totalPriceSet: { shopMoney: { amount: string; currencyCode: string } }
  /** Gesamtbetrag nach Bestelländerungen (brutto inkl. Versand) — fehlt in älteren Antworten und Attrappen. */
  currentTotalPriceSet?: { shopMoney: { amount: string } } | null
  /** Noch offener Betrag (Aufpreis nach Bestelländerung, 0130) — fehlt in älteren Antworten und Attrappen. */
  totalOutstandingSet?: { shopMoney: { amount: string } } | null
  customer: {
    id: string
    firstName: string | null
    lastName: string | null
    defaultEmailAddress: { emailAddress: string | null } | null
  } | null
  shippingAddress: {
    name: string | null
    /** Firma (0158) — fehlt in älteren Antworten und Attrappen; manche Kunden schreiben hier „Packstation 577". */
    company?: string | null
    address1: string | null
    address2: string | null
    zip: string | null
    city: string | null
    countryCodeV2: string | null
    phone: string | null
  } | null
  /** Rechnungsanschrift (0115) — steht auf der Kundenrechnung; fehlt sie, gilt die Lieferadresse. */
  billingAddress?: {
    name: string | null
    company: string | null
    address1: string | null
    address2: string | null
    zip: string | null
    city: string | null
    countryCodeV2: string | null
  } | null
  /** Zahlungsarten der Bestellung (0115), z. B. ['shopify_payments'] — lesbar auf der Rechnung. */
  paymentGatewayNames?: string[]
  lineItems: {
    nodes: {
      id: string
      title: string
      /** Variantenname (0115), z. B. „Standard / FR4 / Silent Red" — Teil der Belegzeile. */
      variantTitle?: string | null
      sku: string | null
      currentQuantity: number
      quantity: number
      variant: { id: string } | null
      originalUnitPriceSet: { shopMoney: { amount: string } }
      /** Stückpreis nach allen Rabatten (Position und Auftrag). */
      discountedUnitPriceAfterAllDiscountsSet?: { shopMoney: { amount: string } } | null
      taxLines?: { rate: number | null }[]
    }[]
  }
}

const ORDER_FIELDS = `
  id
  name
  createdAt
  updatedAt
  taxesIncluded
  email
  tags
  displayFinancialStatus
  displayFulfillmentStatus
  fulfillments(first: 10) {
    id status createdAt
    trackingInfo(first: 5) { company number url }
  }
  cancelledAt
  totalPriceSet { shopMoney { amount currencyCode } }
  currentTotalPriceSet { shopMoney { amount } }
  totalOutstandingSet { shopMoney { amount } }
  customer { id firstName lastName defaultEmailAddress { emailAddress } }
  shippingAddress { name company address1 address2 zip city countryCodeV2 phone }
  billingAddress { name company address1 address2 zip city countryCodeV2 }
  paymentGatewayNames
  shippingLine { discountedPriceSet { shopMoney { amount } } taxLines { rate } }
  lineItems(first: 100) {
    nodes {
      id title variantTitle sku currentQuantity quantity
      variant { id }
      originalUnitPriceSet { shopMoney { amount } }
      discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } }
      taxLines { rate }
    }
  }
`

export async function fetchOrder(gid: string): Promise<ShopifyOrder | null> {
  const data = await shopifyGraphQL<{ order: ShopifyOrder | null }>(
    `query($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`,
    { id: gid },
  )
  return data.order
}

/**
 * Mehrere Bestellungen in EINEM Aufruf (S4): unter Last zählt jeder Abruf
 * gegen das Kontingent des Shops — ein Stapel Ereignisse holt seine
 * Bestellungen gemeinsam. Nicht gefundene fehlen in der Rückgabe.
 */
export async function fetchOrders(gids: string[]): Promise<Map<string, ShopifyOrder>> {
  const ergebnis = new Map<string, ShopifyOrder>()
  const eindeutig = [...new Set(gids)]
  for (let i = 0; i < eindeutig.length; i += 25) {
    const data = await shopifyGraphQL<{ nodes: (ShopifyOrder | null)[] }>(
      `query bestellungen($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { ${ORDER_FIELDS} } } }`,
      { ids: eindeutig.slice(i, i + 25) },
    )
    for (const o of data.nodes) if (o?.id) ergebnis.set(o.id, o)
  }
  return ergebnis
}

/**
 * Eine einzelne Bestellungs-Seite — für die Erstübernahme, die als Job in
 * Häppchen arbeitet und den Cursor zwischen den Läufen mitnimmt.
 */
export async function fetchOrdersPage(
  q: string,
  after: string | null,
): Promise<{ orders: ShopifyOrder[]; endCursor: string | null }> {
  const data: {
    orders: { nodes: ShopifyOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string } }
  } = await shopifyGraphQL(
    `query($q: String!, $after: String) {
       orders(first: 50, query: $q, after: $after, sortKey: CREATED_AT) {
         nodes { ${ORDER_FIELDS} }
         pageInfo { hasNextPage endCursor }
       }
     }`,
    { q, after },
  )
  return {
    orders: data.orders.nodes,
    endCursor: data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null,
  }
}

export interface ShopifyCustomer {
  id: string
  firstName: string | null
  lastName: string | null
  /** 2026-07: E-Mail und Telefon liegen in eigenen Unterobjekten. */
  defaultEmailAddress: { emailAddress: string | null } | null
  defaultPhoneNumber: { phoneNumber: string | null } | null
  defaultAddress: {
    company: string | null
    address1: string | null
    address2: string | null
    zip: string | null
    city: string | null
    countryCodeV2: string | null
    phone: string | null
  } | null
}

/**
 * Nur Kunden mit mindestens einer Bestellung. Shopify führt auch Newsletter-,
 * SMS- und Bot-Anmeldungen als Kunden — beim ersten Import von ANVIL waren
 * 7.464 von 7.567 Kontakten ohne jede Bestellung (Entscheidungslog
 * 2026-09-29). Wer bestellt, kommt ohnehin mit der Bestellung.
 */
export const KUNDEN_MIT_BESTELLUNG = 'orders_count:>0'

/** Eine Kunden-Seite für die Erstübernahme. */
export async function fetchCustomersPage(
  after: string | null,
): Promise<{ customers: ShopifyCustomer[]; endCursor: string | null }> {
  const data: {
    customers: { nodes: ShopifyCustomer[]; pageInfo: { hasNextPage: boolean; endCursor: string } }
  } = await shopifyGraphQL(
    `query($after: String, $query: String) {
       customers(first: 100, after: $after, sortKey: CREATED_AT, query: $query) {
         nodes {
           id firstName lastName
           defaultEmailAddress { emailAddress }
           defaultPhoneNumber { phoneNumber }
           defaultAddress { company address1 address2 zip city countryCodeV2 phone }
         }
         pageInfo { hasNextPage endCursor }
       }
     }`,
    { after, query: KUNDEN_MIT_BESTELLUNG },
  )
  return {
    customers: data.customers.nodes,
    endCursor: data.customers.pageInfo.hasNextPage ? data.customers.pageInfo.endCursor : null,
  }
}

/**
 * Holt Orders, die seit `since` geändert wurden — das Sicherheitsnetz gegen
 * verlorene Webhooks (Shopify garantiert keine Zustellung). Sortiert nach
 * `updatedAt` aufsteigend und blättert bis `limit`; `mehr` sagt, ob noch
 * Seiten übrig sind — dann setzt der Abgleich seine Marke nur bis zur
 * letzten gelesenen Order und holt den Rest im nächsten Lauf (bis 0089
 * endete er nach 50 und übersprang den Rest für immer).
 */
export async function fetchOrdersUpdatedSince(
  since: Date,
  limit = 500,
): Promise<{ orders: ShopifyOrder[]; mehr: boolean }> {
  const query = `updated_at:>'${since.toISOString()}'`
  const out: ShopifyOrder[] = []
  let cursor: string | null = null

  do {
    const data: {
      orders: { nodes: ShopifyOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string } }
    } = await shopifyGraphQL(
      `query($q: String!, $after: String) {
         orders(first: 50, query: $q, after: $after, sortKey: UPDATED_AT) {
           nodes { ${ORDER_FIELDS} }
           pageInfo { hasNextPage endCursor }
         }
       }`,
      { q: query, after: cursor },
    )
    out.push(...data.orders.nodes)
    cursor = data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null
  } while (cursor && out.length < limit)

  return { orders: out, mehr: cursor !== null }
}

// --- Fulfillment schreiben -------------------------------------------------

export interface FulfillmentOrderInfo {
  id: string
  status: string
  supportedActions: { action: string }[]
  lineItems: {
    nodes: {
      id: string
      remainingQuantity: number
      /** `variant` und `title`: die Versandmeldung ordnet über die Verknüpfung zu, nicht nur über die Artikelnummer. */
      lineItem: { id: string; sku: string | null; title?: string | null; variant?: { id: string } | null }
    }[]
  }
}

export async function fetchFulfillmentOrders(orderGid: string): Promise<FulfillmentOrderInfo[]> {
  const data = await shopifyGraphQL<{
    order: { fulfillmentOrders: { nodes: FulfillmentOrderInfo[] } } | null
  }>(
    `query($id: ID!) {
       order(id: $id) {
         fulfillmentOrders(first: 20) {
           nodes {
             id status
             supportedActions { action }
             lineItems(first: 100) {
               nodes { id remainingQuantity lineItem { id sku title variant { id } } }
             }
           }
         }
       }
     }`,
    { id: orderGid },
  )
  return data.order?.fulfillmentOrders.nodes ?? []
}

/**
 * Fulfillment-Halt einer Bestellung (0134): Anzeige-Status und je
 * Fulfillment-Auftrag Status samt Gründen. Bewusst eine eigene, kleine
 * Abfrage statt eines Feldes in ORDER_FIELDS — sie braucht das Recht auf
 * Fulfillment-Aufträge, und daran darf der Bestell-Import nie hängen.
 */
export async function fetchOrderHalt(orderGid: string): Promise<{
  displayFulfillmentStatus: string | null
  displayFinancialStatus: string | null
  auftraege: { status: string; fulfillmentHolds: { reason: string; reasonNotes: string | null }[] }[]
} | null> {
  const data = await shopifyGraphQL<{
    order: {
      displayFulfillmentStatus: string | null
      displayFinancialStatus?: string | null
      fulfillmentOrders: {
        nodes: { status: string; fulfillmentHolds: { reason: string; reasonNotes: string | null }[] | null }[]
      }
    } | null
  }>(
    `query($id: ID!) {
       order(id: $id) {
         displayFulfillmentStatus
         displayFinancialStatus
         fulfillmentOrders(first: 20) {
           nodes { id status fulfillmentHolds { reason reasonNotes } }
         }
       }
     }`,
    { id: orderGid },
  )
  if (!data.order) return null
  return {
    displayFulfillmentStatus: data.order.displayFulfillmentStatus,
    displayFinancialStatus: data.order.displayFinancialStatus ?? null,
    auftraege: data.order.fulfillmentOrders.nodes.map((n) => ({
      status: n.status,
      fulfillmentHolds: n.fulfillmentHolds ?? [],
    })),
  }
}

/** Ein im Shop bereits angelegtes Fulfillment: Sendungsnummern und gemeldete Positionen. */
export interface FulfillmentInfo {
  id: string
  /** STORNIERTE Fulfillments zählen nicht als gemeldet. */
  status: string
  trackingInfo: { number: string | null }[]
  fulfillmentLineItems: {
    nodes: { quantity: number; lineItem: { id: string; sku: string | null; title?: string | null; variant?: { id: string } | null } }[]
  }
}

/** Was der Shop zu einer Bestellung schon als versendet kennt — für das Nachmelden einer Sendung. */
export async function fetchFulfillments(orderGid: string): Promise<FulfillmentInfo[]> {
  const data = await shopifyGraphQL<{ order: { fulfillments: FulfillmentInfo[] } | null }>(
    `query($id: ID!) {
       order(id: $id) {
         fulfillments(first: 50) {
           id status
           trackingInfo(first: 5) { number }
           fulfillmentLineItems(first: 100) {
             nodes { quantity lineItem { id sku title variant { id } } }
           }
         }
       }
     }`,
    { id: orderGid },
  )
  return data.order?.fulfillments ?? []
}

/** Zu welcher Bestellung gehört ein Fulfillment-Auftrag? (Halt-Webhooks nennen nur ihn.) */
export async function fetchOrderGidZuFulfillmentOrder(fulfillmentOrderGid: string): Promise<string | null> {
  const data = await shopifyGraphQL<{ fulfillmentOrder: { order: { id: string } | null } | null }>(
    `query($id: ID!) { fulfillmentOrder(id: $id) { order { id } } }`,
    { id: fulfillmentOrderGid },
  )
  return data.fulfillmentOrder?.order?.id ?? null
}

export interface TrackingInfo {
  company: string
  number: string
  url?: string
}

/**
 * Erzeugt das Fulfillment mit Tracking. `notifyCustomer: true` löst Shopifys
 * Versandbestätigung an den Kunden aus (Shopify-Default wäre false).
 */
export async function createFulfillment(
  fulfillmentOrderId: string,
  tracking: TrackingInfo,
  lineItems?: { id: string; quantity: number }[],
): Promise<string> {
  const data = await shopifyGraphQL<{
    fulfillmentCreate: {
      fulfillment: { id: string; status: string } | null
      userErrors: { field: string[]; message: string }[]
    }
  }>(
    `mutation($fulfillment: FulfillmentInput!) {
       fulfillmentCreate(fulfillment: $fulfillment) {
         fulfillment { id status }
         userErrors { field message }
       }
     }`,
    {
      fulfillment: {
        lineItemsByFulfillmentOrder: [
          {
            fulfillmentOrderId,
            ...(lineItems?.length
              ? {
                  fulfillmentOrderLineItems: lineItems.map((l) => ({
                    id: l.id,
                    quantity: l.quantity,
                  })),
                }
              : {}),
          },
        ],
        trackingInfo: {
          company: tracking.company,
          number: tracking.number,
          ...(tracking.url ? { url: tracking.url } : {}),
        },
        notifyCustomer: true,
      },
    },
  )

  const result = data.fulfillmentCreate
  if (result.userErrors.length) {
    const msg = result.userErrors.map((e) => e.message).join('; ')
    // Bestandsprobleme lösen sich nicht von selbst - nicht endlos wiederholen.
    const permanent = /nonFulfillable|not fulfillable|location/i.test(msg)
    throw new ShopifyError(`Fulfillment abgelehnt: ${msg}`, !permanent)
  }
  if (!result.fulfillment) throw new ShopifyError('Shopify lieferte kein Fulfillment', true)
  return result.fulfillment.id
}

export async function updateTrackingInfo(
  fulfillmentId: string,
  tracking: TrackingInfo,
): Promise<void> {
  const data = await shopifyGraphQL<{
    fulfillmentTrackingInfoUpdate: { userErrors: { message: string }[] }
  }>(
    `mutation($fulfillmentId: ID!, $trackingInfoInput: FulfillmentTrackingInput!) {
       fulfillmentTrackingInfoUpdate(
         fulfillmentId: $fulfillmentId
         trackingInfoInput: $trackingInfoInput
         notifyCustomer: true
       ) { userErrors { message } }
     }`,
    {
      fulfillmentId,
      trackingInfoInput: {
        company: tracking.company,
        number: tracking.number,
        ...(tracking.url ? { url: tracking.url } : {}),
      },
    },
  )
  const errors = data.fulfillmentTrackingInfoUpdate.userErrors
  if (errors.length) throw new ShopifyError(errors.map((e) => e.message).join('; '), true)
}

/** Fügt Tags hinzu, ohne bestehende zu überschreiben (anders als orderUpdate). */
export async function addOrderTags(orderGid: string, tags: string[]): Promise<void> {
  const data = await shopifyGraphQL<{ tagsAdd: { userErrors: { message: string }[] } }>(
    `mutation($id: ID!, $tags: [String!]!) {
       tagsAdd(id: $id, tags: $tags) { userErrors { message } }
     }`,
    { id: orderGid, tags },
  )
  if (data.tagsAdd.userErrors.length) {
    throw new ShopifyError(data.tagsAdd.userErrors.map((e) => e.message).join('; '), true)
  }
}

// --- Webhook-Verwaltung -------------------------------------------------------
//
// Damit Änderungen aus Shopify sofort ankommen, registriert das ERP seine
// Webhooks selbst — vorausgesetzt, es ist öffentlich erreichbar.

export const WEBHOOK_TOPICS = [
  'ORDERS_CREATE',
  'ORDERS_UPDATED',
  'ORDERS_CANCELLED',
  'INVENTORY_LEVELS_UPDATE',
  'PRODUCTS_CREATE',
  'PRODUCTS_UPDATE',
  // Fulfillment-Halt (0134): im Shop angehalten bzw. wieder freigegeben.
  'FULFILLMENT_ORDERS_PLACED_ON_HOLD',
  'FULFILLMENT_ORDERS_HOLD_RELEASED',
] as const

export interface WebhookEintrag {
  id: string
  topic: string
  callbackUrl: string | null
}

export async function fetchWebhooks(): Promise<WebhookEintrag[]> {
  // Seit 2026-07 liegt die Zieladresse direkt als `uri` am Abo; der frühere
  // Umweg über endpoint { callbackUrl } ist als veraltet markiert.
  const data = await shopifyGraphQL<{
    webhookSubscriptions: { nodes: { id: string; topic: string; uri: string }[] }
  }>(`query { webhookSubscriptions(first: 50) { nodes { id topic uri } } }`)
  return data.webhookSubscriptions.nodes.map((n) => ({
    id: n.id,
    topic: n.topic,
    callbackUrl: n.uri ?? null,
  }))
}

/**
 * Registriert die benötigten Webhooks auf `${baseUrl}/api/webhooks/shopify`.
 * Vorhandene Einträge mit derselben Adresse bleiben; abweichende Adressen zum
 * selben Thema werden auf die neue umgezogen.
 */
export async function registerWebhooks(
  baseUrl: string,
): Promise<{ angelegt: number; aktualisiert: number; unveraendert: number }> {
  const ziel = `${baseUrl.replace(/\/+$/, '')}/api/webhooks/shopify`
  const vorhandene = await fetchWebhooks()
  let angelegt = 0
  let aktualisiert = 0
  let unveraendert = 0

  for (const topic of WEBHOOK_TOPICS) {
    const bestehend = vorhandene.find((w) => w.topic === topic)
    if (bestehend?.callbackUrl === ziel) {
      unveraendert++
      continue
    }
    if (bestehend) {
      const upd = await shopifyGraphQL<{
        webhookSubscriptionUpdate: { userErrors: { message: string }[] }
      }>(
        `mutation aktualisieren($id: ID!, $sub: WebhookSubscriptionInput!) {
           webhookSubscriptionUpdate(id: $id, webhookSubscription: $sub) {
             userErrors { message }
           }
         }`,
        { id: bestehend.id, sub: { uri: ziel } },
      )
      const fehler = upd.webhookSubscriptionUpdate.userErrors
      if (fehler.length) throw new ShopifyError(`${topic}: ${fehler.map((f) => f.message).join('; ')}`, false)
      aktualisiert++
      continue
    }
    const neu = await shopifyGraphQL<{
      webhookSubscriptionCreate: { userErrors: { message: string }[] }
    }>(
      `mutation anlegen($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
         webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) {
           userErrors { message }
         }
       }`,
      { topic, sub: { uri: ziel } },
    )
    const fehler = neu.webhookSubscriptionCreate.userErrors
    if (fehler.length) throw new ShopifyError(`${topic}: ${fehler.map((f) => f.message).join('; ')}`, false)
    angelegt++
  }

  return { angelegt, aktualisiert, unveraendert }
}
