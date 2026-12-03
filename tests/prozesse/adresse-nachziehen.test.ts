/**
 * Lieferadresse aus Shopify nachziehen (Entscheidungslog 2026-12-03): Jede
 * Bestelländerung zieht die Adresse nach, solange für die Lieferung noch
 * kein Label existiert — nur echte Änderungen, nie mit Lücken, im Verlauf
 * alt → neu, danach neu geprüft.
 * Nach dem Label: nicht übernommen, einmal im Verlauf und als Hinweis im
 * Versand, bis „Erledigt". Einmaliges Nachholen aus gespeicherten Webhooks.
 * Durch den echten Import (Shopify-Fake), den Torwächter und den DHL-Fake.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { fakeOrderHinterlegen } from '../../src/modules/integrationen/shopify-fake.ts'
import { processPendingWebhooks } from '../../src/modules/integrationen/import.ts'
import { adressenAusWebhooksNachholen } from '../../src/modules/integrationen/adresse-nachziehen.ts'
import { adressAenderungenNachLabel, adressenBeiEingangPruefen } from '../../src/modules/versand/adress-eingang.ts'

const DATENBANK = 'erp_adresse_nachziehen_check'
const ADMIN = { name: 'adressnachzug-test', role: 'admin' as const }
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

/** Bestellung im Shop-Fake hinterlegen (neu oder geändert). `unbekannt`: Position ohne Produkt → Entwurf. */
function hinterlegen(nummer: number, a: Adresse, opts: { unbekannt?: boolean } = {}): string {
  const gid = `gid://shopify/Order/${nummer}`
  const bestellung = {
    id: gid, name: `#${nummer}`, createdAt: '2026-12-03T10:00:00Z', updatedAt: `2026-12-03T10:${String(nr % 60).padStart(2, '0')}:00Z`,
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
        id: `gid://shopify/LineItem/${nummer}`, title: 'Nachzug Matte', variantTitle: null,
        sku: opts.unbekannt ? 'AN-UNBEKANNT' : 'AN-MAT',
        quantity: 1, currentQuantity: 1, variant: { id: opts.unbekannt ? 'gid://shopify/ProductVariant/99999' : variantGid },
        originalUnitPriceSet: { shopMoney: { amount: '49.00' } },
        discountedUnitPriceAfterAllDiscountsSet: { shopMoney: { amount: '49.00' } }, taxLines: [{ rate: 0.19 }],
      }],
    },
  }
  fakeOrderHinterlegen(bestellung)
  return gid
}

/** Ein Webhook-Ereignis einstellen und verarbeiten — wie der Cron. */
async function ereignis(gid: string, topic = 'orders/updated'): Promise<void> {
  await h.sql`insert into shopify_webhook_events (webhook_id, topic, shopify_order_id, payload)
              values (${`an-${++nr}`}, ${topic}, ${gid}, '{}'::jsonb)`
  const r = await processPendingWebhooks(5)
  assert.equal(r.failed, 0)
}

async function eingang(nummer: number, a: Adresse, opts: { unbekannt?: boolean } = {}) {
  const gid = hinterlegen(nummer, a, opts)
  await ereignis(gid, 'orders/create')
  const [x] = await h.sql<{ auftrag: string; picking: string | null; state: string }[]>`
    select so.id as auftrag, so.state::text as state,
           (select p.id from stock_pickings p where p.origin_model = 'sales_order' and p.origin_id = so.id limit 1) as picking
    from sales_orders so where so.shopify_order_id = ${gid}`
  return { ...x, gid }
}

type Stand = {
  ship_name: string | null
  ship_company: string | null
  ship_street: string | null
  ship_house_number: string | null
  ship_zip: string | null
  ship_city: string | null
  adresse_mangel: string | null
  geprueft: boolean
  freigegeben: boolean
  adresse_nach_label: string | null
}
const stand = async (auftrag: string): Promise<Stand> =>
  (await h.sql<Stand[]>`
    select ship_name, ship_company, ship_street, ship_house_number, ship_zip, ship_city, adresse_mangel,
           adresse_geprueft_at is not null as geprueft, adresse_freigabe_at is not null as freigegeben,
           adresse_nach_label
    from sales_orders where id = ${auftrag}`)[0]
const verlauf = async (auftrag: string, muster = 'Lieferadresse in Shopify%') =>
  h.sql<{ kind: string; message: string }[]>`
    select kind, message from audit_log
    where model = 'sales_order' and record_id = ${auftrag} and message like ${muster} order by id`

