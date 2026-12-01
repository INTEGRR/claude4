'use client'
import {
  Children,
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  isValidElement,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useRouter } from 'next/navigation'
import { isActionError } from '@/modules/shared/action'
import { type AuswahlOption, filtern, normalisieren, startwert } from './auswahl-logik'
import type { Kurzanlage } from './kurzanlage-typen'
import { NACHLADEN_AB, type NachladeArt } from '@/modules/shared/auswahl-suche'

/**
 * Auswahlbox mit Suche — ersetzt <select> in ganz KRNL (Betreiber
 * 2026-10-02: „Dropdowns müssen eine interaktive Box mit Filter/Suche sein").
 *
 * Bewusst als Austausch gebaut: dieselben Kinder (<option>, <optgroup>),
 * dieselben Props (name, defaultValue, required, multiple, disabled) und
 * dieselben Formularwerte wie ein natives <select> — Server Actions merken
 * keinen Unterschied. Der Wächter tests/auswahl.test.ts verbietet <select>
 * im internen Teil.
 *
 * - Knopf zeigt die Wahl; Klick, Pfeiltaste oder Tippen öffnet die Liste.
 * - Ab acht Optionen steht oben ein Suchfeld (Wörter in beliebiger
 *   Reihenfolge, ohne Akzente; `data-suche` an der Option sucht mit).
 * - Liste im Top-Layer (popover): wird weder von Tabellen abgeschnitten
 *   noch von Dialogen verdeckt; klappt nach oben, wenn unten kein Platz ist.
 * - `nachladen` (A2): die Seite liefert höchstens 500 Einträge mit — wer
 *   tippt, sucht zusätzlich im Server in ALLEN (Artikel, Kunden,
 *   Lieferanten); Treffer erscheinen in derselben Liste.
 * - Formular: versteckte Felder tragen den Wert, ein unsichtbares
 *   Pflichtfeld meldet `required`; Zurücksetzen des Formulars stellt die
 *   Vorgabe wieder her.
 */

const SUCHE_AB = 8

interface Props {
  name?: string
  defaultValue?: string | number | readonly string[]
  /** Gesteuert (Client-Komponenten); dann meldet onAuswahl die Wahl. */
  value?: string
  onAuswahl?: (wert: string) => void
  required?: boolean
  disabled?: boolean
  multiple?: boolean
  /** Text im Knopf, solange nichts gewählt ist (Mehrfachauswahl). */
  placeholder?: string
  id?: string
  className?: string
  style?: CSSProperties
  title?: string
  'aria-label'?: string
  'aria-invalid'?: boolean
  /**
   * Kurzanlage: „+ Neu anlegen" in der Liste, Mini-Formular im Panel, der
   * neue Eintrag ist danach gewählt (src/app/(erp)/kurzanlage.ts).
   */
  kurzanlage?: Kurzanlage
  /**
   * Serversuche (A2): beim Tippen zusätzlich in allen Einträgen dieser Art
   * suchen — für Listen, die größer sind als das, was die Seite mitliefert.
   */
  nachladen?: NachladeArt
  children?: ReactNode
}

function textVon(knoten: ReactNode): string {
  if (knoten == null || typeof knoten === 'boolean') return ''
  if (typeof knoten === 'string' || typeof knoten === 'number') return String(knoten)
  if (Array.isArray(knoten)) return knoten.map(textVon).join('')
  if (isValidElement<{ children?: ReactNode }>(knoten)) return textVon(knoten.props.children)
  return ''
}

interface OptionProps {
  value?: string | number
  label?: string
  disabled?: boolean
  children?: ReactNode
  'data-suche'?: string
}

