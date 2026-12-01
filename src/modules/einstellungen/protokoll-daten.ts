import { sql } from '@/db/client'
import {
  AUTOMATEN,
  AUTOMAT_ANFAENGE,
  type BelegName,
  JE_SEITE,
  type ProtokollFilter,
  type ProtokollRoh,
  aktionAusNachricht,
  idsImText,
} from './protokoll'

/**
 * Das Protokoll lesen (Entscheidungslog 2026-12-01) — nur lesend, nur für
 * den Systemadministrator. Die Filterlogik steht hier einmal: dieselben
 * Bedingungen zählen und blättern.
 */

/** Die Automaten-Regel als SQL — dieselben Listen wie istAutomat(). */
function automat() {
  return sql`(btrim(coalesce(a.actor, 'system')) = ''
    or lower(btrim(coalesce(a.actor, 'system'))) = any(${[...AUTOMATEN]}::text[])
    or lower(btrim(a.actor)) like any(${AUTOMAT_ANFAENGE.map((x) => `${x}%`)}::text[]))`
}

function bedingung(f: ProtokollFilter) {
  const teile = [
    f.von ? sql`a.created_at >= (${f.von}::date::timestamp at time zone 'Europe/Berlin')` : null,
    f.bis ? sql`a.created_at < ((${f.bis}::date + 1)::timestamp at time zone 'Europe/Berlin')` : null,
    f.wer ? sql`btrim(coalesce(a.actor, 'system')) = ${f.wer}` : null,
    // Suche im Text; % und _ der Eingabe wörtlich nehmen.
    f.q ? sql`a.message ilike ${`%${f.q.replace(/[\\%_]/g, (z) => `\\${z}`)}%`}` : null,
    f.art === 'aktionen' ? sql`a.model in ('aktion', 'user')` : null,
    f.art === 'belege' ? sql`a.model not in ('aktion', 'user')` : null,
    f.art === 'fehler' ? sql`(a.kind = 'error' or (a.model = 'aktion' and a.message like '% — verweigert:%'))` : null,
    // Wer ausdrücklich einen Automaten wählt, sieht ihn auch.
    !f.automaten && !f.wer ? sql`not ${automat()}` : null,
  ].filter((t) => t !== null)
  return teile.reduce((a, b) => sql`${a} and ${b}`, sql`true`)
}

export async function protokollLesen(f: ProtokollFilter): Promise<{ zeilen: ProtokollRoh[]; gesamt: number }> {
  const wo = bedingung(f)
  const [zeilen, [{ n }]] = await Promise.all([
    sql<ProtokollRoh[]>`
      select a.id::text as id, a.model, a.record_id::text as record_id, a.kind, a.message, a.actor,
             a.created_at::text as created_at
      from audit_log a
      where ${wo}
      order by a.created_at desc, a.id desc
      limit ${JE_SEITE} offset ${(f.seite - 1) * JE_SEITE}`,
    sql<{ n: number }[]>`select count(*)::int as n from audit_log a where ${wo}`,
  ])
  return { zeilen, gesamt: n }
}

/** Wer in den letzten 90 Tagen im Protokoll steht — für die Auswahl „Wer". */
export async function protokollAkteure(): Promise<{ name: string; automat: boolean; n: number }[]> {
  return sql<{ name: string; automat: boolean; n: number }[]>`
    select btrim(coalesce(a.actor, 'system')) as name, ${automat()} as automat, count(*)::int as n
    from audit_log a
    where a.created_at >= now() - interval '90 days'
    group by 1, 2
    order by 2, 3 desc
    limit 80`
}

/** Routenmuster der Belegarten (prozess_modelle) — die eine Wahrheit der Belegseiten. */
export async function belegWege(): Promise<Record<string, string | null>> {
  const zeilen = await sql<{ modell: string; routen_muster: string | null }[]>`
    select modell, routen_muster from prozess_modelle`
  return Object.fromEntries(zeilen.map((z) => [z.modell, z.routen_muster]))
}

