/**
 * Versandmeldung an Shopify (Entscheidungslog 2026-12-01) gegen die echte
 * Datenbank und den Test-Shop. Anlass: Bestellung #45270 — die Keycaps
 * hatten im Shop keine Artikelnummer, die Meldung verband nur über die
 * Artikelnummer, also blieb die Position „unfulfilled".
 *
 * Geprüft: die Verknüpfung (Shop-Variante) verbindet auch ohne
 * Artikelnummer; ein verknüpfter Artikel ohne passende Shop-Position lässt
 * den Job scheitern und meldet sich; die Wiederholung reicht nur den
 * fehlenden Rest nach und nichts doppelt.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import {
  fakeAufrufZahl,
  fakeFulfillments,
  fakeHaltSetzen,
  fakeLetzterAufruf,
  fakeOrderHinterlegen,
  fakePositionenHinterlegen,
} from '../../src/modules/integrationen/shopify-fake.ts'

const DATENBANK = 'erp_versandmeldung_check'
const ADMIN = { name: 'versandmeldung-test', role: 'admin' as const }
let h: Harness
let nr = 0

before(async () => {
  h = await harnessStart(DATENBANK)
  await aktionAusfuehrenGeprueft('einstellungen.shopify_modus_setzen', { parameter: { modus: 'schreiben' } }, ADMIN)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

const shopVariante = (n: number) => `gid://shopify/ProductVariant/${n}`

/** Ein Artikel mit Bestand; `shop` = verknüpfte Shop-Variante. */
async function artikel(sku: string, shop: number | null): Promise<string> {
  const sql = h.sql
  const [stueck] = await sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g) values (${`Versandmeldung ${sku}`}, ${stueck.id}, 300) returning id`
  await sql`select generate_variants(${tpl.id})`
  const [variante] = await sql<{ id: string }[]>`
    update product_variants set sku = ${sku}, shopify_variant_id = ${shop === null ? null : shopVariante(shop)}
    where template_id = ${tpl.id} returning id`
  const [ort] = await sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
  const [zaehlung] = await sql<{ id: string }[]>`
    insert into inventory_counts (location_id, variant_id, counted_qty, book_qty)
    values (${ort.id}, ${variante.id}, 20, 0) returning id`
  await sql`select inventory_apply(${zaehlung.id}, 'test')`
  return variante.id
}

/** Eine versandbereite Lieferung zu einer Shop-Bestellung mit den genannten Artikeln. */
async function lieferung(varianten: string[]): Promise<{ picking: string; orderGid: string }> {
  const sql = h.sql
  const [kunde] = await sql<{ id: string }[]>`
    insert into partners (name, is_customer, street, house_number, zip, city, country_code)
    values (${`Kunde ${++nr}`}, true, 'Hauptstraße', '1', '10115', 'Berlin', 'DE') returning id`
  const angelegt = await aktionAusfuehrenGeprueft('verkauf.auftrag_anlegen', { parameter: { partner_id: kunde.id } }, ADMIN)
  const auftrag = angelegt.recordId!
  for (const variant_id of varianten) {
    await aktionAusfuehrenGeprueft('verkauf.position_hinzufuegen', { recordId: auftrag, parameter: { variant_id, qty: 1, price_unit: 10 } }, ADMIN)
  }
  await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: auftrag }, ADMIN)
  const orderGid = `gid://shopify/Order/88${nr}00`
  await sql`update sales_orders set shopify_order_id = ${orderGid}, shopify_order_name = ${`#88${nr}`} where id = ${auftrag}`
  const [p] = await sql<{ id: string; state: string }[]>`
    select id, state from stock_pickings where origin_model = 'sales_order' and origin_id = ${auftrag}`
  assert.equal(p.state, 'assigned', 'die Lieferung muss versandbereit sein')
  return { picking: p.id, orderGid }
}

async function jobsLaufen(): Promise<void> {
  const { runDueJobs } = await import('../../src/modules/integrationen/jobs.ts')
  await h.sql`update integration_jobs set next_run_at = now() where kind = 'shopify_fulfillment_create' and status = 'pending'`
  await runDueJobs(20)
}

