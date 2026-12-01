'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { FlowDiagramm } from '@/modules/prozesse/flow-layout'
import { ProzessFlow } from '@/components/prozess-flow'
import { MaskenVorschau } from '@/components/masken-vorschau'
import type { SchrittAngebot } from '@/components/prozess-aktionen'
import { MikrofonKnopf } from '@/components/spracheingabe'
import type { ActionResult } from '@/modules/shared/action'
import {
  adminPasswort,
  demodatenEinspielen,
  einrichtungAbschliessen,
  firmaSpeichern,
  nutzerAnlegen,
  paketAktivieren,
  prozessAbnehmen,
  versionSchalten,
} from './actions'
import { Auswahl } from '@/components/auswahl'

/**
 * Der Einrichtungs-Assistent nach dem Design-Handoff „KRNL Onboarding":
 * erst die Weiche (Beispieldaten ansehen ODER richtig loslegen), dann fünf
 * Schritte, die genau das einlösen, was die Startseite verspricht —
 * Aufnehmen, Zeichnen, Läuft.
 *
 *   01 Instanz    Firma + Geschäftsmodell (das Paket entscheidet, welche
 *                 Prozesse aktiv sind — ohne Wahl ist ALLES aktiv)
 *   02 Team       Personen und Rollen; Rollen entscheiden später, wer welchen
 *                 Prozessschritt sehen und buchen darf, auch per Sprache
 *   03 Aufnehmen  geführtes Interview: die KI stellt die jeweils nächste
 *                 Frage (mit Antwort-Chips), die Runden gehen als Transkript
 *                 an dieselbe Strukturierung wie das Sprach-Interview
 *   04 Zeichnen   das ECHTE Diagramm des Entwurfs; Schritte lassen sich als
 *                 falsch markieren, die Freigabe ist die protokollierte Abnahme
 *   05 Läuft      Version schalten — ab da ist der Ablauf das System
 *
 * Die Schritte 04/05 hängen an einem Entwurf, den der Server kennt: nach der
 * Aufnahme lädt die Seite mit ?entwurf=<code> neu. Die bisherigen Antworten
 * überleben das in der sessionStorage — sie werden für Korrekturrunden
 * gebraucht, gehören aber weder in die Datenbank noch in die URL.
 */

export interface EntwurfInfo {
  code: string
  name: string
  version: number
  status: string
  abgenommen: boolean
  schritte: { code: string; name: string; art: string }[]
  /** Die Angaben, die der Ablauf erfasst — die halbe Maske (Migration 0071). */
  felder: { name: string; label: string; typ: string; in_liste: boolean }[]
  /** Die generierte Maske des Anlage-Schritts — die ECHTE Vorschau zur Abnahme. */
  maske: SchrittAngebot | null
  diagramm: FlowDiagramm
}

export interface Instanz {
  host: string
  region: string
  migrationen: number
  module: number
}

interface Mitglied {
  id: string
  name: string
  email: string
  role: string
}

const SCHRITTE = [
  { n: 1, titel: 'Instanz', meta: 'Firma · Geschäftsmodell' },
  { n: 2, titel: 'Team', meta: 'Personen · Rollen' },
  { n: 3, titel: 'Aufnehmen', meta: 'Ablauf erzählen' },
  { n: 4, titel: 'Zeichnen', meta: 'Diagramm abnehmen' },
  { n: 5, titel: 'Läuft', meta: 'Version schalten' },
] as const

/**
 * Die erste Frage ist statisch (kein KI-Aufruf für einen leeren Bildschirm);
 * ab der ersten Antwort stellt /api/aufnahme/interview die jeweils nächste.
 */
const STARTFRAGE = 'Welcher Ablauf soll zuerst laufen — und was löst ihn aus?'

/** Die Themen, die das Interview abdeckt — Checkliste rechts neben dem Gespräch. */
const THEMEN = [
  'Auslöser',
  'Schritte in Reihenfolge',
  'Entscheidungen',
  'Zuständigkeiten',
  'Ausnahmen',
  'Felder — was wird eingetragen?',
]

const ROLLEN = [
  { wert: 'mitarbeiter', label: 'Mitarbeiter' },
  { wert: 'lager', label: 'Lager' },
  { wert: 'fertigung', label: 'Fertigung' },
  { wert: 'admin', label: 'Geschäftsführung / Administrator' },
]

/** Schrittarten in Kundensprache — „xor" sagt einem Kaufmann nichts. */
const ART_TEXT: Record<string, string> = {
  start: 'Auslöser',
  aktion: 'Arbeitsschritt',
  xor: 'Entscheidung',
  dienst: 'Automatik',
  ereignis: 'Warten auf Ereignis',
  prozess: 'Teilprozess',
  matching: 'Klärung',
  ende: 'Abschluss',
}

const SPEICHER = 'krnl-einrichtung-runden'

interface Runde {
  frage: string
  antwort: string
}

function rundenLesen(): Runde[] {
  try {
    const roh = sessionStorage.getItem(SPEICHER)
    return roh ? (JSON.parse(roh) as Runde[]) : []
  } catch {
    return []
  }
}

function rundenSchreiben(runden: Runde[]) {
  try {
    sessionStorage.setItem(SPEICHER, JSON.stringify(runden))
  } catch {
    // Privater Modus o. Ä. — dann geht nur die Korrekturrunde verloren.
  }
}

