'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type FormEvent, useMemo, useState, useTransition } from 'react'
import { Auswahl } from '@/components/auswahl'
import { grammAusEingabe, hrefFuer, isoTag, mitFilter, zahlLesen } from '@/modules/listen/adresse'
import type { Chip } from '@/modules/listen/chips'
import type { FeldTyp, ListenSchema } from '@/modules/listen/typen'
import { DATUM_SCHNELL, type FeldFilter, type FilterZustand, TEXT_OPS, type TextOp, brauchtText } from '@/modules/listen/zustand'

/**
 * Client-Insel der Filterleiste (Entscheidungslog 2026-12-06): Chips,
 * Feldwahl und Editor je Feldtyp. Jede Änderung ist eine Navigation auf die
 * neue Adresse (Zurück-Taste, teilbar) — der Server rechnet Liste und Zähler.
 * Haken und Ja/Nein wirken sofort, Zahl und Text mit „Übernehmen".
 */

export interface InselFeld {
  schluessel: string
  label: string
  typ: FeldTyp
  standard: boolean
  hinweis?: string
  beispiel?: string
  /** Produkt: Beschriftung des Zusatzhakens „nur …" — ohne: kein Zusatzhaken. */
  nurText?: string
}

export interface InselOption {
  wert: string
  label: string
  anzahl: number
}

export interface InselArtikel {
  id: string
  name: string
  anzahl: number
  variantenAktiv: number
  varianten: { id: string; name: string; sku: string | null; aktiv: boolean; anzahl: number }[]
}

const TYPNAME: Record<FeldTyp, string> = {
  auswahl: 'Haken',
  janein: 'Ja/Nein',
  zahl: 'Zahl',
  gewicht: 'Gewicht',
  datum: 'Datum',
  text: 'Text',
  produkt: 'Produkt',
}

const zahlDe = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3, useGrouping: false })

