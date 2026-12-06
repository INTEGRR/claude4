/**
 * Filterleiste „Versandbereit" gegen eine echte Datenbank (Entscheidungslog
 * 2026-12-06): Mit den vier alten Parametern (einzel, sku, land, produkt)
 * liefert die neue Auswertung dieselben Lieferungen wie die alte Funktion —
 * alte Links behalten ihre Bedeutung. Dazu: Positionen und Lieferland der
 * Zeilen, der Umschalter als Registry-Aktion.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_filterleiste_check'
const ADMIN = { name: 'filter-test', role: 'admin' as const }
let h: Harness
let nr = 0

before(async () => {
  h = await harnessStart(DATENBANK)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

/** Artikel mit einer Variante (SKU), 3 Stück am Lager. */
async function artikel(sku: string, gewicht = 400): Promise<{ variante: string; artikel: string }> {
  const sql = h.sql
  const [stueck] = await sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g)
    values (${`Filtertest ${sku}`}, ${stueck.id}, ${gewicht}) returning id`
  await sql`select generate_variants(${tpl.id})`
  const [variante] = await sql<{ id: string }[]>`
    update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  const [ort] = await sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
  const [zaehlung] = await sql<{ id: string }[]>`
    insert into inventory_counts (location_id, variant_id, counted_qty, book_qty)
    values (${ort.id}, ${variante.id}, 10, 0) returning id`
  await sql`select inventory_apply(${zaehlung.id}, 'test')`
  return { variante: variante.id, artikel: tpl.id }
}

/** Versandbereite Lieferung; `land` = Lieferland am Auftrag (null = nur am Kunden). */
async function lieferung(
  positionen: { variante: string; qty: number }[],
  land: string | null,
  kundenLand = 'DE',
): Promise<string> {
  const sql = h.sql
  const [kunde] = await sql<{ id: string }[]>`
    insert into partners (name, is_customer, street, house_number, zip, city, country_code)
    values (${`Filterkunde ${++nr}`}, true, 'Hauptstraße', '1', '10115', 'Berlin', ${kundenLand})
    returning id`
  const angelegt = await aktionAusfuehrenGeprueft('verkauf.auftrag_anlegen', { parameter: { partner_id: kunde.id } }, ADMIN)
  const auftrag = angelegt.recordId!
  for (const p of positionen) {
    await aktionAusfuehrenGeprueft(
      'verkauf.position_hinzufuegen',
      { recordId: auftrag, parameter: { variant_id: p.variante, qty: p.qty, price_unit: 10 } },
      ADMIN,
    )
  }
  await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: auftrag }, ADMIN)
  await sql`update sales_orders set ship_country_code = ${land} where id = ${auftrag}`
  const [p] = await sql<{ id: string; state: string }[]>`
    select id, state from stock_pickings where origin_model = 'sales_order' and origin_id = ${auftrag}`
  assert.equal(p.state, 'assigned', 'die Lieferung muss versandbereit sein')
  return p.id
}

