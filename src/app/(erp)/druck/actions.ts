'use server'
import { serverAktion } from '@/modules/prozesse/server-aktion'
import type { ActionResult } from '@/modules/shared/action'

/**
 * Dreizeiler um serverAktion(): geprüft und ausgeführt wird in der Registry
 * (druck.*, Migration 0164) — hier lebt nur der Transport.
 */

export async function auftragAbbrechen(id: string): Promise<ActionResult> {
  return serverAktion('druck.auftrag_abbrechen', { recordId: id })
}

export async function auftragVorziehen(id: string): Promise<ActionResult> {
  return serverAktion('druck.auftrag_vorziehen', { recordId: id })
}

export async function auftragNeuDrucken(id: string): Promise<ActionResult> {
  return serverAktion('druck.auftrag_neu_drucken', { recordId: id })
}

export async function alleAbbrechen(druckerId: string): Promise<ActionResult> {
  return serverAktion('druck.alle_abbrechen', { recordId: druckerId })
}

export async function druckerAnhalten(druckerId: string): Promise<ActionResult> {
  return serverAktion('druck.drucker_anhalten', { recordId: druckerId })
}

export async function druckerZuruecksetzen(druckerId: string): Promise<ActionResult> {
  return serverAktion('druck.drucker_zuruecksetzen', { recordId: druckerId })
}
