/**
 * Umsatzplan je Produkt (0151, Entscheidungslog 2026-11-30): Planprodukte
 * mit Artikeln, Preis aus dem Ist, Mengen je Monat und Szenario — und die
 * Summe als Handwert im Umsatzplan, mit dem der Cashflow rechnet.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { RechteFehler, aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_produktplan_check'
const ADMIN = { name: 'plan-test', role: 'admin' as const }
let h: Harness

const aktion = (name: string, parameter: Record<string, unknown>, nutzer: Parameters<typeof aktionAusfuehrenGeprueft>[2] = ADMIN) =>
  aktionAusfuehrenGeprueft(name, { parameter }, nutzer)

/** JJJJ-MM des n-ten Monats ab dem laufenden (negativ = Vergangenheit). */
async function monat(n: number): Promise<string> {
  const [r] = await h.sql<{ m: string }[]>`
    select to_char(date_trunc('month', current_date) + make_interval(months => ${n}), 'YYYY-MM') as m`
  return r.m
}

async function artikel(name: string): Promise<{ template: string; variante: string }> {
  const [tpl] = await h.sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, can_be_sold)
    values (${name}, (select id from uoms where name = 'Stück'), true) returning id`
  await h.sql`select generate_variants(${tpl.id})`
  const [v] = await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${tpl.id} limit 1`
  return { template: tpl.id, variante: v.id }
}

/** Bestätigter Auftrag im n-ten Monat (0 = laufender) mit einer Zeile, Preis netto. */
async function verkauf(variante: string, stueck: number, preis: number, monatVersatz: number, state = 'sale') {
  const [kunde] = await h.sql<{ id: string }[]>`
    insert into partners (name, is_customer) values ('Testkunde', true) returning id`
  const [so] = await h.sql<{ id: string }[]>`
    insert into sales_orders (number, partner_id, state, order_date)
    values (next_sequence('sale'), ${kunde.id}, ${state}::sale_state,
            date_trunc('month', current_date) + make_interval(months => ${monatVersatz}) + interval '2 days')
    returning id`
  await h.sql`
    insert into sales_order_lines (order_id, variant_id, name, qty, uom_id, price_unit)
    values (${so.id}, ${variante}, 'Zeile', ${stueck}, (select id from uoms where name = 'Stück'), ${preis})`
}

async function umsatzplan(m: string): Promise<Record<string, { wert: number; quelle: string }>> {
  const zeilen = await h.sql<{ szenario: string; wert: number; quelle: string }[]>`
    select szenario, umsatz_netto::float as wert, quelle from umsatzplan where to_char(monat, 'YYYY-MM') = ${m}`
  return Object.fromEntries(zeilen.map((z) => [z.szenario, { wert: Number(z.wert), quelle: z.quelle }]))
}