export function FilterleisteInsel({
  pfad,
  schema,
  zustand,
  fremde,
  felder,
  chips,
  optionen,
  produktBaum,
  abfrage,
}: {
  pfad: string
  schema: ListenSchema
  zustand: FilterZustand
  fremde: [string, string][]
  felder: InselFeld[]
  chips: Chip[]
  optionen: Record<string, InselOption[]>
  produktBaum: InselArtikel[]
  /** Kanonische Abfrage — setzt Entwürfe im Editor nach jeder Navigation zurück. */
  abfrage: string
}) {
  const router = useRouter()
  const [offen, setOffen] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const href = (z: FilterZustand) => hrefFuer(pfad, schema, z, fremde)
  const gehe = (z: FilterZustand) => startTransition(() => router.push(href(z), { scroll: false }))
  const setze = (schluessel: string, f: FeldFilter | null) => gehe(mitFilter(zustand, schluessel, f))

  const aktiv = new Set(chips.map((c) => c.schluessel))
  const bereit = felder.filter((f) => f.standard && !aktiv.has(f.schluessel))
  const feld = offen && offen !== '__neu' ? felder.find((f) => f.schluessel === offen) : undefined

  return (
    <div className="fl-insel">
      <div className="fl-chips" aria-busy={pending}>
        {chips.map((c) => (
          <span key={c.schluessel} className={`fl-chip an${offen === c.schluessel ? ' offen' : ''}`}>
            <button
              type="button"
              className="fl-chip-text"
              title={`Filter ${c.label} ändern.`}
              aria-expanded={offen === c.schluessel}
              onClick={() => setOffen(offen === c.schluessel ? null : c.schluessel)}
            >
              <b>{c.label}</b>
              {c.op && <span className="fl-op">{c.op}</span>}
              {c.wert && <span className="fl-wert">{c.wert}</span>}
            </button>
            <Link
              className="fl-chip-x"
              href={href(mitFilter(zustand, c.schluessel, null))}
              scroll={false}
              title={`Filter ${c.label} entfernen.`}
              aria-label={`Filter ${c.label} entfernen`}
              onClick={() => setOffen(null)}
            >
              ✕
            </Link>
          </span>
        ))}
        {bereit.map((f) => (
          <button
            key={f.schluessel}
            type="button"
            className={`fl-chip bereit${offen === f.schluessel ? ' offen' : ''}`}
            title={`Nach ${f.label} filtern.`}
            aria-expanded={offen === f.schluessel}
            onClick={() => setOffen(offen === f.schluessel ? null : f.schluessel)}
          >
            {f.label} <span aria-hidden>▾</span>
          </button>
        ))}
        <button
          type="button"
          className={`fl-chip neu${offen === '__neu' ? ' offen' : ''}`}
          title="Weiteres Feld als Filter wählen."
          aria-expanded={offen === '__neu'}
          onClick={() => setOffen(offen === '__neu' ? null : '__neu')}
        >
          + Filter
        </button>
        {pending && <span className="led on" title="Lädt …" aria-label="Lädt" />}
      </div>

      {offen === '__neu' && (
        <div className="fl-editor" role="group" aria-label="Feld wählen">
          <div className="fl-editor-kopf">
            <b>Feld wählen</b>
            <button type="button" className="small" title="Schließt die Feldwahl." onClick={() => setOffen(null)}>
              Schließen
            </button>
          </div>
          <div className="fl-optionen">
            {felder.map((f) => (
              <button
                key={f.schluessel}
                type="button"
                className="fl-opt"
                title={f.hinweis ?? `Nach ${f.label} filtern.`}
                onClick={() => setOffen(f.schluessel)}
              >
                {f.label} <span className="fl-typ">{TYPNAME[f.typ]}</span>
                {aktiv.has(f.schluessel) && <span className="fl-n">aktiv</span>}
              </button>
            ))}
          </div>
        </div>
      )}

      {feld && (
        <div className="fl-editor" role="group" aria-label={`Filter ${feld.label}`}>
          <div className="fl-editor-kopf">
            <b>
              {feld.label} <span className="fl-typ">{TYPNAME[feld.typ]}</span>
            </b>
            <span className="actions" style={{ gap: 6 }}>
              {aktiv.has(feld.schluessel) && (
                <button
                  type="button"
                  className="small"
                  title="Entfernt diesen Filter."
                  onClick={() => {
                    setOffen(null)
                    setze(feld.schluessel, null)
                  }}
                >
                  Entfernen
                </button>
              )}
              <button type="button" className="small primary" title="Schließt den Editor — der Filter bleibt." onClick={() => setOffen(null)}>
                Fertig
              </button>
            </span>
          </div>
          <Editor
            // Zahl und Text starten nach jeder Navigation neu; Haken und
            // Produktbaum behalten Suche und Aufgeklapptes (sie gleichen
            // sich selbst an die Adresse an).
            key={feld.typ === 'auswahl' || feld.typ === 'produkt' ? feld.schluessel : `${feld.schluessel}|${abfrage}`}
            feld={feld}
            filter={zustand.filter[feld.schluessel]}
            optionen={optionen[feld.schluessel] ?? []}
            produktBaum={produktBaum}
            setze={(f) => setze(feld.schluessel, f)}
          />
          {feld.hinweis && <p className="small muted fl-hinweis">{feld.hinweis}</p>}
        </div>
      )}
    </div>
  )
}

function Editor({
  feld,
  filter,
  optionen,
  produktBaum,
  setze,
}: {
  feld: InselFeld
  filter: FeldFilter | undefined
  optionen: InselOption[]
  produktBaum: InselArtikel[]
  setze: (f: FeldFilter | null) => void
}) {
  switch (feld.typ) {
    case 'auswahl':
      return <HakenEditor feld={feld} filter={filter} optionen={optionen} setze={setze} />
    case 'janein':
      return <JaNeinEditor feld={feld} filter={filter} setze={setze} />
    case 'zahl':
    case 'gewicht':
      return <BereichEditor feld={feld} filter={filter} setze={setze} />
    case 'datum':
      return <DatumEditor feld={feld} filter={filter} setze={setze} />
    case 'text':
      return <TextEditor feld={feld} filter={filter} setze={setze} />
    case 'produkt':
      return <ProduktEditor filter={filter} baum={produktBaum} nurText={feld.nurText} setze={setze} />
  }
}

