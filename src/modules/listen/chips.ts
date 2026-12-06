/**
 * Filterleiste: Chip-Texte (Entscheidungslog 2026-12-06). Ein Chip je
 * aktivem Feld: Beschriftung, Bedingung (nur bei Text und „nur" beim
 * Produkt) und Wert — z. B. „Produkt · NATIVE 1800 HE · 3 von 6 Varianten".
 */
import type { FeldBeschreibung, ListenBeschreibung } from './typen.ts'
import { DATUM_SCHNELL, type FeldFilter, type FilterZustand, TEXT_OPS, filterWirkt } from './zustand.ts'

export interface Chip {
  schluessel: string
  label: string
  /** Bedingung, z. B. „beginnt mit" oder „nur". */
  op: string
  wert: string
}

/** Namen für den Produkt-Chip (sonst steht die gekürzte ID da). */
export interface ProduktNamen {
  artikel: ReadonlyMap<string, { name: string; varianten: number }>
  varianten: ReadonlyMap<string, { name: string; artikel: string }>
}

const zahlDe = (n: number, stellen = 2) => n.toLocaleString('de-DE', { maximumFractionDigits: stellen })

/** Gewicht lesbar: ab 1.000 g in kg mit Komma, darunter in g. */
export function gewichtText(g: number): string {
  return g >= 1000 ? `${zahlDe(g / 1000, 3)} kg` : `${zahlDe(g, 0)} g`
}

const varianten = (n: number) => `${n} ${n === 1 ? 'Variante' : 'Varianten'}`

/** Beschriftungen je Feld und Wert, z. B. aus {@link optionenFuer} (Name zur Kartonage-ID). */
export type WertLabels = ReadonlyMap<string, ReadonlyMap<string, string>>

/** `2026-12-01` → `1.12.2026`. */
export function tagText(tag: string): string {
  const [j, m, t] = tag.split('-')
  return `${Number(t)}.${Number(m)}.${j}`
}

export function auswahlLabel(feld: Extract<FeldBeschreibung, { typ: 'auswahl' }>, wert: string, labels?: WertLabels): string {
  const o = feld.optionen?.find((x) => x.wert === wert)
  if (o) return o.label
  const l = labels?.get(feld.schluessel)?.get(wert)
  if (l) return l
  if (wert === '-') return 'ohne'
  return feld.wertLabel ? feld.wertLabel(wert) : wert
}

/** Text eines Feldfilters — leer, wenn er nicht wirkt. */
export function chipFuer(feld: FeldBeschreibung, f: FeldFilter, namen?: ProduktNamen, wertLabels?: WertLabels): Chip | null {
  if (!filterWirkt(f)) return null
  const basis = { schluessel: feld.schluessel, label: feld.label }
  if (feld.typ === 'auswahl' && f.typ === 'auswahl') {
    const labels = f.werte.map((w) => auswahlLabel(feld, w, wertLabels))
    const wert = labels.length > 3 ? `${labels.slice(0, 3).join(', ')} +${labels.length - 3}` : labels.join(', ')
    return { ...basis, op: '', wert }
  }
  if (feld.typ === 'janein' && f.typ === 'janein') return { ...basis, op: '', wert: f.wert ? 'ja' : 'nein' }
  if ((feld.typ === 'zahl' || feld.typ === 'gewicht') && f.typ === 'bereich') {
    const t = (n: number) => (feld.typ === 'gewicht' ? gewichtText(n) : zahlDe(n, 3))
    let wert = ''
    if (f.ab !== null && f.bis !== null) wert = f.ab === f.bis ? t(f.ab) : `${t(f.ab)} – ${t(f.bis)}`
    else if (f.ab !== null) wert = `ab ${t(f.ab)}`
    else if (f.bis !== null) wert = `bis ${t(f.bis)}`
    return { ...basis, op: '', wert }
  }
  if (feld.typ === 'datum' && f.typ === 'datum') {
    let wert = ''
    if (f.schnell) wert = DATUM_SCHNELL.find((d) => d.wert === f.schnell)?.label ?? f.schnell
    else if (f.ab !== null && f.bis !== null) wert = f.ab === f.bis ? tagText(f.ab) : `${tagText(f.ab)} – ${tagText(f.bis)}`
    else if (f.ab !== null) wert = `ab ${tagText(f.ab)}`
    else if (f.bis !== null) wert = `bis ${tagText(f.bis)}`
    return { ...basis, op: '', wert }
  }
  if (feld.typ === 'text' && f.typ === 'text') {
    const op = TEXT_OPS.find((x) => x.op === f.op)
    return { ...basis, op: op?.label ?? '', wert: op?.ohneText ? '' : f.text }
  }
  if (feld.typ === 'produkt' && f.typ === 'produkt') {
    const teile: string[] = []
    for (const a of f.artikel) {
      const n = namen?.artikel.get(a)
      teile.push(n ? (n.varianten > 1 ? `${n.name} · alle ${varianten(n.varianten)}` : n.name) : `Artikel ${a.slice(0, 8)}`)
    }
    const jeArtikel = new Map<string, string[]>()
    const ohneArtikel: string[] = []
    for (const v of f.varianten) {
      const n = namen?.varianten.get(v)
      if (!n) {
        ohneArtikel.push(`Variante ${v.slice(0, 8)}`)
        continue
      }
      jeArtikel.set(n.artikel, [...(jeArtikel.get(n.artikel) ?? []), n.name])
    }
    for (const [a, liste] of jeArtikel) {
      const n = namen?.artikel.get(a)
      if (!n) teile.push(liste.join(', '))
      else if (liste.length === 1 && n.varianten > 1) teile.push(`${n.name} · ${liste[0]}`)
      else teile.push(`${n.name} · ${liste.length} von ${varianten(Math.max(n.varianten, liste.length))}`)
    }
    teile.push(...ohneArtikel)
    return { ...basis, op: f.nur ? 'nur' : '', wert: teile.join(' + ') }
  }
  return null
}

/** Chips aller wirksamen Filter in Definitionsreihenfolge. */
export function chips(def: ListenBeschreibung, zustand: FilterZustand, namen?: ProduktNamen, wertLabels?: WertLabels): Chip[] {
  const liste: Chip[] = []
  for (const feld of def.felder) {
    const f = zustand.filter[feld.schluessel]
    if (!f) continue
    const c = chipFuer(feld, f, namen, wertLabels)
    if (c) liste.push(c)
  }
  return liste
}
