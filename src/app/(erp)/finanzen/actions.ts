'use server'

import type { ActionResult } from '@/modules/shared/action'
import { serverAktion } from '@/modules/prozesse/server-aktion'

/**
 * Dreizeiler um serverAktion(): geprüft, berechtigt und ausgeführt wird im
 * Torwächter — hier steht nur, WELCHE Registry-Aktion transportiert wird.
 */

export async function rechnungTeilzahlung(billId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.rechnung_teilzahlung', { recordId: billId, formData })
}

export async function poZahlplanSetzen(orderId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.po_zahlplan_setzen', { recordId: orderId, formData })
}

export async function zahlplanRateHinzufuegen(orderId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.zahlplan_rate_hinzufuegen', { recordId: orderId, formData })
}

export async function zahlplanRateEntfernen(rateId: string): Promise<ActionResult> {
  return serverAktion('finanzen.zahlplan_rate_entfernen', { parameter: { rate_id: rateId } })
}

export async function rateZahlen(rateId: string): Promise<ActionResult> {
  return serverAktion('finanzen.rate_zahlen', { parameter: { rate_id: rateId } })
}

export async function verschiffungErfassen(orderId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.verschiffung_erfassen', { recordId: orderId, formData })
}

export async function zahlungStornieren(zahlungId: string): Promise<ActionResult> {
  return serverAktion('finanzen.zahlung_stornieren', { parameter: { zahlung_id: zahlungId } })
}

export async function vertragAendern(vertragId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.vertrag_aendern', { recordId: vertragId, formData })
}

export async function vertragZahlen(vertragId: string, formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.vertrag_zahlen', { recordId: vertragId, formData })
}

export async function darlehenAuszahlen(darlehenId: string): Promise<ActionResult> {
  return serverAktion('finanzen.darlehen_auszahlen', { parameter: { darlehen_id: darlehenId } })
}

export async function darlehenRateZahlen(rateId: string): Promise<ActionResult> {
  return serverAktion('finanzen.darlehen_rate_zahlen', { parameter: { rate_id: rateId } })
}

export async function steuerZahlen(steuerId: string): Promise<ActionResult> {
  return serverAktion('finanzen.steuer_zahlen', { parameter: { steuer_id: steuerId } })
}

export async function ustVorschlagUebernehmen(monat: string): Promise<ActionResult> {
  return serverAktion('finanzen.ust_vorschlag_uebernehmen', { parameter: { monat } })
}

export async function planZeileSetzen(formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.plan_setzen', {
    parameter: {
      monat: String(formData.get('monat') ?? ''),
      szenario: String(formData.get('szenario') ?? 'base'),
      umsatz_netto: Number(formData.get('umsatz_netto') ?? 0),
    },
  })
}

export async function planVorschlaegeAktualisieren(): Promise<ActionResult> {
  return serverAktion('finanzen.plan_vorschlag_uebernehmen', { parameter: {} })
}

/** Finanz-Import: eine geprüfte Zeile — die Prüfung der Felder macht der Torwächter. */
export async function importZeileUebernehmen(zeile: unknown): Promise<ActionResult> {
  return serverAktion('finanzen.import_zeile_uebernehmen', { parameter: { zeile } })
}

/** Einkaufsplanung im Cashflow (0150): Planbestellung in einen Monat legen, verschieben, entfernen. */
export async function planbestellungAnlegen(parameter: unknown): Promise<ActionResult> {
  return serverAktion('finanzen.planbestellung_anlegen', { parameter })
}

export async function planbestellungVerschieben(id: string, zahlungAm: string): Promise<ActionResult> {
  return serverAktion('finanzen.planbestellung_verschieben', {
    parameter: { planbestellung_id: id, zahlung_am: zahlungAm },
  })
}

export async function planbestellungEntfernen(id: string): Promise<ActionResult> {
  return serverAktion('finanzen.planbestellung_entfernen', { parameter: { planbestellung_id: id } })
}

/** Umsatzplan je Produkt (0151): Planprodukte pflegen und ihre Mengen setzen. */
export async function planproduktAnlegen(formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.planprodukt_anlegen', { formData })
}

export async function planproduktAendern(formData: FormData): Promise<ActionResult> {
  return serverAktion('finanzen.planprodukt_aendern', { formData })
}

export async function planproduktPreisSetzen(id: string, preisNetto: number): Promise<ActionResult> {
  return serverAktion('finanzen.planprodukt_aendern', { parameter: { planprodukt_id: id, preis_netto: preisNetto } })
}

export async function planproduktEntfernen(id: string): Promise<ActionResult> {
  return serverAktion('finanzen.planprodukt_entfernen', { parameter: { planprodukt_id: id } })
}

export async function planproduktMengenSetzen(parameter: unknown): Promise<ActionResult> {
  return serverAktion('finanzen.planprodukt_mengen_setzen', { parameter })
}
