'use client'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type ActionResult, isActionError } from '@/modules/shared/action'
import type { AbverkaufStand } from '@/modules/verkauf/abverkauf'
import { FENSTER, type Fenster, type TeilZeile, dauerText, istRueckblick, reichweiteText } from '@/modules/verkauf/abverkauf-logik'
import { Zahl, useAenderungen } from './montage-brett'

/**
 * Abverkauf (0144): das Command Center für den Release-Tag. Fragt alle vier
 * Sekunden den Stand ab. Oben, was gerade läuft; in der Mitte das Ranking
 * der Teile — ganz oben steht, was als Nächstes ausgeht. Jede Zeile hat den
 * Knopf „Ausverkauft setzen": das Teil zählt dann für den Shop als 0, und
 * damit alles, was es in der Stückliste hat.
 *
 * Rückblick (Entscheidungslog 2026-11-30): mit einem Fenster ab 7 Tagen
 * zeigt dasselbe Brett den Schnitt je Woche und die Reichweite in Tagen,
 * Wochen, Monaten — und fragt nur noch alle 30 Sekunden nach.
 */

const TAKT_MS = 4000
const TAKT_RUECKBLICK_MS = 30000
/** So viele Plätze zeigt das Ranking, bevor „alle zeigen" nötig wird. */
const PLAETZE = 10

function prognose(t: TeilZeile, lang: boolean): string {
  if (t.zustand === 'gesperrt') return 'von Hand ausverkauft gesetzt'
  if (t.zustand === 'ueberverkauft') return `überverkauft um ${t.fehlt.toLocaleString('de-DE')}`
  if (t.zustand === 'leer') return 'ausverkauft'
  if (t.minuten === null) return lang ? 'kein Verbrauch im Zeitraum' : 'kein Abverkauf'
  return lang ? `reicht ${reichweiteText(t.minuten)}` : `leer in ${dauerText(t.minuten)}`
}

