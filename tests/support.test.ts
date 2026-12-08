/**
 * Support, Phase 2 (Entscheidungslog 2026-12-08, Migration 0162): reine Logik
 * des Help-Scout-Abgleichs und die statischen Wächter der VERSANDSPERRE. Im
 * Trockenlauf darf KRNL nichts an Kunden senden — diese Datei macht die
 * Suite rot, sobald jemand einen Sendeweg in das Support-Modul baut.
 * Der Lauf gegen die Datenbank steht in tests/prozesse/support-abgleich.test.ts.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import {
  beitragRichtung,
  belegnummernIm,
  hsZeit,
  nachrichtAus,
  ticketAus,
  ticketStatus,
  wartezeitMs,
} from '../src/modules/support/logik.ts'
import { SUPPORT } from '../src/modules/prozesse/registry/support.ts'
import { ANBINDUNGEN, anbindungsStand } from '../src/modules/einstellungen/umgebung.ts'

const WURZEL = new URL('..', import.meta.url).pathname
const lies = (rel: string) => readFileSync(WURZEL + rel, 'utf8')
/** Quelltext ohne Kommentare — die Wächter prüfen Code, nicht Erklärungen. */
const code = (rel: string) => lies(rel).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('Support: Logik des Abgleichs', () => {
  test('Help-Scout-Status wird gespiegelt, Unbekanntes bleibt sichtbar', () => {
    assert.equal(ticketStatus('active'), 'offen')
    assert.equal(ticketStatus('pending'), 'wartend')
    assert.equal(ticketStatus('closed'), 'geschlossen')
    assert.equal(ticketStatus('spam'), 'spam')
    assert.equal(ticketStatus('etwas-neues'), 'offen')
  })

  test('Beiträge: Kunde, Team, Notiz — Systemzeilen und Unveröffentlichtes bleiben draußen', () => {
    assert.equal(beitragRichtung({ type: 'customer', state: 'published' }), 'kunde')
    assert.equal(beitragRichtung({ type: 'message', state: 'published' }), 'team')
    assert.equal(beitragRichtung({ type: 'note', state: 'published' }), 'notiz')
    assert.equal(beitragRichtung({ type: 'lineitem', state: 'published' }), null)
    assert.equal(beitragRichtung({ type: 'message', state: 'draft' }), null)
    assert.equal(beitragRichtung({ type: 'message', state: 'hidden' }), null)
    assert.equal(beitragRichtung({ type: 'chat', state: 'published', createdBy: { type: 'customer' } }), 'kunde')
    assert.equal(beitragRichtung({ type: 'chat', state: 'published', createdBy: { type: 'user' } }), 'team')
  })

  test('Nachricht: HTML wird Text, Absender klein geschrieben, Anhänge nur als Metadaten', () => {
    const n = nachrichtAus({
      id: 7,
      type: 'customer',
      state: 'published',
      createdAt: '2026-12-01T08:00:00Z',
      body: '<p>Hallo,</p><p>Taste &amp; Kabel defekt</p>',
      customer: { first: 'Max', last: 'Muster', email: ' Max@Beispiel.DE ' },
      _embedded: { attachments: [{ filename: 'foto.jpg', mimeType: 'image/jpeg', size: 1234 }] },
    })
    assert.ok(n)
    assert.equal(n.extern_id, '7')
    assert.equal(n.von, 'max@beispiel.de')
    assert.equal(n.von_name, 'Max Muster')
    assert.equal(n.text, 'Hallo,\nTaste & Kabel defekt')
    assert.deepEqual(n.anhaenge, [{ dateiname: 'foto.jpg', mime: 'image/jpeg', groesse: 1234 }])
    assert.equal(nachrichtAus({ id: 8, type: 'lineitem' }), null)
  })

  test('Ticket: Nummer, Link, Kunde und Schlagworte aus der Unterhaltung', () => {
    const t = ticketAus({
      id: 10,
      number: 12,
      status: 'closed',
      subject: ' Hilfe ',
      createdAt: '2026-03-15T22:46:22Z',
      closedAt: '2026-03-16T14:07:23Z',
      primaryCustomer: { first: 'Rob', last: 'R', email: 'ROB@acme.com' },
      tags: [{ tag: 'vip' }],
      _links: { web: { href: 'https://secure.helpscout.net/conversation/10/12' } },
    })
    assert.equal(t.extern_id, '10')
    assert.equal(t.extern_nummer, '12')
    assert.equal(t.status, 'geschlossen')
    assert.equal(t.betreff, 'Hilfe')
    assert.equal(t.kunde_email, 'rob@acme.com')
    assert.deepEqual(t.schlagworte, ['vip'])
    assert.equal(t.geschlossen_am?.toISOString(), '2026-03-16T14:07:23.000Z')
  })

  test('Bestellnummern im Text werden erkannt, nichts wird geraten', () => {
    assert.deepEqual(belegnummernIm('Bestellung #4711 und S00042, Tel. 0151 234567'), ['#4711', 'S00042'])
    assert.deepEqual(belegnummernIm('keine Nummer hier, nur #12'), [])
  })

  test('Drosselung: Wartezeit aus dem Kopf, gedeckelt; Zeitformat ohne Millisekunden', () => {
    assert.equal(wartezeitMs('3'), 3000)
    assert.equal(wartezeitMs('600'), 15_000)
    assert.equal(wartezeitMs(null), 1000)
    assert.equal(hsZeit(new Date('2026-12-08T09:30:00.123Z')), '2026-12-08T09:30:00Z')
  })

  test('Anbindung: ohne App-ID und Secret unvollständig, die Postfach-Nummer ist freiwillig', () => {
    const a = ANBINDUNGEN.find((x) => x.schluessel === 'helpscout')
    assert.ok(a)
    assert.deepEqual(anbindungsStand(a, {}).fehlend, ['HELPSCOUT_APP_ID', 'HELPSCOUT_APP_SECRET'])
    assert.equal(anbindungsStand(a, { HELPSCOUT_APP_ID: 'a', HELPSCOUT_APP_SECRET: 'b' }).vollstaendig, true)
    assert.equal(anbindungsStand(a, { HELPSCOUT_FAKE: '1' }).vollstaendig, true)
  })
})

