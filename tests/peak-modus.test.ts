/**
 * Peak-Modus (Entscheidungslog 2026-11-29) — reine Logik und die
 * geschlossenen Listen: Fenster und Zustand, die Ampel des Vorab-Checks,
 * welche Jobs Vorrang haben oder ruhen, welche Aktionen gesperrt sind.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  PEAK_HOECHSTDAUER_STUNDEN, checkAmpel, cronImPeakPausiert, peakFensterFehler, peakSatz, peakZustand,
} from '../src/modules/einstellungen/peak-logik.ts'
import { JOB_KATALOG, KI_SPUR_JOBS, PEAK_PAUSE_JOBS, VORRANG_JOBS } from '../src/modules/prozesse/jobs-katalog.ts'
import { readFileSync } from 'node:fs'
import { alleAktionen } from '../src/modules/prozesse/registry/index.ts'

const T = (s: string) => new Date(`2026-11-29T${s}:00Z`)
const fenster = { von: T('15:00').toISOString(), bis: T('17:00').toISOString() }

describe('Peak-Modus: Fenster und Zustand', () => {
  test('der Zustand folgt aus Fenster und Uhr — kein Schalter, der vergessen wird', () => {
    assert.equal(peakZustand(null), 'aus')
    assert.equal(peakZustand(fenster, T('14:59')), 'geplant')
    assert.equal(peakZustand(fenster, T('15:00')), 'aktiv')
    assert.equal(peakZustand(fenster, T('16:59')), 'aktiv')
    assert.equal(peakZustand(fenster, T('17:00')), 'aus', 'das Ende gehört nicht mehr dazu')
    assert.equal(peakZustand({ von: fenster.bis, bis: fenster.von }, T('16:00')), 'aus', 'verdrehtes Fenster zählt nicht')
    assert.equal(peakZustand({ von: 'unsinn', bis: fenster.bis }, T('16:00')), 'aus')
  })

  test('ein beendeter Peak (Ende = Beginn bzw. Ende = jetzt) ist aus', () => {
    assert.equal(peakZustand({ von: fenster.von, bis: fenster.von }, T('14:00')), 'aus', 'verworfene Planung')
    assert.equal(peakZustand({ von: fenster.von, bis: T('16:00').toISOString() }, T('16:00')), 'aus', 'vorzeitig beendet')
  })

  test('abgelehnte Fenster nennen den Grund', () => {
    const jetzt = T('15:00')
    assert.equal(peakFensterFehler(T('15:00'), T('17:00'), jetzt), null)
    assert.match(peakFensterFehler(T('17:00'), T('16:00'), jetzt) ?? '', /nach dem Beginn/)
    assert.match(peakFensterFehler(T('10:00'), T('12:00'), jetzt) ?? '', /Vergangenheit/)
    const zuLang = new Date(T('15:00').getTime() + (PEAK_HOECHSTDAUER_STUNDEN + 1) * 3_600_000)
    assert.match(peakFensterFehler(T('15:00'), zuLang, jetzt) ?? '', /höchstens 12 Stunden/)
    assert.match(peakFensterFehler(new Date('x'), T('17:00'), jetzt) ?? '', /gültiger Zeitpunkt/)
  })

  test('der Satz für Banner und Meldungen', () => {
    const uhr = (iso: string) => iso.slice(11, 16)
    assert.equal(peakSatz('aus', null, uhr), 'Kein Peak geplant')
    assert.equal(peakSatz('aktiv', fenster, uhr), 'Peak-Modus bis 17:00')
    assert.equal(peakSatz('geplant', fenster, uhr), 'Peak geplant ab 15:00 bis 17:00')
  })
})

describe('Peak-Modus: Ampel des Vorab-Checks', () => {
  const p = (status: 'ok' | 'warnung' | 'fehler') => ({ schluessel: status, name: status, status, text: '' })
  test('rot schlägt gelb schlägt grün', () => {
    assert.equal(checkAmpel([p('ok'), p('ok')]), 'gruen')
    assert.equal(checkAmpel([p('ok'), p('warnung')]), 'gelb')
    assert.equal(checkAmpel([p('warnung'), p('fehler'), p('ok')]), 'rot')
    assert.equal(checkAmpel([]), 'gruen')
  })
})

describe('Peak-Modus: was ruht, was Vorrang hat', () => {
  test('geplante Aufgaben: Postfach, KI-Spur und Sendungsverfolgung ruhen — die Sicherheitsnetze nie', () => {
    for (const task of ['mail', 'ki', 'tracking']) assert.equal(cronImPeakPausiert(task), true, task)
    for (const task of ['webhooks', 'jobs', 'reconcile', 'wache']) assert.equal(cronImPeakPausiert(task), false, task)
  })

  test('jeder Job hat sich entschieden: vorrang, weiter oder pause', () => {
    for (const [kind, j] of Object.entries(JOB_KATALOG)) {
      assert.ok(['vorrang', 'weiter', 'pause'].includes(j.peak), `${kind}: peak fehlt`)
    }
  })

  test('der Shop-Weg hat Vorrang und ruht nie', () => {
    assert.deepEqual(
      [...VORRANG_JOBS].sort(),
      ['shopify_bestellung_nachziehen', 'shopify_fulfillment_create', 'shopify_inventory_push'],
    )
    for (const kind of VORRANG_JOBS) assert.equal(PEAK_PAUSE_JOBS.includes(kind), false, kind)
  })

  test('die KI-Spur ruht im Peak komplett; Mails an Kunden laufen weiter', () => {
    for (const kind of KI_SPUR_JOBS) assert.equal(PEAK_PAUSE_JOBS.includes(kind), true, kind)
    for (const kind of ['send_return_label_email', 'send_repair_request_email']) {
      assert.equal(PEAK_PAUSE_JOBS.includes(kind), false, kind)
    }
  })
})

describe('Peak-Modus: gesperrte Aktionen (geschlossene Liste)', () => {
  const gesperrt = alleAktionen().filter(([, a]) => a.imPeak === 'gesperrt').map(([name]) => name).sort()

  test('Importe, Übernahmen und Abgleiche von Hand sind gesperrt — sonst nichts', () => {
    assert.deepEqual(gesperrt, [
      'einstellungen.betriebsdaten_loeschen',
      'einstellungen.demodaten_einspielen',
      'einstellungen.werkszustand',
      'integrationen.historie_importieren',
      'integrationen.historie_pruefen',
      'integrationen.odoo_artikel_zusammenfuehren',
      'integrationen.odoo_fertigbestand_zuruecknehmen',
      'integrationen.odoo_stuecklisten_uebernehmen',
      'integrationen.odoo_vorschau',
      'integrationen.postfach_abgleichen',
      'integrationen.produktbilder_holen',
      'integrationen.shopify_preise_nachziehen',
      'integrationen.support_abgleichen',
      'integrationen.support_historie_starten',
      'integrationen.versand_abgleichen',
    ])
  })

  test('die Hebel für den Notfall und der Peak selbst bleiben immer bedienbar', () => {
    for (const name of [
      'einstellungen.peak_starten', 'einstellungen.peak_pruefen', 'einstellungen.peak_beenden',
      'verkauf.shop_not_aus', 'verkauf.shop_verkauf_schalten', 'verkauf.shop_stand_holen',
      'einstellungen.shopify_modus_setzen', 'integrationen.webhooks_registrieren',
      // Bestand korrigieren muss im Peak gehen: ist ein Teil knapper als gedacht, ist das der Weg, den Verkauf zu bremsen.
      'lager.zaehlung_erfassen', 'lager.zaehlung_buchen',
    ]) {
      assert.ok(alleAktionen().some(([n]) => n === name), `${name} gibt es`)
      assert.equal(gesperrt.includes(name), false, `${name} darf im Peak nie gesperrt sein`)
    }
  })
})

describe('Peak-Modus: Bestand anpassen — einzeln ja, in Masse nein', () => {
  test('die Sammelbuchung der Sprach-Erfassung fragt bei mehreren Buchungen nach dem Peak', () => {
    const quelle = readFileSync(new URL('../src/app/(erp)/sprechen/actions.ts', import.meta.url), 'utf8')
    const sammlung = quelle.slice(quelle.indexOf('export async function sammlungBuchen'))
    assert.match(sammlung, /vorgaenge\.length > 1/, 'nur Sammlungen mit mehreren Buchungen')
    assert.match(sammlung, /peakSperrHinweis\(/, 'werden im Peak abgewiesen')
  })

  test('die Massenwege über Odoo sind gesperrt, das Anpassen eines Artikels nicht', () => {
    const peak = Object.fromEntries(alleAktionen().map(([name, a]) => [name, a.imPeak]))
    assert.equal(peak['integrationen.odoo_stuecklisten_uebernehmen'], 'gesperrt', 'übernimmt Bestände vieler Artikel')
    assert.equal(peak['integrationen.odoo_fertigbestand_zuruecknehmen'], 'gesperrt', 'setzt viele Bestände auf 0')
    assert.equal(peak['lager.zaehlung_erfassen'], undefined)
    assert.equal(peak['lager.zaehlung_buchen'], undefined)
    assert.equal(peak['lager.transfer_buchen'], undefined, 'Wareneingang und Lieferung buchen')
    assert.equal(peak['lager.ausschuss_buchen'], undefined)
  })
})

