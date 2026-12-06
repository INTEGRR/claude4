/**
 * Filterleiste, Schritt 4 (Entscheidungslog 2026-12-06) gegen eine echte
 * Datenbank — die lesenden Listen /verkauf, /lager, /lager/bestand,
 * /produkte, /kontakte:
 * - jede Feld×Bedienung-Kombination läuft fehlerfrei (Bedingung, Zähler je
 *   Haken, Produktzähler, jede Sortierung);
 * - alt gegen neu: Kombinationen der heutigen Parameter liefern dieselben
 *   Zeilen in derselben Reihenfolge wie die alte Abfrage der Seite;
 * - Zeitlimit 5 s mit Meldung statt Absturz; Betragsfelder nur mit 'kosten'.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import type postgres from 'postgres'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { leseAdresse } from '../../src/modules/listen/adresse.ts'
import {
  type SqlKontext,
  type SqlListe,
  type SqlTag,
  bedingungen,
  ordnung,
  produktZaehlAbfrage,
  zaehlAbfrage,
} from '../../src/modules/listen/sql.ts'
import { fuerRechte } from '../../src/modules/listen/rechte.ts'
import { DATUM_SCHNELL, type FeldFilter, type FilterZustand, OHNE_FILTER, TEXT_OPS } from '../../src/modules/listen/zustand.ts'
import { VERKAUF_AUFTRAEGE } from '../../src/modules/verkauf/auftraege-definition.ts'
import { LAGER_TRANSFERS } from '../../src/modules/lager/transfers-definition.ts'

const DATENBANK = 'erp_filterleiste_listen_check'
const ADMIN = { name: 'filter-listen', role: 'admin' as const }
let h: Harness
let t: SqlTag<postgres.PendingQuery<postgres.Row[]>>
const v: Record<string, string> = {}

const aktion = (name: string, recordId: string | undefined, parameter: Record<string, unknown> = {}) =>
  aktionAusfuehrenGeprueft(name, { recordId, parameter }, ADMIN)

before(async () => {
  h = await harnessStart(DATENBANK)
  t = (teile, ...werte) => h.sql(teile, ...(werte as postgres.ParameterOrFragment<never>[]))
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

/** Kaufartikel mit Bestand (eine Variante). */
async function ware(sku: string, bestand = 20, name = `Listen ${sku}`): Promise<{ variante: string; artikel: string }> {
  const [stueck] = await h.sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await h.sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g) values (${name}, ${stueck.id}, 300) returning id`
  await h.sql`select generate_variants(${tpl.id})`
  const [variante] = await h.sql<{ id: string }[]>`update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  if (bestand > 0) {
    const [ort] = await h.sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
    const [z] = await h.sql<{ id: string }[]>`
      insert into inventory_counts (location_id, variant_id, counted_qty, book_qty) values (${ort.id}, ${variante.id}, ${bestand}, 0) returning id`
    await h.sql`select inventory_apply(${z.id}, 'test')`
  }
  return { variante: variante.id, artikel: tpl.id }
}

/** Kunde und Verkaufsauftrag (Entwurf), optional bestätigt — liefert die Auftrags-ID. */
async function verkauf(
  positionen: { variante: string; qty: number }[],
  opts: { land?: string | null; kundenLand?: string; kunde?: string; shop?: string; bestaetigen?: boolean; tage?: number } = {},
): Promise<string> {
  const [kunde] = await h.sql<{ id: string }[]>`
    insert into partners (name, is_customer, street, house_number, zip, city, country_code)
    values (${opts.kunde ?? 'Listen-Kunde'}, true, 'Weg', '1', '10115', 'Berlin', ${opts.kundenLand ?? 'DE'}) returning id`
  const so = (await aktion('verkauf.auftrag_anlegen', undefined, { partner_id: kunde.id })).recordId!
  for (const p of positionen) {
    await aktion('verkauf.position_hinzufuegen', so, { variant_id: p.variante, qty: p.qty, price_unit: 10 })
  }
  if (opts.bestaetigen) await aktion('verkauf.bestaetigen', so)
  await h.sql`update sales_orders set ship_country_code = ${opts.land ?? null}, shopify_order_name = ${opts.shop ?? null},
    order_date = now() - make_interval(days => ${opts.tage ?? 0}) where id = ${so}`
  return so
}

