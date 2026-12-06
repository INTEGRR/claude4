/**
 * Filterleiste, SQL-Baustein gegen eine echte Datenbank (Schritt 3,
 * Entscheidungslog 2026-12-06):
 * - jede Feld×Bedienung-Kombination beider SQL-Listen läuft fehlerfrei
 *   (Bedingung, Zähler je Haken, Produktzähler, jede Sortierung);
 * - /fertigung: die heutigen Parameter (status, produkt, material, auftrag,
 *   seite/pro) liefern dieselben Aufträge in derselben Reihenfolge wie die
 *   alte Abfrage (alt gegen neu);
 * - /kommissionieren: ohne Filter derselbe Vorrat und dieselbe „Nächste
 *   Bestellung" wie bisher, mit Filter zieht „Nächste" aus der Menge;
 * - Datum mit deutschen Tagesgrenzen; Umschalter je Liste.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import type postgres from 'postgres'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { leseAdresse } from '../../src/modules/listen/adresse.ts'
import {
  type SqlListe,
  type SqlTag,
  bedingungen,
  ordnung,
  produktZaehlAbfrage,
  zaehlAbfrage,
} from '../../src/modules/listen/sql.ts'
import { DATUM_SCHNELL, type FeldFilter, type FilterZustand, OHNE_FILTER, TEXT_OPS } from '../../src/modules/listen/zustand.ts'
import { FERTIGUNG_AUFTRAEGE } from '../../src/modules/fertigung/auftraege-definition.ts'
import { KOMMISSIONIEREN } from '../../src/modules/versand/kommissionieren-definition.ts'

const DATENBANK = 'erp_filterleiste_sql_check'
const ADMIN = { name: 'filter-sql', role: 'admin' as const }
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
async function ware(sku: string, bestand = 20): Promise<{ variante: string; artikel: string }> {
  const [stueck] = await h.sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await h.sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, weight_g) values (${`SQL-Filter ${sku}`}, ${stueck.id}, 300) returning id`
  await h.sql`select generate_variants(${tpl.id})`
  const [variante] = await h.sql<{ id: string }[]>`update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  const [ort] = await h.sql<{ id: string }[]>`select id from stock_locations where full_path = 'WH/Stock'`
  const [z] = await h.sql<{ id: string }[]>`
    insert into inventory_counts (location_id, variant_id, counted_qty, book_qty) values (${ort.id}, ${variante.id}, ${bestand}, 0) returning id`
  await h.sql`select inventory_apply(${z.id}, 'test')`
  return { variante: variante.id, artikel: tpl.id }
}

/** Kunde und Verkaufsauftrag (Entwurf), optional bestätigt — liefert die Auftrags-ID. */
async function verkauf(
  positionen: { variante: string; qty: number }[],
  opts: { land?: string | null; kundenLand?: string; kunde?: string; shop?: string; bestaetigen?: boolean } = {},
): Promise<string> {
  const [kunde] = await h.sql<{ id: string }[]>`
    insert into partners (name, is_customer, street, house_number, zip, city, country_code)
    values (${opts.kunde ?? 'SQL-Kunde'}, true, 'Weg', '1', '10115', 'Berlin', ${opts.kundenLand ?? 'DE'}) returning id`
  const so = (await aktion('verkauf.auftrag_anlegen', undefined, { partner_id: kunde.id })).recordId!
  for (const p of positionen) {
    await aktion('verkauf.position_hinzufuegen', so, { variant_id: p.variante, qty: p.qty, price_unit: 10 })
  }
  if (opts.bestaetigen) await aktion('verkauf.bestaetigen', so)
  await h.sql`update sales_orders set ship_country_code = ${opts.land ?? null}, shopify_order_name = ${opts.shop ?? null} where id = ${so}`
  return so
}

const lieferungZu = async (so: string) =>
  (await h.sql<{ id: string }[]>`select id from stock_pickings where origin_model = 'sales_order' and origin_id = ${so}`)[0].id

