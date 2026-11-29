import { sql } from '@/db/client'
import { einreihen } from '@/modules/integrationen/benachrichtigungen'
import { type PeakCheck, type PeakEinstellung, checkAmpel } from './peak-logik.ts'
import { peakAktiv, peakCheckMerken, peakUhrzeit } from './peak.ts'
import { peakCheckAusfuehren } from './peak-check.ts'

/**
 * Peak-Modus (Entscheidungslog 2026-11-29): der Vorab-Check zum Beginn
 * eines GEPLANTEN Fensters. Wer den Peak für später plant, hat den Check
 * beim Planen gesehen — bis zum Beginn kann sich aber etwas geändert haben.
 * Der Minuten-Lauf prüft deshalb einmal neu, sobald das Fenster beginnt,
 * merkt das Ergebnis und meldet es per Telegram.
 */

/** Eine Zeile je Punkt, der nicht grün ist — für Meldungen. */
export function checkBefunde(check: PeakCheck): string[] {
  return check.punkte
    .filter((p) => p.status !== 'ok')
    .map((p) => `${p.status === 'fehler' ? '🔴' : '🟡'} ${p.name}: ${p.text}`)
}

export function startMeldung(e: PeakEinstellung, check: PeakCheck): string {
  const ampel = checkAmpel(check.punkte)
  const kopf =
    ampel === 'gruen'
      ? `🟢 <b>Peak-Modus aktiv</b> bis ${peakUhrzeit(e.bis)} — Vorab-Check grün.`
      : ampel === 'gelb'
        ? `🟡 <b>Peak-Modus aktiv</b> bis ${peakUhrzeit(e.bis)} — mit Hinweisen:`
        : `🔴 <b>Peak-Modus aktiv</b> bis ${peakUhrzeit(e.bis)} — der Vorab-Check ist ROT:`
  return [kopf, ...checkBefunde(check)].join('\n')
}

/** Ein Check gilt für den Beginn, wenn er höchstens so lange davor lief (Sofortstart: Sekunden davor). */
const CHECK_GILT_MS = 2 * 60_000

/** Läuft im Minutentakt; tut nur etwas, wenn ein Fenster begonnen hat und sein Check deutlich älter ist als der Beginn. */
export async function peakStartCheck(): Promise<PeakCheck | null> {
  const e = await peakAktiv()
  if (!e) return null
  if (e.check && new Date(e.check.am).getTime() >= new Date(e.von).getTime() - CHECK_GILT_MS) return null
  const check = await peakCheckAusfuehren()
  await peakCheckMerken(sql, check)
  await einreihen(sql, 'ueberverkauf', `peak-start:${e.von}`, startMeldung(e, check))
  return check
}
