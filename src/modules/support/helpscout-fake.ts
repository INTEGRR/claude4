import type { HsBeitrag, HsUnterhaltung } from './logik.ts'

/**
 * Attrappe für Help Scout (HELPSCOUT_FAKE=1) — Tests und Vorschau ohne
 * Zugangsdaten. Hält Unterhaltungen im Speicher; Tests setzen sie über
 * `fakeSetzen`. Kennt nur die drei gelesenen Adressen.
 */

const SEITENGROESSE = 25

/** `geaendert` = Änderungszeit für modifiedSince; `ohneEinbettung` = die Liste liefert die Beiträge nicht mit. */
export type FakeUnterhaltung = HsUnterhaltung & { geaendert?: string; ohneEinbettung?: boolean }

const BEISPIELE: FakeUnterhaltung[] = [
  {
    id: 9001,
    number: 1201,
    threads: 2,
    status: 'active',
    subject: 'Wo bleibt mein Paket? Bestellung #4711',
    mailboxId: 1,
    createdAt: '2026-12-05T08:12:00Z',
    primaryCustomer: { id: 1, type: 'customer', first: 'Max', last: 'Muster', email: 'max@beispiel.de' },
    assignee: { id: 7, type: 'user', first: 'Lena', last: 'Support', email: 'lena@example.com' },
    tags: [{ tag: 'lieferstatus' }],
    _links: { web: { href: 'https://secure.helpscout.net/conversation/9001/1201' } },
    _embedded: {
      threads: [
        {
          id: 90011, type: 'customer', state: 'published', createdAt: '2026-12-05T08:12:00Z',
          body: '<p>Hallo,</p><p>meine Bestellung #4711 ist seit einer Woche unterwegs. Wo bleibt das Paket?</p>',
          customer: { id: 1, type: 'customer', first: 'Max', last: 'Muster', email: 'max@beispiel.de' },
          createdBy: { id: 1, type: 'customer', first: 'Max', last: 'Muster', email: 'max@beispiel.de' },
        },
        {
          id: 90012, type: 'message', state: 'published', createdAt: '2026-12-05T10:40:00Z',
          body: '<p>Hallo Max,</p><p>dein Paket ist in Zustellung und sollte morgen ankommen.</p>',
          createdBy: { id: 7, type: 'user', first: 'Lena', last: 'Support', email: 'lena@example.com' },
          to: ['max@beispiel.de'],
          rating: { rating: 'great', comments: 'Schnelle Antwort, danke!' },
        },
      ],
    },
  },
  {
    id: 9002,
    number: 1202,
    threads: 1,
    status: 'closed',
    subject: 'Taste klemmt nach Firmware-Update',
    mailboxId: 1,
    createdAt: '2026-11-20T15:00:00Z',
    closedAt: '2026-11-22T09:00:00Z',
    primaryCustomer: { id: 2, type: 'customer', first: 'Unbekannte', last: 'Kundin', email: 'neu@nirgendwo.example' },
    _links: { web: { href: 'https://secure.helpscout.net/conversation/9002/1202' } },
    _embedded: {
      threads: [
        {
          id: 90021, type: 'customer', state: 'published', createdAt: '2026-11-20T15:00:00Z',
          body: 'Seit dem Update klemmt die Leertaste.',
          customer: { id: 2, type: 'customer', first: 'Unbekannte', last: 'Kundin', email: 'neu@nirgendwo.example' },
          createdBy: { id: 2, type: 'customer', email: 'neu@nirgendwo.example' },
          _embedded: { attachments: [{ id: 5, filename: 'foto.jpg', mimeType: 'image/jpeg', size: 20191 }] },
        },
        { id: 90022, type: 'lineitem', state: 'published', createdAt: '2026-11-22T09:00:00Z' },
      ],
    },
  },
]

let daten: FakeUnterhaltung[] = BEISPIELE
/** Jeder gelesene Pfad — Tests prüfen daran, was abgefragt wurde. */
export const fakeAufrufe: string[] = []

export function fakeSetzen(unterhaltungen: FakeUnterhaltung[] | null) {
  daten = unterhaltungen ?? BEISPIELE
  fakeAufrufe.length = 0
}

export function fakeAntwort(pfad: string, parameter: Record<string, string | number | undefined>): unknown {
  fakeAufrufe.push(pfad)
  if (pfad === '/mailboxes') {
    return { _embedded: { mailboxes: [{ id: 1, name: 'Support (Attrappe)', email: 'support@example.com' }] } }
  }
  const beitraege = pfad.match(/^\/conversations\/(\d+)\/threads$/)
  if (beitraege) {
    const u = daten.find((d) => String(d.id) === beitraege[1])
    const threads: HsBeitrag[] = u?._embedded?.threads ?? []
    return { _embedded: { threads }, page: { number: 1, totalPages: 1, totalElements: threads.length } }
  }
  if (pfad === '/conversations') {
    const seit = parameter.modifiedSince ? new Date(String(parameter.modifiedSince)).getTime() : null
    const treffer = daten.filter((d) => seit === null || new Date(d.geaendert ?? d.createdAt ?? 0).getTime() >= seit)
    const seite = Math.max(1, Number(parameter.page ?? 1))
    return {
      _embedded: {
        conversations: treffer
          .slice((seite - 1) * SEITENGROESSE, seite * SEITENGROESSE)
          .map(({ geaendert: _g, ohneEinbettung, ...u }) => (ohneEinbettung ? { ...u, _embedded: undefined } : u)),
      },
      page: { number: seite, totalPages: Math.max(1, Math.ceil(treffer.length / SEITENGROESSE)), totalElements: treffer.length },
    }
  }
  throw new Error(`Help-Scout-Attrappe kennt ${pfad} nicht`)
}
