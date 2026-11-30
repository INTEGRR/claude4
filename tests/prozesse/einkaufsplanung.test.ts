/**
 * Einkaufsplanung im Cashflow (0150) und EK-Preise je Stückliste
 * (Entscheidungslog 2026-11-30): Planbestellungen wirken in der Prognose wie
 * bestätigte Bestellungen (Zahlung im Zahlmonat, Wert im Deckungskonto —
 * vorgezogen, nicht verdoppelt), und die Sammelpflege der Einkaufspreise
 * bewertet vorhandenen Bestand, ohne Mengen oder den Shop anzufassen.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { RechteFehler, aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_einkaufsplanung_check'
const ADMIN = { name: 'plan-test', role: 'admin' as const }
let h: Harness

const aktion = (name: string, parameter: Record<string, unknown>, nutzer: Parameters<typeof aktionAusfuehrenGeprueft>[2] = ADMIN) =>
  aktionAusfuehrenGeprueft(name, { parameter }, nutzer)

/** Erster Tag des n-ten Folgemonats (die Datenbank ist die Uhr). */
async function monat(n: number): Promise<string> {
  const [r] = await h.sql<{ d: string }[]>`
    select (date_trunc('month', current_date) + make_interval(months => ${n}))::date::text as d`
  return r.d
}

interface Zeile {
  von: string
  bestellungen: number
  quote: number
  auszahlungen: number
  endsaldo: number
}
async function prognose(mitPlanung: boolean): Promise<Zeile[]> {
  return h.sql<Zeile[]>`
    select periode_start::text as von, aus_bestellungen::float as bestellungen,
           aus_variable_quote::float as quote, auszahlungen::float as auszahlungen, endsaldo::float as endsaldo
    from finanz_prognose_kern('base', 'monat', 12, ${mitPlanung}) order by periode_start`
}

/** Lagerartikel mit einer Variante und bewertetem Bestand zum Preis 0 (so stehen die 1800-Teile im Betrieb). */
async function artikel(name: string, sku: string, bestand: number, ek = 0): Promise<{ template: string; variante: string }> {
  const [tpl] = await h.sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, standard_cost, can_be_purchased)
    values (${name}, (select id from uoms where name = 'Stück'), ${ek}, true) returning id`
  await h.sql`select generate_variants(${tpl.id})`
  const [v] = await h.sql<{ id: string }[]>`
    update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  if (bestand > 0) {
    await h.sql`select valuation_apply(${v.id}, null, 'revaluation', ${bestand}, 0, null, 'Testbestand ohne Preis')`
  }
  return { template: tpl.id, variante: v.id }
}