function Zeile({
  t,
  puls,
  darf,
  lang,
  schalten,
}: {
  t: TeilZeile
  puls?: 'mehr' | 'weniger'
  darf: boolean
  /** Rückblick: Schnitt je Woche und Reichweite statt Tempo je Stunde. */
  lang: boolean
  schalten: (t: TeilZeile, sperren: boolean) => Promise<string | null>
}) {
  const [frage, setFrage] = useState(false)
  const [laeuft, setLaeuft] = useState(false)
  const [fehler, setFehler] = useState<string | null>(null)
  const sperren = t.zustand !== 'gesperrt'

  async function ausfuehren() {
    setLaeuft(true)
    setFehler(await schalten(t, sperren))
    setLaeuft(false)
    setFrage(false)
  }

  return (
    <li className={`abv-zeile ${t.zustand}${puls ? ` puls-${puls}` : ''}`}>
      <span className="abv-rang" aria-label={t.rang ? `Platz ${t.rang}` : undefined}>{t.rang ?? '–'}</span>
      <div className="abv-teil">
        <span className="abv-name" title={t.name}>{t.name}</span>
        <span className="abv-neben">
          {lang && <>{t.frei.toLocaleString('de-DE')} Stück frei · </>}
          in {t.artikel.toLocaleString('de-DE')} {t.artikel === 1 ? 'Produkt' : 'Produkten'}
          {t.je !== 1 && <> · {t.je.toLocaleString('de-DE')} je Tastatur</>}
          {t.sku && <> · {t.sku}</>}
        </span>
        <span className="abv-balken" aria-hidden="true">
          <span style={{ width: `${Math.round(t.anteil * 100)}%` }} />
        </span>
      </div>
      <div className="abv-reicht">
        <Zahl wert={t.reicht} />
        <span className="abv-klein">reicht für</span>
      </div>
      <div className="abv-tempo">
        <span><strong>{t.verkauft.toLocaleString('de-DE')}</strong> verkauft</span>
        <span>{t.tempo > 0 ? <><strong>{t.tempo.toLocaleString('de-DE')}</strong> {lang ? 'je Woche' : 'je Std'}</> : 'kein Tempo'}</span>
        {/* Stück des Teils — bei einem Stück je Tastatur wäre es dieselbe Zahl wie „verkauft". */}
        {lang && t.stueck > 0 && (t.je !== 1 || t.alt > 0) && (
          <span title={t.alt > 0 ? `davon ${t.alt.toLocaleString('de-DE')} über Alt-Artikel derselben Artikelnummer` : undefined}>
            <strong>{t.stueck.toLocaleString('de-DE')}</strong> Stück{t.alt > 0 ? ' (mit Alt-Artikel)' : ''}
          </span>
        )}
      </div>
      <div className="abv-prognose" role="status">{prognose(t, lang)}</div>
      {darf && (
        <div className="abv-knopf">
          {frage ? (
            <>
              <button title="Bestätigt und setzt das Teil für den Shop auf 0 oder gibt es wieder frei." type="button" className={sperren ? 'small danger' : 'small'} disabled={laeuft} onClick={ausfuehren}>
                {laeuft ? '…' : sperren ? 'Ja, auf 0' : 'Ja, freigeben'}
              </button>
              <button title="Bricht ab — am Teil ändert sich nichts." type="button" className="small" disabled={laeuft} onClick={() => setFrage(false)}>Nein</button>
            </>
          ) : (
            <button title="Setzt das Teil nach Rückfrage für den Shop auf 0 oder gibt es wieder frei." type="button" className={sperren ? 'small danger' : 'small'} onClick={() => setFrage(true)}>
              {sperren ? 'Ausverkauft setzen' : 'Freigeben'}
            </button>
          )}
        </div>
      )}
      {frage && (
        <p className="abv-frage">
          {sperren
            ? `„${t.name}" zählt dann für den Shop als 0 — ${t.artikel === 1 ? 'das Produkt' : `alle ${t.artikel} Produkte`} mit diesem Teil in der Stückliste ${t.artikel === 1 ? 'geht' : 'gehen'} in jeder Variante, die es braucht, auf ausverkauft.`
            : `„${t.name}" zählt wieder mit seinem Bestand — die Varianten mit diesem Teil kommen zurück in den Verkauf.`}
        </p>
      )}
      {fehler && <p className="abv-frage fehler">{fehler}</p>}
    </li>
  )
}