describe('Umsatzplan je Produkt', () => {
  let he: string
  let n75: string
  let rest: string
  let heGruen: { template: string; variante: string }
  let heSchwarz: { template: string; variante: string }
  let n75Artikel: { template: string; variante: string }

  before(async () => {
    h = await harnessStart(DATENBANK)
    heGruen = await artikel('NATIVE 1800 HE Emerald Green')
    heSchwarz = await artikel('NATIVE 1800 HE Plague Black')
    n75Artikel = await artikel('NATIVE 75')
    // Ist: zwei volle Monate und der laufende; ein stornierter Auftrag zählt nicht.
    await verkauf(heGruen.variante, 10, 400, -2)
    await verkauf(heSchwarz.variante, 20, 430, -1)
    await verkauf(heSchwarz.variante, 4, 420, 0)
    await verkauf(heGruen.variante, 99, 1, -1, 'cancel')
    await verkauf(n75Artikel.variante, 30, 240, -1)
  })
  after(async () => {
    await harnessEnde(h, DATENBANK)
  })

  test('anlegen: mehrere Artikel zählen als ein Planprodukt, der Preis kommt aus dem Ist', async () => {
    const r = await aktion('finanzen.planprodukt_anlegen', {
      name: 'Native 1800 HE',
      template_ids: [heGruen.template, heSchwarz.template],
    })
    he = r.recordId!
    // (10×400 + 20×430 + 4×420) / 34 Stück = 14.280 / 34
    assert.match(r.text ?? '', /Nettopreis 420,00\s€ \(Schnitt aus dem Ist\)/)
    const ist = await h.sql<{ monat: string; stueck: number; netto: number }[]>`
      select to_char(monat, 'YYYY-MM') as monat, stueck::float as stueck, netto::float as netto
      from planprodukt_ist(3) where planprodukt_id = ${he} order by monat`
    assert.deepEqual([...ist], [
      { monat: await monat(-2), stueck: 10, netto: 4000 },
      { monat: await monat(-1), stueck: 20, netto: 8600 },
      { monat: await monat(0), stueck: 4, netto: 1680 },
    ])
  })

  test('ein Artikel zählt nur in einem Planprodukt, ein Name nur einmal', async () => {
    await assert.rejects(
      aktion('finanzen.planprodukt_anlegen', { name: 'HE doppelt', template_ids: [heGruen.template] }),
      /Schon in einem anderen Planprodukt: „NATIVE 1800 HE Emerald Green" \(Native 1800 HE\)/,
    )
    await assert.rejects(aktion('finanzen.planprodukt_anlegen', { name: 'native 1800 he' }), /gibt es schon/)
    const [n] = await h.sql<{ n: number }[]>`select count(*)::int as n from planprodukte`
    assert.equal(n.n, 1, 'nichts halb Angelegtes')
  })

  test('Mengen für einen Zeitraum: die Summe steht als Handwert im Umsatzplan', async () => {
    const von = await monat(0)
    const bis = await monat(12)
    const r = await aktion('finanzen.planprodukt_mengen_setzen', {
      planprodukt_id: he, von, bis, worst: 10, base: 25, best: 40,
    })
    assert.match(r.text ?? '', /Planmengen für 13 Monate gesetzt/)
    assert.deepEqual(await umsatzplan(await monat(3)), {
      worst: { wert: 4200, quelle: 'manuell' },
      base: { wert: 10500, quelle: 'manuell' },
      best: { wert: 16800, quelle: 'manuell' },
    })
    // Die Vorschlags-Automatik fasst diese Monate nicht mehr an.
    await h.sql`select umsatzplan_fuellen('test')`
    assert.equal((await umsatzplan(await monat(3))).base.wert, 10500)
  })

  test('zweites Produkt und ein Pauschalbetrag addieren sich; eine einzelne Zelle lässt sich überschreiben', async () => {
    const r75 = await aktion('finanzen.planprodukt_anlegen', {
      name: 'Native 75', template_ids: [n75Artikel.template], preis_netto: 250,
    })
    n75 = r75.recordId!
    const rRest = await aktion('finanzen.planprodukt_anlegen', { name: 'Übriges Sortiment', art: 'pauschal' })
    rest = rRest.recordId!
    assert.match(rRest.text ?? '', /die Menge ist der Nettobetrag je Monat/)

    const von = await monat(0)
    const bis = await monat(12)
    await aktion('finanzen.planprodukt_mengen_setzen', { planprodukt_id: n75, von, bis, base: 30 })
    await aktion('finanzen.planprodukt_mengen_setzen', { planprodukt_id: rest, von, bis, base: 3000 })
    // 25 × 420 + 30 × 250 + 3.000
    assert.equal((await umsatzplan(await monat(4))).base.wert, 21000)
    // Ohne eigene Worst-/Best-Menge gilt die Basis des Produkts — sonst läge „Best" unter „Basis".
    assert.equal((await umsatzplan(await monat(4))).worst.wert, 10 * 420 + 7500 + 3000)
    assert.equal((await umsatzplan(await monat(4))).best.wert, 40 * 420 + 7500 + 3000)

    const einzel = await monat(5)
    await aktion('finanzen.planprodukt_mengen_setzen', { planprodukt_id: he, von: einzel, bis: einzel, base: 60 })
    assert.equal((await umsatzplan(einzel)).base.wert, 60 * 420 + 7500 + 3000)
    assert.equal((await umsatzplan(await monat(4))).base.wert, 21000, 'die Nachbarmonate bleiben')
  })

  test('ein neuer Preis rechnet den Umsatzplan aller Monate neu', async () => {
    await aktion('finanzen.planprodukt_aendern', { planprodukt_id: he, preis_netto: 400 })
    assert.equal((await umsatzplan(await monat(4))).base.wert, 25 * 400 + 7500 + 3000)
    assert.equal((await umsatzplan(await monat(4))).best.wert, 40 * 400 + 7500 + 3000)
    // Nur die angegebenen Felder ändern sich: Name und Artikel bleiben.
    const [p] = await h.sql<{ name: string; n: number }[]>`
      select p.name, (select count(*)::int from planprodukt_artikel a where a.planprodukt_id = p.id) as n
      from planprodukte p where p.id = ${he}`
    assert.deepEqual({ ...p }, { name: 'Native 1800 HE', n: 2 })
  })

  test('der Cashflow rechnet mit dem Planumsatz der Produkte', async () => {
    const m = await monat(4)
    const [z] = await h.sql<{ ein: number }[]>`
      select einzahlungen::float as ein from finanz_prognose('base', 'monat')
      where to_char(periode_start, 'YYYY-MM') = ${m}`
    // Planumsatz netto × 1,19 (Zahlungsversatz 0 im frischen System)
    assert.equal(Math.round(z.ein), Math.round((25 * 400 + 7500 + 3000) * 1.19))
  })

  test('Artikel umhängen und entfernen: der Umsatzplan folgt den übrigen Produkten', async () => {
    // Einen HE-Artikel zum Native-75-Produkt umzuhängen geht erst, wenn er dort frei ist.
    await assert.rejects(
      aktion('finanzen.planprodukt_aendern', { planprodukt_id: n75, template_ids: [n75Artikel.template, heGruen.template] }),
      /Schon in einem anderen Planprodukt/,
    )
    await aktion('finanzen.planprodukt_aendern', { planprodukt_id: he, template_ids: [heSchwarz.template] })
    await aktion('finanzen.planprodukt_aendern', { planprodukt_id: n75, template_ids: [n75Artikel.template, heGruen.template] })

    const r = await aktion('finanzen.planprodukt_entfernen', { planprodukt_id: he })
    assert.match(r.text ?? '', /entfernt/)
    assert.equal((await umsatzplan(await monat(4))).base.wert, 7500 + 3000)
    assert.equal((await umsatzplan(await monat(4))).worst.wert, 7500 + 3000, 'auch Worst rechnet ohne das entfernte Produkt')
    const [reste] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from planprodukt_mengen where planprodukt_id = ${he}`
    assert.equal(reste.n, 0)
    await assert.rejects(aktion('finanzen.planprodukt_entfernen', { planprodukt_id: he }), /gibt es nicht mehr/)
  })

  test('vergangene Monate sind Ist — dort wird nicht geplant', async () => {
    const alt = await monat(-1)
    await assert.rejects(
      aktion('finanzen.planprodukt_mengen_setzen', { planprodukt_id: n75, von: alt, bis: alt, base: 5 }),
      /vergangene Monate sind Ist/,
    )
    await assert.rejects(
      aktion('finanzen.planprodukt_mengen_setzen', { planprodukt_id: n75, von: await monat(0), bis: await monat(40), base: 5 }),
      /Höchstens 36 Monate/,
    )
  })

  test('geplant wird nur mit Zugriff auf die Finanzen', async () => {
    await assert.rejects(
      aktion('finanzen.planprodukt_anlegen', { name: 'x' }, { name: 'lager', role: 'lager' }),
      RechteFehler,
    )
  })
})
