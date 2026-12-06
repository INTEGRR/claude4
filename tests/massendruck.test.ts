import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  type MassendruckBefund,
  massendruckAuswahl,
  sprungText,
} from '../src/modules/versand/massendruck-logik.ts'

/**
 * Massendruck nur für die angezeigten Lieferungen (Entscheidungslog
 * 2026-12-06): Reihenfolge der Anfrage, jede neu geprüft, Abweichungen
 * übersprungen und genannt. Der Prozesstest dazu steht in
 * tests/prozesse/label-ausbuchen.test.ts.
 */

const ok = (id: string, extra: Partial<MassendruckBefund> = {}): MassendruckBefund => ({
  id, number: `L-${id}`, versandbereit: true, label: false, klaeren: false, halt: false, ...extra,
})

describe('Massendruck: Auswahl aus den angezeigten IDs', () => {
  test('Reihenfolge der Anzeige, nicht der Datenbank; doppelte IDs einmal', () => {
    const a = massendruckAuswahl(['3', '1', '2', '1'], [ok('1'), ok('2'), ok('3')])
    assert.deepEqual(a.stapel.map((s) => s.id), ['3', '1', '2'])
    assert.deepEqual(a.uebersprungen, [])
  })

  test('jede Abweichung wird übersprungen und benannt', () => {
    const a = massendruckAuswahl(
      ['l', 'k', 'h', 'v', 'x', 'g'],
      [
        ok('l', { label: true, versandbereit: false }),
        ok('k', { klaeren: true }),
        ok('h', { halt: true, versandbereit: false }),
        ok('v', { versandbereit: false }),
        ok('g'),
      ],
    )
    assert.deepEqual(a.stapel.map((s) => s.id), ['g'])
    assert.deepEqual(
      a.uebersprungen.map((u) => u.grund),
      ['hat schon ein Label', 'Adresse klären', 'im Shop angehalten', 'nicht mehr versandbereit', 'nicht gefunden'],
    )
    assert.equal(
      sprungText(a.uebersprungen.slice(0, 2)),
      '2 übersprungen: L-l (hat schon ein Label) | L-k (Adresse klären)',
    )
    assert.match(sprungText(a.uebersprungen) ?? '', /^5 übersprungen: .* \| x \(nicht gefunden\)$/)
    assert.equal(sprungText([]), null)
  })
})
