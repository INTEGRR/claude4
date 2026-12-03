/**
 * Lieferadresse aus Shopify nachziehen — der reine Teil
 * (src/modules/integrationen/adresse-vergleich.ts): Shop-Adresse in
 * KRNL-Felder übersetzen und entscheiden, ob sich wirklich etwas geändert
 * hat. Die Schreibweisen-Fälle stammen aus echten Bestellungen.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  type LieferAdresse,
  adresseAusShop,
  adresseAusWebhook,
  adresseZeile,
  echteAdressAenderung,
} from '../src/modules/integrationen/adresse-vergleich.ts'

const shop = (address1: string, mehr: Partial<Parameters<typeof adresseAusShop>[0] & object> = {}) =>
  adresseAusShop({
    name: 'Kim Kunde',
    company: null,
    address1,
    address2: null,
    zip: '10115',
    city: 'Berlin',
    countryCodeV2: 'DE',
    phone: null,
    ...mehr,
  }) as LieferAdresse

const gleich = (a: LieferAdresse, b: LieferAdresse) => assert.equal(echteAdressAenderung(a, b), false)
const anders = (a: LieferAdresse, b: LieferAdresse) => assert.equal(echteAdressAenderung(a, b), true)

describe('Shop-Adresse in KRNL-Felder', () => {
  test('GraphQL-Form: Straße und Hausnummer getrennt, Leeres wird null, Land groß', () => {
    assert.deepEqual(
      adresseAusShop({
        name: ' Kim Kunde ', company: '', address1: 'Industriestraße 4', address2: '  ', zip: '21423',
        city: 'Winsen', countryCodeV2: 'de', phone: '+49 170 1',
      }),
      {
        name: 'Kim Kunde', company: null, street: 'Industriestraße', houseNumber: '4', street2: null,
        zip: '21423', city: 'Winsen', countryCode: 'DE', phone: '+49 170 1',
      },
    )
    assert.equal(adresseAusShop(null), null)
    assert.equal(adresseAusShop(undefined), null)
  })

  test('Webhook-Form (REST): address1, country_code, Fremdtypen ignoriert', () => {
    assert.deepEqual(
      adresseAusWebhook({
        name: 'Gunnar R', company: 'Behrens GmbH', address1: 'Am Hollerberg 61', address2: 'Hinterhaus',
        zip: '21423', city: 'Winsen', country_code: 'DE', phone: 42,
      }),
      {
        name: 'Gunnar R', company: 'Behrens GmbH', street: 'Am Hollerberg', houseNumber: '61', street2: 'Hinterhaus',
        zip: '21423', city: 'Winsen', countryCode: 'DE', phone: null,
      },
    )
    assert.equal(adresseAusWebhook(null), null)
  })

  test('Zeile für den Verlauf', () => {
    assert.equal(
      adresseZeile(shop('Ringstraße 26', { company: 'Firma X', address2: 'c/o Y' })),
      'Kim Kunde, Firma X, Ringstraße 26, c/o Y, 10115 Berlin, DE',
    )
  })
})

describe('Echte Änderung oder nur Schreibweise?', () => {
  test('„Ringstraße, 26" = „Ringstraße 26"', () => gleich(shop('Ringstraße 26'), shop('Ringstraße, 26')))
  test('„Liegnitzer Str. 6 A" = „Liegnitzer Str. 6A"', () => gleich(shop('Liegnitzer Str. 6A'), shop('Liegnitzer Str. 6 A')))
  test('„5 Stirnerstr." = „Stirnerstr. 5"', () => gleich(shop('Stirnerstr. 5'), shop('5 Stirnerstr.')))
  test('„Vor der Höhe  18" (doppeltes Leerzeichen) = „Vor der Höhe 18"', () =>
    gleich(shop('Vor der Höhe 18'), shop('Vor der Höhe  18')))
  test('Groß/klein und ß/ss sind gleich', () => {
    gleich(shop('Ringstraße 26'), shop('RINGSTRASSE 26', { name: 'KIM KUNDE', city: 'berlin' }))
  })
  test('gegen die gespeicherte KRNL-Form (Straße/Hausnummer schon getrennt)', () => {
    const krnl: LieferAdresse = { ...shop('x'), street: 'Ringstraße', houseNumber: '26' }
    gleich(krnl, shop('Ringstraße, 26'))
  })
  test('Telefon allein ist keine Adressänderung', () => gleich(shop('Ringstraße 26'), shop('Ringstraße 26', { phone: '+49 1' })))

  test('andere Straße', () => anders(shop('Ringstraße 26'), shop('Bahnhofstraße 26')))
  test('andere PLZ', () => anders(shop('Ringstraße 26'), shop('Ringstraße 26', { zip: '10117' })))
  test('anderer Ort', () => anders(shop('Ringstraße 26'), shop('Ringstraße 26', { city: 'Potsdam' })))
  test('Hausnummer neu: „Am Hollerberg" → „Am Hollerberg 61"', () => anders(shop('Am Hollerberg'), shop('Am Hollerberg 61')))
  test('Name geändert', () => anders(shop('Ringstraße 26'), shop('Ringstraße 26', { name: 'Kai Kunde' })))
  test('Firma neu', () => anders(shop('Ringstraße 26'), shop('Ringstraße 26', { company: 'Behrens GmbH' })))
})