function Seg({ wert, farbe = 'signal' }: { wert: number | string; farbe?: 'signal' | 'kernel' }) {
  const text = String(wert)
  return (
    <span className={`seg ${farbe}`}>
      <span className="seg-geist" aria-hidden>{'8'.repeat(text.length)}</span>
      <span className="seg-wert">{text}</span>
    </span>
  )
}

export function Wizard({
  adminId,
  adminName,
  pakete,
  firma,
  instanz,
  team,
  entwurf,
  kiBereit,
  erneut = false,
}: {
  adminId: string
  adminName: string
  pakete: { code: string; name: string; beschreibung: string | null }[]
  firma: Record<string, string>
  instanz: Instanz
  team: Mitglied[]
  entwurf: EntwurfInfo | null
  kiBereit: boolean
  /** Zweiter Durchlauf (?erneut=1) — die Einrichtung war schon abgeschlossen. */
  erneut?: boolean
}) {
  const router = useRouter()
  // Mit Entwurf steigen wir dort ein, wo er hingehört: geprüft wird das
  // Diagramm, abgenommene Entwürfe warten aufs Schalten.
  const [schritt, setSchritt] = useState<number | 'weiche'>(
    entwurf ? (entwurf.abgenommen ? 5 : 4) : 'weiche',
  )
  const [busy, setBusy] = useState<string | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [hinweis, setHinweis] = useState<string | null>(null)

  const [mitglieder, setMitglieder] = useState<Mitglied[]>(team)
  // Das Interview: gestellte Frage/Antwort-Paare, die aktuell offene Frage
  // und ihre anklickbaren Kurzantworten. `korrektur` unterscheidet den
  // zweiten Anlauf aus Schritt 04 — er endet unter demselben Prozess-Code.
  const [runden, setRunden] = useState<Runde[]>([])
  const [frage, setFrage] = useState(STARTFRAGE)
  const [chips, setChips] = useState<string[]>([])
  const [korrektur, setKorrektur] = useState(false)
  const [fertigMeldung, setFertigMeldung] = useState<string | null>(null)
  const [versionVorher, setVersionVorher] = useState<number | null>(null)
  const [eingabe, setEingabe] = useState('')
  const [markiert, setMarkiert] = useState<string[]>([])
  const [geschaltet, setGeschaltet] = useState(false)

  async function lauf(name: string, fn: () => Promise<ActionResult>): Promise<boolean> {
    setBusy(name)
    setFehler(null)
    try {
      const res = await fn()
      if (res && 'error' in res) {
        setFehler(res.error)
        return false
      }
      return true
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Unerwarteter Fehler')
      return false
    } finally {
      setBusy(null)
    }
  }

  async function abschliessenUndRein() {
    if (!(await lauf('fertig', () => einrichtungAbschliessen('gefuehrt')))) return
    window.location.href = '/'
  }

  async function demoWeg() {
    if (!(await lauf('demo', demodatenEinspielen))) return
    if (!(await lauf('demo', () => einrichtungAbschliessen('demo')))) return
    window.location.href = '/'
  }

  // --- Schritt 03: Interview führen, dann strukturieren ---------------------

  async function aufnahmeAbschicken(alleRunden: Runde[], bestehenderCode?: string) {
    setBusy('aufnahme')
    setFehler(null)
    try {
      const res = await fetch('/api/aufnahme', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          runden: alleRunden,
          titel: `${firma.name || 'Erster Ablauf'} — Ablauf aus der Ersteinrichtung`,
          // Korrekturrunde: unter GENAU diesem Code entsteht die nächste
          // Version — kein Duplikat-Prozess.
          ...(bestehenderCode ? { code: bestehenderCode } : {}),
        }),
      })
      const daten = (await res.json()) as { text?: string; code?: string; error?: string }
      if (!res.ok || daten.error) {
        setFehler(daten.error ?? 'Die Aufnahme ist fehlgeschlagen.')
        return
      }
      if (!daten.code) {
        setFehler(daten.text ?? 'Es ist kein Entwurf entstanden — bitte ausführlicher erzählen.')
        return
      }
      // Der Server kennt den Entwurf; die Seite lädt mit Diagramm neu. Am
      // Versionsstand erkennen wir, wann der frische Entwurf als Prop da ist.
      setVersionVorher(entwurf?.version ?? 0)
      setFertigMeldung(
        bestehenderCode
          ? 'Die Korrekturen sind eingearbeitet — der Entwurf ist neu gezeichnet.'
          : 'Der Entwurf ist gezeichnet.',
      )
      router.push(`/einrichtung?entwurf=${encodeURIComponent(daten.code)}`)
      router.refresh()
    } catch {
      setFehler('Keine Verbindung — bitte erneut versuchen.')
    } finally {
      setBusy(null)
    }
  }

  async function antwortSenden(roh: string) {
    const text = roh.trim()
    if (!text || busy !== null) return
    const neueRunden = [...runden, { frage, antwort: text }]
    setRunden(neueRunden)
    rundenSchreiben(neueRunden)
    setEingabe('')
    setChips([])

    // In der Korrektur gibt es keine Zwischenrunden: die Antwort beschreibt,
    // was anders werden soll, und der Entwurf wird direkt neu gezeichnet.
    if (korrektur) {
      await aufnahmeAbschicken(neueRunden, entwurf?.code)
      return
    }

    setBusy('interview')
    setFehler(null)
    try {
      const res = await fetch('/api/aufnahme/interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runden: neueRunden }),
      })
      const daten = (await res.json()) as {
        frage?: string
        optionen?: string[]
        fertig?: boolean
        error?: string
      }
      if (!res.ok || daten.error || !daten.frage) {
        setFehler(
          daten.error ??
            'Die nächste Frage kam nicht an — bitte erneut senden oder direkt zeichnen lassen.',
        )
        return
      }
      // Bei fertig=true ist die „Frage" die Ein-Satz-Zusammenfassung — sie
      // bleibt als Bubble stehen, während der Entwurf gezeichnet wird.
      setFrage(daten.frage)
      setChips(daten.fertig ? [] : (daten.optionen ?? []))
      if (daten.fertig) await aufnahmeAbschicken(neueRunden)
    } catch {
      setFehler('Keine Verbindung — bitte erneut versuchen.')
    } finally {
      setBusy((alt) => (alt === 'interview' ? null : alt))
    }
  }

  /**
   * Rückweg aus Schritt 04: Korrekturen oder Ergänzungen (z. B. Felder)
   * aufnehmen. Grundlage ist das gespeicherte Interview; ist die
   * sessionStorage leer (neuer Tab), beschreibt eine Ersatzrunde den
   * bisherigen Entwurf — sonst würde die Strukturierung bei null anfangen.
   */
  function korrekturStarten() {
    if (!entwurf) return
    let basis = rundenLesen()
    if (basis.length === 0) {
      basis = [
        {
          frage: 'Wie sieht der bisherige Ablauf aus?',
          antwort:
            `Prozess „${entwurf.name}" mit den Schritten ${entwurf.schritte
              .map((s) => s.name)
              .join(', ')}. ` +
            (entwurf.felder.length > 0
              ? `Erfasste Felder: ${entwurf.felder.map((f) => f.label).join(', ')}.`
              : 'Bisher ohne eigene Felder.'),
        },
      ]
    }
    setRunden(basis)
    setFrage(
      markiert.length > 0
        ? `Was stimmt an diesen Schritten nicht: ${markiert.join(', ')}?`
        : `Was soll am Entwurf „${entwurf.name}" ergänzt oder geändert werden — z. B. welche Angaben (Felder) die Maske noch erfassen soll?`,
    )
    setChips([])
    setEingabe('')
    setFertigMeldung(null)
    setKorrektur(true)
    setSchritt(3)
  }

  // --- Ansichtsteile --------------------------------------------------------

  const rail = (
    <nav className="rail" aria-label="Ablauf der Einrichtung">
      <p className="mono" style={{ margin: '0 0 12px', paddingLeft: 12 }}>Ablauf der Einrichtung</p>
      {SCHRITTE.map((s) => {
        const aktiv = s.n === schritt
        const erledigt = typeof schritt === 'number' && s.n < schritt
        const gesperrt = s.n >= 4 && !entwurf
        return (
          <button title="Springt zu diesem Schritt der Einrichtung."
            key={s.n}
            type="button"
            className={`rail-eintrag${aktiv ? ' aktiv' : ''}${erledigt ? ' erledigt' : ''}`}
            disabled={gesperrt}
            onClick={() => setSchritt(s.n)}
          >
            <span className="rail-nr">{erledigt ? '✓' : `0${s.n}`}</span>
            <span>
              <span className="rail-titel">{s.titel}</span>
              <span className="rail-meta">{s.meta}</span>
            </span>
          </button>
        )
      })}
      <p className="rail-fuss">
        Eigene Instanz · Betrieb in der EU. Nichts wird geschaltet, bevor ihr das
        Diagramm abgenommen habt.
      </p>
    </nav>
  )

  const provisionierung = (
    <div className="anzeige">
      <div className="anzeige-kopf">
        <span className="mono">Instanz</span>
        <span className="mono" style={{ color: '#7c5aff' }}>ring 0</span>
      </div>
      <div className="protokoll">
        <div><span className="ok">[ ok ]</span> Deployment erreichbar · {instanz.host}</div>
        <div><span className="ok">[ ok ]</span> Eigene Datenbank · {instanz.region}</div>
        <div><span className="ok">[ ok ]</span> Schema migriert · {instanz.migrationen} Schritte, {instanz.module} Module</div>
        <div><span className="ok">[ ok ]</span> Sicherung &amp; Rückholpunkt aktiv</div>
        <div><span className="wartet">[ .. ]</span> Daten-TÜV geplant · nachts</div>
      </div>
      <p className="mono" style={{ marginTop: 14, textTransform: 'none', letterSpacing: '0.04em' }}>
        Rückholpunkte und der nächtliche Daten-TÜV laufen ab Tag 1 — nicht optional.
      </p>
    </div>
  )

  return (
    <div className="krnl-einrichtung">
      <div className="kopfleiste">
        <span className="marke">
          <strong style={{ fontSize: 18, letterSpacing: '-0.05em' }}>KRNL</strong>
          <span className="mono">Einrichtung</span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 14 }}>
          {erneut && (
            <span className="mono" style={{ color: 'var(--kernel)' }}>
              erneuter Durchlauf · Änderungen wirken sofort
            </span>
          )}
          <span className="mono">{instanz.host}</span>
          {typeof schritt === 'number' && (
            <span className="schrittstand">
              <span className="mono">Schritt</span>
              <Seg wert={schritt} />
              <span className="mono">/ 5</span>
            </span>
          )}
        </span>
      </div>

      {schritt === 'weiche' ? (
        <div className="weiche">
          <p className="eyebrow">{'// Ersteinrichtung'}</p>
          <h1>Einmal einrichten — dann läuft euer Ablauf.</h1>
          <p className="lead">
            Zwei Wege: erst mit Beispieldaten umsehen, oder gleich mit euren
            eigenen Daten beginnen. Beispieldaten lassen sich später restlos
            entfernen.
          </p>
          {fehler && <div className="meldung fehler" role="alert">{fehler}</div>}
          <div className="zwei">
            <div className="karte">
              <h2>Erst einmal ansehen</h2>
              <p style={{ color: 'var(--text-2)', marginTop: 0 }}>
                Beispieldaten einspielen: eine Tastaturfertigung mit Varianten,
                Stückliste, Betriebshistorie und Finanzen — zum Ausprobieren und
                für den Rundgang.
              </p>
              <button title="Spielt Beispieldaten ein, schließt die Einrichtung ab und öffnet das System." type="button" className="taste" disabled={busy !== null} onClick={() => void demoWeg()}>
                {busy === 'demo' ? 'Spielt Beispieldaten ein … (dauert etwas)' : 'Demo-Modus starten'}
              </button>
            </div>
            <div className="karte">
              <h2>Richtig loslegen</h2>
              <p style={{ color: 'var(--text-2)', marginTop: 0 }}>
                Fünf Schritte mit euren echten Daten: Firma, Team, euer Ablauf im
                Gespräch, Diagramm abnehmen, Version schalten.
              </p>
              <button title="Startet die geführte Einrichtung in fünf Schritten." type="button" className="taste fuehrend" onClick={() => setSchritt(1)}>
                Einrichtung starten →
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="schale">
          {rail}
          <div className="buehne">
            {fehler && <div className="meldung fehler" role="alert">{fehler}</div>}
            {hinweis && <div className="meldung">{hinweis}</div>}

            {schritt === 1 && (
              <>
                <p className="eyebrow">{'// Schritt 01 · Instanz'}</p>
                <h1>Eure Instanz steht.</h1>
                <p className="lead">
                  Eigenes Deployment, eigene Datenbank — kein gemeinsamer
                  Mandantentopf. Bleiben zwei Angaben: wer ihr seid, und was ihr
                  macht.
                </p>
                <div className="zwei">
                  <div>
                    <form
                      className="karte"
                      onSubmit={(e) => {
                        e.preventDefault()
                        const fd = new FormData(e.currentTarget)
                        void lauf('firma', () => firmaSpeichern(fd)).then((ok) => {
                          if (ok) setHinweis('Firmendaten gespeichert.')
                        })
                      }}
                    >
                      <h2>Firma</h2>
                      <div className="feld">
                        <label htmlFor="f-name">Name</label>
                        <input
                          id="f-name"
                          name="name"
                          required
                          defaultValue={firma.name === 'Meine Firma GmbH' ? '' : (firma.name ?? '')}
                          placeholder="Nordwerk GmbH"
                        />
                      </div>
                      <div className="feldreihe">
                        <div className="feld" style={{ flex: 3 }}>
                          <label htmlFor="f-street">Straße</label>
                          <input id="f-street" name="street" defaultValue={firma.street ?? ''} />
                        </div>
                        <div className="feld" style={{ flex: 1 }}>
                          <label htmlFor="f-house">Nr.</label>
                          <input id="f-house" name="house" defaultValue={firma.house ?? ''} />
                        </div>
                      </div>
                      <div className="feldreihe">
                        <div className="feld" style={{ flex: 1 }}>
                          <label htmlFor="f-zip">PLZ</label>
                          <input id="f-zip" name="zip" defaultValue={firma.zip ?? ''} />
                        </div>
                        <div className="feld" style={{ flex: 2 }}>
                          <label htmlFor="f-city">Ort</label>
                          <input id="f-city" name="city" defaultValue={firma.city ?? ''} />
                        </div>
                        <div className="feld" style={{ flex: 1 }}>
                          <label htmlFor="f-country">Land (ISO-3)</label>
                          <input id="f-country" name="country" defaultValue={firma.country ?? 'DEU'} />
                        </div>
                      </div>
                      <div className="feldreihe">
                        <div className="feld">
                          <label htmlFor="f-mail">E-Mail</label>
                          <input id="f-mail" name="email" type="email" defaultValue={firma.email ?? ''} />
                        </div>
                        <div className="feld">
                          <label htmlFor="f-phone">Telefon</label>
                          <input id="f-phone" name="phone" defaultValue={firma.phone ?? ''} />
                        </div>
                      </div>
                      <button title="Speichert die Firmendaten — sie stehen auf Belegen, Labels und in Mails." type="submit" className="taste" disabled={busy !== null}>
                        {busy === 'firma' ? 'Speichert …' : 'Firmendaten speichern'}
                      </button>
                    </form>

                    <div className="karte">
                      <h2>Geschäftsmodell</h2>
                      <p style={{ color: 'var(--text-2)', marginTop: 0 }}>
                        Das Paket bestimmt, welche Prozesse aktiv sind — Navigation
                        und Assistenten richten sich danach. Ohne Wahl bleibt alles
                        aktiv; zuschalten geht später jederzeit unter Prozesse.
                      </p>
                      {pakete.map((p) => (
                        <div key={p.code} style={{ marginBottom: 12 }}>
                          <strong>{p.name}</strong>
                          <p className="feldhinweis" style={{ margin: '2px 0 6px' }}>{p.beschreibung}</p>
                          <button title="Aktiviert genau die Prozesse dieses Pakets und schaltet alle anderen ab."
                            type="button"
                            className="taste kern"
                            disabled={busy !== null}
                            onClick={() =>
                              void lauf('paket', () => paketAktivieren(p.code)).then((ok) => {
                                if (ok) setHinweis(`Paket „${p.name}" aktiv — die Navigation zeigt jetzt genau diese Prozesse.`)
                              })
                            }
                          >
                            {busy === 'paket' ? 'Aktiviert …' : 'Dieses Paket'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                  {provisionierung}
                </div>
              </>
            )}

            {schritt === 2 && (
              <>
                <p className="eyebrow">{'// Schritt 02 · Team'}</p>
                <h1>Wer arbeitet im System?</h1>
                <p className="lead">
                  Rollen entscheiden später, welche Prozessschritte jemand sehen und
                  buchen darf — auch per Sprache. Ergänzen geht jederzeit.
                </p>
                <div className="karte">
                  <table>
                    <thead>
                      <tr>
                        <th>Person</th>
                        <th>Rolle</th>
                      </tr>
                    </thead>
                    <tbody>
                      {mitglieder.map((m) => (
                        <tr key={m.id}>
                          <td>
                            {m.name}
                            <span className="zeile2">{m.email}</span>
                          </td>
                          <td className={m.role === 'admin' ? 'rolle-fuehrung' : ''}>
                            {ROLLEN.find((r) => r.wert === m.role)?.label ?? m.role}
                            {m.id === adminId && <span className="zeile2">euer Zugang</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <form
                    style={{ marginTop: 16 }}
                    onSubmit={(e) => {
                      e.preventDefault()
                      const form = e.currentTarget
                      const fd = new FormData(form)
                      void lauf('nutzer', () => nutzerAnlegen(fd)).then((ok) => {
                        if (!ok) return
                        setMitglieder((alt) => [
                          ...alt,
                          {
                            id: `neu-${alt.length}`,
                            name: String(fd.get('name') ?? ''),
                            email: String(fd.get('email') ?? ''),
                            role: String(fd.get('role') ?? 'mitarbeiter'),
                          },
                        ])
                        form.reset()
                      })
                    }}
                  >
                    <div className="feldreihe">
                      <div className="feld"><label htmlFor="t-name">Name</label>
                        <input id="t-name" name="name" required /></div>
                      <div className="feld"><label htmlFor="t-mail">E-Mail</label>
                        <input id="t-mail" name="email" type="email" required /></div>
                    </div>
                    <div className="feldreihe">
                      <div className="feld"><label htmlFor="t-rolle">Rolle</label>
                        <Auswahl id="t-rolle" name="role" defaultValue="mitarbeiter">
                          {ROLLEN.map((r) => (
                            <option key={r.wert} value={r.wert}>{r.label}</option>
                          ))}
                        </Auswahl></div>
                      <div className="feld"><label htmlFor="t-pw">Startpasswort (min. 8)</label>
                        <input id="t-pw" name="password" type="password" required minLength={8} /></div>
                    </div>
                    <button title="Legt das Benutzerkonto mit Rolle und Startpasswort an." type="submit" className="taste fuehrend" disabled={busy !== null}>
                      {busy === 'nutzer' ? 'Legt an …' : 'Hinzufügen'}
                    </button>
                  </form>
                </div>

                <form
                  className="karte"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const fd = new FormData(e.currentTarget)
                    void lauf('passwort', () => adminPasswort(adminId, fd)).then((ok) => {
                      if (ok) setHinweis('Passwort geändert.')
                    })
                  }}
                >
                  <h2>Euer eigenes Passwort</h2>
                  <p style={{ color: 'var(--text-2)', marginTop: 0 }}>
                    Das Startpasswort aus der Provisionierung sollte jetzt ersetzt
                    werden — es stand im Klartext im Terminal. Konto: {adminName}.
                  </p>
                  <div className="feld">
                    <label htmlFor="pw-neu">Neues Passwort (min. 8 Zeichen)</label>
                    <input id="pw-neu" name="password" type="password" required minLength={8} />
                  </div>
                  <button title="Setzt das neue Passwort und beendet alle Sitzungen des Kontos." type="submit" className="taste" disabled={busy !== null}>
                    {busy === 'passwort' ? 'Speichert …' : 'Passwort setzen'}
                  </button>
                </form>
              </>
            )}

            {schritt === 3 && (
              <>
                <p className="eyebrow">
                  {korrektur ? '// Schritt 03 · Korrigieren' : '// Schritt 03 · Aufnehmen'}
                </p>
                <h1>{korrektur ? 'Was soll anders werden?' : 'Erzählt euren Ablauf.'}</h1>
                <p className="lead">
                  {korrektur
                    ? 'Beschreibt Korrekturen oder Ergänzungen — auch neue Felder. Daraus entsteht die nächste Version desselben Entwurfs, kein zweiter Prozess.'
                    : 'Kein Lastenheft, kein Formular-Marathon. Ein kurzes Gespräch: der Assistent fragt nach, was er noch braucht, und schlägt Übliches gleich vor — ihr bestätigt oder streicht.'}
                </p>
                {!kiBereit && (
                  <div className="meldung">
                    Die Aufnahme braucht den KI-Zugang (ANTHROPIC_API_KEY). Ohne ihn
                    lässt sich der Ablauf später in der Prozess-Werkstatt aufnehmen —
                    die Einrichtung könnt ihr hier trotzdem abschließen.
                  </div>
                )}
                <div className="zwei">
                  <div className="anzeige">
                    <div className="anzeige-kopf">
                      <span className="mono">
                        Prozessaufnahme · {korrektur ? 'Korrektur' : 'Interview'}
                      </span>
                      <span className="mono">Runde {runden.length + 1}</span>
                    </div>
                    {runden.map((r, i) => (
                      <div key={`runde-${i}-${r.antwort.slice(0, 12)}`}>
                        <div className="blase krnl">
                          <span className="wer">KRNL</span>
                          {r.frage}
                        </div>
                        <div className="blase nutzer">
                          <span className="wer">Ihr</span>
                          {r.antwort}
                        </div>
                      </div>
                    ))}
                    {fertigMeldung ? (
                      <>
                        <div className="blase krnl">
                          <span className="wer">KRNL</span>
                          {fertigMeldung}
                        </div>
                        <div className="tastenreihe">
                          {entwurf && entwurf.version !== versionVorher ? (
                            <button title="Wechselt zu Schritt 4 und zeigt das gezeichnete Diagramm."
                              type="button"
                              className="taste fuehrend"
                              onClick={() => {
                                setFertigMeldung(null)
                                setKorrektur(false)
                                setMarkiert([])
                                setSchritt(4)
                              }}
                            >
                              Diagramm ansehen →
                            </button>
                          ) : (
                            <span className="mono">Das Diagramm wird geladen …</span>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="blase krnl">
                          <span className="wer">KRNL</span>
                          {frage}
                        </div>
                        {busy === 'aufnahme' ? (
                          <div className="blase krnl">
                            <span className="wer">KRNL</span>
                            Danke — ich zeichne daraus die Prozessversion …
                          </div>
                        ) : (
                          <>
                            {chips.length > 0 && (
                              <div className="tastenreihe" style={{ marginTop: 4 }}>
                                {chips.map((c) => (
                                  <button title="Sendet diese Kurzantwort als Antwort auf die Frage."
                                    key={c}
                                    type="button"
                                    className="taste chip"
                                    disabled={busy !== null}
                                    onClick={() => void antwortSenden(c)}
                                  >
                                    {c}
                                  </button>
                                ))}
                              </div>
                            )}
                            <div className="feld" style={{ marginTop: 14, marginBottom: 0 }}>
                              <textarea
                                aria-label="Antwort"
                                value={eingabe}
                                placeholder={
                                  korrektur
                                    ? 'z. B. „Nach der Prüfung fehlt eine Freigabe — und wir notieren immer die Auftragsnummer."'
                                    : runden.length === 0
                                      ? 'z. B. „Der Auftragsdurchlauf. Los geht es, wenn eine Bestellung im Shop eingeht."'
                                      : 'Einfach erzählen — Stichworte reichen.'
                                }
                                onChange={(e) => setEingabe(e.target.value)}
                              />
                            </div>
                            <div className="tastenreihe">
                              <button title="Sendet die Antwort — der Assistent fragt weiter oder zeichnet den Entwurf."
                                type="button"
                                className="taste fuehrend"
                                disabled={busy !== null || !eingabe.trim()}
                                onClick={() => void antwortSenden(eingabe)}
                              >
                                {busy === 'interview' ? 'Liest …' : 'Antwort senden'}
                              </button>
                              <MikrofonKnopf
                                onText={(t) =>
                                  setEingabe((alt) => (alt.trim() ? `${alt.trim()} ${t}` : t))
                                }
                              />
                              {!korrektur && runden.length >= 3 && (
                                <button title="Beendet das Interview und lässt den Entwurf aus den Antworten zeichnen."
                                  type="button"
                                  className="taste"
                                  disabled={busy !== null}
                                  onClick={() => void aufnahmeAbschicken(runden)}
                                >
                                  Jetzt zeichnen lassen →
                                </button>
                              )}
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </div>

                  <div className="karte">
                    <h2>Was das Gespräch erfasst</h2>
                    <ul className="erfassung">
                      {THEMEN.map((t) => (
                        <li key={t}>
                          <span className="punkt" />
                          <span className="titel">{t}</span>
                        </li>
                      ))}
                    </ul>
                    <p className="feldhinweis" style={{ marginTop: 14 }}>
                      Der Assistent hakt die Themen im Gespräch ab und fragt nach, was
                      fehlt. Nichts davon wird programmiert: alles wird eine
                      Prozessversion — als Entwurf, der erst nach eurer Abnahme
                      geschaltet wird.
                    </p>
                  </div>
                </div>
              </>
            )}

            {schritt === 4 && entwurf && (
              <>
                <p className="eyebrow">{'// Schritt 04 · Zeichnen'}</p>
                <h1>Stimmt das so?</h1>
                <p className="lead">
                  Das ist euer Ablauf, wie wir ihn verstanden haben. Markiert die
                  Schritte, die nicht stimmen. Eure Freigabe hier ist die Abnahme —
                  kein Lastenheft.
                </p>
                <div className="diagramm">
                  <ProzessFlow d={entwurf.diagramm} />
                </div>
                <div className="karte" style={{ marginTop: 18 }}>
                  <h2>
                    {markiert.length === 0
                      ? 'Keine Einwände'
                      : `${markiert.length} Korrektur${markiert.length === 1 ? '' : 'en'} markiert`}
                  </h2>
                  <ul className="erfassung">
                    {entwurf.schritte.map((s) => (
                      <li key={s.code}>
                        <span className={`punkt ${markiert.includes(s.name) ? 'jetzt' : ''}`} />
                        <span className="titel">
                          {s.name}
                          <span className="unterzeile">{ART_TEXT[s.art] ?? s.art}</span>
                        </span>
                        <button title="Markiert den Schritt als falsch oder löst die Markierung wieder."
                          type="button"
                          className="taste"
                          onClick={() =>
                            setMarkiert((alt) =>
                              alt.includes(s.name)
                                ? alt.filter((n) => n !== s.name)
                                : [...alt, s.name],
                            )
                          }
                        >
                          {markiert.includes(s.name) ? 'Markierung lösen' : 'Stimmt nicht'}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {/* Was der Ablauf ERFASST — der zweite Teil der Abnahme, als
                      ECHTE Maskenvorschau (derselbe Renderer wie im Betrieb).
                      Ein Diagramm ohne die Felder abzunehmen hieße, die halbe
                      Maske ungeprüft zu lassen. */}
                  <div style={{ marginTop: 16 }}>
                    {entwurf.maske && <MaskenVorschau angebot={entwurf.maske} />}
                    <p className="feldhinweis" style={{ marginTop: 10 }}>
                      {entwurf.felder.length === 0 ? (
                        <>
                          Dieser Ablauf erfasst außer einem Titel nichts. Über
                          „Ergänzen" sagt ihr in einer Minute, was ihr festhaltet —
                          Kunde, Betrag, Termin — und daraus werden die Felder eurer
                          Maske.
                        </>
                      ) : (
                        <>
                          <strong>Erfasst wird:</strong>{' '}
                          {entwurf.felder
                            .map((f) => `${f.label}${f.in_liste ? ' (auch in der Liste)' : ''}`)
                            .join(' · ')}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="tastenreihe">
                    {markiert.length === 0 ? (
                      <button title="Protokolliert die Abnahme dieser Version — geschaltet wird damit noch nichts."
                        type="button"
                        className="taste fuehrend"
                        disabled={busy !== null}
                        onClick={() =>
                          void lauf('abnahme', () =>
                            prozessAbnehmen(entwurf.code, entwurf.version),
                          ).then((ok) => {
                            if (ok) {
                              setHinweis('Abnahme protokolliert.')
                              setSchritt(5)
                            }
                          })
                        }
                      >
                        {busy === 'abnahme' ? 'Protokolliert …' : 'Abnahme erteilen'}
                      </button>
                    ) : (
                      <button title="Öffnet das Gespräch, um die markierten Schritte zu korrigieren."
                        type="button"
                        className="taste kern"
                        disabled={busy !== null || !kiBereit}
                        onClick={korrekturStarten}
                      >
                        Korrekturen aufnehmen
                      </button>
                    )}
                    {/* Ergänzen geht auch OHNE Markierung — der häufigste Fall
                        sind fehlende Felder, nicht falsche Schritte. */}
                    {markiert.length === 0 && (
                      <button title="Öffnet das Gespräch, um den Entwurf zu ergänzen, etwa um Felder."
                        type="button"
                        className="taste"
                        disabled={busy !== null || !kiBereit}
                        onClick={korrekturStarten}
                      >
                        Ergänzen (z. B. Felder)
                      </button>
                    )}
                    {markiert.length > 0 && (
                      <button title="Löst alle Markierungen an den Schritten." type="button" className="taste" onClick={() => setMarkiert([])}>
                        Markierungen zurücksetzen
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}

            {schritt === 5 &&
              (!entwurf ? (
                  <>
                    <p className="eyebrow">{'// Schritt 05 · Läuft'}</p>
                    <h1>Noch kein Ablauf aufgenommen.</h1>
                    <p className="lead">
                      Ihr könnt die Einrichtung jetzt abschließen und den ersten
                      Ablauf später in der Prozess-Werkstatt aufnehmen — im Gespräch
                      oder als Sprach-Interview.
                    </p>
                    <button title="Schließt die Einrichtung ab und öffnet das System."
                      type="button"
                      className="taste fuehrend"
                      disabled={busy !== null}
                      onClick={() => void abschliessenUndRein()}
                    >
                      {busy === 'fertig' ? 'Schließt ab …' : 'Einrichtung abschließen'}
                    </button>
                  </>
                ) : geschaltet ? (
                  <>
                    <p className="eyebrow">{'// v1 geschaltet'}</p>
                    <h1>Läuft.</h1>
                    <p className="lead">
                      „{entwurf.name}" ist ab jetzt das System: Masken, Knöpfe und
                      Navigation entstehen aus den Schritten. Ändert sich der Ablauf,
                      entwerft ihr eine neue Version — am selben Tag, ohne Release.
                    </p>
                    <div className="anzeige">
                      <div className="anzeige-kopf">
                        <span className="mono">{instanz.host}</span>
                        <span className="mono">{instanz.region} · eigene Instanz</span>
                      </div>
                      <div className="protokoll">
                        <div><span className="ok">[ ok ]</span> Abnahme protokolliert</div>
                        <div><span className="ok">[ ok ]</span> Version {entwurf.version} aktiv</div>
                        <div><span className="ok">[ ok ]</span> Berechtigungen aus Rollen abgeleitet</div>
                      </div>
                    </div>
                    <div className="tastenreihe">
                      <button title="Schließt die Einrichtung ab und öffnet das System."
                        type="button"
                        className="taste fuehrend"
                        disabled={busy !== null}
                        onClick={() => void abschliessenUndRein()}
                      >
                        {busy === 'fertig' ? 'Schließt ab …' : 'Zum System →'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="eyebrow">{'// Schritt 05 · Läuft'}</p>
                    <h1>Version schalten.</h1>
                    <p className="lead">
                      Der abgenommene Ablauf wird ab jetzt das System: Masken, Knöpfe
                      und Navigation entstehen aus den Schritten. Keine
                      Entwicklungsrunde dazwischen.
                    </p>
                    <div className="anzeige">
                      <div className="anzeige-kopf">
                        <span className="mono">{entwurf.name}</span>
                        <span className="mono">Version {entwurf.version} · {entwurf.status}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 28, flexWrap: 'wrap', marginBottom: 16 }}>
                        <span>
                          <span className="mono" style={{ display: 'block', marginBottom: 6 }}>Schritte</span>
                          <span style={{ fontSize: 26 }}><Seg wert={entwurf.schritte.length} /></span>
                        </span>
                        <span>
                          <span className="mono" style={{ display: 'block', marginBottom: 6 }}>Rollen</span>
                          <span style={{ fontSize: 26 }}>
                            <Seg wert={new Set(mitglieder.map((m) => m.role)).size} farbe="kernel" />
                          </span>
                        </span>
                        <span>
                          <span className="mono" style={{ display: 'block', marginBottom: 6 }}>Masken</span>
                          <span style={{ fontSize: 26 }}>
                            <Seg wert={entwurf.schritte.filter((s) => s.art === 'aktion').length} />
                          </span>
                        </span>
                      </div>
                      <div className="protokoll">
                        <div>
                          <span className={entwurf.abgenommen ? 'ok' : 'wartet'}>
                            [ {entwurf.abgenommen ? 'ok' : '..'} ]
                          </span>{' '}
                          Abnahme protokolliert · {instanz.host}
                        </div>
                        <div><span className="ok">[ ok ]</span> Berechtigungen aus Rollen abgeleitet</div>
                        <div><span className="wartet">[ .. ]</span> Version {entwurf.version} bereit zum Schalten</div>
                      </div>
                    </div>
                    <div className="tastenreihe">
                      <button title="Prüft die Version und schaltet sie aktiv — ab dann führt sie die Abläufe."
                        type="button"
                        className="taste fuehrend"
                        disabled={busy !== null}
                        onClick={() =>
                          void lauf('schalten', () =>
                            versionSchalten(entwurf.code, entwurf.version),
                          ).then((ok) => {
                            if (ok) setGeschaltet(true)
                          })
                        }
                      >
                        {busy === 'schalten' ? 'Schaltet …' : 'Version schalten'}
                      </button>
                      <button title="Schließt die Einrichtung ab, ohne die Version zu schalten."
                        type="button"
                        className="taste"
                        disabled={busy !== null}
                        onClick={() => void abschliessenUndRein()}
                      >
                        Später schalten, jetzt abschließen
                      </button>
                    </div>
                  </>
                ))}

            {!geschaltet && (
              <div className="fussnav">
                <button title="Geht einen Schritt zurück."
                  type="button"
                  className="taste"
                  disabled={schritt === 1}
                  onClick={() => setSchritt(Math.max(1, (schritt as number) - 1))}
                >
                  ← Zurück
                </button>
                <span className="mono" style={{ textTransform: 'none', letterSpacing: '0.04em' }}>
                  {schritt === 3
                    ? 'Nichts wird geschaltet, bevor ihr das Diagramm abgenommen habt.'
                    : schritt === 4
                      ? 'Markiert, was nicht stimmt — sonst gebt ihr frei.'
                      : 'Alles hier lässt sich später ändern.'}
                </span>
                <button title="Geht zum nächsten Schritt."
                  type="button"
                  className="taste fuehrend"
                  disabled={(schritt as number) >= 5 || ((schritt as number) >= 3 && !entwurf)}
                  onClick={() => setSchritt(Math.min(5, (schritt as number) + 1))}
                >
                  Weiter →
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
