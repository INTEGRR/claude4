/**
 * Druck-Warteschlange (Migration 0164, Entscheidungslog 2026-12-11): die
 * Warteschlange lebt in KRNL. Geprüft über die echten Wege — Registry-
 * Aktionen durch den Torwächter, das Abholen des Agenten und seine
 * Zustandsmeldung: abbrechen, vorziehen, anhalten, noch einmal drucken,
 * zurücksetzen, Verfall nach Ausfall, Sammeldruck und die ehrliche Meldung.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { auftraegeAbholen, auftragsPdf, seitenVon, zustandMelden, zuruecksetzenErledigt } from '../../src/modules/druck/abholen.ts'

const DATENBANK = 'erp_druck_warteschlange_check'
const ADMIN = { name: 'druck-test', role: 'admin' as const }
const LAGER = { name: 'lager-test', role: 'lager' as const }

let h: Harness
let platz = ''
let laser = ''
let variant = ''

before(async () => {
  h = await harnessStart(DATENBANK)
  await h.sql`
    insert into settings (key, value)
    values ('druckbruecke', ${h.sql.json({ modus: 'bruecke', token: 'druck-token' })})
    on conflict (key) do update set value = excluded.value`
  await aktionAusfuehrenGeprueft(
    'fertigung.arbeitsplatz_anlegen', { parameter: { code: 'VERS1', name: 'Versand1', art: 'versand' } }, ADMIN)
  ;[{ id: platz }] = await h.sql<{ id: string }[]>`select id from work_centers where code = 'VERS1'`
  const r = await aktionAusfuehrenGeprueft(
    'einstellungen.drucker_speichern', { parameter: { name: 'Laser', work_center_id: platz, typ: 'a4' } }, ADMIN)
  laser = r.recordId!
  for (const druckart of ['fertigungszettel', 'artikeletikett']) {
    await aktionAusfuehrenGeprueft(
      'einstellungen.druckweg_setzen', { parameter: { work_center_id: platz, druckart, drucker_id: laser } }, ADMIN)
  }
  variant = await variante('Warteschlange Artikel', 'DW-ART')
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

async function variante(name: string, sku: string): Promise<string> {
  const [stueck] = await h.sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const [tpl] = await h.sql<{ id: string }[]>`
    insert into product_templates (name, uom_id, route_manufacture)
    values (${name}, ${stueck.id}, true) returning id`
  await h.sql`select generate_variants(${tpl.id})`
  const [v] = await h.sql<{ id: string }[]>`
    update product_variants set sku = ${sku} where template_id = ${tpl.id} returning id`
  return v.id
}

async function fertigungsauftrag(sku: string): Promise<string> {
  const [stueck] = await h.sql<{ id: string }[]>`select id from uoms where name = 'Stück'`
  const v = await variante(`Zettel ${sku}`, sku)
  const [tpl] = await h.sql<{ template_id: string }[]>`select template_id from product_variants where id = ${v}`
  const [bom] = await h.sql<{ id: string }[]>`
    insert into boms (template_id, qty, uom_id) values (${tpl.template_id}, 1, ${stueck.id}) returning id`
  const t = await variante(`Teil ${sku}`, `${sku}-T`)
  await h.sql`
    insert into bom_lines (bom_id, sequence, component_variant_id, qty, uom_id)
    values (${bom.id}, 10, ${t}, 1, ${stueck.id})`
  const angelegt = await aktionAusfuehrenGeprueft(
    'fertigung.auftrag_anlegen', { parameter: { variant_id: v, qty: 1 } }, ADMIN)
  await aktionAusfuehrenGeprueft('fertigung.bestaetigen', { recordId: angelegt.recordId }, ADMIN)
  return angelegt.recordId!
}

/** Ein wartender Auftrag direkt in der Warteschlange (wie `drucken()` ihn anlegt). */
async function auftrag(anzahl = 1): Promise<string> {
  const [a] = await h.sql<{ id: string }[]>`
    insert into druckauftraege (art, variant_id, anzahl, ziel, drucker_id, arbeitsplatz_id, angefordert_von)
    values ('artikeletikett', ${variant}, ${anzahl}, 'labeldrucker', ${laser}, ${platz}, 'druck-test')
    returning id`
  return a.id
}