/** Für jedes Feld jede Bedienung (gültige Werte). */
function alleFilter(def: SqlListe): { feld: string; f: FeldFilter }[] {
  const liste: { feld: string; f: FeldFilter }[] = []
  for (const feld of def.felder) {
    const k = feld.schluessel
    if (feld.typ === 'auswahl') {
      liste.push({ feld: k, f: { typ: 'auswahl', werte: [...(feld.optionen ?? []).map((o) => o.wert), '-'] } })
      const probe = [v.uuid ?? '00000000-0000-4000-8000-000000000000', 'CH', 'NATIVE 1800', 'kunde']
      liste.push({ feld: k, f: { typ: 'auswahl', werte: probe.filter((w) => (feld.pruefe ? feld.pruefe(w) : false)) } })
    } else if (feld.typ === 'janein') {
      liste.push({ feld: k, f: { typ: 'janein', wert: true } }, { feld: k, f: { typ: 'janein', wert: false } })
    } else if (feld.typ === 'zahl' || feld.typ === 'gewicht') {
      liste.push({ feld: k, f: { typ: 'bereich', ab: 1, bis: null } }, { feld: k, f: { typ: 'bereich', ab: 0.5, bis: 2.5 } })
    } else if (feld.typ === 'datum') {
      for (const s of DATUM_SCHNELL) liste.push({ feld: k, f: { typ: 'datum', schnell: s.wert, ab: null, bis: null } })
      liste.push({ feld: k, f: { typ: 'datum', schnell: null, ab: '2026-03-29', bis: '2026-10-25' } })
      liste.push({ feld: k, f: { typ: 'datum', schnell: null, ab: null, bis: '2030-01-01' } })
    } else if (feld.typ === 'text') {
      for (const o of TEXT_OPS) liste.push({ feld: k, f: { typ: 'text', op: o.op, text: "a%_\\'" } })
    } else if (feld.typ === 'produkt') {
      liste.push({ feld: k, f: { typ: 'produkt', artikel: [v.artikelA], varianten: [v.varianteB], nur: false } })
      liste.push({ feld: k, f: { typ: 'produkt', artikel: [v.artikelA], varianten: [], nur: true } })
    }
  }
  return liste
}

async function alleKombinationen(def: SqlListe, kontext: SqlKontext = {}): Promise<number> {
  let n = 0
  for (const { feld, f } of alleFilter(def)) {
    const zustand: FilterZustand = { q: "müller #4 o'brien 50%", filter: { [feld]: f }, sort: null }
    await h.sql`select count(*) from ${def.von(t)} where ${bedingungen(t, def, zustand, { kontext })}`
    for (const s of def.felder) {
      const z = zaehlAbfrage(t, def, zustand, s.schluessel, kontext) ?? produktZaehlAbfrage(t, def, zustand, s.schluessel, kontext)
      if (z) await z
    }
    n++
  }
  for (const s of def.sortierungen) {
    for (const absteigend of [false, true]) {
      await h.sql`select ${def.idSpalte(t)} from ${def.von(t)} order by ${ordnung(t, def, { ...OHNE_FILTER, sort: { schluessel: s.schluessel, absteigend } })}`
    }
  }
  return n
}

