/**
 * Controlling, Phase 1 (0152, Entscheidungslog 2026-12-01): das Ist aus dem
 * Verkauf — Umsatz je Monat und Planprodukt, feste Einzahlungen aus schon
 * eingegangenen Bestellungen, Umsatzsteuer des laufenden Monats aus dem Ist.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_controlling_ist_check'
const ADMIN = { name: 'controlling-test', role: 'admin' as const }
let h: Harness
let kunde = ''
const v: Record<string, string> = {}

const aktion = (name: string, parameter: Record<string, unknown>) => aktionAusfuehrenGeprueft(name, { parameter }, ADMIN)

async function artikel(name: string): Promise<{ template: string; variante: string }> {
  const [tpl] = await h.sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, can_be_sold)
    values (${name}, (select id from uoms where name = 'Stück'), true) returning id`
  await h.sql`select generate_variants(${tpl.id})`
  const [x] = await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${tpl.id} limit 1`
  return { template: tpl.id, variante: x.id }
}

/** Bestätigte Shop-Bestellung zu einem Zeitpunkt (SQL-Ausdruck als Text), eine Zeile, netto, 19 % USt. */
async function bestellung(variante: string, stueck: number, preis: number, zeitpunkt: string, state = 'sale') {
  const [so] = await h.sql<{ id: string }[]>`
    insert into sales_orders (number, partner_id, state, source, order_date)
    values (next_sequence('sale'), ${kunde}, ${state}::sale_state, 'shopify', ${h.sql.unsafe(zeitpunkt)})
    returning id`
  await h.sql`
    insert into sales_order_lines (order_id, variant_id, name, qty, uom_id, price_unit, tax_rate)
    values (${so.id}, ${variante}, 'Zeile', ${stueck}, (select id from uoms where name = 'Stück'), ${preis}, 19)`
}

/** Zeitpunkte in deutscher Zeit, damit die Fälle an jedem Tag des Monats gleich liegen. */
const BERLIN = (ausdruck: string) => `((${ausdruck}) at time zone 'Europe/Berlin')`
const MONATSANFANG = `date_trunc('month', now() at time zone 'Europe/Berlin')`

const monat = async (versatz: number) =>
  (await h.sql<{ m: string }[]>`
    select to_char(date_trunc('month', bestelltag(now())) + make_interval(months => ${versatz}), 'YYYY-MM') as m`)[0].m

