import Link from 'next/link'
import type { CSSProperties } from 'react'
import { requireArea } from '@/modules/auth'
import { PrintButton } from '@/components/print-button'
import { montageZaehlliste } from '@/modules/fertigung/zaehlliste'
import { type ZaehlGruppe, felderJeReihe, strichfelder } from '@/modules/fertigung/zaehlliste-logik'
import { dateTime } from '@/modules/shared/format'

export const dynamic = 'force-dynamic'

const zahl = (n: number) => n.toLocaleString('de-DE')

function Gruppe({ g, spalte, felder }: { g: ZaehlGruppe; spalte: string; felder: number }) {
  return (
    <table className="zaehl-tabelle">
      {/* Feste Spaltenbreiten — die Überschrift über alle Spalten darf sie nicht bestimmen. */}
      <colgroup>
        <col className="zaehl-spalte-name" />
        <col className="zaehl-spalte-soll" />
        <col />
      </colgroup>
      <thead>
        <tr className="zaehl-gruppe">
          <th colSpan={3}>
            {g.titel}
            <span>{zahl(g.soll)} Stück</span>
          </th>
        </tr>
        <tr className="zaehl-spalten">
          <th className="zaehl-name">{spalte}</th>
          <th className="zaehl-soll">Soll</th>
          <th>Strichliste — je Feld 10 Striche (kleine Zahl = Stand am Feldende)</th>
        </tr>
      </thead>
      <tbody>
        {g.zeilen.map((z) => (
          <tr key={z.schluessel}>
            <td className="zaehl-name">
              <strong>{z.label}</strong>
              <span className="zaehl-unter">
                {z.split !== undefined && (
                  <span className={`zaehl-split${z.split ? ' mit' : ''}`}>{z.split ? 'mit Split Space' : 'ohne Split Space'}</span>
                )}
                {z.neben.length > 0 && <span className="zaehl-neben">{z.neben.join(' · ')}</span>}
              </span>
            </td>
            <td className="zaehl-soll">{zahl(z.soll)}</td>
            <td className="zaehl-striche">
              <div className="zaehl-felder">
                {strichfelder(z.soll).map((bis, i) => (
                  // Ab der zweiten Reihe trennt eine Linie die Felder von der Reihe darüber.
                  <span key={bis} className={`zaehl-feld${i >= felder ? ' weiter' : ''}`}><i>{bis}</i></span>
                ))}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/**
 * Montage-Zählliste (Entscheidungslog 2026-11-30): die Strichliste zur
 * Montage-Übersicht zum Ausdrucken — erst je Plate die Switches, dann die
 * Units (PCB + Plate + Switches, mit oder ohne Split Space). Jede Zeile hat
 * ihr Soll und dahinter Felder für je zehn Striche. Nur lesend.
 */
export default async function ZaehllistePage() {
  await requireArea('fertigung')
  const liste = await montageZaehlliste()
  const felder = felderJeReihe(liste.maxSoll)

  return (
    <>
      {/* Querformat nur für diese Seite — die übrigen Druckbelege bleiben hochkant. */}
      <style>{'@page { size: A4 landscape; margin: 10mm; }'}</style>
      <div className="print-actions no-print">
        <PrintButton title="Öffnet den Druckdialog für die Zählliste im Querformat." label="Drucken (Querformat)" />
        <Link title="Öffnet wieder die Montage-Übersicht." className="btn" href="/fertigung/montage">Zurück zur Montage-Übersicht</Link>
      </div>
      <div className="print-doc zaehl" style={{ '--felder': felder } as CSSProperties}>
        <header className="zaehl-kopf">
          <div>
            <h1>Montage-Zählliste</h1>
            <p>
              Stand {dateTime(liste.stand)} · {zahl(liste.gesamt)} Stück offen in {zahl(liste.auftraege)}{' '}
              {liste.auftraege === 1 ? 'Fertigungsauftrag' : 'Fertigungsaufträgen'}
              {liste.angehalten > 0 && <> · {zahl(liste.angehalten)} Stück im Shop angehalten — nicht enthalten</>}
              {liste.ohne > 0 && <> · {zahl(liste.ohne)} Stück ohne Plate, PCB und Switches — nicht enthalten</>}
            </p>
          </div>
          <div className="zaehl-wer">
            Gezählt von <span /> Datum <span />
          </div>
        </header>

        {liste.gesamt === 0 ? (
          <p>Nichts offen — alle Fertigungsaufträge sind gebaut.</p>
        ) : (
          <>
            <section>
              <h2>1 · Plates mit Switches</h2>
              <p className="zaehl-hinweis">Welche Switches in welche Plate kommen — die Zahl hinter dem Namen ist das Soll.</p>
              {liste.plates.map((g) => <Gruppe key={g.schluessel} g={g} spalte="Switches" felder={felder} />)}
            </section>
            <section className="zaehl-neue-seite">
              <h2>2 · Units</h2>
              <p className="zaehl-hinweis">Eine Unit ist PCB + Plate + Switches — getrennt nach mit und ohne Split Space.</p>
              {liste.units.map((g) => <Gruppe key={g.schluessel} g={g} spalte="Switches · Split Space" felder={felder} />)}
            </section>
          </>
        )}
      </div>
    </>
  )
}
