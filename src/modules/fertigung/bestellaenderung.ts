import type { Sql, TransactionSql } from 'postgres'
import { sql } from '@/db/client'

/**
 * Bestellung nach dem Druck geändert (Entscheidungslog 2026-11-29).
 *
 * Fertigungsetiketten werden im Stapel gedruckt; ändert der Kunde danach
 * seine Bestellung (anderes Plate, andere Switches) oder storniert er, legt
 * KRNL für die neue Ausführung einen neuen Fertigungsauftrag an — das
 * gedruckte Etikett des alten liegt aber weiter in der Werkstatt. Dieses
 * Modul beantwortet an EINER Stelle die Frage „gehört dieser
 * Fertigungsauftrag noch zu dem, was die Bestellung will?", für Scanner,
 * Auftragsseite, Packtisch und die Meldung im Moment der Änderung.
 *
 * Bewusst aus dem Ist-Stand gerechnet (Auftragszeilen gegen
 * Fertigungsaufträge), nicht aus einem gemerkten Kennzeichen: was sich aus
 * den Belegen ergibt, kann nicht veralten.
 */

type Db = Sql | TransactionSql

export interface Hinfaellig {
  id: string
  /** Nummer des Fertigungsauftrags, um den es geht. */
  number: string
  produkt: string
  state: string
  /** Die Bestellung in Kundensprache: Shop-Nummer, sonst Auftragsnummer. */
  auftrag: string
  /** storniert = die Bestellung gibt es nicht mehr; geaendert = sie will diese Ausführung nicht mehr. */
  grund: 'storniert' | 'geaendert'
  /** Offene Fertigungsaufträge derselben Bestellung — das, was stattdessen zu bauen ist. */
  stattdessen: { id: string; number: string; produkt: string }[]
}

interface Zeile {
  id: string
  number: string
  state: string
  produkt: string
  auftrag: string
  so_state: string
  bestellt: number
  offene: { id: string; number: string; produkt: string }[] | null
}

const ZEILEN = (db: Db, bedingung: ReturnType<Db>) => db<Zeile[]>`
  select mo.id, mo.number, mo.state::text as state, variant_display_name(mo.variant_id) as produkt,
         coalesce(so.shopify_order_name, so.number) as auftrag, so.state::text as so_state,
         coalesce((select sum(sol.qty) from sales_order_lines sol
                   where sol.order_id = so.id and sol.variant_id = mo.variant_id and sol.display_type is null), 0)::float as bestellt,
         (select jsonb_agg(jsonb_build_object('id', x.id, 'number', x.number, 'produkt', variant_display_name(x.variant_id))
                           order by x.created_at)
          from manufacturing_orders x
          where x.sales_order_id = so.id and x.id <> mo.id and x.state in ('draft', 'confirmed', 'progress')) as offene
  from manufacturing_orders mo
  join sales_orders so on so.id = mo.sales_order_id
  where ${bedingung}`

/** Die Regel — rein, damit sie ohne Datenbank prüfbar ist. */
export function hinfaelligAus(z: Zeile): Hinfaellig | null {
  const storniert = z.so_state === 'cancel'
  const nichtMehrBestellt = Number(z.bestellt) <= 0
  const stattdessen = z.offene ?? []
  let grund: Hinfaellig['grund'] | null = null
  if (z.state === 'draft' || z.state === 'confirmed' || z.state === 'progress') {
    // Offen, aber die Bestellung will diese Ausführung nicht mehr.
    if (storniert) grund = 'storniert'
    else if (nichtMehrBestellt) grund = 'geaendert'
  } else if (z.state === 'cancel') {
    // Storniert: hinfällig durch Storno oder Änderung der Bestellung — nicht,
    // wenn jemand den Auftrag von Hand storniert hat und nichts ihn ersetzt.
    if (storniert) grund = 'storniert'
    else if (nichtMehrBestellt || stattdessen.length > 0) grund = 'geaendert'
  }
  if (!grund) return null
  return { id: z.id, number: z.number, produkt: z.produkt, state: z.state, auftrag: z.auftrag, grund, stattdessen: storniert ? [] : stattdessen }
}

