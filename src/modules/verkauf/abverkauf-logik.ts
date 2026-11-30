/**
 * Abverkauf (Command Center für den Release-Tag, 0144) — reine Rechenlogik.
 *
 * Gerechnet wird in Tastaturen, nicht in Stück: ein Teil, von dem 99 je
 * Tastatur gebraucht werden (Switches), ist sonst mit keinem Gehäuse
 * vergleichbar. „Reicht für" = nutzbarer Bestand ÷ Stück je Tastatur.
 */

/**
 * Zeitfenster. Die kurzen (Minuten, heute) sind der Live-Betrieb am
 * Release-Tag; die langen (ab 7 Tagen) sind der Rückblick (Entscheidungslog
 * 2026-11-30): was die Bestellungen über Wochen und Monate gezogen haben und
 * wie lange der Bestand bei diesem Schnitt reicht.
 */
export type Fenster = '15' | '60' | '180' | 'heute' | '7t' | '28t' | '2m' | '3m' | '6m'

export const FENSTER: { wert: Fenster; label: string; rueckblick?: true }[] = [
  { wert: '15', label: '15 Min' },
  { wert: '60', label: '1 Std' },
  { wert: '180', label: '3 Std' },
  { wert: 'heute', label: 'heute' },
  { wert: '7t', label: '7 Tage', rueckblick: true },
  { wert: '28t', label: '4 Wochen', rueckblick: true },
  { wert: '2m', label: '2 Monate', rueckblick: true },
  { wert: '3m', label: '3 Monate', rueckblick: true },
  { wert: '6m', label: '6 Monate', rueckblick: true },
]

export function fensterAus(v: string | null | undefined): Fenster {
  return FENSTER.find((f) => f.wert === v)?.wert ?? 'heute'
}

export function istRueckblick(f: Fenster): boolean {
  return FENSTER.some((x) => x.wert === f && x.rueckblick === true)
}

/** Länge des Fensters zurück von jetzt; null = seit Mitternacht (heute). */
export function fensterSpanne(f: Fenster): { monate: number; tage: number; minuten: number } | null {
  switch (f) {
    case 'heute': return null
    case '7t': return { monate: 0, tage: 7, minuten: 0 }
    case '28t': return { monate: 0, tage: 28, minuten: 0 }
    case '2m': return { monate: 2, tage: 0, minuten: 0 }
    case '3m': return { monate: 3, tage: 0, minuten: 0 }
    case '6m': return { monate: 6, tage: 0, minuten: 0 }
    default: return { monate: 0, tage: 0, minuten: Number(f) }
  }
}

/**
 * Wie Tempo und Reichweite gerechnet werden: live aus den letzten Minuten —
 * oder im Rückblick als Schnitt über die Tage des Fensters (höchstens so
 * viele Tage, wie KRNL Bestellungen hat).
 */
export type Rechnung = { art: 'live' } | { art: 'rueckblick'; tage: number }
export const LIVE: Rechnung = { art: 'live' }

/** Ein Teil, wie die Datenbank es liefert — Mengen in Stück. */
export interface TeilRoh {
  id: string
  name: string
  sku: string | null
  /** Stück je Tastatur (größter Wert über die Stücklisten). */
  je: number
  /** In so vielen verkaufbaren Produkten steckt das Teil. */
  artikel: number
  /** Frei im Lager (nicht reserviert). */
  frei: number
  /** Für den Shop nutzbar — nach Schwelle und Sperre. */
  nutzbar: number
  /** Von Hand „für den Shop gesperrt". */
  gesperrt: boolean
  /** Bestellt, aber nicht gedeckt (Stück). */
  fehlt: number
  /** Bestellt im gewählten Zeitfenster (Stück). */
  fenster: number
  /** Bestellt in den letzten 15 bzw. 60 Minuten (Stück). */
  m15: number
  m60: number
  /** Teil von `fenster`, das über Alt-Artikel derselben Artikelnummer lief (Stück). */
  alt?: number
}

export type TeilZustand = 'ueberverkauft' | 'kritisch' | 'knapp' | 'ok' | 'leer' | 'gesperrt'

export interface TeilZeile {
  id: string
  name: string
  sku: string | null
  je: number
  artikel: number
  /** Reicht noch für so viele Tastaturen. */
  reicht: number
  /** Im Zeitfenster verkauft, in Tastaturen. */
  verkauft: number
  /**
   * Live: Tastaturen je Stunde — das Tempo der letzten 15 Minuten, sonst der
   * letzten Stunde. Rückblick: Tastaturen je Woche im Schnitt des Fensters.
   */
  tempo: number
  /** Bei diesem Tempo leer in so vielen Minuten; null = kein Abverkauf oder schon leer. */
  minuten: number | null
  /** Im Zeitfenster bestellt, in Stück des Teils. */
  stueck: number
  /** Frei im Lager, in Stück des Teils. */
  frei: number
  /** Davon über Alt-Artikel derselben Artikelnummer (Stück). */
  alt: number
  /** Rest-Anteil 0..1: reicht ÷ (reicht + verkauft) — der Balken, der schrumpft. */
  anteil: number
  /** Nicht gedeckt, in Tastaturen. */
  fehlt: number
  zustand: TeilZustand
  /** Platz im Ranking (1 = geht als Nächstes aus); null für leer/gesperrt. */
  rang: number | null
}