/** Die IDs, die auf einer Protokollseite vorkommen: betroffene Belege und IDs im Text. */
export function idsDerSeite(zeilen: ProtokollRoh[]): string[] {
  const ids = new Set<string>()
  for (const z of zeilen) {
    if (z.model === 'aktion') {
      const a = aktionAusNachricht(z.message)
      if (a.recordId) ids.add(a.recordId)
    } else {
      ids.add(z.record_id.toLowerCase())
    }
    for (const id of idsImText(z.message)) ids.add(id)
  }
  return [...ids]
}

/**
 * Namen zu Datensatz-IDs nachschlagen — je Tabelle ein Zugriff über den
 * Primärschlüssel. Eine ID, die es nicht (mehr) gibt, fehlt im Ergebnis.
 */
export async function belegNamen(ids: string[]): Promise<Map<string, BelegName>> {
  if (ids.length === 0) return new Map()
  const zeilen = await sql<{ id: string; modell: string; name: string; ziel: string }[]>`
    with gesucht as (select unnest(${ids}::uuid[]) as id)
    select x.id::text as id, x.modell, x.name, x.ziel::text as ziel from (
      select v.id, 'product_template' as modell, coalesce(nullif(v.display_name, ''), v.sku, 'Variante') as name, v.template_id as ziel
        from product_variants v join gesucht g on g.id = v.id
      union all select t.id, 'product_template', t.name, t.id from product_templates t join gesucht g on g.id = t.id
      union all select b.id, 'product_template', 'Stückliste ' || t.name, t.id
        from boms b join product_templates t on t.id = b.template_id join gesucht g on g.id = b.id
      union all select l.id, 'product_template', 'Position ' || coalesce(nullif(v.display_name, ''), v.sku, ''), b.template_id
        from bom_lines l join boms b on b.id = l.bom_id join product_variants v on v.id = l.component_variant_id
        join gesucht g on g.id = l.id
      union all select o.id, 'sales_order', o.number, o.id from sales_orders o join gesucht g on g.id = o.id
      union all select o.id, 'purchase_order', o.number, o.id from purchase_orders o join gesucht g on g.id = o.id
      union all select o.id, 'manufacturing_order', o.number, o.id from manufacturing_orders o join gesucht g on g.id = o.id
      union all select o.id, 'unbuild_order', o.number, o.id from unbuild_orders o join gesucht g on g.id = o.id
      union all select o.id, 'stock_picking', o.number, o.id from stock_pickings o join gesucht g on g.id = o.id
      union all select o.id, 'repair_order', o.number, o.id from repair_orders o join gesucht g on g.id = o.id
      union all select o.id, 'vendor_bill', o.number, o.id from vendor_bills o join gesucht g on g.id = o.id
      union all select o.id, 'kundenrechnung', coalesce(o.nummer, 'Rechnung (Entwurf)'), o.id from kundenrechnungen o join gesucht g on g.id = o.id
      union all select o.id, 'retoure', o.nummer, o.id from retouren o join gesucht g on g.id = o.id
      union all select o.id, 'vorgang', o.number || ' ' || o.titel, o.id from vorgaenge o join gesucht g on g.id = o.id
      union all select o.id, 'vertrag', o.name, o.id from vertraege o join gesucht g on g.id = o.id
      union all select o.id, 'darlehen', o.name, o.id from darlehen o join gesucht g on g.id = o.id
      union all select o.id, 'planprodukt', o.name, o.id from planprodukte o join gesucht g on g.id = o.id
      union all select o.id, 'partner', o.name, o.id from partners o join gesucht g on g.id = o.id
      union all select o.id, 'user', o.name, o.id from users o join gesucht g on g.id = o.id
      union all select o.id, 'employee', o.name, o.id from employees o join gesucht g on g.id = o.id
      union all select o.id, 'aufgabe', o.titel, o.id from aufgaben o join gesucht g on g.id = o.id
      union all select o.id, 'einkaufsprojekt', o.nummer || ' ' || o.titel, o.id from einkaufsprojekte o join gesucht g on g.id = o.id
      union all select o.id, 'eingangs_sendung', o.nummer, o.id from eingangs_sendungen o join gesucht g on g.id = o.id
      union all select o.id, 'bug_report', o.number || ' ' || o.titel, o.id from bug_reports o join gesucht g on g.id = o.id
    ) x
    where x.name is not null and x.name <> ''`
  return new Map(zeilen.map((z) => [z.id, { modell: z.modell, name: z.name, ziel: z.ziel }]))
}
