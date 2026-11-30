/**
 * Montage-Zählliste (Entscheidungslog 2026-11-30): die Rechenlogik der
 * druckbaren Strichliste — Rolle der Teile, Split Space, die beiden Listen
 * und die Strichfelder.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  type ZaehlAuftrag,
  felderJeReihe,
  istSplitSpace,
  strichfelder,
  teilName,
  teilNummer,
  teilRolle,
  zaehlliste,
} from '../src/modules/fertigung/zaehlliste-logik.ts'

const PC = { name: 'Native 1800 Mounting Plate PC', sku: 'MP-P-1800-001' }
const FR4 = { name: 'Native 1800 Mounting Plate FR4', sku: 'MP-F-1800-001' }
const PC75 = { name: '[MP-P-ISO-N75-001] Mounting Plate Polycarbonat ISO für N75', sku: 'MP-P-ISO-N75-001' }
const PCB_HE = { name: 'Native 1800 PCB HE', sku: 'PCB-HE-1800-001' }
const PCB_MX = { name: 'Native 1800 PCB MX', sku: 'PCB-MX-1800-001' }
const PCB_75 = { name: 'NATIVE 75 Hot Swap PCB', sku: 'PCB-ISO-N75-001' }
const TOCHTER = { name: 'Native 1800 USB Daughter Board', sku: 'PCB-DB-1800-001' }
const SILENT = { name: 'Gateron Jade Silent HE Switch (linear, 33 g, einstellbar)', sku: 'SW-GT-JSI-001' }
const MAX = { name: 'Gateron Jade Max HE Switch (linear, 36 g, einstellbar)', sku: 'SW-GT-JMX-001' }
const RED = { name: 'Cherry MX2A Silent Red', sku: 'SW-CH-LSR-001' }
const CASE = { name: 'Native 1800 Case Black', sku: 'CS-1800-BLK-001' }
const SCHRAUBE = { name: 'Philips Flat Head Screw M2x0.4x4mm', sku: 'SCR-M2X4-BLK' }

const auftrag = (offen: number, teile: { name: string; sku: string | null }[], keycaps = 'Frosted Obsidian'): ZaehlAuftrag => ({
  offen, teile: [...teile, CASE, SCHRAUBE], werte: { Keycaps: keycaps },
})

test('Rolle eines Teils: erst die Artikelnummer, dann der Name — Zubehör zählt nicht', () => {
  const rolle = (t: { name: string; sku: string | null }) => teilRolle(t.name, t.sku)
  assert.deepEqual([PC, FR4, PC75].map(rolle), ['plate', 'plate', 'plate'])
  assert.deepEqual([PCB_HE, PCB_MX, PCB_75].map(rolle), ['pcb', 'pcb', 'pcb'])
  assert.deepEqual([SILENT, RED].map(rolle), ['switch', 'switch'])
  assert.equal(rolle(TOCHTER), null, 'das Daughter Board trägt PCB- in der Nummer, ist aber nicht die Platine')
  assert.deepEqual([CASE, SCHRAUBE].map(rolle), [null, null])
  // Ohne Artikelnummer entscheidet der Name — Dämmung und Werkzeug heißen ähnlich, sind es aber nicht.
  assert.equal(teilRolle('Mounting Plate Alu', null), 'plate')
  assert.equal(teilRolle('Platine NATIVE 60', ''), 'pcb')
  assert.equal(teilRolle('Gateron Switch Linear Yellow', null), 'switch')
  assert.deepEqual(['Plate Foam', 'PCB Foam 1800', 'Switch Pads IXPE', 'Switch Puller'].map((n) => teilRolle(n, null)), [null, null, null, null])
  // Alt-Artikel: die Nummer steht vorn im Namen.
  assert.equal(teilRolle('[SW-CH-LSR-001] Cherry Linear Silent Red', null), 'switch')
  assert.equal(teilNummer('[SW-CH-LSR-001] Cherry Linear Silent Red', null), 'SW-CH-LSR-001')
  assert.equal(teilName('[SW-CH-LSR-001] Cherry Linear Silent Red'), 'Cherry Linear Silent Red')
  assert.equal(teilNummer('Cherry MX2A Silent Red', ' SW-CH-LSR-001 '), 'SW-CH-LSR-001')
})

test('Split Space steht in einem Merkmalwert', () => {
  assert.equal(istSplitSpace({ Keycaps: 'Founders Split Space', Switches: 'Gateron - Jade Max' }), true)
  assert.equal(istSplitSpace({ Keycaps: 'Standard Split-Space' }), true)
  assert.equal(istSplitSpace({ Keycaps: 'Founders', 'Mounting Plate': 'PC' }), false)
  assert.equal(istSplitSpace({}), false)
})

test('Liste 1: je Plate die Switches — über Farben, HE/MX und Split Space hinweg', () => {
  const l = zaehlliste([
    auftrag(13, [PC, PCB_HE, TOCHTER, SILENT]),
    auftrag(9, [PC, PCB_HE, TOCHTER, SILENT], 'Founders Split Space'),
    auftrag(5, [PC, PCB_HE, TOCHTER, MAX]),
    auftrag(15, [PC, PCB_MX, TOCHTER, RED], 'Founders'),
    auftrag(2, [FR4, PCB_HE, TOCHTER, MAX], 'Founders Split Space'),
    // Die PC-Plate der NATIVE 75 ist ein anderes Teil — derselbe Switch steht dort eigens.
    auftrag(7, [PC75, PCB_75, RED], 'Standard'),
    auftrag(0, [PC, PCB_HE, SILENT]),
  ])
  assert.deepEqual(l.plates.map((g) => [g.titel, g.soll]), [
    ['Native 1800 Mounting Plate PC', 42],
    ['Mounting Plate Polycarbonat ISO für N75', 7],
    ['Native 1800 Mounting Plate FR4', 2],
  ])
  assert.deepEqual(l.plates[0].zeilen.map((z) => [z.label, z.soll, z.neben]), [
    [SILENT.name, 22, ['SW-GT-JSI-001', 'davon 9 mit Split Space']],
    [RED.name, 15, ['SW-CH-LSR-001']],
    [MAX.name, 5, ['SW-GT-JMX-001']],
  ])
  assert.deepEqual(l.plates[1].zeilen.map((z) => [z.label, z.soll]), [[RED.name, 7]])
  assert.equal(l.gesamt, 51)
  assert.equal(l.maxSoll, 22)
})

test('Liste 2: Unit = PCB + Plate + Switches, mit und ohne Split Space untereinander', () => {
  const l = zaehlliste([
    auftrag(13, [PC, PCB_HE, TOCHTER, SILENT]),
    auftrag(4, [PC, PCB_HE, TOCHTER, SILENT], 'Standard'),
    auftrag(9, [PC, PCB_HE, TOCHTER, SILENT], 'Founders Split Space'),
    auftrag(20, [PC, PCB_HE, TOCHTER, MAX], 'Founders Split Space'),
    auftrag(15, [PC, PCB_MX, TOCHTER, RED]),
    auftrag(2, [FR4, PCB_HE, TOCHTER, MAX]),
  ])
  assert.deepEqual(l.units.map((g) => [g.titel, g.soll]), [
    ['Native 1800 PCB HE · Native 1800 Mounting Plate PC', 46],
    ['Native 1800 PCB MX · Native 1800 Mounting Plate PC', 15],
    ['Native 1800 PCB HE · Native 1800 Mounting Plate FR4', 2],
  ])
  // Jade Silent (26 zusammen) vor Jade Max (20); je Switch erst ohne, dann mit Split Space.
  assert.deepEqual(l.units[0].zeilen.map((z) => [z.label, z.split, z.soll]), [
    [SILENT.name, false, 17],
    [SILENT.name, true, 9],
    [MAX.name, true, 20],
  ])
  assert.equal(new Set(l.units.flatMap((g) => g.zeilen.map((z) => z.schluessel))).size, 5, 'jede Zeile hat einen eigenen Schlüssel')
  // Beide Listen zählen dieselben Stück.
  const summe = (gruppen: typeof l.units) => gruppen.reduce((n, g) => n + g.zeilen.reduce((m, z) => m + z.soll, 0), 0)
  assert.deepEqual([summe(l.plates), summe(l.units), l.gesamt], [63, 63, 63])
})

test('was keine Unit ist, steht in keiner Liste — fehlt nur ein Teil, steht das dabei', () => {
  const l = zaehlliste([
    { offen: 4, teile: [CASE, SCHRAUBE], werte: {} },
    auftrag(3, [PCB_HE, SILENT]),
    // Gleicher Name, andere Nummer: zwei Teile, zwei Zeilen.
    auftrag(1, [PC, PCB_MX, { name: 'GATERON G Pro 3.0 Switches', sku: 'SW-GT-TB-001' }]),
    auftrag(2, [PC, PCB_MX, { name: 'GATERON G Pro 3.0 Switches', sku: 'SW-GT-LY-001' }]),
  ])
  assert.deepEqual([l.gesamt, l.ohne], [6, 4])
  // Gruppen mit fehlendem Teil stehen hinten, auch bei gleichem Soll.
  assert.deepEqual(l.plates.map((g) => g.titel), ['Native 1800 Mounting Plate PC', 'ohne Plate'])
  assert.deepEqual(l.units.map((g) => g.titel), ['Native 1800 PCB MX · Native 1800 Mounting Plate PC', 'Native 1800 PCB HE · ohne Plate'])
  assert.equal(zaehlliste([auftrag(1, [PC, PCB_HE])]).plates[0].zeilen[0].label, 'ohne Switches')
  assert.deepEqual(l.plates[0].zeilen.map((z) => [z.label, z.neben, z.soll]), [
    ['GATERON G Pro 3.0 Switches', ['SW-GT-LY-001'], 2],
    ['GATERON G Pro 3.0 Switches', ['SW-GT-TB-001'], 1],
  ])
  assert.deepEqual(zaehlliste([]), { plates: [], units: [], gesamt: 0, ohne: 0, maxSoll: 0 })
})

test('Strichfelder: je Feld zehn, das letzte der Rest — fünf bis acht Felder je Reihe', () => {
  assert.deepEqual([0, 7, 10, 27, 30].map(strichfelder), [[], [7], [10], [10, 20, 27], [10, 20, 30]])
  assert.equal(strichfelder(57).length, 6)
  assert.deepEqual([0, 22, 57, 71, 100, 250].map(felderJeReihe), [5, 5, 6, 8, 8, 8])
})