const job = async (picking: string) =>
  (await h.sql<{ status: string; last_result: string | null; last_error: string | null }[]>`
    select j.status::text as status, j.last_result, j.last_error from integration_jobs j
    join shipments s on s.id = (j.payload ->> 'shipment_id')::uuid
    where j.kind = 'shopify_fulfillment_create' and s.picking_id = ${picking}
    order by j.created_at desc limit 1`)[0]

describe('Versandmeldung an Shopify', () => {
  const v: Record<string, string> = {}

  before(async () => {
    v.keycaps = await artikel('VM-KEYCAPS', 59432)
    v.tester = await artikel('VM-TESTER', 59608)
    v.anders = await artikel('VM-ANDERS', 70001)
    v.beigabe = await artikel('VM-STICKER', null)
  })

  test('#45270: Shop-Position ohne Artikelnummer — über die Verknüpfung wird alles gemeldet', async () => {
    const l = await lieferung([v.keycaps, v.tester])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-keycaps', remainingQuantity: 1, lineItem: { id: 'l1', sku: null, title: 'Meinungsmache Keycaps', variant: { id: shopVariante(59432) } } },
      { id: 'li-tester', remainingQuantity: 1, lineItem: { id: 'l2', sku: 'VM-TESTER', title: 'Switch Tester', variant: { id: shopVariante(59608) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()

    const j = await job(l.picking)
    assert.equal(j.status, 'done')
    assert.match(j.last_result ?? '', /^Fulfillment in Shopify angelegt \(1\), Kunde wurde benachrichtigt$/)
    const gemeldet = fakeFulfillments(l.orderGid)
    assert.equal(gemeldet.length, 1)
    assert.deepEqual(
      gemeldet[0].fulfillmentLineItems.nodes.map((n) => [n.lineItem.id, n.quantity]).sort(),
      [['l1', 1], ['l2', 1]],
      'beide Positionen sind im Shop erfüllt — auch die ohne Artikelnummer',
    )
    // Alles Offene gedeckt → ohne Positionsliste gemeldet.
    const eingabe = fakeLetzterAufruf('fulfillmentCreate') as { fulfillment: { lineItemsByFulfillmentOrder: { fulfillmentOrderLineItems?: unknown }[] } }
    assert.equal(eingabe.fulfillment.lineItemsByFulfillmentOrder[0].fulfillmentOrderLineItems, undefined)
  })

  test('nur der Artikel ohne Artikelnummer im Paket: er wird gemeldet (vorher: gar nichts, keine Versandmail)', async () => {
    const l = await lieferung([v.keycaps])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-keycaps', remainingQuantity: 1, lineItem: { id: 'l1', sku: null, title: 'Meinungsmache Keycaps', variant: { id: shopVariante(59432) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()
    assert.match((await job(l.picking)).last_result ?? '', /Fulfillment in Shopify angelegt/)
    assert.equal(fakeFulfillments(l.orderGid).length, 1)
  })

  test('verknüpfter Artikel ohne passende Shop-Position: Teilmeldung, Job scheitert und meldet sich — die Wiederholung reicht den Rest nach', async () => {
    // Geliefert sind „Tester" und „Anders"; der Shop führt zur zweiten Position eine andere Variante.
    const l = await lieferung([v.tester, v.anders])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-tester', remainingQuantity: 1, lineItem: { id: 'l1', sku: 'VM-TESTER', title: 'Switch Tester', variant: { id: shopVariante(59608) } } },
      { id: 'li-fremd', remainingQuantity: 1, lineItem: { id: 'l2', sku: null, title: 'Unbekannt', variant: { id: shopVariante(99999) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()

    let j = await job(l.picking)
    assert.equal(j.status, 'pending', 'der Job gilt nicht als erledigt — er versucht es erneut')
    assert.match(j.last_error ?? '', /Nur teilweise gemeldet — im Shop nicht zuzuordnen: 1 × VM-ANDERS/)
    assert.deepEqual(fakeFulfillments(l.orderGid).map((f) => f.fulfillmentLineItems.nodes.map((n) => n.lineItem.id)), [['l1']])
    const [{ n, text }] = await h.sql<{ n: number; text: string | null }[]>`
      select count(*)::int as n, max(text) as text from benachrichtigungen where schluessel like 'versand-ohne-zuordnung:%'`
    assert.equal(n, 1, 'Meldung eingereiht')
    assert.match(text ?? '', /im Shop nicht zuzuordnen — 1 × VM-ANDERS/)

    // Wiederholung ohne Korrektur: nichts doppelt, keine zweite Tracking-Mail.
    const vorher = { anlegen: fakeAufrufZahl('fulfillmentCreate'), tracking: fakeAufrufZahl('fulfillmentTrackingInfoUpdate') }
    await jobsLaufen()
    assert.equal(fakeAufrufZahl('fulfillmentCreate'), vorher.anlegen, 'kein zweites Fulfillment für schon Gemeldetes')
    assert.equal(fakeAufrufZahl('fulfillmentTrackingInfoUpdate'), vorher.tracking, 'unveränderte Sendungsnummer wird nicht erneut gesendet')
    assert.equal(fakeFulfillments(l.orderGid).length, 1)

    // Verknüpfung berichtigt → die Wiederholung meldet genau den fehlenden Rest.
    await h.sql`update product_variants set shopify_variant_id = ${shopVariante(99999)} where id = ${v.anders}`
    await jobsLaufen()
    j = await job(l.picking)
    assert.equal(j.status, 'done')
    assert.match(j.last_result ?? '', /^Rest in Shopify nachgemeldet \(1\), Kunde wurde benachrichtigt$/)
    assert.deepEqual(fakeFulfillments(l.orderGid).map((f) => f.fulfillmentLineItems.nodes.map((n) => n.lineItem.id)), [['l1'], ['l2']])
    const eingabe = fakeLetzterAufruf('fulfillmentCreate') as { fulfillment: { lineItemsByFulfillmentOrder: { fulfillmentOrderLineItems?: unknown }[] } }
    assert.deepEqual(eingabe.fulfillment.lineItemsByFulfillmentOrder[0].fulfillmentOrderLineItems, [{ id: 'li-fremd', quantity: 1 }])
    await h.sql`update product_variants set shopify_variant_id = ${shopVariante(70001)} where id = ${v.anders}`
  })

  test('eine reine KRNL-Beigabe ohne Shop-Verknüpfung ist kein Fehler — der Rest wird gemeldet', async () => {
    const l = await lieferung([v.tester, v.beigabe])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-tester', remainingQuantity: 1, lineItem: { id: 'l1', sku: 'VM-TESTER', title: 'Switch Tester', variant: { id: shopVariante(59608) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()
    const j = await job(l.picking)
    assert.equal(j.status, 'done')
    assert.match(j.last_result ?? '', /Fulfillment in Shopify angelegt \(1\).* — ohne Shop-Verknüpfung, nicht gemeldet: 1 × VM-STICKER$/)
  })

  test('nur eine KRNL-Beigabe im Paket, im Shop ist anderes offen: nichts zu melden ist richtig — kein Fehler', async () => {
    const l = await lieferung([v.beigabe])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-tester', remainingQuantity: 1, lineItem: { id: 'l1', sku: 'VM-TESTER', title: 'Switch Tester', variant: { id: shopVariante(59608) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()
    const j = await job(l.picking)
    assert.equal(j.status, 'done')
    assert.equal(j.last_result, 'Nichts zu melden — ohne Shop-Verknüpfung, nicht gemeldet: 1 × VM-STICKER')
    assert.equal(fakeFulfillments(l.orderGid).length, 0)
    const [{ n }] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from benachrichtigungen
      where schluessel = ${`versand-nichts-gemeldet:${(await h.sql<{ id: string }[]>`select id from shipments where picking_id = ${l.picking}`)[0].id}`}`
    assert.equal(n, 0, 'keine Meldung')
  })

  test('2026-12-03: im Shop offen, verknüpfter Artikel geliefert, aber nichts gemeldet — der Job scheitert laut statt „erledigt"', async () => {
    // Die Position des gelieferten Testers ist im Shop schon ohne offene Menge,
    // offen ist nur eine andere — gemeldet wird also nichts. Früher: „erledigt"
    // mit „Keine passenden Positionen zum Fulfillment gefunden", niemand sah es.
    const l = await lieferung([v.tester])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-tester', remainingQuantity: 0, lineItem: { id: 'l1', sku: 'VM-TESTER', title: 'Switch Tester', variant: { id: shopVariante(59608) } } },
      { id: 'li-keycaps', remainingQuantity: 1, lineItem: { id: 'l2', sku: null, title: 'Meinungsmache Keycaps', variant: { id: shopVariante(59432) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()

    const j = await job(l.picking)
    assert.equal(j.status, 'pending', 'nicht erledigt — der Job versucht es erneut und steht im Monitor')
    assert.match(j.last_error ?? '', /^Nichts im Shop gemeldet, obwohl dort Positionen offen sind — im Shop ohne offene Menge: 1 × VM-TESTER/)
    assert.equal(fakeFulfillments(l.orderGid).length, 0)
    const [s] = await h.sql<{ id: string; fid: string | null }[]>`select id, shopify_fulfillment_id as fid from shipments where picking_id = ${l.picking}`
    assert.equal(s.fid, null)
    const meldung = async () =>
      h.sql<{ text: string }[]>`select text from benachrichtigungen where schluessel = ${`versand-nichts-gemeldet:${s.id}`}`
    const [m] = await meldung()
    assert.match(m.text, /^📦 Sendung \S+ \(#88\d+\): nichts im Shop gemeldet, obwohl dort Positionen offen sind — im Shop ohne offene Menge: 1 × VM-TESTER\./)
    assert.match(m.text, /Der Kunde bekommt keine Versandmail\./)

    // Die Wiederholung meldet sich nicht noch einmal.
    await jobsLaufen()
    assert.equal((await job(l.picking)).status, 'pending')
    assert.equal((await meldung()).length, 1)
  })

  test('von Hand aufgelöster Klärfall: die Zuordnung der Bestellung verbindet', async () => {
    const l = await lieferung([v.beigabe])
    // Eigene Shop-Position ohne Variante und Artikelnummer, als Klärfall auf den Artikel gelegt.
    await h.sql`
      insert into shopify_unmatched_lines (shopify_order_id, order_name, sku, title, variant_gid, qty, resolved_at, resolved_variant)
      values (${l.orderGid}, '#klaerfall', null, 'Sticker-Set (eigene Position)', null, 1, now(), ${v.beigabe})`
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-eigen', remainingQuantity: 1, lineItem: { id: 'l1', sku: null, title: 'Sticker-Set (eigene Position)', variant: null } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()
    assert.match((await job(l.picking)).last_result ?? '', /^Fulfillment in Shopify angelegt \(1\), Kunde wurde benachrichtigt$/)
    assert.equal(fakeFulfillments(l.orderGid).length, 1)
  })

  test('im Shop von Hand schon erfüllt: nichts zu melden, kein Fehler', async () => {
    const l = await lieferung([v.tester])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-tester', remainingQuantity: 0, lineItem: { id: 'l1', sku: 'VM-TESTER', title: 'Switch Tester', variant: { id: shopVariante(59608) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()
    const j = await job(l.picking)
    assert.equal(j.status, 'done')
    assert.match(j.last_result ?? '', /keine offenen Fulfillments/)
    assert.equal(fakeFulfillments(l.orderGid).length, 0)
  })
})

/**
 * Versand-Wächter (0155): die unabhängige Gegenprobe. Sie verlässt sich
 * nicht auf das Ergebnis des Meldejobs — am 2026-12-01 hatten sich sieben
 * Meldungen als „erledigt" abgemeldet, ohne etwas gemeldet zu haben.
 */
describe('Versand-Wächter: versendet in KRNL, im Shop gegengeprüft', () => {
  let tester: string

  before(async () => {
    tester = (await h.sql<{ id: string }[]>`select id from product_variants where sku = 'VM-TESTER'`)[0].id
    // Alles Bisherige gilt als geprüft — die Tests hier zählen nur ihre eigenen Sendungen.
    await h.sql`update shipments set shop_meldung_geprueft_at = now()`
  })

  /** Versendet eine Bestellung; `vorMinuten` schiebt Ausbuchen und Label in die Vergangenheit. */
  async function versendet(shopStatus: string, vorMinuten = 20) {
    const l = await lieferung([tester])
    fakePositionenHinterlegen(l.orderGid, [
      { id: 'li-tester', remainingQuantity: 1, lineItem: { id: 'l1', sku: 'VM-TESTER', title: 'Switch Tester', variant: { id: shopVariante(59608) } } },
    ])
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.picking }, ADMIN)
    await jobsLaufen()
    fakeOrderHinterlegen({ id: l.orderGid, displayFulfillmentStatus: shopStatus } as never)
    await h.sql`update stock_pickings set date_done = now() - make_interval(mins => ${vorMinuten}) where id = ${l.picking}`
    await h.sql`update shipments set created_at = now() - make_interval(mins => ${vorMinuten}) where picking_id = ${l.picking}`
    return l
  }
  const pruefen = async () => (await import('../../src/modules/integrationen/versand-waechter.ts')).versandMeldungenPruefen()
  const sendung = async (picking: string) =>
    (await h.sql<{ id: string; geprueft: boolean; fid: string | null }[]>`
      select id, shop_meldung_geprueft_at is not null as geprueft, shopify_fulfillment_id as fid from shipments where picking_id = ${picking}`)[0]
  const meldungen = async (shipmentId: string) =>
    h.sql<{ text: string }[]>`select text from benachrichtigungen where schluessel = ${`versand-ungemeldet:${shipmentId}`}`

  test('gemeldet und der Shop zeigt „versendet": abgehakt, keine Meldung', async () => {
    const l = await versendet('FULFILLED')
    assert.deepEqual(await pruefen(), { geprueft: 1, gemeldet: 0, fehler: 0 })
    const s = await sendung(l.picking)
    assert.equal(s.geprueft, true)
    assert.equal((await meldungen(s.id)).length, 0)
    // Jede Sendung genau einmal.
    assert.deepEqual(await pruefen(), { geprueft: 0, gemeldet: 0, fehler: 0 })
  })

  test('der Fall vom 2026-12-01: Meldung „erledigt", aber nichts im Shop — der Wächter meldet sich', async () => {
    const l = await versendet('UNFULFILLED')
    // So stand es in Produktion: Job erledigt, keine Fulfillment-Kennung an der Sendung.
    await h.sql`update shipments set shopify_fulfillment_id = null where picking_id = ${l.picking}`
    await h.sql`
      update integration_jobs set last_result = 'Keine passenden Positionen zum Fulfillment gefunden'
      where kind = 'shopify_fulfillment_create' and payload ->> 'shipment_id' = (select id::text from shipments where picking_id = ${l.picking})`
    assert.deepEqual(await pruefen(), { geprueft: 1, gemeldet: 1, fehler: 0 })
    const s = await sendung(l.picking)
    const [m] = await meldungen(s.id)
    assert.match(m.text, /^🚨 Versendet, aber nicht im Shop gemeldet: #88/)
    assert.match(m.text, /Shopify zeigt „nicht versendet"\. Der Kunde hat keine Versandmail bekommen\./)
    assert.match(m.text, /Stand der Meldung: Keine passenden Positionen zum Fulfillment gefunden/)
    // Nur einmal — auch wenn der Zustand bleibt.
    assert.deepEqual(await pruefen(), { geprueft: 0, gemeldet: 0, fehler: 0 })
    assert.equal((await meldungen(s.id)).length, 1)
  })

  test('gemeldet, Auftrag in KRNL komplett geliefert, Shop nur teilweise: Meldung „unvollständig"', async () => {
    const l = await versendet('PARTIALLY_FULFILLED')
    assert.deepEqual(await pruefen(), { geprueft: 1, gemeldet: 1, fehler: 0 })
    const [m] = await meldungen((await sendung(l.picking)).id)
    assert.match(m.text, /^🚨 Versand im Shop unvollständig: #88\d+ ist in KRNL komplett versendet/)
    assert.match(m.text, /„nur teilweise versendet"/)
  })

  test('zu frisch, storniert, Shop nicht erreichbar, Probelauf: es wird nichts abgehakt und nichts gemeldet', async () => {
    const frisch = await versendet('UNFULFILLED', 5)
    assert.deepEqual(await pruefen(), { geprueft: 0, gemeldet: 0, fehler: 0 }, 'unter 15 Minuten wartet der Wächter')

    // Shop antwortet nicht: nicht abhaken — der nächste Lauf prüft wieder.
    await h.sql`update stock_pickings set date_done = now() - interval '20 minutes' where id = ${frisch.picking}`
    await h.sql`update shipments set created_at = now() - interval '20 minutes' where picking_id = ${frisch.picking}`
    fakeHaltSetzen(frisch.orderGid, null)
    assert.deepEqual(await pruefen(), { geprueft: 0, gemeldet: 0, fehler: 1 })
    assert.equal((await sendung(frisch.picking)).geprueft, false)

    // Probelauf: es wird nichts gemeldet, also auch nichts gegengeprüft.
    fakeHaltSetzen(frisch.orderGid, undefined)
    await aktionAusfuehrenGeprueft('einstellungen.shopify_modus_setzen', { parameter: { modus: 'probe' } }, ADMIN)
    assert.deepEqual(await pruefen(), { geprueft: 0, gemeldet: 0, fehler: 0 })
    await aktionAusfuehrenGeprueft('einstellungen.shopify_modus_setzen', { parameter: { modus: 'schreiben' } }, ADMIN)

    // Storniertes Label zählt nicht.
    await h.sql`update shipments set state = 'cancelled' where picking_id = ${frisch.picking}`
    assert.deepEqual(await pruefen(), { geprueft: 0, gemeldet: 0, fehler: 0 })
  })

  test('2026-12-03: drei Tage lang nie gegengeprüft — einmal gemeldet und abgehakt, nichts fällt still heraus', async () => {
    const pruefenSeit = async (seit: string) =>
      (await import('../../src/modules/integrationen/versand-waechter.ts')).versandMeldungenPruefen(5, { seit })
    const ungeprueft = async (shipmentId: string) =>
      h.sql<{ text: string }[]>`select text from benachrichtigungen where schluessel = ${`versand-ungeprueft:${shipmentId}`}`
    const TAG = 24 * 60

    // Der Shop antwortete nie (Zugriff verweigert) — inzwischen fünf Tage alt.
    const alt = await versendet('UNFULFILLED', 5 * TAG)
    fakeHaltSetzen(alt.orderGid, null)
    // Zu alt für die Nachmeldung (Altbestand) und noch im Fenster: beide bleiben unberührt.
    const uralt = await versendet('UNFULFILLED', 20 * TAG)
    const imFenster = await versendet('UNFULFILLED', 2 * TAG)
    fakeHaltSetzen(imFenster.orderGid, null)

    // Vor der Untergrenze angelegt (hier: heute als Untergrenze) — nicht gemeldet.
    assert.deepEqual(await pruefenSeit(new Date().toISOString().slice(0, 10)), { geprueft: 0, gemeldet: 0, fehler: 1 })
    assert.equal((await sendung(alt.picking)).geprueft, false)

    assert.deepEqual(await pruefenSeit('2026-01-01'), { geprueft: 0, gemeldet: 1, fehler: 1 })
    const s = await sendung(alt.picking)
    assert.equal(s.geprueft, true, 'abgehakt — genau einmal gemeldet')
    const [m] = await ungeprueft(s.id)
    assert.match(m.text, /^⚠️ Sendung \S+ \(Bestellung #88\d+, Lieferung \S+\) konnte 3 Tage lang nicht im Shop gegengeprüft werden — bitte in Shopify nachsehen/)
    assert.equal((await meldungen(s.id)).length, 0, 'keine „nicht gemeldet"-Meldung — der Wächter weiß es ja nicht')

    // Genau einmal.
    assert.deepEqual(await pruefenSeit('2026-01-01'), { geprueft: 0, gemeldet: 0, fehler: 1 })
    assert.equal((await ungeprueft(s.id)).length, 1)
    for (const l of [uralt, imFenster]) {
      const x = await sendung(l.picking)
      assert.equal(x.geprueft, false)
      assert.equal((await ungeprueft(x.id)).length, 0)
    }

    // Probelauf: auch die Nachmeldung ruht.
    await h.sql`update stock_pickings set date_done = now() - interval '5 days' where id = ${imFenster.picking}`
    await h.sql`update shipments set created_at = now() - interval '5 days' where picking_id = ${imFenster.picking}`
    await aktionAusfuehrenGeprueft('einstellungen.shopify_modus_setzen', { parameter: { modus: 'probe' } }, ADMIN)
    assert.deepEqual(await pruefenSeit('2026-01-01'), { geprueft: 0, gemeldet: 0, fehler: 0 })
    await aktionAusfuehrenGeprueft('einstellungen.shopify_modus_setzen', { parameter: { modus: 'schreiben' } }, ADMIN)
    fakeHaltSetzen(alt.orderGid, undefined)
    fakeHaltSetzen(imFenster.orderGid, undefined)
    await h.sql`update shipments set shop_meldung_geprueft_at = now() where picking_id in (${uralt.picking}, ${imFenster.picking})`
  })
})
