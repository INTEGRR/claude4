import Link from 'next/link'
import { requireArea } from '@/modules/auth'
import { istSystemadmin } from '@/modules/auth/permissions'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Auswahl } from '@/components/auswahl'
import { Badge, Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { GroesseBehalten, Seiten } from '@/components/seiten'
import { postfachErmitteln, supportStand } from '@/modules/support/abgleich'
import { helpscoutFake, helpscoutKonfiguriert } from '@/modules/support/helpscout-token'
import { ANSICHTEN, type Ansicht, istAnsicht, ticketListe, ticketZahlen } from '@/modules/support/lesen'
import { dateTime } from '@/modules/shared/format'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { supportAbgleichen, supportHistorieStarten, supportPostfachWaehlen } from './actions'
import { Trockenlauf } from './trockenlauf'

export const dynamic = 'force-dynamic'

/**
 * Support (0162): die Kundentickets, im Trockenlauf aus Help Scout
 * mitgelesen. Hier wird gelesen und zugeordnet — geantwortet wird weiter in
 * Help Scout, KRNL sendet nichts.
 */
export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ ansicht?: string; q?: string; seite?: string; pro?: string }>
}) {
  const user = await requireArea('support')
  const sp = await searchParams
  const ansicht: Ansicht = istAnsicht(sp.ansicht) ? sp.ansicht : 'offen'
  const q = (sp.q ?? '').trim().slice(0, 100)
  const seite = seitenParameter(sp)
  const angebunden = helpscoutKonfiguriert()
  const system = istSystemadmin(user.rollen)

  const [tickets, zaehler, stand] = await Promise.all([
    ticketListe({ ansicht, q, limit: seite.limit, offset: seite.offset }),
    ticketZahlen(),
    supportStand(),
  ])
  const gesamt = gesamtAus(tickets)
  // Die Postfachliste kostet einen Aufruf bei Help Scout — nur holen, wenn noch keins feststeht.
  const postfach =
    angebunden && !stand.postfach_id && !process.env.HELPSCOUT_POSTFACH_ID
      ? await postfachErmitteln(stand).catch(() => null)
      : null
  const historie = stand.historie

  return (
    <>
      <PageHeader
        title="Support"
        subtitle="Kundentickets aus Help Scout — mitgelesen und dem Kunden zugeordnet"
        actions={
          system && angebunden ? (
            <ActionButton
              title="Liest geänderte Tickets sofort aus Help Scout, ohne auf den nächsten Lauf zu warten. Sendet nichts."
              action={supportAbgleichen}
            >
              Jetzt abgleichen
            </ActionButton>
          ) : undefined
        }
      />

      <Trockenlauf />

      {!angebunden && (
        <Card title="Help Scout ist nicht angebunden">
          <p>
            Es fehlen die Zugangsdaten <span className="mono">HELPSCOUT_APP_ID</span> und{' '}
            <span className="mono">HELPSCOUT_APP_SECRET</span>. Solange liest KRNL keine Tickets mit. Den Stand zeigt{' '}
            <Link href="/einstellungen/anbindungen">Einstellungen → Schnittstellen</Link>.
          </p>
        </Card>
      )}

      {postfach && postfach.auswahl.length > 1 && (
        <Card title="Welches Postfach soll KRNL mitlesen?">
          {system ? (
            <ActionForm action={supportPostfachWaehlen}>
              <div className="row">
                <label className="field">
                  <span>Help-Scout-Postfach</span>
                  <Auswahl name="postfach_id" required defaultValue="">
                    <option value="" disabled>
                      — wählen —
                    </option>
                    {postfach.auswahl.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Auswahl>
                </label>
                <div className="shrink field">
                  <button title="Legt fest, welches Postfach KRNL mitliest. Der Abgleich startet beim nächsten Lauf." className="primary" type="submit">
                    Postfach wählen
                  </button>
                </div>
              </div>
            </ActionForm>
          ) : (
            <p>Das Help-Scout-Konto hat mehrere Postfächer. Der Systemadministrator wählt hier, welches mitgelesen wird.</p>
          )}
        </Card>
      )}

      {angebunden && (
        <Card title="Abgleich" tight>
          <div className="small" style={{ padding: 12, display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center' }}>
            <span>
              Postfach: <strong>{stand.postfach_name ?? stand.postfach_id ?? process.env.HELPSCOUT_POSTFACH_ID ?? 'noch nicht gewählt'}</strong>
              {helpscoutFake() ? ' (Attrappe)' : ''}
            </span>
            <span>Letzter Lauf: {stand.letzter_lauf ? dateTime(stand.letzter_lauf) : 'noch keiner'}</span>
            <span>
              Alte Tickets:{' '}
              {!historie
                ? 'noch nicht gestartet'
                : historie.fertig
                  ? `vollständig (${historie.tickets} gelesen)`
                  : `läuft — Seite ${historie.seite}${historie.seiten ? ` von ${historie.seiten}` : ''}, ${historie.tickets} gelesen`}
            </span>
            {stand.letzter_fehler && <span className="badge danger" title={stand.letzter_fehler}>letzter Lauf mit Fehler</span>}
            {system && (
              <ActionButton
                className="small"
                confirm="Alle alten Tickets noch einmal von vorn aus Help Scout lesen? Schon übernommene werden nicht doppelt angelegt."
                title="Startet die Übernahme aller alten Tickets von vorn — nur lesend, im Hintergrund."
                action={supportHistorieStarten}
              >
                Alte Tickets {historie ? 'erneut ' : ''}übernehmen
              </ActionButton>
            )}
          </div>
        </Card>
      )}

      <Card tight>
        <div className="actions" style={{ padding: 12 }}>
          {ANSICHTEN.map((a) => {
            const aktiv = a.key === ansicht
            const n = zaehler[a.key]
            return (
              <Link
                title="Zeigt nur die Tickets dieser Ansicht."
                key={a.key}
                href={`/support?ansicht=${a.key}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
                className="btn small"
                aria-current={aktiv ? 'page' : undefined}
              >
                <span className={aktiv ? 'led on' : 'led off'} />
                {a.label}
                {n ? <span className="mono-label"> {n}</span> : null}
              </Link>
            )
          })}
        </div>
        <form method="get" className="row" style={{ padding: '0 12px 10px' }}>
          <input type="hidden" name="ansicht" value={ansicht} />
          <GroesseBehalten params={sp} />
          <label className="field">
            <span>Suche (Betreff, Kunde, Adresse, Ticketnummer, Text)</span>
            <input name="q" defaultValue={q} placeholder="z. B. Lieferstatus, max@…, SUP/00012" maxLength={100} />
          </label>
          <div className="shrink field">
            <button title="Sucht in Betreff, Kunde, Absenderadresse, Ticketnummer und Text." className="small" type="submit">
              Suchen
            </button>
          </div>
        </form>
        {tickets.length === 0 ? (
          <Empty>{q ? 'Nichts gefunden.' : 'Hier ist gerade nichts.'}</Empty>
        ) : (
          <TableWrap>
            <table className="posteingang">
              <thead>
                <tr>
                  <th>Ticket</th>
                  <th>Betreff</th>
                  <th>Kunde</th>
                  <th>Zuletzt</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr key={t.id}>
                    <td className="mono nowrap">
                      <Link href={`/support/${t.id}`}>{t.nummer}</Link>
                      {t.extern_nummer && <div className="muted small">Help Scout #{t.extern_nummer}</div>}
                    </td>
                    <td className="pe-betreff">
                      <Link href={`/support/${t.id}`}>{t.betreff || '(ohne Betreff)'}</Link>
                      <div className="muted small pe-vorschau">{t.vorschau}</div>
                    </td>
                    <td>
                      {t.partner_id ? (
                        <Link href={`/kontakte/${t.partner_id}`}>{t.kunde}</Link>
                      ) : (
                        <span className="badge warn">nicht zugeordnet</span>
                      )}
                      <div className="muted small">{t.kunde_name ?? t.kunde_email ?? ''}</div>
                    </td>
                    <td className="small nowrap">
                      {dateTime(t.datum)}
                      <div className="muted">
                        {t.anzahl} Nachr.{t.bearbeiter ? ` · ${t.bearbeiter}` : ''}
                      </div>
                    </td>
                    <td>
                      <Badge state={t.status} kind="support_ticket" href={`/support/${t.id}`} />
                      {t.wartet_auf_uns && <div className="small muted">wartet auf uns</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/support" params={sp} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
