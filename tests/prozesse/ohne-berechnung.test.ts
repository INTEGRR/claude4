/**
 * Ohne Berechnung (0166, Entscheidungslog 2026-12-11) gegen die echte
 * Datenbank: „Kostenfreies Muster" und „Leihgabe" setzen 100 % Rabatt, der
 * Preis bleibt als Warenwert; die Lieferung läuft wie immer, eine Rechnung
 * entsteht nicht — weder automatisch noch von Hand. Sperren: Shop-Auftrag,
 * gesperrt, geliefert.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_ohne_berechnung_check'
const ADMIN = { name: 'muster-test', role: 'admin' as const }
let h: Harness
let variante: string
let zweite: string
let kunde: string

async function artikel(sku: string, preis: number): Promise<string> {
  const sql = h.sql
  const [stueck] = await sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g, list_price)
    values (${`Mustertest ${sku}`}, ${stueck.id}, 900, ${preis}) returning id`
  await sql`select generate_variants(${tpl.id})`
  const [v] = await sql<{ id: string }[]>`update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  const [ort] = await sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
  const [z] = await sql<{ id: string }[]>`
    insert into inventory_counts (location_id, variant_id, counted_qty, book_qty) values (${ort.id}, ${v.id}, 20, 0) returning id`
  await sql`select inventory_apply(${z.id}, 'test')`
  return v.id
}

async function auftrag(): Promise<string> {
  const id = (await aktionAusfuehrenGeprueft('verkauf.auftrag_anlegen', { parameter: { partner_id: kunde } }, ADMIN)).recordId!
  await aktionAusfuehrenGeprueft('verkauf.position_hinzufuegen', { recordId: id, parameter: { variant_id: variante, qty: 2 } }, ADMIN)
  return id
}

async function summe(id: string): Promise<{ net: number; gross: number }> {
  const [t] = await h.sql<{ net: number; gross: number }[]>`select net::float, gross::float from sales_order_total(${id})`
  return t
}

before(async () => {
  h = await harnessStart(DATENBANK)
  variante = await artikel('MUSTER-1', 199)
  zweite = await artikel('MUSTER-2', 49)
  const [k] = await h.sql<{ id: string }[]>`
    insert into partners (name, is_customer, is_company, street, house_number, zip, city, country_code)
    values ('Redaktion Tastenwelt', true, true, 'Weg', '1', '10115', 'Berlin', 'DE') returning id`
  kunde = k.id
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

async function setzen(id: string, art: 'normal' | 'muster' | 'leihgabe') {
  return aktionAusfuehrenGeprueft('verkauf.ohne_berechnung_setzen', { recordId: id, parameter: { art } }, ADMIN)
}

async function art(id: string): Promise<string | null> {
  const [o] = await h.sql<{ a: string | null }[]>`select ohne_berechnung as a from sales_orders where id = ${id}`
  return o.a
}

describe('Ohne Berechnung: kostenfreies Muster oder Leihgabe', () => {
  test('setzt 100 % Rabatt, der Preis bleibt — Wechsel und Rücknahme stellen den Rabatt von vorher her', async () => {
    const id = await auftrag()
    await h.sql`update sales_order_lines set discount = 10 where order_id = ${id}`
    assert.equal((await summe(id)).net, 358.2)

    await setzen(id, 'muster')
    const [z] = await h.sql<{ price_unit: number; discount: number }[]>`
      select price_unit::float, discount::float from sales_order_lines where order_id = ${id}`
    assert.equal(z.price_unit, 199, 'der Preis bleibt als Warenwert stehen')
    assert.equal(z.discount, 100)
    assert.deepEqual(await summe(id), { net: 0, gross: 0 })

    // Eine später hinzugefügte Position ist ebenfalls ohne Berechnung.
    await aktionAusfuehrenGeprueft('verkauf.position_hinzufuegen', { recordId: id, parameter: { variant_id: zweite, qty: 1 } }, ADMIN)
    assert.deepEqual(await summe(id), { net: 0, gross: 0 })

    // Muster → Leihgabe: nur die Kennzeichnung wechselt, der gemerkte Rabatt bleibt.
    await setzen(id, 'leihgabe')
    assert.equal(await art(id), 'leihgabe')
    assert.deepEqual(await summe(id), { net: 0, gross: 0 })

    await setzen(id, 'normal')
    assert.equal(await art(id), null)
    assert.equal((await summe(id)).net, 407.2, '2 × 199 − 10 % + 49: wieder berechnet, mit dem Rabatt von vorher')
  })

  test('die Auswahl im Kopf-Formular nimmt denselben Weg; ohne das Feld bleibt sie unberührt', async () => {
    const id = await auftrag()
    const fd = new FormData()
    fd.set('ohne_berechnung', 'leihgabe')
    fd.set('client_order_ref', 'Leihgerät Messe')
    await aktionAusfuehrenGeprueft('verkauf.kopf_aendern', { recordId: id, formData: fd }, ADMIN)
    const [o] = await h.sql<{ ref: string }[]>`select client_order_ref as ref from sales_orders where id = ${id}`
    assert.equal(await art(id), 'leihgabe')
    assert.equal(o.ref, 'Leihgerät Messe')

    const ohne = new FormData()
    ohne.set('client_order_ref', 'Leihgerät Messe')
    await aktionAusfuehrenGeprueft('verkauf.kopf_aendern', { recordId: id, formData: ohne }, ADMIN)
    assert.equal(await art(id), 'leihgabe', 'Formular ohne das Feld (grau) ändert nichts')
  })

  for (const kennzeichen of ['muster', 'leihgabe'] as const) {
    test(`${kennzeichen}: Ablauf wie immer, aber keine Rechnung — weder automatisch noch von Hand`, async () => {
      const id = await auftrag()
      await setzen(id, kennzeichen)
      await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: id }, ADMIN)
      const [p] = await h.sql<{ id: string }[]>`
        select id from stock_pickings where origin_model = 'sales_order' and origin_id = ${id}`
      assert.ok(p, 'die Lieferung entsteht wie bei jedem Auftrag')
      await h.sql`select picking_validate(${p.id}, '{}'::jsonb, false)`

      const [o] = await h.sql<{ delivery_status: string }[]>`select delivery_status::text from sales_orders where id = ${id}`
      assert.equal(o.delivery_status, 'full')
      const rechnungen = await h.sql`select 1 from kundenrechnungen where sales_order_id = ${id}`
      assert.equal(rechnungen.length, 0, 'keine Rechnung, auch kein Beleg über 0 €')
      const fehler = await h.sql`
        select 1 from audit_log where record_id = ${p.id} and message like 'Rechnung konnte nicht erzeugt werden%'`
      assert.equal(fehler.length, 0, 'die Automatik überspringt still — kein Fehler an der Lieferung')

      await assert.rejects(
        aktionAusfuehrenGeprueft('verkauf.rechnung_erstellen', { recordId: p.id }, ADMIN),
        /dazu entsteht keine Rechnung/,
      )
      const [zeile] = await h.sql<{ qty_invoiced: number }[]>`
        select qty_invoiced::float from sales_order_lines where order_id = ${id}`
      assert.equal(zeile.qty_invoiced, 0, 'der abgelehnte Versuch hinterlässt nichts')

      // Nach der Lieferung ist die Kennzeichnung fest.
      await assert.rejects(setzen(id, 'normal'), /schon geliefert oder berechnet/)
    })
  }

  test('normaler Auftrag daneben bekommt seine Rechnung wie bisher', async () => {
    const id = await auftrag()
    await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: id }, ADMIN)
    const [p] = await h.sql<{ id: string }[]>`
      select id from stock_pickings where origin_model = 'sales_order' and origin_id = ${id}`
    await h.sql`select picking_validate(${p.id}, '{}'::jsonb, false)`
    let [r] = await h.sql<{ id: string }[]>`
      select id from kundenrechnungen where sales_order_id = ${id} and art = 'rechnung'`
    if (!r) [r] = await h.sql<{ id: string }[]>`select kundenrechnung_aus_lieferung(${p.id}, 'test') as id`
    const [k] = await h.sql<{ netto: number; status: string }[]>`
      select netto::float, status::text from kundenrechnungen where id = ${r.id}`
    assert.deepEqual(k, { netto: 398, status: 'offen' })
  })

  test('Shop-Bestellungen und gesperrte Aufträge nehmen die Kennzeichnung nicht', async () => {
    const shop = await auftrag()
    await h.sql`update sales_orders set source = 'shopify', shopify_order_id = ${`gid://shopify/Order/88${Date.now() % 1000000}`},
                  shopify_order_name = '#M-1' where id = ${shop}`
    await assert.rejects(setzen(shop, 'muster'), /rechnet der Shop ab/)

    const gesperrt = await auftrag()
    await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: gesperrt }, ADMIN)
    await aktionAusfuehrenGeprueft('verkauf.sperren', { recordId: gesperrt, parameter: { locked: true } }, ADMIN)
    await assert.rejects(setzen(gesperrt, 'leihgabe'), /gesperrt/)
  })

  test('am bestätigten Auftrag: die Lieferung bleibt, nur der Betrag fällt', async () => {
    const id = await auftrag()
    await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: id }, ADMIN)
    const vorher = await h.sql<{ id: string; state: string }[]>`
      select id, state::text from stock_pickings where origin_model = 'sales_order' and origin_id = ${id}`
    await setzen(id, 'muster')
    const nachher = await h.sql<{ id: string; state: string }[]>`
      select id, state::text from stock_pickings where origin_model = 'sales_order' and origin_id = ${id}`
    assert.deepEqual(nachher, vorher)
    assert.deepEqual(await summe(id), { net: 0, gross: 0 })
  })
})