function HakenEditor({
  feld,
  filter,
  optionen,
  setze,
}: {
  feld: InselFeld
  filter: FeldFilter | undefined
  optionen: InselOption[]
  setze: (f: FeldFilter | null) => void
}) {
  const ausAdresse = filter?.typ === 'auswahl' ? filter.werte : []
  const [werte, setWerte] = useState<string[]>(ausAdresse)
  // Adresse geändert (Zurück-Taste, Chip entfernt): Entwurf angleichen.
  const sig = JSON.stringify(ausAdresse)
  const [letzte, setLetzte] = useState(sig)
  if (sig !== letzte) {
    setLetzte(sig)
    setWerte(ausAdresse)
  }
  const umschalten = (w: string) => {
    const neu = werte.includes(w) ? werte.filter((x) => x !== w) : [...werte, w]
    setWerte(neu)
    setze({ typ: 'auswahl', werte: neu })
  }
  if (optionen.length === 0) return <p className="small muted">Keine Werte in der Liste.</p>
  return (
    <>
      <div className="fl-optionen">
        {optionen.map((o) => (
          <label key={o.wert} className={`fl-opt${o.anzahl === 0 ? ' leer' : ''}`} title={`${feld.label} „${o.label}" zeigen oder nicht.`}>
            <input type="checkbox" checked={werte.includes(o.wert)} onChange={() => umschalten(o.wert)} />
            <span>{o.label}</span>
            <span className="fl-n">{o.anzahl}</span>
          </label>
        ))}
      </div>
      <p className="small muted fl-hinweis">
        Angehakt wird gezeigt — mehrere Haken heißt: eines davon. Die Zahl sagt, wie viele es mit den übrigen Filtern wären.
      </p>
    </>
  )
}

function JaNeinEditor({
  feld,
  filter,
  setze,
}: {
  feld: InselFeld
  filter: FeldFilter | undefined
  setze: (f: FeldFilter | null) => void
}) {
  const wert = filter?.typ === 'janein' ? filter.wert : null
  return (
    <div className="actions fl-janein" style={{ gap: 6 }}>
      {[true, false].map((w) => (
        <button
          key={String(w)}
          type="button"
          aria-pressed={wert === w}
          className={wert === w ? 'fl-gedrueckt' : undefined}
          title={`${feld.label}: ${w ? 'ja' : 'nein'} — nochmal klicken hebt den Filter auf.`}
          onClick={() => setze(wert === w ? null : { typ: 'janein', wert: w })}
        >
          {w ? 'ja' : 'nein'}
        </button>
      ))}
    </div>
  )
}

