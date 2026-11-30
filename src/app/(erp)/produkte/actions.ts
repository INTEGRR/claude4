'use server'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import { serverAktion } from '@/modules/prozesse/server-aktion'
import { type ActionResult, isActionError, isActionInfo } from '@/modules/shared/action'

/**
 * Dreizeiler um serverAktion(): geprüft, berechtigt und ausgeführt wird in
 * der Aktions-Registry (prozesse/registry/produkte.ts). Der opportunistische
 * Outbox-Anstoß nach Shopify-relevanten Änderungen bleibt Transportsache
 * und lebt deshalb hier (after läuft nach der Antwort).
 */

function outboxAnstossen() {
  after(async () => {
    const { runDueJobs } = await import('@/modules/integrationen/jobs')
    await runDueJobs().catch(() => {})
  })
}

export async function createProduct(formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('produkte.produkt_erfassen', { formData })
  if (isActionError(ergebnis)) return ergebnis
  if (isActionInfo(ergebnis) && ergebnis.link) redirect(ergebnis.link)
}

export async function updateProduct(templateId: string, formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('produkte.produkt_aendern', { recordId: templateId, formData })
  outboxAnstossen()
  return ergebnis
}

export async function addAttribute(templateId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('produkte.attribut_zuweisen', { recordId: templateId, formData })
}

export async function setVariantCodes(variantId: string, formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('produkte.variante_codes', { recordId: variantId, formData })
  outboxAnstossen()
  return ergebnis
}

export async function setVariantenCodes(templateId: string, formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('produkte.varianten_codes', { recordId: templateId, formData })
  outboxAnstossen()
  return ergebnis
}

/** Sammel-Formular der Produktliste: der geklickte Knopf (was) entscheidet, was die angehakten Produkte bekommen. */
export async function setShopProjekt(formData: FormData): Promise<ActionResult> {
  if (formData.get('was') === 'auflage') return serverAktion('produkte.auflage_setzen', { formData })
  return serverAktion('produkte.shop_projekt_setzen', { formData })
}

/** Shop-Regeln eines Artikels (Karte am Produkt und an der Variante) — dieselbe Aktion wie in der Shop-Verfügbarkeit. */
export async function setShopRegeln(formData: FormData): Promise<ActionResult> {
  return serverAktion('verkauf.shop_variante_setzen', { formData })
}

/**
 * Löschen bzw. Archivieren. Wirklich gelöscht → zurück zur Liste (die Seite
 * gibt es nicht mehr); archiviert → die Meldung bleibt stehen und erklärt, warum.
 */
export async function deleteProduct(templateId: string): Promise<ActionResult> {
  const ergebnis = await serverAktion('produkte.produkt_loeschen', { recordId: templateId })
  if (isActionError(ergebnis)) return ergebnis
  if (isActionInfo(ergebnis) && ergebnis.daten?.art === 'geloescht') redirect('/produkte')
  return ergebnis
}

/** Variante als eigenes Produkt herauslösen — danach auf das neue Produkt. */
export async function varianteHerausloesen(variantId: string, formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('produkte.variante_herausloesen', { recordId: variantId, formData })
  if (isActionError(ergebnis)) return ergebnis
  if (isActionInfo(ergebnis) && ergebnis.link) redirect(ergebnis.link)
  return ergebnis
}

/** Alle Varianten eines Produkts als eigene Produkte — danach in die Produktliste. */
export async function alleVariantenHerausloesen(templateId: string, formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('produkte.varianten_herausloesen', { recordId: templateId, formData })
  if (isActionError(ergebnis)) return ergebnis
  redirect('/produkte')
}

export async function restoreProduct(templateId: string): Promise<ActionResult> {
  return serverAktion('produkte.produkt_wiederherstellen', { recordId: templateId })
}

export async function createAttribute(formData: FormData): Promise<ActionResult> {
  return serverAktion('produkte.attribut_anlegen', { formData })
}

export async function produktZuShopify(templateId: string): Promise<ActionResult> {
  return serverAktion('produkte.zu_shopify', { recordId: templateId })
}

export async function addVendorPrice(templateId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('produkte.lieferantenpreis_anlegen', { recordId: templateId, formData })
}

export async function deleteVendorPrice(templateId: string, preisId: string): Promise<ActionResult> {
  return serverAktion('produkte.lieferantenpreis_loeschen', {
    recordId: templateId,
    parameter: { preis_id: preisId },
  })
}

/**
 * Aktionsleiste am Artikel (2026-11-28): die häufigsten Schritte ohne Umweg.
 * Jede ist eine Kette vorhandener Registry-Aktionen — hier lebt nur der Transport.
 */

/** Bestand setzen: Zählung erfassen und sofort buchen (wie Inventur → Erfassen → Buchen). */
export async function artikelBestandSetzen(formData: FormData): Promise<ActionResult> {
  const erfasst = await serverAktion('lager.zaehlung_erfassen', { formData, mitBeleg: true })
  if (isActionError(erfasst)) return erfasst
  const zaehlung = isActionInfo(erfasst) ? String((erfasst as { daten?: { recordId?: string } }).daten?.recordId ?? '') : ''
  if (!zaehlung) return { error: 'Die Zählung konnte nicht erfasst werden.' }
  const gebucht = await serverAktion('lager.zaehlung_buchen', { recordId: zaehlung })
  if (isActionError(gebucht)) return gebucht
  return { info: `Bestand auf ${String(formData.get('counted_qty') ?? '')} gesetzt und gebucht.` }
}

/** Nachbestellen: Bestellung (Entwurf) beim Lieferanten mit dieser einen Position — danach in die Bestellung. */
export async function artikelNachbestellen(formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('einkauf.bestellung_mit_positionen', {
    parameter: {
      lieferant: String(formData.get('vendor_id') ?? ''),
      positionen: [{ produkt: String(formData.get('variant_id') ?? ''), menge: Number(formData.get('menge') ?? 0) }],
    },
  })
  if (isActionError(ergebnis)) return ergebnis
  if (isActionInfo(ergebnis) && ergebnis.link) redirect(ergebnis.link)
  return ergebnis
}

/** Fertigen: Fertigungsauftrag (Entwurf) für diesen Artikel — danach in den Auftrag. */
export async function artikelFertigen(formData: FormData): Promise<ActionResult> {
  const ergebnis = await serverAktion('fertigung.auftrag_anlegen', { formData })
  if (isActionError(ergebnis)) return ergebnis
  if (isActionInfo(ergebnis) && ergebnis.link) redirect(ergebnis.link)
  return ergebnis
}

/** Einkaufspreise mehrerer Artikel in einem Zug (Sammelpflege je Stückliste) — bewusst ohne Shop-Anstoß. */
export async function ekPreiseSetzen(preise: { template_id: string; preis: number }[]): Promise<ActionResult> {
  return serverAktion('produkte.ek_preise_setzen', { parameter: { preise } })
}
