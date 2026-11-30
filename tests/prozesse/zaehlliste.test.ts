/**
 * Montage-Zählliste (Entscheidungslog 2026-11-30): die druckbare Strichliste
 * liest die offenen Fertigungsaufträge mit den Teilen aus ihrem
 * Komponentenverbrauch — Plate, PCB und Switches je Auftrag, Split Space aus
 * dem Merkmal der Variante.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { montageZaehlliste } from '../../src/modules/fertigung/zaehlliste.ts'

const DATENBANK = 'erp_zaehlliste_check'
const ADMIN = { name: 'zaehlliste-test', role: 'admin' as const }
let h: Harness
const v: Record<string, string> = {}
const mo: Record<string, string> = {}

const aktion = (name: string, recordId: string | undefined, parameter: Record<string, unknown> = {}) =>
  aktionAusfuehrenGeprueft(name, { recordId, parameter }, ADMIN)

async function teil(name: string, sku: string): Promise<string> {
  const r = await aktion('produkte.produkt_anlegen', undefined, {
    name, sku, verkaufbar: false, einkaufbar: true, route: 'kaufen', attribute: [],
  })
  return (await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${r.recordId!}`)[0].id
}

const ptav = async (template: string, wert: string) =>
  (await h.sql<{ id: string }[]>`
    select ptav.id from product_template_attribute_values ptav
    join product_template_attribute_lines al on al.id = ptav.line_id
    join product_attribute_values av on av.id = ptav.value_id
    where al.template_id = ${template} and av.name = ${wert}`)[0].id

/** Die Variante mit genau diesen Merkmalwerten. */
const variante = async (template: string, werte: string[]) =>
  (await h.sql<{ id: string }[]>`
    select pv.id from product_variants pv
    where pv.template_id = ${template} and pv.active
      and (select array_agg(av.name)
             from product_variant_attribute_values pvav
             join product_template_attribute_values x on x.id = pvav.ptav_id
             join product_attribute_values av on av.id = x.value_id
            where pvav.variant_id = pv.id) @> ${werte}::text[]`)[0].id

/** Fertigungsauftrag anlegen und bestätigen; liefert die ID. */
async function auftrag(variantId: string, menge: number): Promise<string> {
  const r = await aktion('fertigung.auftrag_anlegen', undefined, { variant_id: variantId, qty: menge })
  await h.sql`update manufacturing_orders set state = 'confirmed' where id = ${r.recordId!} and state = 'draft'`
  return r.recordId!
}