describe('Support: Versandsperre (Wächter)', () => {
  const MODUL = 'src/modules/support/'
  const dateien = [
    ...readdirSync(WURZEL + MODUL).map((d) => MODUL + d),
    'src/modules/prozesse/registry/support.ts',
    'src/modules/prozesse/registry/support-ausfuehren.ts',
    'src/app/(erp)/support/actions.ts',
    'src/app/(erp)/support/page.tsx',
    'src/app/(erp)/support/[id]/page.tsx',
  ]

  test('Schicht 1: das Support-Modul importiert keinen Sendeweg', () => {
    const VERBOTEN = [
      /integrationen\/mail['"]/, // sendMail (Resend)
      /\bsendMail\b/,
      /einkauf\/mail-senden/, // Gmail-Senden des Einkaufs
      /google\/gmail['".]/, // Gmail-API
      /\bentwurfSenden\b/,
      /integrationen\/telegram/,
      /\bresend\b/i,
    ]
    const treffer: string[] = []
    for (const d of dateien) {
      const text = code(d)
      for (const muster of VERBOTEN) if (muster.test(text)) treffer.push(`${d}: ${muster}`)
    }
    assert.deepEqual(treffer, [], `Sendeweg im Support-Modul — im Trockenlauf verboten:\n${treffer.join('\n')}`)
  })

  test('Schicht 2: Help Scout wird nur gelesen — ein einziger POST, und der holt das Token', () => {
    const SCHREIBEND = /\b(POST|PUT|PATCH|DELETE)\b/
    for (const d of dateien) {
      if (d.endsWith('helpscout-token.ts')) continue
      assert.doesNotMatch(code(d), SCHREIBEND, `${d}: schreibender HTTP-Aufruf`)
      assert.doesNotMatch(code(d), /method\s*:/, `${d}: fetch mit eigener Methode`)
    }
    const token = code(MODUL + 'helpscout-token.ts')
    assert.equal((token.match(/\bfetch\(/g) ?? []).length, 1, 'genau ein Aufruf in helpscout-token.ts')
    assert.equal((token.match(new RegExp(SCHREIBEND.source, "g")) ?? []).length, 1)
    assert.match(token, /fetch\(TOKEN_ADRESSE,/, 'der POST geht an die feste Token-Adresse')
    assert.match(token, /const TOKEN_ADRESSE = `\$\{HELPSCOUT_BASIS\}\/oauth2\/token`/)
    // Der Lese-Client nimmt keinen HTTP-Verb entgegen.
    assert.match(code(MODUL + 'helpscout.ts'), /async function hsLesen<T>\(pfad: string, parameter: Parameter = \{\}\)/)
  })

  test('Schicht 4: keine Aktion sendet, gibt frei oder schaltet den Trockenlauf ab', () => {
    const namen = Object.keys(SUPPORT)
    assert.deepEqual(namen.sort(), [
      'integrationen.support_abgleichen',
      'integrationen.support_historie_starten',
      'integrationen.support_postfach_waehlen',
      'support.kunde_zuordnen',
      'support.zuordnung_loesen',
    ])
    for (const n of namen) assert.doesNotMatch(n, /send|freigeb|antwort|trockenlauf|kopier/i, n)
  })

  test('Oberfläche: fester Hinweis auf beiden Seiten, kein Senden- und kein Kopieren-Knopf', () => {
    for (const d of ['src/app/(erp)/support/page.tsx', 'src/app/(erp)/support/[id]/page.tsx']) {
      const text = code(d)
      assert.match(text, /<Trockenlauf \/>/, `${d}: Hinweis „Trockenlauf" fehlt`)
      assert.match(text, /requireArea\('support'\)/, `${d}: prüft die Befugnis nicht`)
      assert.doesNotMatch(text, /clipboard|Kopieren|Senden</i, d)
    }
  })
})
