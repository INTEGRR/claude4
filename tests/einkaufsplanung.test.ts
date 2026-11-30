/**
 * Einkaufsplanung im Cashflow und EK-Preise je Stückliste (Entscheidungslog
 * 2026-11-30), der datenbankfreie Teil: in welcher Periode eine
 * Planbestellung zählt, welcher Zahltag ein Ablegen bedeutet, Bedarf und
 * Betrag — und das Zuordnen einer eingefügten Preisliste. Die Wirkung in der
 * Prognose prüft tests/prozesse/einkaufsplanung.test.ts.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  bedarf,
  betragAus,
  periodenIndex,
  wirkung,
  zahltagIn,
} from '../src/modules/finanzen/einkaufsplanung.ts'
import { preiseAusText } from '../src/modules/finanzen/ek-preise.ts'
import { REGISTRY } from '../src/modules/prozesse/registry/index.ts'
import { aktionErlaubt, aktionPruefen } from '../src/modules/prozesse/torwaechter.ts'
import { FINANZ_SPERRE } from '../src/modules/ki/sql-tool.ts'

const MONATE = [
  { von: '2026-12-01', bis: '2026-12-31' },
  { von: '2027-01-01', bis: '2027-01-31' },
  { von: '2027-02-01', bis: '2027-02-28' },
]

describe('Einkaufsplanung: Perioden und Beträge', () => {
  test('eine Planbestellung zählt in der Periode ihres Zahltags', () => {
    assert.equal(periodenIndex('2026-12-15', MONATE, '2026-12-02'), 0)
    assert.equal(periodenIndex('2027-01-01', MONATE, '2026-12-02'), 1)
    assert.equal(periodenIndex('2027-02-28', MONATE, '2026-12-02'), 2)
  })

  test('Überfälliges zählt wie in der Prognose in der ersten Periode, Späteres liegt außerhalb', () => {
    assert.equal(periodenIndex('2026-11-20', MONATE, '2026-12-02'), 0)
    assert.equal(periodenIndex('2027-03-01', MONATE, '2026-12-02'), -1)
  })

  test('Ablegen heißt: erster Tag der Periode — in der laufenden aber nie vor heute', () => {
    assert.equal(zahltagIn(MONATE[1], '2026-12-02'), '2027-01-01')
    assert.equal(zahltagIn(MONATE[0], '2026-12-02'), '2026-12-02')
    // Was abgelegt wird, landet auch wieder in genau dieser Periode.
    for (const [i, p] of MONATE.entries()) {
      assert.equal(periodenIndex(zahltagIn(p, '2026-12-02'), MONATE, '2026-12-02'), i)
    }
  })

  test('Bedarf und Betrag: auf Cent, und 0 solange etwas fehlt', () => {
    assert.equal(bedarf(250, 1), 250)
    assert.equal(bedarf(72, 100), 7200)
    assert.equal(bedarf(0, 1), 0)
    assert.equal(betragAus(72, 45), 3240)
    assert.equal(betragAus(7200, 0.2875), 2070)
    assert.equal(betragAus(3, 0.335), 1.01)
    assert.equal(betragAus(10, 0), 0, 'ohne Preis kein Betrag — dann lässt sich nichts einplanen')
    assert.equal(betragAus(0, 45), 0)
  })

  test('die Wirkung der Planung ist die Differenz zum Verlauf ohne Planung', () => {
    assert.equal(wirkung({ von: '', bis: '', endsaldo: 8750, ohnePlanung: 20000 }), -11250)
    assert.equal(wirkung({ von: '', bis: '', endsaldo: 20000, ohnePlanung: 20000 }), 0)
  })
})

describe('EK-Preise je Stückliste: Liste einfügen', () => {
  const teile = [
    { template_id: 'a', skus: 'PCB-HE-1800-001', name: 'Native 1800 PCB HE' },
    { template_id: 'b', skus: 'CS-1800-BLK-001, CS-1800-BLU-001', name: 'Native 1800 Case' },
    { template_id: 'c', skus: null, name: '3d PLA Filament' },
  ]

  test('aus Excel kopiert, mit Semikolon, Doppelpunkt oder Leerzeichen', () => {
    const r = preiseAusText(
      ['PCB-HE-1800-001\t45', 'cs-1800-blu-001; 38,50', '# Kommentar', '', '3d PLA Filament: 20 €'].join('\n'),
      teile,
    )
    assert.deepEqual(r.treffer, [
      { template_id: 'a', preis: 45 },
      { template_id: 'b', preis: 38.5 },
      { template_id: 'c', preis: 20 },
    ])
    assert.deepEqual(r.unbekannt, [])
    assert.deepEqual(r.unlesbar, [])
    assert.deepEqual(preiseAusText('PCB-HE-1800-001 45,00', teile).treffer, [{ template_id: 'a', preis: 45 }])
  })

  test('Fremdes und Unlesbares wird genannt statt geschluckt', () => {
    const r = preiseAusText(['GIBT-ES-NICHT\t12', 'PCB-HE-1800-001', 'PCB-HE-1800-001; viel'].join('\n'), teile)
    assert.deepEqual(r.treffer, [])
    assert.deepEqual(r.unbekannt, ['GIBT-ES-NICHT'])
    assert.equal(r.unlesbar.length, 2)
  })

  test('doppelte Zeilen: die letzte gilt; Tausenderpunkt und Komma werden gelesen', () => {
    const r = preiseAusText('PCB-HE-1800-001;40\nPCB-HE-1800-001;1.045,50', teile)
    assert.deepEqual(r.treffer, [{ template_id: 'a', preis: 1045.5 }])
  })
})

describe('Einkaufsplanung: Aktionen im Katalog', () => {
  test('eine Planbestellung braucht einen Betrag oder Artikel mit Menge, und einen Namen', () => {
    const pruefen = (parameter: Record<string, unknown>) =>
      aktionPruefen('finanzen.planbestellung_anlegen', { parameter })
    const artikel = '11111111-1111-4111-8111-111111111111'
    assert.doesNotThrow(() => pruefen({ bezeichnung: 'Gehäuse', betrag: 5000, zahlung_am: '2027-02-01' }))
    assert.doesNotThrow(() => pruefen({ variant_id: artikel, menge: 72, zahlung_am: '2027-02-01' }))
    assert.throws(() => pruefen({ bezeichnung: 'Gehäuse', zahlung_am: '2027-02-01' }), /Betrag/)
    assert.throws(() => pruefen({ betrag: 5000, zahlung_am: '2027-02-01' }), /Bezeichnung/)
    assert.throws(() => pruefen({ bezeichnung: 'x', betrag: -1, zahlung_am: '2027-02-01' }), /größer als null/)
    assert.throws(() => pruefen({ bezeichnung: 'x', betrag: 1, zahlung_am: '01.02.2027' }), /JJJJ-MM-TT/)
  })

  test('geplant wird im Finanzbereich; Einkaufspreise setzt, wer Produkte pflegen darf', () => {
    for (const name of ['finanzen.planbestellung_anlegen', 'finanzen.planbestellung_verschieben', 'finanzen.planbestellung_entfernen'] as const) {
      assert.equal(REGISTRY[name].bereich, 'finanzen', name)
      assert.equal(aktionErlaubt(REGISTRY[name], 'lager'), false, name)
      assert.equal(aktionErlaubt(REGISTRY[name], 'mitarbeiter', ['finanzen:zugriff']), true, name)
    }
    const preise = REGISTRY['produkte.ek_preise_setzen']
    assert.equal(aktionErlaubt(preise, 'fertigung'), false, 'Werker sehen und setzen keine Kosten')
    assert.equal(aktionErlaubt(preise, 'lager'), false)
    assert.throws(() => aktionPruefen('produkte.ek_preise_setzen', { parameter: { preise: [] } }), /mindestens einen Preis/)
    assert.throws(
      () => aktionPruefen('produkte.ek_preise_setzen', { parameter: { preise: [{ template_id: 'x', preis: 1 }] } }),
    )
  })

  test('die Planbestellungen gehören zu den Finanzdaten der KI-Sperre', () => {
    assert.match('select * from planbestellungen', FINANZ_SPERRE)
    assert.match('select * from finanz_prognose_kern(\'base\', \'monat\', 12, false)', FINANZ_SPERRE)
  })
})