export function AbverkaufBrett({
  anfang,
  darf,
  teilSperren,
}: {
  anfang: AbverkaufStand
  darf: boolean
  teilSperren: (variantId: string, gesperrt: boolean) => Promise<ActionResult>
}) {
  const [stand, setStand] = useState(anfang)
  const [fenster, setFenster] = useState<Fenster>(anfang.fenster)
  const [projekt, setProjekt] = useState<string | null>(anfang.projekt)
  const [fehler, setFehler] = useState<string | null>(null)
  const [alter, setAlter] = useState(0)
  const [alle, setAlle] = useState(false)
  const brett = useRef<HTMLDivElement>(null)

  const laden = useCallback(async () => {
    try {
      const q = new URLSearchParams({ fenster })
      if (projekt) q.set('projekt', projekt)
      const r = await fetch(`/api/abverkauf?${q}`, { cache: 'no-store' })
      if (!r.ok) throw new Error(r.status === 401 ? 'Abgemeldet — bitte neu anmelden' : `Fehler ${r.status}`)
      setStand((await r.json()) as AbverkaufStand)
      setFehler(null)
    } catch (err) {
      setFehler(err instanceof Error ? err.message : 'Keine Verbindung')
    }
  }, [fenster, projekt])

  useEffect(() => {
    void laden()
    const takt = setInterval(() => { if (!document.hidden) void laden() }, istRueckblick(fenster) ? TAKT_RUECKBLICK_MS : TAKT_MS)
    const sichtbar = () => { if (!document.hidden) void laden() }
    document.addEventListener('visibilitychange', sichtbar)
    // Auswahl in der Adresse halten — ein Neuladen zeigt dieselbe Sicht.
    const q = new URLSearchParams()
    if (fenster !== 'heute') q.set('fenster', fenster)
    if (projekt) q.set('projekt', projekt)
    window.history.replaceState(null, '', `${window.location.pathname}${q.size ? `?${q}` : ''}`)
    return () => {
      clearInterval(takt)
      document.removeEventListener('visibilitychange', sichtbar)
    }
  }, [laden, fenster, projekt])

  useEffect(() => {
    const t = setInterval(() => setAlter(Math.max(0, Math.round((Date.now() - new Date(stand.stand).getTime()) / 1000))), 1000)
    return () => clearInterval(t)
  }, [stand.stand])

  async function schalten(t: TeilZeile, sperren: boolean): Promise<string | null> {
    try {
      const r = await teilSperren(t.id, sperren)
      if (isActionError(r)) return r.error
      await laden()
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'Aktion fehlgeschlagen'
    }
  }

  const werte = new Map<string, number>(stand.teile.map((t) => [t.id, t.reicht]))
  werte.set('#stueck', stand.stueck).set('#bestellungen', stand.bestellungen)
  const puls = useAenderungen(werte)
  // Rückblick: der Schnitt je Woche; „seit" steht, wenn das Fenster weiter zurückreicht als die Bestellungen in KRNL.
  const lang = stand.rueckblick != null
  const seit = stand.rueckblick?.seit ? new Date(stand.rueckblick.seit).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' }) : null
  const tageText = stand.rueckblick ? `${Math.round(stand.rueckblick.tage).toLocaleString('de-DE')} ${Math.round(stand.rueckblick.tage) === 1 ? 'Tag' : 'Tage'}` : ''
  const veraltet = fehler !== null || alter > (lang ? 90 : 20)

  const rang = stand.teile.filter((t) => t.rang !== null)
  const leer = stand.teile.filter((t) => t.zustand === 'leer')
  const gesperrt = stand.teile.filter((t) => t.zustand === 'gesperrt')
  const naechster = rang.find((t) => t.zustand === 'ueberverkauft' || t.minuten !== null) ?? null
  const sichtbar = alle ? rang : rang.slice(0, PLAETZE)
  const maxVerlauf = Math.max(1, ...stand.verlauf)
  const fensterText = FENSTER.find((f) => f.wert === stand.fenster)?.label ?? 'heute'

  return (
    <div ref={brett} className="montage-brett abv-brett">
      <div className="abv-leiste">
        <div className="abv-wahl" role="group" aria-label="Zeitfenster live">
          {FENSTER.filter((f) => !f.rueckblick).map((f) => (
            <button title="Zeigt den Abverkauf live für dieses Zeitfenster." key={f.wert} type="button" className="small" aria-pressed={fenster === f.wert} onClick={() => setFenster(f.wert)}>
              {f.label}
            </button>
          ))}
        </div>
        <div className="abv-wahl" role="group" aria-label="Rückblick">
          <span className="abv-klein abv-wahl-titel">Rückblick</span>
          {FENSTER.filter((f) => f.rueckblick).map((f) => (
            <button title="Zeigt den Rückblick für diesen Zeitraum mit Schnitt je Woche und Reichweite." key={f.wert} type="button" className="small" aria-pressed={fenster === f.wert} onClick={() => setFenster(f.wert)}>
              {f.label}
            </button>
          ))}
        </div>
        {stand.projekte.length > 1 && (
          <div className="abv-wahl" role="group" aria-label="Shop-Projekt">
            <button title="Zeigt den Abverkauf aller Shop-Projekte." type="button" className="small" aria-pressed={projekt === null} onClick={() => setProjekt(null)}>alle</button>
            {stand.projekte.map((p) => (
              <button title="Zeigt nur den Abverkauf dieses Shop-Projekts." key={p} type="button" className="small" aria-pressed={projekt === p} onClick={() => setProjekt(p)}>{p}</button>
            ))}
          </div>
        )}
        <div className="montage-live" role="status">
          <span className={`montage-punkt${veraltet ? ' aus' : ''}`} aria-hidden="true" />
          {fehler ? fehler : veraltet ? `Stand vor ${alter} s` : 'Live'}
          <button title="Schaltet das Brett in den Vollbildmodus und wieder zurück."
            type="button"
            className="small"
            onClick={() => {
              if (document.fullscreenElement) void document.exitFullscreen()
              else void brett.current?.requestFullscreen?.()
            }}
          >
            Vollbild
          </button>
        </div>
      </div>

      {stand.shopify !== 'schreiben' && (
        <p className="abv-hinweis">
          Shopify steht auf „{stand.shopify === 'probe' ? 'Probelauf' : 'nur lesen'}" — „Ausverkauft setzen" wirkt in KRNL, an den Shop geht nichts hinaus.
        </p>
      )}

      <div className="montage-kopf">
        <div className={`montage-gesamt${puls.get('#stueck') ? ` puls-${puls.get('#stueck')}` : ''}`}>
          <span className="montage-kopf-titel">Tastaturen verkauft · {fensterText}</span>
          <Zahl wert={stand.stueck} />
          <span className="montage-kopf-neben">
            in {stand.bestellungen.toLocaleString('de-DE')} {stand.bestellungen === 1 ? 'Bestellung' : 'Bestellungen'}
            {seit && <> · Bestellungen in KRNL seit {seit}</>}
          </span>
        </div>
        <div className="montage-gesamt">
          <span className="montage-kopf-titel">{lang ? `Schnitt · ${tageText}` : 'Tempo · letzte 15 Min'}</span>
          <Zahl wert={Math.round(stand.tempo)} />
          <span className="montage-kopf-neben">{lang ? 'Tastaturen je Woche' : 'Tastaturen je Stunde'}</span>
          <span
            className={`abv-verlauf${lang ? ' lang' : ''}`}
            aria-label={stand.verlaufEinheit === 'woche' ? 'Verkäufe je Woche, älteste links' : stand.verlaufEinheit === 'tag' ? 'Verkäufe je Tag, älteste links' : 'Verkäufe je 5 Minuten, letzte Stunde'}
          >
            {stand.verlauf.map((v, i) => (
              // Feste Reihenfolge: Zeitscheiben, älteste links.
              // eslint-disable-next-line react/no-array-index-key
              <span key={i} style={{ height: `${Math.max(6, (v / maxVerlauf) * 100)}%` }} className={v > 0 ? 'an' : undefined} title={`${v} Stück`} />
            ))}
          </span>
        </div>
        <div className={`montage-gesamt abv-naechster ${naechster?.zustand ?? ''}`}>
          <span className="montage-kopf-titel">Geht als Nächstes aus</span>
          {naechster ? (
            <>
              <span className="abv-naechster-name">{naechster.name}</span>
              <span className="montage-kopf-neben">
                {naechster.zustand === 'ueberverkauft'
                  ? `überverkauft um ${naechster.fehlt.toLocaleString('de-DE')}`
                  : `reicht für ${naechster.reicht.toLocaleString('de-DE')} · ${prognose(naechster, lang)}`}
              </span>
            </>
          ) : (
            <>
              <span className="abv-naechster-name ruhig">nichts in Sicht</span>
              <span className="montage-kopf-neben">{lang ? 'kein Teil mit Verbrauch im Zeitraum' : 'kein Teil läuft bei diesem Tempo leer'}</span>
            </>
          )}
        </div>
      </div>

      <div className="abv-raster">
        <section className="abv-karte">
          <header>
            <h2>Was zuerst ausgeht</h2>
            <span className="abv-klein">
              Reichweite in Tastaturen · oben steht, was am schnellsten auf 0 läuft
              {lang && <> · gerechnet mit dem Schnitt über {tageText} (bestellt, auch wenn noch nicht gebaut)</>}
            </span>
          </header>
          {rang.length === 0 ? (
            <p className="montage-leer">Kein Teil mit Bestand — nichts läuft gerade ab.</p>
          ) : (
            <ol className="abv-liste">
              {sichtbar.map((t) => (
                <Zeile key={t.id} t={t} puls={puls.get(t.id)} darf={darf} lang={lang} schalten={schalten} />
              ))}
            </ol>
          )}
          {rang.length > PLAETZE && (
            <button title="Zeigt alle Teile der Rangliste oder wieder nur die ersten zehn." type="button" className="small abv-mehr" onClick={() => setAlle(!alle)}>
              {alle ? 'Nur die ersten zeigen' : `Alle ${rang.length} Teile zeigen`}
            </button>
          )}
          {gesperrt.length > 0 && (
            <>
              <h3>Von Hand ausverkauft gesetzt</h3>
              <ol className="abv-liste">
                {gesperrt.map((t) => <Zeile key={t.id} t={t} darf={darf} lang={lang} schalten={schalten} />)}
              </ol>
            </>
          )}
          {leer.length > 0 && (
            <details className="abv-leer">
              <summary>Schon ausverkauft ({leer.length})</summary>
              <ol className="abv-liste">
                {leer.map((t) => <Zeile key={t.id} t={t} darf={darf} lang={lang} schalten={schalten} />)}
              </ol>
            </details>
          )}
        </section>

        <div className="abv-seite">
          {stand.auflagen.map((a) => {
            const gesamt = a.bis - a.von + 1
            const voll = a.vergeben >= gesamt
            return (
              <section key={a.id} className="abv-karte">
                <header>
                  <h2>{a.name}</h2>
                  <Link href={`/verkauf/auflagen?auflage=${a.id}`} className="small">Liste</Link>
                </header>
                <p className="abv-auflage">
                  <Zahl wert={a.vergeben} /> <span>von {gesamt.toLocaleString('de-DE')} Nummern vergeben</span>
                </p>
                <span className="abv-balken gross" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, Math.round((a.vergeben / gesamt) * 100))}%` }} />
                </span>
                {a.letzte.length > 0 && (
                  <p className="abv-klein">
                    Zuletzt: {a.letzte.map((l) => `Nr. ${l.nummer} → ${l.bestellung}`).join(' · ')}
                  </p>
                )}
                {a.ohneNummer > 0 && (
                  <p className={`abv-klein ${voll ? 'warn' : ''}`}>
                    {voll
                      ? `Auflage voll — ${a.ohneNummer.toLocaleString('de-DE')} verkaufte Stück ohne Nummer.`
                      : `${a.ohneNummer.toLocaleString('de-DE')} Stück warten auf ihre Nummer (kommt innerhalb von zwei Minuten).`}
                  </p>
                )}
              </section>
            )
          })}

          <section className="abv-karte">
            <header><h2>Was läuft</h2><span className="abv-klein">{fensterText}</span></header>
            {stand.artikel.length === 0 ? (
              <p className="abv-klein">Noch keine Bestellung in diesem Zeitfenster.</p>
            ) : (
              <ul className="abv-renner">
                {stand.artikel.map((a) => (
                  <li key={a.id}>
                    <span className="abv-renner-name" title={a.name}>{a.name}</span>
                    <span className="abv-balken" aria-hidden="true"><span style={{ width: `${Math.max(3, a.anteil * 100)}%` }} /></span>
                    <strong>{a.menge.toLocaleString('de-DE')}</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {stand.optionen.length > 0 && (
            <section className="abv-karte">
              <header><h2>Beliebteste Optionen</h2><span className="abv-klein">{fensterText}</span></header>
              <ul className="abv-renner">
                {stand.optionen.map((o) => (
                  <li key={`${o.option}|${o.wert}`}>
                    <span className="abv-renner-name" title={`${o.option}: ${o.wert}`}>
                      <span className="abv-klein">{o.option}</span> {o.wert}
                    </span>
                    <span className="abv-balken" aria-hidden="true"><span style={{ width: `${Math.max(3, o.anteil * 100)}%` }} /></span>
                    <strong>{o.menge.toLocaleString('de-DE')}</strong>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
