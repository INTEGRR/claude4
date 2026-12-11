'use server'
import { serverAktion } from '@/modules/prozesse/server-aktion'
import type { ActionResult } from '@/modules/shared/action'

/**
 * Dreizeiler um serverAktion(): geprüft, berechtigt und ausgeführt wird in
 * der Aktions-Registry (prozesse/registry/versand.ts) — hier lebt nur noch
 * der Server-Action-Transport samt revalidatePath.
 */

export async function createLabel(pickingId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.label_erstellen', { recordId: pickingId, formData })
}

/** Zoll-Abfrage: CN23 noch einmal drucken, ohne Label und Buchung (versand.zolldokument_drucken). */
export async function zolldokumentDrucken(pickingId: string): Promise<ActionResult> {
  return serverAktion('versand.zolldokument_drucken', { recordId: pickingId })
}

export async function massLabels(formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.massendruck', { formData })
}

export async function cancelLabel(shipmentId: string): Promise<ActionResult> {
  return serverAktion('versand.label_stornieren', { recordId: shipmentId })
}

export async function refreshTracking(): Promise<ActionResult> {
  return serverAktion('versand.tracking_aktualisieren', {})
}

export async function createReturnLabel(formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.retourenlabel_erstellen', { formData })
}

/** Label ohne Auftrag (0165): Versandlabel an einen Kontakt, ohne Lieferung. */
export async function labelOhneAuftrag(formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.label_ohne_auftrag', { formData })
}

export async function artikelgewichtSetzen(formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.artikelgewicht_setzen', { formData })
}

export async function zolldatenSetzen(formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.zolldaten_setzen', { formData })
}

/** Adresse klären (0158): Auftrag trotz Beanstandung zum Versand freigeben. */
export async function adresseFreigeben(orderId: string): Promise<ActionResult> {
  return serverAktion('versand.adresse_freigeben', { recordId: orderId })
}

/** Adressänderung nach dem Label (2026-12-03): Hinweis abhaken. */
export async function adresseHinweisErledigt(orderId: string): Promise<ActionResult> {
  return serverAktion('versand.adresse_hinweis_erledigt', { recordId: orderId })
}

export async function gewichteAusShopify(formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.gewichte_aus_shopify', { formData })
}

export async function gelabelteAusbuchen(formData: FormData): Promise<ActionResult> {
  return serverAktion('versand.gelabelte_ausbuchen', { formData })
}

/** Adresse bei DHL prüfen, ohne Label (versand.adresse_pruefen). */
export async function adressePruefen(pickingId: string): Promise<ActionResult> {
  return serverAktion('versand.adresse_pruefen', { recordId: pickingId })
}
