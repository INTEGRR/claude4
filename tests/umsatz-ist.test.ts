/**
 * Controlling, Phase 1 (0152, Entscheidungslog 2026-12-01): die Ist-Tabelle
 * des Umsatzes — Zeilen je Planprodukt, „Übriges", Summe = Verkauf — und der
 * Plan des laufenden Monats anteilig bis heute.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { type IstZeile, UEBRIGES, abweichung, istMatrix, monatKurz, monatsLabel, monatsListe, planBisHeute } from '../src/modules/finanzen/umsatz-ist.ts'
import { FINANZ_SPERRE } from '../src/modules/ki/sql-tool.ts'

test('Monatsliste: zurück und voraus, über den Jahreswechsel', () => {
  assert.deepEqual(monatsListe('2026-12', 2), ['2026-10', '2026-11', '2026-12'])
  assert.deepEqual(monatsListe('2026-12', 1, 2), ['2026-11', '2026-12', '2027-01', '2027-02'])
  assert.deepEqual(monatsListe('2027-01', 2), ['2026-11', '2026-12', '2027-01'])
  assert.match(monatsLabel('2026-11'), /Nov\.? 26/)
  assert.deepEqual(['2026-11', '2027-01'].map(monatKurz), ['11/26', '01/27'])
})

test('Ist-Tabelle: je Planprodukt eine Zeile, der Rest ist „Übriges" — die Summe ist der Verkauf', () => {
  const monate = ['2026-10', '2026-11', '2026-12']
  const zeilen: IstZeile[] = [
    { monat: '2026-11', planproduktId: 'he', stueck: 124, netto: 52080 },
    { monat: '2026-11', planproduktId: 'mx', stueck: 68, netto: 23800 },
    { monat: '2026-11', planproduktId: null, stueck: null, netto: 35866.4 },
    { monat: '2026-12', planproduktId: 'he', stueck: 2, netto: 840 },
    { monat: '2026-12', planproduktId: null, stueck: null, netto: -32 },
    { monat: '2026-10', planproduktId: null, stueck: null, netto: 7368 },
    // Außerhalb der Achse: zählt nicht.
    { monat: '2026-09', planproduktId: 'he', stueck: 9, netto: 999 },
    // Ein Planprodukt, das es nicht mehr gibt: zählt als Übriges, geht nicht verloren.
    { monat: '2026-11', planproduktId: 'geloescht', stueck: 3, netto: 100 },
  ]
  const m = istMatrix(monate, zeilen, [
    { id: 'he', name: 'Native 1800 HE', art: 'stueck' },
    { id: 'mx', name: 'Native 1800 MX', art: 'stueck' },
    { id: 'rest', name: 'Zubehör pauschal', art: 'pauschal' },
  ])
  assert.deepEqual(m.zeilen.map((z) => z.name), ['Native 1800 HE', 'Native 1800 MX', 'Zubehör pauschal', UEBRIGES])
  assert.deepEqual(m.zeilen[0].zellen, [{ stueck: null, netto: 0 }, { stueck: 124, netto: 52080 }, { stueck: 2, netto: 840 }])
  assert.deepEqual(m.zeilen[0].summe, 52920)
  assert.deepEqual(m.zeilen[2].zellen.map((c) => c.netto), [0, 0, 0], 'ein Planprodukt ohne Umsatz steht trotzdem da')
  const uebriges = m.zeilen[3]
  assert.deepEqual(uebriges.zellen.map((c) => [c.stueck, c.netto]), [[null, 7368], [null, 35966.4], [null, -32]], 'Stück sind dort ohne Aussage')
  assert.deepEqual(m.summe, [7368, 111846.4, 808])
  // Ohne Planprodukte steht alles in „Übriges".
  const ohne = istMatrix(monate, zeilen, [])
  assert.deepEqual(ohne.zeilen.map((z) => z.name), [UEBRIGES])
  assert.deepEqual(ohne.summe, [7368, 111846.4, 808])
})

test('laufender Monat: Plan anteilig bis heute und die Abweichung dazu', () => {
  assert.equal(planBisHeute(25210.08, 1, 31), 813.23)
  assert.equal(planBisHeute(31000, 31, 31), 31000)
  assert.equal(planBisHeute(31000, 40, 31), 31000, 'nie mehr als der Monat')
  assert.equal(planBisHeute(0, 10, 31), 0)
  assert.deepEqual(abweichung(808, 813.23), { betrag: -5.23, pct: -1 })
  assert.deepEqual(abweichung(1200, 1000), { betrag: 200, pct: 20 })
  assert.deepEqual(abweichung(500, 0), { betrag: 500, pct: null }, 'ohne Plan kein Prozentwert')
})

test('die neuen Funktionen stehen hinter der Finanz-Sperre der KI', () => {
  for (const aufruf of ['umsatz_ist(6)', 'verkauf_ist_monate(3)', "finanz_cashflow('base', 'monat', 12, true)"]) {
    assert.match(`select * from ${aufruf}`, FINANZ_SPERRE, aufruf)
  }
})
