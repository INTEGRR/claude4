/**
 * Bestellung nach dem Druck geändert (Entscheidungslog 2026-11-29) — gegen
 * die echte Datenbank mit Shopify-Attrappe:
 *  - Änderung der Ausführung vor Fertigungsbeginn: alter Fertigungsauftrag
 *    storniert, neuer angelegt — der Scan des ALTEN Etiketts sagt „geändert,
 *    nicht bauen, stattdessen …", der Packtisch nennt den Grund, die
 *    Fertigung bekommt sofort Vermerk und Meldung;
 *  - Änderung NACH Fertigungsbeginn: der begonnene Auftrag bleibt, ist aber
 *    hinfällig — Scan gesperrt mit Hinweis, Fertigmeldung möglich mit Warnung,
 *    der Packtisch warnt vor der falsch gebauten Ausführung;
 *  - Storno: „storniert, nicht bauen";
 *  - nummerierte Auflage: eine geänderte Bestellung behält ihre Nummer, auch
 *    wenn gerade eine niedrigere frei ist; die frei gewordene Nummer eines
 *    Stornos geht an den nächsten Käufer;
 *  - Halt im Shop (Supportanfrage): die Fertigung erfährt es sofort, Scan,
 *    Start und Druck sind gesperrt, die Montage-Übersicht zählt es nicht mit;
 *    nach der Freigabe läuft alles wieder.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { fakeHaltSetzen, fakeOrderHinterlegen } from '../../src/modules/integrationen/shopify-fake.ts'
import { processPendingWebhooks } from '../../src/modules/integrationen/import.ts'
import { scanBelegLaden } from '../../src/modules/scanner-beleg.ts'
import { packtischBelegLaden } from '../../src/modules/versand/packtisch-beleg.ts'
import { fertigungHalt, fertigungHinfaellig, haltSatz, hinfaelligAus } from '../../src/modules/fertigung/bestellaenderung.ts'
import { montageStand } from '../../src/modules/fertigung/montage.ts'

const DATENBANK = 'erp_bestellaenderung_fertigung_check'
const ADMIN = { name: 'aenderungstest', role: 'admin' as const }
const RECHTE = { picking: true, mo: true, versand: true }
let h: Harness
let webhookNr = 0
let letzteMeldung = ''

const aktion = (name: string, recordId: string | undefined, parameter: Record<string, unknown> = {}) =>
  aktionAusfuehrenGeprueft(name, { recordId, parameter }, ADMIN)

const gid = (nr: number) => `gid://shopify/Order/${nr}`

function shopOrder(nr: number, zeilen: { sku: string; qty: number; current?: number }[], extra: Record<string, unknown> = {}) {
  return {
    id: gid(nr), name: `#${nr}`, createdAt: `2026-11-29T10:00:${String(nr % 60).padStart(2, '0')}Z`, updatedAt: '2026-11-29T10:05:00Z',
    email: 'kunde@example.com', tags: [], displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED',
    cancelledAt: null, taxesIncluded: true, paymentGatewayNames: ['shopify_payments'],
    customer: { id: 'gid://shopify/Customer/1', firstName: 'Kim', lastName: 'Käufer', defaultEmailAddress: { emailAddress: 'kunde@example.com' } },
    totalPriceSet: { shopMoney: { amount: '0.00', currencyCode: 'EUR' } },
    shippingAddress: { name: 'Kim Käufer', address1: 'Teststraße 1', address2: null, zip: '32457', city: 'Porta Westfalica', countryCodeV2: 'DE', phone: null },
    billingAddress: { name: 'Kim Käufer', company: null, address1: 'Teststraße 1', address2: null, zip: '32457', city: 'Porta Westfalica', countryCodeV2: 'DE' },
    shippingLine: { discountedPriceSet: { shopMoney: { amount: '0.00' } }, taxLines: [{ rate: 0.19 }] },
    lineItems: {
      nodes: zeilen.map((z, i) => ({
        id: `gid://shopify/LineItem/${nr}-${i}`, title: `NATIVE 1800 ${z.sku}`, variantTitle: null, sku: z.sku,
        quantity: z.qty, currentQuantity: z.current ?? z.qty, variant: null,
        originalUnitPriceSet: { shopMoney: { amount: '449.00' } },
        discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '449.00' } }, taxLines: [{ rate: 0.19 }],
      })),
    },
    ...extra,
  }
}

async function webhook(nr: number, topic = 'orders/updated'): Promise<void> {
  await h.sql`insert into shopify_webhook_events (webhook_id, topic, shopify_order_id, payload)
              values (${`ae-${++webhookNr}`}, ${topic}, ${gid(nr)}, '{}'::jsonb)`
  const r = await processPendingWebhooks(5)
  const [ev] = await h.sql<{ error: string | null }[]>`select error from shopify_webhook_events where webhook_id = ${`ae-${webhookNr}`}`
  assert.equal(r.failed, 0, `Webhook ohne Fehler: ${ev.error ?? ''}`)
  letzteMeldung = ev.error ?? ''
}

/** Bestellung mit einer Tastatur der genannten Ausführung anlegen. */
async function bestellen(nr: number, sku: string): Promise<void> {
  fakeOrderHinterlegen(shopOrder(nr, [{ sku, qty: 1 }]) as never)
  await webhook(nr, 'orders/create')
}

