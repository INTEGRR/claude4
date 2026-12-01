'use client'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { TableWrap } from '@/components/ui'
import type { ActionResult } from '@/modules/shared/action'
import { money, qty } from '@/modules/shared/format'
import { zahlAlsText, zahlAusText } from '@/modules/finanzen/import-format'
import {
  type IstMonat,
  type Planprodukt,
  SZENARIEN,
  SZENARIO_LABEL,
  type Szenario,
  band,
  einheitlich,
  umsatz,
  vorschlagAusIst,
} from '@/modules/finanzen/produktplan'

/** Schlüssel einer geplanten Menge: Planprodukt, Monat (JJJJ-MM), Szenario. */
const k = (id: string, monat: string, szenario: Szenario) => `${id}|${monat}|${szenario}`

/**
 * Umsatzplan je Produkt (0151): oben die Annahme — welches Szenario, je
 * Produkt Preis und Stück je Monat für Worst, Basis und Best —, darunter die
 * Monate des gewählten Szenarios, jede Zelle überschreibbar. Gespeichert wird
 * beim Verlassen eines Feldes; die Summe geht in den Umsatzplan.
 */
export function ProduktPlan({
  monate,
  laufenderMonat,
  produkte,
  mengen,
  ist,
  bestAufschlagPct,
  worstAbschlagPct,
  mengenSetzen,
  preisSetzen,
}: {
  monate: { monat: string; label: string }[]
  laufenderMonat: string
  produkte: Planprodukt[]
  mengen: Record<string, number>
  ist: Record<string, IstMonat[]>
  bestAufschlagPct: number
  worstAbschlagPct: number
  mengenSetzen: (parameter: unknown) => Promise<ActionResult>
  preisSetzen: (id: string, preisNetto: number) => Promise<ActionResult>
}) {
  const router = useRouter()
  const [laeuft, starten] = useTransition()
  const [szenario, setSzenario] = useState<Szenario>('base')
  const [fehler, setFehler] = useState<string | null>(null)
  /** Was gerade in einem Feld steht, solange es vom gespeicherten Wert abweicht. */
  const [eingaben, setEingaben] = useState<Record<string, string>>({})
  /** Die Annahme je Monat, die gerade getippt wird: Produkt → Szenario → Text. */
  const [annahmen, setAnnahmen] = useState<Record<string, Partial<Record<Szenario, string>>>>({})

  function ausfuehren(arbeit: () => Promise<ActionResult>, danach?: () => void) {
    setFehler(null)
    starten(async () => {
      const r = await arbeit()
      if (r && 'error' in r) {
        setFehler(r.error)
        return
      }
      danach?.()
      starten(() => router.refresh())
    })
  }

  const menge = (id: string, monat: string, s: Szenario) => mengen[k(id, monat, s)]
  /** Womit gerechnet wird: die eigene Menge des Szenarios, sonst die Basis (so rechnet auch die Datenbank). */
  const wirksam = (id: string, monat: string, s: Szenario) => menge(id, monat, s) ?? menge(id, monat, 'base') ?? 0

  function zelleSpeichern(p: Planprodukt, monat: string) {
    const feld = k(p.id, monat, szenario)
    const text = eingaben[feld]
    if (text === undefined) return
    const zahl = text.trim() === '' ? 0 : zahlAusText(text)
    if (Number.isNaN(zahl) || zahl < 0) {
      setFehler(`„${text}" ist keine Menge (${p.name}, ${monate.find((m) => m.monat === monat)?.label}).`)
      return
    }
    const verwerfen = () =>
      setEingaben((e) => {
        const { [feld]: _weg, ...rest } = e
        return rest
      })
    // Ein geleertes Feld ohne gespeicherten Wert bleibt leer (im Worst/Best gilt dann weiter die Basis).
    const gespeichert = menge(p.id, monat, szenario)
    if ((text.trim() === '' && gespeichert === undefined) || (gespeichert !== undefined && Math.abs(zahl - gespeichert) < 0.005)) {
      verwerfen()
      return
    }
    ausfuehren(() => mengenSetzen({ planprodukt_id: p.id, von: monat, bis: monat, [szenario]: zahl }), verwerfen)
  }

  function preisSpeichern(p: Planprodukt) {
    const feld = `preis|${p.id}`
    const text = eingaben[feld]
    if (text === undefined) return
    const zahl = zahlAusText(text)
    if (Number.isNaN(zahl) || zahl < 0) {
      setFehler(`„${text}" ist kein Preis (${p.name}).`)
      return
    }
    const verwerfen = () =>
      setEingaben((e) => {
        const { [feld]: _weg, ...rest } = e
        return rest
      })
    if (Math.abs(zahl - p.preis_netto) < 0.005) {
      verwerfen()
      return
    }
    ausfuehren(() => preisSetzen(p.id, Math.round(zahl * 100) / 100), verwerfen)
  }

  /** Die Annahme für ALLE Monate setzen — nur die Szenarien, in denen etwas steht. */
  function annahmeAnwenden(p: Planprodukt) {
    const werte: Partial<Record<Szenario, number>> = {}
    for (const s of SZENARIEN) {
      const text = annahmen[p.id]?.[s]
      if (text === undefined || text.trim() === '') continue
      const zahl = zahlAusText(text)
      if (Number.isNaN(zahl) || zahl < 0) {
        setFehler(`„${text}" ist keine Menge (${p.name}, ${SZENARIO_LABEL[s]}).`)
        return
      }
      werte[s] = zahl
    }
    if (Object.keys(werte).length === 0) {
      setFehler(`Bitte für „${p.name}" mindestens eine Annahme eintragen.`)
      return
    }
    ausfuehren(
      () => mengenSetzen({ planprodukt_id: p.id, von: monate[0].monat, bis: monate.at(-1)!.monat, ...werte }),
      () =>
        setAnnahmen((a) => {
          const { [p.id]: _weg, ...rest } = a
          return rest
        }),
    )
  }

  /** Basis aus dem Ist-Schnitt vorschlagen, Worst und Best über das Band der Stellschrauben. */
  function schnittVorschlagen(p: Planprodukt) {
    const schnitt = vorschlagAusIst(ist[p.id] ?? [], laufenderMonat, p.art)
    if (schnitt === null) return
    const b = band(schnitt, bestAufschlagPct, worstAbschlagPct)
    setAnnahmen((a) => ({
      ...a,
      [p.id]: { worst: zahlAlsText(b.worst), base: zahlAlsText(b.base), best: zahlAlsText(b.best) },
    }))
  }

  const summe = (monat: string) =>
    produkte.reduce((s, p) => s + umsatz(p.art, wirksam(p.id, monat, szenario), p.preis_netto), 0)
  const jahr = monate.reduce((s, m) => s + summe(m.monat), 0)
  const istMonate = [...new Set(Object.values(ist).flatMap((x) => x.map((m) => m.monat)))].sort()

  return (
    <div className="produktplan">
      <div className="produktplan-kopf">
        <span className="mono-label">Annahme</span>
        <span className="produktplan-szenarien" role="group" aria-label="Szenario">
          {SZENARIEN.map((s) => (
            <button title="Schaltet die Mengentabelle auf dieses Szenario um."
              key={s}
              type="button"
              className={`small${s === szenario ? ' primary' : ''}`}
              aria-pressed={s === szenario}
              onClick={() => setSzenario(s)}
            >
              {SZENARIO_LABEL[s]}
            </button>
          ))}
        </span>
        <span className="small muted">
          Umsatz {SZENARIO_LABEL[szenario]} im Zeitraum: <strong>{money(jahr)}</strong> netto
          {laeuft && ' · rechnet neu …'}
        </span>
      </div>

      {fehler && <div className="notice danger">{fehler}</div>}

      <TableWrap>
        <table className="produktplan-tabelle" aria-busy={laeuft}>
          <thead>
            <tr>
              <th>Produkt</th>
              <th style={{ textAlign: 'right' }}>Preis netto</th>
              <th>Ist (Stück)</th>
              <th>Annahme je Monat: Worst · Basis · Best</th>
              {monate.map((m) => (
                <th key={m.monat} style={{ textAlign: 'right' }}>
                  {m.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {produkte.map((p) => {
              const istP = ist[p.id] ?? []
              const schnitt = vorschlagAusIst(istP, laufenderMonat, p.art)
              return (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>
                    <div className="small muted" title={p.artikel.join('\n')}>
                      {p.art === 'pauschal'
                        ? 'Betrag je Monat'
                        : p.artikel.length === 0
                          ? 'ohne Artikel — kein Ist'
                          : `${p.artikel.length} Artikel`}
                    </div>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    {p.art === 'pauschal' ? (
                      <span className="muted">—</span>
                    ) : (
                      <input
                        inputMode="decimal"
                        aria-label={`Preis netto ${p.name}`}
                        value={eingaben[`preis|${p.id}`] ?? zahlAlsText(p.preis_netto)}
                        disabled={laeuft}
                        onChange={(e) => setEingaben((x) => ({ ...x, [`preis|${p.id}`]: e.target.value }))}
                        onBlur={() => preisSpeichern(p)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur()
                        }}
                        style={{ width: 84, textAlign: 'right' }}
                      />
                    )}
                  </td>
                  <td className="small">
                    {istMonate.length === 0 || istP.length === 0 ? (
                      <span className="muted">—</span>
                    ) : (
                      istMonate.map((m) => {
                        const wert = istP.find((x) => x.monat === m)
                        const zahl = wert ? (p.art === 'pauschal' ? wert.netto : wert.stueck) : 0
                        return (
                          <div key={m} className="mono" style={{ whiteSpace: 'nowrap' }}>
                            <span className="muted">
                              {m.slice(5, 7)}/{m.slice(2, 4)}
                              {m === laufenderMonat ? '*' : ''}
                            </span>{' '}
                            {qty(Math.round(zahl))}
                          </div>
                        )
                      })
                    )}
                  </td>
                  <td>
                    <span className="produktplan-annahme">
                      {SZENARIEN.map((s) => {
                        const fest = einheitlich(monate.map((m) => menge(p.id, m.monat, s)))
                        return (
                          <input
                            key={s}
                            inputMode="decimal"
                            aria-label={`${p.name}: Annahme ${SZENARIO_LABEL[s]} je Monat`}
                            title={SZENARIO_LABEL[s]}
                            placeholder={SZENARIO_LABEL[s]}
                            value={annahmen[p.id]?.[s] ?? (fest !== null ? zahlAlsText(fest) : '')}
                            disabled={laeuft}
                            onChange={(e) =>
                              setAnnahmen((a) => ({ ...a, [p.id]: { ...a[p.id], [s]: e.target.value } }))
                            }
                            style={{ width: 70, textAlign: 'right' }}
                          />
                        )
                      })}
                      <button
                        type="button"
                        className="small"
                        disabled={laeuft || annahmen[p.id] === undefined}
                        onClick={() => annahmeAnwenden(p)}
                        title="Diese Mengen in alle Monate schreiben"
                      >
                        Für alle Monate
                      </button>
                    </span>
                    {schnitt !== null && (
                      <button title="Füllt die Annahmen mit dem Ist-Schnitt vor; gespeichert wird noch nichts."
                        type="button"
                        className="produktplan-link small"
                        disabled={laeuft}
                        onClick={() => schnittVorschlagen(p)}
                      >
                        Schnitt aus dem Ist vorschlagen ({p.art === 'pauschal' ? money(schnitt) : qty(schnitt)})
                      </button>
                    )}
                  </td>
                  {monate.map((m) => {
                    const feld = k(p.id, m.monat, szenario)
                    const wert = menge(p.id, m.monat, szenario)
                    // Ohne eigene Menge im Worst/Best gilt die Basis — sie steht blass im Feld.
                    const basis = szenario === 'base' ? undefined : menge(p.id, m.monat, 'base')
                    return (
                      <td key={m.monat} style={{ textAlign: 'right' }}>
                        <input
                          inputMode="decimal"
                          aria-label={`${p.name} ${m.label} ${SZENARIO_LABEL[szenario]}`}
                          value={eingaben[feld] ?? (wert !== undefined ? zahlAlsText(wert) : '')}
                          placeholder={basis !== undefined ? zahlAlsText(basis) : '0'}
                          title={wert === undefined && basis !== undefined ? 'Keine eigene Annahme — es gilt die Basis' : undefined}
                          disabled={laeuft}
                          onChange={(e) => setEingaben((x) => ({ ...x, [feld]: e.target.value }))}
                          onBlur={() => zelleSpeichern(p, m.monat)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') e.currentTarget.blur()
                          }}
                          style={{ width: p.art === 'pauschal' ? 84 : 62, textAlign: 'right' }}
                        />
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>
                <strong>Umsatz netto ({SZENARIO_LABEL[szenario]})</strong>
                <div className="small muted">steht so im Umsatzplan und rechnet im Cashflow</div>
              </td>
              {monate.map((m) => (
                <td key={m.monat} className="mono" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {money(summe(m.monat))}
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      </TableWrap>
      <p className="small muted" style={{ margin: 0 }}>
        Gespeichert wird beim Verlassen eines Feldes. Ohne eigene Annahme für Worst oder Best gilt die Basis des
        Produkts. * laufender Monat, noch unvollständig. Ist: bestätigte Aufträge der zugehörigen Artikel.
      </p>
    </div>
  )
}
