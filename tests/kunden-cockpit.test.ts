/**
 * Kunden-Cockpit (Entscheidungslog 2026-12-07, Migration 0161): reine Logik
 * (Ziel-Links, Telefon-Normalisierung, Gewährleistung) und die Sichten
 * kunden_spuren / kunden_zeitleiste gegen die echte Datenbank — ein Kunde
 * wird über jede Spur gefunden, auch über Unterkontakte und Zweitadressen.
 */
import { after, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { closeDb, withRollback } from './helpers.ts'
import {
  ZEITLEISTE_ARTEN,
  gewaehrleistungBis,
  istZeitleistenArt,
  likeWoertlich,
  spurSuche,
  zielHref,
} from '../src/modules/kontakte/cockpit-logik.ts'

after(closeDb)

describe('Kunden-Cockpit: Logik', () => {
  test('Telefonnummern werden ohne Vorwahl verglichen', () => {
    assert.deepEqual(spurSuche('0151 2345678'), { text: '0151 2345678', ziffern: '1512345678' })
    assert.deepEqual(spurSuche('+49 151 2345678'), { text: '+49 151 2345678', ziffern: '1512345678' })
    assert.deepEqual(spurSuche('0049 (151) 234-5678'), { text: '0049 (151) 234-5678', ziffern: '1512345678' })
  })

  test('Kurze Zahlen und Text sind keine Telefonnummer', () => {
    assert.equal(spurSuche('4711').ziffern, null)
    assert.equal(spurSuche('#4711').ziffern, null)
    assert.equal(spurSuche('max@beispiel.de').ziffern, null)
  })

  test('Jede Zeitleisten-Art außer Notiz und Hinweis führt zu einer Detailseite', () => {
    assert.equal(zielHref('sales_order', 'a'), '/verkauf/a')
    assert.equal(zielHref('kundenrechnung', 'b'), '/verkauf/rechnungen/b')
    assert.equal(zielHref('retoure', 'c'), '/versand/retouren/c')
    assert.equal(zielHref('repair_order', 'd'), '/reparatur/d')
    assert.equal(zielHref('vorgang', 'e'), '/vorgaenge/e')
    assert.equal(zielHref('unbekannt', 'f'), null)
    assert.equal(zielHref('sales_order', null), null)
  })

  test('Platzhalter des Nutzers gelten wörtlich', () => {
    assert.equal(likeWoertlich('50%_a\\b'), '50\\%\\_a\\\\b')
  })

  test('Filter-Arten sind geschlossen', () => {
    assert.ok(ZEITLEISTE_ARTEN.every((a) => istZeitleistenArt(a.key)))
    assert.equal(istZeitleistenArt('drop table'), false)
  })

  test('Gewährleistung endet zwei Jahre nach Lieferung', () => {
    assert.equal(gewaehrleistungBis(new Date('2026-11-02T10:00:00Z')).toISOString().slice(0, 10), '2028-11-02')
  })
})

describe('Kunden-Cockpit: Sichten', () => {
  test('Ein Kunde ist über Name, Mail, Zweitadresse, Telefon und Bestellung des Unterkontakts auffindbar', async () => {
    await withRollback(async (t) => {
      const [kunde] = await t<{ id: string }[]>`
        insert into partners (name, is_customer, email, phone)
        values ('Testkunde Cockpit', true, 'test@cockpit.de', '0171 9988776') returning id`
      const [liefer] = await t<{ id: string }[]>`
        insert into partners (name, parent_id, partner_type, email)
        values ('Lieferadresse Cockpit', ${kunde.id}, 'delivery', 'liefer@cockpit.de') returning id`
      await t`
        insert into sales_orders (number, partner_id, state, shopify_order_name, ship_email)
        values ('TEST-COCKPIT-1', ${liefer.id}, 'sale', '#99117', 'bestell@cockpit.de')`
      await t`insert into partner_adressen (partner_id, email) values (${kunde.id}, 'zweit@cockpit.de')`

      const spuren = await t<{ art: string; wert: string }[]>`
        select art, wert from kunden_spuren
        where partner_id in (${kunde.id}, ${liefer.id}) order by art, wert`
      const werte = spuren.map((s) => `${s.art}:${s.wert}`)
      for (const erwartet of [
        'name:Testkunde Cockpit',
        'mail:test@cockpit.de',
        'mail:zweit@cockpit.de',
        'mail:bestell@cockpit.de',
        'telefon:01719988776',
        'bestellung:#99117',
        'bestellung:TEST-COCKPIT-1',
      ]) {
        assert.ok(werte.includes(erwartet), `Spur fehlt: ${erwartet}`)
      }

      const zeilen = await t<{ art: string; nummer: string }[]>`
        select art, nummer from kunden_zeitleiste where partner_id = ${liefer.id}`
      assert.deepEqual([...zeilen], [{ art: 'bestellung', nummer: '#99117' }])
    })
  })

  test('Eine Zweitadresse gehört genau einem Kontakt und wird klein gespeichert', async () => {
    await withRollback(async (t) => {
      const [a] = await t<{ id: string }[]>`insert into partners (name) values ('A Cockpit') returning id`
      await assert.rejects(t`insert into partner_adressen (partner_id, email) values (${a.id}, 'Gross@Cockpit.de')`)
    })
    await withRollback(async (t) => {
      const [a] = await t<{ id: string }[]>`insert into partners (name) values ('A Cockpit') returning id`
      const [b] = await t<{ id: string }[]>`insert into partners (name) values ('B Cockpit') returning id`
      await t`insert into partner_adressen (partner_id, email) values (${a.id}, 'eins@cockpit.de')`
      await assert.rejects(t`insert into partner_adressen (partner_id, email) values (${b.id}, 'eins@cockpit.de')`)
    })
  })
})
