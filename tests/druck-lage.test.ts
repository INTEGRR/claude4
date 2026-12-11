/**
 * Die Lage eines Druckers in einem Satz (Migration 0164): der rechnende Teil
 * der Druck-Warteschlange ohne Datenbank — Kopfzeile, Seite „Druck" und die
 * Meldung nach dem Einreihen sagen damit dasselbe.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { druckerLage, inStapel, zustandAusAnfrage } from '../src/modules/druck/lage.ts'

const JETZT = new Date('2026-12-11T10:00:00Z')
const vor = (sekunden: number) => new Date(JETZT.getTime() - sekunden * 1000)
const basis = { aktiv: true, pausiert: false, zuletzt_gesehen: vor(3), zustand: null, zustand_am: null }

describe('Druck: Lage eines Druckers', () => {
  test('ohne Lebenszeichen des Druck-Programms: rot „kein Kontakt"', () => {
    assert.deepEqual(
      [druckerLage({ ...basis, zuletzt_gesehen: null }, JETZT).wort, druckerLage({ ...basis, zuletzt_gesehen: null }, JETZT).ampel],
      ['kein Kontakt', 'fehler'],
    )
    const still = druckerLage({ ...basis, zuletzt_gesehen: vor(600) }, JETZT)
    assert.equal(still.ampel, 'fehler')
    assert.match(still.text, /seit 10 Minuten nicht/)
    assert.equal(druckerLage({ ...basis, zuletzt_gesehen: vor(60) }, JETZT).wort, 'bereit', 'Alt-Agenten schweigen bis 60 s im Druck')
  })

  test('Windows meldet den Drucker als nicht bereit: rot mit dem Klartext des Agenten', () => {
    const lage = druckerLage(
      { ...basis, zustand: { bereit: false, text: 'Der Drucker hat kein Papier.' }, zustand_am: vor(4) },
      JETZT,
    )
    assert.deepEqual(lage, { ampel: 'fehler', wort: 'Störung', text: 'Der Drucker hat kein Papier.' })
    // Ein alter Zustand zählt nicht mehr — dann gilt nur der Herzschlag.
    const alt = druckerLage({ ...basis, zustand: { bereit: false, text: 'x' }, zustand_am: vor(500) }, JETZT)
    assert.equal(alt.wort, 'bereit')
  })

  test('angehalten ist gelb und nennt, wie viel wartet; eine Störung geht vor', () => {
    const lage = druckerLage({ ...basis, pausiert: true, offen: 4 }, JETZT)
    assert.equal(lage.ampel, 'warn')
    assert.equal(lage.wort, 'angehalten')
    assert.match(lage.text, /4 Auftrag\/Aufträge warten/)
    const beides = druckerLage(
      { ...basis, pausiert: true, zustand: { bereit: false, text: 'offline' }, zustand_am: vor(2) },
      JETZT,
    )
    assert.equal(beides.wort, 'Störung')
  })

  test('druckt, bereit, abgeschaltet', () => {
    assert.equal(druckerLage({ ...basis, zustand: { bereit: true, laufend: 'x' }, zustand_am: vor(2) }, JETZT).wort, 'druckt')
    assert.equal(druckerLage({ ...basis, offen: 2 }, JETZT).wort, 'druckt')
    assert.deepEqual(druckerLage(basis, JETZT), { ampel: 'ok', wort: 'bereit', text: 'Bereit.' })
    assert.equal(druckerLage({ ...basis, aktiv: false }, JETZT).wort, 'aus')
  })

  test('Zustand vom Agenten ist fremde Hand: nur bekannte Felder, gestutzt', () => {
    assert.deepEqual(
      zustandAusAnfrage({ bereit: false, text: `a\u0007b${'x'.repeat(500)}`, in_windows: 3.7, agent: 'ps-1<script>', admin: true, boese: 1 }),
      { bereit: false, text: `a b${'x'.repeat(297)}`, in_windows: 3, agent: 'ps-1script', admin: true },
    )
    assert.deepEqual(zustandAusAnfrage(null), {})
    assert.deepEqual(zustandAusAnfrage({ bereit: 'ja', in_windows: -5 }), { in_windows: 0 })
  })

  test('Sammeldruck teilt in Stapel fester Größe', () => {
    assert.deepEqual(inStapel([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]])
    assert.deepEqual(inStapel([], 10), [])
    assert.deepEqual(inStapel([1], 0), [[1]])
  })
})
