/**
 * Filterleiste, SQL-Baustein (Schritt 3, Entscheidungslog 2026-12-06):
 * mit einem Attrappen-Tag geprüft, dass kein Nutzerwert im SQL-Text landet
 * (nur als Parameter), dass Unsinn vorher wegfällt, Sortierung nur aus
 * festen Fragmenten kommt und unter src/modules/listen kein `.unsafe`
 * steht. Dazu die alten Adressen von /fertigung. Gegen eine echte Datenbank:
 * tests/prozesse/filterleiste-sql.test.ts.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { leseAdresse, schreibeAdresse } from '../src/modules/listen/adresse.ts'
import { berlinTag, schnellTage } from '../src/modules/listen/auswerten.ts'
import { chips } from '../src/modules/listen/chips.ts'
import {
  type SqlListe,
  type SqlTag,
  bedingungen,
  likeWoertlich,
  optionenAusZaehlung,
  ordnung,
  produktZaehlAbfrage,
  zaehlAbfrage,
  zustandPruefen,
} from '../src/modules/listen/sql.ts'
import { schemaVon } from '../src/modules/listen/typen.ts'
import { DATUM_SCHNELL, type FeldFilter, type FilterZustand, TEXT_OPS } from '../src/modules/listen/zustand.ts'
import { LISTEN } from '../src/modules/listen/katalog.ts'
import { FERTIGUNG_AUFTRAEGE } from '../src/modules/fertigung/auftraege-definition.ts'
import { VERKAUF_AUFTRAEGE } from '../src/modules/verkauf/auftraege-definition.ts'
import { LAGER_TRANSFERS } from '../src/modules/lager/transfers-definition.ts'
import { LAGER_BESTAND } from '../src/modules/lager/bestand-definition.ts'
import { PRODUKTE } from '../src/modules/produkte/produkte-definition.ts'
import { KONTAKTE } from '../src/modules/kontakte/kontakte-definition.ts'

/** Attrappe des postgres.js-Tags: verschachtelte Fragmente werden flach, Werte bleiben Parameter. */
class Frag {
  readonly teile: string[]
  readonly werte: unknown[]
  constructor(teile: string[], werte: unknown[]) {
    this.teile = teile
    this.werte = werte
  }
  get text(): string {
    return this.teile.map((t, i) => (i === 0 ? t : `$${i}${t}`)).join('')
  }
}
const tag: SqlTag<Frag> = (teile, ...werte) => {
  const t: string[] = [teile[0]]
  const w: unknown[] = []
  werte.forEach((wert, i) => {
    if (wert instanceof Frag) {
      t[t.length - 1] += wert.teile[0]
      for (let j = 1; j < wert.teile.length; j++) {
        w.push(wert.werte[j - 1])
        t.push(wert.teile[j])
      }
    } else {
      w.push(wert)
      t.push('')
    }
    t[t.length - 1] += teile[i + 1]
  })
  return new Frag(t, w)
}