before(async () => {
  h = await harnessStart(DATENBANK)
  kunde = (await h.sql<{ id: string }[]>`insert into partners (name, is_customer) values ('Ist-Kunde', true) returning id`)[0].id
  const he = await artikel('NATIVE 1800 HE Test')
  const kabel = await artikel('Kabel Test')
  v.he = he.variante
  v.heTemplate = he.template
  v.kabel = kabel.variante
  await h.sql`insert into settings (key, value) values ('finanzen', ${h.sql.json({ shopify_versatz_tage: 7, ust_zahllast_quote_pct: 19 })})
              on conflict (key) do update set value = excluded.value`
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Controlling Phase 1: das Ist aus dem Verkauf', () => {
  test('Umsatz-Ist je Monat und Planprodukt — der Rest ist Übriges, die Summe ist der Verkauf', async () => {
    const r = await aktion('finanzen.planprodukt_anlegen', { name: 'Native 1800 HE', template_ids: [v.heTemplate], preis_netto: 400 })
    v.planprodukt = r.recordId!
    // Vormonat: 3 × HE und ein Kabel. Storno zählt nie.
    await bestellung(v.he, 3, 400, BERLIN(`${MONATSANFANG} - interval '10 days'`))
    await bestellung(v.kabel, 2, 15, BERLIN(`${MONATSANFANG} - interval '10 days'`))
    await bestellung(v.he, 50, 400, BERLIN(`${MONATSANFANG} - interval '10 days'`), 'cancel')

    const vm = await monat(-1)
    const ist = await h.sql<{ monat: string; planprodukt_id: string | null; stueck: number | null; netto: number; bestellungen: number }[]>`
      select to_char(monat, 'YYYY-MM') as monat, planprodukt_id, stueck::float as stueck, netto::float as netto, bestellungen
      from umsatz_ist(3) where to_char(monat, 'YYYY-MM') = ${vm} order by planprodukt_id nulls last`
    assert.deepEqual([...ist].map((z) => ({ ...z })), [
      { monat: vm, planprodukt_id: v.planprodukt, stueck: 3, netto: 1200, bestellungen: 1 },
      { monat: vm, planprodukt_id: null, stueck: null, netto: 30, bestellungen: 1 },
    ])
    const [summe] = await h.sql<{ bestellungen: number; netto: number; steuer: number; brutto: number }[]>`
      select bestellungen, netto::float as netto, steuer::float as steuer, brutto::float as brutto
      from verkauf_ist_monate(3) where to_char(monat, 'YYYY-MM') = ${vm}`
    assert.deepEqual({ ...summe }, { bestellungen: 2, netto: 1230, steuer: 233.7, brutto: 1463.7 })
    // Das Ist je Planprodukt (0151) rechnet mit demselben Monatsbegriff.
    const [pp] = await h.sql<{ stueck: number; netto: number }[]>`
      select stueck::float as stueck, netto::float as netto from planprodukt_ist(3)
      where planprodukt_id = ${v.planprodukt} and to_char(monat, 'YYYY-MM') = ${vm}`
    assert.deepEqual({ ...pp }, { stueck: 3, netto: 1200 })
  })

  test('ein Monatsbegriff: eine Bestellung um 00:30 deutscher Zeit am Ersten gehört in den neuen Monat', async () => {
    // 00:30 in Deutschland ist 23:30 UTC am Vortag — nach UTC geschnitten läge sie im Vormonat.
    await bestellung(v.kabel, 1, 100, BERLIN(`${MONATSANFANG} + interval '30 minutes'`))
    const [lm, vm] = [await monat(0), await monat(-1)]
    const zeilen = await h.sql<{ monat: string; netto: number }[]>`
      select to_char(monat, 'YYYY-MM') as monat, netto::float as netto from verkauf_ist_monate(3) order by monat`
    assert.equal(zeilen.find((z) => z.monat === vm)?.netto, 1230, 'der Vormonat bleibt')
    assert.equal(zeilen.find((z) => z.monat === lm)?.netto, 100)
    // Die Umsatzsteuer schneidet genauso.
    const [ust] = await h.sql<{ umsatzsteuer: number }[]>`
      select umsatzsteuer::float as umsatzsteuer from ust_zahllast_vorschlag(date_trunc('month', bestelltag(now()))::date)`
    assert.equal(ust.umsatzsteuer, 19)
  })

  test('feste Einzahlungen: was nach dem Kontostand bestellt wurde, kommt mit dem Auszahlungsversatz', async () => {
    const wochen = async () =>
      (await h.sql<{ fest: number }[]>`
        select ein_fest::float as fest from finanz_cashflow('base', 'woche', 13, true) order by periode_start`).map((z) => z.fest)
    const summe = (x: number[]) => Math.round(x.reduce((a, b) => a + b, 0) * 100) / 100
    // Saubere Ausgangslage, unabhängig vom Tag im Monat: nur diese drei Bestellungen.
    await h.sql`update sales_orders set state = 'cancel'`
    await bestellung(v.he, 1, 400, `now() - interval '5 days'`) // 476 brutto
    await bestellung(v.kabel, 2, 100, `now() - interval '2 days'`) // 238 brutto
    await bestellung(v.kabel, 1, 100, `now()`) // 119 brutto

    // Ohne Kontostand gibt es keinen Anker: nur was ab heute bestellt wird, zählt.
    assert.equal(summe(await wochen()), 119)

    // Kontostand von vor drei Tagen: die Bestellung von vor fünf Tagen steckt darin, die beiden jüngeren kommen noch.
    const [konto] = await h.sql<{ id: string }[]>`insert into bankkonten (name) values ('Testkonto') returning id`
    await h.sql`insert into kontostaende (bankkonto_id, stichtag, saldo) values (${konto.id}, current_date - 3, 1000)`
    const w = await wochen()
    assert.equal(summe(w), 357)
    // Sieben Tage Versatz: die heutige Bestellung liegt immer in der nächsten Woche, nie in der laufenden.
    assert.ok(w[0] === 0 || w[0] === 238, `laufende Woche ohne die heutige Bestellung (${w[0]})`)
    assert.equal(summe(w.slice(0, 2)), 357, 'beide kommen binnen einer Woche')
    // Der Endsaldo: Anker + feste Einzahlungen − die Umsatzsteuer aller drei Bestellungen (133 €)
    // − Versand und Gebühren der beiden festen Bestellungen (9 % von 300 € netto).
    // Auch die Bestellung von vor fünf Tagen schuldet ihre USt — ihr Geld steckt im Kontostand, die Steuer noch nicht.
    const [ende] = await h.sql<{ endsaldo: number }[]>`
      select endsaldo::float as endsaldo from finanz_cashflow('base', 'woche', 13, true) order by periode_start desc limit 1`
    assert.equal(ende.endsaldo, 1000 + 357 - 133 - 27)
    // Die bisherigen Namen rechnen mit derselben Regel.
    const [alt] = await h.sql<{ ein: number }[]>`select sum(einzahlungen)::float as ein from finanz_prognose('base', 'woche', 13)`
    assert.equal(alt.ein, 357)

    // Kontostand von heute: alles bis heute steckt darin.
    await h.sql`insert into kontostaende (bankkonto_id, stichtag, saldo) values (${konto.id}, current_date, 1500)`
    assert.equal(summe(await wochen()), 0)
    await h.sql`delete from kontostaende where stichtag = current_date`
  })

  test('Plan zählt ab morgen; die Umsatzsteuer des laufenden Monats ist Ist bis heute plus Quote auf den Rest', async () => {
    const [t] = await h.sql<{ monat: string; tag: number; tage: number }[]>`
      select date_trunc('month', current_date)::date::text as monat,
             extract(day from current_date)::int as tag,
             extract(day from (date_trunc('month', current_date) + interval '1 month' - interval '1 day'))::int as tage`
    await h.sql`select plan_setzen(${t.monat}::date, 'base', 31000, 'test')`
    const rest = (31000 * (t.tage - t.tag)) / t.tage // Plan netto der Tage ab morgen

    const [c] = await h.sql<{ plan: number; fest: number; steuern: number }[]>`
      select sum(ein_plan)::float as plan, sum(ein_fest)::float as fest, sum(aus_steuern)::float as steuern
      from finanz_cashflow('base', 'monat', 12, true)`
    assert.ok(Math.abs(c.plan - rest * 1.19) < 0.05, `Plan nur für die Tage ab morgen: ${c.plan} statt ${rest * 1.19}`)
    assert.equal(c.fest, 357, 'das Ist der letzten Tage steht daneben, nicht doppelt')

    // Umsatzsteuer: Vormonat und laufender Monat aus dem Ist, der Rest des Monats aus dem Plan (Quote 19 %).
    const [ist] = await h.sql<{ vormonat: number; laufend: number }[]>`
      select (select zahllast from ust_zahllast_vorschlag((${t.monat}::date - interval '1 month')::date))::float as vormonat,
             (select zahllast from ust_zahllast_vorschlag(${t.monat}::date))::float as laufend`
    assert.ok(ist.vormonat + ist.laufend > 0, 'die Bestellungen der letzten Tage tragen Umsatzsteuer')
    const soll = ist.vormonat + ist.laufend + rest * 0.19
    assert.ok(Math.abs(c.steuern - soll) < 0.05, `USt = Ist + Quote auf den Rest: ${c.steuern} statt ${soll}`)

    // Steht der USt-Termin des Vormonats (Tageslauf am Monatsersten), ersetzt er das Ist — nichts zählt doppelt.
    await h.sql`select ust_vorschlag_uebernehmen((${t.monat}::date - interval '1 month')::date, 'test')`
    const [nachher] = await h.sql<{ steuern: number }[]>`
      select sum(aus_steuern)::float as steuern from finanz_cashflow('base', 'monat', 12, true)`
    assert.ok(Math.abs(nachher.steuern - soll) < 0.05, `mit Termin dieselbe Summe: ${nachher.steuern} statt ${soll}`)
  })
})