function BereichEditor({
  feld,
  filter,
  setze,
}: {
  feld: InselFeld
  filter: FeldFilter | undefined
  setze: (f: FeldFilter | null) => void
}) {
  const gewicht = feld.typ === 'gewicht'
  const b = filter?.typ === 'bereich' ? filter : { ab: null, bis: null }
  const grenze = b.ab ?? b.bis
  const startEinheit: 'g' | 'kg' = gewicht && grenze !== null && grenze < 1000 ? 'g' : 'kg'
  const anzeige = (n: number | null) => (n === null ? '' : zahlDe(gewicht && startEinheit === 'kg' ? n / 1000 : n))
  const [ab, setAb] = useState(anzeige(b.ab))
  const [bis, setBis] = useState(anzeige(b.bis))
  const [einheit, setEinheit] = useState<'g' | 'kg'>(startEinheit)
  const [fehler, setFehler] = useState<string | null>(null)

  const lies = (s: string): number | null | 'falsch' => {
    if (s.trim() === '') return null
    const n = gewicht ? grammAusEingabe(s, einheit) : zahlLesen(s)
    return n === null ? 'falsch' : n
  }
  const uebernehmen = (e: FormEvent) => {
    e.preventDefault()
    const a = lies(ab)
    const z = lies(bis)
    if (a === 'falsch' || z === 'falsch') {
      setFehler(gewicht ? 'Bitte eine Zahl, z. B. 1,5' : 'Bitte eine Zahl, z. B. 2')
      return
    }
    if (a !== null && z !== null && a > z) {
      setFehler('„von" ist größer als „bis".')
      return
    }
    setFehler(null)
    setze(a === null && z === null ? null : { typ: 'bereich', ab: a, bis: z })
  }
  return (
    <form className="fl-bereich" onSubmit={uebernehmen}>
      <label className="field">
        <span>von</span>
        <input inputMode="decimal" value={ab} onChange={(e) => setAb(e.target.value)} placeholder="ohne Grenze" aria-invalid={!!fehler} />
      </label>
      <label className="field">
        <span>bis</span>
        <input inputMode="decimal" value={bis} onChange={(e) => setBis(e.target.value)} placeholder="ohne Grenze" aria-invalid={!!fehler} />
      </label>
      {gewicht && (
        <label className="field">
          <span>Einheit</span>
          <Auswahl value={einheit} onAuswahl={(w) => setEinheit(w === 'g' ? 'g' : 'kg')} aria-label="Einheit" style={{ width: 80 }}>
            <option value="kg">kg</option>
            <option value="g">g</option>
          </Auswahl>
        </label>
      )}
      <div className="field">
        <button type="submit" className="primary" title="Übernimmt die Grenzen als Filter.">
          Übernehmen
        </button>
      </div>
      {fehler ? (
        <p className="small fl-fehler" role="alert">{fehler}</p>
      ) : (
        <p className="small muted fl-hinweis">Ein Feld reicht{gewicht ? ' — Komma geht: „1,5" kg' : ''}; „von 1 bis 1" heißt genau 1.</p>
      )}
    </form>
  )
}

function DatumEditor({
  feld,
  filter,
  setze,
}: {
  feld: InselFeld
  filter: FeldFilter | undefined
  setze: (f: FeldFilter | null) => void
}) {
  const d = filter?.typ === 'datum' ? filter : { schnell: null, ab: null, bis: null }
  const [ab, setAb] = useState(d.ab ?? '')
  const [bis, setBis] = useState(d.bis ?? '')
  const [fehler, setFehler] = useState<string | null>(null)
  const uebernehmen = (e: FormEvent) => {
    e.preventDefault()
    const a = ab.trim() === '' ? null : isoTag(ab)
    const z = bis.trim() === '' ? null : isoTag(bis)
    if ((ab.trim() && !a) || (bis.trim() && !z)) {
      setFehler('Bitte ein Datum wählen.')
      return
    }
    if (a && z && a > z) {
      setFehler('„von" liegt nach „bis".')
      return
    }
    setFehler(null)
    setze(a === null && z === null ? null : { typ: 'datum', schnell: null, ab: a, bis: z })
  }
  return (
    <>
      <div className="actions fl-janein" style={{ gap: 6, flexWrap: 'wrap' }}>
        {DATUM_SCHNELL.map((s) => (
          <button
            key={s.wert}
            type="button"
            aria-pressed={d.schnell === s.wert}
            className={d.schnell === s.wert ? 'fl-gedrueckt' : undefined}
            title={`${feld.label}: ${s.label} (deutsche Zeit) — nochmal klicken hebt den Filter auf.`}
            onClick={() => setze(d.schnell === s.wert ? null : { typ: 'datum', schnell: s.wert, ab: null, bis: null })}
          >
            {s.label}
          </button>
        ))}
      </div>
      <form className="fl-bereich" onSubmit={uebernehmen}>
        <label className="field">
          <span>von</span>
          <input type="date" value={ab} onChange={(e) => setAb(e.target.value)} aria-invalid={!!fehler} />
        </label>
        <label className="field">
          <span>bis</span>
          <input type="date" value={bis} onChange={(e) => setBis(e.target.value)} aria-invalid={!!fehler} />
        </label>
        <div className="field">
          <button type="submit" className="primary" title="Übernimmt den Zeitraum als Filter.">
            Übernehmen
          </button>
        </div>
        {fehler ? (
          <p className="small fl-fehler" role="alert">{fehler}</p>
        ) : (
          <p className="small muted fl-hinweis">Ein Tag reicht; beide Tage zählen mit. Woche = Montag bis Sonntag.</p>
        )}
      </form>
    </>
  )
}

