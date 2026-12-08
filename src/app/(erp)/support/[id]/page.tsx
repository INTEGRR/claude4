import Link from 'next/link'
import { notFound } from 'next/navigation'
import { sql } from '@/db/client'
import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import { ActionButton } from '@/components/action-button'
import { Badge, Card, Empty, PageHeader } from '@/components/ui'
import { zitatTrennen } from '@/modules/einkauf/mail-zerlegen'
import {
  cockpitKopf,
  cockpitWarnungen,
  jetztOffen,
  kundenAdressen,
  kundenKreis,
  offeneTickets,
  spurenSuchen,
} from '@/modules/kontakte/cockpit'
import { SPUR_LABEL } from '@/modules/kontakte/cockpit-logik'
import { dateTime } from '@/modules/shared/format'
import { kundenVorschlaege, nachrichtenLaden, ticketLaden } from '@/modules/support/lesen'
import { CockpitKopfzeile, JetztOffen } from '@/app/(erp)/kontakte/[id]/kunden-cockpit'
import { kundeZuordnen, zuordnungLoesen } from '../actions'
import { Trockenlauf } from '../trockenlauf'

export const dynamic = 'force-dynamic'

const VON_WEM: Record<string, string> = { kunde: 'Kunde', team: 'Team', notiz: 'Interne Notiz' }
const DURCH: Record<string, string> = { regel: 'automatisch über die Adresse', mensch: 'von Hand', agent: 'vom KI-Agenten' }
const BEWERTUNG: Record<string, string> = { great: 'sehr gut', okay: 'in Ordnung', not_good: 'nicht gut' }

