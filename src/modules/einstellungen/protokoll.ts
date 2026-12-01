/**
 * Protokoll „wer hat wann was gemacht" (Entscheidungslog 2026-12-01): die
 * Lesart der Ereignisleiste (audit_log) für den Systemadministrator. Pur —
 * Filter aus der Adresszeile, Zerlegen der Aktionszeilen, Namen der
 * Belegarten. Geschrieben wird hier nichts: jede Aktion läuft durch den
 * Torwächter und hinterlässt dort ihre Zeile (auch die abgewiesene),
 * Anmeldungen schreibt die Anmeldung selbst, Statuswechsel die Datenbank.
 */

export interface ProtokollRoh {
  id: string
  model: string
  record_id: string
  kind: string
  message: string
  actor: string | null
  created_at: string
}

/**
 * Wer von selbst arbeitet — der Shop, der Zeitplan, die KI ohne Auftrag
 * eines Menschen. Alles andere gilt als Mensch: ein unbekannter Name wird
 * gezeigt, nicht versteckt.
 */
export const AUTOMATEN = [
  'system', 'shopify', 'cron', 'claude', 'ki', 'odoo', 'webhook', 'track17', 'kundenformular',
  'einkaufspreis', 'telegram', 'dhl', 'seed', 'demo',
] as const
/** Namensanfänge von Automaten: „Claude (KRNL)", „migration 0024". */
export const AUTOMAT_ANFAENGE = ['claude (', 'migration '] as const

export function istAutomat(actor: string | null | undefined): boolean {
  const name = (actor ?? 'system').trim().toLowerCase()
  if (name === '') return true
  return (AUTOMATEN as readonly string[]).includes(name) || AUTOMAT_ANFAENGE.some((a) => name.startsWith(a))
}

export const ARTEN = [
  { wert: 'aktionen', label: 'Aktionen und Anmeldungen' },
  { wert: 'belege', label: 'Belegverlauf' },
  { wert: 'fehler', label: 'Fehler und Verweigertes' },
  { wert: 'alles', label: 'Alles' },
] as const
export type ProtokollArt = (typeof ARTEN)[number]['wert']

export interface ProtokollFilter {
  wer: string | null
  von: string | null
  bis: string | null
  art: ProtokollArt
  q: string | null
  /** Auch Shop, Zeitplan und KI zeigen — Standard sind nur Menschen. */
  automaten: boolean
  seite: number
}

export const JE_SEITE = 100
const DATUM = /^\d{4}-\d{2}-\d{2}$/

/** Filter aus der Adresszeile — alles Ungültige fällt auf den Standard zurück. */
export function protokollFilter(p: Record<string, string | undefined>): ProtokollFilter {
  const text = (v: string | undefined, max: number) => {
    const t = (v ?? '').trim().slice(0, max)
    return t === '' ? null : t
  }
  const datum = (v: string | undefined) => (v && DATUM.test(v) && !Number.isNaN(Date.parse(v)) ? v : null)
  const seite = Number.parseInt(p.seite ?? '1', 10)
  return {
    wer: text(p.wer, 120),
    von: datum(p.von),
    bis: datum(p.bis),
    art: ARTEN.find((a) => a.wert === p.art)?.wert ?? 'aktionen',
    q: text(p.q, 80),
    automaten: p.automaten === '1',
    seite: Number.isFinite(seite) && seite >= 1 ? Math.min(seite, 10_000) : 1,
  }
}