/** Eine Testliste mit jedem Feldtyp und jeder Sonderform (je Position, Kontext, „nur"). */
const TESTLISTE: SqlListe = {
  id: 'test-sql',
  titel: 'Test',
  suchHinweis: 'Suchen',
  fremdeParameter: ['seite'],
  von: (t) => t`belege b left join partner p on p.id = b.partner_id`,
  basis: (t) => t`b.aktiv`,
  idSpalte: (t) => t`b.id`,
  standardOrdnung: (t) => t`b.termin, b.nummer`,
  suchtext: (t) => t`concat_ws(' ', b.nummer, p.name)`,
  felder: [
    { schluessel: 'produkt', label: 'Produkt', typ: 'produkt', positionen: (t) => t`select b.variante as variante, b.artikel as artikel` },
    {
      schluessel: 'inhalt',
      label: 'Inhalt',
      typ: 'produkt',
      nurText: 'nur Belege, die ausschließlich Gewähltes enthalten',
      positionen: (t) => t`select z.variante, z.artikel from zeilen z where z.beleg_id = b.id`,
    },
    {
      schluessel: 'status',
      label: 'Status',
      typ: 'auswahl',
      optionen: [{ wert: 'offen', label: 'Offen' }, { wert: 'fertig', label: 'Fertig' }],
      ausdruck: (t) => t`b.status::text`,
    },
    {
      schluessel: 'wer',
      label: 'Wer',
      typ: 'auswahl',
      optionen: [{ wert: 'ich', label: 'ich' }, { wert: '-', label: 'niemand' }],
      pruefe: (roh) => {
        const w = roh.trim()
        return w === '-' || w === 'ich' || /^[0-9a-f-]{36}$/i.test(w) ? w.toLowerCase() : null
      },
      imKontext: (w, k) => (w === 'ich' ? (k.benutzer ?? '') : w),
      ausdruck: (t) => t`b.bearbeiter`,
      beschriftung: (t) => t`p.name`,
    },
    {
      schluessel: 'tag',
      label: 'Tag',
      typ: 'auswahl',
      pruefe: (roh) => (roh.trim() === '-' || /^[0-9a-f-]{36}$/i.test(roh.trim()) ? roh.trim().toLowerCase() : null),
      werte: (t) => t`select tl.tag_id::text as wert, tg.name as label from tag_links tl join tags tg on tg.id = tl.tag_id where tl.beleg_id = b.id`,
    },
    { schluessel: 'eilig', label: 'Eilig', typ: 'janein', bedingung: (t) => t`b.prio = '1'` },
    { schluessel: 'menge', label: 'Menge', typ: 'zahl', ausdruck: (t) => t`b.menge` },
    { schluessel: 'gewicht', label: 'Gewicht', typ: 'gewicht', ausdruck: (t) => t`b.gewicht_g` },
    { schluessel: 'termin', label: 'Termin', typ: 'datum', ausdruck: (t) => t`b.termin` },
    { schluessel: 'auftrag', label: 'Auftrag', typ: 'text', ohneRaute: true, spalten: [(t) => t`b.nummer`, (t) => t`b.shop`] },
    { schluessel: 'sku', label: 'SKU', typ: 'text', jePosition: true, positionWerte: (t) => t`select z.sku as wert from zeilen z where z.beleg_id = b.id` },
  ],
  sortierungen: [
    { schluessel: 'termin', label: 'Termin', ausdruck: (t) => t`b.termin` },
    { schluessel: 'menge', label: 'Menge', ausdruck: (t) => t`b.menge` },
  ],
  ansichten: [{ name: 'Alle', abfrage: '', titel: 'Alles ohne Filter.' }],
}

/** Die Testliste und jede Liste des Katalogs, die in der Datenbank filtert. */
const SQL_LISTEN: SqlListe[] = [TESTLISTE, ...Object.values(LISTEN).filter((d): d is SqlListe => 'von' in d)]
const UUID_A = '11111111-1111-4111-8111-111111111111'
const UUID_B = '22222222-2222-4222-8222-222222222222'
/** Ein Nutzerwert, der nie im SQL-Text stehen darf. */
const GIFT = "x9Q');drop table users;--"

