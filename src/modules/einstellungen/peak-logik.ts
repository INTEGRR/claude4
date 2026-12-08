/**
 * Peak-Modus (Entscheidungslog 2026-11-29) — reine Logik, ohne Datenbank.
 *
 * Ein Peak ist ein geplantes Zeitfenster (Produktstart, Aktion), in dem der
 * Shop-Weg Vorrang hat: Bestellungen, Reservierung, Sperre und
 * Bestandsmeldungen laufen zuerst, Nebenarbeiten ruhen und werden danach
 * nachgeholt, schwere Handgriffe sind gesperrt. Der Zustand ist nichts
 * Gespeichertes, sondern folgt aus dem Fenster und der Uhr — ein vergessener
 * Peak endet von selbst.
 */

export type CheckStatus = 'ok' | 'warnung' | 'fehler'

export interface CheckPunkt {
  /** Stabiler Schlüssel (Tests, Anzeige-Reihenfolge). */
  schluessel: string
  name: string
  status: CheckStatus
  text: string
}

export interface PeakCheck {
  am: string
  punkte: CheckPunkt[]
}

export interface PeakEinstellung {
  von: string
  bis: string
  gesetzt_von: string
  gesetzt_am: string
  /** Trotz roter Punkte eingeschaltet. */
  trotzdem?: boolean
  check?: PeakCheck
}

export type PeakZustand = 'aus' | 'geplant' | 'aktiv'

/** Ein Peak dauert höchstens so lange — danach endet er von selbst. */
export const PEAK_HOECHSTDAUER_STUNDEN = 12

/** Geplante Aufgaben, die im Peak ruhen. Alle holen von selbst nach, was liegen blieb. */
export const PEAK_PAUSIERTE_CRONS = ['mail', 'ki', 'tracking', 'support'] as const

export function cronImPeakPausiert(task: string): boolean {
  return (PEAK_PAUSIERTE_CRONS as readonly string[]).includes(task)
}

export function peakZustand(e: Pick<PeakEinstellung, 'von' | 'bis'> | null | undefined, jetzt: Date = new Date()): PeakZustand {
  if (!e) return 'aus'
  const von = new Date(e.von).getTime()
  const bis = new Date(e.bis).getTime()
  if (!Number.isFinite(von) || !Number.isFinite(bis) || bis <= von) return 'aus'
  const t = jetzt.getTime()
  if (t >= bis) return 'aus'
  return t >= von ? 'aktiv' : 'geplant'
}

/** Prüft ein gewünschtes Fenster — liefert den Grund der Ablehnung oder null. */
export function peakFensterFehler(von: Date, bis: Date, jetzt: Date = new Date()): string | null {
  if (!Number.isFinite(von.getTime()) || !Number.isFinite(bis.getTime())) return 'Beginn oder Ende ist kein gültiger Zeitpunkt.'
  if (bis.getTime() <= von.getTime()) return 'Das Ende muss nach dem Beginn liegen.'
  if (bis.getTime() <= jetzt.getTime()) return 'Das Ende liegt in der Vergangenheit.'
  const stunden = (bis.getTime() - von.getTime()) / 3_600_000
  if (stunden > PEAK_HOECHSTDAUER_STUNDEN) {
    return `Ein Peak dauert höchstens ${PEAK_HOECHSTDAUER_STUNDEN} Stunden — sonst bleiben Nebenarbeiten zu lange liegen.`
  }
  return null
}

export type Ampel = 'gruen' | 'gelb' | 'rot'

/** Grün: alles in Ordnung. Gelb: Hinweise, der Peak läuft. Rot: mindestens ein Punkt, der den Shop-Weg gefährdet. */
export function checkAmpel(punkte: readonly CheckPunkt[]): Ampel {
  if (punkte.some((p) => p.status === 'fehler')) return 'rot'
  if (punkte.some((p) => p.status === 'warnung')) return 'gelb'
  return 'gruen'
}

/** Kurzer Satz für Banner, Meldungen und Sperrhinweise. */
export function peakSatz(zustand: PeakZustand, e: Pick<PeakEinstellung, 'von' | 'bis'> | null, uhrzeit: (iso: string) => string): string {
  if (!e || zustand === 'aus') return 'Kein Peak geplant'
  return zustand === 'aktiv' ? `Peak-Modus bis ${uhrzeit(e.bis)}` : `Peak geplant ab ${uhrzeit(e.von)} bis ${uhrzeit(e.bis)}`
}
