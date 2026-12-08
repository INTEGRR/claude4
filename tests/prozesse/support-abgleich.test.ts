/**
 * Support, Phase 2 (Migration 0162) gegen die echte Datenbank und die
 * Help-Scout-Attrappe (HELPSCOUT_FAKE=1): Erstlauf stößt die Historie an,
 * die Job-Kette übernimmt alle Tickets, doppeltes Einlesen legt nichts
 * doppelt an, Beiträge werden zu Kundenmail/Teamantwort/Notiz (Systemzeilen
 * und Entwürfe bleiben draußen), die Regel ordnet nur eindeutige Adressen zu,
 * die menschliche Zuordnung schlägt die Regel, der laufende Abgleich zieht
 * Status und neue Antworten nach — und am Ende steht fest: KRNL hat nichts
 * gesendet (Versandsperre, Schicht 6).
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_support_check'
const BUERO = { name: 'buero', role: 'mitarbeiter' as const }
const SUPPORT = { name: 'lena', role: 'mitarbeiter' as const, befugnisse: ['support:zugriff'] }

let h: Harness
const ids: Record<string, string> = {}

type Fake = typeof import('../../src/modules/support/helpscout-fake.ts')
type FakeUnterhaltung = import('../../src/modules/support/helpscout-fake.ts').FakeUnterhaltung
let fake: Fake
let daten: FakeUnterhaltung[]

const kunde = (email: string, first = 'Max', last = 'Muster') => ({ id: 1, type: 'customer', first, last, email })
const team = { id: 7, type: 'user', first: 'Lena', last: 'Support', email: 'lena@anvil.example' }

function unterhaltung(id: number, email: string, betreff: string, extra: Partial<FakeUnterhaltung> = {}): FakeUnterhaltung {
  return {
    id,
    number: 1000 + id,
    threads: 1,
    status: 'active',
    subject: betreff,
    mailboxId: 1,
    createdAt: '2026-11-01T10:00:00Z',
    primaryCustomer: kunde(email),
    _links: { web: { href: `https://secure.helpscout.net/conversation/${id}/${1000 + id}` } },
    _embedded: {
      threads: [
        { id: id * 10 + 1, type: 'customer', state: 'published', createdAt: '2026-11-01T10:00:00Z', body: `<p>${betreff}</p>`, customer: kunde(email), createdBy: kunde(email) },
      ],
    },
    ...extra,
  }
}

before(async () => {
  process.env.HELPSCOUT_FAKE = '1'
  delete process.env.HELPSCOUT_POSTFACH_ID
  h = await harnessStart(DATENBANK)
  fake = await import('../../src/modules/support/helpscout-fake.ts')
})

after(async () => {
  fake?.fakeSetzen(null)
  await harnessEnde(h, DATENBANK)
})

async function abgleich() {
  return import('../../src/modules/support/abgleich.ts')
}

async function jobsAbarbeiten() {
  const { runDueJobs } = await import('../../src/modules/integrationen/jobs.ts')
  return runDueJobs(50)
}

async function ticket(externId: number) {
  const [t] = await h.sql<
    { id: string; nummer: string; status: string; partner_id: string | null; zugeordnet_durch: string | null; anzahl: number; kunde: boolean; team: boolean }[]
  >`select id, nummer, status::text, partner_id, zugeordnet_durch::text, anzahl,
           letzte_kundenmail_am is not null as kunde, letzte_teamantwort_am is not null as team
    from support_tickets where quelle = 'helpscout' and extern_id = ${String(externId)}`
  return t
}

describe('Support Phase 2: Help Scout mitlesen', () => {
  test('Vorbereitung: Kunden — eindeutig, doppelte Adresse, nur über die Lieferadresse bekannt', async () => {
    const neu = async (name: string, email: string | null) => {
      const [p] = await h.sql<{ id: string }[]>`
        insert into partners (name, is_customer, email) values (${name}, true, ${email}) returning id`
      return p.id
    }
    ids.max = await neu('Max Muster', 'Max@Beispiel.de')
    ids.doppelt1 = await neu('Familie A', 'geteilt@beispiel.de')
    ids.doppelt2 = await neu('Familie B', 'geteilt@beispiel.de')
    ids.ohneMail = await neu('Erika Ohne', null)

    daten = [
      unterhaltung(1, 'max@beispiel.de', 'Wo bleibt mein Paket?', {
        threads: 5,
        assignee: team,
        tags: [{ tag: 'lieferstatus' }],
        _embedded: {
          threads: [
            { id: 11, type: 'customer', state: 'published', createdAt: '2026-11-01T10:00:00Z', body: '<p>Wo bleibt mein Paket?</p>', customer: kunde('max@beispiel.de'), createdBy: kunde('max@beispiel.de'), _embedded: { attachments: [{ id: 5, filename: 'foto.jpg', mimeType: 'image/jpeg', size: 20191 }] } },
            { id: 12, type: 'message', state: 'published', createdAt: '2026-11-01T12:00:00Z', body: '<p>Ist unterwegs.</p>', createdBy: team, to: ['max@beispiel.de'], rating: { rating: 'great', comments: 'Danke!' } },
            { id: 13, type: 'note', state: 'published', createdAt: '2026-11-01T12:05:00Z', body: 'intern: DHL angerufen', createdBy: team },
            { id: 14, type: 'lineitem', state: 'published', createdAt: '2026-11-01T12:06:00Z' },
            { id: 15, type: 'message', state: 'draft', createdAt: '2026-11-01T12:07:00Z', body: 'Entwurf, nie gesendet', createdBy: team },
          ],
        },
      }),
      unterhaltung(2, 'fremd@nirgendwo.example', 'Taste klemmt', { status: 'closed', closedAt: '2026-11-03T09:00:00Z' }),
      unterhaltung(3, 'geteilt@beispiel.de', 'Rechnung fehlt', { status: 'pending' }),
      // Die Liste liefert die Beiträge nicht mit — KRNL holt sie einzeln.
      unterhaltung(4, 'max@beispiel.de', 'Zweite Frage', { ohneEinbettung: true }),
      unterhaltung(5, 'spam@werbung.example', 'Gewinn!!!', { status: 'spam' }),
    ]
    fake.fakeSetzen(daten)
  })

  test('Rechte: ohne Befugnis support:zugriff keine Support-Aktion, Abgleich nur für Administratoren', async () => {
    const { canAccess } = await import('../../src/modules/auth/permissions.ts')
    assert.equal(canAccess('mitarbeiter', 'support', []), false)
    assert.equal(canAccess('mitarbeiter', 'support', ['support:zugriff']), true)
    assert.equal(canAccess('verwaltung', 'support', []), true)
    await assert.rejects(aktionAusfuehrenGeprueft('integrationen.support_abgleichen', {}, SUPPORT))
  })

  test('Erstlauf: Stand gesetzt, Postfach von selbst gewählt, Historie als Job angestoßen', async () => {
    const { supportAbgleichen, supportStand } = await abgleich()
    const r = await supportAbgleichen()
    assert.equal(r.erstlauf, true)
    assert.equal(r.tickets, 0, 'der Erstlauf selbst liest keine Tickets')
    const stand = await supportStand()
    assert.ok(stand.stand, 'Stand gesetzt')
    assert.equal(stand.postfach_id, '1', 'genau ein Postfach → gewählt')
    assert.equal(stand.historie?.fertig, false)
    const [job] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from integration_jobs where kind = 'support_historie' and status = 'pending'`
    assert.equal(job.n, 1)
  })

  test('Historie: die Job-Kette übernimmt alle Tickets, Beiträge werden richtig eingeordnet', async () => {
    await jobsAbarbeiten()
    const { supportStand } = await abgleich()
    const stand = await supportStand()
    assert.equal(stand.historie?.fertig, true)
    assert.equal(stand.historie?.tickets, 5)

    const t1 = await ticket(1)
    assert.match(t1.nummer, /^SUP\/\d{5}$/)
    assert.equal(t1.status, 'offen')
    assert.equal(t1.anzahl, 3, 'Kundenmail, Teamantwort, Notiz — Systemzeile und Entwurf bleiben draußen')
    assert.ok(t1.kunde && t1.team)
    const nachrichten = await h.sql<{ richtung: string; text: string; anhaenge: { dateiname: string }[]; bewertung: string | null }[]>`
      select richtung, text, anhaenge, bewertung from support_nachrichten where ticket_id = ${t1.id} order by datum`
    assert.deepEqual(nachrichten.map((n) => n.richtung), ['kunde', 'team', 'notiz'])
    assert.equal(nachrichten[0].text, 'Wo bleibt mein Paket?', 'HTML wird zu Text')
    assert.equal(nachrichten[0].anhaenge[0].dateiname, 'foto.jpg', 'nur Metadaten der Anhänge')
    assert.equal(nachrichten[1].bewertung, 'great')

    assert.equal((await ticket(2)).status, 'geschlossen')
    assert.equal((await ticket(3)).status, 'wartend')
    assert.equal((await ticket(5)).status, 'spam')
    assert.equal((await ticket(4)).anzahl, 1, 'Beiträge einzeln nachgeholt')
    assert.ok(fake.fakeAufrufe.includes('/conversations/4/threads'))
  })

  test('Zuordnung per Regel: nur die eindeutige Adresse, Groß-/Kleinschreibung egal', async () => {
    const t1 = await ticket(1)
    assert.equal(t1.partner_id, ids.max)
    assert.equal(t1.zugeordnet_durch, 'regel')
    assert.equal((await ticket(2)).partner_id, null, 'unbekannte Adresse')
    assert.equal((await ticket(3)).partner_id, null, 'Adresse zeigt auf zwei Kunden — kein Raten')
  })

  test('Doppelt einlesen legt nichts doppelt an', async () => {
    const { historieHaeppchen } = await abgleich()
    const r = await historieHaeppchen(1)
    assert.equal(r.tickets, 5)
    assert.equal(r.neu, 0)
    assert.equal(r.nachrichten, 0)
    const [z] = await h.sql<{ tickets: number; nachrichten: number }[]>`
      select (select count(*)::int from support_tickets) as tickets,
             (select count(*)::int from support_nachrichten) as nachrichten`
    assert.deepEqual(z, { tickets: 5, nachrichten: 7 })
  })

  test('Vorschlag und menschliche Zuordnung: Adresse wird gemerkt, das nächste Ticket ordnet sich selbst zu', async () => {
    const { kundenVorschlaege } = await import('../../src/modules/support/lesen.ts')
    const t3 = await ticket(3)
    const vorschlaege = await kundenVorschlaege({ id: t3.id, kunde_email: 'geteilt@beispiel.de', betreff: 'Rechnung fehlt' })
    assert.deepEqual(vorschlaege.map((v) => v.partner_id).sort(), [ids.doppelt1, ids.doppelt2].sort())

    const t2 = await ticket(2)
    await assert.rejects(
      aktionAusfuehrenGeprueft('support.kunde_zuordnen', { recordId: t2.id, parameter: { partner_id: ids.ohneMail } }, BUERO),
      'ohne Befugnis abgewiesen',
    )
    await aktionAusfuehrenGeprueft(
      'support.kunde_zuordnen',
      { recordId: t2.id, parameter: { partner_id: ids.ohneMail, adresse_merken: true } },
      SUPPORT,
    )
    const danach = await ticket(2)
    assert.equal(danach.partner_id, ids.ohneMail)
    assert.equal(danach.zugeordnet_durch, 'mensch')
    const [adresse] = await h.sql<{ partner_id: string }[]>`
      select partner_id from partner_adressen where email = 'fremd@nirgendwo.example'`
    assert.equal(adresse.partner_id, ids.ohneMail)

    // Eine gemerkte Adresse gehört genau einem Kunden.
    await assert.rejects(
      aktionAusfuehrenGeprueft(
        'support.kunde_zuordnen',
        { recordId: t2.id, parameter: { partner_id: ids.max, adresse_merken: true } },
        SUPPORT,
      ),
      /gehört schon zu Erika Ohne/,
    )
  })

  test('Laufender Abgleich: neue Antwort, neuer Status, neues Ticket — und die gelöste Zuordnung bleibt gelöst', async () => {
    const t1 = await ticket(1)
    await aktionAusfuehrenGeprueft('support.zuordnung_loesen', { recordId: t1.id }, SUPPORT)

    const jetzt = new Date().toISOString()
    daten[0] = {
      ...daten[0],
      status: 'closed',
      closedAt: jetzt,
      geaendert: jetzt,
      _embedded: {
        threads: [
          ...(daten[0]._embedded?.threads ?? []),
          { id: 16, type: 'customer', state: 'published', createdAt: jetzt, body: 'Ist angekommen, danke!', customer: kunde('max@beispiel.de'), createdBy: kunde('max@beispiel.de') },
        ],
      },
    }
    daten.push(unterhaltung(6, 'FREMD@nirgendwo.example', 'Noch eine Frage', { createdAt: jetzt, geaendert: jetzt }))
    fake.fakeSetzen(daten)

    const { supportAbgleichen, supportStand } = await abgleich()
    const vorher = (await supportStand()).stand!
    const r = await supportAbgleichen()
    assert.equal(r.erstlauf, false)
    assert.equal(r.tickets, 2, 'nur seit dem Stand Geändertes')
    assert.equal(r.neu, 1)
    assert.equal(r.nachrichten, 2)
    assert.equal(r.weiter, false)
    assert.ok((await supportStand()).stand! > vorher, 'der Stand rückt vor')

    const danach = await ticket(1)
    assert.equal(danach.status, 'geschlossen', 'Status kommt aus Help Scout')
    assert.equal(danach.anzahl, 4)
    assert.equal(danach.partner_id, null, 'ein Mensch hat gelöst — die Regel fasst das Ticket nicht mehr an')
    assert.equal((await ticket(6)).partner_id, ids.ohneMail, 'über die gemerkte Adresse zugeordnet')
  })

  test('Kunden-Cockpit: Tickets nur mit Befugnis in der Zeitleiste; die KI sieht keine Kundenpost', async () => {
    const { zeitleiste, offeneTickets, kundenKreis } = await import('../../src/modules/kontakte/cockpit.ts')
    const kreis = await kundenKreis(ids.ohneMail)
    const mit = await zeitleiste(kreis, { mitSupport: true })
    assert.equal(mit.filter((z) => z.art === 'ticket').length, 2)
    const ohne = await zeitleiste(kreis, {})
    assert.equal(ohne.filter((z) => z.art === 'ticket').length, 0)
    const offen = await offeneTickets(kreis)
    assert.equal(offen.length, 1, 'das geschlossene Ticket ist nicht mehr offen')
    assert.match(offen[0].text, /wartet auf uns/)

    const { runReadOnlyQuery } = await import('../../src/modules/ki/sql-tool.ts')
    for (const abfrage of ['select text from support_nachrichten', 'select * from support_tickets', 'select titel from support_zeitleiste']) {
      assert.match((await runReadOnlyQuery(h.sql, abfrage)).error ?? '', /gesperrte Tabellen/, abfrage)
    }
  })

  test('Peak-Modus: der Abgleich ruht, die Historie pausiert', async () => {
    const { cronImPeakPausiert } = await import('../../src/modules/einstellungen/peak-logik.ts')
    const { PEAK_PAUSE_JOBS } = await import('../../src/modules/prozesse/jobs-katalog.ts')
    assert.equal(cronImPeakPausiert('support'), true)
    assert.ok(PEAK_PAUSE_JOBS.includes('support_historie'))
  })

  test('Versandsperre (Schicht 6): nach allem hat KRNL nichts gesendet', async () => {
    const [z] = await h.sql<{ mails: number; schreibend: number; sendejobs: number }[]>`
      select (select count(*)::int from api_transactions where system = 'mail') as mails,
             (select count(*)::int from api_transactions
               where system = 'helpscout' and kind not in ('lesen', 'oauth_token', 'abgleich', 'historie')) as schreibend,
             (select count(*)::int from integration_jobs
               where kind like 'send\\_%' or kind in ('gmail_senden')) as sendejobs`
    assert.deepEqual(z, { mails: 0, schreibend: 0, sendejobs: 0 })
    const [enums] = await h.sql<{ werte: string[] }[]>`
      select array_agg(e.enumlabel::text order by e.enumsortorder) as werte
      from pg_type t join pg_enum e on e.enumtypid = t.oid where t.typname = 'support_status'`
    assert.deepEqual(enums.werte, ['offen', 'wartend', 'geschlossen', 'spam'], 'kein Status „freigegeben" oder „gesendet"')
  })
})
