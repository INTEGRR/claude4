/**
 * Versand-Wächter (0155, Entscheidungslog 2026-12-01) — der pure Teil: wie
 * der Shop-Status gelesen wird und was in der Benachrichtigung steht. Die
 * Gegenprobe selbst prüft tests/prozesse/versandmeldung.test.ts.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dauerText, pruefErgebnis, waechterText } from '../src/modules/integrationen/versand-waechter-logik.ts'

const SENDUNG = { sendung: '00340435096919009288', bestellung: '#45150', lieferung: 'WH/OUT/00644', minuten: 17, gemeldet: false, letzter_stand: 'Keine passenden Positionen zum Fulfillment gefunden' }

test('nur „FULFILLED" ist in Ordnung — alles andere fehlt, ohne Status wird später noch einmal gefragt', () => {
  assert.equal(pruefErgebnis('FULFILLED'), 'ok')
  for (const s of ['UNFULFILLED', 'PARTIALLY_FULFILLED', 'ON_HOLD', 'IN_PROGRESS', 'FEHLT', 'irgendwas']) assert.equal(pruefErgebnis(s), 'fehlt', s)
  for (const s of [null, undefined, '']) assert.equal(pruefErgebnis(s), 'unklar')
})

test('die Benachrichtigung sagt, was los ist, was es für den Kunden heißt und was zu tun ist', () => {
  const text = waechterText(SENDUNG, 'UNFULFILLED')
  assert.match(text, /^🚨 Versendet, aber nicht im Shop gemeldet: #45150 \(Sendung 00340435096919009288, Lieferung WH\/OUT\/00644, seit 17 Minuten ausgebucht\)/)
  assert.match(text, /Shopify zeigt „nicht versendet"\. Der Kunde hat keine Versandmail bekommen\./)
  assert.match(text, /Stand der Meldung: Keine passenden Positionen zum Fulfillment gefunden\./)
  assert.match(text, /Bitte in Shopify prüfen/)

  // Gemeldet, aber im Shop nur teilweise: andere Überschrift, andere Folge.
  const teil = waechterText({ ...SENDUNG, gemeldet: true, letzter_stand: null }, 'PARTIALLY_FULFILLED')
  assert.match(teil, /^🚨 Versand im Shop unvollständig: #45150 ist in KRNL komplett versendet/)
  assert.match(teil, /Shopify zeigt „nur teilweise versendet"\. Ein Teil der Bestellung steht im Shop noch offen\./)
  assert.doesNotMatch(teil, /Stand der Meldung/)

  assert.match(waechterText(SENDUNG, 'FEHLT'), /Bestellung im Shop nicht gefunden/)
  assert.match(waechterText(SENDUNG, 'NEUER_STATUS'), /„NEUER_STATUS"/)
})

test('Dauer in Worten', () => {
  assert.deepEqual([0, 17, 89, 90, 300, 2880, 4320].map(dauerText), ['1 Minuten', '17 Minuten', '89 Minuten', '2 Stunden', '5 Stunden', '2 Tagen', '3 Tagen'])
})

test('Wächter: der Zeitplan ruft den Versand-Wächter jede Minute — und nie blockierend', () => {
  const cron = readFileSync(new URL('../src/app/api/cron/route.ts', import.meta.url), 'utf8')
  assert.match(cron, /versandMeldungenPruefen\(\)\.catch\(\(\) => null\)/)
  const jobs = cron.slice(cron.indexOf("case 'jobs'"), cron.indexOf("case 'mail'"))
  assert.match(jobs, /versandMeldungenPruefen/, 'im minütlichen Lauf')
})