describe('Verkaufsaufträge', () => {
  test('Daten: Aufträge in allen Zuständen, Shop/manuell, Länder, Tags', async () => {
    const a = await ware('LV-ROT')
    const b = await ware('LV-BLAU')
    await h.sql`update product_templates set projekt = 'NATIVE 1800' where id = ${a.artikel}`
    v.artikelA = a.artikel
    v.varianteA = a.variante
    v.varianteB = b.variante
    v.soEinzel = await verkauf([{ variante: a.variante, qty: 1 }], { land: 'CH', kunde: 'Müller Zürich', shop: '#4711', bestaetigen: true, tage: 3 })
    v.soMix = await verkauf([{ variante: a.variante, qty: 2 }, { variante: b.variante, qty: 1 }], { kunde: 'Anna Graz', kundenLand: 'AT', tage: 1 })
    v.soBlau = await verkauf([{ variante: b.variante, qty: 4 }], { kunde: 'Bert 50% Rabatt', bestaetigen: true, tage: 2 })
    v.soLeer = await verkauf([], { kunde: 'Carla_Leer', tage: 5 })
    await h.sql`update sales_orders set state = 'sent' where id = ${v.soMix}`
    await h.sql`update sales_orders set state = 'cancel' where id = ${v.soLeer}`
    await h.sql`update sales_orders set source = 'shopify' where id = ${v.soEinzel}`
    const [tg] = await h.sql<{ id: string }[]>`insert into tags (kind, name) values ('sale', 'VIP') returning id`
    v.tagVip = tg.id
    v.uuid = tg.id
    await h.sql`insert into sales_order_tag_links (order_id, tag_id) values (${v.soBlau}, ${tg.id})`
    const [{ n }] = await h.sql<{ n: number }[]>`select count(*)::int as n from sales_orders`
    assert.ok(n >= 4)
  })

  test('jedes Feld × jede Bedienung läuft fehlerfrei (Bedingung, Zähler, Sortierung)', async () => {
    const n = await alleKombinationen(VERKAUF_AUFTRAEGE)
    assert.ok(n > 45, `${n} Kombinationen`)
  })

  test('alte Parameter (status, q, seite/pro): dieselben Aufträge in derselben Reihenfolge', async () => {
    const { verkaufAuftraege } = await import('../../src/modules/verkauf/auftragsliste.ts')
    /** Die Abfrage von /verkauf vor der Filterleiste (Stand 05e1deb), nur IDs. */
    async function alt(status: string, q: string, limit: number, offset: number) {
      const s = status || null
      const such = q || null
      const rows = await h.sql<{ id: string }[]>`
        select so.id from sales_orders so join partners p on p.id = so.partner_id
        where (${s}::text is null or so.state = ${s}::sale_state)
          and (${such}::text is null
               or so.number ilike ${'%' + q + '%'}
               or coalesce(so.shopify_order_name, '') ilike ${'%' + q + '%'}
               or p.name ilike ${'%' + q + '%'})
        order by so.order_date desc, so.number desc
        limit ${limit} offset ${offset}`
      return rows.map((r) => r.id)
    }
    const [{ nummer }] = await h.sql<{ nummer: string }[]>`select number as nummer from sales_orders where id = ${v.soBlau}`
    let faelle = 0
    let mitTreffern = 0
    for (const status of ['', 'draft', 'sent', 'sale', 'cancel']) {
      for (const q of ['', 'graz', 'Müller', '4711', '#4711', nummer, nummer.slice(0, 3), 'Bert 50']) {
        const gelesen = leseAdresse(VERKAUF_AUFTRAEGE, { status, q })
        assert.deepEqual(gelesen.ignoriert, [])
        const neu = (await verkaufAuftraege(h.sql, gelesen.zustand, { limit: 1000, offset: 0 })).map((r) => r.id)
        const a = await alt(status, q, 1000, 0)
        assert.deepEqual(neu, a, `status=${status}&q=${q}`)
        if (a.length) mitTreffern++
        faelle++
      }
    }
    assert.equal(faelle, 40)
    assert.ok(mitTreffern > 10, `${mitTreffern} Fälle mit Treffern`)
    // Blättern (seite/pro): dieselbe Seite wie früher, Zähler über alle Treffer.
    for (const offset of [0, 1, 2, 3]) {
      const neu = await verkaufAuftraege(h.sql, OHNE_FILTER, { limit: 1, offset })
      assert.deepEqual(neu.map((r) => r.id), await alt('', '', 1, offset))
      if (neu.length) assert.equal(neu[0].gesamt, (await alt('', '', 1000, 0)).length)
    }
    // Wortweise ist eine Obermenge: „graz anna" findet, was früher nur „anna graz" fand.
    const wortweise = await verkaufAuftraege(h.sql, leseAdresse(VERKAUF_AUFTRAEGE, 'q=graz anna').zustand, { limit: 100, offset: 0 })
    assert.deepEqual(wortweise.map((r) => r.id), [v.soMix])
    // % ist kein Platzhalter mehr: „50%" trifft nur den wörtlichen Text.
    const prozent = await verkaufAuftraege(h.sql, leseAdresse(VERKAUF_AUFTRAEGE, 'q=50%').zustand, { limit: 100, offset: 0 })
    assert.deepEqual(prozent.map((r) => r.id), [v.soBlau])
  })

  test('neue Felder: Produkt (auch „nur"), Lieferland, Herkunft, Shop-Projekt, Tag, Positionen, Summe', async () => {
    const { verkaufAuftraege } = await import('../../src/modules/verkauf/auftragsliste.ts')
    const ids = async (a: string, def = VERKAUF_AUFTRAEGE) =>
      (await verkaufAuftraege(h.sql, leseAdresse(def, a).zustand, { limit: 100, offset: 0 }, def)).map((r) => r.id)
    assert.deepEqual(await ids(`produkt=t:${v.artikelA}`), [v.soMix, v.soEinzel])
    assert.deepEqual(await ids(`produkt.nur=t:${v.artikelA}`), [v.soEinzel])
    assert.deepEqual(await ids('land=CH'), [v.soEinzel])
    assert.deepEqual(await ids('land=AT'), [v.soMix], 'ohne Lieferland gilt das Land des Kunden')
    assert.deepEqual(await ids('herkunft=shopify'), [v.soEinzel])
    assert.deepEqual(await ids('shop_projekt=NATIVE 1800'), [v.soMix, v.soEinzel])
    assert.deepEqual(await ids('shop_projekt=-'), [v.soBlau, v.soLeer])
    assert.deepEqual(await ids(`tag=${v.tagVip}`), [v.soBlau])
    assert.deepEqual(await ids('tag=-').then((x) => x.includes(v.soBlau)), false)
    assert.deepEqual(await ids('positionen.ab=2'), [v.soMix])
    assert.deepEqual(await ids('positionen.bis=0'), [v.soLeer])
    assert.deepEqual(await ids('auftrag=4711'), [v.soEinzel])
    assert.deepEqual(await ids('kunde=muller'), [v.soEinzel], 'Akzente egal')
    assert.deepEqual(await ids('sku.beginnt=lv-b'), [v.soMix, v.soBlau])
    assert.deepEqual(await ids('lieferstatus=full'), [])
    // Summe: brutto 4 × 10 € + Steuer — nur mit dem Recht.
    const ueber30 = await ids('summe.ab=30')
    assert.ok(ueber30.includes(v.soBlau) && !ueber30.includes(v.soEinzel))
    const ohneRecht = fuerRechte(VERKAUF_AUFTRAEGE, { kosten: false })
    const g = leseAdresse(ohneRecht, 'summe.ab=30&sort=summe')
    assert.equal(g.ignoriert.length, 2, 'Filter und Sortierung sichtbar ignoriert')
    assert.equal((await ids('summe.ab=30', ohneRecht)).length, 4, 'nicht still angewendet')
    // Zähler je Haken unter den übrigen Filtern; mehrere Werte je Zeile zählen je Zeile einmal.
    const { sqlZaehlung } = await import('../../src/modules/listen/sql-laden.ts')
    const z = await sqlZaehlung(VERKAUF_AUFTRAEGE, leseAdresse(VERKAUF_AUFTRAEGE, 'status=sale').zustand)
    assert.equal(z.optionen.status.find((o) => o.wert === 'sent')?.anzahl, 1)
    assert.equal(z.optionen.shop_projekt.find((o) => o.wert === 'NATIVE 1800')?.anzahl, 1)
    assert.equal(z.optionen.shop_projekt.find((o) => o.wert === '-')?.anzahl, 1)
    assert.equal(z.optionen.tag.find((o) => o.wert === v.tagVip)?.label, 'VIP')
    assert.equal(z.gesamt, 4)
    assert.equal(z.artikel.get(v.artikelA), 1)
    // Die ganze Seite (Zähler, Zeilen, Treffer) in einer Nur-Lese-Transaktion mit Zeitlimit.
    const { leisteLaden } = await import('../../src/modules/listen/seite-laden.ts')
    const { verkaufAuftraege: zeilen } = await import('../../src/modules/verkauf/auftragsliste.ts')
    const seite = await leisteLaden(VERKAUF_AUFTRAEGE, { status: 'sale', pro: '1', seite: '2' }, { limit: 1, offset: 1 }, (db, zu) =>
      zeilen(db, zu, { limit: 1, offset: 1 }))
    assert.equal(seite.treffer, 2)
    assert.equal(seite.rows.length, 1)
    assert.deepEqual(seite.fremde, [['pro', '1']], 'Filteränderung beginnt auf Seite 1, Seitengröße bleibt')
    const hinten = await leisteLaden(VERKAUF_AUFTRAEGE, { status: 'sale' }, { limit: 50, offset: 100 }, (db, zu) =>
      zeilen(db, zu, { limit: 50, offset: 100 }))
    assert.equal(hinten.treffer, 2, 'hinter dem Ende stimmt der Zähler')
  })
})

