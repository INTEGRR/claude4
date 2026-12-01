/**
 * Rechnungen vom Bruttopreis des Shops (0156, Entscheidungslog 2026-12-01)
 * gegen die echte Datenbank. Anlass: im Rechnungsprobelauf wichen 164 von 400
 * Bestellungen um einen Cent vom Shop ab — der Switch Tester zu 9,99 € stand
 * als 8,39 netto im Auftrag, die Rechnung machte daraus 9,98 €.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { fakeOrderHinterlegen } from '../../src/modules/integrationen/shopify-fake.ts'
import { processPendingWebhooks } from '../../src/modules/integrationen/import.ts'

const DATENBANK = 'erp_rechnung_brutto_check'
const ADMIN = { name: 'bruttotest', role: 'admin' as const }
let h: Harness
let nr = 0

const aktion = (name: string, recordId: string | undefined, parameter: Record<string, unknown> = {}) =>
  aktionAusfuehrenGeprueft(name, { recordId, parameter }, ADMIN)

interface Zeile { sku: string; title: string; qty: number; brutto: string; original?: string }

function shopOrder(gid: string, name: string, zeilen: Zeile[], versand: string | null = '6.99') {
  return {
    id: gid, name, createdAt: '2026-11-30T10:00:00Z', updatedAt: '2026-11-30T10:00:00Z',
    email: 'kunde@example.com', tags: [], displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED',
    cancelledAt: null, taxesIncluded: true, paymentGatewayNames: ['shopify_payments'],
    customer: { id: 'gid://shopify/Customer/900', firstName: 'Nina', lastName: 'Netto', defaultEmailAddress: { emailAddress: 'kunde@example.com' } },
    totalPriceSet: { shopMoney: { amount: '0.00', currencyCode: 'EUR' } },
    shippingAddress: { name: 'Nina Netto', address1: 'Hauptstraße 1', address2: null, zip: '10115', city: 'Berlin', countryCodeV2: 'DE', phone: null },
    billingAddress: { name: 'Nina Netto', company: null, address1: 'Hauptstraße 1', address2: null, zip: '10115', city: 'Berlin', countryCodeV2: 'DE' },
    shippingLine: versand === null ? null : { discountedPriceSet: { shopMoney: { amount: versand } }, taxLines: [{ rate: 0.19 }] },
    lineItems: {
      nodes: zeilen.map((z, i) => ({
        id: `gid://shopify/LineItem/${gid.split('/').pop()}-${i}`, title: z.title, variantTitle: null, sku: z.sku,
        quantity: z.qty, currentQuantity: z.qty, variant: null,
        originalUnitPriceSet: { shopMoney: { amount: z.original ?? z.brutto } },
        discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: z.brutto } }, taxLines: [{ rate: 0.19 }],
      })),
    },
  }
}

/** Bestellung aus dem Shop übernehmen und ausliefern — die Rechnung entsteht von selbst. */
async function bestellt(zeilen: Zeile[], versand: string | null = '6.99'): Promise<{ id: string; gid: string }> {
  const gid = `gid://shopify/Order/5${++nr}00`
  fakeOrderHinterlegen(shopOrder(gid, `#B${nr}`, zeilen, versand) as never)
  await h.sql`insert into shopify_webhook_events (webhook_id, topic, shopify_order_id, payload)
              values (${`rb-${nr}`}, 'orders/create', ${gid}, '{}'::jsonb)`
  const r = await processPendingWebhooks(5)
  assert.equal(r.failed, 0)
  const [so] = await h.sql<{ id: string }[]>`select id from sales_orders where shopify_order_id = ${gid}`
  return { id: so.id, gid }
}

async function ausgeliefert(orderId: string): Promise<string> {
  const [p] = await h.sql<{ id: string }[]>`
    select id from stock_pickings where origin_model = 'sales_order' and origin_id = ${orderId} and state = 'assigned'`
  await aktion('lager.transfer_buchen', p.id, { mengen: {}, lose: {}, backorder: false })
  const [k] = await h.sql<{ id: string }[]>`
    select id from kundenrechnungen where sales_order_id = ${orderId} and art = 'rechnung' order by created_at desc limit 1`
  return k.id
}

const kopf = async (id: string) =>
  (await h.sql<{ netto: number; steuer: number; brutto: number }[]>`select netto, steuer, brutto from kundenrechnungen where id = ${id}`)[0]
