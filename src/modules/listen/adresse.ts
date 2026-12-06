/**
 * Filterleiste: Adresse ↔ Zustand (Entscheidungslog 2026-12-06). Der ganze
 * Zustand steht in der Adresse — teilbar, Zurück-Taste, Lesezeichen.
 *
 * Grammatik (docs/module/filterleiste.md):
 *   q=wörter                       Schnellsuche
 *   feld=wert1,wert2               Haken (nur Codes/IDs)
 *   feld=ja | feld=nein            Ja/Nein (gelesen auch on/1/true, off/0/false)
 *   feld.ab=1 & feld.bis=3         Zahl/Gewicht (Gewicht in g), eine Grenze reicht
 *   feld=heute|gestern|woche|7tage|monat|vormonat   Datum: Schnellwahl
 *   feld.ab=2026-12-01 & feld.bis=2026-12-06        Datum: von–bis (Tage inklusive)
 *   feld=text                      Text enthält
 *   feld.beginnt= .endet= .genau= .ohne=    weitere Bedingungen
 *   feld.leer=1 | feld.gesetzt=1   ist leer / ist nicht leer
 *   produkt=t:<artikel>,v:<variante>   Artikel (alle Varianten) bzw. Varianten
 *   produkt.nur=…                  nur Zeilen, die ausschließlich Gewähltes enthalten (wo die Liste das kennt)
 *   sort=feld | sort=-feld         Sortierung (− = absteigend)
 *
 * Unbekanntes und Ungültiges wirft nie: es fällt weg und wird als Hinweis
 * gemeldet („Filter … ignoriert"). Leere Werte (alte GET-Formulare schicken
 * `sku=`) fallen still weg.
 */
import type { FeldBeschreibung, ListenBeschreibung, ListenSchema } from './typen.ts'
import {
  DATUM_SCHNELL,
  type DatumSchnell,
  type FeldFilter,
  type FilterZustand,
  TEXT_OPS,
  type TextOp,
  brauchtText,
  filterWirkt,
} from './zustand.ts'

export type AdressParameter =
  /** Abfrage ohne `?`, z. B. die einer Ansicht. */
  | string
  | URLSearchParams
  | Record<string, string | string[] | undefined>
  | readonly (readonly [string, string])[]

export interface GeleseneAdresse {
  zustand: FilterZustand
  /** Sichtbare Hinweise: was ignoriert wurde und warum. */
  ignoriert: string[]
}

/** Längengrenzen: eine Adresse ist kein Speicher. */
const MAX_WERT = 2000
const MAX_TEXT = 100
const MAX_SUCHE = 200
const MAX_HAKEN = 100
const MAX_ZAHL = 1e9

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function eintraege(p: AdressParameter): [string, string][] {
  if (typeof p === 'string') return [...new URLSearchParams(p.replace(/^\?/, '')).entries()]
  if (p instanceof URLSearchParams) return [...p.entries()]
  if (Array.isArray(p)) return p.map(([k, v]) => [k, v])
  const liste: [string, string][] = []
  for (const [k, v] of Object.entries(p as Record<string, string | string[] | undefined>)) {
    if (v === undefined) continue
    for (const w of Array.isArray(v) ? v : [v]) if (typeof w === 'string') liste.push([k, w])
  }
  return liste
}

const kurz = (s: string) => (s.length > 40 ? `${s.slice(0, 39)}…` : s)

