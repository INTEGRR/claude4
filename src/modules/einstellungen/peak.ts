import type { Sql, TransactionSql } from 'postgres'
import { sql } from '@/db/client'
import { type PeakCheck, type PeakEinstellung, type PeakZustand, peakSatz, peakZustand } from './peak-logik.ts'

/**
 * Peak-Modus (Entscheidungslog 2026-11-29): Lesen und Schreiben der
 * Einstellung `settings.peak`. Ob gerade Peak ist, entscheidet immer die
 * Uhr der Datenbank gegen das gespeicherte Fenster — kein Schalter, der
 * vergessen werden kann.
 */

type Db = Sql | TransactionSql

const UHR = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' })
const TAG = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' })

/** „16:30" — mit Datum davor, wenn der Zeitpunkt nicht heute liegt. */
export function peakUhrzeit(iso: string, jetzt: Date = new Date()): string {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '—'
  return TAG.format(d) === TAG.format(jetzt) ? UHR.format(d) : `${TAG.format(d)} ${UHR.format(d)}`
}

export async function peakLesen(db: Db = sql): Promise<PeakEinstellung | null> {
  const [row] = await db<{ value: PeakEinstellung | null }[]>`select value from settings where key = 'peak'`
  const e = row?.value
  return e && typeof e.von === 'string' && typeof e.bis === 'string' ? e : null
}

/**
 * Die Einstellung, wenn JETZT Peak ist (Uhr der Datenbank) — sonst null.
 * Bewusst ohne Typumwandlung im SQL: ein kaputter Eintrag darf keine Abfrage
 * werfen lassen (die Warteschlange fragt hier bei jedem Lauf) — er zählt
 * schlicht als „kein Peak".
 */
export async function peakAktiv(db: Db = sql): Promise<PeakEinstellung | null> {
  const [row] = await db<{ value: PeakEinstellung | null; jetzt: Date }[]>`
    select value, now() as jetzt from settings where key = 'peak'`
  const e = row?.value
  if (!e || typeof e.von !== 'string' || typeof e.bis !== 'string') return null
  return peakZustand(e, new Date(row.jetzt)) === 'aktiv' ? e : null
}

export interface PeakLage {
  zustand: PeakZustand
  einstellung: PeakEinstellung | null
  /** „Peak-Modus bis 18:00" / „Peak geplant ab 16:00 bis 18:00" / „Kein Peak geplant". */
  satz: string
}

export async function peakLage(db: Db = sql): Promise<PeakLage> {
  const einstellung = await peakLesen(db)
  const zustand = peakZustand(einstellung)
  return { zustand, einstellung: zustand === 'aus' ? null : einstellung, satz: peakSatz(zustand, einstellung, (iso) => peakUhrzeit(iso)) }
}

export async function peakSpeichern(db: Db, e: PeakEinstellung): Promise<void> {
  await db`
    insert into settings (key, value) values ('peak', ${db.json(e as never)})
    on conflict (key) do update set value = excluded.value, updated_at = now()`
}

/** Das Ergebnis eines Checks an die laufende oder geplante Einstellung hängen. */
export async function peakCheckMerken(db: Db, check: PeakCheck): Promise<void> {
  await db`
    update settings set value = value || ${db.json({ check } as never)}::jsonb, updated_at = now()
    where key = 'peak'`
}

/** Hinweistext für Gesperrtes — null, wenn gerade kein Peak ist. */
export async function peakSperrHinweis(was: string, db: Db = sql): Promise<string | null> {
  const e = await peakAktiv(db)
  if (!e) return null
  return `Peak-Modus bis ${peakUhrzeit(e.bis)}: „${was}" ist solange gesperrt — der Shop-Weg hat Vorrang. Danach geht es wieder.`
}
