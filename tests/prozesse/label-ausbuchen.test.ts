/**
 * Das Label bucht aus (0103, Entscheidungslog 2026-10-01): „Label erstellen"
 * und der Massendruck buchen Warenausgang und Shop-Rückmeldung mit — „nur
 * Label" ist die Ausnahme per Haken. Gelabelte, nicht ausgebuchte
 * Lieferungen lassen sich nachbuchen, und nach einem Storno bekommt eine
 * ausgebuchte Lieferung ein Ersatz-Label, dessen Nummer an den Shop geht.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_label_ausbuchen_check'
const ADMIN = { name: 'label-test', role: 'admin' as const }
let h: Harness
let nr = 0

before(async () => {
  h = await harnessStart(DATENBANK)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

/** Eine versandbereite Lieferung zu einer Shop-Bestellung. */
async function lieferung(sku: string): Promise<string> {
  const sql = h.sql
  const [stueck] = await sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g)
    values (${`Labeltest ${sku}`}, ${stueck.id}, 500) returning id`
  await sql`select generate_variants(${tpl.id})`
  const [variante] = await sql<{ id: string }[]>`
    update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  const [ort] = await sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
  const [zaehlung] = await sql<{ id: string }[]>`
    insert into inventory_counts (location_id, variant_id, counted_qty, book_qty)
    values (${ort.id}, ${variante.id}, 3, 0) returning id`
  await sql`select inventory_apply(${zaehlung.id}, 'test')`

  const [kunde] = await sql<{ id: string }[]>`
    insert into partners (name, is_customer, street, house_number, zip, city, country_code)
    values (${`Kunde ${sku}`}, true, 'Hauptstraße', '1', '10115', 'Berlin', 'DE')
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
  await sql`update sales_orders set shopify_order_id = ${`gid://shopify/Order/7700${++nr}`} where id = ${auftrag}`
  const [p] = await sql<{ id: string; state: string }[]>`
    select id, state from stock_pickings
    where origin_model = 'sales_order' and origin_id = ${auftrag}`
  assert.equal(p.state, 'assigned', 'die Lieferung muss versandbereit sein')
  return p.id
}

const zustand = async (picking: string) =>
  (await h.sql<{ state: string }[]>`select state from stock_pickings where id = ${picking}`)[0].state

/** Eingereihte Shop-Rückmeldungen je Sendung der Lieferung. */
async function rueckmeldungen(picking: string): Promise<number> {
  const [{ n }] = await h.sql<{ n: number }[]>`
    select count(*)::int as n from integration_jobs j
    join shipments s on s.id::text = j.payload ->> 'shipment_id'
    where j.kind = 'shopify_fulfillment_create' and s.picking_id = ${picking}`
  return n
}

describe('Label bucht aus', () => {
  const l: Record<string, string> = {}

  test('Label erstellen: Warenausgang gebucht, Shop-Rückmeldung eingereiht', async () => {
    l.eins = await lieferung('LA-1')
    const r = await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.eins }, ADMIN)
    assert.match(r.text ?? '', /ausgebucht, Shop-Rückmeldung eingereiht/)
    assert.equal(await zustand(l.eins), 'done')
    assert.equal(await rueckmeldungen(l.eins), 1)
  })

  test('„nur Label" bleibt reserviert — „Gelabelte ausbuchen" holt es nach', async () => {
    l.zwei = await lieferung('LA-2')
    const formular = new FormData()
    formular.set('nicht_ausbuchen', 'on')
    const r = await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.zwei, formData: formular }, ADMIN)
    assert.match(r.text ?? '', /nicht ausgebucht \(nur Label\)/)
    assert.equal(await zustand(l.zwei), 'assigned')
    assert.equal(await rueckmeldungen(l.zwei), 0, 'ohne Ausbuchen keine Shop-Rückmeldung')

    const { gelabeltNichtAusgebucht } = await import('../../src/modules/versand/gelabelt.ts')
    assert.deepEqual((await gelabeltNichtAusgebucht()).map((g) => g.picking_id), [l.zwei])

    const auswahl = new FormData()
    auswahl.append('ids', l.zwei)
    const nach = await aktionAusfuehrenGeprueft('versand.gelabelte_ausbuchen', { formData: auswahl }, ADMIN)
    assert.deepEqual(nach.daten, { ausgebucht: 1, fehler: 0 })
    assert.equal(await zustand(l.zwei), 'done')
    assert.equal(await rueckmeldungen(l.zwei), 1)
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.gelabelte_ausbuchen', {}, ADMIN),
      /Keine Lieferung mit Label/,
    )
  })

  test('Massendruck bucht jede Lieferung aus — mit Haken nur Labels', async () => {
    const a = await lieferung('LA-MD-A')
    const b = await lieferung('LA-MD-B')
    const r = await aktionAusfuehrenGeprueft(
      'versand.massendruck', { parameter: { sku: 'LA-MD-' } }, ADMIN)
    assert.match(r.text ?? '', /2 Labels erstellt — 2 ausgebucht/)
    assert.deepEqual([await zustand(a), await zustand(b)], ['done', 'done'])

    const c = await lieferung('LA-MN-C')
    const formular = new FormData()
    formular.set('sku', 'LA-MN-')
    formular.set('nicht_ausbuchen', 'on')
    const nur = await aktionAusfuehrenGeprueft('versand.massendruck', { formData: formular }, ADMIN)
    assert.match(nur.text ?? '', /nicht ausgebucht \(nur Labels\)/)
    assert.equal(await zustand(c), 'assigned')
  })

  test('Ersatz-Label nach Storno: die neue Sendungsnummer geht an den Shop', async () => {
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.eins }, ADMIN),
      /bereits abgeschlossen/,
      'ohne Storno kein zweites Label für eine ausgebuchte Lieferung',
    )
    const [alt] = await h.sql<{ id: string }[]>`
      update shipments set shopify_fulfillment_id = 'gid://shopify/Fulfillment/4711'
      where picking_id = ${l.eins} returning id`
    await aktionAusfuehrenGeprueft('versand.label_stornieren', { recordId: alt.id }, ADMIN)

    const r = await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: l.eins }, ADMIN)
    assert.match(r.text ?? '', /schon ausgebucht — die neue Sendungsnummer geht an den Shop/)
    const [neu] = await h.sql<{ shopify_fulfillment_id: string | null; state: string }[]>`
      select shopify_fulfillment_id, state from shipments
      where picking_id = ${l.eins} and id <> ${alt.id}`
    assert.equal(neu.shopify_fulfillment_id, 'gid://shopify/Fulfillment/4711', 'Tracking-Nachtrag statt neuem Fulfillment')
    assert.equal(await rueckmeldungen(l.eins), 2)
    assert.equal(await zustand(l.eins), 'done')
  })
})

describe('Versandbereit ohne 200er-Grenze (2026-12-06)', () => {
  test('alle versandbereiten Lieferungen geladen; der Deckel wird gemeldet, nie still', async () => {
    await lieferung('VB-DECKEL-1')
    await lieferung('VB-DECKEL-2')
    const { versandbereitListe } = await import('../../src/modules/versand/regeln.ts')
    const alle = await versandbereitListe()
    assert.equal(alle.gekappt, false)
    assert.equal(alle.zeilen.length, alle.gesamt)
    assert.ok(alle.gesamt >= 2)

    // Gleicher Zähler wie die Navigation (layout.tsx): shipping_ready ohne „Adresse klären".
    const [{ navi }] = await h.sql<{ navi: number }[]>`
      select count(*)::int as navi from shipping_ready r
      where not exists (select 1 from sales_orders so where so.id = r.sales_order_id
                          and so.adresse_mangel is not null and so.adresse_freigabe_at is null)`
    assert.equal(alle.gesamt, navi, 'Karte und Navi-Zähler dürfen sich nicht widersprechen')

    const gekappt = await versandbereitListe({}, alle.gesamt - 1)
    assert.equal(gekappt.gekappt, true, 'erreichter Deckel muss sichtbar sein')
    assert.equal(gekappt.gesamt, alle.gesamt, 'die Gesamtzahl zählt auch, was über dem Deckel liegt')
    assert.deepEqual(
      gekappt.zeilen.map((z) => z.picking_id),
      alle.zeilen.slice(0, alle.gesamt - 1).map((z) => z.picking_id),
      'gekappt wird hinten (späteste Termine), die Reihenfolge bleibt',
    )
    const genau = await versandbereitListe({}, alle.gesamt)
    assert.equal(genau.gekappt, false)

    // Filter laufen auf der ganzen Menge: die zuletzt angelegte steht hinten
    // und wird trotzdem gefunden.
    const treffer = await versandbereitListe({ sku: 'VB-DECKEL-2' })
    assert.equal(treffer.zeilen.length, 1)
    assert.equal(treffer.gesamt, alle.gesamt)
  })
})

describe('Massendruck verarbeitet genau die angezeigten Lieferungen (2026-12-06)', () => {
  const sendungen = async (picking: string) =>
    (await h.sql<{ n: number }[]>`select count(*)::int as n from shipments where picking_id = ${picking}`)[0].n

  test('Neues wird nicht mitgedruckt, inzwischen Gelabeltes übersprungen und genannt', async () => {
    const a = await lieferung('MD-IDS-A')
    const b = await lieferung('MD-IDS-B')
    // Anzeige: genau das schickt die Versandseite mit (ohne Label, Anzeige-Reihenfolge).
    const { versandbereitListe } = await import('../../src/modules/versand/regeln.ts')
    const angezeigt = (await versandbereitListe({ sku: 'MD-IDS-' })).zeilen
      .filter((r) => Number(r.shipment_count) === 0)
      .map((r) => r.picking_id)
    assert.deepEqual(angezeigt, [a, b])

    // Zwischen Anzeige und Klick: c wird versandbereit, b bekommt ein Label.
    const c = await lieferung('MD-IDS-C')
    const nurLabel = new FormData()
    nurLabel.set('nicht_ausbuchen', 'on')
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: b, formData: nurLabel }, ADMIN)

    const formular = new FormData()
    for (const id of angezeigt) formular.append('ids', id)
    formular.set('sku', 'MD-IDS-') // wird bei mitgeschickten IDs nicht neu ausgewertet
    const r = await aktionAusfuehrenGeprueft('versand.massendruck', { formData: formular }, ADMIN)
    assert.match(r.text ?? '', /1 Label erstellt — 1 ausgebucht/)
    assert.match(r.text ?? '', /1 übersprungen: \S+ \(hat schon ein Label\)/)
    assert.equal(await zustand(a), 'done')
    assert.equal(await sendungen(b), 1, 'kein zweites Label für b')
    assert.equal(await sendungen(c), 0, 'c war nicht angezeigt und wird nie gedruckt')
    assert.equal(await zustand(c), 'assigned')
  })

  test('passt nichts mehr, druckt er nichts und sagt warum', async () => {
    const d = await lieferung('MD-IDS-D')
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: d }, ADMIN)
    await assert.rejects(
      aktionAusfuehrenGeprueft(
        'versand.massendruck',
        { parameter: { ids: [d, '00000000-0000-4000-8000-000000000000'] } },
        ADMIN,
      ),
      /Nichts zu drucken — 2 übersprungen: .*\(hat schon ein Label\).*\(nicht gefunden\)/,
    )
  })
})

describe('Schutz gegen doppelte Labels (0160)', () => {
  const gueltige = async (picking: string) =>
    (
      await h.sql<{ n: number }[]>`
        select count(*)::int as n from shipments
        where picking_id = ${picking} and state not in ('cancelled', 'failure')`
    )[0].n
  const sperren = async (picking: string) =>
    (await h.sql<{ n: number }[]>`select count(*)::int as n from label_sperren where picking_id = ${picking}`)[0].n
  const nurLabel = () => {
    const f = new FormData()
    f.set('nicht_ausbuchen', 'on')
    return f
  }

  test('zwei gleichzeitige Label-Aufrufe für dieselbe Lieferung → genau ein Label', async () => {
    const p = await lieferung('DOPPEL-1')
    const ergebnisse = await Promise.allSettled([
      aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p, formData: nurLabel() }, ADMIN),
      aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p, formData: nurLabel() }, ADMIN),
    ])
    assert.equal(ergebnisse.filter((e) => e.status === 'fulfilled').length, 1, 'genau ein Aufruf gelingt')
    const abgelehnt = ergebnisse.find((e) => e.status === 'rejected') as PromiseRejectedResult
    assert.match(String(abgelehnt.reason?.message), /gerade schon ein Label|existiert bereits ein Label/)
    assert.equal(await gueltige(p), 1)
    assert.equal(await sperren(p), 0, 'die Sperre wird freigegeben')
  })

  test('frische Sperre hält an, verwaiste wird übernommen', async () => {
    const p = await lieferung('DOPPEL-2')
    await h.sql`insert into label_sperren (picking_id) values (${p})`
    await assert.rejects(
      aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p, formData: nurLabel() }, ADMIN),
      /gerade schon ein Label erstellt/,
    )
    assert.equal(await gueltige(p), 0)
    assert.equal(await sperren(p), 1, 'eine fremde Sperre bleibt stehen')

    await h.sql`update label_sperren set seit = now() - interval '10 minutes' where picking_id = ${p}`
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p, formData: nurLabel() }, ADMIN)
    assert.equal(await gueltige(p), 1)
    assert.equal(await sperren(p), 0)
  })

  test('Rückhalt: der eindeutige Index lässt keine zweite gültige Sendung zu', async () => {
    const p = await lieferung('DOPPEL-3')
    await aktionAusfuehrenGeprueft('versand.label_erstellen', { recordId: p, formData: nurLabel() }, ADMIN)
    await assert.rejects(
      h.sql`insert into shipments (picking_id, billing_number, weight_g, shipment_number) values (${p}, '1', 500, 'DOPPEL-3-ZWEI')`,
      (err: { code?: string; constraint_name?: string }) =>
        err.code === '23505' && err.constraint_name === 'shipments_picking_gueltig_uq',
    )
    // Stornierte zählen nicht — ein Ersatz-Label nach Storno bleibt möglich.
    await h.sql`update shipments set state = 'cancelled' where picking_id = ${p}`
    await h.sql`insert into shipments (picking_id, billing_number, weight_g, shipment_number) values (${p}, '1', 500, 'DOPPEL-3-ERSATZ')`
    assert.equal(await gueltige(p), 1)
  })
})
