/**
 * Filterleiste (Entscheidungslog 2026-12-06): Adresse ↔ Zustand, Prüfung,
 * Chips, Auswertung im Speicher und die Wächter (Schlüssel, Schnappschuss,
 * Seiten mit Filterleiste). Der Abgleich mit der alten Versandbereit-
 * Auswertung gegen eine echte Datenbank steht in
 * tests/prozesse/filterleiste-versand.test.ts.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  fremdeAus,
  grammAusEingabe,
  hrefFuer,
  leseAdresse,
  mitFilter,
  naechsteSortierung,
  schreibeAdresse,
  zahlLesen,
} from '../src/modules/listen/adresse.ts'
import { feldPasst, filtere, optionenFuer, sortiere, zaehle, zaehleProdukte } from '../src/modules/listen/auswerten.ts'
import { chips, gewichtText } from '../src/modules/listen/chips.ts'
import { LISTEN } from '../src/modules/listen/katalog.ts'
import { fuerRechte } from '../src/modules/listen/rechte.ts'
import { canAccess } from '../src/modules/auth/permissions.ts'
import { SCHLUESSEL_MUSTER, schemaVon } from '../src/modules/listen/typen.ts'
import { type FeldFilter, type FilterZustand, OHNE_FILTER, TEXT_OPS } from '../src/modules/listen/zustand.ts'
import { VERSANDBEREIT, type VersandbereitEintrag } from '../src/modules/versand/versandbereit-definition.ts'
import { DHL_PRODUKTE } from '../src/modules/versand/dhl-produkte.ts'
import { lieferland, productForCountry, zoneForCountry } from '../src/modules/versand/dhl-codes.ts'

const D = VERSANDBEREIT
const S = schemaVon(D)
const T1 = '11111111-1111-4111-8111-111111111111'
const T2 = '22222222-2222-4222-8222-222222222222'
const V1a = 'aaaaaaaa-0000-4000-8000-00000000000a'
const V1b = 'bbbbbbbb-0000-4000-8000-00000000000b'
const V2a = 'cccccccc-0000-4000-8000-00000000000c'
const K1 = 'dddddddd-0000-4000-8000-00000000000d'

let nr = 0
function eintrag(teil: Partial<VersandbereitEintrag> = {}): VersandbereitEintrag {
  nr++
  return {
    id: `id-${nr}`,
    lieferung: `WH/OUT/${String(nr).padStart(5, '0')}`,
    auftrag: `S${String(700 + nr)}`,
    shopNummer: `#45${nr}`,
    kunde: `Kunde ${nr}`,
    empfaenger: null,
    firma: null,
    plz: '10115',
    ort: 'Berlin',
    land: 'DE',
    zone: 'de',
    methode: 'V01PAK',
    versandgewichtG: 1000,
    positionen: [{ variante: V1a, artikel: T1, artikelName: 'NATIVE 1800 HE', varianteName: 'Layout: ISO-DE', sku: 'N18-DE', menge: 1 }],
    stueck: 1,
    label: false,
    kommissionierung: 'offen',
    kartonage: null,
    dringend: false,
    termin: '2026-12-01',
    ...teil,
  }
}

const ZEILEN: VersandbereitEintrag[] = [
  eintrag({ kunde: 'Jonas Weber', methode: 'V01PAK', versandgewichtG: 2800 }),
  eintrag({
    kunde: 'Lea Hoffmann',
    shopNummer: '#45230',
    ort: 'München',
    plz: '80331',
    methode: 'V62KP',
    versandgewichtG: 650,
    positionen: [{ variante: V2a, artikel: T2, artikelName: 'Keycaps Meinungsmache', varianteName: '', sku: 'KC-MM-DE', menge: 2 }],
    stueck: 2,
    kartonage: { id: K1, name: 'Karton S' },
  }),
  eintrag({
    kunde: 'Marco Rossi',
    empfaenger: 'Büro Rossi',
    firma: 'Rossi AG',
    land: 'CH',
    zone: 'world',
    ort: 'Zürich',
    plz: '8001',
    methode: 'V53WPAK',
    versandgewichtG: 3400,
    positionen: [
      { variante: V1b, artikel: T1, artikelName: 'NATIVE 1800 HE', varianteName: 'Layout: ANSI', sku: 'N18-AN', menge: 1 },
      { variante: V2a, artikel: T2, artikelName: 'Keycaps Meinungsmache', varianteName: '', sku: null, menge: 1 },
    ],
    stueck: 2,
    label: true,
    kommissionierung: 'kommissioniert',
    dringend: true,
  }),
  eintrag({ kunde: null, land: 'AT', zone: 'eu', methode: 'V54EPAK', shopNummer: null, positionen: [], stueck: 0, versandgewichtG: 0 }),
]

const ids = (z: VersandbereitEintrag[]) => z.map((x) => x.kunde ?? x.id)
const mit = (q: string) => filtere(D, ZEILEN, leseAdresse(D, q).zustand)

describe('Filterleiste: Adresse ↔ Zustand', () => {
  test('Rundlauf: geschrieben, gelesen, wieder geschrieben — dieselbe Zeichenkette', () => {
    const zustaende: FilterZustand[] = [
      OHNE_FILTER,
      { q: 'müller 80331', filter: {}, sort: null },
      {
        q: '',
        filter: {
          produkt: { typ: 'produkt', artikel: [T2, T1], varianten: [V1a], nur: true },
          methode: { typ: 'auswahl', werte: ['V62KP', 'V01PAK'] },
          gewicht: { typ: 'bereich', ab: 500, bis: 1500 },
          sku: { typ: 'text', op: 'beginnt', text: 'KC-, mit Komma & Zeichen' },
          land: { typ: 'auswahl', werte: ['CH', 'AT'] },
          einzel: { typ: 'janein', wert: false },
          positionen: { typ: 'bereich', ab: 2, bis: null },
          kunde: { typ: 'text', op: 'leer', text: '' },
          auftrag: { typ: 'text', op: 'gesetzt', text: '' },
          lieferung: { typ: 'text', op: 'ohne', text: 'OUT/00' },
        },
        sort: { schluessel: 'gewicht', absteigend: true },
      },
    ]
    for (const z of zustaende) {
      const a = schreibeAdresse(S, z)
      const gelesen = leseAdresse(D, a)
      assert.deepEqual(gelesen.ignoriert, [], a)
      assert.equal(schreibeAdresse(S, gelesen.zustand), a, 'kanonisch')
      // Inhaltlich gleich (Reihenfolge der Haken ist in der Adresse sortiert).
      for (const [k, f] of Object.entries(z.filter)) {
        const g = gelesen.zustand.filter[k]
        if (f.typ === 'auswahl' && g?.typ === 'auswahl') assert.deepEqual([...g.werte].sort(), [...f.werte].sort())
        else if (f.typ === 'produkt' && g?.typ === 'produkt') {
          assert.deepEqual([...g.artikel].sort(), [...f.artikel].sort())
          assert.deepEqual(g.varianten, f.varianten)
          assert.equal(g.nur, f.nur)
        } else assert.deepEqual(g, f, k)
      }
      assert.deepEqual(gelesen.zustand.sort, z.sort)
      assert.equal(gelesen.zustand.q, z.q)
    }
  })

  test('die Grammatik aus der Doku', () => {
    const z = leseAdresse(D, 'methode=V62KP,V01PAK&gewicht.ab=500&gewicht.bis=1500&sku.beginnt=KC-&kunde.leer=1&auftrag.gesetzt=1&produkt=t:' + T1 + ',v:' + V2a + '&q=rossi&sort=-ziel')
    assert.deepEqual(z.ignoriert, [])
    const f = z.zustand.filter
    assert.deepEqual(f.methode, { typ: 'auswahl', werte: ['V62KP', 'V01PAK'] })
    assert.deepEqual(f.gewicht, { typ: 'bereich', ab: 500, bis: 1500 })
    assert.deepEqual(f.sku, { typ: 'text', op: 'beginnt', text: 'KC-' })
    assert.deepEqual(f.kunde, { typ: 'text', op: 'leer', text: '' })
    assert.deepEqual(f.auftrag, { typ: 'text', op: 'gesetzt', text: '' })
    assert.deepEqual(f.produkt, { typ: 'produkt', artikel: [T1], varianten: [V2a], nur: false })
    assert.equal(z.zustand.q, 'rossi')
    assert.deepEqual(z.zustand.sort, { schluessel: 'ziel', absteigend: true })
    assert.deepEqual(leseAdresse(D, 'positionen=1').zustand.filter.positionen, { typ: 'bereich', ab: 1, bis: 1 }, 'ohne Endung = genau')
    assert.deepEqual(leseAdresse(D, `produkt.nur=t:${T1}`).zustand.filter.produkt, { typ: 'produkt', artikel: [T1], varianten: [], nur: true })
  })

  // Die heutigen Adressen behalten ihre Bedeutung (Expand-Contract).
  const HEUTE: [string, Record<string, FeldFilter>][] = [
    ['einzel=on', { einzel: { typ: 'janein', wert: true } }],
    ['sku=KC-', { sku: { typ: 'text', op: 'enthaelt', text: 'KC-' } }],
    ['land=CH', { land: { typ: 'auswahl', werte: ['CH'] } }],
    ['land=ch', { land: { typ: 'auswahl', werte: ['CH'] } }],
    ['land=CHE', { land: { typ: 'auswahl', werte: ['CH'] } }],
    ['produkt=V53WPAK', { methode: { typ: 'auswahl', werte: ['V53WPAK'] } }],
    ['produkt=v62kp', { methode: { typ: 'auswahl', werte: ['V62KP'] } }],
    ['einzel=on&sku=&land=&produkt=', { einzel: { typ: 'janein', wert: true } }],
    ['einzel=on&sku=KC-&land=DE&produkt=V62KP', {
      einzel: { typ: 'janein', wert: true },
      sku: { typ: 'text', op: 'enthaelt', text: 'KC-' },
      land: { typ: 'auswahl', werte: ['DE'] },
      methode: { typ: 'auswahl', werte: ['V62KP'] },
    }],
    ['seite=2&pro=10', {}],
    ['', {}],
  ]
  for (const [adresse, erwartet] of HEUTE) {
    test(`heutige Adresse „${adresse || '(leer)'}"`, () => {
      const g = leseAdresse(D, adresse)
      assert.deepEqual(g.ignoriert, [], 'kein Hinweis für eine gültige alte Adresse')
      assert.deepEqual(g.zustand.filter, erwartet)
    })
  }

  test('seite/pro gehören den Sendungen: nie gelesen, unverändert mitgeführt', () => {
    const p = { seite: '3', pro: '100', sku: 'KC' }
    assert.deepEqual(fremdeAus(S, p), [['seite', '3'], ['pro', '100']])
    const z = mitFilter(leseAdresse(D, p).zustand, 'land', { typ: 'auswahl', werte: ['DE'] })
    assert.equal(hrefFuer('/versand', S, z, fremdeAus(S, p)), '/versand?sku=KC&land=DE&seite=3&pro=100')
  })

  test('Next-Format (Arrays) und doppelte Haken-Parameter', () => {
    const g = leseAdresse(D, { land: ['DE', 'AT,DE'], sku: ['A', 'B'] })
    assert.deepEqual(g.zustand.filter.land, { typ: 'auswahl', werte: ['DE', 'AT'] })
    assert.deepEqual(g.zustand.filter.sku, { typ: 'text', op: 'enthaelt', text: 'A' })
    assert.equal(g.ignoriert.length, 1, 'die zweite SKU-Bedingung wird gemeldet')
  })

  test('Unsinn wirft nie — er wird sichtbar ignoriert', () => {
    const faelle: [string, RegExp][] = [
      ['foo=bar', /unbekanntes Feld/],
      ['land=XYZ1', /Lieferland kennt/],
      ['methode=FOO', /Versandmethode kennt/],
      ['produkt=FOO', /kein Artikel/],
      [`produkt=t:${T1.slice(0, 10)}`, /kein Artikel/],
      ['gewicht.ab=schwer', /keine Zahl/],
      ['gewicht.ungefaehr=3', /kennt/],
      ['einzel=vielleicht', /ja oder nein/],
      ['einzel.ab=1', /keine Bedingung/],
      ['sku.wie=X', /kennt/],
      ['sku.leer=nein', /erwartet/],
      ['sort=preis', /Sortierung/],
      ['kartonage=Karton', /Kartonage kennt/],
      [`q=${'x'.repeat(3000)}`, /zu lang/],
    ]
    for (const [a, muster] of faelle) {
      const g = leseAdresse(D, a)
      assert.equal(g.ignoriert.length, 1, a)
      assert.match(g.ignoriert[0], muster, a)
      assert.match(g.ignoriert[0], /^Filter „.*" ignoriert — /)
    }
    // Zufällige Schlüssel und Werte: nie eine Ausnahme.
    const zeichen = 'aZ09.,:-_%#&=?tv ÄöüßCHDE'
    let s = 42
    const zufall = (n: number) => {
      let r = ''
      for (let i = 0; i < n; i++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff
        r += zeichen[s % zeichen.length]
      }
      return r
    }
    for (let i = 0; i < 2000; i++) {
      const params: [string, string][] = []
      for (let j = 0; j < 4; j++) {
        const k = [...D.felder.map((f) => f.schluessel), 'q', 'sort', 'seite', zufall(4)][(s >> 3) % (D.felder.length + 4)]
        const endung = ['', '.ab', '.bis', '.nur', '.leer', '.beginnt', `.${zufall(3)}`][(s >> 5) % 7]
        params.push([k + endung, zufall(1 + (s % 30))])
      }
      const g = leseAdresse(D, params)
      assert.doesNotThrow(() => filtere(D, ZEILEN, g.zustand))
      assert.doesNotThrow(() => chips(D, g.zustand))
      const a = schreibeAdresse(S, g.zustand)
      assert.equal(schreibeAdresse(S, leseAdresse(D, a).zustand), a, `Rundlauf nach Unsinn: ${a}`)
    }
  })

  test('Zahlen: deutsches Komma, Gewicht in g oder kg', () => {
    assert.equal(zahlLesen('1,5'), 1.5)
    assert.equal(zahlLesen(' 12 '), 12)
    assert.equal(zahlLesen('-1'), null)
    assert.equal(zahlLesen('1e3'), null)
    assert.equal(grammAusEingabe('1,5', 'kg'), 1500)
    assert.equal(grammAusEingabe('500', 'g'), 500)
    assert.equal(grammAusEingabe('x', 'kg'), null)
  })

  test('Sortierung per Spaltenkopf: auf, ab, zurück', () => {
    const a = naechsteSortierung(OHNE_FILTER, 'gewicht')
    assert.deepEqual(a.sort, { schluessel: 'gewicht', absteigend: false })
    const b = naechsteSortierung(a, 'gewicht')
    assert.deepEqual(b.sort, { schluessel: 'gewicht', absteigend: true })
    assert.equal(naechsteSortierung(b, 'gewicht').sort, null)
    assert.deepEqual(naechsteSortierung(b, 'kunde').sort, { schluessel: 'kunde', absteigend: false })
  })
})

describe('Filterleiste: Auswertung Versandbereit', () => {
  test('jedes Feld mit jeder Bedienung wertet ohne Fehler aus', () => {
    const filter: FeldFilter[] = [
      { typ: 'auswahl', werte: ['DE', '-', 'V62KP', 'kommissioniert', K1] },
      { typ: 'janein', wert: true },
      { typ: 'janein', wert: false },
      { typ: 'bereich', ab: 1, bis: null },
      { typ: 'bereich', ab: null, bis: 1000 },
      ...TEXT_OPS.map((t) => ({ typ: 'text' as const, op: t.op, text: 'a' })),
      { typ: 'produkt', artikel: [T1], varianten: [V2a], nur: false },
      { typ: 'produkt', artikel: [T1], varianten: [], nur: true },
    ]
    const leer = eintrag({ kunde: null, auftrag: null, shopNummer: null, plz: null, ort: null, positionen: [], stueck: 0 })
    for (const feld of D.felder) {
      for (const f of filter) {
        for (const z of [...ZEILEN, leer]) assert.doesNotThrow(() => feldPasst(feld, f, z), `${feld.schluessel} × ${f.typ}`)
      }
    }
  })

  test('Haken: angehakt = gezeigt, mehrere = eines davon', () => {
    assert.deepEqual(ids(mit('land=CH')), ['Marco Rossi'])
    assert.deepEqual(ids(mit('land=CH,AT')), ['Marco Rossi', 'id-4'])
    assert.deepEqual(ids(mit('methode=V62KP,V66WPI')), ['Lea Hoffmann'])
    assert.deepEqual(ids(mit('zone=world')), ['Marco Rossi'])
    assert.deepEqual(ids(mit(`kartonage=${K1}`)), ['Lea Hoffmann'])
    assert.equal(mit('kartonage=-').length, 3, '„ohne" Kartonage')
    assert.deepEqual(ids(mit('kommissionierung=kommissioniert')), ['Marco Rossi'])
  })

  test('Anzahl je Wert unter allen übrigen Filtern', () => {
    const z = leseAdresse(D, 'land=CH&einzel=nein').zustand
    const n = zaehle(D, ZEILEN, z, 'land')
    // einzel=nein lässt Rossi (2 Positionen) und die leere Lieferung (0) übrig.
    assert.deepEqual(Object.fromEntries(n), { CH: 1, AT: 1 })
    const opts = optionenFuer(D, ZEILEN, z, 'methode')
    assert.deepEqual(opts.map((o) => o.wert).slice(0, DHL_PRODUKTE.length), DHL_PRODUKTE.map((p) => p.code), 'feste Optionen in ihrer Reihenfolge')
    assert.equal(opts.find((o) => o.wert === 'V53WPAK')?.anzahl, 1)
    const karton = optionenFuer(D, ZEILEN, OHNE_FILTER, 'kartonage')
    assert.deepEqual(karton.map((o) => [o.label, o.anzahl]), [['ohne', 3], ['Karton S', 1]])
  })

  test('Text: SKU je Position, Bedingungen, „#" egal bei Auftrag', () => {
    assert.deepEqual(ids(mit('sku=kc-')), ['Lea Hoffmann'], 'Groß/klein egal wie heute')
    assert.deepEqual(ids(mit('sku.beginnt=N18')), ['Jonas Weber', 'Marco Rossi'])
    assert.deepEqual(ids(mit('sku.endet=-AN')), ['Marco Rossi'])
    assert.deepEqual(ids(mit('sku.genau=N18-DE')), ['Jonas Weber'])
    assert.deepEqual(ids(mit('sku.ohne=N18')), ['Lea Hoffmann', 'id-4'], 'keine Position passt')
    assert.deepEqual(ids(mit('sku.leer=1')), ['Marco Rossi', 'id-4'], 'eine Position ohne SKU (oder gar keine)')
    assert.equal(mit('sku.gesetzt=1').length, 3)
    assert.deepEqual(ids(mit('kunde=rossi ag')), ['Marco Rossi'], 'Firma zählt')
    assert.deepEqual(ids(mit('kunde=büro')), ['Marco Rossi'], 'Empfänger zählt')
    assert.deepEqual(ids(mit('kunde.leer=1')), ['id-4'])
    assert.deepEqual(ids(mit('auftrag.genau=45230')), ['Lea Hoffmann'])
    assert.deepEqual(ids(mit('auftrag.genau=%2345230')), ['Lea Hoffmann'])
  })

  test('Zahl und Gewicht: von … bis, eine Grenze reicht', () => {
    assert.deepEqual(ids(mit('gewicht.ab=2800')), ['Jonas Weber', 'Marco Rossi'])
    assert.deepEqual(ids(mit('gewicht.bis=1000')), ['Lea Hoffmann', 'id-4'])
    assert.deepEqual(ids(mit('positionen.ab=2')), ['Marco Rossi'])
    assert.deepEqual(ids(mit('stueck=2')), ['Lea Hoffmann', 'Marco Rossi'])
  })

  test('Ja/Nein', () => {
    assert.deepEqual(ids(mit('einzel=ja')), ['Jonas Weber', 'Lea Hoffmann'], 'Menge 2 einer Variante ist Einzelposition')
    assert.deepEqual(ids(mit('label=ja')), ['Marco Rossi'])
    assert.deepEqual(ids(mit('dringend=ja')), ['Marco Rossi'])
  })

  test('Produkt: Artikel = alle Varianten, einzelne Varianten, „nur Gewähltes"', () => {
    assert.deepEqual(ids(mit(`produkt=t:${T1}`)), ['Jonas Weber', 'Marco Rossi'])
    assert.deepEqual(ids(mit(`produkt=v:${V1b}`)), ['Marco Rossi'])
    assert.deepEqual(ids(mit(`produkt.nur=t:${T1}`)), ['Jonas Weber'], 'Rossi hat auch Keycaps')
    assert.deepEqual(ids(mit(`produkt.nur=t:${T1},t:${T2}`)), ['Jonas Weber', 'Lea Hoffmann', 'Marco Rossi'])
    assert.equal(mit(`produkt.nur=t:${T1}`).some((z) => z.positionen.length === 0), false, 'ohne Positionen nie „nur"')
    const n = zaehleProdukte(D, ZEILEN, OHNE_FILTER, 'produkt')
    assert.equal(n.artikel.get(T1), 2)
    assert.equal(n.varianten.get(V2a), 2)
  })

  test('Schnellsuche: jedes Wort irgendwo, auch Artikel, SKU und Versandmethode', () => {
    assert.deepEqual(ids(mit('q=zürich ansi')), ['Marco Rossi'])
    assert.deepEqual(ids(mit('q=zurich')), ['Marco Rossi'], 'ohne Akzente')
    assert.deepEqual(ids(mit('q=kleinpaket')), ['Lea Hoffmann'])
    assert.deepEqual(ids(mit('q=KC-MM 80331')), ['Lea Hoffmann'])
    assert.deepEqual(ids(mit('q=%2345')), ids(ZEILEN.filter((z) => z.shopNummer)))
    assert.deepEqual(mit('q=gibtsnicht'), [])
  })

  test('Sortieren: stabil, leere Werte hinten', () => {
    const s = (q: string) => ids(sortiere(D, ZEILEN, leseAdresse(D, q).zustand))
    assert.deepEqual(s('sort=gewicht'), ['id-4', 'Lea Hoffmann', 'Jonas Weber', 'Marco Rossi'])
    assert.deepEqual(s('sort=-gewicht'), ['Marco Rossi', 'Jonas Weber', 'Lea Hoffmann', 'id-4'])
    assert.deepEqual(s('sort=kunde'), ['Jonas Weber', 'Lea Hoffmann', 'Marco Rossi', 'id-4'])
    assert.deepEqual(s(''), ids(ZEILEN), 'ohne Wahl die Reihenfolge der Liste (Termin)')
  })

  test('Chips: Texte je Bedienung', () => {
    const z = leseAdresse(D, `produkt=v:${V1a},v:${V1b}&methode=V62KP&gewicht.ab=1500&gewicht.bis=1500&sku.leer=1&positionen.bis=2&einzel=ja`).zustand
    const namen = {
      artikel: new Map([[T1, { name: 'NATIVE 1800 HE', varianten: 6 }]]),
      varianten: new Map([
        [V1a, { name: 'ISO-DE', artikel: T1 }],
        [V1b, { name: 'ANSI', artikel: T1 }],
      ]),
    }
    const c = Object.fromEntries(chips(D, z, namen).map((x) => [x.schluessel, `${x.op}|${x.wert}`]))
    assert.equal(c.produkt, '|NATIVE 1800 HE · 2 von 6 Varianten')
    assert.equal(c.methode, '|V62KP · Kleinpaket')
    assert.equal(c.gewicht, '|1,5 kg')
    assert.equal(c.sku, 'ist leer|')
    assert.equal(c.positionen, '|bis 2')
    assert.equal(c.einzel, '|ja')
    assert.equal(gewichtText(650), '650 g')
    const ganz = chips(D, leseAdresse(D, `produkt.nur=t:${T1}`).zustand, namen)[0]
    assert.deepEqual([ganz.op, ganz.wert], ['nur', 'NATIVE 1800 HE · alle 6 Varianten'])
  })
})

describe('Versand: eine Länderformel, eine Produktliste', () => {
  test('Lieferland wie das Label: Auftragsland, sonst Partnerland, sonst DE — als Alpha-2', () => {
    assert.equal(lieferland('CH', 'DE'), 'CH')
    assert.equal(lieferland(null, 'AT'), 'AT')
    assert.equal(lieferland(null, null), 'DE')
    assert.equal(lieferland('DEU', null), 'DE')
    assert.equal(lieferland('che', null), 'CH')
    // Dasselbe wirksame Produkt wie im Label (service.ts: ship ?? partner ?? 'DE').
    for (const [a, b] of [['CH', 'DE'], [null, 'CH'], [null, null], ['FRA', null], [null, 'GBR']] as const) {
      assert.equal(productForCountry(lieferland(a, b)), productForCountry(a ?? b ?? 'DE'))
      assert.equal(zoneForCountry(lieferland(a, b)), zoneForCountry(a ?? b ?? 'DE'))
    }
  })

  test('Wächter: keine zweite DHL-Produktliste in den Seiten', () => {
    const funde: string[] = []
    for (const datei of tsx(join(WURZEL, 'src/app'))) {
      const text = readFileSync(datei, 'utf8')
      if (/['"]V62KP['"]\s*[,\]]/.test(text) && /['"]V01PAK['"]/.test(text)) funde.push(relative(WURZEL, datei))
    }
    assert.deepEqual(funde, [], 'DHL-Produkte kommen aus src/modules/versand/dhl-produkte.ts')
    assert.ok(DHL_PRODUKTE.some((p) => p.code === 'V66WPI'))
  })
})

const WURZEL = new URL('..', import.meta.url).pathname
function tsx(pfad: string): string[] {
  const liste: string[] = []
  for (const name of readdirSync(pfad)) {
    const voll = join(pfad, name)
    if (statSync(voll).isDirectory()) liste.push(...tsx(voll))
    else if (name.endsWith('.tsx')) liste.push(voll)
  }
  return liste
}

/**
 * Schnappschuss der Adress-Schlüssel je Liste. Ein Schlüssel steht in
 * Lesezeichen und geteilten Links — er verschwindet nur über einen Alias
 * (`aliase` der Definition). Neue Felder hier eintragen.
 */