/** Ist dieser Fertigungsauftrag durch Änderung oder Storno seiner Bestellung hinfällig? Sonst null. */
export async function fertigungHinfaellig(moId: string, db: Db = sql): Promise<Hinfaellig | null> {
  const [z] = await ZEILEN(db, db`mo.id = ${moId}`)
  return z ? hinfaelligAus(z) : null
}

/** Alle hinfälligen Fertigungsaufträge einer Bestellung (ohne fertig gemeldete). */
export async function hinfaelligeDerBestellung(orderId: string, db: Db = sql): Promise<Hinfaellig[]> {
  const zeilen = await ZEILEN(db, db`mo.sales_order_id = ${orderId} and mo.state <> 'done'`)
  return zeilen.map(hinfaelligAus).filter((h): h is Hinfaellig => h !== null)
}

/**
 * Fertig gemeldet, obwohl die Bestellung diese Ausführung nicht (mehr) will —
 * die falsch gebaute Tastatur. Für den Hinweis am Packtisch.
 */
export async function falschGebaute(orderId: string, db: Db = sql): Promise<{ number: string; produkt: string }[]> {
  return db<{ number: string; produkt: string }[]>`
    select mo.number, variant_display_name(mo.variant_id) as produkt
    from manufacturing_orders mo
    join sales_orders so on so.id = mo.sales_order_id
    where mo.sales_order_id = ${orderId} and mo.state = 'done' and so.state <> 'cancel'
      and not exists (select 1 from sales_order_lines sol
                      where sol.order_id = so.id and sol.variant_id = mo.variant_id and sol.display_type is null)
    order by mo.created_at`
}

const statt = (h: Hinfaellig) =>
  h.stattdessen.length > 0
    ? ` Stattdessen: ${h.stattdessen.map((s) => `${s.number} — ${s.produkt}`).join('; ')}. Etikett neu drucken.`
    : ''

/** Der Satz für Scanner, Auftragsseite und Meldung. */
export function hinfaelligText(h: Hinfaellig): string {
  return h.grund === 'storniert'
    ? `Bestellung ${h.auftrag} wurde storniert — ${h.number} (${h.produkt}) NICHT bauen.`
    : `Bestellung ${h.auftrag} wurde geändert — ${h.number} (${h.produkt}) ist hinfällig, NICHT bauen.${statt(h)}`
}

// --- Halt aus dem Shop (Entscheidungslog 2026-11-29) ------------------------

/**
 * Die Bestellung eines Fertigungsauftrags ist im Shop angehalten (0134,
 * z. B. eine offene Supportanfrage): dann wird nicht gebaut, bis der Shop
 * freigibt. Bisher sperrte der Halt nur den Versand.
 */
export interface FertigungsHalt {
  id: string
  number: string
  auftrag: string
  grund: string | null
  notiz: string | null
}

/** Welche dieser Fertigungsaufträge hängen an einer angehaltenen Bestellung? Schlüssel: Auftrags-ID. */
export async function angehalteneFertigung(moIds: readonly string[], db: Db = sql): Promise<Map<string, FertigungsHalt>> {
  if (moIds.length === 0) return new Map()
  const rows = await db<FertigungsHalt[]>`
    select mo.id, mo.number, coalesce(so.shopify_order_name, so.number) as auftrag,
           so.shopify_halt_grund as grund, so.shopify_halt_notiz as notiz
    from manufacturing_orders mo
    join sales_orders so on so.id = mo.sales_order_id
    where mo.id = any(${moIds as string[]}::uuid[]) and so.shopify_halt and so.state <> 'cancel'`
  return new Map(rows.map((r) => [r.id, r]))
}

export async function fertigungHalt(moId: string, db: Db = sql): Promise<FertigungsHalt | null> {
  return (await angehalteneFertigung([moId], db)).get(moId) ?? null
}

/** „Kundenwunsch: Farbe klären" — Grund und Notiz des Halts, wie am Packtisch. */
export function haltGrund(h: { grund: string | null; notiz: string | null }): string {
  return [h.grund, h.notiz].filter(Boolean).join(': ') || 'ohne Angabe'
}

/** Der Satz für Scanner, Auftragsseite und Meldung. */
export function haltSatz(h: FertigungsHalt): string {
  return `Bestellung ${h.auftrag} ist in Shopify angehalten (${haltGrund(h)}) — ${h.number} NICHT bauen, bis der Shop freigibt.`
}

