/**
 * Abverkauf (0144): die Rechenlogik des Command Centers — Reichweite in
 * Tastaturen, Tempo, Prognose und die Reihenfolge des Rankings.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  type TeilRoh,
  FENSTER,
  abverkaufRang,
  anteile,
  dauerText,
  fensterAus,
  fensterSpanne,
  istRueckblick,
  reichweiteText,
  teilZeile,
} from '../src/modules/verkauf/abverkauf-logik.ts'

const teil = (name: string, x: Partial<TeilRoh>): TeilRoh => ({
  id: name, name, sku: null, je: 1, artikel: 1, frei: 0, nutzbar: 0, gesperrt: false, fehlt: 0, fenster: 0, m15: 0, m60: 0, ...x,
})

test('gerechnet wird in Tastaturen: Stück je Tastatur teilt Bestand und Nachfrage', () => {
  const z = teilZeile(teil('Switch', { je: 99, nutzbar: 99 * 12 + 50, fenster: 99 * 6, m15: 99 * 2, m60: 99 * 5 }))
  assert.deepEqual([z.reicht, z.verkauft, z.tempo, z.minuten], [12, 6, 8, 90])
  assert.equal(z.anteil, 12 / 18)
  assert.equal(z.zustand, 'ok')
})

test('Tempo: die letzten 15 Minuten zählen — ist dort Ruhe, die letzte Stunde', () => {
  assert.equal(teilZeile(teil('a', { nutzbar: 10, m15: 3, m60: 4 })).tempo, 12)
  assert.equal(teilZeile(teil('b', { nutzbar: 10, m15: 0, m60: 4 })).tempo, 4)
  assert.equal(teilZeile(teil('c', { nutzbar: 10 })).minuten, null, 'ohne Abverkauf keine Prognose')
})

test('Zustand: überverkauft vor leer, kritisch unter 15 Minuten, knapp unter einer Stunde', () => {
  const zustand = (x: Partial<TeilRoh>) => teilZeile(teil('x', x)).zustand
  assert.equal(zustand({ nutzbar: 2, m15: 3 }), 'kritisch') // 12/Std → 10 Min
  assert.equal(zustand({ nutzbar: 6, m15: 2 }), 'knapp') // 8/Std → 45 Min
  assert.equal(zustand({ nutzbar: 40, m15: 2 }), 'ok')
  assert.equal(zustand({ nutzbar: 0 }), 'leer')
  assert.equal(zustand({ nutzbar: 0, fehlt: 3 }), 'ueberverkauft')
  assert.equal(zustand({ nutzbar: 0, fehlt: 3, gesperrt: true }), 'gesperrt', 'von Hand gesperrt geht vor')
  // Lücke in Tastaturen, aufgerundet: 100 fehlende Switches sind zwei Tastaturen.
  assert.equal(teilZeile(teil('s', { je: 99, fehlt: 100 })).fehlt, 2)
})

test('Ranking: überverkauft, dann nach Minuten bis leer, dann nach Reichweite — Leeres und Gesperrtes ohne Platz', () => {
  const r = abverkaufRang([
    teil('viel da', { nutzbar: 500 }),
    teil('gesperrt', { nutzbar: 0, gesperrt: true, fenster: 9 }),
    teil('in 30 Min', { nutzbar: 4, m15: 2 }),
    teil('leer', { nutzbar: 0 }),
    teil('wenig, kein Tempo', { nutzbar: 3 }),
    teil('in 10 Min', { nutzbar: 2, m15: 3 }),
    teil('Lücke 1', { fehlt: 1 }),
    teil('Lücke 5', { fehlt: 5 }),
  ])
  assert.deepEqual(r.map((x) => x.name), [
    'Lücke 5', 'Lücke 1', 'in 10 Min', 'in 30 Min', 'wenig, kein Tempo', 'viel da', 'leer', 'gesperrt',
  ])
  assert.deepEqual(r.map((x) => x.rang), [1, 2, 3, 4, 5, 6, null, null])
})

test('Dauer in Worten und Balkenanteile', () => {
  assert.deepEqual([0.4, 12, 60, 130, 2000].map(dauerText), ['unter 1 Min', '12 Min', '1 Std', '2 Std 10 Min', 'über 1 Tag'])
  assert.deepEqual(anteile([{ menge: 4 }, { menge: 1 }, { menge: 0 }]).map((x) => x.anteil), [1, 0.25, 0])
  assert.deepEqual(anteile([]), [])
  assert.deepEqual(['15', '60', '180', 'heute', 'quatsch', null].map(fensterAus), ['15', '60', '180', 'heute', 'heute', 'heute'])
})

// --- Rückblick (Entscheidungslog 2026-11-30) --------------------------------

test('Zeitfenster: kurze sind live, ab 7 Tagen Rückblick — Unbekanntes bleibt „heute"', () => {
  assert.deepEqual(FENSTER.filter((f) => f.rueckblick).map((f) => f.label), ['7 Tage', '4 Wochen', '2 Monate', '3 Monate', '6 Monate'])
  assert.deepEqual(['7t', '28t', '2m', '3m', '6m', '9m', ''].map(fensterAus), ['7t', '28t', '2m', '3m', '6m', 'heute', 'heute'])
  assert.deepEqual(['15', 'heute', '7t', '6m'].map((f) => istRueckblick(fensterAus(f))), [false, false, true, true])
  assert.equal(fensterSpanne('heute'), null, 'heute = seit Mitternacht')
  assert.deepEqual(fensterSpanne('180'), { monate: 0, tage: 0, minuten: 180 })
  assert.deepEqual(fensterSpanne('28t'), { monate: 0, tage: 28, minuten: 0 })
  assert.deepEqual(fensterSpanne('2m'), { monate: 2, tage: 0, minuten: 0 })
})

test('Rückblick: Tempo ist der Schnitt je Woche, die Reichweite rechnet in Tagen', () => {
  // 28 Tastaturen in 28 Tagen = 7 je Woche; Bestand für 40 Tastaturen reicht 40 Tage.
  const z = teilZeile(teil('Switch', { je: 99, frei: 99 * 41, nutzbar: 99 * 40 + 50, fenster: 99 * 28, alt: 99 * 3, m15: 99 * 9 }), { art: 'rueckblick', tage: 28 })
  assert.deepEqual([z.reicht, z.verkauft, z.tempo, z.minuten], [40, 28, 7, 40 * 24 * 60])
  assert.deepEqual([z.stueck, z.frei, z.alt], [99 * 28, 99 * 41, 99 * 3], 'Stück des Teils stehen dabei')
  assert.equal(z.zustand, 'knapp', 'unter acht Wochen')
  const zustand = (x: Partial<TeilRoh>, tage = 28) => teilZeile(teil('x', x), { art: 'rueckblick', tage }).zustand
  assert.equal(zustand({ nutzbar: 10, fenster: 28 }), 'kritisch') // 1 je Tag → 10 Tage
  assert.equal(zustand({ nutzbar: 60, fenster: 28 }), 'ok') // 60 Tage
  assert.equal(zustand({ nutzbar: 60 }), 'ok', 'ohne Verbrauch keine Warnung')
  assert.equal(zustand({ nutzbar: 0, fenster: 28 }), 'leer')
  assert.equal(zustand({ nutzbar: 0, fehlt: 2, fenster: 28 }), 'ueberverkauft')
  // Das Live-Tempo der letzten Minuten spielt im Rückblick keine Rolle — und umgekehrt.
  assert.equal(teilZeile(teil('y', { nutzbar: 10, fenster: 28, m15: 3 })).tempo, 12)
  // Weniger als ein Tag Daten: gerechnet wird mit einem Tag, nicht mit Bruchteilen.
  assert.equal(teilZeile(teil('z', { nutzbar: 10, fenster: 2 }), { art: 'rueckblick', tage: 0.1 }).tempo, 14)
})

test('Rückblick-Ranking: was bei diesem Schnitt zuerst ausgeht, steht oben', () => {
  const r = abverkaufRang([
    teil('reicht 100 Tage', { nutzbar: 100, fenster: 28 }),
    teil('kein Verbrauch', { nutzbar: 5 }),
    teil('reicht 10 Tage', { nutzbar: 10, fenster: 28 }),
    teil('überverkauft', { fehlt: 1, fenster: 28 }),
  ], { art: 'rueckblick', tage: 28 })
  assert.deepEqual(r.map((x) => x.name), ['überverkauft', 'reicht 10 Tage', 'reicht 100 Tage', 'kein Verbrauch'])
})

test('Reichweite in Worten: Tage, Wochen, Monate', () => {
  const tag = 24 * 60
  assert.deepEqual(
    [0.5, 1, 5, 13.4, 14, 40, 83, 84, 200, 729, 730].map((t) => reichweiteText(t * tag)),
    ['unter 1 Tag', '1 Tag', '5 Tage', '13 Tage', '2 Wochen', '6 Wochen', '12 Wochen', '3 Monate', '7 Monate', '24 Monate', 'über 2 Jahre'],
  )
})
