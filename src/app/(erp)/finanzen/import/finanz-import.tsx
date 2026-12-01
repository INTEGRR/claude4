'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useState } from 'react'
import { Auswahl } from '@/components/auswahl'
import type { ActionResult } from '@/modules/shared/action'
import { type Bestand, abgleich, vorschau } from '@/modules/finanzen/import-abgleich'
import {
  ART_LABELS,
  type Entwurf,
  HERKUNFT_LABELS,
  type Herkunft,
  IMPORT_ARTEN,
  IMPORT_FELDER,
  type ImportDatei,
  type ImportDateiZeile,
  type ImportFeld,
  entwurfAusDatei,
  importDateiLesen,
  zeileAusEntwurf,
  zeilenTitel,
} from '@/modules/finanzen/import-format'

/** Datei und Prüfstand bleiben im Browser — ein Neuladen wirft die Arbeit nicht weg. */
const SPEICHER = 'krnl-finanzimport'

type Status = 'offen' | 'uebernommen' | 'ausgelassen'
interface ZeilenStand {
  status: Status
  entwurf: Entwurf
  /** Antwort der Übernahme („Vertrag VT/00012 angelegt."). */
  meldung?: string
  link?: string
}
interface Gespeichert {
  datei: ImportDatei
  staende: Record<string, ZeilenStand>
}

const HERKUNFT_TON: Record<Herkunft, string> = {
  angabe: 'neutral',
  rechnung: 'info',
  schaetzung: 'warn',
  offen: 'danger',
}

function frischerStand(datei: ImportDatei): Record<string, ZeilenStand> {
  return Object.fromEntries(
    datei.zeilen.map((z) => [z.schluessel, { status: 'offen' as Status, entwurf: entwurfAusDatei(z) }]),
  )
}

/**
 * Finanz-Import: Datei wählen, dann jede Zeile einzeln prüfen, bei Bedarf
 * ändern und übernehmen oder auslassen. Übernommen wird nie im Stapel — jede
 * Zeile ist ein eigener Klick und ein eigener Eintrag im Verlauf.
 */