describe('Transfers', () => {
  test('Daten: Ausgänge der Aufträge, ein Eingang, ein interner; erledigt, storniert, überfällig, dringend', async () => {
    v.l1 = (await h.sql<{ id: string }[]>`select id from stock_pickings where origin_model = 'sales_order' and origin_id = ${v.soEinzel}`)[0].id
    v.l2 = (await h.sql<{ id: string }[]>`select id from stock_pickings where origin_model = 'sales_order' and origin_id = ${v.soBlau}`)[0].id
    const so3 = await verkauf([{ variante: v.varianteA, qty: 1 }], { kunde: 'Dora Done', bestaetigen: true })
    v.so3 = so3
    v.l3 = (await h.sql<{ id: string }[]>`select id from stock_pickings where origin_model = 'sales_order' and origin_id = ${so3}`)[0].id
    const typ = async (kind: string) => (await h.sql<{ id: string }[]>`select id from operation_types where kind = ${kind} order by name limit 1`)[0].id
    const [lief] = await h.sql<{ id: string }[]>`insert into partners (name, is_vendor) values ('Lieferant Listen', true) returning id`
    const [ein] = await h.sql<{ id: string }[]>`
      insert into stock_pickings (number, operation_type_id, state, scheduled_date, partner_id, origin_label)
      values ('WH/IN/L0001', ${await typ('receipt')}, 'assigned', now() - interval '4 days', ${lief.id}, 'P00042') returning id`
    v.l4 = ein.id
    const [intern] = await h.sql<{ id: string }[]>`
      insert into stock_pickings (number, operation_type_id, state, scheduled_date)
      values ('WH/INT/L0001', ${await typ('internal')}, 'done', now() - interval '2 days') returning id`
    v.l5 = intern.id
    await h.sql`update stock_pickings set scheduled_date = now() - interval '3 days', priority = '1' where id = ${v.l1}`
    await h.sql`update stock_pickings set scheduled_date = now() + interval '3 days' where id = ${v.l2}`
    await h.sql`update stock_pickings set state = 'cancel', scheduled_date = now() - interval '1 day' where id = ${v.l3}`
    const [{ n }] = await h.sql<{ n: number }[]>`select count(*)::int as n from stock_pickings`
    assert.ok(n >= 5)
  })

  test('jedes Feld × jede Bedienung läuft fehlerfrei (offen und alle Zustände)', async () => {
    const n = await alleKombinationen(LAGER_TRANSFERS)
    await alleKombinationen(LAGER_TRANSFERS, { umschalter: { offen: '0' } })
    assert.ok(n > 45, `${n} Kombinationen`)
  })

  test('alte Parameter (art, offen, auftrag, ueberfaellig, seite): dieselben Transfers in derselben Reihenfolge', async () => {
    const { lagerTransfers } = await import('../../src/modules/lager/transferliste.ts')
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    /** Die Abfrage von /lager vor der Filterleiste (Stand 05e1deb), nur IDs. */
    async function alt(p: { art: string; offen: string; auftrag: string; ueberfaellig: string }, limit: number, offset: number) {
      const art = p.art || null
      const onlyOpen = p.offen !== '0'
      const nurUeberfaellig = p.ueberfaellig === '1'
      const auftrag = p.auftrag && UUID.test(p.auftrag) ? p.auftrag : null
      const rows = await h.sql<{ id: string }[]>`
        select p.id from stock_pickings p
        join operation_types ot on ot.id = p.operation_type_id
        left join partners part on part.id = p.partner_id
        where (${art}::text is null or ot.kind = ${art}::picking_kind)
          and (${onlyOpen} = false or p.state not in ('done', 'cancel'))
          and (not ${nurUeberfaellig} or (p.state not in ('done', 'cancel')
                                         and p.scheduled_date < date_trunc('day', now() at time zone 'Europe/Berlin')))
          and (${auftrag}::uuid is null or (p.origin_model = 'sales_order' and p.origin_id = ${auftrag}::uuid))
        order by p.scheduled_date desc, p.number desc
        limit ${limit} offset ${offset}`
      return rows.map((r) => r.id)
    }
    let faelle = 0
    let mitTreffern = 0
    for (const art of ['', 'receipt', 'delivery', 'internal', 'repair']) {
      for (const offen of ['', '0']) {
        for (const auftrag of ['', v.soEinzel, v.so3]) {
          for (const ueberfaellig of ['', '1']) {
            const params = { art, offen, auftrag, ueberfaellig }
            const gelesen = leseAdresse(LAGER_TRANSFERS, params)
            assert.deepEqual(gelesen.ignoriert, [])
            const kontext = { umschalter: { offen } }
            const neu = (await lagerTransfers(h.sql, gelesen.zustand, { limit: 1000, offset: 0 }, kontext)).map((r) => r.id)
            const a = await alt(params, 1000, 0)
            assert.deepEqual(neu, a, JSON.stringify(params))
            if (a.length) mitTreffern++
            faelle++
          }
        }
      }
    }
    assert.equal(faelle, 60)
    assert.ok(mitTreffern > 15, `${mitTreffern} Fälle mit Treffern`)
    for (const offset of [0, 1, 2, 3, 4]) {
      const leer = { art: '', offen: '0', auftrag: '', ueberfaellig: '' }
      const neu = await lagerTransfers(h.sql, OHNE_FILTER, { limit: 1, offset }, { umschalter: { offen: '0' } })
      assert.deepEqual(neu.map((r) => r.id), await alt(leer, 1, offset))
      if (neu.length) assert.equal(neu[0].gesamt, (await alt(leer, 1000, 0)).length)
    }
  })

  test('neue Felder: Verkaufsauftrag mit lesbarem Chip, Quellbeleg, Partner, Produkt, Lieferland, Dringend', async () => {
    const { lagerTransfers } = await import('../../src/modules/lager/transferliste.ts')
    const alle = { umschalter: { offen: '0' } }
    const ids = async (a: string, k: SqlKontext = alle) => (await lagerTransfers(h.sql, leseAdresse(LAGER_TRANSFERS, a).zustand, { limit: 100, offset: 0 }, k)).map((r) => r.id)
    assert.deepEqual(await ids(`auftrag=${v.so3}`), [v.l3])
    assert.deepEqual(await ids(`auftrag=${v.so3}`, {}), [], 'storniert ist ohne offen=0 nicht dabei — wie bisher')
    assert.deepEqual(await ids('quelle=P00042'), [v.l4])
    assert.deepEqual(await ids('partner=lieferant'), [v.l4])
    assert.deepEqual(await ids('dringend=ja'), [v.l1])
    assert.deepEqual(await ids('land=CH'), [v.l1])
    assert.deepEqual((await ids('land=-')).sort(), [v.l4, v.l5].sort())
    assert.deepEqual(await ids(`produkt.nur=t:${v.artikelA}`), [v.l3, v.l1])
    assert.deepEqual(await ids('status=done,cancel'), [v.l3, v.l5], 'neuester Termin zuerst')
    const { sqlZaehlung } = await import('../../src/modules/listen/sql-laden.ts')
    const z = await sqlZaehlung(LAGER_TRANSFERS, leseAdresse(LAGER_TRANSFERS, `auftrag=${v.so3}`).zustand, alle)
    assert.equal(z.optionen.verkauf.find((o) => o.wert === v.so3)?.label?.startsWith('S'), true, 'Chip „S… · #…" statt ID')
    assert.equal(z.gesamt, (await h.sql`select 1 from stock_pickings`).length)
    const offen = await sqlZaehlung(LAGER_TRANSFERS, OHNE_FILTER, {})
    assert.equal(offen.gesamt, (await h.sql`select 1 from stock_pickings where state not in ('done', 'cancel')`).length, 'Grundmenge nur offene')
  })
})

describe('Zeitlimit', () => {
  test('eine Abfrage über 5 s bricht ab und wird erkannt — die Seite meldet statt abzustürzen', async () => {
    const { listenLesen, istZeitlimit } = await import('../../src/modules/listen/sql-laden.ts')
    const fehler = await listenLesen((db) => db`select pg_sleep(6)`).then(
      () => null,
      (e: unknown) => e,
    )
    assert.ok(istZeitlimit(fehler), String(fehler))
    const nur = await listenLesen((db) => db`select current_setting('transaction_read_only') as ro, current_setting('statement_timeout') as st`)
    assert.deepEqual([...nur], [{ ro: 'on', st: '5s' }])
  })
})
