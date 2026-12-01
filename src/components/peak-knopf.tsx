'use client'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { type ActionResult, isActionError, isActionInfo } from '@/modules/shared/action'
import type { CheckPunkt, PeakCheck, PeakZustand } from '@/modules/einstellungen/peak-logik'

/**
 * Peak-Modus in der Kopfzeile (Entscheidungslog 2026-11-29): der Knopf zeigt
 * den Zustand (aus, geplant, aktiv), das Panel plant ein Zeitfenster, lässt
 * den Vorab-Check laufen und schaltet bei grünem Licht ein.
 *
 * Öffnen läuft über das native popover-Attribut wie beim Fehler-Panel — der
 * erste Klick sitzt, auch bevor die Seite hydriert ist.
 */

interface Props {
  zustand: PeakZustand
  /** „Peak-Modus bis 18:00" / „Peak geplant ab 16:00 bis 18:00". */
  satz: string
  knopfText: string
  check: PeakCheck | null
  checkZeit: string | null
  starten: (p: { von: string | null; bis: string; trotzdem: boolean }) => Promise<ActionResult>
  pruefen: () => Promise<ActionResult>
  beenden: () => Promise<ActionResult>
}

const FARBE: Record<CheckPunkt['status'], string> = {
  ok: 'var(--success)',
  warnung: 'var(--warn)',
  fehler: 'var(--danger)',
}