export function FinanzImport({
  bestand,
  darfUebernehmen,
  uebernehmen,
}: {
  bestand: Bestand
  darfUebernehmen: boolean
  uebernehmen: (zeile: unknown) => Promise<ActionResult>
}) {
  const router = useRouter()
  const [stand, setStand] = useState<Gespeichert | null>(null)
  const [geladen, setGeladen] = useState(false)
  const [dateiFehler, setDateiFehler] = useState<string | null>(null)
  const [fehler, setFehler] = useState<Record<string, string>>({})
  const [laeuft, setLaeuft] = useState<string | null>(null)
  const [nurOffene, setNurOffene] = useState(false)

  useEffect(() => {
    try {
      const roh = window.localStorage.getItem(SPEICHER)
      if (roh) setStand(JSON.parse(roh) as Gespeichert)
    } catch {
      // Ein unlesbarer Stand ist kein Fehler — dann beginnt der Import neu.
    }
    setGeladen(true)
  }, [])

  // Jede Änderung landet im Browser-Speicher — erst nach dem Laden, sonst
  // überschriebe der leere Anfangszustand den gemerkten Stand.
  useEffect(() => {
    if (!geladen) return
    try {
      if (stand) window.localStorage.setItem(SPEICHER, JSON.stringify(stand))
      else window.localStorage.removeItem(SPEICHER)
    } catch {
      // Voller oder gesperrter Speicher: die Sitzung läuft trotzdem weiter.
    }
  }, [stand, geladen])

  async function dateiGewaehlt(datei: File | undefined) {
    setDateiFehler(null)
    setFehler({})
    if (!datei) return
    const gelesen = importDateiLesen(await datei.text())
    if (!gelesen.ok) {
      setDateiFehler(gelesen.fehler)
      return
    }
    setStand({ datei: gelesen.datei, staende: frischerStand(gelesen.datei) })
  }

  // Immer auf dem jüngsten Stand aufsetzen: während eine Übernahme läuft,
  // darf in einer anderen Zeile weitergetippt werden.
  function zeileSetzen(schluessel: string, aenderung: (alt: ZeilenStand) => ZeilenStand) {
    setStand((alt) =>
      alt && alt.staende[schluessel]
        ? { ...alt, staende: { ...alt.staende, [schluessel]: aenderung(alt.staende[schluessel]) } }
        : alt,
    )
  }

  function feldSetzen(schluessel: string, name: string, wert: string) {
    zeileSetzen(schluessel, (alt) => ({ ...alt, entwurf: { ...alt.entwurf, [name]: wert } }))
    setFehler((f) => ({ ...f, [schluessel]: '' }))
  }

  async function zeileUebernehmen(z: ImportDateiZeile) {
    if (!stand) return
    const geprueft = zeileAusEntwurf(z.art, stand.staende[z.schluessel].entwurf)
    if (!geprueft.ok) {
      setFehler((f) => ({ ...f, [z.schluessel]: geprueft.fehler }))
      return
    }
    setLaeuft(z.schluessel)
    setFehler((f) => ({ ...f, [z.schluessel]: '' }))
    try {
      const r = await uebernehmen(geprueft.zeile)
      if (r && 'error' in r) {
        setFehler((f) => ({ ...f, [z.schluessel]: r.error }))
        return
      }
      zeileSetzen(z.schluessel, (alt) => ({
        ...alt,
        status: 'uebernommen',
        meldung: r && 'info' in r ? r.info : 'Übernommen.',
        link: r && 'info' in r ? r.link : undefined,
      }))
      router.refresh()
    } catch {
      setFehler((f) => ({ ...f, [z.schluessel]: 'Die Übernahme ist fehlgeschlagen — bitte noch einmal versuchen.' }))
    } finally {
      setLaeuft(null)
    }
  }

  const zahlen = useMemo(() => {
    const alle = stand ? Object.values(stand.staende) : []
    return {
      gesamt: alle.length,
      offen: alle.filter((s) => s.status === 'offen').length,
      uebernommen: alle.filter((s) => s.status === 'uebernommen').length,
      ausgelassen: alle.filter((s) => s.status === 'ausgelassen').length,
    }
  }, [stand])

  if (!geladen) return null

  if (!stand) {
    return (
      <div className="import-start">
        <label className="field" style={{ maxWidth: 480 }}>
          <span>Importdatei (.json)</span>
          <input type="file" accept=".json,application/json" onChange={(e) => void dateiGewaehlt(e.target.files?.[0])} />
        </label>
        {dateiFehler && <div className="notice danger">{dateiFehler}</div>}
        <p className="small muted" style={{ maxWidth: 640 }}>
          Die Datei enthält Vorschläge für Konten, Verträge, Darlehen, Steuertermine, Planumsatz und die
          Stellschrauben der Prognose. Nichts davon wird beim Hochladen gespeichert: jede Zeile steht danach
          einzeln zur Prüfung, lässt sich ändern und wird erst mit „Übernehmen" angelegt.
        </p>
      </div>
    )
  }

  const { datei, staende } = stand

  return (
    <div className="import">
      <div className="import-kopf">
        <div>
          <strong>{datei.titel}</strong>
          {datei.stand && <span className="muted"> · Stand {tagDeutsch(datei.stand)}</span>}
          <div className="small muted">
            {zahlen.offen} offen · {zahlen.uebernommen} übernommen · {zahlen.ausgelassen} ausgelassen (von{' '}
            {zahlen.gesamt})
          </div>
        </div>
        <div className="import-kopf-knoepfe">
          <label title="Zeigt nur Zeilen, die noch offen sind." className="import-schalter small">
            <input type="checkbox" checked={nurOffene} onChange={(e) => setNurOffene(e.target.checked)} /> nur offene
            zeigen
          </label>
          <button title="Schließt die Importdatei; der gemerkte Prüfstand wird verworfen."
            type="button"
            className="small"
            onClick={() => {
              if (zahlen.offen > 0 && !window.confirm(`Noch ${zahlen.offen} Zeilen offen — Import trotzdem schließen?`)) return
              setFehler({})
              setStand(null)
            }}
          >
            Import schließen
          </button>
        </div>
      </div>

      {!darfUebernehmen && (
        <div className="notice warn">Übernehmen können nur Administratoren — Sie können die Zeilen ansehen.</div>
      )}

      {IMPORT_ARTEN.map((art) => {
        const zeilen = datei.zeilen.filter(
          (z) => z.art === art && (!nurOffene || staende[z.schluessel]?.status === 'offen'),
        )
        if (zeilen.length === 0) return null
        const offen = datei.zeilen.filter((z) => z.art === art && staende[z.schluessel]?.status === 'offen').length
        return (
          <section key={art} className="import-gruppe">
            <h2>
              {ART_LABELS[art]} <span className="muted small">{offen > 0 ? `${offen} offen` : 'alles geprüft'}</span>
            </h2>
            {zeilen.map((z) => {
              const s = staende[z.schluessel]
              if (!s) return null
              const vergleich = abgleich(art, s.entwurf, bestand)
              const probe = vorschau(art, s.entwurf)
              return (
                <article key={z.schluessel} className={`import-zeile ${s.status}`}>
                  <header>
                    <span className={`badge ${HERKUNFT_TON[z.herkunft]}`}>{HERKUNFT_LABELS[z.herkunft]}</span>
                    <strong className="import-titel">{zeilenTitel(art, s.entwurf)}</strong>
                    {s.status === 'uebernommen' && <span className="badge success">übernommen</span>}
                    {s.status === 'ausgelassen' && <span className="badge neutral">ausgelassen</span>}
                    {s.status === 'offen' && vergleich?.erledigt && <span className="badge info">schon in KRNL</span>}
                  </header>

                  {(z.quelle || z.hinweis) && (
                    <p className="small muted import-hinweis">
                      {z.quelle && <span>Quelle: {z.quelle}. </span>}
                      {z.hinweis}
                    </p>
                  )}

                  {s.status === 'offen' ? (
                    <>
                      <div className="import-felder">
                        {IMPORT_FELDER[art]
                          .filter((f) => !f.nurWenn || (s.entwurf[f.nurWenn.feld] ?? '') === f.nurWenn.wert)
                          .map((f) => (
                            <Feld
                              key={f.name}
                              feld={f}
                              wert={s.entwurf[f.name] ?? ''}
                              setzen={(wert) => feldSetzen(z.schluessel, f.name, wert)}
                            />
                          ))}
                      </div>
                      {(probe || vergleich) && (
                        <p className="small import-probe">
                          {probe && <span>{probe}. </span>}
                          {vergleich && <span className="muted">{vergleich.text}</span>}
                        </p>
                      )}
                      {fehler[z.schluessel] && <div className="notice danger">{fehler[z.schluessel]}</div>}
                      <div className="import-knoepfe">
                        {vergleich?.erledigt ? (
                          // Steht schon so in KRNL (anderes Gerät, früherer Lauf): nur abhaken, nichts anlegen.
                          <button title="Hakt die Zeile ab, ohne etwas anzulegen; sie steht schon so in KRNL."
                            type="button"
                            className="primary"
                            disabled={laeuft !== null}
                            onClick={() =>
                              zeileSetzen(z.schluessel, (alt) => ({ ...alt, status: 'uebernommen', meldung: vergleich.text }))
                            }
                          >
                            Abhaken
                          </button>
                        ) : (
                          <button title="Legt diese geprüfte Zeile in KRNL an."
                            type="button"
                            className="primary"
                            disabled={!darfUebernehmen || laeuft !== null}
                            onClick={() => void zeileUebernehmen(z)}
                          >
                            {laeuft === z.schluessel ? 'Übernehme …' : 'Übernehmen'}
                          </button>
                        )}
                        <button title="Lässt die Zeile aus; es wird nichts angelegt."
                          type="button"
                          disabled={laeuft !== null}
                          onClick={() => zeileSetzen(z.schluessel, (alt) => ({ ...alt, status: 'ausgelassen' }))}
                        >
                          Auslassen
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="import-erledigt">
                      <span className="small">
                        {s.status === 'uebernommen' ? s.meldung : 'Nicht übernommen.'}{' '}
                        {s.status === 'uebernommen' && s.link && <Link href={s.link}>ansehen</Link>}
                      </span>
                      <button title="Stellt die Zeile wieder auf offen; bereits Angelegtes bleibt bestehen."
                        type="button"
                        className="small"
                        onClick={() =>
                          zeileSetzen(z.schluessel, (alt) => ({ status: 'offen', entwurf: alt.entwurf }))
                        }
                      >
                        Wieder öffnen
                      </button>
                    </div>
                  )}
                </article>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}

/** „2026-11-30" → „30.11.2026"; alles andere bleibt, wie es in der Datei steht. */
function tagDeutsch(text: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : text
}

function Feld({ feld, wert, setzen }: { feld: ImportFeld; wert: string; setzen: (wert: string) => void }) {
  const titel = (
    <span>
      {feld.label}
      {feld.pflicht ? ' *' : ''}
    </span>
  )
  const klasse = `field import-feld${feld.breit ? ' breit' : ''}${feld.pflicht && wert.trim() === '' ? ' leer' : ''}`
  if (feld.typ === 'auswahl') {
    return (
      <label className={klasse}>
        {titel}
        <Auswahl value={wert} onAuswahl={setzen} aria-label={feld.label}>
          {!feld.auswahl?.some((a) => a.wert === wert) && <option value="">— bitte wählen —</option>}
          {feld.auswahl?.map((a) => (
            <option key={a.wert} value={a.wert}>
              {a.label}
            </option>
          ))}
        </Auswahl>
      </label>
    )
  }
  return (
    <label className={klasse}>
      {titel}
      <input
        type={feld.typ === 'datum' ? 'date' : feld.typ === 'monat' ? 'month' : 'text'}
        inputMode={feld.typ === 'zahl' ? 'decimal' : feld.typ === 'ganzzahl' ? 'numeric' : undefined}
        value={wert}
        onChange={(e) => setzen(e.target.value)}
      />
    </label>
  )
}