// EINE Wegwerf-Datenbank für die ganze Datei: der App-Client hängt an der
// Datenbank, mit der er zuerst verbunden wurde.
before(async () => {
  h = await harnessStart(DATENBANK)
})
after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Einkaufsplanung im Cashflow', () => {
  before(async () => {
    // Ruhige Ausgangslage: nur Planumsatz und Wareneinsatz-Quote, sonst keine Flüsse.
    await h.sql`
      insert into settings (key, value)
      values ('finanzen', ${h.sql.json({ wareneinsatz_pct: 50, versand_pct: 0, fees_pct: 0, ust_zahllast_quote_pct: 0 })})
      on conflict (key) do update set value = excluded.value`
    for (let m = 0; m < 12; m++) {
      await h.sql`select plan_setzen(${await monat(m)}::date, 'base', 10000, 'test')`
    }
  })

  test('ohne Planbestellung rechnen beide Wege gleich', async () => {
    assert.deepEqual(await prognose(true), await prognose(false))
  })

  test('eine Planbestellung zählt im Zahlmonat — und zieht den Wareneinkauf vor, statt ihn zu verdoppeln', async () => {
    const zahltag = await monat(3)
    const r = await aktion('finanzen.planbestellung_anlegen', {
      bezeichnung: 'Nachbestellung Gehäuse',
      betrag: 6000,
      zahlung_am: zahltag,
    })
    assert.match(r.text ?? '', /Planbestellung „Nachbestellung Gehäuse" über 6\.000,00\s€ zum/)

    const mit = await prognose(true)
    const ohne = await prognose(false)
    const i = mit.findIndex((z) => z.von === zahltag)
    assert.equal(mit[i].bestellungen, 6000, 'die Zahlung steht im Zahlmonat unter Bestellungen')
    assert.equal(ohne[i].bestellungen, 0)

    // Der Wert deckt wie eine bestätigte Bestellung: die Quote kauft um genau
    // diesen Betrag weniger nach — die Summe aller Auszahlungen bleibt gleich.
    const summe = (zeilen: Zeile[], feld: 'quote' | 'auszahlungen') =>
      Math.round(zeilen.reduce((s, z) => s + z[feld], 0) * 100) / 100
    assert.equal(summe(ohne, 'quote') - summe(mit, 'quote'), 6000)
    assert.equal(summe(mit, 'auszahlungen'), summe(ohne, 'auszahlungen'))
    assert.equal(mit.at(-1)!.endsaldo, ohne.at(-1)!.endsaldo, 'am Ende des Zeitraums steht dieselbe Kasse')

    // Die bestehende Funktion (Seite, Fremdkapitalbedarf, KI) rechnet MIT Planung.
    const [alt] = await h.sql<{ b: number }[]>`
      select aus_bestellungen::float as b from finanz_prognose('base', 'monat') where periode_start = ${zahltag}::date`
    assert.equal(alt.b, 6000)
  })

  test('verschieben ändert den Monat, entfernen nimmt sie aus der Prognose', async () => {
    const [p] = await h.sql<{ id: string }[]>`select id from planbestellungen`
    const neu = await monat(5)
    const r = await aktion('finanzen.planbestellung_verschieben', { planbestellung_id: p.id, zahlung_am: neu })
    assert.match(r.text ?? '', /verschoben/)
    const mit = await prognose(true)
    const vorher = await monat(3)
    assert.equal(mit.find((z) => z.von === neu)?.bestellungen, 6000)
    assert.equal(mit.find((z) => z.von === vorher)?.bestellungen ?? 0, 0)

    await aktion('finanzen.planbestellung_entfernen', { planbestellung_id: p.id })
    assert.deepEqual(await prognose(true), await prognose(false))
    await assert.rejects(
      aktion('finanzen.planbestellung_entfernen', { planbestellung_id: p.id }),
      /gibt es nicht mehr/,
    )
    await assert.rejects(
      aktion('finanzen.planbestellung_verschieben', { planbestellung_id: p.id, zahlung_am: neu }),
      /gibt es nicht mehr/,
    )
  })

  test('nach dem Zeitraum geplant: weder Zahlung noch Deckung in der Prognose', async () => {
    const r = await aktion('finanzen.planbestellung_anlegen', {
      bezeichnung: 'Übernächstes Jahr',
      betrag: 9000,
      zahlung_am: await monat(14),
    })
    assert.deepEqual(await prognose(true), await prognose(false))
    await aktion('finanzen.planbestellung_entfernen', { planbestellung_id: r.recordId! })
  })

  test('aus Artikel × Menge: der Einkaufspreis des Artikels rechnet den Betrag', async () => {
    const pcb = await artikel('Native 1800 PCB HE', 'PCB-HE-TEST', 0, 45)
    const r = await aktion('finanzen.planbestellung_anlegen', {
      variant_id: pcb.variante,
      menge: 72,
      zahlung_am: await monat(2),
    })
    const [p] = await h.sql<{ bezeichnung: string; menge: number; preis: number; betrag: number; erstellt_von: string }[]>`
      select bezeichnung, menge::float as menge, preis::float as preis, betrag::float as betrag, erstellt_von
      from planbestellungen where id = ${r.recordId!}`
    assert.deepEqual(p, {
      bezeichnung: 'PCB-HE-TEST · Native 1800 PCB HE × 72',
      menge: 72,
      preis: 45,
      betrag: 3240,
      erstellt_von: 'plan-test',
    })
    await aktion('finanzen.planbestellung_entfernen', { planbestellung_id: r.recordId! })

    // Ohne Einkaufspreis gibt es keinen Betrag — das sagt die Aktion, statt 0 € einzuplanen.
    const ohnePreis = await artikel('Native 1800 Case Black', 'CS-TEST', 0, 0)
    await assert.rejects(
      aktion('finanzen.planbestellung_anlegen', { variant_id: ohnePreis.variante, menge: 100, zahlung_am: await monat(2) }),
      /kein Einkaufspreis hinterlegt/,
    )
  })

  test('ein Zahltag in der Vergangenheit wird abgewiesen', async () => {
    const [g] = await h.sql<{ d: string }[]>`select (current_date - 1)::text as d`
    await assert.rejects(
      aktion('finanzen.planbestellung_anlegen', { bezeichnung: 'Gestern', betrag: 100, zahlung_am: g.d }),
      /Vergangenheit/,
    )
    const [n] = await h.sql<{ n: number }[]>`select count(*)::int as n from planbestellungen`
    assert.equal(n.n, 0)
  })

  test('geplant wird nur mit Zugriff auf die Finanzen', async () => {
    await assert.rejects(
      aktion('finanzen.planbestellung_anlegen', { bezeichnung: 'x', betrag: 1, zahlung_am: await monat(1) }, { name: 'lager', role: 'lager' }),
      RechteFehler,
    )
  })

  test('eine Planbestellung legt nichts im Einkauf und nichts im Lager an', async () => {
    const [vorher] = await h.sql<{ po: number; moves: number; jobs: number }[]>`
      select (select count(*) from purchase_orders)::int as po, (select count(*) from stock_moves)::int as moves,
             (select count(*) from integration_jobs)::int as jobs`
    const pcb = await h.sql<{ id: string }[]>`select id from product_variants where sku = 'PCB-HE-TEST'`
    const r = await aktion('finanzen.planbestellung_anlegen', { variant_id: pcb[0].id, menge: 10, zahlung_am: await monat(1) })
    const [nachher] = await h.sql<{ po: number; moves: number; jobs: number }[]>`
      select (select count(*) from purchase_orders)::int as po, (select count(*) from stock_moves)::int as moves,
             (select count(*) from integration_jobs)::int as jobs`
    assert.deepEqual(nachher, vorher)
    await aktion('finanzen.planbestellung_entfernen', { planbestellung_id: r.recordId! })
  })
})