/** <option>/<optgroup>-Kinder (auch in Fragmenten und Arrays) als flache Liste. */
function optionenAus(
  kinder: ReactNode,
  gruppe?: { text: string; gesperrt: boolean },
  aus: AuswahlOption[] = [],
): AuswahlOption[] {
  Children.forEach(kinder, (kind) => {
    if (!isValidElement<OptionProps>(kind)) return
    const p = kind.props
    if (kind.type === Fragment) {
      optionenAus(p.children, gruppe, aus)
    } else if (kind.type === 'optgroup') {
      optionenAus(p.children, { text: p.label ?? '', gesperrt: Boolean(p.disabled) }, aus)
    } else if (kind.type === 'option') {
      const text = textVon(p.children).replace(/\s+/g, ' ').trim()
      aus.push({
        wert: p.value != null ? String(p.value) : text,
        text,
        gruppe: gruppe?.text,
        deaktiviert: Boolean(p.disabled) || Boolean(gruppe?.gesperrt),
        suche: normalisieren(`${text} ${p['data-suche'] ?? ''} ${gruppe?.text ?? ''}`),
      })
    }
  })
  return aus
}

function alsListe(wert: string | string[]): string[] {
  return Array.isArray(wert) ? wert : [wert]
}

export function Auswahl({
  name,
  defaultValue,
  value,
  onAuswahl,
  required,
  disabled,
  multiple = false,
  placeholder,
  id,
  className,
  style,
  title,
  'aria-label': ariaLabel,
  'aria-invalid': ariaInvalid,
  kurzanlage,
  nachladen,
  children,
}: Props) {
  // Eben per Kurzanlage angelegt — bis die Seite sie selbst mitliefert.
  const [neue, setNeue] = useState<AuswahlOption[]>([])
  // Aus der Serversuche nachgeladen (A2) — bleiben, damit eine Wahl daraus ihren Text behält.
  const [geladen, setGeladen] = useState<AuswahlOption[]>([])
  const [sucht, setSucht] = useState(false)
  const ausKindern = useMemo(() => optionenAus(children), [children])
  const optionen = useMemo(() => {
    // Ein Servertreffer, den die Seite schon mitgeliefert hat, bringt seinen
    // Suchtext mit (Artikelnummer, Barcode) — sonst fände „K-013" den Artikel
    // nicht, obwohl er in der Liste steht (Inventurtag 2026-11-28).
    const zusatz = new Map(geladen.map((o) => [o.wert, o.suche]))
    const basis = ausKindern.map((o) => {
      const mehr = zusatz.get(o.wert)
      return mehr && !o.suche.includes(mehr) ? { ...o, suche: `${o.suche} ${mehr}` } : o
    })
    const bekannt = new Set(basis.map((o) => o.wert))
    const dazu: AuswahlOption[] = []
    for (const o of [...neue, ...geladen]) {
      if (bekannt.has(o.wert)) continue
      bekannt.add(o.wert)
      dazu.push(o)
    }
    return [...basis, ...dazu]
  }, [ausKindern, neue, geladen])
  const gesteuert = value !== undefined
  const [eigen, setEigen] = useState<string | string[]>(() => startwert(optionen, defaultValue, multiple))
  const wert: string | string[] = gesteuert ? value : eigen
  const gewaehlt = alsListe(wert)

  // Neue Vorgabe vom Server (nach dem Speichern) übernehmen, solange nichts
  // von Hand geändert wurde — wie es ein unberührtes Formularfeld täte.
  const vorgabeSchluessel = JSON.stringify(defaultValue ?? null)
  const letzteVorgabe = useRef(vorgabeSchluessel)
  const geaendert = useRef(false)
  useEffect(() => {
    if (letzteVorgabe.current === vorgabeSchluessel) return
    letzteVorgabe.current = vorgabeSchluessel
    if (!geaendert.current) setEigen(startwert(optionen, defaultValue, multiple))
  }, [vorgabeSchluessel, optionen, defaultValue, multiple])

  const [offen, setOffen] = useState(false)
  const [eingabe, setEingabe] = useState('')
  const [aktiv, setAktiv] = useState(0)
  const [ungueltig, setUngueltig] = useState(false)

  const huelle = useRef<HTMLSpanElement>(null)
  const knopf = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const suche = useRef<HTMLInputElement>(null)
  const liste = useRef<HTMLDivElement>(null)
  const geschlossenUm = useRef(0)
  const basisId = useId()
  const panelId = `${basisId}-liste`

  const mitNeu = Boolean(kurzanlage)
  // Mit Kurzanlage immer ein Suchfeld: dort steht der Name des Neuen.
  const mitSuche = optionen.length >= SUCHE_AB || mitNeu || Boolean(nachladen)
  const router = useRouter()
  /** Werte des Mini-Formulars; null = Liste statt Formular. */
  const [kurz, setKurz] = useState<Record<string, string> | null>(null)
  const [kurzFehler, setKurzFehler] = useState<string | null>(null)
  const [kurzLaeuft, setKurzLaeuft] = useState(false)
  // Artikelnummer-Vorschlag in der Kurzanlage (2026-11-28): zum getippten Namen, solange das Feld „sku" leer ist.
  const [skuVorschlag, setSkuVorschlag] = useState<string | null>(null)
  const kurzName = kurz?.name?.trim() ?? ''
  const kurzMitSku = Boolean(kurzanlage?.felder.some((f) => f.name === 'sku'))
  useEffect(() => {
    if (!kurzMitSku || kurzName.length < 3) {
      setSkuVorschlag(null)
      return
    }
    let aktuell = true
    const warten = setTimeout(async () => {
      try {
        const res = await fetch(`/api/artikelnummer?name=${encodeURIComponent(kurzName)}`)
        const daten = (await res.json()) as { vorschlag?: string | null }
        if (aktuell) setSkuVorschlag(daten.vorschlag ?? null)
      } catch {
        // ohne Verbindung kein Vorschlag
      }
    }, 300)
    return () => {
      aktuell = false
      clearTimeout(warten)
    }
  }, [kurzMitSku, kurzName])
  // Ein gesperrter Platzhalter („— auswählen —") steht im Knopf, nicht in der Liste.
  const waehlbar = useMemo(() => optionen.filter((o) => !(o.wert === '' && o.deaktiviert)), [optionen])
  const { treffer, mehr } = useMemo(
    () => (offen ? filtern(waehlbar, eingabe) : { treffer: [], mehr: 0 }),
    [offen, waehlbar, eingabe],
  )

  // Serversuche (A2): kurz warten, dann in allen Einträgen suchen. Eine
  // überholte Antwort (inzwischen weitergetippt) wird verworfen.
  useEffect(() => {
    if (!nachladen || !offen) return
    const q = eingabe.trim()
    if (q.replace(/\s+/g, '').length < NACHLADEN_AB) {
      setSucht(false)
      return
    }
    let aktuell = true
    setSucht(true)
    const warten = setTimeout(async () => {
      try {
        const res = await fetch(`/api/auswahl?art=${nachladen}&q=${encodeURIComponent(q)}`)
        if (!res.ok) return
        const { treffer: zeilen } = (await res.json()) as { treffer: { wert: string; text: string; suche?: string }[] }
        if (!aktuell) return
        setGeladen((alt) => {
          const bekannt = new Set(alt.map((o) => o.wert))
          const dazu = zeilen
            .filter((z) => !bekannt.has(z.wert))
            .map((z) => ({ wert: z.wert, text: z.text, deaktiviert: false, suche: normalisieren(`${z.text} ${z.suche ?? ''}`) }))
          return dazu.length > 0 ? [...alt, ...dazu] : alt
        })
      } catch {
        // offline o. Ä.: die mitgelieferten Einträge bleiben nutzbar
      } finally {
        if (aktuell) setSucht(false)
      }
    }, 220)
    return () => {
      aktuell = false
      clearTimeout(warten)
    }
  }, [nachladen, offen, eingabe])

  // Formular zurückgesetzt (ActionForm nach Erfolg) → Vorgabe wiederherstellen.
  const vorgabeRef = useRef(defaultValue)
  vorgabeRef.current = defaultValue
  useEffect(() => {
    const formular = huelle.current?.closest('form')
    if (!formular) return
    const zuruecksetzen = () => {
      geaendert.current = false
      setUngueltig(false)
      setEigen(startwert(optionen, vorgabeRef.current, multiple))
    }
    formular.addEventListener('reset', zuruecksetzen)
    return () => formular.removeEventListener('reset', zuruecksetzen)
  }, [optionen, multiple])

  // Offen/zu kommt vom Popover selbst (auch Klick daneben, Escape).
  useEffect(() => {
    const el = panel.current
    if (!el) return
    const vorher = (e: Event) => {
      if ((e as ToggleEvent).newState === 'closed') geschlossenUm.current = performance.now()
    }
    const danach = (e: Event) => {
      const auf = (e as ToggleEvent).newState === 'open'
      setOffen(auf)
      if (!auf) {
        setEingabe('')
        setKurz(null)
        setKurzFehler(null)
      }
    }
    el.addEventListener('beforetoggle', vorher)
    el.addEventListener('toggle', danach)
    // Vor der Hydrierung öffnet popovertarget die Liste nativ — dann jetzt füllen.
    if (el.matches(':popover-open')) setOffen(true)
    return () => {
      el.removeEventListener('beforetoggle', vorher)
      el.removeEventListener('toggle', danach)
    }
  }, [])

  // Unter (oder über) den Knopf legen und beim Scrollen mitführen.
  useEffect(() => {
    if (!offen) return
    const platzieren = () => {
      const k = knopf.current
      const p = panel.current
      if (!k || !p) return
      const r = k.getBoundingClientRect()
      const sicht = window.visualViewport
      const hoehe = sicht?.height ?? window.innerHeight
      const breiteFenster = document.documentElement.clientWidth
      const breite = Math.min(Math.max(r.width, 240), breiteFenster - 16)
      const links = Math.min(Math.max(r.left, 8), breiteFenster - breite - 8)
      // Das Kurzanlage-Formular (bis fünf Felder) braucht mehr Höhe als die Liste.
      const grenze = kurz ? 560 : 380
      const unten = hoehe - r.bottom - 8
      const oben = r.top - 8
      p.style.left = `${links}px`
      p.style.width = `${breite}px`
      if (unten >= 220 || unten >= oben) {
        p.style.top = `${r.bottom + 4}px`
        p.style.bottom = 'auto'
        p.style.maxHeight = `${Math.min(grenze, unten - 4)}px`
      } else {
        p.style.top = 'auto'
        p.style.bottom = `${window.innerHeight - r.top + 4}px`
        p.style.maxHeight = `${Math.min(grenze, oben - 4)}px`
      }
    }
    platzieren()
    window.addEventListener('scroll', platzieren, true)
    window.addEventListener('resize', platzieren)
    window.visualViewport?.addEventListener('resize', platzieren)
    return () => {
      window.removeEventListener('scroll', platzieren, true)
      window.removeEventListener('resize', platzieren)
      window.visualViewport?.removeEventListener('resize', platzieren)
    }
  }, [offen, kurz !== null])

  // Aktive Zeile sichtbar halten.
  useEffect(() => {
    if (!offen) return
    liste.current?.querySelector<HTMLElement>(`[data-index="${aktiv}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [aktiv, offen])

  /** Nächste wählbare Zeile ab `ab`; die Zeile hinter den Treffern ist „Neu anlegen". */
  function freieZeile(liste: AuswahlOption[], ab = 0, schritt = 1): number {
    const ende = liste.length + (mitNeu ? 1 : 0)
    for (let i = ab; i >= 0 && i < ende; i += schritt) {
      if (i === liste.length || !liste[i].deaktiviert) return i
    }
    return -1
  }

  /** Startzeile: erste freie Option — ohne Treffer gleich „Neu anlegen". */
  function startZeile(liste: AuswahlOption[]): number {
    return Math.max(0, freieZeile(liste))
  }

  function oeffnen(start = '') {
    const p = panel.current
    if (!p || disabled) return
    setEingabe(start)
    // Startzeile: die aktuelle Wahl, sonst die erste freie Option.
    // (Ohne Eingabe zeigt die Liste die ersten 200 — weiter hinten bleibt die erste freie aktiv.)
    const index = start ? -1 : waehlbar.findIndex((o) => o.wert === gewaehlt[0] && !o.deaktiviert)
    const sichtbar = filtern(waehlbar, start).treffer
    setAktiv(index >= 0 && index < sichtbar.length ? index : startZeile(sichtbar))
    setKurz(null)
    setKurzFehler(null)
    try {
      p.showPopover()
    } catch {
      return
    }
    // Gleich füllen, nicht erst auf das (asynchrone) toggle-Ereignis warten.
    setOffen(true)
    // Im selben Klick fokussieren — sonst öffnet iOS die Tastatur nicht.
    if (mitSuche) suche.current?.focus({ preventScroll: true })
    else liste.current?.focus({ preventScroll: true })
  }

  function schliessen(fokusZurueck: boolean) {
    try {
      panel.current?.hidePopover()
    } catch {
      // schon zu
    }
    // Selbst geschlossen (Wahl, Escape) — der nächste Klick auf den Knopf
    // soll wieder öffnen; die Sperre gilt nur für „daneben geklickt".
    geschlossenUm.current = 0
    if (fokusZurueck) knopf.current?.focus({ preventScroll: true })
  }

  function waehlen(o: AuswahlOption | undefined) {
    if (!o || o.deaktiviert) return
    geaendert.current = true
    setUngueltig(false)
    if (multiple) {
      const neu = gewaehlt.includes(o.wert) ? gewaehlt.filter((w) => w !== o.wert) : [...gewaehlt, o.wert]
      // Reihenfolge wie in der Liste, damit das Formular stabil bleibt.
      setEigen(optionen.filter((x) => neu.includes(x.wert)).map((x) => x.wert))
      return
    }
    if (!gesteuert) setEigen(o.wert)
    if (o.wert !== wert) onAuswahl?.(o.wert)
    schliessen(true)
  }

  function kurzStarten() {
    if (!kurzanlage) return
    const werte: Record<string, string> = {}
    let suchtextVergeben = false
    for (const f of kurzanlage.felder) {
      if ((f.art ?? 'text') === 'text' && !suchtextVergeben) {
        werte[f.name] = eingabe.trim()
        suchtextVergeben = true
      } else {
        werte[f.name] = f.vorgabe ?? ''
      }
    }
    setKurzFehler(null)
    setKurz(werte)
  }

  function kurzZurueck() {
    setKurz(null)
    setKurzFehler(null)
    suche.current?.focus({ preventScroll: true })
  }

  async function anlegen() {
    if (!kurzanlage || !kurz || kurzLaeuft) return
    const fehlt = kurzanlage.felder.find((f) => f.pflicht && !kurz[f.name]?.trim())
    if (fehlt) {
      setKurzFehler(`Bitte „${fehlt.label}" ausfüllen`)
      return
    }
    setKurzLaeuft(true)
    setKurzFehler(null)
    try {
      const r = await kurzanlage.aktion(kurz)
      if (isActionError(r)) {
        setKurzFehler(r.error)
        return
      }
      const daten = r && 'daten' in r ? r.daten : undefined
      const id = typeof daten?.id === 'string' ? daten.id : null
      const text = typeof daten?.text === 'string' ? daten.text : (kurz.name ?? '')
      if (!id) {
        setKurzFehler('Angelegt, aber ohne Rückmeldung — bitte die Seite neu laden')
        return
      }
      setNeue((alt) => [...alt, { wert: id, text, deaktiviert: false, suche: normalisieren(text) }])
      setKurz(null)
      setEingabe('')
      geaendert.current = true
      setUngueltig(false)
      if (multiple) {
        setEigen((alt) => [...alsListe(alt).filter(Boolean), id])
        suche.current?.focus({ preventScroll: true })
      } else {
        if (!gesteuert) setEigen(id)
        onAuswahl?.(id)
        schliessen(true)
      }
      // Die anderen Listen der Seite kennen den Neuen erst nach dem Neuladen.
      router.refresh()
    } catch (fehler) {
      setKurzFehler(fehler instanceof Error ? fehler.message : 'Anlegen fehlgeschlagen')
    } finally {
      setKurzLaeuft(false)
    }
  }

  // Mini-Formular offen → erstes Eingabefeld fokussieren.
  const kurzOffen = kurz !== null
  useEffect(() => {
    if (kurzOffen) panel.current?.querySelector<HTMLInputElement>('.auswahl-kurz input')?.focus()
  }, [kurzOffen])

  function knopfTasten(e: KeyboardEvent<HTMLButtonElement>) {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
      e.preventDefault()
      oeffnen()
    } else if (mitSuche && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      oeffnen(e.key)
    }
  }

  function panelTasten(e: KeyboardEvent<HTMLDivElement>) {
    if (kurz) {
      // Im Mini-Formular: Enter legt an (nicht das umgebende Formular
      // abschicken), Escape zurück zur Liste, Tab wandert durch die Felder.
      if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault()
        void anlegen()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        kurzZurueck()
      }
      return
    }
    const n = treffer.length + (mitNeu ? 1 : 0)
    const springe = (ziel: number, schritt: number) => {
      const i = freieZeile(treffer, Math.min(Math.max(ziel, 0), n - 1), schritt)
      if (i >= 0) setAktiv(i)
    }
    const zeileWaehlen = () => {
      if (mitNeu && aktiv === treffer.length) kurzStarten()
      else waehlen(treffer[aktiv])
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        springe(aktiv + 1, 1)
        break
      case 'ArrowUp':
        e.preventDefault()
        springe(aktiv - 1, -1)
        break
      case 'PageDown':
        e.preventDefault()
        springe(aktiv + 10, 1)
        break
      case 'PageUp':
        e.preventDefault()
        springe(aktiv - 10, -1)
        break
      case 'Enter':
        e.preventDefault()
        zeileWaehlen()
        break
      case ' ':
        // Leertaste gehört dem Suchfeld; ohne Suchfeld wählt sie.
        if (!mitSuche) {
          e.preventDefault()
          zeileWaehlen()
        }
        break
      case 'Escape':
        e.preventDefault()
        schliessen(true)
        break
      case 'Tab':
        schliessen(false)
        break
    }
  }

  const gewaehlteOptionen = optionen.filter((o) => gewaehlt.includes(o.wert))
  const anzeige = multiple
    ? gewaehlteOptionen.map((o) => o.text).join(', ')
    : (gewaehlteOptionen[0]?.text ?? '')
  const leer = multiple ? gewaehlt.length === 0 : !gewaehlt[0]
  const aktiveId = treffer[aktiv] || (mitNeu && aktiv === treffer.length) ? `${basisId}-o${aktiv}` : undefined

  let letzteGruppe: string | undefined

  return (
    <span ref={huelle} className="auswahl" style={style}>
      <button
        ref={knopf}
        type="button"
        id={id}
        className={`auswahl-knopf${className ? ` ${className}` : ''}`}
        title={title ?? (anzeige || 'Öffnet die Liste zur Auswahl.')}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={offen}
        aria-controls={panelId}
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid || ungueltig || undefined}
        // Greift nur, solange React noch nicht übernommen hat (langsames
        // Netz): dann öffnet der Browser die Liste selbst.
        popoverTarget={panelId}
        onKeyDown={knopfTasten}
        onClick={(e) => {
          // Nach der Hydrierung steuern wir selbst (Lage, Fokus im selben Klick).
          e.preventDefault()
          const p = panel.current
          if (p?.matches(':popover-open')) schliessen(true)
          // Derselbe Klick hat die Liste eben per „daneben geklickt" geschlossen.
          else if (performance.now() - geschlossenUm.current > 300) oeffnen()
        }}
      >
        <span className={`auswahl-text${leer && !anzeige ? ' leer' : ''}`}>
          {anzeige || placeholder || 'Auswählen …'}
        </span>
        <span className="auswahl-pfeil" aria-hidden="true" />
      </button>

      {name &&
        gewaehlt.map((w) => <input key={w} type="hidden" name={name} value={w} disabled={disabled} />)}
      {required && (
        <input
          className="auswahl-pruef"
          tabIndex={-1}
          aria-hidden="true"
          required
          disabled={disabled}
          value={leer ? '' : 'gewählt'}
          onChange={() => {}}
          onInvalid={() => setUngueltig(true)}
        />
      )}

      {/* Klicks in der Liste dürfen das umgebende <label> nicht auslösen
          (das würde den Knopf erneut drücken) und keine Zeilen-Links. */}
      <div
        ref={panel}
        id={panelId}
        popover="auto"
        className="auswahl-panel"
        onKeyDown={panelTasten}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        {mitSuche && !kurz && (
          <input
            ref={suche}
            className="auswahl-suche"
            type="search"
            placeholder="Suchen …"
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded={offen}
            aria-controls={`${panelId}-box`}
            aria-activedescendant={aktiveId}
            aria-autocomplete="list"
            value={eingabe}
            onChange={(e) => {
              setEingabe(e.target.value)
              setAktiv(startZeile(filtern(waehlbar, e.target.value).treffer))
            }}
          />
        )}
        {kurz && kurzanlage && (
          <div className="auswahl-kurz" role="group" aria-label={kurzanlage.titel}>
            <div className="auswahl-kurz-titel">{kurzanlage.titel}</div>
            {kurzanlage.felder.map((f) =>
              f.art === 'wahl' ? (
                <div key={f.name} className="auswahl-kurz-feld">
                  <span className="feld-titel">{f.label}</span>
                  <div className="auswahl-kurz-wahl" role="radiogroup" aria-label={f.label}>
                    {f.optionen?.map((o) => (
                      <button title="Wählt diesen Wert für den neuen Eintrag."
                        key={o.wert}
                        type="button"
                        role="radio"
                        aria-checked={kurz[f.name] === o.wert}
                        className={`small${kurz[f.name] === o.wert ? ' primary' : ''}`}
                        onClick={() => setKurz({ ...kurz, [f.name]: o.wert })}
                      >
                        {o.text}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div key={f.name} className="auswahl-kurz-feld">
                  <span className="feld-titel">{f.label}</span>
                  {/* Ohne name: gehört nicht zum umgebenden Formular. Kein
                      type="email" — dessen Prüfung würde dort mitgreifen. */}
                  <input
                    type="text"
                    inputMode={f.art === 'email' ? 'email' : f.art === 'zahl' ? 'decimal' : undefined}
                    aria-label={f.label}
                    value={kurz[f.name] ?? ''}
                    placeholder={f.platzhalter}
                    autoComplete="off"
                    onChange={(e) => setKurz({ ...kurz, [f.name]: e.target.value })}
                  />
                  {f.name === 'sku' && skuVorschlag && !kurz.sku?.trim() && (
                    <button
                      type="button"
                      className="small mono vorschlag-knopf"
                      title="Vorschlag nach dem Nummernmuster übernehmen"
                      onClick={() => setKurz({ ...kurz, sku: skuVorschlag })}
                    >
                      ← {skuVorschlag}
                    </button>
                  )}
                </div>
              ),
            )}
            {kurzFehler && (
              <div className="notice danger small" role="alert" style={{ margin: 0 }}>
                {kurzFehler}
              </div>
            )}
            <div className="auswahl-kurz-knoepfe">
              <button title="Verwirft die Eingabe und zeigt wieder die Liste." type="button" className="small" onClick={kurzZurueck}>
                Zurück
              </button>
              <button title="Legt den neuen Eintrag an und wählt ihn gleich aus." type="button" className="small primary" disabled={kurzLaeuft} onClick={() => void anlegen()}>
                {kurzLaeuft ? 'Lege an …' : 'Anlegen'}
              </button>
            </div>
          </div>
        )}
        <div
          hidden={Boolean(kurz)}
          ref={liste}
          id={`${panelId}-box`}
          role="listbox"
          tabIndex={-1}
          aria-multiselectable={multiple || undefined}
          aria-activedescendant={mitSuche ? undefined : aktiveId}
          aria-label={ariaLabel}
          className="auswahl-liste"
        >
          {offen &&
            treffer.map((o, i) => {
              const kopf = o.gruppe && o.gruppe !== letzteGruppe ? o.gruppe : null
              letzteGruppe = o.gruppe
              const istGewaehlt = gewaehlt.includes(o.wert)
              return (
                <Fragment key={`${o.wert}-${i}`}>
                  {kopf && (
                    <div className="auswahl-gruppe" role="presentation">
                      {kopf}
                    </div>
                  )}
                  <div
                    id={`${basisId}-o${i}`}
                    data-index={i}
                    role="option"
                    tabIndex={-1}
                    aria-selected={istGewaehlt}
                    aria-disabled={o.deaktiviert || undefined}
                    className={`auswahl-option${i === aktiv ? ' aktiv' : ''}${istGewaehlt ? ' gewaehlt' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => i !== aktiv && !o.deaktiviert && setAktiv(i)}
                    onClick={() => waehlen(o)}
                  >
                    {multiple && <span className="auswahl-haken" aria-hidden="true" />}
                    <span className={o.wert === '' ? 'muted' : undefined}>{o.text || '—'}</span>
                  </div>
                </Fragment>
              )
            })}
          {offen && mehr > 0 && (
            <div className="auswahl-hinweis">… {mehr} weitere — Suche eingrenzen</div>
          )}
          {offen && treffer.length === 0 && !mitNeu && !sucht && (
            <div className="auswahl-hinweis">Kein Treffer für „{eingabe}"</div>
          )}
          {offen && nachladen && (
            <div className="auswahl-hinweis">
              {sucht ? 'Suche in allen Einträgen …' : eingabe.trim().length < NACHLADEN_AB ? 'Tippen sucht in allen Einträgen' : null}
            </div>
          )}
          {offen && kurzanlage && (
            <div
              id={`${basisId}-o${treffer.length}`}
              data-index={treffer.length}
              role="option"
              tabIndex={-1}
              aria-selected={false}
              className={`auswahl-option auswahl-neu${aktiv === treffer.length ? ' aktiv' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => aktiv !== treffer.length && setAktiv(treffer.length)}
              onClick={kurzStarten}
            >
              <span className="auswahl-plus" aria-hidden="true">
                +
              </span>
              <span>{eingabe.trim() ? `„${eingabe.trim()}" neu anlegen` : 'Neu anlegen'}</span>
              <span className="auswahl-was">{kurzanlage.was}</span>
            </div>
          )}
        </div>
        {multiple && offen && !kurz && (
          <div className="auswahl-fuss">
            <span className="muted small">{gewaehlt.length} gewählt</span>
            <button title="Schließt die Liste — die Auswahl bleibt bestehen." type="button" className="small" onClick={() => schliessen(true)}>
              Fertig
            </button>
          </div>
        )}
      </div>
    </span>
  )
}