/** Im Shop die Ausführung tauschen: alte Zeile auf 0, neue Zeile dazu. */
async function ausfuehrungAendern(nr: number, alt: string, neu: string): Promise<void> {
  fakeOrderHinterlegen(shopOrder(nr, [{ sku: alt, qty: 1, current: 0 }, { sku: neu, qty: 1 }]) as never)
  await webhook(nr)
}

const auftragId = async (nr: number) =>
  (await h.sql<{ id: string }[]>`select id from sales_orders where shopify_order_id = ${gid(nr)}`)[0].id

const fertigung = async (nr: number) =>
  h.sql<{ id: string; number: string; sku: string; state: string }[]>`
    select mo.id, mo.number, pv.sku, mo.state::text as state
    from manufacturing_orders mo join product_variants pv on pv.id = mo.variant_id
    where mo.sales_order_id = ${await auftragId(nr)} order by mo.created_at, mo.number`

const lieferung = async (nr: number) =>
  (await h.sql<{ number: string }[]>`
    select number from stock_pickings where origin_model = 'sales_order' and origin_id = ${await auftragId(nr)} and state <> 'cancel'
    order by created_at limit 1`)[0].number

/** Nummern der Auflage je Bestellung — sofort vergeben (ohne Ruhezeit). */
async function nummern(): Promise<Record<string, number[]>> {
  await h.sql`select * from auflage_nummern_vergeben(interval '0 seconds')`
  const rows = await h.sql<{ shop: string; nummer: number }[]>`
    select so.shopify_order_name as shop, n.nummer
    from auflage_nummern n join sales_order_lines sol on sol.id = n.sales_order_line_id
    join sales_orders so on so.id = sol.order_id order by n.nummer`
  const je: Record<string, number[]> = {}
  for (const r of rows) (je[r.shop] ??= []).push(Number(r.nummer))
  return je
}

const meldungFuer = async (moId: string) =>
  (await h.sql<{ text: string }[]>`select text from benachrichtigungen where schluessel = ${`fertigung-hinfaellig:${moId}`}`)[0]?.text ?? null

