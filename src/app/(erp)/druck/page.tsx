import Link from 'next/link'
import { sql } from '@/db/client'
import { redirect } from 'next/navigation'
import { ActionButton } from '@/components/action-button'
import { AutoAktualisieren } from '@/components/auto-aktualisieren'
import { Card, Empty, PageHeader, TableWrap, Zustand } from '@/components/ui'
import { requireUser } from '@/modules/auth'
import { canWrite, istAdmin } from '@/modules/auth/permissions'
import { arbeitsplatzIdDesGeraets } from '@/modules/druck/arbeitsplatz'
import { VERFALL_MINUTEN } from '@/modules/druck/lage'
import { type AuftragZeile, artWort, auftraegeVon, druckerMitLage } from '@/modules/druck/warteschlange'
import { DRUCK_BEREICHE } from '@/modules/prozesse/registry/druck'
import { dateTime, label } from '@/modules/shared/format'
import { druckbrueckeAktiv } from '@/modules/versand/druckbruecke'
import {
  alleAbbrechen,
  auftragAbbrechen,
  auftragNeuDrucken,
  auftragVorziehen,
  druckerAnhalten,
  druckerZuruecksetzen,
} from './actions'

export const dynamic = 'force-dynamic'

function statusTon(a: AuftragZeile): 'ok' | 'warn' | 'off' | 'on' {
  if (a.status === 'offen') return a.laeuft ? 'on' : 'off'
  if (a.status === 'gedruckt') return 'ok'
  return 'warn'
}

/**
 * Die Druck-Warteschlange (Migration 0164, Entscheidungslog 2026-12-11): je
 * Drucker seine Lage und seine Aufträge, mit Abbrechen, Anhalten, Vorziehen,
 * Neudruck und Zurücksetzen. Die Warteschlange lebt hier und nicht in
 * Windows — der Agent am PC gibt immer nur einen Auftrag weiter —, deshalb
 * wirken die Knöpfe sofort. Erreichbar über die Druck-Anzeige im Kopf.
 */
