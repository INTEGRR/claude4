/**
 * Filterleiste: Betragsfelder verlangen das Recht 'kosten' (Schritt 4,
 * Entscheidungslog 2026-12-06). Eine Definition markiert Felder und
 * Sortierungen mit `recht: 'kosten'`; {@link fuerRechte} schneidet sie für
 * einen Betrachter ohne das Recht heraus — Feldmenü, Chips, Zähler,
 * Sortierung und die SQL-Bedingung sehen das Feld dann gar nicht. Steht es
 * trotzdem in der Adresse, meldet leseAdresse „Filter … ignoriert — nur mit
 * dem Recht …" (nie still anwenden, nie Fehler 500). Ansichten, die ein
 * gesperrtes Feld brauchen, fallen weg.
 *
 * Rein, unter blankem Node testbar (tests/filterleiste.test.ts).
 */
import type { ListenBeschreibung } from './typen.ts'

export interface ListenRechte {
  /** canAccess(rollen, 'kosten', befugnisse) — Preise, Kosten, Umsätze sehen. */
  kosten: boolean
}

/** Klartext wie AREA_LABELS.kosten (src/modules/auth/permissions.ts). */
export const RECHT_TEXT: Record<keyof ListenRechte, string> = {
  kosten: 'Preise, Kosten und Umsätze',
}

/** Die Definition, wie ein Betrachter mit diesen Rechten sie sieht. */
export function fuerRechte<D extends ListenBeschreibung>(def: D, rechte: ListenRechte): D {
  const darf = (r: keyof ListenRechte | undefined) => !r || rechte[r]
  const gesperrt = [
    ...def.felder.filter((f) => !darf(f.recht)).map((f) => ({ schluessel: f.schluessel, recht: f.recht! })),
    ...def.sortierungen.filter((s) => !darf(s.recht)).map((s) => ({ schluessel: s.schluessel, recht: s.recht! })),
  ]
  if (gesperrt.length === 0) return def
  const weg = new Set(gesperrt.map((g) => g.schluessel))
  const braucht = (abfrage: string) =>
    [...new URLSearchParams(abfrage).entries()].some(
      ([k, v]) => weg.has(k.split('.')[0]) || (k === 'sort' && weg.has(v.replace(/^-/, ''))),
    )
  return {
    ...def,
    felder: def.felder.filter((f) => darf(f.recht)),
    sortierungen: def.sortierungen.filter((s) => darf(s.recht)),
    ansichten: def.ansichten.filter((a) => !braucht(a.abfrage)),
    gesperrt: [
      ...(def.gesperrt ?? []),
      ...gesperrt.map((g) => ({ schluessel: g.schluessel, grund: `nur mit dem Recht „${RECHT_TEXT[g.recht]}"` })),
    ],
  } as D
}
