/**
 * Label ohne Auftrag (0165): das Formular der Seite /versand/label kommt
 * richtig in der Registry-Aktion an — Gewicht in kg mit Komma, Adressfelder
 * nur, wenn sie im Formular stehen (sonst gilt der Kontakt).
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { REGISTRY } from '../src/modules/prozesse/registry/index.ts'

const aktion = REGISTRY['versand.label_ohne_auftrag']
const KONTAKT = '3f0c1a52-9a1e-4d7e-8a53-0d2f6c1b7e11'

function formular(felder: Record<string, string>): FormData {
  const fd = new FormData()
  for (const [k, v] of Object.entries(felder)) fd.set(k, v)
  return fd
}

describe('Label ohne Auftrag: Formular → Aktion', () => {
  test('Gewicht in kg mit Komma wird zu Gramm', () => {
    const p = aktion.schema.parse(aktion.formdata!(formular({ partner_id: KONTAKT, gewicht_kg: '1,25' })))
    assert.equal(p.weight_g, 1250)
    assert.equal(p.empfaenger_name, undefined, 'ohne Feld im Formular gilt der Kontakt')
  })

  test('ein geleertes Adressfeld bleibt leer und fällt nicht auf den Kontakt zurück', () => {
    const p = aktion.schema.parse(
      aktion.formdata!(formular({ partner_id: KONTAKT, gewicht_kg: '0.5', empfaenger_zusatz: '', empfaenger_name: 'Redaktion' })),
    )
    assert.equal(p.empfaenger_zusatz, '')
    assert.equal(p.empfaenger_name, 'Redaktion')
  })

  test('ohne Kontakt oder ohne Gewicht lehnt das Schema ab', () => {
    assert.equal(aktion.schema.safeParse(aktion.formdata!(formular({ partner_id: '', gewicht_kg: '1' }))).success, false)
    assert.equal(aktion.schema.safeParse(aktion.formdata!(formular({ partner_id: KONTAKT, gewicht_kg: '' }))).success, false)
    assert.equal(aktion.schema.safeParse(aktion.formdata!(formular({ partner_id: KONTAKT, gewicht_kg: '40' }))).success, false)
  })

  test('prozessfreies Werkzeug im Bereich Versand', () => {
    assert.equal(aktion.bereich, 'versand')
    assert.equal(aktion.bindung, 'frei')
    assert.equal(aktion.prozessfrei, true)
  })
})