export default async function DruckPage() {
  const user = await requireUser()
  if (!DRUCK_BEREICHE.some((b) => canWrite(user.rollen, b, user.befugnisse))) redirect('/?verweigert=druck')

  const aktiv = await druckbrueckeAktiv()
  const platzId = await arbeitsplatzIdDesGeraets()
  const drucker = aktiv ? await druckerMitLage(platzId) : []
  // Das Druck-Programm für diesen PC (0164): Versand und Lager laden es hier,
  // ohne Zugang zu den Einstellungen. Stehen am Platz dieses PCs Drucker,
  // kommen genau die ins Paket, sonst alle aktiven.
  const darfPaket = canWrite(user.rollen, 'versand', user.befugnisse) || canWrite(user.rollen, 'lager', user.befugnisse)
  const [amPlatz] = platzId
    ? await sql<{ n: number }[]>`select count(*)::int as n from drucker where aktiv and work_center_id = ${platzId}`
    : [{ n: 0 }]
  const paketPlatz = amPlatz.n > 0 ? platzId : null
  const auftraege = new Map(
    await Promise.all(drucker.map(async (d) => [d.id, await auftraegeVon(d.id)] as const)),
  )

  return (
    <>
      <AutoAktualisieren sekunden={4} />
      <PageHeader
        title="Druck"
        subtitle="Was wartet, was gerade beim Drucker liegt und was nicht gedruckt wurde — die Seite lädt sich selbst neu."
        actions={
          <>
            {aktiv && darfPaket && (
              <a
                className="btn small"
                href={`/api/druck/paket?pc=1${paketPlatz ? `&platz=${paketPlatz}` : ''}`}
                title="Lädt das Druck-Programm für diesen PC (ZIP): entpacken, KRNL-Druck-einrichten.cmd doppelklicken."
              >
                Druck-Programm für diesen PC laden
              </a>
            )}
            {istAdmin(user.rollen) && (
              <Link className="btn small" href="/einstellungen/arbeitsplaetze" title="Drucker, Druckwege und das Paket für den Druck-PC.">
                Drucker einrichten
              </Link>
            )}
          </>
        }
      />

      {!aktiv && (
        <Empty>
          Der Druckweg steht auf „PDF im Browser" — es gibt keine Warteschlange. Umstellen unter Einstellungen →
          Versand &amp; Druck.
        </Empty>
      )}
      {aktiv && drucker.length === 0 && <Empty>Es ist noch kein Drucker eingerichtet.</Empty>}

      {drucker.map((d) => {
        const liste = auftraege.get(d.id) ?? []
        const ton = d.lage.ampel === 'ok' ? 'ok' : 'warn'
        return (
          <Card
            key={d.id}
            title={
              <>
                {d.name}
                {d.ort ? <span className="muted small"> · {d.ort}</span> : null}
                {d.amPlatz ? <span className="badge info" style={{ marginLeft: 8 }}>dieser Platz</span> : null}
              </>
            }
            actions={
              <>
                <ActionButton
                  action={druckerAnhalten.bind(null, d.id)}
                  className="small"
                  title={
                    d.pausiert
                      ? 'Lässt den Drucker weiterdrucken — die gesammelten Aufträge gehen der Reihe nach raus.'
                      : 'Hält den Drucker an: Aufträge sammeln sich hier, gedruckt wird erst nach „Weiter".'
                  }
                >
                  {d.pausiert ? 'Weiter' : 'Anhalten'}
                </ActionButton>
                <ActionButton
                  action={alleAbbrechen.bind(null, d.id)}
                  className="small"
                  disabled={d.offen === 0}
                  confirm={`Alle ${d.offen} wartenden Aufträge an „${d.name}" abbrechen?`}
                  title="Bricht alle wartenden Aufträge ab und leert die Windows-Warteschlange des Druckers."
                >
                  Alle abbrechen
                </ActionButton>
                <ActionButton
                  action={druckerZuruecksetzen.bind(null, d.id)}
                  className="small"
                  confirm={`„${d.name}" zurücksetzen? Das Druck-Programm am PC leert die Windows-Warteschlange; der gerade laufende Auftrag gilt als fehlgeschlagen.`}
                  title="Hängt ein Auftrag in Windows fest: leert die Windows-Warteschlange. Wartende Aufträge bleiben erhalten."
                >
                  Zurücksetzen
                </ActionButton>
              </>
            }
            tight
          >
            <div className={`notice ${d.lage.ampel === 'fehler' ? 'danger' : d.lage.ampel === 'warn' ? 'warn' : 'success'}`} style={{ margin: 12 }}>
              <Zustand ton={ton}>{d.lage.wort}</Zustand> {d.lage.text}
              {d.resetOffen ? ' Zurücksetzen läuft …' : ''}
              <span className="muted small">
                {' '}
                {d.offen} warten
                {d.inWindows !== null ? ` · ${d.inWindows} in Windows` : ''}
                {d.zuletztGesehen ? ` · Druck-Programm zuletzt gesehen ${dateTime(d.zuletztGesehen)}` : ''}
                {d.agent ? ` · Version ${d.agent}` : ' · altes Druck-Programm (meldet keinen Druckerzustand)'}
              </span>
            </div>
            {liste.length === 0 ? (
              <Empty>Noch kein Auftrag an diesem Drucker.</Empty>
            ) : (
              <TableWrap>
                <table>
                  <thead>
                    <tr>
                      <th>Zustand</th>
                      <th>Dokument</th>
                      <th>Beleg</th>
                      <th>Von</th>
                      <th>Geschickt</th>
                      <th aria-label="Aktionen" />
                    </tr>
                  </thead>
                  <tbody>
                    {liste.map((a) => (
                      <tr key={a.id}>
                        <td data-label="Zustand">
                          <Zustand ton={statusTon(a)}>
                            {a.status === 'offen' && a.laeuft ? 'beim Drucker' : label('druckauftrag', a.status)}
                          </Zustand>
                          {a.status !== 'offen' && a.status !== 'gedruckt' && a.fehler ? (
                            <div className="small muted">{a.fehler}</div>
                          ) : null}
                        </td>
                        <td data-label="Dokument">
                          {artWort(a.art)}
                          {a.neudruck ? <span className="muted small"> · Neudruck</span> : null}
                        </td>
                        <td data-label="Beleg" className="mono">
                          {a.link ? <Link href={a.link}>{a.beleg}</Link> : a.beleg}
                        </td>
                        <td data-label="Von">
                          {a.von ?? '—'}
                          {a.platz ? <span className="muted small"> · {a.platz}</span> : null}
                        </td>
                        <td data-label="Geschickt" className="mono nowrap">
                          {dateTime(a.created_at)}
                        </td>
                        <td data-label="">
                          <span className="actions">
                            {a.status === 'offen' ? (
                              <>
                                {!a.laeuft && (
                                  <ActionButton
                                    action={auftragVorziehen.bind(null, a.id)}
                                    className="small"
                                    title="Setzt diesen Auftrag an die Spitze der Warteschlange."
                                  >
                                    Zuerst
                                  </ActionButton>
                                )}
                                <ActionButton
                                  action={auftragAbbrechen.bind(null, a.id)}
                                  className="small"
                                  title="Bricht diesen Auftrag ab — er wird nicht gedruckt."
                                >
                                  Abbrechen
                                </ActionButton>
                              </>
                            ) : (
                              <ActionButton
                                action={auftragNeuDrucken.bind(null, a.id)}
                                className={a.status === 'gedruckt' ? 'small' : 'primary small'}
                                confirm={
                                  a.status === 'gedruckt'
                                    ? 'Dieses Dokument wurde schon an den Drucker übergeben. Wirklich noch einmal drucken?'
                                    : undefined
                                }
                                title="Schickt dasselbe Dokument noch einmal an diesen Drucker — ohne neue Buchung, ohne neues Label."
                              >
                                Noch einmal drucken
                              </ActionButton>
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>
        )
      })}

      {aktiv && drucker.length > 0 && (
        <p className="muted small" style={{ marginTop: 12 }}>
          „An Drucker übergeben" heißt: Windows hat den Auftrag vollständig an das Gerät abgegeben. Ob das Blatt
          wirklich im Fach liegt, kann der Drucker nicht melden — der Beweis ist der Scan. Aufträge, die liegen
          bleiben, während das Druck-Programm länger als {VERFALL_MINUTEN} Minuten nicht erreichbar ist, verfallen
          und werden nicht still nachgedruckt.
        </p>
      )}
    </>
  )
}