describe('Filterleiste Versandbereit — alte Adressen, gleiche Lieferungen', () => {
  const l: Record<string, string> = {}
  const a: Record<string, { variante: string; artikel: string }> = {}

  test('Daten: Einzel- und Mehrpositionen, DE/AT/CH, verschiedene SKUs', async () => {
    a.kc = await artikel('FL-KC-ROT', 300)
    a.kc2 = await artikel('FL-KC-BLAU', 300)
    a.tast = await artikel('FL-TAST-01', 1800)
    l.de1 = await lieferung([{ variante: a.kc.variante, qty: 1 }], 'DE')
    l.de2 = await lieferung([{ variante: a.kc.variante, qty: 2 }], 'DE')
    l.at = await lieferung([{ variante: a.kc2.variante, qty: 1 }, { variante: a.tast.variante, qty: 1 }], 'AT')
    l.ch = await lieferung([{ variante: a.tast.variante, qty: 1 }], 'CH')
  })

  test('mit den vier alten Parametern dieselben Lieferungen wie die alte Funktion', async () => {
    const { versandbereitGeladen, versandbereitListe } = await import('../../src/modules/versand/regeln.ts')
    const { versandbereitEintraege } = await import('../../src/modules/versand/versandbereit-eintraege.ts')
    const { VERSANDBEREIT } = await import('../../src/modules/versand/versandbereit-definition.ts')
    const { leseAdresse } = await import('../../src/modules/listen/adresse.ts')
    const { filtere } = await import('../../src/modules/listen/auswerten.ts')
    const eintraege = await versandbereitEintraege((await versandbereitGeladen()).zeilen)
    assert.ok(eintraege.length >= 4)

    const werte = {
      einzel: ['', 'on'],
      sku: ['', 'fl-kc', 'FL-TAST', 'BLAU', 'gibtsnicht'],
      land: ['', 'DE', 'at', 'CH'],
      produkt: ['', 'V01PAK', 'V54EPAK', 'V53WPAK', 'V62KP'],
    }
    let faelle = 0
    for (const einzel of werte.einzel) {
      for (const sku of werte.sku) {
        for (const land of werte.land) {
          for (const produkt of werte.produkt) {
            const alt = (await versandbereitListe({ nurEinzelposition: einzel === 'on', sku, land, produkt })).zeilen.map((z) => z.picking_id)
            const gelesen = leseAdresse(VERSANDBEREIT, { einzel, sku, land, produkt })
            assert.deepEqual(gelesen.ignoriert, [])
            const neu = filtere(VERSANDBEREIT, eintraege, gelesen.zustand).map((e) => e.id)
            assert.deepEqual(neu, alt, `einzel=${einzel}&sku=${sku}&land=${land}&produkt=${produkt}`)
            faelle++
          }
        }
      }
    }
    assert.equal(faelle, 200)
  })

  test('Zeilen: Positionen, Stück, Lieferland normalisiert, Versandmethode', async () => {
    // Bewusste Abweichung von der alten Auswertung: „DEU" am Auftrag ist
    // Deutschland (Alpha-3 → Alpha-2 wie das Label) — alt traf land=DE sie nicht.
    l.deu = await lieferung([{ variante: a.kc2.variante, qty: 1 }], 'DEU')
    const { versandbereitGeladen } = await import('../../src/modules/versand/regeln.ts')
    const { versandbereitEintraege } = await import('../../src/modules/versand/versandbereit-eintraege.ts')
    const je = new Map((await versandbereitEintraege((await versandbereitGeladen()).zeilen)).map((e) => [e.id, e]))
    const at = je.get(l.at)!
    assert.equal(at.positionen.length, 2)
    assert.deepEqual(at.positionen.map((p) => p.sku).sort(), ['FL-KC-BLAU', 'FL-TAST-01'])
    assert.equal(at.positionen[0].artikelName.startsWith('Filtertest'), true)
    assert.equal(at.zone, 'eu')
    assert.equal(at.methode, 'V54EPAK')
    assert.equal(je.get(l.de2)?.stueck, 2)
    assert.equal(je.get(l.de2)?.positionen.length, 1, 'Menge 2 derselben Variante bleibt eine Position')
    assert.equal(je.get(l.deu)?.land, 'DE', 'Alpha-3 → Alpha-2')
    assert.equal(je.get(l.ch)?.zone, 'world')
    assert.equal(je.get(l.de1)?.kommissionierung, 'offen')
  })

  test('ohne Lieferland am Auftrag gilt das Land des Kunden — wie beim Label', async () => {
    const ohne = await lieferung([{ variante: a.kc.variante, qty: 1 }], null, 'CH')
    const { versandbereitGeladen } = await import('../../src/modules/versand/regeln.ts')
    const { versandbereitEintraege } = await import('../../src/modules/versand/versandbereit-eintraege.ts')
    const e = (await versandbereitEintraege((await versandbereitGeladen()).zeilen)).find((x) => x.id === ohne)!
    assert.equal(e.land, 'CH')
    assert.equal(e.methode, 'V53WPAK', 'Rückfallebene mit dem Land des Labels, nicht DE')
    // Regelvorschlag (vorschlaegeFuerPickings) rechnet dieselbe Zone.
    assert.equal(e.zeile.vorschlag?.zone, 'world')
  })

  test('Produktbaum: Artikel samt Varianten, unbekannte IDs fallen weg', async () => {
    const { produktBaum } = await import('../../src/modules/versand/versandbereit-eintraege.ts')
    const baum = await produktBaum([a.kc.artikel, '00000000-0000-4000-8000-000000000000'], [a.tast.variante])
    assert.deepEqual(baum.map((x) => x.id).sort(), [a.kc.artikel, a.tast.artikel].sort())
    assert.equal(baum.find((x) => x.id === a.kc.artikel)?.variantenAktiv, 1)
  })
})

describe('Umschalter der Filterleiste', () => {
  test('Standard aus; Registry-Aktion schaltet ein und aus', async () => {
    const lesen = async () =>
      (await h.sql<{ value: { versand?: boolean } }[]>`select value from settings where key = 'filterleiste'`)[0]?.value
    assert.notEqual((await lesen())?.versand, true, 'ohne Eintrag aus')
    await aktionAusfuehrenGeprueft('einstellungen.filterleiste_setzen', { parameter: { versand: true } }, ADMIN)
    assert.equal((await lesen())?.versand, true)
    await aktionAusfuehrenGeprueft('einstellungen.filterleiste_setzen', { parameter: { versand: false } }, ADMIN)
    assert.equal((await lesen())?.versand, false)
    await assert.rejects(
      aktionAusfuehrenGeprueft('einstellungen.filterleiste_setzen', { parameter: { versand: true } }, { name: 'lager', role: 'lager' as never }),
    )
  })
})