const positionen = (id: string) =>
  h.sql<{ art: string; menge: number; einzelpreis: number; einzelpreis_brutto: number | null; netto: number; steuer: number; brutto: number }[]>`
    select art, menge, einzelpreis, einzelpreis_brutto, netto, steuer, brutto
    from kundenrechnung_positionen where rechnung_id = ${id} order by sequence`
const zahlen = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, w]) => [k, typeof w === 'string' && k !== 'art' ? Number(w) : w]))

before(async () => {
  h = await harnessStart(DATENBANK)
  const sql = h.sql
  for (const [name, sku] of [['Switch Tester', 'RB-TESTER'], ['Keycaps', 'RB-KEYCAPS'], ['Deskmat', 'RB-DESKMAT']]) {
    const r = await aktion('produkte.produkt_anlegen', undefined, {
      name, sku, verkaufspreis: 0, einstandspreis: 0, gewicht_g: 300, verkaufbar: true, einkaufbar: false, route: 'kaufen', attribute: [],
    })
    const [pv] = await sql<{ id: string }[]>`select id from product_variants where template_id = ${r.recordId!}`
    const [ort] = await sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
    const [z] = await sql<{ id: string }[]>`
      insert into inventory_counts (location_id, variant_id, counted_qty, book_qty) values (${ort.id}, ${pv.id}, 50, 0) returning id`
    await sql`select inventory_apply(${z.id}, 'test')`
  }
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Rechnung vom Bruttopreis des Shops', () => {
  const v: Record<string, string> = {}

  test('#42880: Switch Tester 9,99 € + Versand 6,99 € = 16,98 € — auf den Cent wie im Shop', async () => {
    const so = await bestellt([{ sku: 'RB-TESTER', title: 'Switch Tester', qty: 1, brutto: '9.99' }])
    const [zeile] = await h.sql<{ price_unit: number; preis_brutto: number | null }[]>`
      select price_unit, preis_brutto from sales_order_lines where order_id = ${so.id}`
    assert.deepEqual(zahlen(zeile), { price_unit: 8.39, preis_brutto: 9.99 }, 'der Auftrag trägt Netto UND den Bruttopreis des Shops')
    const [auftrag] = await h.sql<{ versandkosten: number; versand_brutto: number | null }[]>`
      select versandkosten, versand_brutto from sales_orders where id = ${so.id}`
    assert.deepEqual(zahlen(auftrag), { versandkosten: 5.87, versand_brutto: 6.99 })

    v.rechnung = await ausgeliefert(so.id)
    assert.deepEqual((await positionen(v.rechnung)).map(zahlen), [
      { art: 'position', menge: 1, einzelpreis: 8.39, einzelpreis_brutto: 9.99, netto: 8.39, steuer: 1.6, brutto: 9.99 },
      { art: 'versand', menge: 1, einzelpreis: 5.87, einzelpreis_brutto: 6.99, netto: 5.87, steuer: 1.12, brutto: 6.99 },
    ])
    // Vom Netto hochgerechnet wären es 9,98 + 6,99 = 16,97.
    assert.deepEqual(zahlen(await kopf(v.rechnung)), { netto: 14.26, steuer: 2.72, brutto: 16.98 })
  })

  test('2 × 66,60 € = 133,20 € (vorher 133,21), 10 × 0,60 € = 6,00 € (vorher 5,95)', async () => {
    const so = await bestellt([
      { sku: 'RB-KEYCAPS', title: 'Keycaps', qty: 2, brutto: '66.60' },
      { sku: 'RB-DESKMAT', title: 'Deskmat', qty: 10, brutto: '0.60' },
    ], null)
    v.rechnung2 = await ausgeliefert(so.id)
    assert.deepEqual((await positionen(v.rechnung2)).map((p) => [Number(p.menge), Number(p.brutto)]), [[2, 133.2], [10, 6]])
    const k = zahlen(await kopf(v.rechnung2)) as { netto: number; steuer: number; brutto: number }
    assert.equal(k.brutto, 139.2)
    assert.equal(Math.round((k.netto + k.steuer) * 100), 13920, 'Netto + Steuer = Brutto')
  })

  test('Rabatt im Shop: Bruttopreis nach Rabatt führt, der Listenpreis steht brutto dabei', async () => {
    const so = await bestellt([{ sku: 'RB-KEYCAPS', title: 'Keycaps', qty: 1, brutto: '62.10', original: '69.00' }], null)
    const id = await ausgeliefert(so.id)
    const [p] = await h.sql<{ brutto: number; einzelpreis_brutto: number; listenpreis_brutto: number | null }[]>`
      select brutto, einzelpreis_brutto, listenpreis_brutto from kundenrechnung_positionen where rechnung_id = ${id}`
    assert.deepEqual(zahlen(p), { brutto: 62.1, einzelpreis_brutto: 62.1, listenpreis_brutto: 69 })
  })

  test('Gutschrift: die ganze Rechnung hebt sich auf den Cent auf, eine Teilmenge rechnet ebenfalls vom Brutto', async () => {
    const [{ id: voll }] = await h.sql<{ id: string }[]>`select kundenrechnung_gutschrift(${v.rechnung}, null, 'Test', 'test') as id`
    assert.deepEqual(zahlen(await kopf(voll)), { netto: 14.26, steuer: 2.72, brutto: 16.98 })

    const [keycaps] = await h.sql<{ id: string }[]>`
      select id from kundenrechnung_positionen where rechnung_id = ${v.rechnung2} and menge = 2`
    const [{ id: teil }] = await h.sql<{ id: string }[]>`
      select kundenrechnung_gutschrift(${v.rechnung2}, ${h.sql.json([{ position_id: keycaps.id, menge: 1 }])}, 'eins zurück', 'test') as id`
    assert.deepEqual((await positionen(teil)).map((p) => [Number(p.menge), Number(p.brutto)]), [[1, 66.6]])
  })

  test('eigener Auftrag ohne Bruttopreis: es bleibt beim Netto plus Steuer', async () => {
    const [kunde] = await h.sql<{ id: string }[]>`
      insert into partners (name, is_customer, street, house_number, zip, city, country_code)
      values ('Firma Netto GmbH', true, 'Werkstraße', '2', '32457', 'Porta Westfalica', 'DE') returning id`
    const [pv] = await h.sql<{ id: string }[]>`select id from product_variants where sku = 'RB-TESTER'`
    const a = await aktion('verkauf.auftrag_anlegen', undefined, { partner_id: kunde.id })
    await aktion('verkauf.position_hinzufuegen', a.recordId, { variant_id: pv.id, qty: 1, price_unit: 8.39 })
    await aktion('verkauf.bestaetigen', a.recordId)
    const id = await ausgeliefert(a.recordId!)
    assert.deepEqual((await positionen(id)).map(zahlen), [
      { art: 'position', menge: 1, einzelpreis: 8.39, einzelpreis_brutto: null, netto: 8.39, steuer: 1.59, brutto: 9.98 },
    ])
  })
})

