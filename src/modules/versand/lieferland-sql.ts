/**
 * Lieferland als SQL-Ausdruck (Filterleiste Schritt 3, Entscheidungslog
 * 2026-12-06) — dieselbe Formel wie {@link lieferland} und das Label:
 * Auftragsland, sonst Partnerland, sonst DE; Alpha-3 → Alpha-2 über die
 * eine Ländertabelle (als Parameter, kein Nutzerwert).
 */
import type { SqlTag } from '../listen/sql.ts'
import { alpha3Tabelle } from './dhl-codes.ts'

const TABELLE = alpha3Tabelle()

export function lieferlandSql<F>(t: SqlTag<F>, auftragsLand: F, partnerLand: F): F {
  const roh = t`upper(coalesce(${auftragsLand}, ${partnerLand}, 'DE'))`
  return t`coalesce((select x.a2 from unnest(${TABELLE.alpha3}::text[], ${TABELLE.alpha2}::text[]) as x(a3, a2)
                     where length(${roh}) = 3 and x.a3 = ${roh}), ${roh})`
}