/** Für jedes Feld jede Bedienung, mit Nutzerwerten, die auffallen. */
function alleFilter(def: SqlListe): { feld: string; f: FeldFilter }[] {
  const liste: { feld: string; f: FeldFilter }[] = []
  for (const feld of def.felder) {
    const k = feld.schluessel
    switch (feld.typ) {
      case 'auswahl': {
        const werte = [...(feld.optionen ?? []).map((o) => o.wert), '-', UUID_A, 'CH', 'ich', GIFT]
        liste.push({ feld: k, f: { typ: 'auswahl', werte } })
        break
      }
      case 'janein':
        liste.push({ feld: k, f: { typ: 'janein', wert: true } }, { feld: k, f: { typ: 'janein', wert: false } })
        break
      case 'zahl':
      case 'gewicht':
        liste.push(
          { feld: k, f: { typ: 'bereich', ab: 731.5, bis: null } },
          { feld: k, f: { typ: 'bereich', ab: null, bis: 7319 } },
          { feld: k, f: { typ: 'bereich', ab: 2, bis: 3 } },
        )
        break
      case 'datum':
        for (const s of DATUM_SCHNELL) liste.push({ feld: k, f: { typ: 'datum', schnell: s.wert, ab: null, bis: null } })
        liste.push(
          { feld: k, f: { typ: 'datum', schnell: null, ab: '2026-03-29', bis: '2026-10-25' } },
          { feld: k, f: { typ: 'datum', schnell: null, ab: '2026-03-29', bis: null } },
          { feld: k, f: { typ: 'datum', schnell: null, ab: null, bis: '2026-10-25' } },
        )
        break
      case 'text':
        for (const o of TEXT_OPS) liste.push({ feld: k, f: { typ: 'text', op: o.op, text: `${GIFT}%_\\` } })
        break
      case 'produkt':
        liste.push(
          { feld: k, f: { typ: 'produkt', artikel: [UUID_A], varianten: [UUID_B], nur: false } },
          { feld: k, f: { typ: 'produkt', artikel: [UUID_A], varianten: [], nur: true } },
        )
        break
    }
  }
  return liste
}

const flach = (werte: unknown[]): string =>
  JSON.stringify(werte, (_k, v) => (typeof v === 'number' ? String(v) : v))

