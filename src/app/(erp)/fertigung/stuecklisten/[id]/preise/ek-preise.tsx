'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { TableWrap } from '@/components/ui'
import type { ActionResult } from '@/modules/shared/action'
import { money, qty } from '@/modules/shared/format'
import { zahlAlsText, zahlAusText } from '@/modules/finanzen/import-format'
import { preiseAusText } from '@/modules/finanzen/ek-preise'

export interface EkTeil {
  template_id: string
  name: string
  skus: string | null
  /** Aktive Varianten des Artikels — der Preis gilt für alle. */
  varianten: number
  menge_min: number
  menge_max: number
  ek: number
  bestand: number
  wert: number
  lagerartikel: boolean
  /** Hat eine eigene Stückliste — sein Preis ergibt sich sonst aus deren Teilen. */
  baugruppe: boolean
}

/**
 * Die Preisliste einer Stückliste: je Teil ein Eingabefeld, gespeichert wird
 * alles Geänderte in einem Zug. Ein leeres Feld heißt „nicht ändern" — ein
 * Preis verschwindet nicht versehentlich.
 */
export function EkPreise({
  teile,
  darfSpeichern,
  speichern,
}: {
  teile: EkTeil[]
  darfSpeichern: boolean
  speichern: (preise: { template_id: string; preis: number }[]) => Promise<ActionResult>
}) {
  const router = useRouter()
  const [laeuft, starten] = useTransition()
  const [eingaben, setEingaben] = useState<Record<string, string>>({})
  const [fehler, setFehler] = useState<string | null>(null)
  const [meldung, setMeldung] = useState<string | null>(null)
  const [einfuegen, setEinfuegen] = useState('')

  /** Der Text im Feld: die Eingabe, sonst der gespeicherte Preis (leer, solange keiner da ist). */
  const feld = (t: EkTeil) => eingaben[t.template_id] ?? (t.ek > 0 ? zahlAlsText(t.ek) : '')

  /** Der neue Preis eines Teils — null, wenn nichts (Gültiges) geändert wurde. */
  function neu(t: EkTeil): number | null {
    const text = eingaben[t.template_id]
    if (text === undefined || text.trim() === '') return null
    const roh = zahlAusText(text)
    if (Number.isNaN(roh) || roh < 0) return null
    // Der Einkaufspreis wird auf den Cent geführt.
    const zahl = Math.round(roh * 100) / 100
    return Math.abs(zahl - t.ek) < 0.000001 ? null : zahl
  }

  /** Mehr als zwei Nachkommastellen eingegeben: sagen, was gespeichert wird. */
  function gerundet(t: EkTeil): number | null {
    const roh = zahlAusText(eingaben[t.template_id] ?? '')
    if (Number.isNaN(roh) || roh < 0) return null
    const zahl = Math.round(roh * 100) / 100
    return Math.abs(zahl - roh) > 0.0000001 ? zahl : null
  }

  const ungueltig = teile.filter((t) => {
    const text = eingaben[t.template_id]
    if (text === undefined || text.trim() === '') return false
    const zahl = zahlAusText(text)
    return Number.isNaN(zahl) || zahl < 0
  })
  const aenderungen = teile.flatMap((t) => {
    const preis = neu(t)
    return preis === null ? [] : [{ template_id: t.template_id, preis }]
  })

  function absenden() {
    setFehler(null)
    setMeldung(null)
    if (ungueltig.length > 0) {
      setFehler(`Kein gültiger Preis bei: ${ungueltig.map((t) => t.name).join(', ')}.`)
      return
    }
    if (aenderungen.length === 0) return
    starten(async () => {
      const r = await speichern(aenderungen)
      if (r && 'error' in r) {
        setFehler(r.error)
        return
      }
      setMeldung(r && 'info' in r ? r.info : 'Gespeichert.')
      setEingaben({})
      router.refresh()
    })
  }

  function listeUebernehmen() {
    setFehler(null)
    setMeldung(null)
    const { treffer, unbekannt, unlesbar } = preiseAusText(
      einfuegen,
      teile.map((t) => ({ template_id: t.template_id, skus: t.skus, name: t.name })),
    )
    if (treffer.length > 0) {
      setEingaben((e) => ({
        ...e,
        ...Object.fromEntries(treffer.map((x) => [x.template_id, zahlAlsText(x.preis)])),
      }))
    }
    const hinweise = [
      treffer.length > 0
        ? `${treffer.length} ${treffer.length === 1 ? 'Preis' : 'Preise'} in die Liste eingetragen — bitte prüfen und speichern.`
        : null,
      unbekannt.length > 0 ? `Nicht in dieser Stückliste: ${unbekannt.join(', ')}.` : null,
      unlesbar.length > 0 ? `Nicht lesbar: ${unlesbar.join(' · ')}.` : null,
    ].filter(Boolean)
    if (unbekannt.length > 0 || unlesbar.length > 0 || treffer.length === 0) {
      setFehler(hinweise.join(' ') || 'Keine Preiszeile gefunden.')
    } else {
      setMeldung(hinweise.join(' '))
      setEinfuegen('')
    }
  }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <p className="small muted" style={{ margin: 0, maxWidth: '100ch' }}>
        Preis in Euro je Stück, netto, auf den Cent. Er gilt für den Artikel in allen Stücklisten. Beim Speichern wird
        vorhandener Bestand zum neuen Preis bewertet — Mengen ändern sich nicht. Ein leeres Feld bleibt, wie es ist.
      </p>

      {fehler && <div className="notice danger">{fehler}</div>}
      {meldung && !fehler && <div className="notice success">{meldung}</div>}

      <TableWrap>
        <table>
          <thead>
            <tr>
              <th>Teil</th>
              <th style={{ textAlign: 'right' }}>je Stück</th>
              <th style={{ textAlign: 'right' }}>Bestand</th>
              <th style={{ textAlign: 'right' }}>Wert heute</th>
              <th style={{ textAlign: 'right' }}>EK-Preis (€)</th>
              <th style={{ textAlign: 'right' }}>Wert neu</th>
            </tr>
          </thead>
          <tbody>
            {teile.map((t) => {
              const preis = neu(t)
              const falsch = ungueltig.includes(t)
              return (
                <tr key={t.template_id}>
                  <td>
                    {t.skus && <span className="mono muted">{t.skus} </span>}
                    <Link href={`/produkte/${t.template_id}`}>{t.name}</Link>
                    {t.varianten > 1 && <span className="small muted"> · gilt für alle {t.varianten} Varianten</span>}
                    {t.baugruppe && <span className="small muted"> · hat eine eigene Stückliste</span>}
                  </td>
                  <td className="mono muted" style={{ textAlign: 'right' }}>
                    {t.menge_min === t.menge_max ? qty(t.menge_max) : `${qty(t.menge_min)}–${qty(t.menge_max)}`}
                  </td>
                  <td className="mono" style={{ textAlign: 'right' }}>{qty(t.bestand)}</td>
                  <td className="mono muted" style={{ textAlign: 'right' }}>{money(t.wert)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <input
                      inputMode="decimal"
                      aria-label={`EK-Preis ${t.name}`}
                      aria-invalid={falsch || undefined}
                      value={feld(t)}
                      placeholder="—"
                      disabled={!darfSpeichern || laeuft}
                      onChange={(e) => setEingaben((x) => ({ ...x, [t.template_id]: e.target.value }))}
                      style={{ width: 110, textAlign: 'right', borderColor: falsch ? 'var(--danger)' : undefined }}
                    />
                    {gerundet(t) !== null && (
                      <div className="small muted">wird {zahlAlsText(gerundet(t) as number)} (auf den Cent)</div>
                    )}
                  </td>
                  <td className="mono" style={{ textAlign: 'right' }}>
                    {preis !== null && preis > 0 && t.lagerartikel && t.bestand > 0 ? (
                      <strong>{money(t.bestand * preis)}</strong>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </TableWrap>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button title="Speichert die geänderten Einkaufspreise und bewertet den Bestand neu."
          type="button"
          className="primary"
          disabled={!darfSpeichern || laeuft || aenderungen.length === 0}
          onClick={absenden}
        >
          {laeuft
            ? 'Speichere …'
            : aenderungen.length === 0
              ? 'Nichts geändert'
              : `${aenderungen.length} ${aenderungen.length === 1 ? 'Preis' : 'Preise'} speichern`}
        </button>
        {aenderungen.length > 0 && (
          <button title="Verwirft die noch nicht gespeicherten Preisänderungen." type="button" disabled={laeuft} onClick={() => setEingaben({})}>
            Verwerfen
          </button>
        )}
        {!darfSpeichern && <span className="small muted">Zum Speichern fehlt Ihrer Rolle das Recht auf Produkte.</span>}
      </div>

      {darfSpeichern && (
        <details>
          <summary className="small">Preise aus einer Liste einfügen (z. B. aus Excel kopiert)</summary>
          <div style={{ display: 'grid', gap: 8, marginTop: 8, maxWidth: 560 }}>
            <textarea
              rows={6}
              value={einfuegen}
              onChange={(e) => setEinfuegen(e.target.value)}
              placeholder={'PCB-HE-1800-001\t45\nCS-1800-BLK-001; 38,50\nMP-P-1800-001: 10'}
              aria-label="Preisliste: Artikelnummer und Preis je Zeile"
            />
            <div>
              <button title="Trägt die Preise aus dem Text in die Liste ein, noch ohne zu speichern." type="button" disabled={einfuegen.trim() === ''} onClick={listeUebernehmen}>
                In die Liste eintragen
              </button>{' '}
              <span className="small muted">Eine Zeile je Teil: Artikelnummer, dann der Preis. Gespeichert wird erst oben.</span>
            </div>
          </div>
        </details>
      )}
    </div>
  )
}
