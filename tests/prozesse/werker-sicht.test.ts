import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { REGISTRY } from '../../src/modules/prozesse/registry/index.ts'
import { befehlsKatalog } from '../../src/modules/befehle.ts'

/**
 * Werker-Sicht (Entscheidungslog 2026-11-29) im Befehlsfeld: was Lager- und
 * Fertigungsmitarbeiter nicht sehen, lässt sich auch nicht tippen — weder
 * die gesperrten Seiten noch deren Aktionen. Matrix, Seiten-Schranken und
 * die geschlossene Aktionsliste prüft tests/werker-sicht.test.ts.
 */

const WERKER = ['lager', 'fertigung', ['lager', 'fertigung']] as const

describe('Werker-Sicht: Befehlsfeld', () => {
  const alleProzesse = () => true

  test('gesperrte Seiten stehen für Werker nicht im Katalog, die Arbeitslisten schon', () => {
    for (const rolle of WERKER) {
      const pfade = new Set(befehlsKatalog(rolle, alleProzesse).seiten.map((s) => s.href))
      for (const gesperrt of [
        '/fertigung/stuecklisten', '/fertigung/arbeitsplaetze', '/lager/bestand', '/lager/bewertung',
        '/lager/beschaffung', '/lager/lose', '/lager/inventur', '/produkte', '/produkte/zuordnung',
        '/tickets', '/auswertungen', '/auswertungen/kennzahlen',
      ]) {
        assert.equal(pfade.has(gesperrt), false, `${String(rolle)} sieht ${gesperrt}`)
      }
      assert.equal(pfade.has('/scanner'), true)
      assert.equal(pfade.has('/reparatur'), true)
    }
    const beide = new Set(befehlsKatalog(['lager', 'fertigung'], alleProzesse).seiten.map((s) => s.href))
    for (const offen of ['/fertigung', '/fertigung/montage', '/versand', '/kommissionieren', '/versand/retouren', '/lager', '/lager/zulauf']) {
      assert.equal(beide.has(offen), true, `Lager + Fertigung: ${offen} fehlt`)
    }
  })

  test('die Reparaturanfrage (Laufzeit-Prozess) fehlt für Werker, das Büro hat sie', () => {
    const prozesse = [{ code: 'reparatur_anfrage', name: 'Reparaturanfrage', bereich: 'reparatur' }]
    const ziel = '/vorgaenge/prozess/reparatur_anfrage'
    assert.equal(befehlsKatalog(['lager', 'fertigung'], alleProzesse, [], prozesse).seiten.some((s) => s.href === ziel), false)
    assert.equal(befehlsKatalog('mitarbeiter', alleProzesse, [], prozesse).seiten.some((s) => s.href === ziel), true)
  })
})

describe('Werker-Sicht: Aktionen im Befehlsfeld', () => {
  test('Aktionen mit feinem Bereich tauchen für Werker nicht auf, „Fehler melden" schon', () => {
    const fein = Object.entries(REGISTRY as Record<string, { verlangt?: string }>)
      .filter(([, a]) => a.verlangt)
      .map(([name]) => name)
    assert.ok(fein.length >= 20, `nur ${fein.length} Aktionen mit feinem Bereich`)
    const namen = new Set(befehlsKatalog(['lager', 'fertigung'], () => true).aktionen.map((a) => a.name))
    for (const name of fein) assert.equal(namen.has(name), false, name)
    assert.equal(namen.has('fehler.ticket_melden'), true)
    // Das Büro tippt sie weiter.
    const buero = new Set(befehlsKatalog('mitarbeiter', () => true).aktionen.map((a) => a.name))
    assert.equal(buero.has('lager.zaehlung_erfassen'), true)
    assert.equal(buero.has('fertigung.stueckliste_anlegen'), true)
  })
})