/** Wert für <input type="datetime-local"> in der Ortszeit des Browsers. */
function lokal(d: Date): string {
  const z = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`
}

function ampelVon(punkte: readonly CheckPunkt[]): 'gruen' | 'gelb' | 'rot' {
  if (punkte.some((p) => p.status === 'fehler')) return 'rot'
  return punkte.some((p) => p.status === 'warnung') ? 'gelb' : 'gruen'
}

function CheckListe({ check, zeit }: { check: PeakCheck; zeit: string | null }) {
  const ampel = ampelVon(check.punkte)
  return (
    <div className="peak-check">
      <div className={`notice ${ampel === 'gruen' ? 'success' : ampel === 'gelb' ? 'warn' : 'danger'}`}>
        <strong>{ampel === 'gruen' ? 'Check grün' : ampel === 'gelb' ? 'Check gelb' : 'Check rot'}</strong>
        {ampel === 'gruen'
          ? ' — alle Punkte in Ordnung.'
          : ampel === 'gelb'
            ? ' — Bestellungen und Sperre funktionieren, daneben gibt es Hinweise (gelbe Punkte).'
            : ' — mindestens ein roter Punkt: Bestellungen oder die Sperre im Shop sind gefährdet.'}
        {zeit && <span className="small muted"> Geprüft {zeit}.</span>}
      </div>
      <ul className="peak-punkte">
        {check.punkte.map((p) => (
          <li key={p.schluessel}>
            <span className="led" style={{ background: FARBE[p.status] }} />
            <span>
              <strong>{p.name}</strong>
              <span className="small muted"> — {p.text}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function PeakKnopf({ zustand, satz, knopfText, check, checkZeit, starten, pruefen, beenden }: Props) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [von, setVon] = useState('')
  const [bis, setBis] = useState('')
  const [meldung, setMeldung] = useState<{ ok: boolean; text: string } | null>(null)
  // Ergebnis des zuletzt hier gelaufenen Checks — hat Vorrang vor dem gespeicherten.
  const [frisch, setFrisch] = useState<PeakCheck | null>(null)
  const [rot, setRot] = useState(false)

  const gezeigt = frisch ?? check
  const gezeigtZeit = frisch ? 'gerade eben' : checkZeit

  function lauf(aufruf: () => Promise<ActionResult>) {
    setMeldung(null)
    startTransition(async () => {
      try {
        const r = await aufruf()
        if (isActionError(r)) {
          setMeldung({ ok: false, text: r.error })
          return
        }
        const daten = (r && 'daten' in r ? r.daten : undefined) as
          | { check?: PeakCheck; eingeschaltet?: boolean; ampel?: string }
          | undefined
        if (daten?.check) setFrisch(daten.check)
        setRot(daten?.eingeschaltet === false)
        // Rot bleibt rot — auch wenn der Peak „trotzdem" eingeschaltet wurde.
        if (isActionInfo(r)) setMeldung({ ok: daten?.eingeschaltet !== false && daten?.ampel !== 'rot', text: r.info })
        router.refresh()
      } catch (err) {
        setMeldung({ ok: false, text: err instanceof Error ? err.message : 'Das hat nicht geklappt.' })
      }
    })
  }

  function einschalten(trotzdem: boolean) {
    if (!bis) {
      setMeldung({ ok: false, text: 'Bitte ein Ende angeben.' })
      return
    }
    const beginn = von ? new Date(von) : null
    lauf(() =>
      starten({
        von: beginn && Number.isFinite(beginn.getTime()) ? beginn.toISOString() : null,
        bis: new Date(bis).toISOString(),
        trotzdem,
      }),
    )
  }

  return (
    <>
      <button
        type="button"
        className={`small peak-knopf ${zustand}`}
        popoverTarget="peak-panel"
        title={satz}
        aria-label={`Peak-Modus: ${satz}`}
      >
        <span className={`led ${zustand === 'aktiv' ? 'on' : zustand === 'geplant' ? 'warn' : 'off'}`} />
        {knopfText}
      </button>

      <div
        id="peak-panel"
        popover="auto"
        className="ticket-panel peak-panel"
        role="dialog"
        aria-label="Peak-Modus"
        onToggle={(e) => {
          if ((e.nativeEvent as ToggleEvent).newState !== 'open') return
          setMeldung(null)
          setRot(false)
          // Vorbelegung erst beim Öffnen (Uhr des Browsers): ab jetzt, zwei Stunden.
          const jetzt = new Date()
          setVon(lokal(jetzt))
          setBis(lokal(new Date(jetzt.getTime() + 2 * 3_600_000)))
        }}
      >
        <div className="ticket-panel-head">
          <span>Peak-Modus</span>
          <button title="Schließt das Fenster." type="button" className="small" popoverTarget="peak-panel" popoverTargetAction="hide">
            Schließen
          </button>
        </div>

        <p className="small" style={{ margin: '0 0 10px' }}>
          <strong>{satz}.</strong> Im Peak hat der Shop-Weg Vorrang: Bestellungen, Reservierung, Sperre und
          Bestandsmeldungen laufen zuerst. Postfach, KI und Sendungsverfolgung ruhen und holen danach nach; Importe,
          Übernahmen und der KI-Chat sind gesperrt. Verkauf, Versand, Fertigung und Lager laufen normal.
        </p>

        {zustand === 'aus' ? (
          <>
            <div className="row">
              <label className="field">
                <span>Beginn</span>
                <input type="datetime-local" value={von} onChange={(e) => setVon(e.target.value)} />
              </label>
              <label className="field">
                <span>Ende</span>
                <input type="datetime-local" value={bis} onChange={(e) => setBis(e.target.value)} />
              </label>
            </div>
            <p className="small muted" style={{ margin: '0 0 10px' }}>
              Ein Beginn in der Vergangenheit heißt: ab sofort. Höchstens 12 Stunden — das Fenster endet von selbst.
            </p>
            <button title="Startet den Vorab-Check; ohne Rot wird der Peak eingeschaltet oder geplant." className="primary" type="button" disabled={pending} onClick={() => einschalten(false)}>
              {pending ? 'Check läuft …' : 'Check starten und einschalten'}
            </button>
            {rot && (
              <button
                type="button"
                disabled={pending}
                style={{ marginLeft: 8 }}
                title="Schaltet den Peak-Modus ein, obwohl der Check rote Punkte hat"
                onClick={() => einschalten(true)}
              >
                Trotz rotem Check einschalten
              </button>
            )}
          </>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button title="Wiederholt den Vorab-Check, ohne das Zeitfenster zu ändern." type="button" disabled={pending} onClick={() => lauf(pruefen)}>
              {pending ? 'Läuft …' : 'Check wiederholen'}
            </button>
            <button title="Beendet den laufenden Peak sofort oder verwirft den geplanten." type="button" disabled={pending} onClick={() => lauf(beenden)}>
              {zustand === 'aktiv' ? 'Peak beenden' : 'Planung verwerfen'}
            </button>
          </div>
        )}

        {meldung && (
          <div className={`notice ${meldung.ok ? 'success' : 'danger'}`} role="status" style={{ marginTop: 12 }}>
            {meldung.text}
          </div>
        )}

        {gezeigt && (zustand !== 'aus' || frisch) && <CheckListe check={gezeigt} zeit={gezeigtZeit} />}
      </div>
    </>
  )
}

/** Für alle ohne Schaltrecht: nur der Zustand, wenn ein Peak läuft oder geplant ist. */
export function PeakAnzeige({ zustand, satz, knopfText }: { zustand: PeakZustand; satz: string; knopfText: string }) {
  if (zustand === 'aus') return null
  return (
    <span className={`small peak-knopf peak-anzeige ${zustand}`} title={satz}>
      <span className={`led ${zustand === 'aktiv' ? 'on' : 'warn'}`} />
      {knopfText}
    </span>
  )
}
