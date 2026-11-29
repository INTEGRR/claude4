/**
 * Artikelbilder (Entscheidungslog 2026-11-29, Migration 0149): Bilder aus dem
 * Shop holen, am Packtisch zeigen, auf den Packzettel drucken — und der
 * Packzettel druckt auch, wenn ein Bild nicht lädt.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { fakeBildHinterlegen } from '../../src/modules/integrationen/shopify-fake.ts'
import { bilderAusShopifyHolen } from '../../src/modules/integrationen/produkt-bilder.ts'
import { packtischBelegLaden } from '../../src/modules/versand/packtisch-beleg.ts'
import { packzettelDaten } from '../../src/modules/versand/packzettel-daten.ts'
import { bilderLaden } from '../../src/modules/versand/bild-laden.ts'

const DATENBANK = 'erp_artikelbilder_check'
const ADMIN = { name: 'bild-test', role: 'admin' as const }
let h: Harness

const BILD_TASTATUR = 'https://cdn.shopify.com/s/files/1/tastatur-gruen.jpg'
const BILD_KEYCAPS = 'https://cdn.shopify.com/s/files/1/keycaps.jpg'

/** Lagerartikel mit Bestand, wahlweise mit dem Shop verknüpft. */
async function artikel(sku: string, shopNr: number | null): Promise<string> {
  const [stueck] = await h.sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await h.sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g) values (${`Bildtest ${sku}`}, ${stueck.id}, 500) returning id`
  await h.sql`select generate_variants(${tpl.id})`
  const [v] = await h.sql<{ id: string }[]>`
    update product_variants
    set sku = ${sku}, shopify_variant_id = ${shopNr ? `gid://shopify/ProductVariant/${shopNr}` : null}
    where template_id = ${tpl.id} returning id`
  const [ort] = await h.sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
  const [z] = await h.sql<{ id: string }[]>`
    insert into inventory_counts (location_id, variant_id, counted_qty, book_qty) values (${ort.id}, ${v.id}, 5, 0) returning id`
  await h.sql`select inventory_apply(${z.id}, 'test')`
  return v.id
}

const bildVon = async (variantId: string) =>
  (await h.sql<{ bild_url: string | null }[]>`select bild_url from product_variants where id = ${variantId}`)[0].bild_url

describe('Artikelbilder', () => {
  let tastatur: string
  let keycaps: string
  let ohneBild: string
  let bauteil: string
  let lieferung: { id: string; number: string }

  before(async () => {
    h = await harnessStart(DATENBANK)
    tastatur = await artikel('BILD-KB', 9001)
    keycaps = await artikel('BILD-KC', 9002)
    ohneBild = await artikel('BILD-OHNE', 9003)
    bauteil = await artikel('BILD-TEIL', null)
  })
  after(async () => {
    await harnessEnde(h, DATENBANK)
  })

  test('holen: Bild der Variante, sonst Titelbild des Produkts; ohne Shop-Verknüpfung nichts', async () => {
    fakeBildHinterlegen('gid://shopify/ProductVariant/9001', BILD_TASTATUR)
    fakeBildHinterlegen('gid://shopify/Product/9002', BILD_KEYCAPS)

    assert.deepEqual(await bilderAusShopifyHolen(), { varianten: 3, mitBild: 2, ohneBild: 1 })
    assert.equal(await bildVon(tastatur), BILD_TASTATUR, 'eigenes Bild der Variante')
    assert.equal(await bildVon(keycaps), BILD_KEYCAPS, 'Titelbild des Produkts als Ersatz')
    assert.equal(await bildVon(ohneBild), null)
    assert.equal(await bildVon(bauteil), null, 'nicht im Shop — kein Bild')
  })

  test('noch einmal holen: liefert der Shop gerade kein Bild, bleibt das alte stehen', async () => {
    fakeBildHinterlegen('gid://shopify/ProductVariant/9001', null)
    assert.deepEqual(await bilderAusShopifyHolen(), { varianten: 3, mitBild: 1, ohneBild: 2 })
    assert.equal(await bildVon(tastatur), BILD_TASTATUR, 'ein Aussetzer löscht nichts')
    fakeBildHinterlegen('gid://shopify/ProductVariant/9001', BILD_TASTATUR)
  })

  test('die Aktion: meldet, wie viele Bilder da sind — im Peak ist sie gesperrt', async () => {
    const aufruf = aktionAusfuehrenGeprueft('integrationen.produktbilder_holen', { parameter: {} }, ADMIN)
    if (process.env.PEAK_IM_TEST === '1') {
      await assert.rejects(aufruf, /Peak-Modus bis/)
      return
    }
    const r = await aufruf
    assert.match(r.text ?? '', /^2 Bilder für 3 Shop-Artikel geholt — 1 Artikel hat im Shop kein Bild\.$/)
  })

  test('Packtisch: jede Position bringt ihr Bild mit — ohne Bild bleibt sie, wie sie war', async () => {
    const [kunde] = await h.sql<{ id: string }[]>`
      insert into partners (name, is_customer, street, house_number, zip, city, country_code)
      values ('Bild Kunde', true, 'Hauptstraße', '1', '10115', 'Berlin', 'DE') returning id`
    const auftrag = (await aktionAusfuehrenGeprueft('verkauf.auftrag_anlegen', { parameter: { partner_id: kunde.id } }, ADMIN)).recordId!
    for (const variant_id of [tastatur, keycaps, bauteil]) {
      await aktionAusfuehrenGeprueft(
        'verkauf.position_hinzufuegen', { recordId: auftrag, parameter: { variant_id, qty: 1, price_unit: 10 } }, ADMIN)
    }
    await aktionAusfuehrenGeprueft('verkauf.bestaetigen', { recordId: auftrag }, ADMIN)
    const [p] = await h.sql<{ id: string; number: string; state: string }[]>`
      select id, number, state from stock_pickings where origin_model = 'sales_order' and origin_id = ${auftrag}`
    assert.equal(p.state, 'assigned')
    lieferung = p

    const beleg = await packtischBelegLaden(p.number)
    assert.equal(beleg.ok, true, beleg.ok ? '' : beleg.error)
    if (!beleg.ok) return
    const bilder = Object.fromEntries(beleg.doc.lines.map((l) => [l.sku, l.bildUrl]))
    assert.deepEqual(bilder, { 'BILD-KB': BILD_TASTATUR, 'BILD-KC': BILD_KEYCAPS, 'BILD-TEIL': null })
  })

  test('Packzettel: die Bilder stehen in den Daten und laden fürs PDF', async () => {
    const [zettel] = await packzettelDaten([lieferung.id])
    assert.deepEqual(
      Object.fromEntries(zettel.zeilen.map((l) => [l.sku, l.bild_url])),
      { 'BILD-KB': BILD_TASTATUR, 'BILD-KC': BILD_KEYCAPS, 'BILD-TEIL': null },
    )
    // So lädt das PDF die Bilder (packzettel-pdf.tsx): jede Adresse einmal.
    const geladen = await bilderLaden(zettel.zeilen.map((l) => l.bild_url))
    assert.deepEqual([...geladen.keys()].sort(), [BILD_KEYCAPS, BILD_TASTATUR].sort())
  })

  test('Packzettel: ein Bild, das nicht lädt, fehlt einfach — die Zeile bleibt', async () => {
    await h.sql`update product_variants set bild_url = 'https://cdn.shopify.com/s/files/1/fehlt.jpg' where id = ${tastatur}`
    await h.sql`update product_variants set bild_url = 'kein gültiger link' where id = ${keycaps}`
    const [zettel] = await packzettelDaten([lieferung.id])
    assert.equal(zettel.zeilen.length, 3, 'alle Positionen stehen auf dem Zettel')
    const geladen = await bilderLaden(zettel.zeilen.map((l) => l.bild_url))
    assert.equal(geladen.size, 0, 'kein Bild ladbar — der Zettel druckt ohne Bilder')
  })
})
