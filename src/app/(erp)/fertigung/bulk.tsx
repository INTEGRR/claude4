'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { bulkEtiketten, bulkStart, bulkZettel } from './actions'
import { isActionError } from '@/modules/shared/action'
import { Badge, HaltMarke, Ueberfaellig } from '@/components/ui'
import { date, qty } from '@/modules/shared/format'

/**
 * Die Auftragsliste mit Bulk-Bahnhof (BUG/00003): startbare Aufträge
 * (bestätigt + Material vollständig reserviert) sind anhakbar, „Alle
 * auswählen" nimmt die gefilterte Liste. Der Abschluss ist eine
 * 2-Stufen-Maske: erst gehen die Zettel an die Druckbrücke (oder als
 * Sammeldruck in den Tab), und erst wenn der Druck bestätigt ist, wird
 * „Produktion starten" frei — gestartet wird über die Registry-Aktion,
 * die nicht mehr Startbares überspringt und namentlich meldet.
 */

export interface BulkZeile {
  id: string
  number: string
  product: string
  qty_to_produce: number
  qty_produced: number
  state: string
  scheduled_date: string
  sales_order_number: string | null
  sales_order_id: string | null
  template_id: string
  lieferung_id: string | null
  lieferung_number: string | null
  missing: number
  /** Nummerierte Auflage (0144): „Founders Edition Nr. 17" — null ohne Auflage. */
  auflage?: string | null
  /** Im Shop angehalten (2026-11-29): Grund und Notiz — null, wenn frei. Angehaltenes wird weder gedruckt noch gestartet. */
  halt?: string | null
}

/** Grund des Halts, solange der Fertigungsauftrag offen ist — sonst null (keine Marke). */
const haltVon = (r: BulkZeile) => (r.halt && r.state !== 'done' && r.state !== 'cancel' ? r.halt : null)

type Stufe = 'auswahl' | 'gedruckt' | 'startet'

/** Sitzungsablage-Schlüssel für Auswahl + Druckstufe (überlebt den Sammeldruck-Umweg). */
const ABLAGE = 'fertigung-bulk'

