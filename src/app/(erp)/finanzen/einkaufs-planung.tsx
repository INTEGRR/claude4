'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { Auswahl } from '@/components/auswahl'
import { TableWrap } from '@/components/ui'
import type { ActionResult } from '@/modules/shared/action'
import { money, qty } from '@/modules/shared/format'
import {
  type PlanPeriode,
  type Planbestellung,
  bedarf,
  betragAus,
  periodenIndex,
  wirkung,
  zahltagIn,
} from '@/modules/finanzen/einkaufsplanung'
import { zahlAlsText, zahlAusText } from '@/modules/finanzen/import-format'

export interface PlanTeil {
  variant_id: string
  sku: string | null
  name: string
  /** Menge je gefertigtem Stück laut Stückliste. */
  je_stueck: number
  /** Einkaufspreis (Standard) in Euro; 0 = noch keiner hinterlegt. */
  ek: number
}

/** Was gerade gezogen wird. */
type Gezogen =
  | { art: 'plan'; id: string }
  | { art: 'teil'; teil: PlanTeil; menge: number }
  | { art: 'frei' }

/**
 * Einkaufsplanung im Cashflow (0150): Teile einer Stückliste oder ein freier
 * Betrag werden in einen Zeitraum gezogen — die Prognose rechnet danach neu
 * und zeigt je Zeitraum, was die Planung an Kasse kostet. Für Tastatur und
 * Touch gibt es dieselben Handgriffe ohne Ziehen: „einplanen in" am Teil,
 * ◀ ▶ an der Planbestellung.
 */
