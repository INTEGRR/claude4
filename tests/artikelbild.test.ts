/**
 * Artikelbilder (Entscheidungslog 2026-11-29, Migration 0149) — die reinen
 * Helfer: verkleinerte Adresse fürs Shop-CDN, Formaterkennung, und das Laden
 * fürs PDF, das nie scheitern darf.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { bildFormat, bildKlein } from '../src/modules/shared/bild.ts'
import { bildLaden, bilderLaden } from '../src/modules/versand/bild-laden.ts'

describe('Artikelbild: Adresse und Format', () => {
  test('Shop-CDN: Breite und JPEG anhängen, vorhandene Angaben bleiben', () => {
    assert.equal(
      bildKlein('https://cdn.shopify.com/s/files/1/0001/tastatur.png?v=17', 320),
      'https://cdn.shopify.com/s/files/1/0001/tastatur.png?v=17&width=320&format=jpg',
    )
    assert.match(bildKlein('https://cdn.shopify.com/a.jpg', 5) ?? '', /width=40/, 'nie kleiner als 40')
    assert.match(bildKlein('https://cdn.shopify.com/a.jpg', 99999) ?? '', /width=1200/, 'nie größer als 1200')
  })

  test('fremde https-Adressen unverändert; http, Unsinn und leer geben kein Bild', () => {
    assert.equal(bildKlein('https://example.com/bild.jpg', 200), 'https://example.com/bild.jpg')
    assert.equal(bildKlein('http://cdn.shopify.com/a.jpg', 200), null)
    assert.equal(bildKlein('kein link', 200), null)
    assert.equal(bildKlein('', 200), null)
    assert.equal(bildKlein(null, 200), null)
  })

  test('nur JPEG und PNG lassen sich drucken', () => {
    assert.equal(bildFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'jpg')
    assert.equal(bildFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'png')
    assert.equal(bildFormat(new TextEncoder().encode('RIFFxxxxWEBP')), null, 'WebP nicht')
    assert.equal(bildFormat(new Uint8Array([])), null)
  })
})

describe('Artikelbild fürs PDF laden — scheitert nie', () => {
  test('mit Shop-Attrappe ohne Netz; „fehlt" heißt nicht ladbar; ohne Adresse kein Bild', async () => {
    process.env.SHOPIFY_FAKE = '1'
    const bild = await bildLaden('https://cdn.shopify.com/tastatur.jpg')
    assert.equal(bild?.format, 'png')
    assert.equal(bildFormat(bild!.data), 'png', 'die Attrappe ist ein echtes PNG')
    assert.equal(await bildLaden('https://cdn.shopify.com/fehlt.jpg'), null)
    assert.equal(await bildLaden(null), null)
    assert.equal(await bildLaden('http://unsicher.example/a.jpg'), null)
  })

  test('mehrere: jede Adresse einmal, nicht ladbare fehlen einfach', async () => {
    process.env.SHOPIFY_FAKE = '1'
    const a = 'https://cdn.shopify.com/a.jpg'
    const geladen = await bilderLaden([a, a, null, 'https://cdn.shopify.com/fehlt.jpg', undefined])
    assert.deepEqual([...geladen.keys()], [a])
  })
})