const status = async (id: string) =>
  (await h.sql<{ status: string; fehler: string | null }[]>`select status, fehler from druckauftraege where id = ${id}`)[0]

async function leeren() {
  await h.sql`delete from druckauftraege`
  await h.sql`update drucker set pausiert = false, reset_angefordert_am = null, reset_erledigt_am = null`
}

describe('Druck-Warteschlange in KRNL', () => {
  test('ehrliche Meldung: „geschickt", nie „gedruckt" — und sofort die Warnung, wenn der Drucker nicht druckt', async () => {
    // Das Druck-Programm hat sich noch nie gemeldet.
    const still = await aktionAusfuehrenGeprueft(
      'lager.artikeletikett_drucken',
      { parameter: { positionen: [{ variant_id: variant, anzahl: 1 }] }, arbeitsplatzId: platz }, LAGER)
    assert.match(still.text ?? '', /An Laser \(Versand1\) geschickt\. ACHTUNG, der Drucker druckt gerade nicht/)
    assert.doesNotMatch(still.text ?? '', /Gedruckt/)
    await leeren()

    // Agent meldet „bereit": keine Warnung mehr.
    await zustandMelden(laser, { bereit: true, in_windows: 0 }, null)
    const ok = await aktionAusfuehrenGeprueft(
      'lager.artikeletikett_drucken',
      { parameter: { positionen: [{ variant_id: variant, anzahl: 1 }] }, arbeitsplatzId: platz }, LAGER)
    assert.match(ok.text ?? '', /An Laser \(Versand1\) geschickt\.$/)

    // Agent meldet „kein Papier": der Klartext steht in der Meldung.
    await leeren()
    await zustandMelden(laser, { bereit: false, text: 'Der Drucker hat kein Papier.' }, null)
    const papier = await aktionAusfuehrenGeprueft(
      'lager.artikeletikett_drucken',
      { parameter: { positionen: [{ variant_id: variant, anzahl: 1 }] }, arbeitsplatzId: platz }, LAGER)
    assert.match(papier.text ?? '', /ACHTUNG, der Drucker druckt gerade nicht: Der Drucker hat kein Papier\./)
    await leeren()
    await zustandMelden(laser, { bereit: true }, null)
  })

  test('abbrechen: ein wartender Auftrag ist sofort weg — der Agent bekommt ihn nie', async () => {
    const a = await auftrag()
    const b = await auftrag(2)
    const r = await aktionAusfuehrenGeprueft('druck.auftrag_abbrechen', { recordId: a }, LAGER)
    assert.match(r.text ?? '', /abgebrochen/i)
    assert.equal((await status(a)).status, 'abgebrochen')
    const jobs = await auftraegeAbholen({ druckerId: laser }, 3)
    assert.deepEqual(jobs.map((j) => j.id), [b])
    await assert.rejects(aktionAusfuehrenGeprueft('druck.auftrag_abbrechen', { recordId: a }, LAGER), /wartet nicht mehr/)
    await leeren()
  })

  test('der laufende Auftrag wird abgebrochen: die Zustandsmeldung sagt dem Agenten „abbrechen"', async () => {
    const a = await auftrag()
    const [job] = await auftraegeAbholen({ druckerId: laser }, 1)
    assert.equal(job.id, a)
    assert.equal((await zustandMelden(laser, { bereit: true, in_windows: 1 }, a))?.abbrechen, false)
    await aktionAusfuehrenGeprueft('druck.auftrag_abbrechen', { recordId: a }, LAGER)
    const antwort = await zustandMelden(laser, { bereit: true, in_windows: 1 }, a)
    assert.equal(antwort?.abbrechen, true)
    await leeren()
  })

  test('vorziehen: „Zuerst" druckt als nächster', async () => {
    const a = await auftrag()
    const b = await auftrag(2)
    const c = await auftrag(3)
    await aktionAusfuehrenGeprueft('druck.auftrag_vorziehen', { recordId: c }, LAGER)
    assert.deepEqual((await auftraegeAbholen({ druckerId: laser }, 1)).map((j) => j.id), [c])
    assert.deepEqual((await auftraegeAbholen({ druckerId: laser }, 3)).map((j) => j.id), [a, b])
    await leeren()
  })

  test('anhalten: Aufträge sammeln sich, der Agent bekommt nichts — „Weiter" lässt nichts verfallen', async () => {
    const a = await auftrag()
    const halt = await aktionAusfuehrenGeprueft('druck.drucker_anhalten', { recordId: laser }, LAGER)
    assert.match(halt.text ?? '', /angehalten/i)
    assert.deepEqual(await auftraegeAbholen({ druckerId: laser }, 3), [])
    assert.equal((await zustandMelden(laser, { bereit: true }, null))?.pausiert, true)
    // Lange Pause: Auftrag und letzte Bereitschaft liegen 40 Minuten zurück.
    await h.sql`update druckauftraege set created_at = now() - interval '40 minutes' where id = ${a}`
    await h.sql`update drucker set zuletzt_abgeholt_am = now() - interval '40 minutes' where id = ${laser}`
    await aktionAusfuehrenGeprueft('druck.drucker_anhalten', { recordId: laser }, LAGER)
    assert.deepEqual((await auftraegeAbholen({ druckerId: laser }, 3)).map((j) => j.id), [a])
    await leeren()
  })

  test('Verfall: war der Drucker länger als 15 Minuten weg, druckt er Altes nicht still nach', async () => {
    const alt = await auftrag()
    const frisch = await auftrag(2)
    await h.sql`update druckauftraege set created_at = now() - interval '3 hours' where id = ${alt}`
    await h.sql`update drucker set zuletzt_abgeholt_am = now() - interval '3 hours' where id = ${laser}`
    const jobs = await auftraegeAbholen({ druckerId: laser }, 3)
    assert.deepEqual(jobs.map((j) => j.id), [frisch], 'nur der frische Auftrag druckt')
    const s = await status(alt)
    assert.equal(s.status, 'verfallen')
    assert.match(s.fehler ?? '', /länger als 15 Minuten nicht erreichbar/)

    // Drucker war da, die Schlange nur lang: nichts verfällt.
    await leeren()
    const lang = await auftrag()
    await h.sql`update druckauftraege set created_at = now() - interval '3 hours' where id = ${lang}`
    await zustandMelden(laser, { bereit: true }, null)
    assert.deepEqual((await auftraegeAbholen({ druckerId: laser }, 3)).map((j) => j.id), [lang])

    // Agent da, aber Drucker 20 Minuten aus: auch das lässt verfallen.
    await leeren()
    const aus = await auftrag()
    await h.sql`update druckauftraege set created_at = now() - interval '20 minutes' where id = ${aus}`
    await h.sql`update drucker set zuletzt_abgeholt_am = now() - interval '20 minutes' where id = ${laser}`
    await zustandMelden(laser, { bereit: false, text: 'offline' }, null)
    assert.equal((await status(aus)).status, 'verfallen')
    await leeren()
    await zustandMelden(laser, { bereit: true }, null)
  })

  test('noch einmal drucken: neuer Auftrag mit Herkunft — nicht, solange einer wartet', async () => {
    const a = await auftrag(2)
    await assert.rejects(aktionAusfuehrenGeprueft('druck.auftrag_neu_drucken', { recordId: a }, LAGER), /wartet noch/)
    await h.sql`update druckauftraege set status = 'fehler', fehler = 'SumatraPDF antwortet nicht' where id = ${a}`
    const r = await aktionAusfuehrenGeprueft('druck.auftrag_neu_drucken', { recordId: a }, LAGER)
    assert.match(r.text ?? '', /Noch einmal an „Laser" geschickt/)
    const [neu] = await h.sql<{ id: string; neudruck_von: string; anzahl: number; status: string }[]>`
      select id, neudruck_von, anzahl, status from druckauftraege where id = ${r.recordId!}`
    assert.deepEqual([neu.neudruck_von, neu.anzahl, neu.status], [a, 2, 'offen'])
    await assert.rejects(aktionAusfuehrenGeprueft('druck.auftrag_neu_drucken', { recordId: a }, LAGER), /wartet schon/)
    await leeren()
  })

  test('zurücksetzen und „alle abbrechen": der Agent bekommt den Befehl, bis er ihn erledigt meldet', async () => {
    const a = await auftrag()
    const b = await auftrag(2)
    assert.equal((await zustandMelden(laser, { bereit: true }, null))?.zuruecksetzen, false)
    const r = await aktionAusfuehrenGeprueft('druck.alle_abbrechen', { recordId: laser }, LAGER)
    assert.match(r.text ?? '', /^2 Auftrag\/Aufträge an „Laser" abgebrochen/)
    assert.deepEqual([(await status(a)).status, (await status(b)).status], ['abgebrochen', 'abgebrochen'])
    const befehl = await zustandMelden(laser, { bereit: true, in_windows: 1 }, null)
    assert.deepEqual([befehl?.zuruecksetzen, befehl?.wartend], [true, 0])
    await zuruecksetzenErledigt(laser)
    assert.equal((await zustandMelden(laser, { bereit: true, in_windows: 0 }, null))?.zuruecksetzen, false)

    await aktionAusfuehrenGeprueft('druck.drucker_zuruecksetzen', { recordId: laser }, LAGER)
    assert.equal((await zustandMelden(laser, { bereit: true }, null))?.zuruecksetzen, true)
    await leeren()
  })

  test('Rechte: Lager und Fertigung bedienen die Warteschlange (jede druckende Rolle)', async () => {
    const a = await auftrag()
    await aktionAusfuehrenGeprueft('druck.auftrag_vorziehen', { recordId: a }, { name: 'fertigung-test', role: 'fertigung' })
    await aktionAusfuehrenGeprueft('druck.auftrag_abbrechen', { recordId: a }, LAGER)
    assert.equal((await status(a)).status, 'abgebrochen')
    await leeren()
  })

  test('Sammeldruck: 12 Fertigungszettel = 2 Aufträge (10 + 2), ein PDF je Stapel', async () => {
    const ids: string[] = []
    for (let i = 1; i <= 12; i++) ids.push(await fertigungsauftrag(`DW-MO${i}`))
    const r = await aktionAusfuehrenGeprueft(
      'fertigung.zettel_drucken', { parameter: { ids }, arbeitsplatzId: platz }, ADMIN)
    assert.match(r.text ?? '', /^12 Zettel in 2 Druckaufträgen: An Laser \(Versand1\) geschickt\./)
    const auftraege = await h.sql<{ id: string; n: number }[]>`
      select id, cardinality(beleg_ids) as n from druckauftraege
      where drucker_id = ${laser} and status = 'offen' order by created_at, n desc`
    assert.deepEqual(auftraege.map((a) => a.n).sort((x, y) => y - x), [10, 2], JSON.stringify(await h.sql`select art, mo_id, variant_id, angefordert_von, beleg_ids from druckauftraege`))

    // Doppelklick: dieselben Stapel warten schon — nichts kommt doppelt.
    await aktionAusfuehrenGeprueft('fertigung.zettel_drucken', { parameter: { ids }, arbeitsplatzId: platz }, ADMIN)
    const [{ n }] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from druckauftraege where drucker_id = ${laser} and status = 'offen'`
    assert.equal(n, 2)

    const [job] = await auftraegeAbholen({ druckerId: laser }, 1)
    assert.equal(seitenVon(job), job.beleg_ids!.length)
    const { pdf, dateiname } = await auftragsPdf(job)
    assert.match(dateiname, new RegExp(`^${job.beleg_ids!.length}-zettel-ab-`))
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), job.beleg_ids!.length)
    await leeren()
  })
})
