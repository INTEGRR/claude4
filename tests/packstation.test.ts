import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { packstationErkennen, packstationMangel, packstationVollstaendig } from '../src/modules/versand/packstation.ts'

/** Die Schreibweisen aus echten Bestellungen (2026-12-02). */
describe('Packstation erkennen', () => {
  it('Packstation in der Straße, Postnummer im Zusatz', () => {
    assert.deepEqual(
      packstationErkennen({ name: 'A B', street: 'DHL Packstation', houseNumber: '105', addition: '1017152888' }),
      { nummer: 105, postnummer: '1017152888' },
    )
    assert.deepEqual(
      packstationErkennen({ name: 'A B', street: 'Packstation', houseNumber: '136', addition: '881678014' }),
      { nummer: 136, postnummer: '881678014' },
    )
  })

  it('Packstation im Firmenfeld, Straße = Standort, Postnummer im Zusatz (#44440)', () => {
    assert.deepEqual(
      packstationErkennen({
        name: 'Michael K',
        company: 'Packstation 577',
        street: 'Hönower Straße',
        houseNumber: '76-80',
        addition: '38845503',
      }),
      { nummer: 577, postnummer: '38845503' },
    )
  })

  it('gegliederte Postnummer mit Vorsatz', () => {
    assert.deepEqual(
      packstationErkennen({ name: 'A B', street: 'DHL Packstation', houseNumber: '199', addition: 'Postnummer: 123 313 298 7' }),
      { nummer: 199, postnummer: '1233132987' },
    )
    assert.deepEqual(
      packstationErkennen({ name: 'A B', company: 'DHL Packstation 158', street: 'Weg', houseNumber: '1', addition: 'Postnummer: 1042775405' }),
      { nummer: 158, postnummer: '1042775405' },
    )
  })

  it('Postnummer hinter dem Namen oder in derselben Zeile', () => {
    assert.deepEqual(packstationErkennen({ name: 'Anna Beispiel 12345678', street: 'Packstation 123' }), {
      nummer: 123,
      postnummer: '12345678',
    })
    assert.deepEqual(packstationErkennen({ name: 'A', street: 'Packstation 105, Postnummer 123 456 789' }), {
      nummer: 105,
      postnummer: '123456789',
    })
  })

  it('ohne Postnummer (#45420) und ohne gültige Stationsnummer', () => {
    assert.deepEqual(packstationErkennen({ name: 'A B', street: 'DHL Packstation', houseNumber: '231' }), {
      nummer: 231,
      postnummer: null,
    })
    assert.deepEqual(packstationErkennen({ name: 'A B', street: 'Packstation', addition: '12345678' }), {
      nummer: null,
      postnummer: '12345678',
    })
  })

  it('normale Adressen sind keine Packstation — auch mit Zahlen im Zusatz', () => {
    assert.equal(packstationErkennen({ name: 'Jens L', company: '5 Inline', street: 'Lagesche Straße', houseNumber: '125', addition: 'Tor 7a' }), null)
    assert.equal(packstationErkennen({ name: 'A B', street: 'Hauptstraße', houseNumber: '12', addition: 'Kundennr. 12345678' }), null)
  })
})

describe('Packstation: Mangel und Vollständigkeit', () => {
  it('vollständig in Deutschland', () => {
    const p = { nummer: 577, postnummer: '38845503' }
    assert.equal(packstationMangel(p, 'DE'), null)
    assert.deepEqual(packstationVollstaendig(p, 'DE'), p)
  })

  it('Mängel in Klartext', () => {
    assert.match(packstationMangel({ nummer: 231, postnummer: null }, 'DE')!, /Packstation 231 ohne Postnummer/)
    assert.match(packstationMangel({ nummer: null, postnummer: '12345678' }, 'DE')!, /Stationsnummer/)
    assert.match(packstationMangel({ nummer: 105, postnummer: '12345678' }, 'AT')!, /nur in Deutschland/)
    assert.equal(packstationVollstaendig({ nummer: 231, postnummer: null }, 'DE'), null)
  })

  it('keine Packstation — kein Mangel', () => {
    assert.equal(packstationMangel(null, 'CH'), null)
    assert.equal(packstationVollstaendig(null, 'DE'), null)
  })
})
