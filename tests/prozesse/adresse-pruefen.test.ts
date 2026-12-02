/**
 * „Adresse prüfen" (Entscheidungslog 2026-10-01) durch den Torwächter gegen
 * die echte Datenbank und den DHL-Fake: DHL prüft die Sendung einer
 * Lieferung mit validate=true — derselbe Request wie beim Label, aber kein
 * Label, keine Buchung, nur ein Protokolleintrag. Beanstandungen kommen in
 * Klartext; lehnt DHL das Label selbst wegen der Adresse ab, ist auch diese
 * Meldung lesbar.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_adresse_check'
const ADMIN = { name: 'adress-test', role: 'admin' as const }
let h: Harness

before(async () => {
  h = await harnessStart(DATENBANK)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

/** Eine versandbereite Lieferung an die gegebene Adresse. */
async function lieferung(sku: string, adresse: { house: string; zip: string }): Promise<string> {
  const sql = h.sql
  const [stueck] = await sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g)
    values (${`Adresstest ${sku}`}, ${stueck.id}, 400) returning id`
  await sql`select generate_variants(${tpl.id})`
  const [variante] = await sql<{ id: string }[]>`
    update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  const [ort] = await sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
  const [zaehlung] = await sql<{ id: string }[]>`
    insert into inventory_counts (location_id, variant_id, counted_qty, book_qty)
    values (${ort.id}, ${variante.id}, 2, 0) returning id`
  await sql`select inventory_apply(${zaehlung.id}, 'test')`

  const [kunde] = await sql<{ id: string }[]>`
    insert into partners (name, is_customer, street, house_number, zip, city, country_code)
    values (${`Kunde ${sku}`}, true, 'Hauptstraße', ${adresse.house || null}, ${adresse.zip}, 'Berlin', 'DE')
    returning id`
  const angelegt = await aktionAusfuehrenGeprueft(
    'verkauf.auftrag_anlegen', { parameter: { partner_id: kunde.id } }, ADMIN)
  const auftrag = angelegt.recordId!
  await aktionAusfuehrenGeprueft(
    'verkauf.position_hinzufuegen',
    { recordId: auftrag, parameter: { variant_id: variante.id, qty: 1, price_unit: 10 } },
    ADMIN,
  )
  await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: auftrag }, ADMIN)
  const [p] = await sql<{ id: string; state: string }[]>`
    select id, state from stock_pickings where origin_model = 'sales_order' and origin_id = ${auftrag}`
  assert.equal(p.state, 'assigned', 'die Lieferung muss versandbereit sein')
  return p.id
}

const zustand = async (picking: string) =>
  (await h.sql<{ state: string }[]>`select state from stock_pickings where id = ${picking}`)[0].state
const sendungen = async (picking: string) =>
  (await h.sql<{ n: number }[]>`select count(*)::int as n from shipments where picking_id = ${picking}`)[0].n
const protokoll = async (picking: string) =>
  h.sql<{ kind: string; message: string }[]>`
    select kind, message from audit_log
    where model = 'stock_picking' and record_id = ${picking} order by id`