/** Die Adresse zu einem Filter — für „Ältere" und „Neuere". */
export function protokollAdresse(f: ProtokollFilter, seite: number): string {
  const q = new URLSearchParams()
  if (f.wer) q.set('wer', f.wer)
  if (f.von) q.set('von', f.von)
  if (f.bis) q.set('bis', f.bis)
  if (f.art !== 'aktionen') q.set('art', f.art)
  if (f.q) q.set('q', f.q)
  if (f.automaten) q.set('automaten', '1')
  if (seite > 1) q.set('seite', String(seite))
  const s = q.toString()
  return `/einstellungen/protokoll${s ? `?${s}` : ''}`
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const UUID_GLOBAL = new RegExp(UUID, 'gi')

/** Alle Datensatz-IDs in einem Text — zum Nachschlagen der Namen. */
export function idsImText(text: string): string[] {
  return [...new Set((text.match(UUID_GLOBAL) ?? []).map((u) => u.toLowerCase()))]
}

/**
 * IDs im Text durch Namen ersetzen („99 Stück für NATIVE 75 …" statt einer
 * Kennung); was sich nicht nachschlagen lässt, wird auf acht Zeichen gekürzt.
 */
export function mitNamen(text: string, namen: ReadonlyMap<string, { name: string }>): string {
  return text.replace(UUID_GLOBAL, (u) => namen.get(u.toLowerCase())?.name || `${u.slice(0, 8)}…`)
}

/**
 * Eine Aktionszeile des Torwächters zerlegen:
 * „fertigung.auftrag_anlegen — 4 × … fertigen [uuid]" bzw. bei einer
 * Abweisung „… — verweigert: Grund".
 */
export function aktionAusNachricht(message: string): {
  name: string
  zusammenfassung: string | null
  recordId: string | null
  verweigert: boolean
} {
  let rest = message.trim()
  let recordId: string | null = null
  const beleg = new RegExp(`\\s\\[(${UUID})\\]$`, 'i').exec(rest)
  if (beleg) {
    recordId = beleg[1].toLowerCase()
    rest = rest.slice(0, beleg.index)
  }
  const trenner = rest.indexOf(' — ')
  const name = (trenner < 0 ? rest : rest.slice(0, trenner)).trim()
  const text = trenner < 0 ? null : rest.slice(trenner + 3).trim() || null
  const verweigert = text !== null && text.startsWith('verweigert')
  return { name, zusammenfassung: text, recordId, verweigert }
}

/**
 * Belegarten in Worten. Der Wächter (tests/protokoll.test.ts) verlangt für
 * jede Art, die irgendwo ins Protokoll schreibt, einen Namen hier.
 */
export const MODELL_LABEL: Record<string, string> = {
  aktion: 'Aktion',
  user: 'Benutzerkonto',
  sales_order: 'Verkaufsauftrag',
  purchase_order: 'Bestellung',
  manufacturing_order: 'Fertigungsauftrag',
  unbuild_order: 'Demontage',
  stock_picking: 'Lieferung / Transfer',
  inventory: 'Bestand',
  product_template: 'Produkt',
  kundenrechnung: 'Kundenrechnung',
  vendor_bill: 'Lieferantenrechnung',
  landed_cost: 'Bezugsnebenkosten',
  repair_order: 'Reparatur',
  retoure: 'Retoure',
  vorgang: 'Vorgang',
  aufgabe: 'Aufgabe',
  partner: 'Kontakt',
  employee: 'Mitarbeiter',
  vertrag: 'Vertrag',
  darlehen: 'Darlehen',
  planprodukt: 'Planprodukt',
  einkaufsprojekt: 'Einkaufsprojekt',
  eingangs_sendung: 'Eingangssendung',
  bemusterung: 'Bemusterung',
  werkzeug: 'Werkzeug',
  lieferantenvertrag: 'Lieferantenvertrag',
  mail_thread: 'E-Mail-Verlauf',
  mail_entwurf: 'E-Mail-Entwurf',
  ki: 'KI',
  ki_vorschlag: 'KI-Vorschlag',
  odoo: 'Odoo-Übernahme',
  shopify_unmatched: 'Shopify-Klärfall',
  prozess: 'Prozess',
  prozess_version: 'Prozessversion',
  prozess_instanz: 'Prozesslauf',
  feld_definition: 'Zusatzfeld',
  settings: 'Einstellung',
  registrierung: 'Registrierung',
  bug_report: 'Ticket',
  system: 'System',
}

/** Wege zu Belegarten, die nicht in prozess_modelle stehen. */
const WEGE_ZUSATZ: Record<string, string> = {
  product_template: '/produkte/:id',
  partner: '/kontakte/:id',
  darlehen: '/finanzen/darlehen/:id',
  user: '/einstellungen/benutzer',
  planprodukt: '/finanzen/plan',
  aufgabe: '/aufgaben',
}

/**
 * Wo der Beleg liegt. `wege` sind die Routenmuster aus prozess_modelle
 * (die eine Wahrheit der Belegseiten); ohne Muster gibt es keinen Link.
 */
export function belegHref(
  model: string | null | undefined,
  id: string | null | undefined,
  wege: Readonly<Record<string, string | null | undefined>> = {},
): string | null {
  if (!model) return null
  const muster = wege[model] ?? WEGE_ZUSATZ[model]
  if (!muster) return null
  if (!muster.includes(':id')) return muster
  return id ? muster.replace(':id', id) : null
}

/** Ein nachgeschlagener Datensatz: Art, Name und die ID seiner Seite. */
export interface BelegName {
  modell: string
  name: string
  /** Die ID der Seite — bei einer Variante das Produkt. */
  ziel: string
}

export interface ProtokollZeile {
  id: string
  zeit: string
  wer: string
  automat: boolean
  /** Was getan wurde, in Worten. */
  was: string
  /** Einzelheiten — Zusammenfassung der Aktion bzw. der Text des Ereignisses. */
  details: string | null
  /** Der betroffene Beleg, wenn er sich nachschlagen ließ. */
  beleg: { name: string; href: string | null } | null
  /** Abgewiesen oder fehlgeschlagen. */
  fehler: boolean
}

/**
 * Eine Zeile der Ereignisleiste lesbar machen. Aktionen bekommen ihre
 * Knopfbeschriftung aus der Registry (`aktionen`: Name → Label und Belegart);
 * alles andere nennt die Belegart und den Ereignistext. `namen` sind die
 * nachgeschlagenen Datensätze, `wege` die Routenmuster.
 */
export function protokollZeile(
  roh: ProtokollRoh,
  aktionen: Readonly<Record<string, { label: string; modell?: string } | undefined>>,
  namen: ReadonlyMap<string, BelegName> = new Map(),
  wege: Readonly<Record<string, string | null | undefined>> = {},
): ProtokollZeile {
  const wer = (roh.actor ?? '').trim() || 'system'
  const basis = { id: roh.id, zeit: roh.created_at, wer, automat: istAutomat(roh.actor) }
  const beleg = (id: string | null, modell: string | undefined) => {
    if (!id) return null
    const treffer = namen.get(id.toLowerCase())
    if (treffer) return { name: treffer.name, href: belegHref(treffer.modell, treffer.ziel, wege) }
    // Nicht nachschlagbar (z. B. gelöscht): ohne Namen kein Belegfeld — die Kennung sagt niemandem etwas.
    return modell && MODELL_LABEL[modell] ? { name: MODELL_LABEL[modell], href: belegHref(modell, id, wege) } : null
  }
  if (roh.model === 'aktion') {
    const a = aktionAusNachricht(roh.message)
    const eintrag = aktionen[a.name]
    return {
      ...basis,
      was: eintrag?.label ?? a.name,
      details: a.zusammenfassung ? mitNamen(a.zusammenfassung, namen) : null,
      beleg: beleg(a.recordId, eintrag?.modell),
      fehler: roh.kind === 'error' || a.verweigert,
    }
  }
  return {
    ...basis,
    was: MODELL_LABEL[roh.model] ?? roh.model,
    details: mitNamen(roh.message, namen),
    beleg: beleg(roh.record_id, roh.model),
    fehler: roh.kind === 'error',
  }
}