/** Zahl aus der Adresse oder einer Eingabe: deutsches Komma oder Punkt, nicht negativ. */
export function zahlLesen(roh: string): number | null {
  const s = roh.trim().replace(/\s+/g, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n <= MAX_ZAHL ? n : null
}

/** Gewichtseingabe in Gramm: „1,5" kg → 1500, „500" g → 500. */
export function grammAusEingabe(roh: string, einheit: 'g' | 'kg'): number | null {
  const n = zahlLesen(roh)
  if (n === null) return null
  return Math.round(einheit === 'kg' ? n * 1000 : n)
}

/** ISO-Tag `JJJJ-MM-TT` prüfen (echter Kalendertag, Jahr 1900–2999); sonst null. */
export function isoTag(roh: string): string | null {
  const s = roh.trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const [j, mo, t] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (j < 1900 || j > 2999) return null
  const d = new Date(Date.UTC(j, mo - 1, t))
  return d.getUTCFullYear() === j && d.getUTCMonth() === mo - 1 && d.getUTCDate() === t ? s : null
}

const SCHNELL = new Set<string>(DATUM_SCHNELL.map((d) => d.wert))

const JA = new Set(['ja', '1', 'on', 'true'])
const NEIN = new Set(['nein', '0', 'off', 'false'])

function feldVon(def: ListenBeschreibung, schluessel: string): FeldBeschreibung | undefined {
  return def.felder.find((f) => f.schluessel === schluessel)
}

/** Haken-Wert prüfen: feste Option oder die Prüffunktion des Feldes. */
export function hakenWert(feld: Extract<FeldBeschreibung, { typ: 'auswahl' }>, roh: string): string | null {
  const w = roh.trim()
  if (!w) return null
  if (feld.pruefe) {
    try {
      return feld.pruefe(w)
    } catch {
      return null
    }
  }
  return feld.optionen?.find((o) => o.wert === w || o.wert.toLowerCase() === w.toLowerCase())?.wert ?? null
}

/** Liest die Adresse. Wirft nie — Unsinn wird zum Hinweis. */
export function leseAdresse(def: ListenBeschreibung, params: AdressParameter): GeleseneAdresse {
  const zustand: FilterZustand = { q: '', filter: {}, sort: null }
  const ignoriert: string[] = []
  let roh: [string, string][]
  try {
    roh = eintraege(params)
  } catch {
    return { zustand, ignoriert: ['Filter in der Adresse nicht lesbar — ignoriert.'] }
  }
  const fremd = new Set(def.fremdeParameter)
  const melde = (k: string, v: string, grund: string) => ignoriert.push(`Filter „${kurz(`${k}=${v}`)}" ignoriert — ${grund}.`)

  for (const [schluesselRoh, wertRoh] of roh) {
    try {
      const k = String(schluesselRoh)
      const wert = String(wertRoh ?? '')
      if (fremd.has(k)) continue
      if (wert.trim() === '') continue
      if (wert.length > MAX_WERT) {
        melde(k, wert, 'zu lang')
        continue
      }
      if (k === 'q') {
        zustand.q = wert.trim().slice(0, MAX_SUCHE)
        continue
      }
      if (k === 'sort') {
        const ab = wert.startsWith('-')
        const s = ab ? wert.slice(1) : wert
        if (def.sortierungen.some((x) => x.schluessel === s)) zustand.sort = { schluessel: s, absteigend: ab }
        else melde(k, wert, def.gesperrt?.find((g) => g.schluessel === s)?.grund ?? 'unbekannte Sortierung')
        continue
      }
      const punkt = k.indexOf('.')
      let basis = punkt < 0 ? k : k.slice(0, punkt)
      const endung = punkt < 0 ? '' : k.slice(punkt + 1)
      let wertGelesen = wert
      const alias = def.aliase?.find((a) => a.von === basis && (!a.wenn || a.wenn(wert)))
      if (alias) {
        basis = alias.nach
        if (alias.umschreiben) wertGelesen = alias.umschreiben(wert)
      }
      const feld = feldVon(def, basis)
      if (!feld) {
        melde(k, wert, def.gesperrt?.find((g) => g.schluessel === basis)?.grund ?? 'unbekanntes Feld')
        continue
      }
      const vorhanden = zustand.filter[feld.schluessel]
      const fehler = feldLesen(feld, endung, wertGelesen, vorhanden, (f) => {
        zustand.filter[feld.schluessel] = f
      })
      if (fehler) melde(k, wert, fehler)
    } catch {
      melde(String(schluesselRoh), String(wertRoh ?? ''), 'nicht lesbar')
    }
  }
  // Filter ohne Wirkung (z. B. produkt.nur ohne Auswahl) fallen weg.
  for (const [k, f] of Object.entries(zustand.filter)) if (!filterWirkt(f)) delete zustand.filter[k]
  return { zustand, ignoriert }
}

/** Ein Parameter für ein Feld; liefert den Fehlergrund oder null. */
function feldLesen(
  feld: FeldBeschreibung,
  endung: string,
  wert: string,
  vorhanden: FeldFilter | undefined,
  setze: (f: FeldFilter) => void,
): string | null {
  switch (feld.typ) {
    case 'auswahl': {
      if (endung) return `${feld.label} kennt keine Bedingung`
      const bisher = vorhanden?.typ === 'auswahl' ? vorhanden.werte : []
      const neu = [...bisher]
      const falsch: string[] = []
      for (const teil of wert.split(',')) {
        if (!teil.trim()) continue
        const w = hakenWert(feld, teil)
        if (w === null) falsch.push(teil.trim())
        else if (!neu.includes(w) && neu.length < MAX_HAKEN) neu.push(w)
      }
      if (neu.length > bisher.length) setze({ typ: 'auswahl', werte: neu })
      return falsch.length ? `${feld.label} kennt ${falsch.map((f) => `„${kurz(f)}"`).join(', ')} nicht` : null
    }
    case 'janein': {
      if (endung) return `${feld.label} kennt keine Bedingung`
      if (vorhanden) return 'doppelt'
      const w = wert.trim().toLowerCase()
      if (JA.has(w)) setze({ typ: 'janein', wert: true })
      else if (NEIN.has(w)) setze({ typ: 'janein', wert: false })
      else return `${feld.label}: ja oder nein`
      return null
    }
    case 'zahl':
    case 'gewicht': {
      const n = zahlLesen(wert)
      if (n === null) return `${feld.label}: keine Zahl`
      const zahl = feld.typ === 'gewicht' ? Math.round(n) : n
      const b = vorhanden?.typ === 'bereich' ? { ...vorhanden } : { typ: 'bereich' as const, ab: null, bis: null }
      if (endung === 'ab') b.ab = zahl
      else if (endung === 'bis') b.bis = zahl
      else if (endung === '') {
        b.ab = zahl
        b.bis = zahl
      } else return `${feld.label} kennt „.${kurz(endung)}" nicht (ab, bis)`
      setze(b)
      return null
    }
    case 'datum': {
      const d =
        vorhanden?.typ === 'datum' ? { ...vorhanden } : { typ: 'datum' as const, schnell: null as DatumSchnell | null, ab: null as string | null, bis: null as string | null }
      const w = wert.trim().toLowerCase()
      if (endung === '' && SCHNELL.has(w)) {
        setze({ typ: 'datum', schnell: w as DatumSchnell, ab: null, bis: null })
        return null
      }
      if (endung !== '' && endung !== 'ab' && endung !== 'bis') return `${feld.label} kennt „.${kurz(endung)}" nicht (ab, bis)`
      const tag = isoTag(wert)
      if (!tag) return `${feld.label}: kein Datum (JJJJ-MM-TT oder heute, gestern, woche, 7tage, monat, vormonat)`
      d.schnell = null
      if (endung === 'ab' || endung === '') d.ab = tag
      if (endung === 'bis' || endung === '') d.bis = tag
      setze(d)
      return null
    }
    case 'text': {
      const op = TEXT_OPS.find((t) => t.endung === endung)?.op as TextOp | undefined
      if (!op) return `${feld.label} kennt „.${kurz(endung)}" nicht`
      if (vorhanden) return `${feld.label} hat schon eine Bedingung`
      if (!brauchtText(op)) {
        if (!JA.has(wert.trim().toLowerCase())) return `${feld.label}: „.${endung}=1" erwartet`
        setze({ typ: 'text', op, text: '' })
        return null
      }
      setze({ typ: 'text', op, text: wert.trim().slice(0, MAX_TEXT) })
      return null
    }
    case 'produkt': {
      if (endung === 'nur' && !feld.nurText) return `${feld.label} kennt „.nur" nicht — eine Zeile hat hier genau ein Produkt`
      if (endung !== '' && endung !== 'nur') return `${feld.label} kennt „.${kurz(endung)}" nicht (nur)`
      const b =
        vorhanden?.typ === 'produkt'
          ? { ...vorhanden, artikel: [...vorhanden.artikel], varianten: [...vorhanden.varianten] }
          : { typ: 'produkt' as const, artikel: [] as string[], varianten: [] as string[], nur: false }
      if (endung === 'nur') b.nur = true
      const falsch: string[] = []
      for (const teil of wert.split(',')) {
        const t = teil.trim()
        if (!t || (endung === 'nur' && JA.has(t.toLowerCase()))) continue
        const m = /^([tv]):(.+)$/i.exec(t)
        if (!m || !UUID.test(m[2])) {
          falsch.push(t)
          continue
        }
        const id = m[2].toLowerCase()
        const liste = m[1].toLowerCase() === 't' ? b.artikel : b.varianten
        if (!liste.includes(id) && b.artikel.length + b.varianten.length < MAX_HAKEN) liste.push(id)
      }
      setze(b)
      return falsch.length ? `${feld.label}: ${falsch.map((f) => `„${kurz(f)}"`).join(', ')} ist kein Artikel (t:…) und keine Variante (v:…)` : null
    }
  }
}

/** Werte in der Adresse lesbar halten: Komma und Doppelpunkt bleiben stehen. */
const kodiere = (s: string) => encodeURIComponent(s).replace(/%2C/gi, ',').replace(/%3A/gi, ':')

const zahlText = (n: number) => String(Math.round(n * 1000) / 1000)

/**
 * Kanonische Abfrage (ohne `?`): q, dann die Felder in Definitionsreihenfolge,
 * dann sort, dann die fremden Parameter unverändert. Gleicher Zustand →
 * gleiche Zeichenkette (Rundlauf, Schlüssel der Packzettel-Auswahl).
 */
export function schreibeAdresse(
  schema: ListenSchema,
  zustand: FilterZustand,
  fremde: readonly (readonly [string, string])[] = [],
): string {
  const teile: string[] = []
  const q = zustand.q.trim()
  if (q) teile.push(`q=${kodiere(q)}`)
  for (const { schluessel: k, typ } of schema.felder) {
    const f = zustand.filter[k]
    if (!f || !filterWirkt(f)) continue
    if (f.typ === 'auswahl' && typ === 'auswahl') {
      teile.push(`${k}=${[...f.werte].sort().map(kodiere).join(',')}`)
    } else if (f.typ === 'janein' && typ === 'janein') {
      teile.push(`${k}=${f.wert ? 'ja' : 'nein'}`)
    } else if (f.typ === 'bereich' && (typ === 'zahl' || typ === 'gewicht')) {
      if (f.ab !== null) teile.push(`${k}.ab=${zahlText(f.ab)}`)
      if (f.bis !== null) teile.push(`${k}.bis=${zahlText(f.bis)}`)
    } else if (f.typ === 'datum' && typ === 'datum') {
      if (f.schnell) teile.push(`${k}=${f.schnell}`)
      else {
        if (f.ab !== null) teile.push(`${k}.ab=${f.ab}`)
        if (f.bis !== null) teile.push(`${k}.bis=${f.bis}`)
      }
    } else if (f.typ === 'text' && typ === 'text') {
      const t = TEXT_OPS.find((x) => x.op === f.op)
      if (!t) continue
      const name = t.endung ? `${k}.${t.endung}` : k
      teile.push(`${name}=${t.ohneText ? '1' : kodiere(f.text.trim())}`)
    } else if (f.typ === 'produkt' && typ === 'produkt') {
      const werte = [...[...f.artikel].sort().map((a) => `t:${a}`), ...[...f.varianten].sort().map((v) => `v:${v}`)]
      teile.push(`${k}${f.nur ? '.nur' : ''}=${werte.join(',')}`)
    }
  }
  if (zustand.sort && schema.sortierungen.some((s) => s.schluessel === zustand.sort?.schluessel)) {
    teile.push(`sort=${zustand.sort.absteigend ? '-' : ''}${zustand.sort.schluessel}`)
  }
  for (const [k, v] of fremde) if (v !== '') teile.push(`${kodiere(k)}=${kodiere(v)}`)
  return teile.join('&')
}

/** Pfad samt Abfrage. */
export function hrefFuer(
  pfad: string,
  schema: ListenSchema,
  zustand: FilterZustand,
  fremde: readonly (readonly [string, string])[] = [],
): string {
  const a = schreibeAdresse(schema, zustand, fremde)
  return a ? `${pfad}?${a}` : pfad
}

/** Zustand mit geändertem (oder entferntem: null) Feld — der Rest bleibt. */
export function mitFilter(zustand: FilterZustand, schluessel: string, filter: FeldFilter | null): FilterZustand {
  const neu = { ...zustand.filter }
  if (filter && filterWirkt(filter)) neu[schluessel] = filter
  else delete neu[schluessel]
  return { ...zustand, filter: neu }
}

/** Die fremden Parameter einer Adresse (z. B. `seite`/`pro` der Sendungen) — sie reisen unverändert mit. */
export function fremdeAus(schema: ListenSchema, params: AdressParameter): [string, string][] {
  const fremd = new Set(schema.fremdeParameter)
  try {
    return eintraege(params).filter(([k, v]) => fremd.has(k) && v !== '')
  } catch {
    return []
  }
}

/** Sortierung per Spaltenkopf: erster Klick aufsteigend, zweiter absteigend, dritter zurück zur Standardreihenfolge. */
export function naechsteSortierung(zustand: FilterZustand, schluessel: string): FilterZustand {
  const s = zustand.sort
  if (!s || s.schluessel !== schluessel) return { ...zustand, sort: { schluessel, absteigend: false } }
  if (!s.absteigend) return { ...zustand, sort: { schluessel, absteigend: true } }
  return { ...zustand, sort: null }
}