/** Für jedes Feld jede Bedienung (gültige Werte). */
function alleFilter(def: SqlListe): { feld: string; f: FeldFilter }[] {
  const liste: { feld: string; f: FeldFilter }[] = []
  for (const feld of def.felder) {
    const k = feld.schluessel
    if (feld.typ === 'auswahl') {
      liste.push({ feld: k, f: { typ: 'auswahl', werte: [...(feld.optionen ?? []).map((o) => o.wert), '-'] } })
      liste.push({ feld: k, f: { typ: 'auswahl', werte: [v.uuid ?? '00000000-0000-4000-8000-000000000000', 'CH'].filter((w) => (feld.pruefe ? feld.pruefe(w) : false)) } })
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
      liste.push({ feld: k, f: { typ: 'produkt', artikel: [], varianten: [], nur: false } })
    }
  }
  return liste
}

async function alleKombinationen(def: SqlListe): Promise<number> {
  let n = 0
  for (const { feld, f } of alleFilter(def)) {
    const zustand: FilterZustand = { q: "müller #4 o'brien 50%", filter: { [feld]: f }, sort: null }
    const kontext = { benutzer: 'filter-sql' }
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

describe('Fertigungsaufträge', () => {
  test('Daten: Aufträge in allen Zuständen, mit und ohne Verkauf, Termine', async () => {
    const teil = await ware('SQLF-TEIL', 0)
    const brett = await aktion('produkte.produkt_anlegen', undefined, {
      name: 'SQL-Board', verkaufspreis: 99, verkaufbar: true, einkaufbar: false, route: 'fertigen',
      attribute: [{ name: 'Layout', werte: [{ name: 'ISO' }, { name: 'ANSI' }] }],
    })
    v.artikelA = brett.recordId!
    const bom = await aktion('fertigung.stueckliste_anlegen', undefined, { template_id: v.artikelA, qty: 1 })
    await aktion('fertigung.stueckliste_position_hinzufuegen', bom.recordId, { component_variant_id: teil.variante, qty: 1, ptav_ids: [] })
    const varianten = await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${v.artikelA} order by display_name`
    v.varianteA = varianten[0].id
    v.varianteB = varianten[1].id
    v.soCh = await verkauf([], { land: 'CH', kunde: 'Müller Zürich', shop: '#4711' })
    v.soDe = await verkauf([], { land: null, kundenLand: 'AT', kunde: 'Anna Graz' })
    v.uuid = v.soCh

    const zustaende = ['draft', 'confirmed', 'confirmed', 'progress', 'done', 'cancel', 'to_close', 'confirmed']
    const ids: string[] = []
    for (const [i, zustand] of zustaende.entries()) {
      const mo = (await aktion('fertigung.auftrag_anlegen', undefined, { variant_id: i % 2 ? v.varianteB : v.varianteA, qty: i + 1 })).recordId!
      ids.push(mo)
      const tage = [-10, -3, 5, -1, -20, 2, 0, 12][i]
      await h.sql`update manufacturing_orders set state = ${zustand}::mo_state,
        scheduled_date = now() + make_interval(days => ${tage}),
        sales_order_id = ${i % 3 === 0 ? v.soCh : i % 3 === 1 ? v.soDe : null},
        priority = ${i === 2 ? '1' : '0'}
        where id = ${mo}`
    }
    // Material: beim zweiten bestätigten alles reserviert (startbar), sonst fehlt das Teil.
    await h.sql`update stock_moves set reserved_qty = qty where production_id = ${ids[2]}`
    await h.sql`update sales_orders set shopify_halt = true, shopify_halt_grund = 'Sonstiges' where id = ${v.soDe}`
    v.moStartbar = ids[2]
    const [{ n }] = await h.sql<{ n: number }[]>`select count(*)::int as n from manufacturing_orders`
    assert.ok(n >= 8)
  })

  test('jedes Feld × jede Bedienung läuft fehlerfrei (Bedingung, Zähler, Sortierung)', async () => {
    const n = await alleKombinationen(FERTIGUNG_AUFTRAEGE)
    assert.ok(n > 60, `${n} Kombinationen`)
  })

  test('alte Parameter: dieselben Aufträge in derselben Reihenfolge wie die alte Abfrage', async () => {
    const { fertigungAuftraege } = await import('../../src/modules/fertigung/auftragsliste.ts')
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    /** Die Abfrage von /fertigung vor der Filterleiste (Stand c818e96), nur IDs. */
    async function alt(p: { status: string; produkt: string; material: string; auftrag: string }, limit: number, offset: number) {
      const produkt = p.produkt || null
      const nurStartbare = p.material === 'bereit'
      const nurUeberfaellig = p.status === 'ueberfaellig'
      const moStatus = nurUeberfaellig ? null : p.status || null
      const auftrag = p.auftrag && UUID.test(p.auftrag) ? p.auftrag : null
      const rows = await h.sql<{ id: string; state: string; missing: number }[]>`
        select mo.id, mo.state,
               (select count(*) from stock_moves m where m.production_id = mo.id and m.state not in ('done','cancel')
                  and m.reserved_qty < m.qty)::int as missing
        from manufacturing_orders mo
        join product_variants pv on pv.id = mo.variant_id
        left join sales_orders so on so.id = mo.sales_order_id
        where (${moStatus}::text is null or mo.state = ${moStatus}::mo_state)
          and (not ${nurUeberfaellig} or (mo.scheduled_date < date_trunc('day', now() at time zone 'Europe/Berlin')
                                         and mo.state not in ('done', 'cancel')))
          and (${produkt}::uuid is null or mo.variant_id = ${produkt}::uuid)
          and (${auftrag}::uuid is null or mo.sales_order_id = ${auftrag}::uuid)
          and (not ${nurStartbare} or (mo.state = 'confirmed' and not exists (
                 select 1 from stock_moves m
                 where m.production_id = mo.id and m.state not in ('done','cancel') and m.reserved_qty < m.qty)))
        order by case mo.state when 'progress' then 0 when 'confirmed' then 1 when 'draft' then 2 else 3 end,
                 mo.scheduled_date, mo.number
        limit ${limit} offset ${offset}`
      return (nurStartbare ? rows.filter((r) => r.state === 'confirmed' && r.missing === 0) : rows).map((r) => r.id)
    }
    const werte = {
      status: ['', 'draft', 'confirmed', 'progress', 'to_close', 'done', 'cancel', 'ueberfaellig'],
      produkt: ['', v.varianteA, v.varianteB],
      material: ['', 'bereit'],
      auftrag: ['', v.soCh, v.soDe],
    }
    let faelle = 0
    let mitTreffern = 0
    for (const status of werte.status) {
      for (const produkt of werte.produkt) {
        for (const material of werte.material) {
          for (const auftrag of werte.auftrag) {
            const gelesen = leseAdresse(FERTIGUNG_AUFTRAEGE, { status, produkt, material, auftrag })
            assert.deepEqual(gelesen.ignoriert, [])
            const neu = (await fertigungAuftraege(gelesen.zustand, { limit: 1000, offset: 0 })).map((r) => r.id)
            const a = await alt({ status, produkt, material, auftrag }, 1000, 0)
            assert.deepEqual(neu, a, `status=${status}&produkt=${produkt}&material=${material}&auftrag=${auftrag}`)
            if (a.length) mitTreffern++
            faelle++
          }
        }
      }
    }
    assert.equal(faelle, 144)
    assert.ok(mitTreffern > 20, `${mitTreffern} Fälle mit Treffern`)
    // Blättern (seite/pro): dieselbe Seite wie früher, Zähler über alle Treffer.
    for (const offset of [0, 3, 6]) {
      const neu = await fertigungAuftraege(OHNE_FILTER, { limit: 3, offset })
      assert.deepEqual(neu.map((r) => r.id), await alt({ status: '', produkt: '', material: '', auftrag: '' }, 3, offset))
      if (neu.length) assert.equal(neu[0].gesamt, (await alt({ status: '', produkt: '', material: '', auftrag: '' }, 1000, 0)).length)
    }
  })

  test('neue Felder: Startbar, Material, Lieferland, Auftrag/Shop-Nummer, Kunde, Angehalten, Dringend', async () => {
    const { fertigungAuftraege } = await import('../../src/modules/fertigung/auftragsliste.ts')
    const ids = async (a: string) => (await fertigungAuftraege(leseAdresse(FERTIGUNG_AUFTRAEGE, a).zustand, { limit: 100, offset: 0 })).map((r) => r.id)
    assert.deepEqual(await ids('startbar=ja'), [v.moStartbar])
    assert.deepEqual(await ids('material=vollstaendig'), [v.moStartbar])
    const ch = await ids('land=CH')
    const chMos = (await h.sql<{ id: string }[]>`select id from manufacturing_orders where sales_order_id = ${v.soCh}`).map((r) => r.id)
    assert.deepEqual([...ch].sort(), [...chMos].sort())
    // Ohne Lieferland am Auftrag gilt das Land des Kunden (AT), wie beim Label.
    assert.equal((await ids('land=AT')).length, (await h.sql`select 1 from manufacturing_orders where sales_order_id = ${v.soDe}`).length)
    assert.deepEqual(await ids('auftrag.genau=4711'), await ids('land=CH'), '„#" egal, Shop-Nummer zählt')
    assert.deepEqual(await ids('kunde=muller'), await ids('land=CH'), 'Akzente egal')
    assert.deepEqual(await ids('angehalten=ja'), await ids('land=AT'))
    assert.equal((await ids('dringend=ja')).length, 1)
    assert.equal((await ids('auftrag.leer=1')).length, (await h.sql`select 1 from manufacturing_orders where sales_order_id is null`).length)
    // Haken-Zähler unter den übrigen Filtern.
    const { sqlZaehlung } = await import('../../src/modules/listen/sql-laden.ts')
    const z = await sqlZaehlung(FERTIGUNG_AUFTRAEGE, leseAdresse(FERTIGUNG_AUFTRAEGE, 'status=draft,progress&land=CH').zustand)
    assert.equal(z.optionen.status.find((o) => o.wert === 'draft')?.anzahl, 1)
    assert.equal(z.optionen.status.find((o) => o.wert === 'confirmed')?.anzahl ?? 0, (await ids('status=confirmed&land=CH')).length)
    assert.equal(z.optionen.land.find((o) => o.wert === 'CH')?.anzahl, 2)
    assert.equal(z.optionen.land.find((o) => o.wert === 'AT')?.anzahl ?? 0, (await ids('status=draft,progress&land=AT')).length)
    assert.equal(z.gesamt, (await h.sql`select 1 from manufacturing_orders`).length)
    assert.ok(z.baum.some((a) => a.id === v.artikelA))
    assert.equal(z.artikel.get(v.artikelA), (await ids('status=draft,progress&land=CH')).length)
  })

  test('Datum: Schnellwahl und von–bis mit deutschen Tagesgrenzen (sommerzeitsicher)', async () => {
    const { fertigungAuftraege } = await import('../../src/modules/fertigung/auftragsliste.ts')
    const mo = (await aktion('fertigung.auftrag_anlegen', undefined, { variant_id: v.varianteA, qty: 1 })).recordId!
    const ids = async (a: string) => (await fertigungAuftraege(leseAdresse(FERTIGUNG_AUFTRAEGE, a).zustand, { limit: 100, offset: 0 })).map((r) => r.id)
    // 00:30 deutscher Zeit am 29.3.2026 (Tag der Zeitumstellung) = 23:30 UTC am 28.3.
    await h.sql`update manufacturing_orders set scheduled_date = '2026-03-28T23:30:00Z' where id = ${mo}`
    assert.ok((await ids('termin=2026-03-29')).includes(mo))
    assert.ok(!(await ids('termin=2026-03-28')).includes(mo))
    // 23:30 deutscher Zeit am 25.10.2026 (Rückstellung) = 22:30 UTC.
    await h.sql`update manufacturing_orders set scheduled_date = '2026-10-25T22:30:00Z' where id = ${mo}`
    assert.ok((await ids('termin.bis=2026-10-25')).includes(mo))
    assert.ok(!(await ids('termin.ab=2026-10-26')).includes(mo))
    // Heute kurz nach Mitternacht deutscher Zeit: heute, diese Woche, letzte 7 Tage, dieser Monat — nicht gestern.
    await h.sql`update manufacturing_orders
      set scheduled_date = ((now() at time zone 'Europe/Berlin')::date)::timestamp at time zone 'Europe/Berlin' + interval '1 minute'
      where id = ${mo}`
    for (const s of ['heute', 'woche', '7tage', 'monat']) assert.ok((await ids(`termin=${s}`)).includes(mo), s)
    for (const s of ['gestern', 'vormonat']) assert.ok(!(await ids(`termin=${s}`)).includes(mo), s)
    await h.sql`update manufacturing_orders set scheduled_date = scheduled_date - interval '2 minutes' where id = ${mo}`
    assert.ok((await ids('termin=gestern')).includes(mo), 'eine Minute vor Mitternacht ist gestern')
    assert.ok(!(await ids('termin=heute')).includes(mo))
    await aktion('fertigung.stornieren', mo)
  })
})

describe('Kommissionieren', () => {
  test('Daten: versandbereite Lieferungen DE/CH, Einzel und mehrere Positionen, dringend', async () => {
    const a = await ware('SQLK-ROT')
    const b = await ware('SQLK-BLAU')
    v.kArtikelA = a.artikel
    v.kVarianteB = b.variante
    v.l1 = await lieferungZu(await verkauf([{ variante: a.variante, qty: 1 }], { land: 'DE', kunde: 'Erika Muster', bestaetigen: true }))
    v.l2 = await lieferungZu(await verkauf([{ variante: a.variante, qty: 2 }, { variante: b.variante, qty: 1 }], { land: 'CHE', bestaetigen: true }))
    v.l3 = await lieferungZu(await verkauf([{ variante: b.variante, qty: 3 }], { land: null, kundenLand: 'CH', shop: '#900', bestaetigen: true }))
    await h.sql`update stock_pickings set priority = '1' where id = ${v.l3}`
    const [{ n }] = await h.sql<{ n: number }[]>`select count(*)::int as n from shipping_ready where picking_id = any(${[v.l1, v.l2, v.l3]}::uuid[])`
    assert.equal(n, 3, 'alle drei versandbereit')
  })

  test('jedes Feld × jede Bedienung läuft fehlerfrei (Bedingung, Zähler, Sortierung)', async () => {
    const save = { artikelA: v.artikelA, varianteB: v.varianteB }
    v.artikelA = v.kArtikelA
    v.varianteB = v.kVarianteB
    const n = await alleKombinationen(KOMMISSIONIEREN)
    Object.assign(v, save)
    assert.ok(n > 40, `${n} Kombinationen`)
  })

  test('ohne Filter: derselbe Vorrat und dieselbe „Nächste Bestellung" wie bisher', async () => {
    const k = await import('../../src/modules/versand/kommissionieren.ts')
    const alt = await k.sammelVorrat()
    const neu = await k.sammelVorratGefiltert(OHNE_FILTER, { benutzer: 'anna' })
    assert.deepEqual(neu.zeilen, [...alt])
    assert.equal(neu.treffer, alt.length)
    assert.deepEqual(await k.naechsteImFilter(OHNE_FILTER, 'anna'), k.naechsteFuer(alt, 'anna'))
  })

  test('mit Filter: Treffer und „Nächste Bestellung" aus der gefilterten Menge', async () => {
    const k = await import('../../src/modules/versand/kommissionieren.ts')
    const ids = async (a: string) => (await k.sammelVorratGefiltert(leseAdresse(KOMMISSIONIEREN, a).zustand, { benutzer: 'anna' })).zeilen.map((z) => z.pickingId)
    assert.deepEqual(await ids('einzel=ja'), [v.l3, v.l1], 'dringend zuerst')
    assert.deepEqual([...(await ids('land=CH'))].sort(), [v.l2, v.l3].sort(), 'CHE am Auftrag und CH am Kunden')
    assert.deepEqual(await ids('sku.beginnt=sqlk-b&einzel=nein'), [v.l2])
    assert.deepEqual(await ids(`produkt.nur=t:${v.kArtikelA}`), [v.l1])
    assert.deepEqual(await ids(`produkt=t:${v.kArtikelA}`), [v.l1, v.l2])
    assert.deepEqual(await ids('auftrag=%23900'), [v.l3])
    assert.deepEqual(await ids('stueck.ab=3'), [v.l3, v.l2], 'dringend zuerst')
    assert.deepEqual(await ids('kunde=erika'), [v.l1])
    const naechste = await k.naechsteImFilter(leseAdresse(KOMMISSIONIEREN, 'land=DE').zustand, 'anna')
    assert.equal(naechste?.pickingId, v.l1, 'nicht die dringende CH-Lieferung')
    // Sammelt Anna die DE-Lieferung, ist sie für Anna „Weiter sammeln" und unter „Meine".
    await aktionAusfuehrenGeprueft('lager.kommissionierung_starten', { recordId: v.l1 }, { name: 'anna', role: 'lager' as never })
    assert.deepEqual(await ids('sammler=ich'), [v.l1])
    assert.equal((await k.naechsteImFilter(OHNE_FILTER, 'anna'))?.pickingId, v.l1, 'die eigene zuerst')
    assert.equal((await k.naechsteImFilter(leseAdresse(KOMMISSIONIEREN, 'land=DE').zustand, 'bert')), null, 'gesperrt für andere')
    const { sqlZaehlung } = await import('../../src/modules/listen/sql-laden.ts')
    const z = await sqlZaehlung(KOMMISSIONIEREN, OHNE_FILTER, { benutzer: 'anna' })
    assert.equal(z.optionen.sammler.find((o) => o.wert === 'ich')?.anzahl, 1)
    assert.equal(z.optionen.kommissionierung.find((o) => o.wert === 'offen')?.anzahl, 3)
  })
})

describe('Umschalter je Liste', () => {
  test('Standard aus; nur die genannte Liste ändert sich', async () => {
    const lesen = async () =>
      (await h.sql<{ value: Record<string, boolean> }[]>`select value from settings where key = 'filterleiste'`)[0]?.value ?? {}
    assert.deepEqual(await lesen(), {})
    await aktionAusfuehrenGeprueft('einstellungen.filterleiste_setzen', { parameter: { versand: true } }, ADMIN)
    await aktionAusfuehrenGeprueft('einstellungen.filterleiste_setzen', { parameter: { fertigung: true } }, ADMIN)
    assert.deepEqual(await lesen(), { versand: true, fertigung: true })
    await aktionAusfuehrenGeprueft('einstellungen.filterleiste_setzen', { parameter: { kommissionieren: true, versand: false } }, ADMIN)
    assert.deepEqual(await lesen(), { versand: false, fertigung: true, kommissionieren: true })
    await assert.rejects(aktionAusfuehrenGeprueft('einstellungen.filterleiste_setzen', { parameter: {} }, ADMIN))
  })
})
