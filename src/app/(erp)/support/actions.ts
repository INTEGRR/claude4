'use server'
import { serverAktion } from '@/modules/prozesse/server-aktion'
import type { ActionResult } from '@/modules/shared/action'

/**
 * Transport für den Support (0162) — geprüft und ausgeführt wird in der
 * Registry (registry/support.ts). Hier gibt es bewusst keinen Sendeweg.
 */

export async function kundeZuordnen(ticketId: string, partnerId: string, adresseMerken: boolean): Promise<ActionResult> {
  return serverAktion('support.kunde_zuordnen', {
    recordId: ticketId,
    parameter: { partner_id: partnerId, adresse_merken: adresseMerken },
  })
}

export async function zuordnungLoesen(ticketId: string): Promise<ActionResult> {
  return serverAktion('support.zuordnung_loesen', { recordId: ticketId })
}

export async function supportAbgleichen(): Promise<ActionResult> {
  return serverAktion('integrationen.support_abgleichen', {})
}

export async function supportHistorieStarten(): Promise<ActionResult> {
  return serverAktion('integrationen.support_historie_starten', {})
}

export async function supportPostfachWaehlen(formData: FormData): Promise<ActionResult> {
  return serverAktion('integrationen.support_postfach_waehlen', { formData })
}