before(async () => {
  h = await harnessStart(DATENBANK)
  const r = await aktionAusfuehrenGeprueft('produkte.produkt_anlegen', {
    parameter: {
      name: 'Nachzug Matte', sku: 'AN-MAT', verkaufspreis: 41, einstandspreis: 12, gewicht_g: 300,
      verkaufbar: true, einkaufbar: true, route: 'kaufen', attribute: [],
    },
  }, ADMIN)
  const [pv] = await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${r.recordId!}`
  variantGid = 'gid://shopify/ProductVariant/8802'
  await h.sql`update product_variants set shopify_variant_id = ${variantGid} where id = ${pv.id}`
  const z = await aktionAusfuehrenGeprueft('lager.zaehlung_erfassen', { parameter: { variant_id: pv.id, counted_qty: 30 } }, ADMIN)
  await aktionAusfuehrenGeprueft('lager.zaehlung_buchen', { recordId: z.recordId }, ADMIN)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Lieferadresse aus Shopify nachziehen', () => {
  test('(a) echte Änderung vor dem Label: übernommen, Verlauf alt → neu, Prüfung zurückgesetzt', async () => {
    const x = await eingang(9201, { name: 'Anna P', address1: 'DHL Packstation 231', zip: '10115', city: 'Berlin' })
    await adressenBeiEingangPruefen(50)
    assert.match((await stand(x.auftrag)).adresse_mangel ?? '', /Packstation 231 ohne Postnummer/)
    await aktionAusfuehrenGeprueft('versand.adresse_freigeben', { recordId: x.auftrag }, ADMIN)
    assert.equal((await stand(x.auftrag)).freigegeben, true)

    hinterlegen(9201, { name: 'Anna P', address1: 'Ringstraße 26', zip: '10117', city: 'Berlin' })
    await ereignis(x.gid)
    const s = await stand(x.auftrag)
    assert.equal(s.ship_street, 'Ringstraße')
    assert.equal(s.ship_house_number, '26')
    assert.equal(s.ship_zip, '10117')
    assert.equal(s.adresse_mangel, null, 'Mangel zurückgesetzt')
    assert.equal(s.geprueft, false, 'wird neu geprüft')
    assert.equal(s.freigegeben, false, 'die Freigabe galt der alten Adresse')
    const v = await verlauf(x.auftrag)
    assert.equal(v.length, 1)
    assert.equal(v[0].kind, 'note')
    assert.equal(
      v[0].message,
      'Lieferadresse in Shopify geändert — übernommen: Anna P, DHL Packstation 231, 10115 Berlin, DE → ' +
        'Anna P, Ringstraße 26, 10117 Berlin, DE. Die Adresse wird neu geprüft.',
    )
    // Die Eingangsprüfung nimmt den Auftrag wieder dran — jetzt ohne Mangel.
    await adressenBeiEingangPruefen(50)
    assert.deepEqual([(await stand(x.auftrag)).geprueft, (await stand(x.auftrag)).adresse_mangel], [true, null])
  })

  test('(b) nur Schreibweise: nichts geschrieben, kein Verlaufseintrag', async () => {
    const x = await eingang(9202, { name: 'Bernd Q', address1: 'Liegnitzer Str. 6A', zip: '10999', city: 'Berlin' })
    await adressenBeiEingangPruefen(50)
    const vorher = await stand(x.auftrag)
    hinterlegen(9202, { name: 'BERND Q', address1: 'Liegnitzer Str., 6 A', zip: '10999', city: 'berlin' })
    await ereignis(x.gid)
    assert.deepEqual(await stand(x.auftrag), vorher)
    assert.equal((await verlauf(x.auftrag)).length, 0)
  })

  test('(c) Änderung nach dem Label: nicht übernommen, einmal vermerkt, Hinweis bis „Erledigt"', async () => {
    const x = await eingang(9203, { name: 'Clara R', address1: 'Am Hollerberg 61', zip: '21423', city: 'Winsen' })
    const nurLabel = new FormData()
    nurLabel.set('nicht_ausbuchen', 'on')
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: x.picking!, formData: nurLabel }, ADMIN)

    hinterlegen(9203, { name: 'Clara R', address1: 'Bahnhofstraße 2', zip: '21423', city: 'Winsen' })
    await ereignis(x.gid)
    await ereignis(x.gid) // derselbe Webhook noch einmal
    const s = await stand(x.auftrag)
    assert.equal(s.ship_street, 'Am Hollerberg', 'nicht übernommen')
    const aenderung = 'Clara R, Am Hollerberg 61, 21423 Winsen, DE → Clara R, Bahnhofstraße 2, 21423 Winsen, DE'
    assert.equal(s.adresse_nach_label, aenderung)
    const v = await verlauf(x.auftrag)
    assert.equal(v.length, 1, 'genau ein Eintrag')
    assert.equal(v[0].kind, 'error')
    assert.match(v[0].message, /Label besteht schon — NICHT übernommen/)

    const karte = await adressAenderungenNachLabel()
    assert.deepEqual(karte.find((k) => k.id === x.auftrag), { id: x.auftrag, name: '#9203', kunde: 'Clara R', aenderung })

    const r = await aktionAusfuehrenGeprueft('versand.adresse_hinweis_erledigt', { recordId: x.auftrag }, ADMIN)
    assert.match(r.text ?? '', /#9203: Hinweis zur Adressänderung erledigt/)
    assert.equal((await stand(x.auftrag)).adresse_nach_label, null)
    assert.ok(!(await adressAenderungenNachLabel()).some((k) => k.id === x.auftrag))
    const notiz = await verlauf(x.auftrag, 'Hinweis „Adresse nach dem Label geändert" erledigt%')
    assert.equal(notiz.length, 1)
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.adresse_hinweis_erledigt', { recordId: x.auftrag }, ADMIN),
      /bereits erledigt/,
    )

    // Derselbe Webhook noch einmal: der Hinweis kommt nicht zurück.
    await ereignis(x.gid)
    assert.equal((await stand(x.auftrag)).adresse_nach_label, null)
    assert.equal((await verlauf(x.auftrag)).length, 1)
  })

  test('(d) Shop-Adresse ohne Straße: nicht übernommen, Vermerk', async () => {
    const x = await eingang(9204, { name: 'Dora S', address1: 'Ringstraße 26', zip: '10115', city: 'Berlin' })
    hinterlegen(9204, { name: 'Dora S', address1: '', zip: '10115', city: 'Berlin' })
    await ereignis(x.gid)
    await ereignis(x.gid)
    assert.equal((await stand(x.auftrag)).ship_street, 'Ringstraße')
    const v = await verlauf(x.auftrag)
    assert.equal(v.length, 1, 'einmalig')
    assert.equal(v[0].kind, 'note')
    assert.match(v[0].message, /unvollständig \(fehlt: Straße\) — NICHT übernommen/)
  })

  test('(e) versendet, nur Firma neu bei leerer KRNL-Firma: kein Eintrag', async () => {
    const x = await eingang(9205, { name: 'Emil T', address1: 'Ringstraße 26', zip: '10115', city: 'Berlin' })
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: x.picking! }, ADMIN)
    const [p] = await h.sql<{ state: string }[]>`select state from stock_pickings where id = ${x.picking}`
    assert.equal(p.state, 'done', 'versendet')

    hinterlegen(9205, { name: 'Emil T', company: 'Tischlerei T', address1: 'Ringstraße 26', zip: '10115', city: 'Berlin' })
    await ereignis(x.gid)
    const s = await stand(x.auftrag)
    assert.equal(s.ship_company, null)
    assert.equal(s.adresse_nach_label, null)
    assert.equal((await verlauf(x.auftrag)).length, 0)
  })

  test('(e2) offene Lieferung ohne Label, Firma neu: echte Änderung, übernommen', async () => {
    const x = await eingang(9206, { name: 'Frida U', address1: 'Ringstraße 26', zip: '10115', city: 'Berlin' })
    hinterlegen(9206, { name: 'Frida U', company: 'Atelier U', address1: 'Ringstraße 26', zip: '10115', city: 'Berlin' })
    await ereignis(x.gid)
    assert.equal((await stand(x.auftrag)).ship_company, 'Atelier U')
    assert.equal((await verlauf(x.auftrag)).length, 1)
  })

  test('(f) einmal nachholen aus gespeicherten Webhooks: offene Aufträge und Entwürfe', async () => {
    const offen = await eingang(9207, { name: 'Gerd V', address1: 'Ringstraße 26', zip: '10115', city: 'Berlin' })
    const entwurf = await eingang(9208, { name: 'Hanna W', address1: 'Ringstraße 26', zip: '10115', city: 'Berlin' }, { unbekannt: true })
    assert.equal(entwurf.state, 'draft', 'Position ohne Produkt: Entwurf')
    assert.equal(entwurf.picking, null)

    // Gespeicherte Webhooks (REST-Form) mit geänderter Adresse — schon verarbeitet, als KRNL noch nicht nachzog.
    for (const [gid, name] of [[offen.gid, 'Gerd V'], [entwurf.gid, 'Hanna W']]) {
      await h.sql`insert into shopify_webhook_events (webhook_id, topic, shopify_order_id, payload, status, processed_at)
        values (${`an-alt-${++nr}`}, 'orders/updated', ${gid}, ${h.sql.json({
          shipping_address: {
            name, company: null, address1: 'Neue Straße 5', address2: null, zip: '10117', city: 'Berlin',
            country_code: 'DE', phone: null,
          },
        })}, 'done', now())`
    }

    const r = await adressenAusWebhooksNachholen()
    assert.ok(r)
    assert.ok(r.meldungen.includes('#9207: Lieferadresse aus Shopify übernommen'), r.meldungen.join(' | '))
    assert.ok(r.meldungen.includes('#9208: Lieferadresse aus Shopify übernommen'), r.meldungen.join(' | '))
    for (const a of [offen.auftrag, entwurf.auftrag]) {
      const s = await stand(a)
      assert.deepEqual([s.ship_street, s.ship_house_number, s.ship_zip], ['Neue Straße', '5', '10117'])
    }
    assert.equal(await adressenAusWebhooksNachholen(), null, 'nur einmal')
  })
})