/** Unter so vielen Minuten gilt ein Teil als kritisch bzw. knapp. */
export const KRITISCH_MIN = 15
export const KNAPP_MIN = 60
/** Im Rückblick: unter so vielen Tagen Reichweite kritisch bzw. knapp (zwei und acht Wochen). */
export const KRITISCH_TAGE = 14
export const KNAPP_TAGE = 56
const MIN_JE_TAG = 24 * 60

const ORDNUNG: Record<TeilZustand, number> = { ueberverkauft: 0, kritisch: 1, knapp: 1, ok: 1, leer: 2, gesperrt: 3 }

export function teilZeile(t: TeilRoh, rechnung: Rechnung = LIVE): TeilZeile {
  const je = t.je > 0 ? t.je : 1
  const reicht = Math.max(0, Math.floor(t.nutzbar / je))
  const verkauft = Math.round(t.fenster / je)
  const fehlt = Math.ceil(Math.max(0, t.fehlt) / je)
  let tempo: number
  let minuten: number | null
  let kritisch: number
  let knapp: number
  if (rechnung.art === 'live') {
    tempo = t.m15 > 0 ? (t.m15 * 4) / je : t.m60 / je
    minuten = tempo > 0 && reicht > 0 ? (reicht / tempo) * 60 : null
    kritisch = KRITISCH_MIN
    knapp = KNAPP_MIN
  } else {
    // Schnitt über die Tage des Fensters — mindestens ein Tag, sonst rechnet ein frisches System mit Fantasiewerten.
    const tage = Math.max(1, rechnung.tage)
    tempo = (t.fenster / je / tage) * 7
    minuten = tempo > 0 && reicht > 0 ? (reicht / tempo) * 7 * MIN_JE_TAG : null
    kritisch = KRITISCH_TAGE * MIN_JE_TAG
    knapp = KNAPP_TAGE * MIN_JE_TAG
  }
  const zustand: TeilZustand = t.gesperrt
    ? 'gesperrt'
    : fehlt > 0
      ? 'ueberverkauft'
      : reicht <= 0
        ? 'leer'
        : minuten !== null && minuten <= kritisch
          ? 'kritisch'
          : minuten !== null && minuten <= knapp
            ? 'knapp'
            : 'ok'
  return {
    id: t.id,
    name: t.name,
    sku: t.sku,
    je,
    artikel: t.artikel,
    reicht,
    verkauft,
    tempo: Math.round(tempo * 10) / 10,
    minuten: minuten === null ? null : Math.round(minuten),
    stueck: Math.round(t.fenster),
    frei: Math.max(0, Math.floor(t.frei)),
    alt: Math.round(t.alt ?? 0),
    anteil: reicht + verkauft > 0 ? reicht / (reicht + verkauft) : 0,
    fehlt,
    zustand,
    rang: null,
  }
}

/**
 * Ranking: zuerst, was überverkauft ist (größte Lücke oben), dann was bei
 * laufendem Tempo am schnellsten leer ist, dann der Rest nach Reichweite.
 * Schon Leeres und von Hand Gesperrtes steht dahinter — ohne Platz.
 */
export function abverkaufRang(teile: TeilRoh[], rechnung: Rechnung = LIVE): TeilZeile[] {
  const zeilen = teile.map((t) => teilZeile(t, rechnung))
  zeilen.sort((a, b) => {
    const o = ORDNUNG[a.zustand] - ORDNUNG[b.zustand]
    if (o !== 0) return o
    if (a.zustand === 'ueberverkauft') return b.fehlt - a.fehlt || a.name.localeCompare(b.name, 'de')
    if (ORDNUNG[a.zustand] === 1) {
      if (a.minuten !== null && b.minuten !== null) return a.minuten - b.minuten || a.reicht - b.reicht
      if (a.minuten !== null) return -1
      if (b.minuten !== null) return 1
      return a.reicht - b.reicht || b.verkauft - a.verkauft || a.name.localeCompare(b.name, 'de')
    }
    return b.verkauft - a.verkauft || a.name.localeCompare(b.name, 'de')
  })
  let rang = 0
  for (const z of zeilen) {
    if (z.zustand === 'leer' || z.zustand === 'gesperrt') continue
    rang += 1
    z.rang = rang
  }
  return zeilen
}

/** „12 Min", „2 Std 10 Min", „über 1 Tag". */
export function dauerText(minuten: number): string {
  if (minuten < 1) return 'unter 1 Min'
  if (minuten < 60) return `${Math.round(minuten)} Min`
  if (minuten >= 24 * 60) return 'über 1 Tag'
  const h = Math.floor(minuten / 60)
  const m = Math.round(minuten - h * 60)
  return m === 0 ? `${h} Std` : `${h} Std ${m} Min`
}

/** Reichweite im Rückblick in Worten: „5 Tage", „6 Wochen", „7 Monate", „über 2 Jahre". */
export function reichweiteText(minuten: number): string {
  const tage = minuten / MIN_JE_TAG
  if (tage < 1) return 'unter 1 Tag'
  if (tage < 14) return Math.round(tage) === 1 ? '1 Tag' : `${Math.round(tage)} Tage`
  if (tage < 84) return `${Math.round(tage / 7)} Wochen`
  if (tage < 730) return `${Math.round(tage / 30.44)} Monate`
  return 'über 2 Jahre'
}

/** Anteile einer Liste für Balken: größter Wert = 1. */
export function anteile<T extends { menge: number }>(liste: T[]): (T & { anteil: number })[] {
  const max = Math.max(0, ...liste.map((x) => x.menge))
  return liste.map((x) => ({ ...x, anteil: max > 0 ? x.menge / max : 0 }))
}