describe('SQL-Baustein: Nutzerwerte nur als Parameter', () => {
  for (const def of SQL_LISTEN) {
    test(`${def.id}: jedes Feld × jede Bedienung — kein Nutzerwert im SQL-Text`, () => {
      for (const { feld, f } of alleFilter(def)) {
        const zustand: FilterZustand = { q: `${GIFT} müller`, filter: { [feld]: f }, sort: null }
        const sql = bedingungen(tag, def, zustand, { kontext: { benutzer: GIFT } })
        assert.ok(!sql.text.includes('x9Q'), `${def.id}.${feld}: Nutzerwert im SQL-Text\n${sql.text}`)
        assert.ok(!sql.text.includes('731') && !sql.text.includes('2026-'), `${def.id}.${feld}: Zahl/Datum im SQL-Text`)
        assert.ok(!sql.text.includes(UUID_A), `${def.id}.${feld}: ID im SQL-Text`)
        // Die Schnellsuche kommt als Parameter an, LIKE-Zeichen wörtlich.
        assert.match(flach(sql.werte), /%x9q'\);drop%/)
        if (f.typ === 'text' && f.op !== 'leer' && f.op !== 'gesetzt') {
          assert.ok(flach(sql.werte).includes('x9q'), `${def.id}.${feld}: Textwert fehlt in den Parametern`)
          // „ist genau" vergleicht mit =, dort bleibt der Text, wie er ist.
          if (f.op !== 'genau') assert.ok(flach(sql.werte).includes('\\\\%\\\\_\\\\\\\\'), `${def.id}.${feld}: % _ \\ nicht maskiert`)
        }
        if (f.typ === 'bereich') assert.ok(sql.werte.includes(f.ab ?? f.bis), `${def.id}.${feld}: Zahl fehlt in den Parametern`)
        for (const z of [zaehlAbfrage(tag, def, zustand, feld), produktZaehlAbfrage(tag, def, zustand, feld)]) {
          if (z) assert.ok(!z.text.includes('x9Q') && !z.text.includes(UUID_A), `${def.id}.${feld}: Zähler mit Nutzerwert`)
        }
      }
    })

    test(`${def.id}: Sortierung nur über feste Fragmente, ID als Stabilisator`, () => {
      for (const s of def.sortierungen) {
        for (const absteigend of [false, true]) {
          const o = ordnung(tag, def, { q: '', filter: {}, sort: { schluessel: s.schluessel, absteigend } })
          assert.deepEqual(o.werte.filter((w) => typeof w === 'string'), [], `${def.id}: sort=${s.schluessel} ohne Textparameter`)
          assert.match(o.text, absteigend ? /desc nulls last/ : /asc nulls last/)
          assert.ok(o.text.trim().endsWith(def.idSpalte(tag).text), `${def.id}: ID zuletzt`)
        }
      }
      // Unbekannte Sortierung: nur die Standardreihenfolge.
      const roh = ordnung(tag, def, { q: '', filter: {}, sort: { schluessel: `x; ${GIFT}`, absteigend: true } })
      assert.equal(roh.text, ordnung(tag, def, { q: '', filter: {}, sort: null }).text)
    })
  }

  test('Prüfung vor der Datenbank: Unsinn fällt weg', () => {
    const z = zustandPruefen(TESTLISTE, {
      q: 'x'.repeat(500),
      filter: {
        status: { typ: 'auswahl', werte: ['offen', 'erfunden', GIFT] },
        wer: { typ: 'auswahl', werte: ['keine-uuid', UUID_A.toUpperCase()] },
        produkt: { typ: 'produkt', artikel: ['t:1', UUID_A], varianten: [GIFT], nur: true },
        menge: { typ: 'bereich', ab: Number.NaN, bis: Number.POSITIVE_INFINITY },
        termin: { typ: 'datum', schnell: null, ab: '2026-02-30', bis: '2026-12-01' },
        auftrag: { typ: 'text', op: 'enthaelt', text: 'y'.repeat(300) },
        sku: { typ: 'text', op: 'wie' as never, text: 'a' },
        eilig: { typ: 'bereich', ab: 1, bis: 2 },
      },
      sort: { schluessel: 'preis', absteigend: true },
    })
    assert.equal(z.q.length, 200)
    assert.deepEqual(z.filter.status, { typ: 'auswahl', werte: ['offen'] })
    assert.deepEqual(z.filter.wer, { typ: 'auswahl', werte: [UUID_A] })
    assert.deepEqual(z.filter.produkt, { typ: 'produkt', artikel: [UUID_A], varianten: [], nur: false }, '„nur" gibt es hier nicht')
    assert.equal(z.filter.menge, undefined, 'NaN/Unendlich fallen weg')
    assert.deepEqual(z.filter.termin, { typ: 'datum', schnell: null, ab: null, bis: '2026-12-01' })
    assert.equal((z.filter.auftrag as { text: string }).text.length, 100)
    assert.equal(z.filter.sku, undefined)
    assert.equal(z.filter.eilig, undefined, 'falscher Filtertyp')
    const nur = zustandPruefen(TESTLISTE, { q: '', filter: { inhalt: { typ: 'produkt', artikel: [UUID_A], varianten: [], nur: true } }, sort: null })
    assert.equal((nur.filter.inhalt as { nur: boolean }).nur, true, '„nur" dort, wo die Liste es kennt')
    assert.equal(z.sort, null)
  })

  test('LIKE-Platzhalter wörtlich wie auswahl-suche.ts', () => {
    assert.equal(likeWoertlich('50%_a\\b'), '50\\%\\_a\\\\b')
  })

  test('Wächter: kein .unsafe unter src/modules/listen', () => {
    const wurzel = new URL('../src/modules/listen/', import.meta.url).pathname
    for (const name of readdirSync(wurzel)) {
      const text = readFileSync(join(wurzel, name), 'utf8')
      assert.doesNotMatch(text, /\.unsafe\s*\(|\bunsafe\s*\(/, `${name}: kein .unsafe — Nutzerwerte nur als Parameter`)
    }
  })

  test('Haken-Optionen aus den Zählzeilen: feste zuerst, „ich" zählt den eigenen Namen', () => {
    const sammler = TESTLISTE.felder.find((f) => f.schluessel === 'wer')
    assert.ok(sammler && sammler.typ === 'auswahl')
    const o = optionenAusZaehlung(
      sammler,
      [
        { wert: '-', label: null, anzahl: 5 },
        { wert: 'anna', label: null, anzahl: 2 },
        { wert: 'bert', label: null, anzahl: 3 },
      ],
      ['carl'],
      { benutzer: 'anna' },
    )
    assert.deepEqual(o.map((x) => [x.wert, x.anzahl]), [['ich', 2], ['-', 5], ['bert', 3], ['anna', 2], ['carl', 0]])
    assert.equal(o[1].label, 'niemand')
  })
})

describe('Datum: Schnellwahl und von–bis', () => {
  test('Adresse: Schnellwahl, von–bis, ein Tag; Unsinn wird Hinweis', () => {
    const D = TESTLISTE
    assert.deepEqual(leseAdresse(D, 'termin=woche').zustand.filter.termin, { typ: 'datum', schnell: 'woche', ab: null, bis: null })
    assert.deepEqual(leseAdresse(D, 'termin.ab=2026-12-01&termin.bis=2026-12-06').zustand.filter.termin, {
      typ: 'datum',
      schnell: null,
      ab: '2026-12-01',
      bis: '2026-12-06',
    })
    assert.deepEqual(leseAdresse(D, 'termin=2026-12-01').zustand.filter.termin, { typ: 'datum', schnell: null, ab: '2026-12-01', bis: '2026-12-01' })
    for (const a of ['termin=morgen', 'termin.ab=2026-02-30', 'termin.ab=heute', 'termin.um=2026-01-01', 'termin=01.12.2026']) {
      const g = leseAdresse(D, a)
      assert.equal(g.ignoriert.length, 1, a)
      assert.deepEqual(g.zustand.filter, {}, a)
    }
    for (const a of ['termin=heute', 'termin.ab=2026-12-01', 'termin.ab=2026-12-01&termin.bis=2026-12-06', 'termin=vormonat']) {
      assert.equal(schreibeAdresse(schemaVon(D), leseAdresse(D, a).zustand), a, 'kanonisch')
    }
  })

  test('Tage der Schnellwahl (Woche Montag bis Sonntag), deutsche Tagesgrenze', () => {
    // 2026-12-06 ist ein Sonntag.
    assert.deepEqual(schnellTage('heute', '2026-12-06'), { ab: '2026-12-06', bis: '2026-12-06' })
    assert.deepEqual(schnellTage('gestern', '2026-12-06'), { ab: '2026-12-05', bis: '2026-12-05' })
    assert.deepEqual(schnellTage('woche', '2026-12-06'), { ab: '2026-11-30', bis: '2026-12-06' })
    assert.deepEqual(schnellTage('woche', '2026-11-30'), { ab: '2026-11-30', bis: '2026-12-06' })
    assert.deepEqual(schnellTage('7tage', '2026-12-06'), { ab: '2026-11-30', bis: '2026-12-06' })
    assert.deepEqual(schnellTage('monat', '2026-02-10'), { ab: '2026-02-01', bis: '2026-02-28' })
    assert.deepEqual(schnellTage('vormonat', '2026-01-15'), { ab: '2025-12-01', bis: '2025-12-31' })
    // 23:30 UTC am 31.3. ist in Berlin schon der 1.4. (Sommerzeit).
    assert.equal(berlinTag('2026-03-31T23:30:00Z'), '2026-04-01')
    assert.equal(berlinTag('2026-12-31T22:59:00Z'), '2026-12-31')
  })

  test('Chips: Schnellwahl als Wort, Zeitraum deutsch', () => {
    const D = TESTLISTE
    const c = (a: string) => chips(D, leseAdresse(D, a).zustand)[0]?.wert
    assert.equal(c('termin=7tage'), 'letzte 7 Tage')
    assert.equal(c('termin.ab=2026-12-01&termin.bis=2026-12-06'), '1.12.2026 – 6.12.2026')
    assert.equal(c('termin.bis=2026-12-06'), 'bis 6.12.2026')
  })
})

describe('SQL-Baustein: Unsinn wirft nie', () => {
  test('Zufallsadressen: Lesen und SQL-Bau werfen nie', () => {
    const zeichen = 'aZ09.,:-_%#&=?tv ÄöüßCH\'";'
    let s = 7
    const zufall = (n: number) => {
      let r = ''
      for (let i = 0; i < n; i++) {
        s = (s * 1103515245 + 12345) & 0x7fffffff
        r += zeichen[s % zeichen.length]
      }
      return r
    }
    for (const def of SQL_LISTEN) {
      const schluessel = [...def.felder.map((f) => f.schluessel), 'q', 'sort', 'status', 'material', zufall(3)]
      for (let i = 0; i < 1000; i++) {
        const params: [string, string][] = []
        for (let j = 0; j < 4; j++) {
          const k = schluessel[(s >> 3) % schluessel.length]
          const endung = ['', '.ab', '.bis', '.nur', '.leer', '.beginnt', `.${zufall(2)}`][(s >> 5) % 7]
          params.push([k + endung, zufall(1 + (s % 20))])
        }
        const g = leseAdresse(def, params)
        assert.doesNotThrow(() => bedingungen(tag, def, g.zustand))
        assert.doesNotThrow(() => ordnung(tag, def, g.zustand))
        const a = schreibeAdresse(schemaVon(def), g.zustand)
        assert.equal(schreibeAdresse(schemaVon(def), leseAdresse(def, a).zustand), a)
      }
    }
  })
})

describe('Fertigung: alte Adressen behalten ihre Bedeutung', () => {
  const D = FERTIGUNG_AUFTRAEGE
  const FAELLE: [string, Record<string, FeldFilter>][] = [
    ['status=confirmed', { status: { typ: 'auswahl', werte: ['confirmed'] } }],
    ['status=ueberfaellig', { ueberfaellig: { typ: 'janein', wert: true } }],
    ['material=bereit', { startbar: { typ: 'janein', wert: true } }],
    [`produkt=${UUID_A}`, { produkt: { typ: 'produkt', artikel: [], varianten: [UUID_A], nur: false } }],
    [`auftrag=${UUID_B}`, { verkauf: { typ: 'auswahl', werte: [UUID_B] } }],
    ['produkt=&status=done', { status: { typ: 'auswahl', werte: ['done'] } }],
    [`status=progress&produkt=${UUID_A}&material=bereit&auftrag=${UUID_B}&seite=2&pro=100`, {
      status: { typ: 'auswahl', werte: ['progress'] },
      produkt: { typ: 'produkt', artikel: [], varianten: [UUID_A], nur: false },
      startbar: { typ: 'janein', wert: true },
      verkauf: { typ: 'auswahl', werte: [UUID_B] },
    }],
    ['seite=3', {}],
  ]
  for (const [adresse, erwartet] of FAELLE) {
    test(`„${adresse}"`, () => {
      const g = leseAdresse(D, adresse)
      assert.deepEqual(g.ignoriert, [])
      assert.deepEqual(g.zustand.filter, erwartet)
    })
  }

  test('früher ein Fehler 500, heute ein Hinweis', () => {
    for (const a of ['status=erfunden', 'auftrag=S0081', 'produkt=keine-uuid', 'produkt.nur=t:' + UUID_A]) {
      const g = leseAdresse(D, a)
      // auftrag=S0081 ist jetzt ein Textfilter (Auftragsnummer enthält) — kein Hinweis.
      if (a.startsWith('auftrag=')) assert.deepEqual(g.zustand.filter.auftrag, { typ: 'text', op: 'enthaelt', text: 'S0081' })
      else assert.equal(g.ignoriert.length, 1, a)
    }
  })
})

describe('Mehrere Werte je Zeile (Tags, Rollen): Haken über exists, „ohne" = kein Wert', () => {
  test('Bedingung und Zähler', () => {
    const z: FilterZustand = { q: '', filter: { tag: { typ: 'auswahl', werte: [UUID_A] } }, sort: null }
    const b = bedingungen(tag, TESTLISTE, z)
    assert.match(b.text, /exists \(select 1 from \(select tl\.tag_id/)
    assert.doesNotMatch(b.text, /not exists/)
    const ohne = bedingungen(tag, TESTLISTE, { ...z, filter: { tag: { typ: 'auswahl', werte: [UUID_A, '-'] } } })
    assert.match(ohne.text, / or not exists \(select 1 from \(select tl\.tag_id/)
    const zaehler = zaehlAbfrage(tag, TESTLISTE, OHNE_FILTER_SQL, 'tag')!
    assert.match(zaehler.text, /cross join lateral/)
    assert.match(zaehler.text, /count\(distinct b\.id\)/, 'eine Zeile je Wert einmal')
    assert.match(zaehler.text, /union all\s+select '-'/)
  })
})

const OHNE_FILTER_SQL: FilterZustand = { q: '', filter: {}, sort: null }

describe('Verkauf: alte Adressen behalten ihre Bedeutung', () => {
  const D = VERKAUF_AUFTRAEGE
  const FAELLE: [string, Record<string, FeldFilter>, string][] = [
    ['status=draft', { status: { typ: 'auswahl', werte: ['draft'] } }, ''],
    ['status=sale&q=Müller', { status: { typ: 'auswahl', werte: ['sale'] } }, 'Müller'],
    ['status=cancel&seite=2&pro=100', { status: { typ: 'auswahl', werte: ['cancel'] } }, ''],
    ['q=S0081', {}, 'S0081'],
    ['seite=3', {}, ''],
  ]
  for (const [adresse, erwartet, q] of FAELLE) {
    test(`„${adresse}"`, () => {
      const g = leseAdresse(D, adresse)
      assert.deepEqual(g.ignoriert, [])
      assert.deepEqual(g.zustand.filter, erwartet)
      assert.equal(g.zustand.q, q)
    })
  }

  test('früher ein Fehler 500 (Enum-Cast), heute ein Hinweis', () => {
    const g = leseAdresse(D, 'status=erfunden')
    assert.equal(g.ignoriert.length, 1)
    assert.deepEqual(g.zustand.filter, {})
  })

  test('Schnellsuche: % und _ wörtlich, wortweise', () => {
    const b = bedingungen(tag, D, { q: '50% s_1', filter: {}, sort: null })
    assert.ok(b.werte.includes('%50\\%%') && b.werte.includes('%s\\_1%'), JSON.stringify(b.werte))
  })
})

describe('Transfers: alte Adressen behalten ihre Bedeutung', () => {
  const D = LAGER_TRANSFERS
  const FAELLE: [string, Record<string, FeldFilter>][] = [
    ['art=receipt', { art: { typ: 'auswahl', werte: ['receipt'] } }],
    ['ueberfaellig=1', { ueberfaellig: { typ: 'janein', wert: true } }],
    [`auftrag=${UUID_B}`, { verkauf: { typ: 'auswahl', werte: [UUID_B] } }],
    [`auftrag=${UUID_B}&offen=0`, { verkauf: { typ: 'auswahl', werte: [UUID_B] } }],
    ['art=delivery&offen=0&ueberfaellig=1&seite=2', { art: { typ: 'auswahl', werte: ['delivery'] }, ueberfaellig: { typ: 'janein', wert: true } }],
    ['offen=0', {}],
  ]
  for (const [adresse, erwartet] of FAELLE) {
    test(`„${adresse}"`, () => {
      const g = leseAdresse(D, adresse)
      assert.deepEqual(g.ignoriert, [])
      assert.deepEqual(g.zustand.filter, erwartet)
    })
  }

  test('„nur offene" ist die Grundmenge: ohne offen=0 offen, mit offen=0 alles — nur feste Fragmente', () => {
    const offen = bedingungen(tag, D, OHNE_FILTER_SQL)
    assert.match(offen.text, /p\.state not in \('done', 'cancel'\)/)
    const alle = bedingungen(tag, D, OHNE_FILTER_SQL, { kontext: { umschalter: { offen: '0' } } })
    assert.doesNotMatch(alle.text, /p\.state not in/)
    const unsinn = bedingungen(tag, D, OHNE_FILTER_SQL, { kontext: { umschalter: { offen: GIFT } } })
    assert.equal(unsinn.text, offen.text, 'Unsinn = Vorgabe, nie im SQL')
    assert.ok(!flach(unsinn.werte).includes('x9Q'))
  })

  test('früher ein Fehler 500 (Enum-Cast), heute ein Hinweis; auftrag ohne ID ist ein Textfilter', () => {
    assert.equal(leseAdresse(D, 'art=erfunden').ignoriert.length, 1)
    assert.deepEqual(leseAdresse(D, 'auftrag=S0081').zustand.filter.auftrag, { typ: 'text', op: 'enthaelt', text: 'S0081' })
  })
})

describe('Bestand: alte Adressen behalten ihre Bedeutung', () => {
  const D = LAGER_BESTAND
  test('filter=unterdeckung → Unterdeckung = ja; q bleibt die Schnellsuche', () => {
    const g = leseAdresse(D, 'filter=unterdeckung&q=black case&seite=2&pro=100')
    assert.deepEqual(g.ignoriert, [])
    assert.deepEqual(g.zustand.filter, { unterdeckung: { typ: 'janein', wert: true } })
    assert.equal(g.zustand.q, 'black case')
  })
  test('andere filter=… waren schon immer wirkungslos — jetzt ein sichtbarer Hinweis', () => {
    const g = leseAdresse(D, 'filter=sonstwas')
    assert.equal(g.ignoriert.length, 1)
    assert.deepEqual(g.zustand.filter, {})
  })
  test('teure Felder (eine SQL-Funktion je Zeile) sind nie Haken', () => {
    for (const f of D.felder) {
      if (f.typ !== 'auswahl') continue
      const z = zaehlAbfrage(tag, D, OHNE_FILTER_SQL, f.schluessel)!
      assert.doesNotMatch(z.text, /forecasted_qty|on_hand_qty|free_to_use|incoming_qty|outgoing_qty/, f.schluessel)
    }
  })
})

describe('Produkte: alte Adressen behalten ihre Bedeutung', () => {
  const D = PRODUKTE
  test('q bleibt die Schnellsuche, archiv=1 ist ein Umschalter (kein Feld)', () => {
    const g = leseAdresse(D, 'q=native&archiv=1&seite=2&pro=100')
    assert.deepEqual(g.ignoriert, [])
    assert.deepEqual(g.zustand.filter, {})
    assert.equal(g.zustand.q, 'native')
    assert.match(bedingungen(tag, D, OHNE_FILTER_SQL).text, /\(pt\.active\)/)
    assert.match(bedingungen(tag, D, OHNE_FILTER_SQL, { kontext: { umschalter: { archiv: '1' } } }).text, /\(not pt\.active\)/)
  })
  test('Preis ist ein Betrag: nur mit dem Recht „kosten"', () => {
    assert.equal(D.felder.find((f) => f.schluessel === 'preis')?.recht, 'kosten')
    assert.equal(D.sortierungen.find((s) => s.schluessel === 'preis')?.recht, 'kosten')
  })
})

describe('Kontakte: alte Adressen behalten ihre Bedeutung', () => {
  const D = KONTAKTE
  const FAELLE: [string, Record<string, FeldFilter>][] = [
    ['art=kunden', { rolle: { typ: 'auswahl', werte: ['kunde'] } }],
    ['art=lieferanten&q=gmbh&seite=2', { rolle: { typ: 'auswahl', werte: ['lieferant'] } }],
    ['adressen=1', {}],
  ]
  for (const [adresse, erwartet] of FAELLE) {
    test(`„${adresse}"`, () => {
      const g = leseAdresse(D, adresse)
      assert.deepEqual(g.ignoriert, [])
      assert.deepEqual(g.zustand.filter, erwartet)
    })
  }
  test('art mit Unsinn (auch Namen aus dem Objekt-Prototyp) wird Hinweis', () => {
    for (const a of ['art=constructor', 'art=toString', 'art=xyz']) assert.equal(leseAdresse(D, a).ignoriert.length, 1, a)
  })
  test('Grundmenge ohne Unterkontakte, „Alle inkl. Adressen" = alle aktiven', () => {
    assert.match(bedingungen(tag, D, OHNE_FILTER_SQL).text, /p\.parent_id is null/)
    assert.doesNotMatch(bedingungen(tag, D, OHNE_FILTER_SQL, { kontext: { umschalter: { adressen: '1' } } }).text, /parent_id/)
  })
})