describe('Bruttopreise für Aufträge von vor der Umstellung nachziehen', () => {
  test('offene Aufträge bekommen den Bruttopreis aus dem Shop — nur lesend, jeder einmal', async () => {
    const so = await bestellt([
      { sku: 'RB-TESTER', title: 'Switch Tester', qty: 1, brutto: '9.99' },
      { sku: 'RB-KEYCAPS', title: 'Keycaps', qty: 1, brutto: '66.60' },
    ])
    // Stand von vor 0156: nur Netto am Auftrag. Bei den Keycaps passt das Netto nicht (im Shop inzwischen ein anderer Preis).
    await h.sql`update sales_order_lines set preis_brutto = null, listenpreis_brutto = null where order_id = ${so.id}`
    await h.sql`update sales_order_lines set price_unit = 50 where order_id = ${so.id} and name = 'Keycaps'`
    await h.sql`update sales_orders set versand_brutto = null where id = ${so.id}`

    const { bruttoNachziehen } = await import('../../src/modules/integrationen/brutto-nachziehen.ts')
    assert.deepEqual(await bruttoNachziehen(), { nachgezogen: 1, fehler: 0, offen: 0 })
    const zeilen = await h.sql<{ name: string; preis_brutto: number | null }[]>`
      select name, preis_brutto from sales_order_lines where order_id = ${so.id} order by sequence`
    assert.deepEqual(zeilen.map((z) => [z.name, z.preis_brutto === null ? null : Number(z.preis_brutto)]), [
      ['Switch Tester', 9.99],
      ['Keycaps', null], // Brutto und gespeichertes Netto passen nicht zusammen — die Zeile bleibt, wie sie ist
    ])
    const [a] = await h.sql<{ versand_brutto: number | null; marke: boolean }[]>`
      select versand_brutto, zusatz ? 'brutto_0156' as marke from sales_orders where id = ${so.id}`
    assert.deepEqual([Number(a.versand_brutto), a.marke], [6.99, true])
    // Jeder Auftrag genau einmal; ausgelieferte und stornierte bleiben außen vor.
    assert.deepEqual(await bruttoNachziehen(), { nachgezogen: 0, fehler: 0, offen: 0 })
  })
})
