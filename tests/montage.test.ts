import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  type MontageZeile,
  ebenenWert,
  gehaeuseKurz,
  listeAusText,
  mitGehaeuse,
  montageBaum,
  montageBuendel,
  montageFilterAngebot,
  montageGefiltert,
  montagePfad,
  nameTeil,
} from '../src/modules/fertigung/montage-logik.ts'

/**
 * Montage-Übersicht (0141, Entscheidungslog 2026-11-27): offene
 * Fertigungsmengen als Baum — HE/MX aus dem Produktnamen, dann Plate, dann
 * Switch.
 */

const E = { nameTeile: ['HE', 'MX'], attribute: ['Mounting Plate', 'Switches'] }
const z = (produkt: string, plate: string, sw: string, offen: number, keycaps = 'Standard'): MontageZeile => ({
  produkt, offen, werte: { 'Mounting Plate': plate, Switches: sw, Keycaps: keycaps },
})

const ZEILEN = [
  z('NATIVE 1800 HE (QWERTZ) Plague Black', 'FR4', 'Gateron - Jade Max', 6),
  z('NATIVE 1800 HE (QWERTZ) Emerald Green', 'FR4', 'Gateron - Jade Max', 4, 'Frosted Obsidian'),
  z('NATIVE 1800 HE (QWERTZ) Founders Edition', 'PC', 'Gateron - Jade Gaming', 3),
  z('NATIVE 1800 MX (QWERTZ) Plague Black', 'FR4', 'Gateron Pro 3 - Linear Yellow', 5),
  z('NATIVE 1800 MX (QWERTZ) Plague Black', 'PC', 'Cherry MX2A - Silent Red', 2),
  z('Switch-Tester', '', '', 1),
  z('NATIVE 1800 MX (QWERTZ) Emerald Green', 'FR4', 'Gateron Pro 3 - Linear Yellow', 0),
]

describe('Montage-Übersicht: Gruppierung', () => {
  test('Stichwort im Produktnamen: nur als eigenes Wort, sonst „Sonstige"', () => {
    assert.equal(nameTeil('NATIVE 1800 HE (QWERTZ) Plague Black', E.nameTeile), 'HE')
    assert.equal(nameTeil('NATIVE 1800 MX (QWERTZ) Emerald Green', E.nameTeile), 'MX')
    assert.equal(nameTeil('Switch-Tester mit Schema', E.nameTeile), 'Sonstige', '„he" in „Schema" zählt nicht')
    assert.equal(nameTeil('Board Hall Effect weiß', ['Hall Effect', 'MX']), 'Hall Effect', 'mehrere Wörter')
  })

  test('Pfad: Name, dann Attribute in der eingestellten Reihenfolge; fehlender Wert = „—"', () => {
    assert.deepEqual(montagePfad(ZEILEN[0], E), ['HE', 'FR4', 'Gateron - Jade Max'])
    assert.deepEqual(montagePfad({ produkt: 'Sonderbau MX', werte: {}, offen: 1 }, E), ['MX', '—', '—'])
    assert.deepEqual(montagePfad(ZEILEN[0], { nameTeile: [], attribute: [] }), ['NATIVE 1800 HE (QWERTZ) Plague Black'])
  })

  test('Attribute heißen je Produkt anders: genauer Name, Alternative mit |, sonst enthaltenes Wort', () => {
    const blackWeek = { Edition: 'Blackout', 'Mounting Plate': 'PC (+20€)', 'Gateron Switches': 'Silent Red (+19€)' }
    assert.equal(ebenenWert(blackWeek, 'Switches'), 'Silent Red (+19€)', '„Gateron Switches" enthält „Switches"')
    assert.equal(ebenenWert({ Typ: 'Jade Max' }, 'Switches | Typ'), 'Jade Max', 'Alternative')
    assert.equal(ebenenWert({ 'Keyboard switch type': 'x' }, 'Switches'), null, '„switch" ist nicht „Switches"')
    assert.equal(ebenenWert({ Switches: 'A', 'Gateron Switches': 'B' }, 'Switches'), 'A', 'der genaue Name gewinnt')
    assert.deepEqual(
      montagePfad({ produkt: 'ANVIL NATIVE 75 - Black Week Editions', werte: blackWeek, offen: 2 }, E),
      ['Sonstige', 'PC', 'Silent Red'],
      'Aufpreis aus dem Shop gehört nicht zur Gruppe',
    )
  })

  test('Baum: wie viele HE und MX, je Plate, je Switch — Farben und Keycaps zählen zusammen', () => {
    const { gesamt, knoten } = montageBaum(ZEILEN, E)
    assert.equal(gesamt, 21)
    assert.deepEqual(knoten.map((k) => [k.label, k.offen]), [['HE', 13], ['MX', 7], ['Sonstige', 1]])
    const he = knoten[0]
    assert.deepEqual(he.kinder.map((k) => [k.label, k.offen]), [['FR4', 10], ['PC', 3]])
    assert.deepEqual(he.kinder[0].kinder.map((k) => [k.label, k.offen]), [['Gateron - Jade Max', 10]])
    assert.equal(he.kinder[0].kinder[0].schluessel, 'HE › FR4 › Gateron - Jade Max')
    const mx = knoten[1]
    assert.deepEqual(mx.kinder.map((k) => [k.label, k.offen]), [['FR4', 5], ['PC', 2]], 'größte Gruppe zuerst')
  })

  test('die Namens-Ebene hält die eingestellte Reihenfolge, auch wenn MX größer ist', () => {
    const { knoten } = montageBaum([z('X MX', 'FR4', 'A', 9), z('X HE', 'FR4', 'B', 1)], E)
    assert.deepEqual(knoten.map((k) => k.label), ['HE', 'MX'])
  })

  test('Bündel: die größten Kombinationen zuerst', () => {
    const b = montageBuendel(montageBaum(ZEILEN, E).knoten, 3)
    assert.deepEqual(b.map((x) => [x.offen, x.pfad.join(' · ')]), [
      [10, 'HE · FR4 · Gateron - Jade Max'],
      [5, 'MX · FR4 · Gateron Pro 3 - Linear Yellow'],
      [3, 'HE · PC · Gateron - Jade Gaming'],
    ])
  })

  test('Eingabe der Einstellung: Komma-Liste ohne Leeres und Doppeltes', () => {
    assert.deepEqual(listeAusText(' HE, MX ,, HE '), ['HE', 'MX'])
    assert.deepEqual(listeAusText(''), [])
  })
})

