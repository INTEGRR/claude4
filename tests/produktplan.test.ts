/**
 * Umsatzplan je Produkt (0151, Entscheidungslog 2026-11-30), der
 * datenbankfreie Teil: Umsatz einer Zelle, Vorschlag aus dem Ist, das
 * Szenario-Band und die Aktionen im Katalog. Die Summe in den Umsatzplan und
 * die Wirkung im Cashflow prüft tests/prozesse/produktplan.test.ts.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  type IstMonat,
  band,
  einheitlich,
  preisAusIst,
  umsatz,
  vorschlagAusIst,
} from '../src/modules/finanzen/produktplan.ts'
import { REGISTRY } from '../src/modules/prozesse/registry/index.ts'
import { aktionErlaubt, aktionPruefen } from '../src/modules/prozesse/torwaechter.ts'
import { FINANZ_SPERRE } from '../src/modules/ki/sql-tool.ts'

const IST: IstMonat[] = [
  { monat: '2026-09', stueck: 24, netto: 5800 },
  { monat: '2026-10', stueck: 28, netto: 6770 },
  { monat: '2026-11', stueck: 53, netto: 12800 },
  { monat: '2026-12', stueck: 2, netto: 480 }, // laufender Monat, unvollständig
]

describe('Umsatzplan je Produkt: Rechenregeln', () => {
  test('Umsatz: Stück × Nettopreis, pauschal die Menge selbst', () => {
    assert.equal(umsatz('stueck', 25, 377.31), 9432.75)
    assert.equal(umsatz('pauschal', 4000, 0), 4000)
    assert.equal(umsatz('stueck', 0, 377.31), 0)
    assert.equal(umsatz('stueck', 10, 0), 0, 'ohne Preis kein Umsatz — das fällt in der Summe auf')
  })

  test('Vorschlag: Schnitt der vollen Monate mit Absatz, der laufende zählt nicht', () => {
    assert.equal(vorschlagAusIst(IST, '2026-12', 'stueck'), 35) // (24 + 28 + 53) / 3
    assert.equal(vorschlagAusIst(IST, '2026-12', 'pauschal'), 8457) // Beträge auf den Euro
    assert.equal(vorschlagAusIst([{ monat: '2026-12', stueck: 124, netto: 54000 }], '2026-12', 'stueck'), null,
      'ein Produkt, das erst im laufenden Monat startete, hat noch keinen Schnitt')
    assert.equal(vorschlagAusIst([], '2026-12', 'stueck'), null)
  })

  test('Durchschnittspreis aus dem Ist: Nettoumsatz durch Stück', () => {
    assert.equal(preisAusIst(IST), 241.59) // 25.850 / 107
    assert.equal(preisAusIst([]), null)
  })

  test('Band: Worst und Best aus der Basis, ganze Stück, nie negativ', () => {
    assert.deepEqual(band(40, 15, 20), { worst: 32, base: 40, best: 46 })
    assert.deepEqual(band(3, 15, 20), { worst: 2, base: 3, best: 3 })
    assert.deepEqual(band(10, 0, 150), { worst: 0, base: 10, best: 10 })
  })

  test('die Annahme je Monat ist nur dann eine, wenn alle Monate gleich stehen', () => {
    assert.equal(einheitlich([40, 40, 40]), 40)
    assert.equal(einheitlich([40, 25, 40]), null)
    assert.equal(einheitlich([40, undefined, 40]), null)
    assert.equal(einheitlich([]), null)
  })
})

describe('Umsatzplan je Produkt: Aktionen im Katalog', () => {
  const ID = '11111111-1111-4111-8111-111111111111'

  test('Planmengen: Monat als JJJJ-MM, mindestens ein Szenario, Zeitraum vorwärts', () => {
    const pruefen = (parameter: Record<string, unknown>) =>
      aktionPruefen('finanzen.planprodukt_mengen_setzen', { parameter })
    assert.doesNotThrow(() => pruefen({ planprodukt_id: ID, von: '2026-12', bis: '2027-11', base: 40 }))
    assert.doesNotThrow(() => pruefen({ planprodukt_id: ID, von: '2026-12', bis: '2026-12', worst: 0, best: 60 }))
    assert.throws(() => pruefen({ planprodukt_id: ID, von: '2026-12', bis: '2027-11' }), /mindestens eine Menge/)
    assert.throws(() => pruefen({ planprodukt_id: ID, von: '2027-03', bis: '2027-01', base: 1 }), /endet vor/)
    assert.throws(() => pruefen({ planprodukt_id: ID, von: '2026-12-01', bis: '2026-12', base: 1 }), /JJJJ-MM/)
    assert.throws(() => pruefen({ planprodukt_id: ID, von: '2026-12', bis: '2026-12', base: -1 }))
  })

  test('das Formular zum Anlegen: Komma-Preis, mehrere Artikel, leerer Preis bleibt leer', () => {
    const fd = new FormData()
    fd.set('name', ' Native 1800 HE ')
    fd.set('art', 'stueck')
    fd.set('preis_netto', '1.377,31')
    fd.append('template_ids', ID)
    fd.append('template_ids', '22222222-2222-4222-8222-222222222222')
    const { werte } = aktionPruefen('finanzen.planprodukt_anlegen', { formData: fd })
    assert.equal(werte.name, 'Native 1800 HE')
    assert.equal(werte.preis_netto, 1377.31)
    assert.equal((werte.template_ids as string[]).length, 2)

    fd.set('preis_netto', '')
    assert.equal(aktionPruefen('finanzen.planprodukt_anlegen', { formData: fd }).werte.preis_netto, undefined)
    fd.set('preis_netto', 'viel')
    assert.throws(() => aktionPruefen('finanzen.planprodukt_anlegen', { formData: fd }))
  })

  test('das Formular zum Ändern schickt die Artikelliste nur mit Marker — sonst bliebe sie beim Umbenennen nicht stehen', () => {
    const fd = new FormData()
    fd.set('planprodukt_id', ID)
    fd.set('name', 'Native 75')
    assert.equal(aktionPruefen('finanzen.planprodukt_aendern', { formData: fd }).werte.template_ids, undefined)
    fd.set('artikel_gesendet', '1')
    assert.deepEqual(aktionPruefen('finanzen.planprodukt_aendern', { formData: fd }).werte.template_ids, [])
  })

  test('geplant wird im Finanzbereich, und die Tabellen gehören zur Finanzsperre der KI', () => {
    for (const name of [
      'finanzen.planprodukt_anlegen',
      'finanzen.planprodukt_aendern',
      'finanzen.planprodukt_entfernen',
      'finanzen.planprodukt_mengen_setzen',
    ] as const) {
      assert.equal(REGISTRY[name].bereich, 'finanzen', name)
      assert.equal(aktionErlaubt(REGISTRY[name], 'fertigung'), false, name)
      assert.equal(aktionErlaubt(REGISTRY[name], 'mitarbeiter', ['finanzen:zugriff']), true, name)
    }
    for (const tabelle of ['planprodukte', 'planprodukt_artikel', 'planprodukt_mengen', 'planprodukt_ist(3)']) {
      assert.match(`select * from ${tabelle}`, FINANZ_SPERRE, tabelle)
    }
  })
})
