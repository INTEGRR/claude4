'use client'
import { useEffect, useRef, useState } from 'react'
import { type ActionResult, isActionError, isActionInfo } from '@/modules/shared/action'

/**
 * Zoll-Abfrage außerhalb des Packtischs (Entscheidungslog 2026-12-11): nach
 * „Label erstellen" für eine Drittland-Sendung fragt ein Dialog blinkend ab,
 * ob das Zolldokument (CN23) gedruckt wurde und klebt. Die Aktion meldet das
 * CN23 strukturiert (`daten.zolldokument`); ActionForm/ActionButton reichen
 * es als Fensterereignis weiter, weil die Zeile der Versandliste nach dem
 * Label neu gezeichnet wird und ihre eigene Meldung dabei verliert.
 */

const EREIGNIS = 'krnl:zolldokument'

interface ZollFall {
  pickingId: string
  nummer: string
}

/** Von ActionForm/ActionButton nach jeder Erfolgsmeldung gerufen. */
export function zollAbfrageMelden(result: ActionResult) {
  if (!result || !('daten' in result) || !result.daten?.zolldokument) return
  const pickingId = String(result.daten.pickingId ?? '')
  if (!pickingId) return
  const fall: ZollFall = { pickingId, nummer: String(result.daten.nummer ?? '') }
  window.dispatchEvent(new CustomEvent<ZollFall>(EREIGNIS, { detail: fall }))
}

export function ZollAbfrage({
  drucken,
}: {
  /** Server-Aktion: druckt nur das CN23 der Lieferung noch einmal. */
  drucken: (pickingId: string) => Promise<ActionResult>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [faelle, setFaelle] = useState<ZollFall[]>([])
  const [druckt, setDruckt] = useState(false)
  const [meldung, setMeldung] = useState<{ text: string; ton: 'ok' | 'warn' | 'error'; link?: string } | null>(null)
  const fall = faelle[0]

  useEffect(() => {
    function onZoll(e: Event) {
      const neu = (e as CustomEvent<ZollFall>).detail
      setFaelle((alt) => (alt.some((f) => f.pickingId === neu.pickingId) ? alt : [...alt, neu]))
    }
    window.addEventListener(EREIGNIS, onZoll)
    return () => window.removeEventListener(EREIGNIS, onZoll)
  }, [])

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (fall && !d.open) d.showModal()
    if (!fall && d.open) d.close()
  }, [fall])

  function bestaetigen() {
    setMeldung(null)
    setFaelle((alt) => alt.slice(1))
  }

  async function erneutDrucken() {
    if (!fall || druckt) return
    setDruckt(true)
    try {
      const result = await drucken(fall.pickingId)
      if (isActionError(result)) setMeldung({ text: result.error, ton: 'error' })
      else if (isActionInfo(result)) {
        if (result.link) window.open(result.link, '_blank', 'noopener')
        const wartete = Boolean('daten' in result && (result.daten as Record<string, unknown> | undefined)?.wartete)
        setMeldung({ text: result.info, ton: wartete || result.link ? 'warn' : 'ok', link: result.link })
      }
    } catch (err) {
      setMeldung({ text: err instanceof Error ? err.message : 'Druck fehlgeschlagen', ton: 'error' })
    } finally {
      setDruckt(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="zoll-dialog"
      // Esc schließt nicht still: bestätigt wird nur mit dem Knopf.
      onCancel={(e) => e.preventDefault()}
    >
      {fall && (
        <>
          <div className="packtisch-mehr-warnung" role="alert">
            <strong>Zolldokument (CN23) gedruckt?</strong>
            <span>
              <span className="mono">{fall.nummer}</span> geht ins Zoll-Ausland. Das Zolldokument kommt aus
              dem A4-Drucker — bitte ankleben. Nichts gekommen? „Erneut drucken" druckt nur das
              Zolldokument, das Label bleibt.
            </span>
          </div>
          {meldung && (
            <div
              className={`notice ${meldung.ton === 'ok' ? 'success' : meldung.ton === 'warn' ? 'warn' : 'danger'}`}
              role="status"
              style={{ marginBottom: 0 }}
            >
              {meldung.text}
              {meldung.link && (
                <>
                  {' '}
                  <a href={meldung.link} target="_blank" rel="noopener">
                    Öffnen
                  </a>
                </>
              )}
            </div>
          )}
          <div className="actions" style={{ gap: 12, justifyContent: 'flex-end' }}>
            <button
              title="Druckt nur das Zolldokument (CN23) noch einmal — kein neues Label, keine neue Buchung."
              type="button"
              onClick={() => void erneutDrucken()}
              disabled={druckt}
            >
              {druckt ? 'Druckt…' : 'Erneut drucken'}
            </button>
            <button
              title="Bestätigt, dass das Zolldokument (CN23) am Paket klebt."
              type="button"
              className="primary"
              onClick={bestaetigen}
              autoFocus
            >
              OK, klebt
            </button>
          </div>
        </>
      )}
    </dialog>
  )
}
