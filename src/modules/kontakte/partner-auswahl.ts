import type { Sql } from 'postgres'
import { canAccess, type Rollen } from '../auth/permissions.ts'

/**
 * Partnersuche der Auswahlfelder (`/api/auswahl`, Arten kunde/lieferant/
 * partner). Entscheidungslog 2026-12-06: die E-Mail-Adresse wird nur mit dem
 * Recht 'kontakte' ausgegeben UND durchsucht — Werker (Lager, Fertigung)
 * finden Kunden für „Neue Reparatur" und „Retoure anlegen" weiter über Name
 * und Ort, bekommen aber keine Adressen heraus (vorher: jeder Angemeldete,
 * 40 je Suche).
 */

export type PartnerArt = 'kunde' | 'lieferant' | 'partner'

export interface PartnerTreffer {
  wert: string
  text: string
  /** Zusätzlicher Suchtext im Auswahlfeld — die E-Mail, nur mit Recht 'kontakte'. */
  suche: string
}

/** Darf diese Rolle E-Mail-Adressen von Partnern sehen und danach suchen? */
export function partnerMitEmail(rollen: Rollen, befugnisse: readonly string[] = []): boolean {
  return canAccess(rollen, 'kontakte', befugnisse)
}

/** Höchstens 40 Treffer; jedes Wort (LIKE-Muster) muss vorkommen. */
export async function partnerSuche(
  db: Sql,
  art: PartnerArt,
  muster: string[],
  mitEmail: boolean,
): Promise<PartnerTreffer[]> {
  return db<PartnerTreffer[]>`
    select p.id as wert, p.name || coalesce(' · ' || nullif(p.city, ''), '') as text,
           case when ${mitEmail}::boolean then coalesce(p.email, '') else '' end as suche
    from partners p
    where p.active
      and (${art} <> 'kunde' or p.is_customer)
      and (${art} <> 'lieferant' or p.is_vendor)
      and (select bool_and(lower(p.name || ' ' || coalesce(p.city, '')
                                 || case when ${mitEmail}::boolean then ' ' || coalesce(p.email, '') else '' end) like m)
           from unnest(${muster}::text[]) m)
    order by lower(p.name) limit 40`
}