describe('Adresse prüfen', () => {
  test('gültige Adresse: „Adresse ok", nichts gebucht, nur ein Protokolleintrag', async () => {
    const p = await lieferung('AP-OK', { house: '1', zip: '10115' })
    const vorher = (await protokoll(p)).length
    const r = await aktionAusfuehrenGeprueft('versand.adresse_pruefen', { recordId: p }, ADMIN)
    assert.match(r.text ?? '', /^Adresse ok — DHL hat nichts zu beanstanden \(Kunde AP-OK, Hauptstraße 1, 10115 Berlin, DE\)\.$/)
    assert.deepEqual(r.daten, { ok: true, fehler: [], hinweise: [] })

    assert.equal(await zustand(p), 'assigned', 'keine Buchung')
    assert.equal(await sendungen(p), 0, 'kein Label, keine Sendung')
    const eintraege = (await protokoll(p)).slice(vorher)
    assert.deepEqual(eintraege.map((e) => e.kind), ['note'])
    assert.match(eintraege[0].message, /^Adresse bei DHL geprüft: Adresse ok/)
  })

  test('derselbe Request wie beim Label — nur ohne Label', async () => {
    const p = await lieferung('AP-GLEICH', { house: '7', zip: '20457' })
    await aktionAusfuehrenGeprueft('versand.adresse_pruefen', { recordId: p }, ADMIN)
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p }, ADMIN)
    const [pruefung] = await h.sql<{ request: unknown; reference: string }[]>`
      select request, reference from api_transactions where kind = 'fake:address_validate'
      order by created_at desc limit 1`
    const [label] = await h.sql<{ request: unknown; reference: string }[]>`
      select request, reference from api_transactions where kind = 'fake:label_create'
      order by created_at desc limit 1`
    assert.equal(pruefung.reference, label.reference)
    assert.deepEqual(pruefung.request, label.request, 'Adresse, Produkt, Gewicht, Abrechnungsnummer, Format — alles gleich')
  })

  test('Hausnummer fehlt: Beanstandung in Klartext — das Label ginge trotzdem, mit Hinweis', async () => {
    const p = await lieferung('AP-HNR', { house: '', zip: '10115' })
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.adresse_pruefen', { recordId: p }, ADMIN),
      /^Error: DHL hat Hinweise zur Adresse: Hausnummer fehlt — so ist die Adresse nicht leitcodierbar — das Label ginge durch/,
    )
    const [eintrag] = (await protokoll(p)).slice(-1)
    assert.equal(eintrag.kind, 'error')
    assert.match(eintrag.message, /^Adresse bei DHL geprüft: DHL hat Hinweise zur Adresse: Hausnummer fehlt/)
    assert.equal(await sendungen(p), 0)

    // Das Label entsteht (DHL bucht trotz Hinweis) — der Hinweis steht lesbar an der Sendung.
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p }, ADMIN)
    const [sendung] = await h.sql<{ dhl_warnings: string[] }[]>`
      select dhl_warnings from shipments where picking_id = ${p}`
    assert.deepEqual(sendung.dhl_warnings, ['Hausnummer fehlt — so ist die Adresse nicht leitcodierbar'])
  })

  test('PLZ ungültig: Prüfung beanstandet, und auch die Label-Ablehnung ist lesbar', async () => {
    const p = await lieferung('AP-PLZ', { house: '3', zip: '1011' })
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.adresse_pruefen', { recordId: p }, ADMIN),
      /DHL beanstandet die Adresse: PLZ „1011" ist ungültig — in Deutschland hat die PLZ fünf Ziffern — so lehnt DHL das Label ab/,
    )
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p }, ADMIN),
      /^Error: DHL lehnt die Sendung ab: PLZ „1011" ist ungültig — in Deutschland hat die PLZ fünf Ziffern$/,
    )
    assert.equal(await zustand(p), 'assigned', 'abgelehnt heißt: nichts gebucht')
    assert.equal(await sendungen(p), 0)
    const [eintrag] = (await protokoll(p)).slice(-1)
    assert.match(eintrag.message, /^DHL-Label fehlgeschlagen: DHL lehnt die Sendung ab: PLZ „1011" ist ungültig/)
  })

  test('unvollständige Adresse: benennt, was fehlt — ohne DHL zu fragen', async () => {
    const p = await lieferung('AP-LEER', { house: '1', zip: '10115' })
    // Ort fehlt am Auftrag (eingefrorene Lieferadresse) und am Kontakt.
    await h.sql`update partners set city = null
                where id = (select partner_id from stock_pickings where id = ${p})`
    await h.sql`update sales_orders set ship_city = null
                where id = (select origin_id from stock_pickings where id = ${p})`
    const vorher = (await h.sql<{ n: number }[]>`
      select count(*)::int as n from api_transactions where kind = 'fake:address_validate'`)[0].n
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.adresse_pruefen', { recordId: p }, ADMIN),
      /Die Lieferadresse ist unvollständig — es fehlt: Ort/,
    )
    const nachher = (await h.sql<{ n: number }[]>`
      select count(*)::int as n from api_transactions where kind = 'fake:address_validate'`)[0].n
    assert.equal(nachher, vorher, 'kein DHL-Aufruf')
    const [eintrag] = (await protokoll(p)).slice(-1)
    assert.match(eintrag.message, /^Adresse prüfen: Die Lieferadresse ist unvollständig/)
  })

  test('Schweiz: Prüfung und Label laufen — CN23 kommt mit, Versandkosten und Bestellnummer stimmen', async () => {
    // 2026-12-02: jede Drittland-Sendung scheiterte an der Zollabfrage
    // („subquery uses ungrouped column m.variant_id") — Prüfung wie Label.
    const p = await lieferung('AP-CH', { house: '5', zip: '6064' })
    const [auftrag] = await h.sql<{ id: string; partner_id: string }[]>`
      select so.id, so.partner_id from stock_pickings sp join sales_orders so on so.id = sp.origin_id where sp.id = ${p}`
    await h.sql`update partners set city = 'Kerns', country_code = 'CH' where id = ${auftrag.partner_id}`
    await h.sql`
      update sales_orders set ship_name = 'Tony Brunner', ship_street = 'Dorfstrasse', ship_house_number = '5',
             ship_zip = '6064', ship_city = 'Kerns', ship_country_code = 'CH',
             shopify_order_name = '#43610', versandkosten = 26.25, versand_brutto = 26.25
      where id = ${auftrag.id}`

    // Ohne Zolldaten am Artikel: das Label geht, mit Hinweis für HS-Code und Herkunft.
    await aktionAusfuehrenGeprueft('versand.adresse_pruefen', { recordId: p }, ADMIN)
    const r = await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p }, ADMIN)
    assert.match(r.text ?? '', /Zolldokument \(CN23\)/)
    const [s] = await h.sql<{ zoll: boolean; hinweise: string[] | null }[]>`
      select zoll_pdf is not null as zoll, dhl_warnings as hinweise from shipments where picking_id = ${p}`
    assert.equal(s.zoll, true, 'das CN23 liegt an der Sendung')
    assert.ok((s.hinweise ?? []).some((x) => /HS-Code fehlt/.test(x)))
    assert.ok((s.hinweise ?? []).some((x) => /Herkunftsland fehlt/.test(x)))

    const [label] = await h.sql<{ request: { customs?: { invoiceNo: string; postalCharges: { value: number }; items: { itemValue: { value: number }; packagedQuantity: number; hsCode?: string; countryOfOrigin?: string }[] } } }[]>`
      select request from api_transactions where kind = 'fake:label_create' order by created_at desc limit 1`
    const zoll = label.request.customs
    assert.ok(zoll, 'Zolldaten gehen mit')
    assert.equal(zoll.invoiceNo, '#43610', 'die Bestellnummer, die der Kunde kennt')
    assert.equal(zoll.postalCharges.value, 26.25, 'die bezahlten Versandkosten, nicht 0')
    assert.deepEqual(zoll.items.map((i) => [i.packagedQuantity, i.itemValue.value, i.hsCode, i.countryOfOrigin]), [[1, 10, undefined, undefined]])
  })

  test('Zolldaten nachtragen: HS-Code und Herkunft am Artikel, danach im Zolldokument', async () => {
    const [art] = await h.sql<{ id: string }[]>`select id from product_templates where name = 'Adresstest AP-CH'`
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.zolldaten_setzen', { parameter: { template_id: art.id, hs_code: '8471', country_of_origin: 'CN' } }, ADMIN),
      /6 bis 11 Ziffern/,
    )
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.zolldaten_setzen', { parameter: { template_id: art.id, hs_code: '847160', country_of_origin: 'XX' } }, ADMIN),
      /kein bekannter Ländercode/,
    )
    const fd = new FormData()
    fd.set('template_id', art.id)
    fd.set('hs_code', '8471.60')
    fd.set('country_of_origin', 'cn')
    await aktionAusfuehrenGeprueft('versand.zolldaten_setzen', { formData: fd }, ADMIN)
    const [pt] = await h.sql<{ hs_code: string; country_of_origin: string }[]>`
      select hs_code, country_of_origin from product_templates where id = ${art.id}`
    assert.deepEqual({ ...pt }, { hs_code: '847160', country_of_origin: 'CN' })

    // Ein neues Paket in die Schweiz: jetzt mit HS-Code und Herkunft (alpha-3) im Zolldokument.
    const p = await lieferung('AP-CH2', { house: '7', zip: '8001' })
    await h.sql`update product_templates set hs_code = '847160', country_of_origin = 'CN' where name = 'Adresstest AP-CH2'`
    await h.sql`
      update sales_orders set ship_name = 'Zoll Test', ship_street = 'Bahnhofstrasse', ship_house_number = '7',
             ship_zip = '8001', ship_city = 'Zürich', ship_country_code = 'CH'
      where id = (select origin_id from stock_pickings where id = ${p})`
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p }, ADMIN)
    const [label] = await h.sql<{ request: { customs?: { items: { hsCode?: string; countryOfOrigin?: string }[] } } }[]>`
      select request from api_transactions where kind = 'fake:label_create' order by created_at desc limit 1`
    assert.deepEqual(label.request.customs?.items.map((i) => [i.hsCode, i.countryOfOrigin]), [['847160', 'CHN']])
  })

  test('Deutschland und EU: kein Zolldokument, keine Zolldaten', async () => {
    const p = await lieferung('AP-AT', { house: '3', zip: '20457' })
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p }, ADMIN)
    const [s] = await h.sql<{ zoll: boolean }[]>`select zoll_pdf is not null as zoll from shipments where picking_id = ${p}`
    assert.equal(s.zoll, false)
    const [label] = await h.sql<{ request: { customs?: unknown } }[]>`
      select request from api_transactions where kind = 'fake:label_create' order by created_at desc limit 1`
    assert.ok(!label.request.customs, 'keine Zolldaten im Auftrag an DHL')
  })

  test('nur für Lieferungen: eine fremde ID weist der Torwächter ab', async () => {
    const [kunde] = await h.sql<{ id: string }[]>`select id from partners limit 1`
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.adresse_pruefen', { recordId: kunde.id }, ADMIN),
      /arbeitet auf stock_picking/,
    )
  })
})