before(async () => {
  h = await harnessStart(DATENBANK)
  v.pc = await teil('Native 1800 Mounting Plate PC', 'MP-P-T-001')
  v.fr4 = await teil('Native 1800 Mounting Plate FR4', 'MP-F-T-001')
  v.pcb = await teil('Native 1800 PCB HE', 'PCB-HE-T-001')
  v.tochter = await teil('Native 1800 USB Daughter Board', 'PCB-DB-T-001')
  v.silent = await teil('Gateron Jade Silent HE Switch', 'SW-GT-JSI-T')
  v.max = await teil('Gateron Jade Max HE Switch', 'SW-GT-JMX-T')
  v.schraube = await teil('Schraube M2', 'SCR-T-001')

  const brett = await aktion('produkte.produkt_anlegen', undefined, {
    name: 'NATIVE 1800 HE (QWERTZ) Plague Black', verkaufspreis: 249, verkaufbar: true, einkaufbar: false, route: 'fertigen',
    attribute: [
      { name: 'Mounting Plate', werte: [{ name: 'FR4' }, { name: 'PC' }] },
      { name: 'Switches', werte: [{ name: 'Gateron - Jade Silent' }, { name: 'Gateron - Jade Max' }] },
      { name: 'Keycaps', werte: [{ name: 'Standard' }, { name: 'Standard Split Space' }] },
    ],
  })
  v.brett = brett.recordId!
  const bom = await aktion('fertigung.stueckliste_anlegen', undefined, { template_id: v.brett, qty: 1 })
  const position = (teilId: string, qty: number, werte: string[] = []) =>
    Promise.all(werte.map((w) => ptav(v.brett, w))).then((ptav_ids) =>
      aktion('fertigung.stueckliste_position_hinzufuegen', bom.recordId, { component_variant_id: teilId, qty, ptav_ids }))
  await position(v.pcb, 1)
  await position(v.tochter, 1)
  await position(v.schraube, 12)
  await position(v.pc, 1, ['PC'])
  await position(v.fr4, 1, ['FR4'])
  await position(v.silent, 105, ['Gateron - Jade Silent'])
  await position(v.max, 105, ['Gateron - Jade Max'])

  // Etwas Gefertigtes, das keine Tastatur-Unit ist.
  const set = await aktion('produkte.produkt_anlegen', undefined, {
    name: 'Schrauben-Set', verkaufspreis: 5, verkaufbar: true, einkaufbar: false, route: 'fertigen', attribute: [],
  })
  const setBom = await aktion('fertigung.stueckliste_anlegen', undefined, { template_id: set.recordId, qty: 1 })
  await aktion('fertigung.stueckliste_position_hinzufuegen', setBom.recordId, { component_variant_id: v.schraube, qty: 20, ptav_ids: [] })
  v.set = (await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${set.recordId!}`)[0].id
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Montage-Zählliste', () => {
  test('je Plate die Switches, je Unit mit und ohne Split Space — aus den Teilen der Aufträge', async () => {
    mo.a = await auftrag(await variante(v.brett, ['PC', 'Gateron - Jade Silent', 'Standard']), 3)
    await auftrag(await variante(v.brett, ['PC', 'Gateron - Jade Silent', 'Standard Split Space']), 2)
    await auftrag(await variante(v.brett, ['FR4', 'Gateron - Jade Max', 'Standard']), 1)
    await auftrag(v.set, 4)

    const l = await montageZaehlliste()
    assert.deepEqual([l.gesamt, l.ohne, l.auftraege, l.angehalten, l.maxSoll], [6, 4, 4, 0, 5])
    assert.deepEqual(l.plates.map((g) => [g.titel, g.soll, g.zeilen.map((z) => [z.label, z.soll, z.neben])]), [
      ['Native 1800 Mounting Plate PC', 5, [['Gateron Jade Silent HE Switch', 5, ['SW-GT-JSI-T', 'davon 2 mit Split Space']]]],
      ['Native 1800 Mounting Plate FR4', 1, [['Gateron Jade Max HE Switch', 1, ['SW-GT-JMX-T']]]],
    ])
    // Das Daughter Board trägt PCB- in der Nummer, gehört aber nicht in den Namen der Unit.
    assert.deepEqual(l.units.map((g) => [g.titel, g.soll, g.zeilen.map((z) => [z.label, z.split, z.soll])]), [
      ['Native 1800 PCB HE · Native 1800 Mounting Plate PC', 5, [
        ['Gateron Jade Silent HE Switch', false, 3],
        ['Gateron Jade Silent HE Switch', true, 2],
      ]],
      ['Native 1800 PCB HE · Native 1800 Mounting Plate FR4', 1, [['Gateron Jade Max HE Switch', false, 1]]],
    ])
  })

  test('gebaut zählt nicht mehr; Entwurf und Storno zählen nie', async () => {
    await h.sql`update manufacturing_orders set qty_produced = 1, state = 'progress' where id = ${mo.a}`
    const entwurf = await aktion('fertigung.auftrag_anlegen', undefined, {
      variant_id: await variante(v.brett, ['FR4', 'Gateron - Jade Silent', 'Standard']), qty: 9,
    })
    await h.sql`update manufacturing_orders set state = 'draft' where id = ${entwurf.recordId!}`
    let l = await montageZaehlliste()
    assert.deepEqual([l.gesamt, l.plates[0].soll, l.units[0].zeilen[0].soll], [5, 4, 2])
    assert.equal(l.plates.some((g) => g.zeilen.some((z) => z.soll === 9)), false, 'der Entwurf steht nicht in der Liste')

    await h.sql`update manufacturing_orders set state = 'cancel' where id = ${mo.a}`
    l = await montageZaehlliste()
    assert.deepEqual(l.units[0].zeilen.map((z) => [z.split, z.soll]), [[true, 2]])
  })

  test('im Shop angehalten: nicht in der Liste, aber als Zahl dabei — wie in der Montage-Übersicht', async () => {
    const [kunde] = await h.sql<{ id: string }[]>`insert into partners (name, is_customer) values ('Halt-Kunde', true) returning id`
    const [so] = await h.sql<{ id: string }[]>`
      insert into sales_orders (number, partner_id, state, shopify_halt)
      values (next_sequence('sale'), ${kunde.id}, 'sale', true) returning id`
    const halt = await auftrag(await variante(v.brett, ['PC', 'Gateron - Jade Max', 'Standard']), 7)
    await h.sql`update manufacturing_orders set sales_order_id = ${so.id} where id = ${halt}`
    const l = await montageZaehlliste()
    assert.equal(l.angehalten, 7)
    assert.equal(l.gesamt, 3, 'die sieben angehaltenen Stück zählen nicht mit')
    await h.sql`update sales_orders set shopify_halt = false where id = ${so.id}`
    assert.equal((await montageZaehlliste()).gesamt, 10)
  })
})
