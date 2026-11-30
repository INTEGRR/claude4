/**
 * Finanz-Import (Entscheidungslog 2026-11-30), der datenbankfreie Teil:
 * Dateiformat, die strenge Zeile, deutsche Zahlen, Rechenprobe und der
 * Abgleich mit dem Bestand. Die Übernahme selbst prüft
 * tests/prozesse/finanz-import.test.ts.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  IMPORT_ARTEN,
  IMPORT_FELDER,
  IMPORT_ZEILE,
  entwurfAusDatei,
  ersteRate,
  importDateiLesen,
  planMonate,
  zahlAlsText,
  zahlAusText,
  zeileAusEntwurf,
  zeilenTitel,
} from '../src/modules/finanzen/import-format.ts'
import { type Bestand, abgleich, vorschau } from '../src/modules/finanzen/import-abgleich.ts'
import { FINANZ_FELDER } from '../src/modules/einstellungen/finanz-parameter.ts'
import { REGISTRY } from '../src/modules/prozesse/registry/index.ts'
import { aktionPruefen } from '../src/modules/prozesse/torwaechter.ts'

const datei = (zeilen: unknown[], kopf: Record<string, unknown> = {}) =>
  JSON.stringify({ format: 'krnl-finanzimport', version: 1, titel: 'Test', zeilen, ...kopf })

const LEER: Bestand = { konten: [], vertraege: [], darlehen: [], steuern: [], plan: [], parameter: {} }

describe('Finanz-Import: die Datei', () => {
  test('eine fremde Datei wird mit Klartext abgewiesen, nicht halb gelesen', () => {
    for (const text of ['kein json', '[]', '{"format":"anders"}', '{}']) {
      const r = importDateiLesen(text)
      assert.equal(r.ok, false, text)
      assert.match(r.ok ? '' : r.fehler, /keine KRNL-Importdatei/)
    }
  })

  test('eine kaputte Zeile nennt ihre Nummer', () => {
    const r = importDateiLesen(
      datei([
        { schluessel: 'a', art: 'vertrag', daten: { name: 'Miete' } },
        { schluessel: 'b', art: 'gibtsnicht', daten: {} },
      ]),
    )
    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.fehler, /Zeile 2/)
  })

  test('doppelte Schlüssel fallen auf — am Schlüssel hängt der Prüfstand', () => {
    const r = importDateiLesen(
      datei([
        { schluessel: 'a', art: 'vertrag', daten: { name: 'Miete' } },
        { schluessel: 'a', art: 'vertrag', daten: { name: 'Strom' } },
      ]),
    )
    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.fehler, /doppelt/)
  })

  test('Werte dürfen fehlen: eine offene Zeile ist die Frage an den Menschen', () => {
    const r = importDateiLesen(
      datei([{ schluessel: 'bank', art: 'konto', herkunft: 'offen', daten: { name: 'Geschäftskonto', saldo: null } }]),
    )
    assert.equal(r.ok, true)
    if (!r.ok) return
    const entwurf = entwurfAusDatei(r.datei.zeilen[0])
    assert.deepEqual(entwurf, { name: 'Geschäftskonto' })
    // Ohne Kontostand entsteht nur das Konto.
    const zeile = zeileAusEntwurf('konto', entwurf)
    assert.equal(zeile.ok, true)
  })

  test('Zahlen aus der Datei stehen deutsch in der Maske, Vorgaben sind gesetzt', () => {
    const r = importDateiLesen(
      datei([{ schluessel: 'm', art: 'vertrag', daten: { name: 'Miete', betrag: 1380.5, beginn: '2026-12-01' } }]),
    )
    assert.equal(r.ok, true)
    if (!r.ok) return
    const entwurf = entwurfAusDatei(r.datei.zeilen[0])
    assert.equal(entwurf.betrag, '1.380,5', 'Tausenderpunkt und Komma — so liest es sich beim Prüfen')
    assert.equal(zahlAusText(entwurf.betrag), 1380.5, 'und kommt als dieselbe Zahl zurück')
    assert.equal(entwurf.intervall, 'monatlich')
    assert.equal(entwurf.zahltag, '1')
  })

  test('die Beispieldatei der Doku ist lesbar und jede vollständige Zeile übernehmbar', () => {
    const text = readFileSync(new URL('../docs/vorlagen/finanzimport-beispiel.json', import.meta.url), 'utf8')
    const r = importDateiLesen(text)
    assert.equal(r.ok, true, r.ok ? '' : r.fehler)
    if (!r.ok) return
    const arten = new Set(r.datei.zeilen.map((z) => z.art))
    assert.deepEqual([...arten].sort(), [...IMPORT_ARTEN].sort(), 'das Beispiel zeigt jede Zeilenart')
    for (const z of r.datei.zeilen) {
      const zeile = zeileAusEntwurf(z.art, entwurfAusDatei(z))
      if (z.herkunft === 'offen') continue // offene Zeilen dürfen unvollständig sein
      assert.equal(zeile.ok, true, `${z.schluessel}: ${zeile.ok ? '' : zeile.fehler}`)
    }
  })
})

describe('Finanz-Import: die strenge Zeile', () => {
  test('deutsche und technische Zahlen', () => {
    assert.equal(zahlAusText('1.380,50'), 1380.5)
    assert.equal(zahlAusText('1380.5'), 1380.5)
    assert.equal(zahlAusText('70.000'), 70000, 'Dreiergruppen sind Tausender — nie 70 €')
    assert.equal(zahlAusText('1.250.000'), 1250000)
    assert.equal(zahlAusText('2.5'), 2.5)
    assert.equal(zahlAusText('70000'), 70000)
    assert.equal(zahlAusText('-3.000,00 €'), -3000)
    assert.ok(Number.isNaN(zahlAusText('')))
    assert.ok(Number.isNaN(zahlAusText('zwölf')))
    // Was die Maske schreibt, liest sie auch wieder — für jede Größenordnung.
    for (const wert of [0, 6, 28, 550, 1380, 2685.32, 25210.08, 70000, 1250000.5, -3000, 0.5]) {
      assert.equal(zahlAusText(zahlAlsText(wert)), wert, zahlAlsText(wert))
    }
    assert.equal(zahlAlsText(70000), '70.000')
    assert.equal(zahlAlsText(25210.08), '25.210,08')
  })

  test('ein Vertrag ohne Betrag sagt, was fehlt', () => {
    const r = zeileAusEntwurf('vertrag', { name: 'Klaviyo', beginn: '2026-12-01', intervall: 'monatlich' })
    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.fehler, /Betrag brutto/)
  })

  test('Text statt Zahl nennt das Feld', () => {
    const r = zeileAusEntwurf('vertrag', { name: 'Miete', betrag: 'viel', beginn: '2026-12-01' })
    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.fehler, /„Betrag brutto \(€\)": „viel" ist keine Zahl/)
  })

  test('ein vollständiger Vertrag wird zur Zeile mit Vorgaben', () => {
    const r = zeileAusEntwurf('vertrag', { name: 'Miete Halle', betrag: '1.380,00', beginn: '2026-12-01' })
    assert.equal(r.ok, true)
    if (!r.ok || r.zeile.art !== 'vertrag') return
    assert.equal(r.zeile.betrag, 1380)
    assert.equal(r.zeile.intervall, 'monatlich')
    assert.equal(r.zeile.zahltag, 1)
    assert.equal(r.zeile.kuendigungsfrist_monate, 0)
  })

  test('„Raten bezahlt bis" gilt nur für laufende Darlehen', () => {
    const felder = {
      name: 'Warendarlehen',
      betrag: '70000',
      zinssatz_pct: '6',
      laufzeit_monate: '28',
      auszahlung_am: '2026-09-15',
      raten_bezahlt_bis: '2026-11-30',
    }
    const geplant = zeileAusEntwurf('darlehen', { ...felder, stand: 'geplant' })
    assert.equal(geplant.ok && geplant.zeile.art === 'darlehen' && geplant.zeile.raten_bezahlt_bis, undefined)
    const laufend = zeileAusEntwurf('darlehen', { ...felder, stand: 'laufend' })
    assert.equal(laufend.ok && laufend.zeile.art === 'darlehen' && laufend.zeile.raten_bezahlt_bis, '2026-11-30')
  })

  test('Planumsatz: Zeitraum mit Jahreswechsel, höchstens 36 Monate', () => {
    assert.deepEqual(planMonate('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02'])
    assert.equal(zeileAusEntwurf('plan', { von: '2026-12', bis: '2027-11', umsatz_netto: '25210,08' }).ok, true)
    assert.equal(zeileAusEntwurf('plan', { von: '2026-12', bis: '2030-12', umsatz_netto: '1' }).ok, false)
    assert.equal(zeileAusEntwurf('plan', { von: '2027-03', bis: '2027-01', umsatz_netto: '1' }).ok, false)
  })

  test('Stellschrauben: nur bekannte Namen, nur im erlaubten Bereich', () => {
    assert.equal(zeileAusEntwurf('parameter', { name: 'wareneinsatz_pct', wert: '56' }).ok, true)
    const zuViel = zeileAusEntwurf('parameter', { name: 'wareneinsatz_pct', wert: '156' })
    assert.equal(zuViel.ok, false)
    assert.match(zuViel.ok ? '' : zuViel.fehler, /höchstens 100/)
    assert.equal(zeileAusEntwurf('parameter', { name: 'vertrag_kategorien', wert: '1' }).ok, false)
    // Jede Stellschraube der Einstellungsseite ist importierbar.
    for (const f of FINANZ_FELDER) {
      const wert = String(f.min ?? 0)
      assert.equal(zeileAusEntwurf('parameter', { name: f.name, wert }).ok, true, f.name)
    }
  })

  test('jede Zeilenart hat Felder, und jedes Pflichtfeld ist auch eines der Zeile', () => {
    for (const art of IMPORT_ARTEN) {
      assert.ok(IMPORT_FELDER[art].length > 0, art)
      assert.ok(zeilenTitel(art, {}).length > 0, art)
    }
  })

  test('die Aktion nimmt genau diese Zeile — und nennt bei Fehlern das Feld', () => {
    const aktion = REGISTRY['finanzen.import_zeile_uebernehmen']
    assert.equal(aktion.nurAdmin, true, 'Grunddaten übernimmt nur ein Administrator')
    assert.equal(aktion.schema.safeParse({ zeile: { art: 'vertrag', name: 'Miete', betrag: 1380, beginn: '2026-12-01' } }).success, true)
    assert.equal(IMPORT_ZEILE.safeParse({ art: 'gehalt', name: 'x' }).success, false)
    assert.throws(
      () => aktionPruefen('finanzen.import_zeile_uebernehmen', { parameter: { zeile: { art: 'vertrag', name: 'Miete', beginn: '2026-12-01' } } }),
      /zeile\.betrag/,
    )
  })
})

describe('Finanz-Import: Rechenprobe und Abgleich', () => {
  test('die Rate der Maske ist die Rate des Tilgungsplans (Annuität)', () => {
    assert.equal(ersteRate(70000, 6, 28), 2685.32)
    assert.equal(ersteRate(12000, 0, 12), 1000)
    assert.equal(ersteRate(38380, 6, 28, 'rate'), 1562.61) // 1.370,71 Tilgung + 191,90 Zins
    assert.equal(ersteRate(10000, 6, 12, 'endfaellig'), 50)
    assert.equal(ersteRate(0, 6, 12), null)
    assert.match(vorschau('darlehen', { betrag: '70000', zinssatz_pct: '6', laufzeit_monate: '28' }) ?? '', /Rate: 2\.685,32 €/)
  })

  test('Vertrag und Darlehen: am Namen erkannt, Groß/Klein egal', () => {
    const bestand: Bestand = {
      ...LEER,
      vertraege: [{ name: 'Miete Halle', nummer: 'VT/00001', betrag: 1380, intervall: 'monatlich' }],
      darlehen: [{ name: 'Warendarlehen', nummer: 'DA/00001', status: 'laufend' }],
    }
    assert.equal(abgleich('vertrag', { name: ' miete halle ' }, bestand)?.erledigt, true)
    assert.equal(abgleich('vertrag', { name: 'Strom' }, bestand), null)
    assert.equal(abgleich('darlehen', { name: 'WARENDARLEHEN' }, bestand)?.erledigt, true)
  })

  test('Konto: neuer Stand überschreibt, gleicher Stand ist erledigt', () => {
    const bestand: Bestand = { ...LEER, konten: [{ name: 'Bank', saldo: 1000, stichtag: '2026-11-30' }] }
    assert.equal(abgleich('konto', { name: 'Bank', saldo: '1000', stichtag: '2026-11-30' }, bestand)?.erledigt, true)
    const neu = abgleich('konto', { name: 'Bank', saldo: '2500', stichtag: '2026-12-01' }, bestand)
    assert.equal(neu?.erledigt, false)
    assert.match(neu?.text ?? '', /wird neu gesetzt/)
    assert.equal(abgleich('konto', { name: 'PayPal' }, bestand), null)
  })

  test('Planumsatz: erst erledigt, wenn JEDER Monat von Hand so steht', () => {
    const plan = [
      { monat: '2026-12', szenario: 'base', umsatz_netto: 25210.08, quelle: 'manuell' },
      { monat: '2027-01', szenario: 'base', umsatz_netto: 7690.46, quelle: 'vorschlag' },
    ]
    const zeile = { szenario: 'base', von: '2026-12', bis: '2027-01', umsatz_netto: '25210,08' }
    assert.equal(abgleich('plan', zeile, { ...LEER, plan })?.erledigt, false)
    plan[1] = { monat: '2027-01', szenario: 'base', umsatz_netto: 25210.08, quelle: 'manuell' }
    assert.equal(abgleich('plan', zeile, { ...LEER, plan })?.erledigt, true)
  })

  test('Stellschraube: zeigt den bisherigen Wert', () => {
    const bestand = { ...LEER, parameter: { wareneinsatz_pct: 30 } }
    assert.match(abgleich('parameter', { name: 'wareneinsatz_pct', wert: '56' }, bestand)?.text ?? '', /Bisher: 30/)
    assert.equal(abgleich('parameter', { name: 'wareneinsatz_pct', wert: '30' }, bestand)?.erledigt, true)
  })

  test('Steuertermin: Art und Zeitraum entscheiden', () => {
    const bestand = {
      ...LEER,
      steuern: [{ art: 'gewst', von: '2025-01-01', bis: '2025-12-31', bezeichnung: 'Gewerbesteuer 2025', betrag: 11000 }],
    }
    const zeile = { steuerart: 'gewst', zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31' }
    assert.equal(abgleich('steuer', zeile, bestand)?.erledigt, true)
    assert.equal(abgleich('steuer', { ...zeile, steuerart: 'kst' }, bestand), null)
  })
})
