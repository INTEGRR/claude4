/**
 * Kundensuche der Auswahlfelder ohne E-Mail für Werker (Entscheidungslog
 * 2026-12-06): `/api/auswahl` gibt die E-Mail eines Partners nur mit dem
 * Recht 'kontakte' aus und durchsucht sie nur dann. Werker finden Kunden
 * für „Neue Reparatur" und „Retoure anlegen" weiter über Name und Ort.
 * Die Verdrahtung im Endpunkt hält tests/werker-sicht.test.ts fest.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { partnerMitEmail, partnerSuche } from '../../src/modules/kontakte/partner-auswahl.ts'
import { suchMuster } from '../../src/modules/shared/auswahl-suche.ts'

const DATENBANK = 'erp_partner_auswahl_check'
let h: Harness

before(async () => {
  h = await harnessStart(DATENBANK)
  await h.sql`
    insert into partners (name, is_customer, city, email) values
      ('Erika Musterkundin', true, 'Leipzig', 'erika.geheim@example.com')`
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Partnersuche: E-Mail nur mit Recht Kontakte', () => {
  const suche = (q: string, mitEmail: boolean) => partnerSuche(h.sql as never, 'kunde', suchMuster(q), mitEmail)

  test('Werker: Name und Ort finden den Kunden, die E-Mail kommt nicht heraus', async () => {
    const mitEmail = partnerMitEmail(['lager', 'fertigung'])
    assert.equal(mitEmail, false)
    for (const q of ['musterkundin', 'erika leipzig']) {
      const treffer = await suche(q, mitEmail)
      assert.equal(treffer.length, 1, q)
      assert.equal(treffer[0].text, 'Erika Musterkundin · Leipzig')
      assert.equal(treffer[0].suche, '', 'keine E-Mail im Ergebnis')
    }
    assert.equal((await suche('geheim', mitEmail)).length, 0, 'nach der E-Mail lässt sich nicht suchen')
    assert.equal((await suche('example.com', mitEmail)).length, 0)
  })

  test('mit Recht Kontakte: E-Mail im Ergebnis und durchsuchbar', async () => {
    const mitEmail = partnerMitEmail('admin')
    assert.equal(mitEmail, true)
    const treffer = await suche('geheim', mitEmail)
    assert.equal(treffer.length, 1)
    assert.equal(treffer[0].suche, 'erika.geheim@example.com')
  })
})
