/**
 * Versandmeldung an Shopify (Entscheidungslog 2026-12-01): die Zuordnung
 * gelieferter Mengen zu offenen Shop-Positionen. Anlass: Bestellung #45270 —
 * die Keycaps hatten im Shop keine Artikelnummer, die Meldung verband nur
 * über die Artikelnummer, also blieb die Position „unfulfilled".
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  type Geliefert,
  type ShopAuftrag,
  fulfillmentZuordnen,
  gemeldetesAbziehen,
  nichtsGemeldetBefund,
} from '../src/modules/integrationen/fulfillment-zuordnung.ts'

const artikel = (teil: Partial<Geliefert> & { name: string }): Geliefert => ({
  sku: null, shopVarianten: [], skus: teil.sku ? [teil.sku] : [], titel: [], menge: 1, ...teil,
})
const KEYCAPS = artikel({ name: 'Meinungsmache Keycaps', sku: 'KC-MM-N75-001', shopVarianten: ['gid://shopify/ProductVariant/59432729542920'] })
const TESTER = artikel({ name: 'Switch Tester', sku: 'SW-Test-kit2', shopVarianten: ['gid://shopify/ProductVariant/59608505745672'] })

const auftrag = (positionen: ShopAuftrag['positionen']): ShopAuftrag => ({ id: 'fo-1', positionen })

test('#45270: Shop-Position ohne Artikelnummer wird über die Verknüpfung gefunden — volle Meldung', () => {
  const shop = auftrag([
    { id: 'li-keycaps', offen: 1, sku: null, variante: 'gid://shopify/ProductVariant/59432729542920', titel: 'ANVIL x Meinungsmache' },
    { id: 'li-tester', offen: 1, sku: 'SW-Test-kit2', variante: 'gid://shopify/ProductVariant/59608505745672', titel: 'Switch Tester' },
  ])
  const z = fulfillmentZuordnen([KEYCAPS, TESTER], [shop])
  assert.deepEqual(z.auftraege, [{
    id: 'fo-1', voll: true,
    positionen: [{ id: 'li-keycaps', quantity: 1 }, { id: 'li-tester', quantity: 1 }],
  }])
  assert.deepEqual(z.ohneZuordnung, [])
})

test('nur die Keycaps geliefert: genau diese Position wird gemeldet (vorher: gar keine)', () => {
  const shop = auftrag([{ id: 'li-keycaps', offen: 1, sku: null, variante: 'gid://shopify/ProductVariant/59432729542920', titel: null }])
  const z = fulfillmentZuordnen([KEYCAPS], [shop])
  assert.equal(z.auftraege[0].voll, true)
  assert.deepEqual(z.auftraege[0].positionen, [{ id: 'li-keycaps', quantity: 1 }])
})

test('Artikelnummer verbindet weiter, wenn die Verknüpfung fehlt — ohne Groß/Klein und Leerzeichen', () => {
  const shop = auftrag([{ id: 'li-1', offen: 2, sku: ' kc-rgb-001 ', variante: 'gid://shopify/ProductVariant/1', titel: null }])
  const z = fulfillmentZuordnen([artikel({ name: 'Obsidian', sku: 'KC-RGB-001', menge: 2 })], [shop])
  assert.deepEqual(z.auftraege[0], { id: 'fo-1', voll: true, positionen: [{ id: 'li-1', quantity: 2 }] })
})

test('Teillieferung: nur das Gelieferte wird gemeldet, der Rest bleibt offen', () => {
  const shop = auftrag([
    { id: 'li-a', offen: 2, sku: 'A', variante: null, titel: null },
    { id: 'li-b', offen: 1, sku: 'B', variante: null, titel: null },
  ])
  const z = fulfillmentZuordnen([artikel({ name: 'A', sku: 'A', menge: 1 })], [shop])
  assert.deepEqual(z.auftraege[0], { id: 'fo-1', voll: false, positionen: [{ id: 'li-a', quantity: 1 }] })
  assert.deepEqual(z.ohneZuordnung, [])
})

test('jede gelieferte Einheit wird nur einmal gemeldet — zwei Shop-Positionen teilen sich die Menge', () => {
  const shop = auftrag([
    { id: 'li-1', offen: 1, sku: 'A', variante: 'v-a', titel: null },
    { id: 'li-2', offen: 1, sku: 'A', variante: 'v-a', titel: null },
  ])
  const eins = fulfillmentZuordnen([artikel({ name: 'A', sku: 'A', shopVarianten: ['v-a'], menge: 1 })], [shop])
  assert.deepEqual(eins.auftraege[0], { id: 'fo-1', voll: false, positionen: [{ id: 'li-1', quantity: 1 }] })
  const zwei = fulfillmentZuordnen([artikel({ name: 'A', sku: 'A', shopVarianten: ['v-a'], menge: 2 })], [shop])
  assert.equal(zwei.auftraege[0].voll, true)
})

test('die Verknüpfung geht vor: gleiche Artikelnummer an zwei Shop-Varianten wird nicht vertauscht', () => {
  // Hauptangebot und Zweitangebot tragen dieselbe Artikelnummer; geliefert ist je ein eigener Artikel.
  const shop = auftrag([
    { id: 'li-x', offen: 1, sku: 'S', variante: 'v-x', titel: null },
    { id: 'li-y', offen: 1, sku: 'S', variante: 'v-y', titel: null },
  ])
  const y = artikel({ name: 'Y', sku: 'S', shopVarianten: ['v-y'] })
  const z = fulfillmentZuordnen([y], [shop])
  assert.deepEqual(z.auftraege[0].positionen, [{ id: 'li-y', quantity: 1 }])
})

test('Zweitangebot und aufgelöster Klärfall: zusätzliche Kennungen verbinden', () => {
  const shop = auftrag([
    { id: 'li-zweit', offen: 1, sku: 'ALT-NR', variante: 'v-zweit', titel: null },
    { id: 'li-eigen', offen: 1, sku: null, variante: null, titel: 'Gravur nach Wunsch' },
  ])
  const z = fulfillmentZuordnen(
    [
      artikel({ name: 'Tastatur', sku: 'KB-1', shopVarianten: ['v-haupt', 'v-zweit'] }),
      artikel({ name: 'Gravur', sku: 'GRAVUR', titel: ['Gravur nach Wunsch'] }),
    ],
    [shop],
  )
  assert.equal(z.auftraege[0].voll, true)
  assert.deepEqual(z.ohneZuordnung, [])
})

test('ohne jede Verbindung: nichts wird gemeldet — und der Artikel wird als Fehler genannt', () => {
  const shop = auftrag([{ id: 'li-1', offen: 1, sku: null, variante: 'v-unbekannt', titel: 'Etwas' }])
  const z = fulfillmentZuordnen([artikel({ name: 'Keycaps', sku: 'KC-1', shopVarianten: ['v-anders'] })], [shop])
  assert.deepEqual(z.auftraege[0], { id: 'fo-1', voll: false, positionen: [] })
  assert.deepEqual(z.ohneZuordnung, [{ name: 'Keycaps', sku: 'KC-1', menge: 1, verknuepft: true }])
  // Eine reine KRNL-Position (Beigabe ohne Shop-Verknüpfung) ist kein Fehler der Verknüpfung.
  const beigabe = fulfillmentZuordnen([artikel({ name: 'Sticker', sku: 'STICKER' })], [shop])
  assert.deepEqual(beigabe.ohneZuordnung, [{ name: 'Sticker', sku: 'STICKER', menge: 1, verknuepft: false }])
})

test('im Shop schon erfüllt ist kein Fehler: der Artikel ist bekannt, nur nichts mehr offen', () => {
  const erfuellt: ShopAuftrag = { id: 'fo-alt', positionen: [{ id: 'li-alt', offen: 0, sku: 'A', variante: null, titel: null }] }
  const offen = auftrag([{ id: 'li-b', offen: 1, sku: 'B', variante: null, titel: null }])
  const z = fulfillmentZuordnen([artikel({ name: 'A', sku: 'A' }), artikel({ name: 'B', sku: 'B' })], [offen], [erfuellt, offen])
  assert.deepEqual(z.auftraege[0], { id: 'fo-1', voll: true, positionen: [{ id: 'li-b', quantity: 1 }] })
  assert.deepEqual(z.ohneZuordnung, [])
})

test('nichts gemeldet, im Shop offen (2026-12-03): nur reine KRNL-Artikel sind in Ordnung — alles andere ist ein Befund', () => {
  const erfuellt: ShopAuftrag = { id: 'fo-alt', positionen: [{ id: 'li-alt', offen: 0, sku: 'A', variante: null, titel: null }] }
  const offen = auftrag([{ id: 'li-b', offen: 1, sku: 'B', variante: null, titel: null }])
  // Reine Beigabe: ohne Verknüpfung, zu keiner Shop-Position passend.
  assert.equal(nichtsGemeldetBefund([artikel({ name: 'Sticker', sku: 'STICKER' })], [erfuellt, offen]), null)
  // Im Shop bekannt (über die Artikelnummer), aber ohne offene Menge.
  assert.equal(nichtsGemeldetBefund([artikel({ name: 'A', sku: 'A', menge: 2 })], [erfuellt, offen]), 'im Shop ohne offene Menge: 2 × A')
  // Verknüpft genügt — auch ohne passende Position (das fängt sonst schon „nicht zuzuordnen").
  assert.equal(nichtsGemeldetBefund([KEYCAPS, artikel({ name: 'Sticker', sku: 'STICKER' })], [offen]), 'im Shop ohne offene Menge: 1 × KC-MM-N75-001')
  // Ohne Artikelnummer steht der Name.
  assert.equal(nichtsGemeldetBefund([artikel({ name: 'Namenlos', shopVarianten: ['v-1'] })], [offen]), 'im Shop ohne offene Menge: 1 × Namenlos')
  // Leere Lieferung: nichts zuzuordnen, obwohl im Shop offen.
  assert.equal(nichtsGemeldetBefund([], [offen]), 'die Lieferung enthält keinen gebuchten Artikel')
  assert.equal(nichtsGemeldetBefund([artikel({ name: 'A', sku: 'A', menge: 0 })], [offen]), 'die Lieferung enthält keinen gebuchten Artikel')
})

test('Fulfillment-Auftrag ohne Positionsliste gilt als voll (so antwortet der Test-Shop)', () => {
  const z = fulfillmentZuordnen([TESTER], [{ id: 'fo-1', positionen: [] }])
  assert.deepEqual(z.auftraege, [{ id: 'fo-1', voll: true, positionen: [] }])
  // Pauschal gemeldet: was fehlt, lässt sich nicht sagen — also auch nichts beanstanden.
  assert.deepEqual(z.ohneZuordnung, [])
})

test('zwei Fulfillment-Aufträge: die Menge verteilt sich, keiner bekommt sie doppelt', () => {
  const a: ShopAuftrag = { id: 'fo-a', positionen: [{ id: 'li-a', offen: 1, sku: 'A', variante: null, titel: null }] }
  const b: ShopAuftrag = { id: 'fo-b', positionen: [{ id: 'li-b', offen: 1, sku: 'A', variante: null, titel: null }] }
  const z = fulfillmentZuordnen([artikel({ name: 'A', sku: 'A', menge: 1 })], [a, b])
  assert.deepEqual(z.auftraege.map((x) => [x.id, x.voll, x.positionen.length]), [['fo-a', true, 1], ['fo-b', false, 0]])
})

test('Bruchteile werden nicht gemeldet — der Shop kennt nur ganze Stück', () => {
  const shop = auftrag([{ id: 'li-1', offen: 2, sku: 'A', variante: null, titel: null }])
  const z = fulfillmentZuordnen([artikel({ name: 'A', sku: 'A', menge: 1.9 })], [shop])
  assert.deepEqual(z.auftraege[0].positionen, [{ id: 'li-1', quantity: 1 }])
})

test('Nachmelden: was der Shop zu dieser Sendung schon kennt, wird abgezogen — nur der Rest bleibt', () => {
  // #45270 nach der Teilmeldung: der Switch Tester ist gemeldet, die Keycaps fehlen.
  const rest = gemeldetesAbziehen([KEYCAPS, TESTER], [
    { sku: 'SW-Test-kit2', variante: 'gid://shopify/ProductVariant/59608505745672', titel: 'Switch Tester', menge: 1 },
  ])
  assert.deepEqual(rest.map((g) => [g.name, g.menge]), [['Meinungsmache Keycaps', 1]])
  // Alles gemeldet → nichts nachzureichen.
  assert.deepEqual(gemeldetesAbziehen([TESTER], [{ sku: 'SW-Test-kit2', variante: null, titel: null, menge: 1 }]), [])
  // Zwei geliefert, eins gemeldet → eins bleibt.
  const zwei = gemeldetesAbziehen([{ ...TESTER, menge: 2 }], [{ sku: null, variante: 'gid://shopify/ProductVariant/59608505745672', titel: null, menge: 1 }])
  assert.deepEqual(zwei.map((g) => g.menge), [1])
  // Fremde Meldungen (anderer Artikel) ziehen nichts ab.
  assert.deepEqual(gemeldetesAbziehen([KEYCAPS], [{ sku: 'ANDERS', variante: 'v-anders', titel: null, menge: 5 }]).map((g) => g.menge), [1])
})