function groesseText(bytes: number | null): string {
  if (!bytes) return ''
  return bytes > 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`
}

/**
 * Ticketansicht (0162): links das Gespräch — Kundenmails, Antworten des
 * Teams aus Help Scout, interne Notizen —, rechts der Kunde mit allem, was
 * bei ihm gerade offen ist. Nur lesen und zuordnen; kein Sendeweg.
 */
export default async function SupportTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ kq?: string }>
}) {
  const user = await requireArea('support')
  const { id } = await params
  const sp = await searchParams
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const t = await ticketLaden(id)
  if (!t) notFound()

  const kq = (sp.kq ?? '').trim().slice(0, 100)
  const siehtKontakte = canAccess(user.rollen, 'kontakte', user.befugnisse)
  const [nachrichten, vorschlaege, gesucht] = await Promise.all([
    nachrichtenLaden(id),
    t.partner_id ? [] : kundenVorschlaege(t),
    !t.partner_id && kq.length >= 2 ? spurenSuchen(kq, 8) : [],
  ])

  const kunde = t.partner_id
    ? await (async () => {
        const kreis = await kundenKreis(t.partner_id!)
        const [kopf, warnungen, offen, tickets, adressen, [stamm]] = await Promise.all([
          cockpitKopf(kreis),
          cockpitWarnungen(kreis),
          jetztOffen(kreis),
          offeneTickets(kreis),
          kundenAdressen(kreis),
          sql<{ phone: string | null; mobile: string | null }[]>`
            select phone, mobile from partners where id = ${t.partner_id}`,
        ])
        return {
          kopf,
          warnungen,
          adressen,
          telefon: stamm?.phone ?? stamm?.mobile ?? null,
          offen: [...tickets.filter((p) => p.ziel_id !== id), ...offen],
        }
      })()
    : null

  const emailBekannt = t.kunde_email ? kunde?.adressen.some((a) => a.email === t.kunde_email) : true

  return (
    <>
      <PageHeader
        kicker={`Support-Ticket${t.extern_nummer ? ` · Help Scout #${t.extern_nummer}` : ''}`}
        title={t.betreff || '(ohne Betreff)'}
        subtitle={
          <>
            <span className="mono">{t.nummer}</span>
            {' · '}
            {t.kunde_name ?? t.kunde_email ?? 'Absender unbekannt'}
            {t.kunde_name && t.kunde_email ? <span className="mono"> {t.kunde_email}</span> : null}
            {t.bearbeiter ? ` · bearbeitet von ${t.bearbeiter}` : ''}
            {t.eroeffnet_am ? ` · eröffnet ${dateTime(t.eroeffnet_am)}` : ''}
          </>
        }
        actions={
          <>
            <Badge state={t.status} kind="support_ticket" led title="Der Status kommt aus Help Scout." />
            {t.extern_link && (
              <a className="btn" href={t.extern_link} target="_blank" rel="noreferrer" title="Öffnet das Ticket in Help Scout — dort wird geantwortet.">
                In Help Scout öffnen
              </a>
            )}
          </>
        }
      />

      <Trockenlauf />

      <div className="cockpit-raster">
        <div>
          {nachrichten.length === 0 ? (
            <Card>
              <Empty>Zu diesem Ticket sind keine Nachrichten übernommen.</Empty>
            </Card>
          ) : (
            <div className="mail-verlauf">
              {nachrichten.map((n, i) => {
                const { neu, zitat } = zitatTrennen(n.text ?? '')
                const offen = i >= nachrichten.length - 3
                const klasse = n.richtung === 'kunde' ? 'eingang' : n.richtung === 'team' ? 'ausgang' : 'notiz'
                const kopf = (
                  <div className="mail-kopf">
                    <span className="badge neutral">{VON_WEM[n.richtung]}</span>
                    <strong>{n.von_name || n.von || VON_WEM[n.richtung]}</strong>
                    {n.von_name && n.von ? <span className="muted small mono"> {n.von}</span> : null}
                    <span className="muted small mail-datum">{dateTime(n.datum)}</span>
                  </div>
                )
                return (
                  <details key={n.id} className={`mail-nachricht ${klasse}`} open={offen}>
                    <summary>
                      {kopf}
                      {!offen && <div className="muted small mail-vorschau">{neu.slice(0, 140)}</div>}
                    </summary>
                    {(n.an.length > 0 || n.cc.length > 0) && (
                      <div className="mail-meta muted small">
                        {n.an.length > 0 && <div>an {n.an.join(', ')}</div>}
                        {n.cc.length > 0 && <div>cc {n.cc.join(', ')}</div>}
                      </div>
                    )}
                    <div className="mail-text">{neu || <span className="muted">(kein Text)</span>}</div>
                    {zitat && (
                      <details className="mail-zitat">
                        <summary className="small muted">Zitierten Verlauf anzeigen</summary>
                        <div className="mail-text muted">{zitat}</div>
                      </details>
                    )}
                    {n.anhaenge.length > 0 && (
                      <ul className="mail-anhaenge">
                        {n.anhaenge.map((a, j) => (
                          <li key={j}>
                            <span>📎 {a.dateiname}</span> <span className="muted small">{groesseText(a.groesse)} · liegt in Help Scout</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {n.bewertung && (
                      <div className="small" style={{ marginTop: 8 }}>
                        Bewertung des Kunden: <strong>{BEWERTUNG[n.bewertung] ?? n.bewertung}</strong>
                        {n.bewertung_text ? ` — „${n.bewertung_text}"` : ''}
                      </div>
                    )}
                  </details>
                )
              })}
            </div>
          )}
        </div>

        <div>
          {kunde && t.partner_id ? (
            <>
              <Card
                title={siehtKontakte ? <Link href={`/kontakte/${t.partner_id}?spur=${id}#spur`}>{t.kunde}</Link> : t.kunde}
                actions={
                  <ActionButton
                    className="small"
                    confirm="Den Kunden wieder von diesem Ticket nehmen?"
                    title="Nimmt den Kunden wieder vom Ticket. Die automatische Zuordnung fasst dieses Ticket danach nicht mehr an."
                    action={zuordnungLoesen.bind(null, id)}
                  >
                    Zuordnung lösen
                  </ActionButton>
                }
              >
                <div className="small muted" style={{ marginBottom: 8 }}>
                  Zugeordnet {DURCH[t.zugeordnet_durch ?? ''] ?? ''}.
                </div>
                <CockpitKopfzeile kopf={kunde.kopf} warnungen={kunde.warnungen} adressen={kunde.adressen} telefon={kunde.telefon} />
                {!emailBekannt && t.kunde_email && (
                  <div style={{ marginTop: 10 }}>
                    <ActionButton
                      className="small"
                      title="Merkt sich die Absenderadresse am Kontakt — künftige Tickets von dieser Adresse werden von selbst zugeordnet."
                      action={kundeZuordnen.bind(null, id, t.partner_id, true)}
                    >
                      Adresse {t.kunde_email} am Kunden merken
                    </ActionButton>
                  </div>
                )}
              </Card>
              <div className="support-leiste-offen"><JetztOffen punkte={kunde.offen} /></div>
            </>
          ) : (
            <Card title="Kunde: nicht zugeordnet">
              <p className="small muted">
                Die Absenderadresse passt auf keinen oder auf mehrere Kunden. Ein Klick ordnet zu; die Adresse wird am
                Kunden gemerkt.
              </p>
              {vorschlaege.length > 0 && (
                <ul className="support-vorschlaege">
                  {vorschlaege.map((v) => (
                    <li key={v.partner_id}>
                      <ActionButton
                        className="small primary"
                        title="Ordnet das Ticket diesem Kunden zu und merkt sich die Absenderadresse."
                        action={kundeZuordnen.bind(null, id, v.partner_id, true)}
                      >
                        {v.name}
                      </ActionButton>{' '}
                      <span className="small muted">{v.grund}</span>
                    </li>
                  ))}
                </ul>
              )}
              <form method="get" className="row" style={{ marginTop: 10 }}>
                <label className="field">
                  <span>Kunden suchen (Name, Mail, Telefon, Bestellnummer …)</span>
                  <input name="kq" defaultValue={kq} maxLength={100} placeholder="z. B. Muster, #4711" />
                </label>
                <div className="shrink field">
                  <button title="Sucht den Kunden über Name, Adresse, Telefon oder eine Belegnummer." className="small" type="submit">
                    Suchen
                  </button>
                </div>
              </form>
              {kq.length >= 2 && gesucht.length === 0 && <Empty>Kein Kunde gefunden.</Empty>}
              {gesucht.length > 0 && (
                <ul className="support-vorschlaege">
                  {gesucht.map((g) => (
                    <li key={g.partner_id}>
                      <ActionButton
                        className="small"
                        title="Ordnet das Ticket diesem Kunden zu und merkt sich die Absenderadresse."
                        action={kundeZuordnen.bind(null, id, g.partner_id, true)}
                      >
                        {g.name}
                      </ActionButton>{' '}
                      <span className="small muted">
                        {g.art === 'name' ? '' : `${SPUR_LABEL[g.art] ?? g.art} ${g.wert}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
          {t.schlagworte.length > 0 && (
            <Card title="Schlagworte aus Help Scout">
              {t.schlagworte.map((s) => (
                <span key={s} className="badge neutral" style={{ marginRight: 6 }}>
                  {s}
                </span>
              ))}
            </Card>
          )}
        </div>
      </div>
    </>
  )
}
