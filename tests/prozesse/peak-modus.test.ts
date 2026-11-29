/**
 * Peak-Modus (Entscheidungslog 2026-11-29): Vorab-Check mit Ampel, das
 * Zeitfenster, die Sperre schwerer Handgriffe, Vorrang und Pause in der
 * Warteschlange, der Check zum Beginn eines geplanten Fensters.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { runDueJobs } from '../../src/modules/integrationen/jobs.ts'
import { processPendingWebhooks } from '../../src/modules/integrationen/import.ts'
import { fakeAufrufZahl, fakeAufrufeLeeren } from '../../src/modules/integrationen/shopify-fake.ts'
import { peakAktiv, peakLage } from '../../src/modules/einstellungen/peak.ts'
import { cronHerzschlag, peakCheckAusfuehren } from '../../src/modules/einstellungen/peak-check.ts'
import { peakStartCheck } from '../../src/modules/einstellungen/peak-start.ts'
import type { PeakCheck } from '../../src/modules/einstellungen/peak-logik.ts'

const DATENBANK = 'erp_peak_modus_check'
const ADMIN = { name: 'peak-test', role: 'admin' as const }
let h: Harness

const aktion = (name: string, parameter: Record<string, unknown> = {}) =>
  aktionAusfuehrenGeprueft(name, { parameter }, ADMIN)

const inStunden = (n: number) => new Date(Date.now() + n * 3_600_000).toISOString()

/** Wie oft der markierte Job schon angefasst wurde — 0 heißt: er wartet unberührt. */
async function jobVersuche(marke: string): Promise<number> {
  const [j] = await h.sql<{ attempts: number }[]>`
    select attempts from integration_jobs where payload ->> 'marke' = ${marke} order by created_at desc limit 1`
  return Number(j?.attempts ?? -1)
}

