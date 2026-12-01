/**
 * Rechnungen vom Bruttopreis des Shops (0156, Entscheidungslog 2026-12-01) —
 * der pure Teil: welcher Bruttopreis einer Shop-Position gilt. Die Rechnung
 * selbst prüft tests/prozesse/rechnung-brutto.test.ts.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { positionBrutto, positionNetto } from '../src/modules/integrationen/shopify-preise.ts'

test('Shop führt Bruttopreise: der Preis nach Rabatt ist der Bruttopreis, auf den Cent', () => {
  assert.deepEqual(positionBrutto({ menge: 1, listenpreis: 9.99, nachRabatt: 9.99, satz: 0.19 }, true), { stueckBrutto: 9.99, listenBrutto: null })
  // Mit Rabatt steht der Listenpreis dabei.
  assert.deepEqual(positionBrutto({ menge: 1, listenpreis: 69, nachRabatt: 62.1, satz: 0.19 }, true), { stueckBrutto: 62.1, listenBrutto: 69 })
  // Ohne Angabe nach Rabatt gilt der Listenpreis.
  assert.deepEqual(positionBrutto({ menge: 2, listenpreis: 66.6, satz: 0.19 }, true), { stueckBrutto: 66.6, listenBrutto: null })
})

test('Shop führt Nettopreise oder die Angabe fehlt: kein Bruttopreis — die Rechnung rechnet wie bisher vom Netto', () => {
  assert.equal(positionBrutto({ menge: 1, listenpreis: 100, nachRabatt: 90, satz: 0.19 }, false), null)
  assert.equal(positionBrutto({ menge: 1, listenpreis: 29.9 }, undefined), null)
  assert.equal(positionBrutto({ menge: 1, listenpreis: 29.9 }, null), null)
})

test('der Grund für die Umstellung: aus dem gerundeten Netto lässt sich 9,99 € nicht zurückrechnen', () => {
  const { stueckNetto } = positionNetto({ menge: 1, listenpreis: 9.99, nachRabatt: 9.99, satz: 0.19 }, true)
  assert.equal(stueckNetto, 8.39)
  const hoch = Math.round(stueckNetto * 100 + Math.round(stueckNetto * 19)) / 100
  assert.equal(hoch, 9.98, 'Netto + 19 % ergibt einen Cent zu wenig')
  // Vom Brutto herunter: USt 1,60, Netto 8,39 — zusammen genau 9,99.
  const ust = Math.round((9.99 * 19 / 119) * 100) / 100
  assert.equal(ust, 1.6)
  assert.equal(Math.round((9.99 - ust) * 100) / 100, 8.39)
})