export function FertigungBulk({ rows, siehtProdukte = true, schluessel, koepfe }: {
  rows: BulkZeile[]
  /** Werker-Sicht (2026-11-29): ohne Zugriff auf Produkte bleibt der Name Text. */
  siehtProdukte?: boolean
  /**
   * Filterleiste (2026-12-06): die Adresse der angezeigten Liste (Filter,
   * Sortierung, Seite). Ändert sie sich, leeren sich Auswahl und Druckstufe —
   * sonst blieben Haken an Aufträgen stehen, die nicht mehr angezeigt werden.
   * Die Sitzungsablage gilt nur für dieselbe Adresse. Ohne: wie bisher.
   */
  schluessel?: string
  /** Spaltenköpfe mit Sortier-Link (Filterleiste), je Spalte; sonst Text. */
  koepfe?: Partial<Record<'nummer' | 'produkt' | 'menge' | 'status' | 'material' | 'auftrag' | 'termin', React.ReactNode>>
}) {
  const router = useRouter()
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set())
  const [stufe, setStufe] = useState<Stufe>('auswahl')
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean; link?: string } | null>(null)
  const geladen = useRef(false)
  const [letzterSchluessel, setLetzterSchluessel] = useState(schluessel)
  if (letzterSchluessel !== schluessel) {
    setLetzterSchluessel(schluessel)
    setGewaehlt(new Set())
    setStufe('auswahl')
    setMeldung(null)
  }

  const startbar = (r: BulkZeile) => r.state === 'confirmed' && r.missing === 0 && !r.halt
  const startbare = rows.filter(startbar)
  const auswahl = [...gewaehlt].filter((id) => rows.some((r) => r.id === id && startbar(r)))

  // Auswahl + Druckstufe überleben die Navigation zum Sammeldruck und
  // zurück (Sitzungsablage je Tab, Muster des KI-Chats) — sonst wäre nach
  // „Zurück zur Fertigung" die bestätigte Druckstufe verloren und
  // „Produktion starten" bliebe grundlos gesperrt.
  useEffect(() => {
    try {
      const roh = sessionStorage.getItem(ABLAGE)
      if (roh) {
        const daten = JSON.parse(roh) as { auswahl?: string[]; stufe?: string; schluessel?: string }
        // Mit Filterleiste nur für dieselbe Liste (Filter, Sortierung, Seite).
        if (schluessel !== undefined && daten.schluessel !== schluessel) sessionStorage.removeItem(ABLAGE)
        else if (Array.isArray(daten.auswahl) && daten.auswahl.length > 0) {
          setGewaehlt(new Set(daten.auswahl.filter((id) => typeof id === 'string')))
          if (daten.stufe === 'gedruckt') setStufe('gedruckt')
        }
      }
    } catch {
      // Ohne Ablage (Privatmodus o. Ä.) startet die Auswahl einfach leer.
    }
    geladen.current = true
    // Nur beim ersten Laden — ein späterer Wechsel der Adresse leert oben.
  }, [])
  useEffect(() => {
    if (!geladen.current) return
    try {
      if (gewaehlt.size === 0) sessionStorage.removeItem(ABLAGE)
      else {
        sessionStorage.setItem(
          ABLAGE,
          JSON.stringify({ auswahl: [...gewaehlt], stufe: stufe === 'gedruckt' ? 'gedruckt' : 'auswahl', schluessel }),
        )
      }
    } catch {
      // Speichern ist Komfort — ohne Ablage funktioniert der Ablauf im Tab.
    }
  }, [gewaehlt, stufe, schluessel])

  const umschalten = (id: string) => {
    // Jede Änderung der Auswahl entwertet eine schon bestätigte Druckstufe.
    setStufe('auswahl')
    setGewaehlt((s) => {
      const neu = new Set(s)
      if (neu.has(id)) neu.delete(id)
      else neu.add(id)
      return neu
    })
  }

  const alle = () => {
    setStufe('auswahl')
    setGewaehlt((s) =>
      s.size >= startbare.length ? new Set() : new Set(startbare.map((r) => r.id)),
    )
  }

  const formdaten = () => {
    const fd = new FormData()
    for (const id of auswahl) fd.append('ids', id)
    return fd
  }

  async function drucken() {
    setMeldung(null)
    const result = await bulkZettel(formdaten())
    if (isActionError(result)) {
      setMeldung({ text: result.error, fehler: true })
      return
    }
    setStufe('gedruckt')
    if (result && 'info' in result) {
      setMeldung({ text: result.info, fehler: false })
      if (result.link) {
        // PDF-Modus: Sammeldruck im SELBEN Tab — ein Popup würde geblockt,
        // und der Rückweg „Zurück zur Fertigung" findet die Auswahl über
        // die Sitzungsablage wieder. Direkt schreiben, damit der Stand vor
        // der Navigation sicher liegt.
        try {
          sessionStorage.setItem(ABLAGE, JSON.stringify({ auswahl, stufe: 'gedruckt', schluessel }))
        } catch {
          // Ohne Ablage geht nur der Umweg über erneutes Auswählen.
        }
        router.push(result.link)
      }
    }
  }

  // Etiketten sind unabhängig von der Druckstufe: sie ändern nichts am
  // Ablauf Zettel → Start, deshalb ohne Stufenwechsel.
  async function etiketten() {
    setMeldung(null)
    const result = await bulkEtiketten(formdaten())
    if (isActionError(result)) {
      setMeldung({ text: result.error, fehler: true })
      return
    }
    if (result && 'info' in result) {
      // Ohne Drucker: PDF sofort im Tab; der Link in der Meldung fängt
      // Popup-Blocker ab.
      if (result.link) window.open(result.link, '_blank', 'noopener')
      setMeldung({ text: result.info, fehler: false, link: result.link })
    }
  }

  async function starten() {
    setStufe('startet')
    setMeldung(null)
    const result = await bulkStart(formdaten())
    if (isActionError(result)) {
      setStufe('gedruckt')
      setMeldung({ text: result.error, fehler: true })
      return
    }
    setMeldung({
      text: result && 'info' in result ? result.info : 'Produktion gestartet.',
      fehler: false,
    })
    setGewaehlt(new Set())
    setStufe('auswahl')
    try {
      sessionStorage.removeItem(ABLAGE)
    } catch {
      // nichts zu tun
    }
    router.refresh()
  }

  return (
    <>
      {/* Bulk-Bahnhof: erscheint, sobald etwas auswählbar ist. */}
      {startbare.length > 0 && (
        <div className="actions" style={{ padding: '0 12px 12px', flexWrap: 'wrap' }}>
          <button title="Wählt alle startbaren Aufträge aus oder leert die Auswahl." type="button" className="small" onClick={alle}>
            {auswahl.length >= startbare.length ? 'Auswahl leeren' : `Alle ${startbare.length} startbaren auswählen`}
          </button>
          <span className="mono-label">{auswahl.length} ausgewählt</span>
          <button title="Druckt die Fertigungszettel der Auswahl; danach wird der Start frei."
            type="button"
            className="small"
            disabled={auswahl.length === 0}
            onClick={() => void drucken()}
          >
            1. Zettel drucken
          </button>
          <button
            type="button"
            className="small"
            disabled={auswahl.length === 0}
            onClick={() => void etiketten()}
            title="Fertigungsetiketten der Auswahl am Etikettendrucker des Arbeitsplatzes"
          >
            Etiketten drucken
          </button>
          <button
            type="button"
            className="primary small"
            disabled={stufe !== 'gedruckt' || auswahl.length === 0}
            onClick={() => void starten()}
            title={
              stufe === 'gedruckt'
                ? 'Startet die ausgewählten Aufträge — nicht mehr startbare werden übersprungen.'
                : 'Erst die Zettel drucken — dann wird der Start frei'
            }
          >
            {stufe === 'startet' ? 'Startet…' : '2. Druck ok — Produktion starten'}
          </button>
        </div>
      )}
      {meldung && (
        <div className={`notice ${meldung.fehler ? 'danger' : 'ok'}`} style={{ margin: '0 12px 12px' }}>
          {meldung.text}
          {meldung.link && (
            <>
              {' '}
              <a href={meldung.link} target="_blank" rel="noopener">
                PDF öffnen
              </a>
            </>
          )}
        </div>
      )}

      <table>
        <thead>
          <tr>
            {startbare.length > 0 && <th style={{ width: 34 }} aria-label="Auswahl" />}
            <th>{koepfe?.nummer ?? 'Nummer'}</th>
            <th>{koepfe?.produkt ?? 'Produkt'}</th>
            <th className="num">{koepfe?.menge ?? 'Menge'}</th>
            <th>{koepfe?.status ?? 'Status'}</th>
            <th>{koepfe?.material ?? 'Material'}</th>
            <th>{koepfe?.auftrag ?? 'Auftrag'}</th>
            <th>{koepfe?.termin ?? 'Termin'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              {startbare.length > 0 && (
                <td data-label="">
                  <input title="Wählt den Auftrag für Zetteldruck und Produktionsstart aus."
                    type="checkbox"
                    aria-label={`${r.number} auswählen`}
                    checked={gewaehlt.has(r.id) && startbar(r)}
                    disabled={!startbar(r)}
                    onChange={() => umschalten(r.id)}
                  />
                </td>
              )}
              <td className="mono"><Link href={`/fertigung/${r.id}`}>{r.number}</Link></td>
              <td>
                {siehtProdukte ? <Link href={`/produkte/${r.template_id}`}>{r.product}</Link> : r.product}
                {r.auflage && <> <span className="badge info">{r.auflage}</span></>}
              </td>
              <td className="num mono">
                {qty(r.qty_produced)} / {qty(r.qty_to_produce)}
              </td>
              <td>
                {/* Im Shop angehalten (Entscheidungslog 2026-12-06): rote Marke bei der Statusmarke, die dann neutral wird. */}
                <Badge state={r.state} kind="mo" href={`/fertigung/${r.id}`} neutral={!!haltVon(r)} />
                <HaltMarke grund={haltVon(r)} />
              </td>
              <td>
                {r.state === 'done' || r.state === 'cancel' ? (
                  <span className="muted small">—</span>
                ) : r.missing > 0 ? (
                  <Link
                    className="badge warn"
                    href={`/fertigung/${r.id}#komponenten`}
                    title="Fehlende Komponenten am Auftrag ansehen"
                  >
                    {r.missing} fehlt
                  </Link>
                ) : (
                  <span className="badge success">vollständig</span>
                )}
              </td>
              <td className="mono">
                {r.sales_order_id ? (
                  <Link href={`/verkauf/${r.sales_order_id}`}>{r.sales_order_number}</Link>
                ) : (
                  <span className="muted">—</span>
                )}
                {r.lieferung_id && (
                  <div className="small">
                    <Link href={`/lager/${r.lieferung_id}`} title="Lieferung zum Auftrag">
                      {r.lieferung_number}
                    </Link>
                  </div>
                )}
              </td>
              <td className="mono nowrap">
                {date(r.scheduled_date)}{' '}
                <Ueberfaellig termin={r.scheduled_date} erledigt={r.state === 'done' || r.state === 'cancel'} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  )
}