function TextEditor({
  feld,
  filter,
  setze,
}: {
  feld: InselFeld
  filter: FeldFilter | undefined
  setze: (f: FeldFilter | null) => void
}) {
  const [op, setOp] = useState<TextOp>(filter?.typ === 'text' ? filter.op : 'enthaelt')
  const [text, setText] = useState(filter?.typ === 'text' ? filter.text : '')
  const uebernehmen = (e: FormEvent) => {
    e.preventDefault()
    if (brauchtText(op) && !text.trim()) {
      setze(null)
      return
    }
    setze({ typ: 'text', op, text: brauchtText(op) ? text.trim() : '' })
  }
  return (
    <form className="fl-bereich" onSubmit={uebernehmen}>
      <label className="field">
        <span>Bedingung</span>
        <Auswahl value={op} onAuswahl={(w) => setOp(w as TextOp)} aria-label="Bedingung" style={{ minWidth: 150 }}>
          {TEXT_OPS.map((t) => (
            <option key={t.op} value={t.op}>{t.label}</option>
          ))}
        </Auswahl>
      </label>
      {brauchtText(op) && (
        <label className="field fl-text">
          <span>Text</span>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={feld.beispiel ?? ''} maxLength={100} />
        </label>
      )}
      <div className="field">
        <button type="submit" className="primary" title="Übernimmt die Bedingung als Filter.">
          Übernehmen
        </button>
      </div>
    </form>
  )
}

