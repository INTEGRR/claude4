/**
 * Adresse klären bei Bestelleingang (0158, Entscheidungslog 2026-12-02):
 * Die Lieferadresse wird gleich nach dem Eingang geprüft — Packstation
 * vollständig? DHL validate=true —, ein Mangel hält den Auftrag an (fehlt in
 * „Versandbereit", kein Label), bis jemand bewusst freigibt. Die Firma der
 * Lieferadresse kommt aus Shopify mit und steht als zweite Namenszeile auf
 * dem Label; eine vollständige Packstation geht im DHL-Format „Locker" raus.
 * Durch den echten Import (Shopify-Fake), den Torwächter und den DHL-Fake.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { fakeOrderHinterlegen } from '../../src/modules/integrationen/shopify-fake.ts'
import { processPendingWebhooks } from '../../src/modules/integrationen/import.ts'
import { adressKlaerfaelle, adressenBeiEingangPruefen } from '../../src/modules/versand/adress-eingang.ts'
import { versandbereitMitVorschlag } from '../../src/modules/versand/regeln.ts'
import { empfaengerFuerDhl } from '../../src/modules/versand/dhl.ts'
import { packtischBelegLaden } from '../../src/modules/versand/packtisch-beleg.ts'
import { sammelVorrat } from '../../src/modules/versand/kommissionieren.ts'
import { packzettelDaten } from '../../src/modules/versand/packzettel-daten.ts'

const DATENBANK = 'erp_adresse_klaeren_check'
const ADMIN = { name: 'adressklaer-test', role: 'admin' as const }
let h: Harness
let nr = 0
let variantGid = ''

type Adresse = {
  name: string
  company?: string | null
  address1: string
  address2?: string | null
  zip: string
  city: string
}

async function eingang(nummer: number, a: Adresse): Promise<{ auftrag: string; picking: string }> {
  const gid = `gid://shopify/Order/${nummer}`
  const bestellung = {
    id: gid, name: `#${nummer}`, createdAt: '2026-12-02T10:00:00Z', updatedAt: '2026-12-02T10:00:00Z',
    email: `kunde${nummer}@example.com`, tags: [], displayFinancialStatus: 'PAID', displayFulfillmentStatus: 'UNFULFILLED',
    cancelledAt: null, taxesIncluded: true, paymentGatewayNames: ['shopify_payments'],
    customer: { id: `gid://shopify/Customer/${nummer}`, firstName: 'Kim', lastName: `Kunde ${nummer}`, defaultEmailAddress: { emailAddress: `kunde${nummer}@example.com` } },
    totalPriceSet: { shopMoney: { amount: '49.00', currencyCode: 'EUR' } },
    currentTotalPriceSet: { shopMoney: { amount: '49.00' } },
    shippingAddress: { company: null, address2: null, ...a, countryCodeV2: 'DE', phone: null },
    billingAddress: null,
    shippingLine: null,
    lineItems: {
      nodes: [{
        id: `gid://shopify/LineItem/${nummer}`, title: 'Adresstest Matte', variantTitle: null, sku: 'AK-MAT',
        quantity: 1, currentQuantity: 1, variant: { id: variantGid },
        originalUnitPriceSet: { shopMoney: { amount: '49.00' } },
        discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '49.00' } }, taxLines: [{ rate: 0.19 }],
      }],
    },
  }
  fakeOrderHinterlegen(bestellung)
  await h.sql`insert into shopify_webhook_events (webhook_id, topic, shopify_order_id, payload)
              values (${`ak-${++nr}`}, 'orders/create', ${gid}, '{}'::jsonb)`
  const r = await processPendingWebhooks(5)
  assert.equal(r.failed, 0)
  const [x] = await h.sql<{ auftrag: string; picking: string }[]>`
    select so.id as auftrag, p.id as picking from sales_orders so
    join stock_pickings p on p.origin_model = 'sales_order' and p.origin_id = so.id
    where so.shopify_order_id = ${gid}`
  return x
}

const stand = async (auftrag: string) =>
  (await h.sql<{ mangel: string | null; geprueft: boolean; firma: string | null }[]>`
    select adresse_mangel as mangel, adresse_geprueft_at is not null as geprueft, ship_company as firma
    from sales_orders where id = ${auftrag}`)[0]
const letzteAnfrage = async (art: 'address_validate' | 'label_create') =>
  (await h.sql<{ request: { consignee: { name: string; company?: string; packstation?: unknown; street: string } } }[]>`
    select request from api_transactions where kind = ${`fake:${art}`} order by created_at desc limit 1`)[0].request
const versandbereit = async () => (await versandbereitMitVorschlag()).map((r) => r.picking_id)
const imSammelvorrat = async () => (await sammelVorrat()).map((z) => z.pickingId)
const lieferNr = async (picking: string) =>
  (await h.sql<{ number: string }[]>`select number from stock_pickings where id = ${picking}`)[0].number

before(async () => {
  h = await harnessStart(DATENBANK)
  const r = await aktionAusfuehrenGeprueft('produkte.produkt_anlegen', {
    parameter: {
      name: 'Adresstest Matte', sku: 'AK-MAT', verkaufspreis: 41, einstandspreis: 12, gewicht_g: 300,
      verkaufbar: true, einkaufbar: true, route: 'kaufen', attribute: [],
    },
  }, ADMIN)
  const [pv] = await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${r.recordId!}`
  variantGid = 'gid://shopify/ProductVariant/8801'
  await h.sql`update product_variants set shopify_variant_id = ${variantGid} where id = ${pv.id}`
  const z = await aktionAusfuehrenGeprueft('lager.zaehlung_erfassen', { parameter: { variant_id: pv.id, counted_qty: 20 } }, ADMIN)
  await aktionAusfuehrenGeprueft('lager.zaehlung_buchen', { recordId: z.recordId }, ADMIN)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Adresse klären bei Bestelleingang', () => {
  test('normale Adresse mit Firma: geprüft, in Ordnung, Firma als zweite Namenszeile', async () => {
    const x = await eingang(9101, {
      name: 'Gunnar R', company: 'Behrens Feinwerktechnik GmbH', address1: 'Industriestraße 4', zip: '21423', city: 'Winsen',
    })
    assert.equal((await stand(x.auftrag)).firma, 'Behrens Feinwerktechnik GmbH', 'die Firma kommt aus Shopify mit')
    await adressenBeiEingangPruefen(50)
    assert.deepEqual(await stand(x.auftrag), { mangel: null, geprueft: true, firma: 'Behrens Feinwerktechnik GmbH' })
    assert.ok((await versandbereit()).includes(x.picking))
    assert.ok((await imSammelvorrat()).includes(x.picking))

    // Firma als eigene Zeile unter dem Namen — am Packtisch und auf dem Packzettel.
    const pack = await packtischBelegLaden(await lieferNr(x.picking))
    assert.ok(pack.ok, pack.ok ? '' : pack.error)
    assert.deepEqual(pack.doc.adresse.slice(0, 2), ['Gunnar R', 'Behrens Feinwerktechnik GmbH'])
    const [zettel] = await packzettelDaten([x.picking])
    assert.equal(zettel.kopf.ship_company, 'Behrens Feinwerktechnik GmbH')

    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: x.picking }, ADMIN)
    const c = (await letzteAnfrage('label_create')).consignee
    assert.equal(c.company, 'Behrens Feinwerktechnik GmbH')
    assert.equal(c.packstation, undefined)
  })

  test('Packstation im Firmenfeld, Postnummer im Zusatz: kein Mangel, Label im Format „Locker"', async () => {
    const x = await eingang(9102, {
      name: 'Michael K', company: 'Packstation 577', address1: 'Hönower Straße 76-80', address2: '38845503',
      zip: '12623', city: 'Berlin',
    })
    await adressenBeiEingangPruefen(50)
    assert.equal((await stand(x.auftrag)).mangel, null)
    // Die Eingangsprüfung schickt DHL schon die Packstation — geprüft wird, was gedruckt würde.
    assert.deepEqual((await letzteAnfrage('address_validate')).consignee.packstation, { nummer: 577, postnummer: '38845503' })

    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: x.picking }, ADMIN)
    const c = (await letzteAnfrage('label_create')).consignee
    assert.deepEqual(c.packstation, { nummer: 577, postnummer: '38845503' })
    assert.equal(c.company, undefined, '„Packstation 577" ist keine Firma')
  })

  test('DHL-Format: Locker ohne Straße, Hausadresse mit Firma als name2', () => {
    const basis = { name: 'Michael K', street: 'Hönower Straße', houseNumber: '76-80', addition: '38845503', zip: '12623', city: 'Berlin', country: 'DEU', email: 'm@example.com' }
    assert.deepEqual(empfaengerFuerDhl({ ...basis, packstation: { nummer: 577, postnummer: '38845503' } }), {
      name: 'Michael K', lockerID: 577, postNumber: '38845503', postalCode: '12623', city: 'Berlin', country: 'DEU',
    })
    const haus = empfaengerFuerDhl({ ...basis, company: 'Behrens Feinwerktechnik GmbH' })
    assert.equal(haus.name1, 'Michael K')
    assert.equal(haus.name2, 'Behrens Feinwerktechnik GmbH')
    assert.equal(haus.addressStreet, 'Hönower Straße')
    assert.equal(empfaengerFuerDhl({ ...basis, company: 'x'.repeat(80) }).name2, 'x'.repeat(50), 'DHL: höchstens 50 Zeichen')
  })

  test('Packstation ohne Postnummer: Mangel, angehalten, kein Label — bis zur Freigabe', async () => {
    const x = await eingang(9103, { name: 'Anna P', address1: 'DHL Packstation 231', zip: '10115', city: 'Berlin' })

    // Schon vor der Eingangsprüfung geht kein Label mit halber Packstation-Adresse hinaus.
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: x.picking }, ADMIN),
      /#9103: Adresse klären — Packstation 231 ohne Postnummer/,
    )
    // … und das Scanfeld lehnt sofort ab, nicht erst beim Label.
    const nummer = await lieferNr(x.picking)
    const vorPruefung = await packtischBelegLaden(nummer)
    assert.equal(vorPruefung.ok, false)
    assert.match(vorPruefung.ok ? '' : vorPruefung.error,
      /^#9103: Adresse klären — Packstation 231 ohne Postnummer.* Erst korrigieren oder unter Versand › „Adresse klären" freigeben\.$/)

    await adressenBeiEingangPruefen(50)
    const s = await stand(x.auftrag)
    assert.match(s.mangel ?? '', /Packstation 231 ohne Postnummer/)
    const [log] = await h.sql<{ kind: string; message: string }[]>`
      select kind, message from audit_log where model = 'sales_order' and record_id = ${x.auftrag}
      and message like 'Adresse klären%' order by id desc limit 1`
    assert.equal(log.kind, 'error')

    assert.ok(!(await versandbereit()).includes(x.picking), 'fehlt in „Versandbereit"')
    assert.ok(!(await imSammelvorrat()).includes(x.picking), 'fehlt beim Kommissionieren')
    const nachPruefung = await packtischBelegLaden(nummer)
    assert.equal(nachPruefung.ok ? 200 : nachPruefung.status, 409)
    const karte = await adressKlaerfaelle()
    const fall = karte.find((k) => k.id === x.auftrag)
    assert.ok(fall, 'steht in „Adresse klären"')
    assert.equal(fall.name, '#9103')
    assert.match(fall.adresse, /DHL Packstation 231/)
    assert.equal(await h.sql`select 1 from shipments where picking_id = ${x.picking}`.then((r) => r.length), 0)

    // Bewusst freigeben: der Auftrag geht mit der Adresse, wie sie ist.
    const f = await aktionAusfuehrenGeprueft('versand.adresse_freigeben', { recordId: x.auftrag }, ADMIN)
    assert.match(f.text ?? '', /#9103: zum Versand freigegeben/)
    assert.ok(!(await adressKlaerfaelle()).some((k) => k.id === x.auftrag))
    assert.ok((await versandbereit()).includes(x.picking))
    assert.ok((await imSammelvorrat()).includes(x.picking), 'nach Freigabe wieder kommissionierbar')
    const freigegeben = await packtischBelegLaden(nummer)
    assert.ok(freigegeben.ok, freigegeben.ok ? '' : freigegeben.error)
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.adresse_freigeben', { recordId: x.auftrag }, ADMIN),
      /bereits freigegeben/,
    )

    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: x.picking }, ADMIN)
    const c = (await letzteAnfrage('label_create')).consignee
    assert.equal(c.packstation, undefined, 'ohne Postnummer keine Packstation-Adressierung')
  })

  test('DHL lehnt die Adresse ab: Mangel mit der DHL-Begründung', async () => {
    const x = await eingang(9104, { name: 'Pia Z', address1: 'Hauptstraße 3', zip: '1011', city: 'Berlin' })
    await adressenBeiEingangPruefen(50)
    assert.match((await stand(x.auftrag)).mangel ?? '', /DHL beanstandet die Adresse: .*PLZ/)
    // Der gespeicherte DHL-Mangel hält auch Scanfeld und Kommissionieren an.
    const pack = await packtischBelegLaden(await lieferNr(x.picking))
    assert.match(pack.ok ? '' : pack.error, /^#9104: Adresse klären — DHL beanstandet/)
    assert.ok(!(await imSammelvorrat()).includes(x.picking))
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: x.picking }, ADMIN),
      /#9104: Adresse klären — DHL beanstandet/,
    )
  })

  test('jeder Auftrag wird genau einmal geprüft', async () => {
    const vorher = (await h.sql<{ n: number }[]>`
      select count(*)::int as n from api_transactions where kind = 'fake:address_validate'`)[0].n
    const r = await adressenBeiEingangPruefen(50)
    assert.equal(r.geprueft, 0)
    const nachher = (await h.sql<{ n: number }[]>`
      select count(*)::int as n from api_transactions where kind = 'fake:address_validate'`)[0].n
    assert.equal(nachher, vorher)
  })
})
