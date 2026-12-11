'use client'
import { useEffect, useState, useTransition } from 'react'
import { type ActionResult, isActionError, isActionInfo } from '@/modules/shared/action'
import { zollAbfrageMelden } from './zoll-abfrage'

/**
 * Fehlerzeile: Leuchte plus Wort, dann die Meldung im Klartext. Bewusst
 * `.notice` und kein `.badge` — Badges sind Typenschilder für kurze
 * Zustandswörter, keine Behälter für Fließtext.
 */
function ErrorNotice({ message, style }: { message: string; style?: React.CSSProperties }) {
  return (
    <div className="notice danger" role="alert" style={{ marginBottom: 0, maxWidth: 460, ...style }}>
      <span className="led warn" style={{ marginRight: 6 }} />
      <span className="mono-label" style={{ marginRight: 6, color: 'inherit' }}>
        Fehler
      </span>
      {message}
    </div>
  )
}

/** Gegenstück zur Fehlerzeile: bestätigt, was die Aktion angelegt hat. */
function InfoNotice({ text, link, style }: { text: string; link?: string; style?: React.CSSProperties }) {
  return (
    <div className="notice success" role="status" style={{ marginBottom: 0, maxWidth: 460, ...style }}>
      <span className="led ok" style={{ marginRight: 6 }} />
      {text}
      {link && (
        <>
          {' '}
          <a href={link}>Öffnen</a>
        </>
      )}
    </div>
  )
}

/**
 * Schaltfläche für Server Actions: zeigt Fehler aus der Fachlogik direkt an,
 * statt sie in einer Fehlerseite verschwinden zu lassen. Genau diese
 * Meldungen ("Erledigte Transfers können nicht storniert werden") sind für
 * die Bedienung wichtig.
 */
export function ActionButton({
  action,
  children,
  confirm,
  className,
  disabled,
  title,
  linkOeffnen,
}: {
  action: () => Promise<ActionResult>
  children: React.ReactNode
  confirm?: string
  className?: string
  disabled?: boolean
  title?: string
  /** Liefert die Aktion einen Link (Druck ohne Drucker: PDF im Browser), ihn sofort im neuen Tab öffnen. */
  linkOeffnen?: boolean
}) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<{ text: string; link?: string } | null>(null)

  function run() {
    if (confirm && !window.confirm(confirm)) return
    setError(null)
    setInfo(null)
    startTransition(async () => {
      try {
        // Fachliche Fehler kommen als Rückgabewert (Next.js schwärzt geworfene
        // Fehler im Produktionsbau), technische weiterhin als Ausnahme.
        const result = await action()
        if (isActionError(result)) setError(result.error)
        else if (isActionInfo(result)) {
          // Der Link in der Meldung bleibt stehen — er fängt Popup-Blocker ab.
          if (linkOeffnen && result.link) window.open(result.link, '_blank', 'noopener')
          setInfo({ text: result.info, link: result.link })
          zollAbfrageMelden(result)
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Aktion fehlgeschlagen')
      }
    })
  }

  return (
    <>
      {/* Beschriftung bleibt stehen, die Leuchte zeigt den laufenden Vorgang —
          so springt die Knopfbreite nicht und der Zustand hat ein Zeichen.
          Die Leuchte trägt bewusst NICHT `.led.on`: auf der Primärtaste stünde
          dann der Akzent auf dem Akzent und der Punkt wäre unsichtbar. Mit
          `currentColor` nimmt sie die Schriftfarbe der jeweiligen Taste an —
          weiß auf Primär, --text auf neutral, --danger auf der roten. */}
      <button type="button" className={className} onClick={run} disabled={disabled || pending} title={title}>
        {pending && <span className="led" style={{ background: 'currentColor' }} />}
        {children}
      </button>
      {error && <ErrorNotice message={error} />}
      {info && <InfoNotice text={info.text} link={info.link} />}
    </>
  )
}

/** Formular mit Server Action inkl. sichtbarer Fehlermeldung. */
export function ActionForm({
  action,
  children,
  className,
  style,
  linkOeffnen,
  behalten,
  ungespeichertHinweis,
}: {
  action: (formData: FormData) => Promise<ActionResult>
  children: React.ReactNode
  className?: string
  style?: React.CSSProperties
  /** Liefert die Aktion einen Link (Druck ohne Drucker: PDF im Browser), ihn sofort im neuen Tab öffnen. */
  linkOeffnen?: boolean
  /** Eingaben nach Erfolg stehen lassen (z. B. Etiketten-Anzahlen für einen zweiten Druck). */
  behalten?: boolean
  /**
   * Bearbeitungsformulare mit eigenem „Speichern" neben anderen Knöpfen
   * (Entscheidungslog 2026-10-15): geänderte Eingaben werden als „noch nicht
   * gespeichert" markiert, und das Verlassen der Seite fragt nach — Tippen
   * und dann woanders klicken verliert sonst stumm alles.
   */
  ungespeichertHinweis?: boolean
}) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<{ text: string; link?: string } | null>(null)
  const [geaendert, setGeaendert] = useState(false)

  useEffect(() => {
    if (!ungespeichertHinweis || !geaendert) return
    const warnen = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', warnen)
    return () => window.removeEventListener('beforeunload', warnen)
  }, [ungespeichertHinweis, geaendert])

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    // Der geklickte Knopf reist mit (name/value) — so kann ein Formular
    // „Speichern" und „Senden" anbieten (Mail-Entwurf, 0094).
    const data = new FormData(form, (e.nativeEvent as SubmitEvent).submitter)
    setError(null)
    setInfo(null)
    startTransition(async () => {
      try {
        const result = await action(data)
        if (isActionError(result)) {
          setError(result.error)
          return                    // Eingaben stehen lassen, damit nichts verloren geht
        }
        if (isActionInfo(result)) {
          if (linkOeffnen && result.link) window.open(result.link, '_blank', 'noopener')
          setInfo({ text: result.info, link: result.link })
          zollAbfrageMelden(result)
        }
        setGeaendert(false)
        if (!behalten) form.reset()
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Aktion fehlgeschlagen')
      }
    })
  }

  return (
    <form
      onSubmit={onSubmit}
      onChange={ungespeichertHinweis ? () => setGeaendert(true) : undefined}
      className={className}
      style={style}
    >
      <fieldset disabled={pending} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        {children}
      </fieldset>
      {ungespeichertHinweis && geaendert && !pending && (
        <div className="small" role="status" style={{ marginTop: 6, color: 'var(--warn)' }}>
          <span className="led warn" /> Änderungen noch nicht gespeichert — „Speichern" drücken, sonst gehen sie verloren.
        </div>
      )}
      {error && <ErrorNotice message={error} style={{ marginTop: 8 }} />}
      {info && <InfoNotice text={info.text} link={info.link} style={{ marginTop: 8 }} />}
    </form>
  )
}