const SCHNAPPSCHUSS: Record<string, string[]> = {
  'versand-bereit': [
    'produkt', 'methode', 'gewicht', 'sku', 'land', 'zone', 'einzel', 'positionen', 'stueck',
    'kunde', 'lieferung', 'auftrag', 'label', 'kommissionierung', 'kartonage', 'dringend',
  ],
  // Schritt 3 (2026-12-06): Listen mit dem SQL-Baustein.
  kommissionieren: [
    'produkt', 'sku', 'einzel', 'dringend', 'sammler', 'positionen', 'stueck', 'kommissionierung',
    'land', 'kunde', 'lieferung', 'auftrag', 'zettel', 'termin',
  ],
  'fertigung-auftraege': [
    'produkt', 'status', 'termin', 'material', 'auftrag', 'ueberfaellig', 'startbar', 'kunde', 'land',
    'dringend', 'verantwortlich', 'sku', 'angehalten', 'menge', 'bestelldatum', 'verkauf', 'lieferung',
  ],
  // Schritt 4 (2026-12-06): lesende Listen.
  'verkauf-auftraege': [
    'kunde', 'status', 'lieferstatus', 'bestelldatum', 'produkt', 'land', 'herkunft', 'shop_projekt',
    'positionen', 'auftrag', 'tag', 'sku', 'fertigung', 'angehalten', 'gesperrt', 'muster', 'summe',
  ],
  'lager-transfers': [
    'art', 'status', 'termin', 'partner', 'produkt', 'ueberfaellig', 'quelle', 'verkauf', 'auftrag', 'land',
    'dringend', 'positionen', 'sku', 'verantwortlich', 'erledigt',
  ],
  'lager-bestand': [
    'produkt', 'sku', 'kategorie', 'shop_projekt', 'beschaffung', 'frei', 'bestand', 'prognose', 'unterdeckung',
    'eingehend', 'ausgehend', 'mto', 'gewicht', 'tag',
  ],
  produkte: [
    'produkt', 'sku', 'kategorie', 'shop_projekt', 'beschaffung', 'name', 'verkaufbar', 'einkaufbar', 'mto', 'art',
    'gewicht', 'varianten', 'tag', 'auflage', 'preis',
  ],
  kontakte: ['rolle', 'land', 'ort', 'tag', 'firma', 'kontaktart', 'shopify', 'email', 'plz', 'gehoert_zu', 'angelegt'],
}