before(async () => {
  h = await harnessStart(DATENBANK)
  const sql = h.sql
  await aktion('einstellungen.shopify_modus_setzen', undefined, { modus: 'schreiben' })
  const artikel = async (name: string, sku: string, opts: { route?: 'kaufen' | 'fertigen'; mto?: boolean; bestand?: number; verkaufbar?: boolean }) => {
    const r = await aktion('produkte.produkt_anlegen', undefined, {
      name, sku, verkaufspreis: 0, einstandspreis: 10, gewicht_g: 500,
      verkaufbar: opts.verkaufbar ?? true, einkaufbar: opts.route !== 'fertigen', route: opts.route ?? 'kaufen', attribute: [],
    })
    const [pv] = await sql<{ id: string }[]>`select id from product_variants where template_id = ${r.recordId!}`
    if (opts.mto) await sql`update product_templates set route_mto = true where id = ${r.recordId!}`
    if (opts.bestand) {
      const z = await aktion('lager.zaehlung_erfassen', undefined, { variant_id: pv.id, counted_qty: opts.bestand })
      await aktion('lager.zaehlung_buchen', z.recordId)
    }
    return { id: pv.id, template: r.recordId! }
  }
  const gehaeuse = await artikel('Case Blue', 'CS-BLU', { bestand: 50, verkaufbar: false })
  const fr4 = await artikel('Plate FR4', 'MP-FR4', { bestand: 50, verkaufbar: false })
  const pc = await artikel('Plate PC', 'MP-PC', { bestand: 50, verkaufbar: false })
  const kbF = await artikel('Founders FR4', 'KB-FR4', { route: 'fertigen', mto: true })
  const kbP = await artikel('Founders PC', 'KB-PC', { route: 'fertigen', mto: true })
  for (const [kb, plate] of [[kbF, fr4], [kbP, pc]] as const) {
    const bom = await aktion('fertigung.stueckliste_anlegen', undefined, { template_id: kb.template, qty: 1 })
    await aktion('fertigung.stueckliste_position_hinzufuegen', bom.recordId, { component_variant_id: gehaeuse.id, qty: 1, issue_method: 'backflush', ptav_ids: [] })
    await aktion('fertigung.stueckliste_position_hinzufuegen', bom.recordId, { component_variant_id: plate.id, qty: 1, issue_method: 'backflush', ptav_ids: [] })
  }
  // Beide Ausführungen gehören zur selben nummerierten Auflage (wie HE/MX Founders).
  const [auflage] = await sql<{ id: string }[]>`insert into auflagen (name, von, bis) values ('Test Founders', 1, 9) returning id`
  await sql`update product_templates set auflage_id = ${auflage.id} where id = any(${[kbF.template, kbP.template]}::uuid[])`
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Bestellung nach dem Druck geändert', () => {
  test('ohne Änderung: das Etikett scannt wie immer, nichts ist hinfällig', async () => {
    await bestellen(7001, 'KB-FR4')
    await bestellen(7002, 'KB-FR4')
    await bestellen(7003, 'KB-FR4')
    const [mo] = await fertigung(7001)
    assert.equal(mo.state, 'confirmed')
    assert.equal(await fertigungHinfaellig(mo.id), null)
    const scan = await scanBelegLaden(mo.number, RECHTE)
    assert.equal(scan.ok, true, 'ein unverändertes Etikett öffnet den Fertigungsauftrag')
    assert.deepEqual(await nummern(), { '#7001': [1], '#7002': [2], '#7003': [3] })
  })

  test('Ausführung geändert vor Fertigungsbeginn: altes Etikett sagt „nicht bauen, stattdessen …"', async () => {
    const [alt] = await fertigung(7001)
    await ausfuehrungAendern(7001, 'KB-FR4', 'KB-PC')
    assert.match(letzteMeldung, /Bestellung im Shop geändert/)
    assert.match(letzteMeldung, new RegExp(`ACHTUNG Fertigung: ${alt.number} hinfällig`))

    const mos = await fertigung(7001)
    assert.deepEqual(mos.map((m) => [m.sku, m.state]), [['KB-FR4', 'cancel'], ['KB-PC', 'confirmed']])
    const neu = mos[1]

    const hin = await fertigungHinfaellig(alt.id)
    assert.equal(hin?.grund, 'geaendert')
    assert.deepEqual(hin?.stattdessen.map((s) => s.number), [neu.number])
    assert.equal(await fertigungHinfaellig(neu.id), null, 'der neue Auftrag ist der richtige')

    // Scan des ALTEN Etiketts (Barcode FERTIGUNG): klare Ansage statt „bereits abgeschlossen".
    const scan = await scanBelegLaden(alt.number, RECHTE)
    assert.equal(scan.ok, false)
    if (!scan.ok) {
      assert.equal(scan.status, 409)
      assert.match(scan.error, /Bestellung #7001 wurde geändert/)
      assert.match(scan.error, /NICHT bauen/)
      assert.match(scan.error, new RegExp(`Stattdessen: ${neu.number}`))
    }
    assert.equal((await scanBelegLaden(neu.number, RECHTE)).ok, true)

    // Scan des Barcodes VERSAND: gesperrt, und der Grund steht dabei.
    const pack = await packtischBelegLaden(await lieferung(7001))
    assert.equal(pack.ok, false)
    if (!pack.ok) {
      assert.match(pack.error, new RegExp(`wartet auf die Fertigung: ${neu.number}`))
      assert.match(pack.error, /Bestellung wurde geändert/)
      assert.match(pack.error, new RegExp(alt.number))
    }

    // Sofort bei der Änderung: Meldung ans Team und Vermerk am alten Auftrag.
    assert.match((await meldungFuer(alt.id)) ?? '', /nach Fertigungsfreigabe geändert/)
    const [vermerk] = await h.sql<{ message: string }[]>`
      select message from audit_log where model = 'manufacturing_order' and record_id = ${alt.id} and kind = 'note'
      order by created_at desc limit 1`
    assert.match(vermerk.message, /ist hinfällig, NICHT bauen/)
  })

  test('nummerierte Auflage: die geänderte Bestellung behält ihre Nummer', async () => {
    // Ohne den Vergabe-Lauf abzuwarten: die Nummer ist mit der Änderung gewandert.
    const [vorLauf] = await h.sql<{ nummer: number }[]>`
      select n.nummer from auflage_nummern n join sales_order_lines sol on sol.id = n.sales_order_line_id
      where sol.order_id = ${await auftragId(7001)}`
    assert.equal(Number(vorLauf?.nummer), 1, 'Nr. 1 hängt sofort an der neuen Zeile')
    assert.deepEqual(await nummern(), { '#7001': [1], '#7002': [2], '#7003': [3] })
  })

  test('Storno: „storniert, nicht bauen" — und die Nummer wird frei', async () => {
    const [mo] = await fertigung(7002)
    fakeOrderHinterlegen(shopOrder(7002, [{ sku: 'KB-FR4', qty: 1 }], { cancelledAt: '2026-11-29T11:00:00Z', displayFinancialStatus: 'REFUNDED' }) as never)
    await webhook(7002, 'orders/cancelled')
    assert.equal((await fertigung(7002))[0].state, 'cancel')

    const scan = await scanBelegLaden(mo.number, RECHTE)
    assert.equal(scan.ok, false)
    if (!scan.ok) {
      assert.match(scan.error, /Bestellung #7002 wurde storniert/)
      assert.match(scan.error, /NICHT bauen/)
    }
    assert.match((await meldungFuer(mo.id)) ?? '', /Bestellung storniert/)
    assert.deepEqual(await nummern(), { '#7001': [1], '#7003': [3] }, 'Nr. 2 ist frei, alle anderen bleiben')
  })

  test('Änderung, während eine niedrigere Nummer frei ist: die Bestellung behält IHRE Nummer; die freie geht an den nächsten Käufer', async () => {
    await ausfuehrungAendern(7003, 'KB-FR4', 'KB-PC')
    assert.deepEqual(await nummern(), { '#7001': [1], '#7003': [3] }, '#7003 bleibt Nr. 3 und rutscht nicht auf die freie 2')
    await bestellen(7004, 'KB-PC')
    assert.deepEqual(await nummern(), { '#7001': [1], '#7004': [2], '#7003': [3] }, 'der nächste Käufer bekommt die 2')
  })

  test('Änderung NACH Fertigungsbeginn: Scan gesperrt, Fertigmeldung warnt, der Packtisch nennt die falsch gebaute Ausführung', async () => {
    await bestellen(7005, 'KB-FR4')
    const [alt] = await fertigung(7005)
    await aktion('fertigung.beginnen', alt.id)
    assert.equal((await fertigung(7005))[0].state, 'progress')

    await ausfuehrungAendern(7005, 'KB-FR4', 'KB-PC')
    const mos = await fertigung(7005)
    const neu = mos.find((m) => m.sku === 'KB-PC')!
    assert.ok(neu, 'für die neue Ausführung gibt es einen Fertigungsauftrag')
    assert.equal(mos.find((m) => m.id === alt.id)?.state, 'progress', 'der begonnene Auftrag bleibt bestehen')

    const hin = await fertigungHinfaellig(alt.id)
    assert.equal(hin?.grund, 'geaendert')
    assert.match((await meldungFuer(alt.id)) ?? '', /nach Fertigungsfreigabe geändert/)

    const scan = await scanBelegLaden(alt.number, RECHTE)
    assert.equal(scan.ok, false, 'das alte Etikett öffnet die Fertigmeldung nicht mehr')
    if (!scan.ok) assert.match(scan.error, new RegExp(`geändert.*NICHT bauen.*Stattdessen: ${neu.number}`))

    // Schon gebaut? Fertig melden geht am Auftrag weiter — mit deutlicher Warnung.
    const r = await aktion('fertigung.fertig_melden', alt.id, { mengen: {}, backorder: false })
    assert.match(r.text ?? '', /ACHTUNG: Bestellung #7005 wurde geändert/)
    assert.match(r.text ?? '', new RegExp(neu.number))

    // Versand: wartet auf die NEUE Ausführung und nennt die falsch gebaute.
    const gesperrt = await packtischBelegLaden(await lieferung(7005))
    assert.equal(gesperrt.ok, false)
    if (!gesperrt.ok) {
      assert.match(gesperrt.error, new RegExp(`wartet auf die Fertigung: ${neu.number}`))
      assert.match(gesperrt.error, new RegExp(`hinfällig: ${alt.number}`))
    }

    // Richtige Ausführung gebaut: der Packtisch öffnet — mit Hinweis, die Ausführung zu prüfen.
    await aktion('fertigung.fertig_melden', neu.id, { mengen: {}, backorder: false })
    const offen = await packtischBelegLaden(await lieferung(7005))
    assert.equal(offen.ok, true, offen.ok ? '' : offen.error)
    if (offen.ok) {
      assert.match(offen.doc.packhinweis ?? '', /Bestellung wurde geändert — Ausführung prüfen/)
      assert.match(offen.doc.packhinweis ?? '', new RegExp(alt.number))
      assert.deepEqual(offen.doc.lines.map((l) => l.sku), ['KB-PC'])
    }
  })

  test('die Regel selbst: von Hand stornierte Aufträge ohne Ersatz sind nicht „geändert"', () => {
    const basis = { id: 'x', number: 'MO/1', produkt: 'P', auftrag: '#1', offene: null }
    assert.equal(hinfaelligAus({ ...basis, state: 'cancel', so_state: 'sale', bestellt: 1 }), null)
    assert.equal(hinfaelligAus({ ...basis, state: 'confirmed', so_state: 'sale', bestellt: 1 }), null)
    assert.equal(hinfaelligAus({ ...basis, state: 'done', so_state: 'sale', bestellt: 0 }), null)
    assert.equal(hinfaelligAus({ ...basis, state: 'confirmed', so_state: 'sale', bestellt: 0 })?.grund, 'geaendert')
    assert.equal(hinfaelligAus({ ...basis, state: 'progress', so_state: 'cancel', bestellt: 1 })?.grund, 'storniert')
    assert.equal(
      hinfaelligAus({ ...basis, state: 'cancel', so_state: 'sale', bestellt: 1, offene: [{ id: 'y', number: 'MO/2', produkt: 'P' }] })?.grund,
      'geaendert',
    )
  })
})

describe('Halt im Shop erreicht die Fertigung', () => {
  const anhalten = async (nr: number, notiz: string | null) => {
    fakeHaltSetzen(gid(nr), notiz === null ? undefined : [{ reason: 'OTHER', reasonNotes: notiz }])
    fakeOrderHinterlegen(shopOrder(nr, [{ sku: 'KB-FR4', qty: 1 }], { displayFulfillmentStatus: notiz === null ? 'UNFULFILLED' : 'ON_HOLD' }) as never)
    await webhook(nr)
  }
  const haltMeldung = async (nr: number) =>
    (await h.sql<{ text: string }[]>`
      select text from benachrichtigungen where schluessel = ${`fertigung-halt:${await auftragId(nr)}`}`)[0]?.text ?? null

  test('angehalten: Meldung sofort, Scan gesperrt, Start und Druck gesperrt, die Montage-Übersicht zählt es nicht mit', async () => {
    await bestellen(7010, 'KB-FR4')
    await bestellen(7011, 'KB-FR4')
    const [angehalten] = await fertigung(7010)
    const [frei] = await fertigung(7011)
    const vorher = await montageStand()

    await anhalten(7010, 'Kunde will andere Switches')
    assert.match(letzteMeldung, /in Shopify angehalten/)

    const halt = await fertigungHalt(angehalten.id)
    assert.equal(halt?.auftrag, '#7010')
    assert.match(haltSatz(halt!), /Bestellung #7010 ist in Shopify angehalten \(Sonstiges: Kunde will andere Switches\)/)
    assert.equal(await fertigungHalt(frei.id), null)

    // Sofort: Meldung ans Team und Vermerk am Fertigungsauftrag.
    assert.match((await haltMeldung(7010)) ?? '', /nicht bauen/)
    assert.match((await haltMeldung(7010)) ?? '', new RegExp(angehalten.number))
    const [vermerk] = await h.sql<{ message: string }[]>`
      select message from audit_log where model = 'manufacturing_order' and record_id = ${angehalten.id} and kind = 'note'
      order by created_at desc limit 1`
    assert.match(vermerk.message, /in Shopify angehalten.*NICHT bauen/)

    // Scan des Etiketts: gesperrt mit Grund.
    const scan = await scanBelegLaden(angehalten.number, RECHTE)
    assert.equal(scan.ok, false)
    if (!scan.ok) assert.match(scan.error, /in Shopify angehalten.*NICHT bauen, bis der Shop freigibt/)
    assert.equal((await scanBelegLaden(frei.number, RECHTE)).ok, true)

    // Start: einzeln abgewiesen, im Stapel übersprungen — der freie Auftrag startet.
    await assert.rejects(aktion('fertigung.beginnen', angehalten.id), /in Shopify angehalten/)
    const stapel = await aktion('fertigung.massenstart', undefined, { ids: [angehalten.id, frei.id] })
    assert.match(stapel.text ?? '', /1 Fertigungsauftrag gestartet/)
    assert.match(stapel.text ?? '', new RegExp(`${angehalten.number} \\(in Shopify angehalten\\)`))
    const stand = await fertigung(7010)
    assert.equal(stand[0].state, 'confirmed', 'der angehaltene Auftrag bleibt unangetastet')

    // Druck: Angehaltenes kommt nicht in die Werkstatt.
    await assert.rejects(aktion('fertigung.etikett_drucken', undefined, { ids: [angehalten.id] }), /Nichts gedruckt: .* in Shopify angehalten/)
    const druck = await aktion('fertigung.etikett_drucken', undefined, { ids: [angehalten.id, frei.id] })
    assert.match(druck.text ?? '', /^1 Fertigungsetikett/)
    assert.match(druck.text ?? '', new RegExp(`Nicht gedruckt \\(in Shopify angehalten\\): ${angehalten.number}`))
    await assert.rejects(aktion('fertigung.zettel_drucken', undefined, { ids: [angehalten.id] }), /Nichts gedruckt/)

    // Montage-Übersicht: ein Stück weniger zu bauen, dafür „1 angehalten".
    const nachher = await montageStand()
    assert.equal(nachher.gesamt, vorher.gesamt - 1)
    assert.equal(nachher.angehalten, vorher.angehalten + 1)
  })

  test('freigegeben: Meldung „weiterbauen", Scan und Start gehen wieder, die Übersicht zählt wieder mit', async () => {
    const [mo] = await fertigung(7010)
    const vorher = await montageStand()
    await anhalten(7010, null)
    assert.match(letzteMeldung, /Halt in Shopify aufgehoben/)
    assert.equal(await fertigungHalt(mo.id), null)
    assert.match((await haltMeldung(7010)) ?? '', /weiterbauen/)
    assert.equal((await scanBelegLaden(mo.number, RECHTE)).ok, true)
    const nachher = await montageStand()
    assert.equal(nachher.gesamt, vorher.gesamt + 1)
    assert.equal(nachher.angehalten, vorher.angehalten - 1)
    await aktion('fertigung.beginnen', mo.id)
    assert.equal((await fertigung(7010))[0].state, 'progress')
  })
})

