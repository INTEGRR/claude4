/**
 * Schnellsuche der übrigen Listen (Schritt 5, Entscheidungslog 2026-12-06):
 * Wächter, dass diese Listen die gemeinsame Suchfunktion `textPasst`
 * (src/modules/shared/schnellsuche.ts — wortweise, Platzhalter wörtlich)
 * nutzen und keine handgebaute `ilike ${'%' + …}`-Suche mehr haben; Listen
 * ohne bisherige Suche zeigen das gemeinsame Suchfeld (GET, `q`; auf
 * /versand gehört `q` Versandbereit, die Sendungen suchen mit `sq`).
 * Gegen eine echte Datenbank: tests/prozesse/filterleiste-listen.test.ts.
 */
import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { suchMuster } from '../src/modules/shared/auswahl-suche.ts'

const WURZEL = new URL('..', import.meta.url).pathname
const seite = (pfad: string) => join(WURZEL, 'src/app/(erp)', pfad, 'page.tsx')

/** Liste → Datei mit der Abfrage, Datei mit dem Suchfeld, Parameter; `neu` = Suchfeld kam mit Schritt 5. */
const LISTEN: { liste: string; abfrage: string; feld: string; param: string; neu: boolean }[] = [
  { liste: '/versand (Sendungen)', abfrage: seite('versand'), feld: seite('versand'), param: 'sq', neu: true },
  { liste: '/versand/retouren', abfrage: seite('versand/retouren'), feld: seite('versand/retouren'), param: 'q', neu: true },
  { liste: '/verkauf/rechnungen', abfrage: seite('verkauf/rechnungen'), feld: seite('verkauf/rechnungen'), param: 'q', neu: true },
  { liste: '/einkauf', abfrage: seite('einkauf'), feld: seite('einkauf'), param: 'q', neu: true },
  { liste: '/einkauf/sendungen', abfrage: seite('einkauf/sendungen'), feld: seite('einkauf/sendungen'), param: 'q', neu: true },
  { liste: '/einkauf/rechnungen', abfrage: seite('einkauf/rechnungen'), feld: seite('einkauf/rechnungen'), param: 'q', neu: true },
  { liste: '/einkauf/projekte', abfrage: seite('einkauf/projekte'), feld: seite('einkauf/projekte'), param: 'q', neu: true },
  { liste: '/einkauf/lieferanten', abfrage: seite('einkauf/lieferanten'), feld: seite('einkauf/lieferanten'), param: 'q', neu: false },
  { liste: '/reparatur', abfrage: seite('reparatur'), feld: seite('reparatur'), param: 'q', neu: true },
  { liste: '/lager/lose', abfrage: seite('lager/lose'), feld: seite('lager/lose'), param: 'q', neu: false },
  { liste: '/lager/inventur', abfrage: seite('lager/inventur'), feld: seite('lager/inventur'), param: 'q', neu: true },
  {
    liste: '/produkte/zuordnung',
    abfrage: join(WURZEL, 'src/modules/integrationen/zuordnung.ts'),
    feld: seite('produkte/zuordnung'),
    param: 'q',
    neu: false,
  },
  { liste: '/aufgaben', abfrage: join(WURZEL, 'src/modules/aufgaben/liste.ts'), feld: seite('aufgaben'), param: 'q', neu: true },
  { liste: '/tickets', abfrage: seite('tickets'), feld: seite('tickets'), param: 'q', neu: true },
]

describe('Schnellsuche: Wächter', () => {
  for (const l of LISTEN) {
    test(`${l.liste}: gemeinsame Suchfunktion, keine handgebaute ILIKE-Suche`, () => {
      const text = readFileSync(l.abfrage, 'utf8')
      assert.match(text, /from '@\/modules\/shared\/schnellsuche'/, 'importiert die gemeinsame Suchfunktion')
      assert.match(text, /\btextPasst\(/, 'nutzt textPasst')
      assert.doesNotMatch(text, /ilike\s*\$\{/i, 'kein ilike mit eingesetztem Muster')
      assert.doesNotMatch(text, /['"`]%['"`]\s*\+|`%\$\{/, "kein handgebautes '%' + … bzw. `%${…}`")
    })
    test(`${l.liste}: Suchfeld mit Parameter „${l.param}"`, () => {
      const text = readFileSync(l.feld, 'utf8')
      if (l.neu) {
        assert.match(text, /<Schnellsuche\b/, 'das gemeinsame Suchfeld')
        if (l.param !== 'q') assert.match(text, new RegExp(`<Schnellsuche[^>]*name="${l.param}"`))
        else assert.doesNotMatch(text, /<Schnellsuche[^>]*name=/, 'Standardparameter q')
      } else {
        assert.match(text, new RegExp(`name="${l.param}"`), 'das bestehende Suchfeld bleibt')
      }
    })
  }

  test('Versandbereit kennt sq als fremden Parameter (sonst wäre die Sendungssuche dort ein Hinweis)', async () => {
    const { VERSANDBEREIT } = await import('../src/modules/versand/versandbereit-definition.ts')
    assert.ok(VERSANDBEREIT.fremdeParameter.includes('sq'))
  })

  test('Suchmuster: wortweise, klein, Platzhalter wörtlich', () => {
    assert.deepEqual(suchMuster('  Rabatt  50%_x '), ['%rabatt%', '%50\\%\\_x%'])
    assert.deepEqual(suchMuster(''), [])
  })
})