function ProduktEditor({
  filter,
  baum,
  nurText,
  setze,
}: {
  filter: FeldFilter | undefined
  baum: InselArtikel[]
  nurText?: string
  setze: (f: FeldFilter | null) => void
}) {
  const start = filter?.typ === 'produkt' ? filter : { artikel: [] as string[], varianten: [] as string[], nur: false }
  const [artikel, setArtikel] = useState<string[]>(start.artikel)
  const [varianten, setVarianten] = useState<string[]>(start.varianten)
  const [nur, setNur] = useState(start.nur)
  const [suche, setSuche] = useState('')
  const sig = JSON.stringify(start)
  const [letzte, setLetzte] = useState(sig)
  if (sig !== letzte) {
    setLetzte(sig)
    setArtikel(start.artikel)
    setVarianten(start.varianten)
    setNur(start.nur)
  }
  const [auf, setAuf] = useState<Set<string>>(
    () => new Set(baum.filter((a) => a.varianten.some((v) => start.varianten.includes(v.id))).map((a) => a.id)),
  )

  const sichtbar = useMemo(() => {
    const woerter = suche.toLowerCase().split(/\s+/).filter(Boolean)
    if (!woerter.length) return baum
    return baum.filter((a) => {
      const t = [a.name, ...a.varianten.flatMap((v) => [v.name, v.sku ?? ''])].join(' ').toLowerCase()
      return woerter.every((w) => t.includes(w))
    })
  }, [baum, suche])

  const melde = (a: string[], v: string[], n: boolean) => {
    setArtikel(a)
    setVarianten(v)
    setNur(n)
    setze(a.length || v.length ? { typ: 'produkt', artikel: a, varianten: v, nur: n } : null)
  }
  const artikelUmschalten = (x: InselArtikel) => {
    const ids = new Set(x.varianten.map((v) => v.id))
    const ohne = varianten.filter((v) => !ids.has(v))
    melde(artikel.includes(x.id) ? artikel.filter((a) => a !== x.id) : [...artikel, x.id], ohne, nur)
  }
  const varianteUmschalten = (x: InselArtikel, id: string) => {
    let v = varianten.includes(id) ? varianten.filter((w) => w !== id) : [...varianten, id]
    let a = artikel
    // Alle aktiven Varianten einzeln gewählt → der Artikel als Ganzes (auch künftige Varianten).
    const aktiveIds = x.varianten.filter((w) => w.aktiv).map((w) => w.id)
    if (aktiveIds.length > 1 && aktiveIds.every((w) => v.includes(w))) {
      v = v.filter((w) => !x.varianten.some((y) => y.id === w))
      a = [...a, x.id]
    }
    melde(a, v, nur)
  }
  const aufklappen = (id: string) =>
    setAuf((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <div className="fl-produkt">
      <label className="field">
        <span>Artikel suchen</span>
        <input type="search" value={suche} onChange={(e) => setSuche(e.target.value)} placeholder="Name, Merkmal oder SKU" />
      </label>
      <div className="fl-baum">
        {sichtbar.length === 0 && <p className="small muted">Kein Artikel passt.</p>}
        {sichtbar.map((x) => {
          const ganz = artikel.includes(x.id)
          const einzeln = x.varianten.filter((v) => varianten.includes(v.id)).length
          const istAuf = auf.has(x.id) || (suche.trim() !== '' && x.varianten.length > 1)
          const mehrere = x.varianten.length > 1
          return (
            <div key={x.id} className="fl-artikel">
              <div className="fl-artikel-zeile">
                {mehrere ? (
                  <button
                    type="button"
                    className="fl-auf"
                    aria-expanded={istAuf}
                    title={`Varianten von ${x.name} ${istAuf ? 'zuklappen' : 'zeigen'}.`}
                    onClick={() => aufklappen(x.id)}
                  >
                    {istAuf ? '▾' : '▸'}
                  </button>
                ) : (
                  <span className="fl-auf-platz" />
                )}
                <label className="fl-opt" title={`Alle Varianten von ${x.name} (auch künftige) wählen.`}>
                  <input type="checkbox" checked={ganz} onChange={() => artikelUmschalten(x)} />
                  <b>{x.name}</b>
                  <span className="muted small">
                    {ganz && mehrere
                      ? `alle ${x.variantenAktiv} Varianten`
                      : einzeln
                        ? `${einzeln} von ${Math.max(x.variantenAktiv, einzeln)} Varianten`
                        : mehrere
                          ? `${x.variantenAktiv} Varianten`
                          : ''}
                  </span>
                  <span className="fl-n">{x.anzahl}</span>
                </label>
              </div>
              {mehrere && istAuf && (
                <div className="fl-varianten">
                  {x.varianten.map((v) => (
                    <label key={v.id} className={`fl-opt${v.anzahl === 0 ? ' leer' : ''}`} title={`Nur die Variante ${v.name} wählen.`}>
                      <input
                        type="checkbox"
                        checked={ganz || varianten.includes(v.id)}
                        disabled={ganz}
                        onChange={() => varianteUmschalten(x, v.id)}
                      />
                      <span>
                        {v.name}
                        {!v.aktiv && <span className="muted"> (archiviert)</span>}
                      </span>
                      {v.sku && <span className="mono small muted">{v.sku}</span>}
                      <span className="fl-n">{v.anzahl}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
      {nurText && (
        <label className="fl-opt fl-nur" title="Zeigt nur Zeilen, in denen nichts anderes steckt.">
          <input
            type="checkbox"
            checked={nur}
            disabled={!artikel.length && !varianten.length}
            onChange={() => melde(artikel, varianten, !nur)}
          />
          <span>{nurText}</span>
        </label>
      )}
    </div>
  )
}