describe('Peak-Modus', () => {
  before(async () => {
    h = await harnessStart(DATENBANK)
  })
  after(async () => {
    await harnessEnde(h, DATENBANK)
  })

  test('der Vorab-Check prüft alle 13 Punkte und stürzt an keinem ab', async () => {
    const check = await peakCheckAusfuehren()
    assert.deepEqual(check.punkte.map((p) => p.schluessel), [
      'datenbank', 'shopify', 'modus', 'webhooks', 'eingang', 'warteschlange', 'zeitplaner',
      'bestandsabgleich', 'sperre', 'abweichungen', 'dhl', 'druck', 'telegram',
    ])
    const je = Object.fromEntries(check.punkte.map((p) => [p.schluessel, p]))
    assert.equal(je.datenbank.status, 'ok', je.datenbank.text)
    assert.equal(je.shopify.status, 'ok', je.shopify.text)
    assert.equal(je.modus.status, 'fehler', 'ohne Schreibmodus käme eine Sperre im Shop nicht an')
    assert.equal(je.zeitplaner.status, 'warnung', 'noch kein Herzschlag gesehen')
    assert.equal(je.abweichungen.status, 'ok', je.abweichungen.text)
  })

  test('Rot: kein grünes Licht — der Peak wird NICHT aktiv', async () => {
    const r = await aktion('einstellungen.peak_starten', { bis: inStunden(2) })
    assert.equal(r.daten?.eingeschaltet, false)
    assert.equal(r.daten?.ampel, 'rot')
    assert.match(r.text ?? '', /NICHT eingeschaltet/)
    assert.equal(await peakAktiv(), null)
  })

  test('ein Fenster über 12 Stunden oder mit Ende in der Vergangenheit wird abgelehnt', async () => {
    await assert.rejects(aktion('einstellungen.peak_starten', { bis: inStunden(13) }), /höchstens 12 Stunden/)
    await assert.rejects(aktion('einstellungen.peak_starten', { bis: inStunden(-1) }), /Vergangenheit|nach dem Beginn/)
  })

  test('nach dem Scharfschalten: Licht nicht mehr rot — Peak aktiv, Check gemerkt', async () => {
    await aktion('einstellungen.shopify_modus_setzen', { modus: 'schreiben' })
    for (const task of ['jobs', 'webhooks', 'reconcile']) await cronHerzschlag(task)
    const r = await aktion('einstellungen.peak_starten', { bis: inStunden(2) })
    assert.equal(r.daten?.eingeschaltet, true, r.text)
    assert.notEqual(r.daten?.ampel, 'rot')
    assert.match(r.text ?? '', /Peak-Modus ist aktiv bis/)

    const e = await peakAktiv()
    assert.ok(e, 'jetzt ist Peak')
    assert.equal(e.gesetzt_von, 'peak-test')
    assert.equal(e.check?.punkte.length, 13)
    assert.equal(e.check?.punkte.find((p) => p.schluessel === 'zeitplaner')?.status, 'ok')
    assert.equal((await peakLage()).zustand, 'aktiv')
  })

  test('im Fenster: gesperrte Aktionen werden mit Hinweis abgewiesen, der Notfallhebel nicht', async () => {
    await assert.rejects(aktion('integrationen.postfach_abgleichen'), /Peak-Modus bis .* gesperrt/)
    await assert.rejects(aktion('integrationen.historie_pruefen', { skus: [], namen: [] }), /Peak-Modus bis/)
    // Der Check selbst und das Beenden bleiben bedienbar.
    const r = await aktion('einstellungen.peak_pruefen')
    assert.equal((r.daten?.check as PeakCheck | undefined)?.punkte.length, 13)
  })

  test('im Fenster: den Bestand EINES Artikels anpassen geht — hoch wie runter, und der Shop erfährt es', async () => {
    const r = await aktion('produkte.produkt_anlegen', {
      name: 'Peak-Switch', sku: 'PEAK-SW-1', verkaufspreis: 29, einstandspreis: 9, gewicht_g: 5,
      verkaufbar: true, einkaufbar: true, route: 'kaufen', attribute: [],
    })
    const [pv] = await h.sql<{ id: string }[]>`select id from product_variants where template_id = ${r.recordId!}`
    const bestand = async () => {
      const [b] = await h.sql<{ menge: number }[]>`select on_hand_qty(${pv.id})::float as menge`
      return Number(b.menge)
    }
    const anpassen = async (menge: number) => {
      const z = await aktionAusfuehrenGeprueft('lager.zaehlung_erfassen', { parameter: { variant_id: pv.id, counted_qty: menge } }, ADMIN)
      await aktionAusfuehrenGeprueft('lager.zaehlung_buchen', { recordId: z.recordId, parameter: {} }, ADMIN)
    }

    assert.ok(await peakAktiv(), 'der Peak läuft')
    await anpassen(1800)
    assert.equal(await bestand(), 1800, 'Bestand hochgesetzt')
    await anpassen(1650)
    assert.equal(await bestand(), 1650, 'Bestand nach unten korrigiert')

    // Jede Anpassung stößt die Bestandsmeldung an den Shop an — und die läuft im Peak zuerst.
    const [vorher] = await h.sql<{ offen: number }[]>`
      select count(*)::int as offen from integration_jobs where kind = 'shopify_inventory_push' and status = 'pending'`
    assert.equal(vorher.offen, 1, 'eine Bestandsmeldung ist eingereiht')
    await runDueJobs()
    const [nachher] = await h.sql<{ offen: number }[]>`
      select count(*)::int as offen from integration_jobs where kind = 'shopify_inventory_push' and status = 'pending'`
    assert.equal(nachher.offen, 0, 'und im Peak sofort gelaufen')
  })

  test('Warteschlange im Fenster: Nebenarbeit ruht, die Shop-Aufgabe läuft zuerst', async () => {
    // Erst leeren: jede Aktion oben hat (im Schreibmodus) einen Bestandsabgleich eingereiht.
    await runDueJobs()
    // Eine ältere Nebenarbeit (ruht), eine ältere normale Aufgabe und eine frische Shop-Aufgabe.
    await h.sql`insert into integration_jobs (kind, payload, next_run_at)
                values ('daten_tuev', '{"marke":"ruht"}'::jsonb, now() - interval '10 minutes')`
    await h.sql`insert into integration_jobs (kind, payload, next_run_at)
                values ('shopify_tag_add', '{"marke":"normal"}'::jsonb, now() - interval '10 minutes')`
    await h.sql`insert into integration_jobs (kind, payload, next_run_at)
                values ('shopify_inventory_push', '{"marke":"vorrang"}'::jsonb, now())`

    await runDueJobs(1)
    assert.equal(await jobVersuche('vorrang'), 1, 'die Shop-Aufgabe kam zuerst dran, obwohl sie die jüngste ist')
    assert.equal(await jobVersuche('normal'), 0, 'die ältere normale Aufgabe wartet noch')
    assert.equal(await jobVersuche('ruht'), 0)

    await runDueJobs()
    assert.equal(await jobVersuche('normal'), 1, 'normale Aufgaben laufen im Peak weiter')
    assert.equal(await jobVersuche('ruht'), 0, 'die Nebenarbeit ruht, solange Peak ist')
  })

  test('beenden: Fenster zu, Sperre weg, die Nebenarbeit wird nachgeholt', async () => {
    const r = await aktion('einstellungen.peak_beenden')
    assert.match(r.text ?? '', /beendet/)
    assert.equal(await peakAktiv(), null)
    assert.equal((await peakLage()).zustand, 'aus')

    await runDueJobs()
    assert.equal(await jobVersuche('ruht'), 1, 'nach dem Peak läuft die Nebenarbeit von selbst an')
    // Die gesperrte Aktion scheitert jetzt höchstens fachlich — nicht mehr am Peak.
    await aktion('integrationen.postfach_abgleichen').catch((err: Error) => assert.doesNotMatch(err.message, /Peak-Modus/))
    assert.match((await aktion('einstellungen.peak_beenden')).text ?? '', /kein Peak/)
  })

  test('geplant: das Fenster sperrt erst ab Beginn; zum Beginn läuft der Check genau einmal neu', async () => {
    const r = await aktion('einstellungen.peak_starten', { von: inStunden(1), bis: inStunden(3) })
    assert.equal(r.daten?.eingeschaltet, true)
    assert.match(r.text ?? '', /Peak ist geplant von/)
    assert.equal((await peakLage()).zustand, 'geplant')
    assert.equal(await peakAktiv(), null)
    assert.equal(await peakStartCheck(), null, 'vor dem Beginn passiert nichts')

    // Der Beginn ist da: das Fenster hat vor 10 Minuten begonnen, der Check stammt von vor einer Stunde.
    await h.sql`
      update settings
      set value = value || jsonb_build_object(
        'von', to_char(now() - interval '10 minutes', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'check', jsonb_build_object('am', to_char(now() - interval '1 hour', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'punkte', '[]'::jsonb))
      where key = 'peak'`
    assert.ok(await peakAktiv(), 'jetzt ist Peak')
    const check = await peakStartCheck()
    assert.equal(check?.punkte.length, 13, 'der Check lief zum Beginn neu')
    const e = await peakAktiv()
    assert.equal(e?.check?.punkte.length, 13, 'und ist an der Einstellung gemerkt')
    assert.equal(await peakStartCheck(), null, 'kein zweites Mal')

    const [meldung] = await h.sql<{ anzahl: number }[]>`
      select count(*)::int as anzahl from benachrichtigungen where schluessel like 'peak-start:%'`.catch(() => [{ anzahl: -1 }])
    assert.notEqual(meldung.anzahl, 0, 'das Ergebnis geht als Meldung hinaus')

    // Planung verwerfen bzw. laufenden Peak beenden räumt auf.
    await aktion('einstellungen.peak_beenden')
    assert.equal((await peakLage()).zustand, 'aus')
  })

  test('im Fenster ruht der Produktabgleich: „Produkt geändert" kostet keinen Shop-Abruf', async () => {
    const meldung = async (kennung: string, topic: string) => {
      await h.sql`insert into shopify_webhook_events (webhook_id, topic, shopify_order_id, payload)
                  values (${kennung}, ${topic}, null, ${h.sql.json({ admin_graphql_api_id: `gid://shopify/Product/${kennung}` })})`
      await processPendingWebhooks(5)
      const [e] = await h.sql<{ status: string; error: string | null }[]>`
        select status::text as status, error from shopify_webhook_events where webhook_id = ${kennung}`
      return e
    }

    // Ohne Peak: der Abgleich läuft — ein Abruf beim Shop.
    assert.equal(await peakAktiv(), null)
    fakeAufrufeLeeren()
    const ohne = await meldung('peak-produkt-1', 'products/update')
    assert.equal(ohne.status, 'done')
    assert.equal(fakeAufrufZahl('node'), 1, 'ohne Peak wird das Produkt geholt')

    // Im Peak: kein Abruf, das Ereignis ist abgeschlossen — nichts staut sich.
    await aktion('einstellungen.peak_starten', { bis: inStunden(1), trotzdem: true })
    assert.ok(await peakAktiv(), 'jetzt ist Peak')
    fakeAufrufeLeeren()
    const imFenster = await meldung('peak-produkt-2', 'products/update')
    assert.equal(imFenster.status, 'skipped')
    assert.match(imFenster.error ?? '', /Peak-Modus/)
    assert.equal(fakeAufrufZahl('node'), 0, 'im Peak kostet die Meldung keinen Shop-Abruf')

    // Ein NEUES Produkt wird auch im Peak geholt — nur die Änderungsmeldung ruht.
    const neu = await meldung('peak-produkt-3', 'products/create')
    assert.equal(neu.status, 'done')
    assert.equal(fakeAufrufZahl('node'), 1, 'products/create läuft weiter')
    const [offen] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from shopify_webhook_events where webhook_id like 'peak-produkt-%' and status = 'pending'`
    assert.equal(offen.n, 0, 'kein Ereignis bleibt liegen')

    // Nach dem Peak läuft der Abgleich wieder.
    await aktion('einstellungen.peak_beenden')
    fakeAufrufeLeeren()
    const danach = await meldung('peak-produkt-4', 'products/update')
    assert.equal(danach.status, 'done')
    assert.equal(fakeAufrufZahl('node'), 1)
  })
})
