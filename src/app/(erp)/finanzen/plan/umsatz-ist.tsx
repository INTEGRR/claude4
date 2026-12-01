import { TableWrap } from '@/components/ui'
import { money, qty } from '@/modules/shared/format'
import { type IstMatrixZeile, type IstMonat, abweichung, monatsLabel, planBisHeute } from '@/modules/finanzen/umsatz-ist'

/**
 * Umsatz-Ist aus dem Verkauf (0152, Entscheidungslog 2026-12-01): je Monat
 * und Planprodukt, netto, nach Bestelldatum. Die letzte Spalte ist der
 * laufende Monat bis heute — darunter der Plan anteilig bis heute, damit
 * „liegen wir im Plan?" eine Zahl hat.
 */
export function UmsatzIst({
  monate,
  zeilen,
  summe,
  verkauf,
  planMonat,
  tag,
  tageImMonat,
  unzugeordnet,
}: {
  /** Monate JJJJ-MM, aufsteigend; der letzte ist der laufende. */
  monate: string[]
  zeilen: IstMatrixZeile[]
  summe: number[]
  verkauf: IstMonat[]
  /** Plan (Basis) des laufenden Monats, netto; null = kein Plan. */
  planMonat: number | null
  tag: number
  tageImMonat: number
  /** Die größten nicht zugeordneten Artikel — was in „Übriges" steckt. */
  unzugeordnet: { name: string; stueck: number; netto: number }[]
}) {
  const laufend = monate.length - 1
  const jeMonat = new Map(verkauf.map((v) => [v.monat, v]))
  const soll = planMonat !== null ? planBisHeute(planMonat, tag, tageImMonat) : null
  const diff = soll !== null ? abweichung(summe[laufend] ?? 0, soll) : null
  const uebriges = zeilen.find((z) => z.id === null)
  const hatProdukte = zeilen.some((z) => z.id !== null)

  return (
    <>
      <TableWrap>
        <table>
          <thead>
            <tr>
              <th>Netto, nach Bestelldatum</th>
              {monate.map((m, i) => (
                <th key={m} style={{ textAlign: 'right' }}>
                  {monatsLabel(m)}
                  {i === laufend && <span className="muted small"> · bis heute</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {zeilen
              .filter((z) => z.id !== null || z.summe !== 0 || !hatProdukte)
              .map((z) => (
                <tr key={z.id ?? 'uebriges'}>
                  <td>
                    {z.name}
                    {z.id === null && <span className="muted small"> · nicht zugeordnet, Versand, Rabatte</span>}
                  </td>
                  {z.zellen.map((c, i) => (
                    <td key={monate[i]} className="mono" style={{ textAlign: 'right' }}>
                      {c.netto === 0 && c.stueck === null ? <span className="muted">·</span> : money(c.netto)}
                      {z.mitStueck && c.stueck !== null && <div className="muted small">{qty(c.stueck)} Stk.</div>}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
          <tfoot>
            <tr>
              <td style={{ fontWeight: 650 }}>Umsatz netto (Ist)</td>
              {summe.map((s, i) => (
                <td key={monate[i]} className="mono" style={{ textAlign: 'right', fontWeight: 650 }}>{money(s)}</td>
              ))}
            </tr>
            <tr>
              <td className="muted">Bestellungen</td>
              {monate.map((m) => (
                <td key={m} className="mono muted" style={{ textAlign: 'right' }}>{qty(jeMonat.get(m)?.bestellungen ?? 0)}</td>
              ))}
            </tr>
            <tr>
              <td className="muted">Umsatz brutto (Geld vom Kunden)</td>
              {monate.map((m) => (
                <td key={m} className="mono muted" style={{ textAlign: 'right' }}>{money(jeMonat.get(m)?.brutto ?? 0)}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      </TableWrap>

      <p className="small" style={{ margin: '10px 0 0' }}>
        {soll === null || planMonat === null ? (
          <span className="muted">Für den laufenden Monat gibt es noch keinen Plan.</span>
        ) : (
          <>
            <strong>Laufender Monat:</strong> Ist {money(summe[laufend] ?? 0)} · Plan bis heute {money(soll)}{' '}
            (Tag {tag} von {tageImMonat}, Monatsplan {money(planMonat)}) ·{' '}
            <strong style={{ color: diff && diff.betrag < 0 ? 'var(--danger)' : 'var(--success)' }}>
              {diff && diff.betrag >= 0 ? '+' : ''}
              {money(diff?.betrag ?? 0)}
              {diff?.pct !== null && diff?.pct !== undefined && <> ({diff.pct >= 0 ? '+' : ''}{diff.pct} %)</>}
            </strong>
          </>
        )}
      </p>

      {uebriges && uebriges.summe !== 0 && unzugeordnet.length > 0 && (
        <details className="small" style={{ marginTop: 8 }}>
          <summary>Was steckt in „Übriges"? Die größten nicht zugeordneten Artikel der letzten Monate</summary>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Artikel</th>
                  <th style={{ textAlign: 'right' }}>Stück</th>
                  <th style={{ textAlign: 'right' }}>Netto</th>
                </tr>
              </thead>
              <tbody>
                {unzugeordnet.map((a) => (
                  <tr key={a.name}>
                    <td>{a.name}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{qty(a.stueck)}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{money(a.netto)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            Ein Planprodukt mit diesen Artikeln (unten „+ Planprodukt") gibt ihnen eine eigene Zeile.
          </p>
        </details>
      )}
    </>
  )
}
