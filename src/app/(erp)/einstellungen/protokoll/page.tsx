import Link from 'next/link'
import { requireArea, requireSystemadmin } from '@/modules/auth'
import { Card, Empty, TableWrap } from '@/components/ui'
import { Auswahl } from '@/components/auswahl'
import { EinstellungenKopf } from '@/components/einstellungen-kopf'
import { REGISTRY } from '@/modules/prozesse/registry'
import type { RegistrierteAktion } from '@/modules/prozesse/registry/typen'
import { ARTEN, JE_SEITE, protokollAdresse, protokollFilter, protokollZeile } from '@/modules/einstellungen/protokoll'
import { belegNamen, belegWege, idsDerSeite, protokollAkteure, protokollLesen } from '@/modules/einstellungen/protokoll-daten'
import { dateTime, qty } from '@/modules/shared/format'

export const dynamic = 'force-dynamic'

/** Knopfbeschriftung und Belegart je Aktion — die Registry ist die Quelle. */
const AKTIONEN = Object.fromEntries(
  Object.entries(REGISTRY as unknown as Record<string, RegistrierteAktion>).map(([name, a]) => [
    name,
    { label: a.label, modell: a.modell },
  ]),
)

/**
 * Protokoll (Entscheidungslog 2026-12-01): wer hat wann was gemacht. Liest
 * die Ereignisleiste — jede Aktion (auch die abgewiesene) über den
 * Torwächter, Anmeldungen, Statuswechsel der Belege. Nur lesend, nur für
 * den Systemadministrator; die Adresszeile ist der Filterzustand.
 */
export default async function ProtokollPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireArea('einstellungen')
  await requireSystemadmin()

  const roh = await searchParams
  const f = protokollFilter(
    Object.fromEntries(Object.entries(roh).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])),
  )
  const [{ zeilen, gesamt }, akteure, wege] = await Promise.all([protokollLesen(f), protokollAkteure(), belegWege()])
  const namen = await belegNamen(idsDerSeite(zeilen))
  const lesbar = zeilen.map((z) => protokollZeile(z, AKTIONEN, namen, wege))

  const seiten = Math.max(1, Math.ceil(gesamt / JE_SEITE))
  const von = gesamt === 0 ? 0 : (f.seite - 1) * JE_SEITE + 1
  const bis = Math.min(gesamt, f.seite * JE_SEITE)
  const menschen = akteure.filter((a) => !a.automat)
  const automaten = akteure.filter((a) => a.automat)
  // Ein gewählter Name, der in den letzten 90 Tagen nicht vorkommt, bleibt wählbar.
  const werFehlt = f.wer !== null && !akteure.some((a) => a.name === f.wer)

  return (
    <>
      <EinstellungenKopf href="/einstellungen/protokoll" />

      <Card title="Filter">
        <form method="get" className="row" style={{ alignItems: 'flex-end' }}>
          <label className="field shrink">
            <span>Wer</span>
            <Auswahl name="wer" defaultValue={f.wer ?? ''} style={{ width: 200 }}>
              <option value="">alle</option>
              {werFehlt && <option value={f.wer ?? ''}>{f.wer}</option>}
              <optgroup label="Personen">
                {menschen.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
              </optgroup>
              <optgroup label="Automaten">
                {automaten.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
              </optgroup>
            </Auswahl>
          </label>
          <label className="field shrink">
            <span>Was</span>
            <Auswahl name="art" defaultValue={f.art} style={{ width: 220 }}>
              {ARTEN.map((a) => (
                <option key={a.wert} value={a.wert}>{a.label}</option>
              ))}
            </Auswahl>
          </label>
          <label className="field shrink">
            <span>Von</span>
            <input type="date" name="von" defaultValue={f.von ?? ''} />
          </label>
          <label className="field shrink">
            <span>Bis</span>
            <input type="date" name="bis" defaultValue={f.bis ?? ''} />
          </label>
          <label className="field">
            <span>Text enthält</span>
            <input name="q" defaultValue={f.q ?? ''} placeholder="z. B. Bestand, Rolle, Belegnummer" maxLength={80} />
          </label>
          <label
            className="field shrink"
            style={{ display: 'flex', alignItems: 'center', gap: 6, paddingBottom: 8 }}
            title="Zeigt auch, was Shop, Zeitplan und KI von selbst getan haben."
          >
            <input type="checkbox" name="automaten" value="1" defaultChecked={f.automaten} />
            <span style={{ margin: 0 }}>auch Automaten</span>
          </label>
          <div className="field shrink">
            <button className="small primary" type="submit" title="Liste mit diesen Filtern neu laden.">Filtern</button>
          </div>
          <div className="field shrink">
            <Link className="btn small" href="/einstellungen/protokoll" title="Alle Filter entfernen.">Zurücksetzen</Link>
          </div>
        </form>
      </Card>

      <Card
        title={gesamt === 0 ? 'Keine Einträge' : `${qty(gesamt)} ${gesamt === 1 ? 'Eintrag' : 'Einträge'} · ${qty(von)}–${qty(bis)}`}
        tight
      >
        {lesbar.length === 0 ? (
          <Empty>Zu diesen Filtern steht nichts im Protokoll.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th style={{ width: 150 }}>Wann</th>
                  <th style={{ width: 170 }}>Wer</th>
                  <th style={{ width: 230 }}>Was</th>
                  <th>Einzelheiten</th>
                  <th style={{ width: 200 }}>Beleg</th>
                </tr>
              </thead>
              <tbody>
                {lesbar.map((z) => (
                  <tr key={z.id}>
                    <td className="mono small" style={{ whiteSpace: 'nowrap' }}>{dateTime(z.zeit)}</td>
                    <td>
                      {z.wer}
                      {z.automat && <span className="muted small"> · Automat</span>}
                    </td>
                    <td>
                      {z.fehler && <span className="led warn" style={{ marginRight: 6 }} title="Abgewiesen oder fehlgeschlagen" />}
                      {z.was}
                    </td>
                    <td className="small" style={{ overflowWrap: 'anywhere' }}>{z.details ?? <span className="muted">—</span>}</td>
                    <td className="small">
                      {z.beleg === null ? (
                        <span className="muted">—</span>
                      ) : z.beleg.href ? (
                        <Link href={z.beleg.href}>{z.beleg.name}</Link>
                      ) : (
                        z.beleg.name
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {seiten > 1 && (
          <div className="actions" style={{ padding: '10px 12px', justifyContent: 'space-between' }}>
            {f.seite > 1 ? (
              <Link className="btn small" href={protokollAdresse(f, f.seite - 1)} title="Eine Seite zurück — neuere Einträge.">← Neuere</Link>
            ) : (
              <span />
            )}
            <span className="muted small">Seite {qty(f.seite)} von {qty(seiten)}</span>
            {f.seite < seiten ? (
              <Link className="btn small" href={protokollAdresse(f, f.seite + 1)} title="Eine Seite weiter — ältere Einträge.">Ältere →</Link>
            ) : (
              <span />
            )}
          </div>
        )}
      </Card>
    </>
  )
}