describe('EK-Preise je Stückliste: Sammelpflege', () => {
  test('mehrere Preise in einem Zug — vorhandener Bestand wird zum neuen Preis bewertet, Mengen bleiben', async () => {
    const pcb = await artikel('Native 1800 PCB HE', 'PCB-HE-1800', 150)
    const plate = await artikel('Native 1800 Plate PC', 'MP-P-1800', 200)
    const kabel = await artikel('USB-C Kabel', 'CBL-USBC', 0)
    const [jobsVorher] = await h.sql<{ n: number }[]>`select count(*)::int as n from integration_jobs`

    const r = await aktion('produkte.ek_preise_setzen', {
      preise: [
        { template_id: pcb.template, preis: 45 },
        { template_id: plate.template, preis: 10 },
        { template_id: kabel.template, preis: 2.5 },
      ],
    })
    assert.match(r.text ?? '', /3 Einkaufspreise gespeichert — der Bestand von 2 Artikeln ist zum neuen Preis bewertet/)

    const stand = await h.sql<{ sku: string; std: number; menge: number; wert: number; gld: number }[]>`
      select pv.sku, pt.standard_cost::float as std, pv.valued_qty::float as menge,
             pv.valuation_total::float as wert, pv.moving_avg_cost::float as gld
      from product_variants pv join product_templates pt on pt.id = pv.template_id
      where pv.sku in ('PCB-HE-1800', 'MP-P-1800', 'CBL-USBC') order by pv.sku`
    assert.deepEqual([...stand], [
      { sku: 'CBL-USBC', std: 2.5, menge: 0, wert: 0, gld: 2.5 },
      { sku: 'MP-P-1800', std: 10, menge: 200, wert: 2000, gld: 10 },
      { sku: 'PCB-HE-1800', std: 45, menge: 150, wert: 6750, gld: 45 },
    ])
    // Wertschicht statt Mengenbuchung: die Neubewertung trägt Menge 0.
    const schichten = await h.sql<{ quantity: number; value: number }[]>`
      select quantity::float as quantity, value::float as value from stock_valuation_layers
      where variant_id = ${pcb.variante} and note like 'Neubewertung%'`
    assert.deepEqual([...schichten], [{ quantity: 0, value: 6750 }])
    // Verlauf am Artikel, nichts an den Shop.
    const [log] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from audit_log
      where model = 'product_template' and record_id = ${pcb.template}
        and message like 'Einkaufspreis (Standard): 0,00%→ 45,00%(Sammelpflege)'`
    assert.equal(log.n, 1)
    const [jobsNachher] = await h.sql<{ n: number }[]>`select count(*)::int as n from integration_jobs`
    assert.equal(jobsNachher.n, jobsVorher.n, 'der Einkaufspreis ist kein Shop-Feld')
  })

  test('unverändert, auf den Cent, und 0 wertet nichts ab', async () => {
    const [pcb] = await h.sql<{ template: string; variante: string }[]>`
      select template_id as template, id as variante from product_variants where sku = 'PCB-HE-1800'`
    const gleich = await aktion('produkte.ek_preise_setzen', { preise: [{ template_id: pcb.template, preis: 45 }] })
    assert.match(gleich.text ?? '', /Keine Änderung/)

    // Mehr als zwei Nachkommastellen: gespeichert wird der Cent — ohne Scheinänderung im Verlauf.
    const cent = await aktion('produkte.ek_preise_setzen', { preise: [{ template_id: pcb.template, preis: 45.004 }] })
    assert.match(cent.text ?? '', /Keine Änderung/)

    await aktion('produkte.ek_preise_setzen', { preise: [{ template_id: pcb.template, preis: 0 }] })
    const [danach] = await h.sql<{ std: number; wert: number }[]>`
      select pt.standard_cost::float as std, pv.valuation_total::float as wert
      from product_variants pv join product_templates pt on pt.id = pv.template_id where pv.id = ${pcb.variante}`
    assert.deepEqual(danach, { std: 0, wert: 6750 }, 'ein leerer Preis heißt unbekannt, nicht wertlos')
  })

  test('alles oder nichts: ein unbekannter Artikel verhindert die ganze Übernahme', async () => {
    const [plate] = await h.sql<{ template: string }[]>`
      select template_id as template from product_variants where sku = 'MP-P-1800'`
    await assert.rejects(
      aktion('produkte.ek_preise_setzen', {
        preise: [
          { template_id: plate.template, preis: 12 },
          { template_id: '11111111-1111-4111-8111-111111111111', preis: 5 },
        ],
      }),
      /existiert nicht mehr/,
    )
    const [p] = await h.sql<{ std: number }[]>`
      select standard_cost::float as std from product_templates where id = ${plate.template}`
    assert.equal(p.std, 10, 'der erste Preis der Liste wurde nicht gespeichert')

    await assert.rejects(
      aktion('produkte.ek_preise_setzen', {
        preise: [
          { template_id: plate.template, preis: 12 },
          { template_id: plate.template, preis: 13 },
        ],
      }),
      /doppelt/,
    )
  })

  test('Werker setzen keine Einkaufspreise', async () => {
    const [plate] = await h.sql<{ template: string }[]>`
      select template_id as template from product_variants where sku = 'MP-P-1800'`
    for (const role of ['lager', 'fertigung'] as const) {
      await assert.rejects(
        aktion('produkte.ek_preise_setzen', { preise: [{ template_id: plate.template, preis: 99 }] }, { name: role, role }),
        RechteFehler,
      )
    }
  })
})