export function EinkaufsPlanung({
  perioden,
  labels,
  heute,
  plan,
  stuecklisten,
  gewaehlt,
  teile,
  raster,
  anlegen,
  verschieben,
  entfernen,
}: {
  perioden: PlanPeriode[]
  labels: string[]
  heute: string
  plan: Planbestellung[]
  stuecklisten: { id: string; name: string }[]
  gewaehlt: string | null
  teile: PlanTeil[]
  raster: 'woche' | 'monat'
  anlegen: (parameter: unknown) => Promise<ActionResult>
  verschieben: (id: string, zahlungAm: string) => Promise<ActionResult>
  entfernen: (id: string) => Promise<ActionResult>
}) {
  const router = useRouter()
  const [laeuft, starten] = useTransition()
  const [gezogen, setGezogen] = useState<Gezogen | null>(null)
  const [ziel, setZiel] = useState<number | null>(null)
  const [fehler, setFehler] = useState<string | null>(null)
  const [meldung, setMeldung] = useState<string | null>(null)
  const [stueckzahl, setStueckzahl] = useState('100')
  const [mengen, setMengen] = useState<Record<string, string>>({})
  const [frei, setFrei] = useState({ bezeichnung: '', betrag: '' })

  const zeitraumWort = raster === 'woche' ? 'Woche' : 'Monat'
  const stueck = zahlAusText(stueckzahl)

  /** Menge eines Teils: die Handeingabe, sonst Stückzahl × Menge je Stück. */
  function mengeVon(teil: PlanTeil): number {
    const hand = mengen[teil.variant_id]
    if (hand !== undefined && hand.trim() !== '') return zahlAusText(hand)
    return bedarf(Number.isNaN(stueck) ? 0 : stueck, teil.je_stueck)
  }

  function ausfuehren(arbeit: () => Promise<ActionResult>) {
    setFehler(null)
    setMeldung(null)
    starten(async () => {
      const r = await arbeit()
      if (r && 'error' in r) {
        setFehler(r.error)
        return
      }
      if (r && 'info' in r) setMeldung(r.info)
      // Das Neuladen gehört zum selben Übergang: die Fläche bleibt „in
      // Arbeit", bis die neu gerechnete Prognose da ist — sonst stünden für
      // einen Moment die alten Zahlen neben der neuen Planbestellung.
      starten(() => router.refresh())
    })
  }

  function teilEinplanen(teil: PlanTeil, menge: number, index: number) {
    if (!(menge > 0)) {
      setFehler(`Bitte eine Menge für „${teil.name}" angeben.`)
      return
    }
    ausfuehren(() =>
      anlegen({ variant_id: teil.variant_id, menge, preis: teil.ek, zahlung_am: zahltagIn(perioden[index], heute) }),
    )
  }

  function freiEinplanen(index: number) {
    const betrag = zahlAusText(frei.betrag)
    if (frei.bezeichnung.trim() === '' || Number.isNaN(betrag) || !(betrag > 0)) {
      setFehler('Für den freien Betrag bitte Bezeichnung und Betrag angeben.')
      return
    }
    ausfuehren(async () => {
      const r = await anlegen({
        bezeichnung: frei.bezeichnung.trim(),
        betrag,
        zahlung_am: zahltagIn(perioden[index], heute),
      })
      if (!(r && 'error' in r)) setFrei({ bezeichnung: '', betrag: '' })
      return r
    })
  }

  function planVerschieben(id: string, index: number) {
    const p = plan.find((x) => x.id === id)
    if (!p || index < 0 || index >= perioden.length) return
    if (periodenIndex(p.zahlung_am, perioden, heute) === index) return
    ausfuehren(() => verschieben(id, zahltagIn(perioden[index], heute)))
  }

  function ablegen(index: number) {
    const g = gezogen
    setGezogen(null)
    setZiel(null)
    if (!g || laeuft) return
    if (g.art === 'plan') planVerschieben(g.id, index)
    else if (g.art === 'teil') teilEinplanen(g.teil, g.menge, index)
    else freiEinplanen(index)
  }

  function ziehen(e: React.DragEvent, g: Gezogen, text: string) {
    // Firefox zieht nur, wenn Daten gesetzt sind; gelesen wird der Zustand.
    e.dataTransfer.setData('text/plain', text)
    e.dataTransfer.effectAllowed = 'move'
    setGezogen(g)
  }

  const jePeriode = perioden.map((_, i) => plan.filter((p) => periodenIndex(p.zahlung_am, perioden, heute) === i))
  const spaeter = plan.filter((p) => periodenIndex(p.zahlung_am, perioden, heute) === -1)
  const summe = plan.reduce((s, p) => s + p.betrag, 0)
  const zeitraumWahl = [
    <option key="leer" value="">
      einplanen in …
    </option>,
    ...labels.map((l, i) => (
      <option key={perioden[i].von} value={String(i)}>
        {l}
      </option>
    )),
  ]

  return (
    <div className="plan">
      <p className="small muted plan-hinweis">
        Ein Teil oder einen freien Betrag in {raster === 'woche' ? 'eine Woche' : 'einen Monat'} ziehen. Eine
        Planbestellung ist keine Bestellung — sie rechnet nur in der Prognose mit: im Zahl{zeitraumWort.toLowerCase()}{' '}
        voll. Kauft die Wareneinsatz-Quote im Zeitraum ohnehin Ware ein, wird die Planbestellung damit verrechnet
        (vorgezogen, nicht verdoppelt).
        {plan.length > 0 && (
          <>
            {' '}
            <strong>
              Geplant: {plan.length} über {money(summe)}.
            </strong>
          </>
        )}
      </p>

      {fehler && <div className="notice danger">{fehler}</div>}
      {meldung && !fehler && (
        <div className="notice success">
          {meldung}
          {laeuft && ' Die Prognose rechnet neu …'}
        </div>
      )}
      {laeuft && !meldung && !fehler && <div className="notice info">Die Prognose rechnet neu …</div>}

      <div className={`plan-leiste${laeuft ? ' laeuft' : ''}`} aria-busy={laeuft}>
        {perioden.map((p, i) => {
          const delta = wirkung(p)
          return (
            <div
              key={p.von}
              className={`plan-spalte${ziel === i && gezogen ? ' ziel' : ''}`}
              onDragOver={(e) => {
                if (!gezogen) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (ziel !== i) setZiel(i)
              }}
              onDragLeave={() => setZiel((z) => (z === i ? null : z))}
              onDrop={(e) => {
                e.preventDefault()
                ablegen(i)
              }}
            >
              <div className="mono-label">{labels[i]}</div>
              <div className="plan-saldo mono" style={p.endsaldo < 0 ? { color: 'var(--danger)' } : undefined}>
                {money(p.endsaldo)}
              </div>
              <div className="small plan-delta">
                {Math.abs(delta) >= 0.005 ? (
                  <span style={{ color: delta < 0 ? 'var(--wichtig)' : 'var(--success)' }}>
                    {delta < 0 ? '−' : '+'}
                    {money(Math.abs(delta))} durch Planung
                  </span>
                ) : (
                  <span className="muted">&nbsp;</span>
                )}
              </div>
              {jePeriode[i].map((b) => (
                <div
                  key={b.id}
                  className="plan-chip"
                  draggable={!laeuft}
                  onDragStart={(e) => ziehen(e, { art: 'plan', id: b.id }, b.bezeichnung)}
                  onDragEnd={() => {
                    setGezogen(null)
                    setZiel(null)
                  }}
                  title={`${b.bezeichnung} — Zahlung am ${b.zahlung_am.slice(8, 10)}.${b.zahlung_am.slice(5, 7)}.${b.zahlung_am.slice(0, 4)}`}
                >
                  <span className="plan-chip-text">{b.bezeichnung}</span>
                  <span className="plan-chip-fuss">
                    <span className="mono">{money(b.betrag)}</span>
                    <span className="plan-chip-knoepfe">
                      <button title="Verschiebt die Planbestellung in den Zeitraum davor."
                        type="button"
                        className="small"
                        aria-label={`„${b.bezeichnung}" eine ${zeitraumWort} früher`}
                        disabled={laeuft || i === 0}
                        onClick={() => planVerschieben(b.id, i - 1)}
                      >
                        ◀
                      </button>
                      <button title="Verschiebt die Planbestellung in den Zeitraum danach."
                        type="button"
                        className="small"
                        aria-label={`„${b.bezeichnung}" eine ${zeitraumWort} später`}
                        disabled={laeuft || i === perioden.length - 1}
                        onClick={() => planVerschieben(b.id, i + 1)}
                      >
                        ▶
                      </button>
                      <button title="Nimmt die Planbestellung aus der Prognose."
                        type="button"
                        className="small"
                        aria-label={`„${b.bezeichnung}" entfernen`}
                        disabled={laeuft}
                        onClick={() => ausfuehren(() => entfernen(b.id))}
                      >
                        ×
                      </button>
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )
        })}
      </div>

      {spaeter.length > 0 && (
        <p className="small muted">
          Nach diesem Zeitraum geplant:{' '}
          {spaeter.map((b, i) => (
            <span key={b.id}>
              {i > 0 && ' · '}
              {b.bezeichnung} ({money(b.betrag)}){' '}
              <button title="Nimmt die Planbestellung aus der Prognose."
                type="button"
                className="small"
                aria-label={`„${b.bezeichnung}" entfernen`}
                disabled={laeuft}
                onClick={() => ausfuehren(() => entfernen(b.id))}
              >
                ×
              </button>
            </span>
          ))}
        </p>
      )}

      <div className="plan-ablage">
        <div className="row">
          <label className="field">
            <span>Teile aus Stückliste</span>
            <Auswahl
              value={gewaehlt ?? ''}
              aria-label="Stückliste"
              onAuswahl={(id) => {
                const q = new URLSearchParams()
                if (raster === 'woche') q.set('raster', 'woche')
                if (id) q.set('stueckliste', id)
                setMengen({})
                const text = q.toString()
                router.push(`/finanzen${text ? `?${text}` : ''}`, { scroll: false })
              }}
            >
              <option value="">— Stückliste wählen —</option>
              {stuecklisten.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Auswahl>
          </label>
          <label className="field shrink">
            <span>Stückzahl</span>
            <input
              inputMode="numeric"
              value={stueckzahl}
              onChange={(e) => {
                setStueckzahl(e.target.value)
                setMengen({})
              }}
              style={{ width: 110 }}
            />
          </label>
          {gewaehlt && (
            <Link title="Öffnet die Einkaufspreise aller Teile dieser Stückliste." className="btn small shrink" href={`/fertigung/stuecklisten/${gewaehlt}/preise`}>
              EK-Preise dieser Stückliste
            </Link>
          )}
        </div>

        {gewaehlt && teile.length > 0 && (
          <TableWrap>
            <table className="plan-teile">
              <thead>
                <tr>
                  <th aria-label="Ziehen" />
                  <th>Teil</th>
                  <th style={{ textAlign: 'right' }}>je Stück</th>
                  <th style={{ textAlign: 'right' }}>Menge</th>
                  <th style={{ textAlign: 'right' }}>EK</th>
                  <th style={{ textAlign: 'right' }}>Betrag</th>
                  <th>Ohne Ziehen</th>
                </tr>
              </thead>
              <tbody>
                {teile.map((t) => {
                  const menge = mengeVon(t)
                  const betrag = betragAus(Number.isNaN(menge) ? 0 : menge, t.ek)
                  const ziehbar = betrag > 0 && !laeuft
                  // Gezogen wird an Griff und Name — nicht an der ganzen Zeile: ein
                  // Eingabefeld in einer ziehbaren Zeile lässt sich sonst kaum bedienen.
                  const griff = ziehbar
                    ? {
                        draggable: true,
                        onDragStart: (e: React.DragEvent) => ziehen(e, { art: 'teil', teil: t, menge }, t.name),
                        onDragEnd: () => {
                          setGezogen(null)
                          setZiel(null)
                        },
                      }
                    : {}
                  return (
                    <tr key={t.variant_id} className={ziehbar ? 'ziehbar' : undefined}>
                      <td className="plan-griff" aria-hidden {...griff}>
                        {ziehbar ? '⠿' : ''}
                      </td>
                      <td className="plan-teil-name" {...griff}>
                        {t.sku && <span className="mono muted">{t.sku} </span>}
                        {t.name}
                      </td>
                      <td className="mono muted" style={{ textAlign: 'right' }}>
                        {qty(t.je_stueck)}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <input
                          inputMode="decimal"
                          aria-label={`Menge ${t.name}`}
                          value={mengen[t.variant_id] ?? (Number.isNaN(menge) ? '' : zahlAlsText(menge))}
                          onChange={(e) => setMengen((m) => ({ ...m, [t.variant_id]: e.target.value }))}
                          style={{ width: 90, textAlign: 'right' }}
                        />
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {t.ek > 0 ? money(t.ek) : <span className="muted">kein Preis</span>}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>
                        {betrag > 0 ? money(betrag) : '—'}
                      </td>
                      <td>
                        {betrag > 0 ? (
                          <Auswahl
                            value=""
                            aria-label={`${t.name} einplanen in`}
                            disabled={laeuft}
                            onAuswahl={(wert) => {
                              if (wert !== '') teilEinplanen(t, menge, Number(wert))
                            }}
                          >
                            {zeitraumWahl}
                          </Auswahl>
                        ) : (
                          <span className="small muted">{t.ek > 0 ? 'Menge fehlt' : 'erst EK-Preis eintragen'}</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        {gewaehlt && teile.length === 0 && <p className="small muted">Diese Stückliste hat keine Positionen.</p>}

        <div className="row plan-frei">
          <label className="field">
            <span>Freier Betrag: Bezeichnung</span>
            <input
              value={frei.bezeichnung}
              placeholder="z. B. Nachbestellung Gehäuse"
              onChange={(e) => setFrei((f) => ({ ...f, bezeichnung: e.target.value }))}
            />
          </label>
          <label className="field shrink">
            <span>Betrag (€)</span>
            <input
              inputMode="decimal"
              value={frei.betrag}
              onChange={(e) => setFrei((f) => ({ ...f, betrag: e.target.value }))}
              style={{ width: 130 }}
            />
          </label>
          <div
            className={`plan-chip plan-frei-griff shrink${frei.bezeichnung.trim() && zahlAusText(frei.betrag) > 0 ? '' : ' aus'}`}
            draggable={!laeuft && frei.bezeichnung.trim() !== '' && zahlAusText(frei.betrag) > 0}
            onDragStart={(e) => ziehen(e, { art: 'frei' }, frei.bezeichnung)}
            onDragEnd={() => {
              setGezogen(null)
              setZiel(null)
            }}
          >
            <span aria-hidden>⠿</span> ziehen
          </div>
          <div className="shrink">
            <Auswahl
              value=""
              aria-label="Freien Betrag einplanen in"
              disabled={laeuft}
              onAuswahl={(wert) => {
                if (wert !== '') freiEinplanen(Number(wert))
              }}
            >
              {zeitraumWahl}
            </Auswahl>
          </div>
        </div>
      </div>
    </div>
  )
}