describe('Montage-Übersicht: Case-Farbe und Filter (2026-11-29)', () => {
  // Wie im Betrieb: das Gehäuse kommt aus der Stückliste, nicht aus den Shop-Optionen.
  const mitCase = (zeile: MontageZeile, gehaeuse: string | null) => mitGehaeuse(zeile, gehaeuse)
  const DATEN = [
    mitCase(z('NATIVE 1800 HE (QWERTZ) Plague Black', 'FR4', 'Gateron - Jade Max', 6), 'Native 1800 Case Black'),
    mitCase(z('NATIVE 1800 HE (QWERTZ) Emerald Green', 'FR4', 'Gateron - Jade Max', 4, 'Frosted Obsidian'), 'Native 1800 Case Green'),
    mitCase(z('NATIVE 1800 HE (QWERTZ) Founders Edition', 'PC', 'Gateron - Jade Gaming', 3, 'Founders'), 'Native 1800 Case Blue'),
    mitCase(z('NATIVE 1800 MX (QWERTZ) Plague Black', 'FR4', 'Gateron Pro 3 - Linear Yellow', 5), 'Native 1800 Case Black'),
    mitCase(z('NATIVE 1800 MX (QWERTZ) Plague Black', 'PC', 'Cherry MX2A - Silent Red', 2, 'Frosted Obsidian'), 'Native 1800 Case Black'),
  ]

  test('Case-Farbe: der Name des Gehäuse-Teils ohne Marke, Modell und „Case"', () => {
    assert.equal(gehaeuseKurz('Native 1800 Case Black'), 'Black')
    assert.equal(gehaeuseKurz('Native 1800 Case Green'), 'Green')
    assert.equal(gehaeuseKurz('ANVIL Native 75 Case – Phoenix Gold'), 'Phoenix Gold')
    assert.equal(gehaeuseKurz('Gehäuse Alu schwarz'), 'Alu schwarz')
    assert.equal(gehaeuseKurz('ANVIL Native 75 Case'), 'ANVIL Native 75 Case', 'bleibt nichts übrig, steht der ganze Name')
    assert.equal(DATEN[0].werte.Case, 'Black')
    // Ein echtes Attribut „Case" hat Vorrang vor dem abgeleiteten.
    assert.equal(mitGehaeuse({ produkt: 'X', offen: 1, werte: { Case: 'Alu' } }, 'Native 1800 Case Black').werte.Case, 'Alu')
    assert.equal('Case' in mitGehaeuse({ produkt: 'X', offen: 1, werte: {} }, null).werte, false)
  })

  test('Filter-Angebot: Typ, Case, dann die Ebenen und die übrigen Merkmale (Keycaps) — mit offenen Mengen', () => {
    const angebot = montageFilterAngebot(DATEN, E)
    assert.deepEqual(angebot.map((g) => g.name), ['Typ', 'Case', 'Mounting Plate', 'Switches', 'Keycaps'])
    const gruppe = (name: string) => Object.fromEntries(angebot.find((g) => g.name === name)!.werte.map((w) => [w.wert, w.offen]))
    assert.deepEqual(gruppe('Typ'), { HE: 13, MX: 7 })
    assert.deepEqual(gruppe('Case'), { Black: 13, Blue: 3, Green: 4 })
    assert.deepEqual(gruppe('Keycaps'), { Founders: 3, 'Frosted Obsidian': 6, Standard: 11 })
    assert.deepEqual(gruppe('Mounting Plate'), { FR4: 15, PC: 5 })
  })

  test('Filtern: in einer Gruppe ODER, zwischen Gruppen UND — der Baum rechnet aus dem Rest', () => {
    const schwarz = montageGefiltert(DATEN, E, { Case: ['Black'] })
    assert.equal(schwarz.reduce((n, x) => n + x.offen, 0), 13)
    const baum = montageBaum(schwarz, E)
    assert.deepEqual(baum.knoten.map((k) => [k.label, k.offen]), [['HE', 6], ['MX', 7]])

    const schwarzOderGruen = montageGefiltert(DATEN, E, { Case: ['Black', 'Green'] })
    assert.equal(schwarzOderGruen.reduce((n, x) => n + x.offen, 0), 17)

    const schwarzFrosted = montageGefiltert(DATEN, E, { Case: ['Black'], Keycaps: ['Frosted Obsidian'] })
    assert.deepEqual(schwarzFrosted.map((x) => x.offen), [2])
    assert.deepEqual(montageGefiltert(DATEN, E, {}), DATEN, 'ohne Auswahl bleibt alles')
    assert.deepEqual(montageGefiltert(DATEN, E, { Case: [] }), DATEN, 'leere Auswahl = alle')
  })

  test('die Mengen an den Chips folgen den Filtern der ANDEREN Gruppen', () => {
    const angebot = montageFilterAngebot(DATEN, E, { Case: ['Black'] })
    const gruppe = (name: string) => Object.fromEntries(angebot.find((g) => g.name === name)!.werte.map((w) => [w.wert, w.offen]))
    // Die eigene Gruppe zeigt weiter alle Werte — sonst ließe sich nicht umschalten.
    assert.deepEqual(gruppe('Case'), { Black: 13, Blue: 3, Green: 4 })
    // Die anderen zeigen, was unter „Black" übrig ist; Werte ohne Rest bleiben mit 0 sichtbar.
    assert.deepEqual(gruppe('Keycaps'), { Founders: 0, 'Frosted Obsidian': 2, Standard: 11 })
    assert.deepEqual(gruppe('Typ'), { HE: 6, MX: 7 })
  })

  test('ein gewählter Wert, den es nicht mehr gibt, bleibt als Chip stehen — der Filter lässt sich lösen', () => {
    const angebot = montageFilterAngebot(DATEN, E, { Case: ['Purple'] })
    assert.ok(angebot.find((g) => g.name === 'Case')!.werte.some((w) => w.wert === 'Purple' && w.offen === 0))
    assert.equal(montageGefiltert(DATEN, E, { Case: ['Purple'] }).length, 0)
  })

  test('Gruppen mit nur einem Wert bieten nichts zu wählen und entfallen', () => {
    const nurHe = DATEN.filter((x) => x.produkt.includes(' HE '))
    assert.equal(montageFilterAngebot(nurHe, E).some((g) => g.name === 'Typ'), false)
  })
})
