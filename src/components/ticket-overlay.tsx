'use client'
import { useRef, useState, useTransition } from 'react'
import { usePathname } from 'next/navigation'
import { ticketMelden } from '@/app/(erp)/tickets/actions'
import { isActionError, isActionInfo } from '@/modules/shared/action'
import { Auswahl } from '@/components/auswahl'

/**
 * Fehler melden, ohne die Arbeit zu verlassen: ein Knopf in der Kopfleiste
 * (seit 2026-10-18, vorher ein Reiter am rechten Rand) fährt ein Panel aus,
 * die Seite ist aus dem aktuellen Pfad
 * vorbelegt. Nach dem Absenden bleibt man, wo man war — das Ticket bestätigt
 * sich mit Nummer und Link im Panel.
 *
 * Öffnen/Schließen läuft über das NATIVE popover-Attribut, nicht über
 * React-State: die dynamischen Seiten hydrieren spürbar spät, und ein
 * onClick-Knopf ist bis dahin tot ("öffnet erst nach dem dritten Klick").
 * Das Popover schaltet der Browser selbst — der erste Klick sitzt, auch
 * bevor irgendein JavaScript geladen ist.
 */
export function TicketOverlay({ ticketsSichtbar = true }: {
  /** Ohne Zugriff auf die Ticketliste (Werker-Sicht) bleibt es bei der Nummer — kein Link ins Leere. */
  ticketsSichtbar?: boolean
}) {
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()
  const titelRef = useRef<HTMLInputElement>(null)
  const [ergebnis, setErgebnis] = useState<
    { ok: boolean; text: string; link?: string } | null
  >(null)

  function absenden(form: HTMLFormElement) {
    const daten = new FormData(form)
    startTransition(async () => {
      try {
        const result = await ticketMelden(daten)
        if (isActionError(result)) {
          setErgebnis({ ok: false, text: result.error })
        } else if (isActionInfo(result)) {
          setErgebnis({ ok: true, text: result.info, link: result.link })
          form.reset()
        }
      } catch (err) {
        setErgebnis({
          ok: false,
          text: err instanceof Error ? err.message : 'Verbindungsfehler',
        })
      }
    })
  }

  return (
    <>
      <button title="Öffnet das Formular zum Melden eines Fehlers." type="button" className="small ticket-tab fehler-knopf" popoverTarget="fehler-panel">
        Fehler melden
      </button>

      <div
        id="fehler-panel"
        popover="auto"
        className="ticket-panel"
        role="dialog"
        aria-label="Fehler melden"
        onToggle={(e) => {
          if ((e.nativeEvent as ToggleEvent).newState === 'open') {
            setErgebnis(null)
            titelRef.current?.focus()
          }
        }}
      >
        <div className="ticket-panel-head">
          <span>Fehler melden</span>
          <button title="Schließt das Fenster."
            type="button"
            className="small"
            popoverTarget="fehler-panel"
            popoverTargetAction="hide"
          >
            Schließen
          </button>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            absenden(e.currentTarget)
          }}
        >
          <label className="field">
            <span>Was geht schief? (kurz)</span>
            <input name="titel" required maxLength={200} ref={titelRef} />
          </label>
          <div className="row">
            <label className="field">
              <span>Schwere</span>
              <Auswahl name="schwere" defaultValue="stoerend">
                <option value="kritisch">kritisch — blockiert</option>
                <option value="stoerend">störend — Umweg nötig</option>
                <option value="kosmetisch">kosmetisch</option>
              </Auswahl>
            </label>
            <label className="field">
              <span>Seite</span>
              {/* Vorbelegt mit dem Ort des Geschehens — genau dafür ist das Overlay da. */}
              <input className="mono" name="seite" defaultValue={pathname ?? ''} key={pathname} />
            </label>
          </div>
          <label className="field">
            <span>Was ist passiert, was hast du erwartet?</span>
            <textarea name="beschreibung" rows={4} maxLength={4000} />
          </label>
          <button title="Legt ein Ticket mit der Fehlermeldung an." className="primary" type="submit" disabled={pending}>
            {pending && <span className="led" style={{ background: 'currentColor' }} />}
            Melden
          </button>
        </form>

        {ergebnis && (
          <div
            className={`notice ${ergebnis.ok ? 'success' : 'danger'}`}
            style={{ marginTop: 10, marginBottom: 0 }}
          >
            {ergebnis.text} {ergebnis.link && ticketsSichtbar && <a href={ergebnis.link}>Ticket öffnen</a>}
          </div>
        )}
      </div>
    </>
  )
}
