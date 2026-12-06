import Link from 'next/link'
import { sql } from '@/db/client'
import { requireArea } from '@/modules/auth'
import { Badge, Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { dateTime } from '@/modules/shared/format'
import { commitUrl, kurzerSha } from '@/modules/shared/repo'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { Seiten } from '@/components/seiten'
import { Schnellsuche } from '@/components/schnellsuche'
import { suchbegriff, textPasst } from '@/modules/shared/schnellsuche'

export const dynamic = 'force-dynamic'

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; seite?: string; q?: string }>
}) {
  await requireArea('tickets')
  const params = await searchParams
  const seite = seitenParameter(params)
  const filter = params.status ?? 'alle'
  const status =
    filter === 'offen'
      ? ['offen', 'in_arbeit']
      : filter === 'erledigt'
        ? ['behoben', 'verworfen']
        : ['offen', 'in_arbeit', 'behoben', 'verworfen']

  const tickets = await sql<
    {
      id: string
      number: string
      titel: string
      seite: string | null
      schwere: string
      status: string
      gemeldet_von: string
      aufloesung: string | null
      commit_sha: string | null
      created_at: string
    }[]
  >`
    select count(*) over () as gesamt, id, number, titel, seite, schwere, status, gemeldet_von,
           aufloesung, commit_sha, created_at
    from bug_reports
    where status = any(${status}::bug_status[])
      -- Schnellsuche (Schritt 5): jedes Wort in Nummer, Titel, Seite, Meldendem, Beschreibung oder Auflösung.
      and ${textPasst(suchbegriff(params.q), [
        sql`number`, sql`titel`, sql`seite`, sql`gemeldet_von`, sql`beschreibung`, sql`aufloesung`,
      ])}
    order by created_at desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(tickets)

  return (
    <>
      <PageHeader
        title="Tickets"
        subtitle="Fehlermeldungen aus dem Betrieb — melden über den Reiter am rechten Rand, abgearbeitet auf Zuruf"
      />

      <Card title={`Tickets (${gesamt})`} tight>
        <div className="row" style={{ padding: '10px 12px 0', gap: 6 }}>
          {[
            ['alle', 'Alle'],
            ['offen', 'Offen'],
            ['erledigt', 'Erledigt'],
          ].map(([wert, text]) => (
            <div className="shrink" key={wert}>
              <Link title="Filtert die Tickets nach diesem Status."
                className="btn small"
                aria-current={filter === wert ? 'page' : undefined}
                href={wert === 'alle' ? '/tickets' : `/tickets?status=${wert}`}
              >
                {text}
              </Link>
            </div>
          ))}
          <div className="shrink" style={{ marginLeft: 'auto' }}>
            <Schnellsuche pfad="/tickets" params={params} platzhalter="Nummer, Titel, Seite, Meldender" />
          </div>
        </div>
        {tickets.length === 0 ? (
          <Empty>{suchbegriff(params.q) ? 'Kein Ticket passt zu dieser Suche.' : 'Keine Tickets — melden geht auf jeder Seite über den Reiter „Fehler?" rechts.'}</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>ID</th>
                  <th>Titel</th>
                  <th>Seite</th>
                  <th>Schwere</th>
                  <th>Status</th>
                  <th>Behebung</th>
                  <th>Gemeldet</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr key={t.id}>
                    <td className="mono">
                      <Link href={`/tickets/${t.id}`}>{t.number}</Link>
                    </td>
                    <td>
                      <Link href={`/tickets/${t.id}`}>{t.titel}</Link>
                    </td>
                    <td className="mono small">
                      {/* Nur interne Pfade verlinken — die Seite stammt aus der Meldung. */}
                      {t.seite?.startsWith('/') && !t.seite.startsWith('//') ? (
                        <Link href={t.seite}>{t.seite}</Link>
                      ) : (
                        (t.seite ?? '—')
                      )}
                    </td>
                    <td>
                      <Badge kind="ticket_schwere" state={t.schwere} />
                    </td>
                    <td>
                      <Badge kind="ticket" state={t.status} href={`/tickets/${t.id}`} />
                    </td>
                    <td className="small">
                      {t.commit_sha ? (
                        <a
                          className="mono"
                          href={commitUrl(t.commit_sha)}
                          target="_blank"
                          rel="noreferrer"
                          title={t.aufloesung ?? undefined}
                        >
                          {kurzerSha(t.commit_sha)}
                        </a>
                      ) : t.aufloesung ? (
                        <span title={t.aufloesung}>Vermerk</span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="small nowrap">
                      {t.gemeldet_von} · <span className="mono">{dateTime(t.created_at)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/tickets" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