/** Standardfelder je Liste, wie beschlossen. */
const STANDARD: Record<string, string[]> = {
  'versand-bereit': ['produkt', 'methode', 'gewicht', 'sku', 'land'],
  kommissionieren: ['produkt', 'sku', 'einzel', 'dringend', 'sammler'],
  'fertigung-auftraege': ['produkt', 'status', 'termin', 'material', 'auftrag'],
  'verkauf-auftraege': ['kunde', 'status', 'lieferstatus', 'bestelldatum', 'produkt'],
  'lager-transfers': ['art', 'status', 'termin', 'partner', 'produkt'],
  'lager-bestand': ['produkt', 'sku', 'kategorie', 'shop_projekt', 'beschaffung'],
  produkte: ['produkt', 'sku', 'kategorie', 'shop_projekt', 'beschaffung'],
  kontakte: ['rolle', 'land', 'ort', 'tag'],
}

describe('Filterleiste: Wächter', () => {
  const listen = Object.values(LISTEN)

  test('Feldschlüssel: Format und Eindeutigkeit (auch gegen Sortierungen, q, sort und fremde Parameter)', () => {
    for (const def of listen) {
      const felder = def.felder.map((f) => f.schluessel)
      for (const k of [...felder, ...def.sortierungen.map((s) => s.schluessel)]) assert.match(k, SCHLUESSEL_MUSTER, `${def.id}: ${k}`)
      assert.equal(new Set(felder).size, felder.length, `${def.id}: doppelte Feldschlüssel`)
      const sorts = def.sortierungen.map((s) => s.schluessel)
      assert.equal(new Set(sorts).size, sorts.length, `${def.id}: doppelte Sortierung`)
      for (const k of felder) {
        assert.ok(!['q', 'sort', ...def.fremdeParameter].includes(k), `${def.id}: ${k} ist reserviert`)
      }
      for (const a of def.aliase ?? []) {
        assert.ok(felder.includes(a.nach), `${def.id}: Alias ${a.von} → ${a.nach} zeigt ins Leere`)
        assert.ok(a.grund.length > 10, `${def.id}: Alias ${a.von} braucht einen Grund`)
      }
    }
  })

  test('Schnappschuss: kein Schlüssel verschwindet ohne Alias, jeder neue ist eingetragen', () => {
    for (const def of listen) {
      const schnapp = SCHNAPPSCHUSS[def.id]
      assert.ok(schnapp, `${def.id}: Schnappschuss fehlt`)
      const da = new Set([...def.felder.map((f) => f.schluessel), ...(def.aliase ?? []).map((a) => a.von)])
      for (const k of schnapp) assert.ok(da.has(k), `${def.id}: Schlüssel „${k}" entfernt — nur über einen Alias`)
      for (const f of def.felder) assert.ok(schnapp.includes(f.schluessel), `${def.id}: neues Feld „${f.schluessel}" in den Schnappschuss`)
    }
  })

  test('höchstens Standardfelder plus zwölf; Standardfelder wie beschlossen', () => {
    for (const def of listen) {
      const std = def.felder.filter((f) => f.standard).map((f) => f.schluessel)
      assert.deepEqual(std, STANDARD[def.id], def.id)
      assert.ok(def.felder.length - std.length <= 12, `${def.id}: höchstens zwölf weitere Felder`)
    }
  })

  // Bis Schritt 3 hieß der Wächter „keine Betragsfelder"; seit Schritt 4
  // (2026-12-06) dürfen Betragsfelder sein — nur mit dem Recht 'kosten',
  // gleich für Feldmenü, Filter aus der Adresse, Sortierung und Zähler.
  const BETRAG = /preis|betrag|kosten|wert\b|summe|umsatz|einstand|€/i

  test('Betragsfelder verlangen das Recht „kosten" (Felder und Sortierungen)', () => {
    for (const def of listen) {
      for (const f of [...def.felder, ...def.sortierungen]) {
        if (BETRAG.test(`${f.schluessel} ${f.label}`)) assert.equal(f.recht, 'kosten', `${def.id}: ${f.schluessel} ist ein Betrag`)
      }
      // Ohne das Recht bleibt kein Betrag übrig — auch keine Ansicht, die einen braucht.
      const ohne = fuerRechte(def, { kosten: false })
      for (const f of [...ohne.felder, ...ohne.sortierungen]) {
        assert.ok(!f.recht && !BETRAG.test(`${f.schluessel} ${f.label}`), `${def.id}: ${f.schluessel} ohne Recht sichtbar`)
      }
      for (const a of ohne.ansichten) assert.deepEqual(leseAdresse(ohne, a.abfrage).ignoriert, [], `${def.id}/${a.name}`)
      // Mit dem Recht ändert sich nichts.
      assert.equal(fuerRechte(def, { kosten: true }), def)
    }
  })

  test('Rolle ohne „kosten" (Lager): Betragsfilter aus der Adresse sichtbar ignoriert, nie still angewendet', () => {
    assert.equal(canAccess('lager', 'kosten'), false)
    assert.equal(canAccess('mitarbeiter', 'kosten'), true)
    const mitBetrag = listen.filter((d) => d.felder.some((f) => f.recht === 'kosten'))
    assert.ok(mitBetrag.length >= 1, 'mindestens eine Liste mit Betragsfeld')
    for (const def of mitBetrag) {
      const ohne = fuerRechte(def, { kosten: canAccess('lager', 'kosten') })
      const feld = def.felder.find((f) => f.recht === 'kosten')!
      const g = leseAdresse(ohne, `${feld.schluessel}.ab=10&sort=-${feld.schluessel}`)
      assert.deepEqual(g.zustand.filter, {}, `${def.id}: Filter nicht angewendet`)
      assert.equal(g.zustand.sort, null, `${def.id}: Sortierung nicht angewendet`)
      assert.equal(g.ignoriert.length, 2)
      for (const h of g.ignoriert) assert.match(h, /^Filter „.+" ignoriert — nur mit dem Recht „Preise, Kosten und Umsätze"\.$/)
      // Mit dem Recht gilt derselbe Filter.
      const mit = leseAdresse(fuerRechte(def, { kosten: true }), `${feld.schluessel}.ab=10`)
      assert.deepEqual(mit.ignoriert, [])
      assert.ok(mit.zustand.filter[feld.schluessel])
    }
  })

  test('Ansichten stehen in kanonischer Form und haben einen Satz', () => {
    for (const def of listen) {
      for (const a of def.ansichten) {
        const g = leseAdresse(def, a.abfrage)
        assert.deepEqual(g.ignoriert, [], `${def.id}/${a.name}`)
        assert.equal(schreibeAdresse(schemaVon(def), g.zustand), a.abfrage, `${def.id}/${a.name} ist nicht kanonisch`)
        assert.ok(a.titel.length > 10 && a.titel.length <= 110)
      }
    }
  })

  test('jede Seite mit Filterleiste nimmt eine Definition aus dem Katalog', () => {
    const namen = Object.keys(LISTEN)
    const seiten = tsx(join(WURZEL, 'src/app')).filter((d) => /<Filterleiste\b/.test(readFileSync(d, 'utf8')))
    assert.ok(seiten.length >= 1, 'mindestens /versand')
    for (const datei of seiten) {
      const text = readFileSync(datei, 'utf8')
      for (const m of text.matchAll(/<Filterleiste\b[\s\S]*?\/>/g)) {
        let def = /definition=\{(\w+)\}/.exec(m[0])?.[1]
        // Schritt 4: auf die Rechte zugeschnitten — `const def = fuerRechte(NAME, …)` zählt als NAME.
        const zugeschnitten = def ? new RegExp(`const ${def} = fuerRechte\\((\\w+),`).exec(text)?.[1] : undefined
        if (zugeschnitten) def = zugeschnitten
        assert.ok(def && namen.includes(def), `${relative(WURZEL, datei)}: <Filterleiste definition={…}> aus src/modules/listen/katalog.ts`)
      }
    }
  })
})
