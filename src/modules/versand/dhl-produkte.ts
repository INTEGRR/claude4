/**
 * Die eine Liste der wählbaren DHL-Produkte (Entscheidungslog 2026-12-06) —
 * Versandseite (Label-Formular, Filter „Versandmethode") und Regel-Formular
 * lesen sie hier. Früher zwei abweichende Listen; V66WPI fehlte auf der
 * Versandseite. Rein, ohne Server-Abhängigkeit.
 */
import type { Zone } from './regeln-logik'

export interface DhlProdukt {
  code: string
  label: string
}

export const DHL_PRODUKTE: readonly DhlProdukt[] = [
  { code: 'V01PAK', label: 'DHL Paket (national)' },
  { code: 'V62KP', label: 'DHL Kleinpaket (35,5 × 25 × 8 cm, 1 kg)' },
  { code: 'V54EPAK', label: 'DHL Europaket (EU)' },
  { code: 'V53WPAK', label: 'DHL Paket International' },
  { code: 'V66WPI', label: 'DHL Kleinpaket international' },
]

/** Kurzname für Spalten und Chips (ohne Maße). */
export function dhlProduktKurz(code: string): string {
  const p = DHL_PRODUKTE.find((x) => x.code === code)
  return p ? p.label.replace(/\s*\(.*\)$/, '').replace(/^DHL\s+/, '') : code
}

/** Versandzonen wie im Regel-Formular. */
export const ZONEN: readonly { wert: Zone; label: string }[] = [
  { wert: 'de', label: 'Deutschland' },
  { wert: 'eu', label: 'EU (Zollunion)' },
  { wert: 'world', label: 'Welt (zollpflichtig)' },
]
