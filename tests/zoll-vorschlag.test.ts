/**
 * Zolldaten am Produkt (Entscheidungslog 2026-12-02) — der pure Teil:
 * Vorschläge für die Zolltarifnummer, Normalisierung, was fehlt.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { hatLuecke, hsFuerDhl, hsNormalisieren, hsVorschlag, lueckenText, zollLuecken } from '../src/modules/versand/zoll-vorschlag.ts'
import { bekannteLaender, brauchtZoll, istBekanntesLand, toAlpha3 } from '../src/modules/versand/dhl-codes.ts'

test('Vorschläge nach dem Sortiment: Tastatur, Teile, Schalter — Teile gehen vor der Tastatur', () => {
  const code = (n: string) => hsVorschlag(n)?.code ?? null
  for (const n of ['NATIVE 1800 HE (QWERTZ) Emerald Green', 'NATIVE 75% (QWERTZ) Glacial Blue', 'ANVIL NATIVE 75 - Black Friday Edition',
    'ANVIL NATIVE 75 – Mechanische Gaming Tastatur (75 %)']) {
    assert.equal(code(n), '847160', n)
  }
  for (const n of ['ANVIL x Meinungsmache – Limited Edition Keycaps', 'ANVIL PBT Keycaps - ISO DE - White', 'NATIVE 75 Hot Swap PCB',
    'NATIVE 75 Mounting Plate (Material: FR4)', 'ANVIL Native 75 Case', 'ANVIL NATIVE 75 Keycaps', 'ANVIL Accent Kits',
    '[MP-P-ISO-N75-001] Mounting Plate Polycarbonat ISO für N75']) {
    assert.equal(code(n), '847330', n)
  }
  for (const n of ['Cherry MX2A Silent Red', 'GATERON G Pro 3.0 Switches', 'ANVIL HE und MX Switch Tester']) {
    assert.equal(code(n), '853650', n)
  }
  // Wo keine Regel sicher passt, gibt es keinen Vorschlag statt eines geratenen.
  for (const n of ['Deskmat Tinkerworld', 'Switchtausch Service', '', null]) assert.equal(code(n as string), null, String(n))
})

test('Zolltarifnummer: 6 bis 11 Ziffern, Punkte und Leerzeichen fallen weg', () => {
  assert.equal(hsNormalisieren('8471.60'), '847160')
  assert.equal(hsNormalisieren(' 8473 30 80 '), '84733080')
  for (const falsch of ['84716', 'ABCDEF', '847160123456', '', null]) assert.equal(hsNormalisieren(falsch), null, String(falsch))
})

test('was fehlt: Zolltarifnummer, Herkunftsland (auch ein unbekannter Code), Gewicht', () => {
  const voll = { hs_code: '847160', country_of_origin: 'CN', weight_g: 2800 }
  assert.equal(hatLuecke(zollLuecken(voll, istBekanntesLand)), false)
  assert.equal(lueckenText(zollLuecken({ hs_code: null, country_of_origin: null, weight_g: 0 }, istBekanntesLand)), 'Zolltarifnummer, Herkunftsland, Gewicht')
  assert.equal(lueckenText(zollLuecken({ ...voll, country_of_origin: 'XX' }, istBekanntesLand)), 'Herkunftsland')
  assert.equal(lueckenText(zollLuecken({ ...voll, hs_code: '12' }, istBekanntesLand)), 'Zolltarifnummer')
})

test('Ländercodes: bekannt heißt übersetzbar — ein unbekannter fiele in toAlpha3 still auf DEU', () => {
  assert.equal(istBekanntesLand('CN'), true)
  assert.equal(istBekanntesLand('chn'), true)
  assert.equal(istBekanntesLand('XX'), false)
  assert.equal(toAlpha3('XX'), 'DEU', 'genau deshalb wird vorher geprüft')
  assert.ok(bekannteLaender().includes('TW') && bekannteLaender().includes('CH'))
  assert.equal(brauchtZoll('CH'), true)
  assert.equal(brauchtZoll('AT'), false)
  assert.equal(brauchtZoll('DE'), false)
})

test('hsFuerDhl: nur Ziffern, 6/8/10 Stellen — sonst lieber keine Nummer', () => {
  assert.equal(hsFuerDhl('8471.60'), '847160', 'so stand es am Produkt — DHL lehnte den Punkt ab (2026-12-03)')
  assert.equal(hsFuerDhl(' 8473 30 80 '), '84733080')
  assert.equal(hsFuerDhl('8471-60-00-00'), '8471600000')
  assert.equal(hsFuerDhl('8471601'), null, '7 Stellen nimmt DHL nicht')
  assert.equal(hsFuerDhl(''), null)
  assert.equal(hsFuerDhl(null), null)
})
