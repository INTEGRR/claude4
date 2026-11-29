'use server'
import { serverAktion } from '@/modules/prozesse/server-aktion'
import type { ActionResult } from '@/modules/shared/action'

/**
 * Peak-Modus aus der Kopfzeile (Entscheidungslog 2026-11-29): drei dünne
 * Transporte auf die Registry-Aktionen — geprüft, berechtigt und protokolliert
 * wird im Torwächter.
 */

export async function peakStarten(p: { von: string | null; bis: string; trotzdem: boolean }): Promise<ActionResult> {
  return serverAktion('einstellungen.peak_starten', {
    parameter: { ...(p.von ? { von: p.von } : {}), bis: p.bis, ...(p.trotzdem ? { trotzdem: true } : {}) },
  })
}

export async function peakPruefen(): Promise<ActionResult> {
  return serverAktion('einstellungen.peak_pruefen', { parameter: {} })
}

export async function peakBeenden(): Promise<ActionResult> {
  return serverAktion('einstellungen.peak_beenden', { parameter: {} })
}
