import 'server-only'
import type postgres from 'postgres'
import { sql } from '@/db/client'
import { produktBaum, type ProduktBaumArtikel } from '@/modules/versand/versandbereit-eintraege'
import { mitFilter } from './adresse'
import {
  type SqlKontext,
  type SqlListe,
  type SqlTag,
  type ZaehlOption,
  type ZaehlZeile,
  optionenAusZaehlung,
  produktZaehlAbfrage,
  zaehlAbfrage,
} from './sql'
import type { FilterZustand } from './zustand'

/**
 * Filterleiste, SQL-Baustein (Schritt 3, Entscheidungslog 2026-12-06): die
 * Abfragen zu einer {@link SqlListe} gegen die Datenbank — Zähler je Haken,
 * Produktbaum mit Zählern, Gesamtzahl. Die Zeilen selbst lädt die Liste
 * (eigene Spalten) mit `bedingungen`/`ordnung` aus ./sql.
 */
export type SqlFragment = postgres.PendingQuery<postgres.Row[]>

/** postgres.js als Tag des SQL-Bausteins. */
export const sqlTag: SqlTag<SqlFragment> = (teile, ...werte) =>
  sql(teile, ...(werte as postgres.ParameterOrFragment<never>[])) as SqlFragment

export interface SqlZaehlung {
  optionen: Record<string, ZaehlOption[]>
  artikel: Map<string, number>
  varianten: Map<string, number>
  /** Zeilen der Grundmenge ohne Filter. */
  gesamt: number
  /** Produktbaum: Artikel der Grundmenge und alles Gewählte. */
  baum: ProduktBaumArtikel[]
  /** Zustand ohne unbekannte Artikel/Varianten. */
  zustand: FilterZustand
  /** Sichtbare Hinweise (z. B. unbekannter Artikel). */
  ignoriert: string[]
}

export async function sqlZaehlung(def: SqlListe, zustandRoh: FilterZustand, kontext: SqlKontext = {}): Promise<SqlZaehlung> {
  const t = sqlTag
  let zustand = zustandRoh
  const ignoriert: string[] = []

  // Produktbaum: Artikel der Grundmenge (auch mit 0 Treffern) und alles Gewählte.
  const produktFeld = def.felder.find((f) => f.typ === 'produkt')
  let baum: ProduktBaumArtikel[] = []
  if (produktFeld) {
    const da = await sql<{ artikel: string; variante: string }[]>`
      select distinct pos.artikel::text as artikel, pos.variante::text as variante
      from ${def.von(t)} cross join lateral (${produktFeld.positionen(t)}) pos
      where ${def.basis ? def.basis(t) : t`true`}`
    const gewaehlt = zustand.filter[produktFeld.schluessel]?.typ === 'produkt' ? (zustand.filter[produktFeld.schluessel] as Extract<FilterZustand['filter'][string], { typ: 'produkt' }>) : null
    baum = await produktBaum(
      [...new Set([...da.map((d) => d.artikel), ...(gewaehlt?.artikel ?? [])])],
      gewaehlt?.varianten ?? [],
      new Set(da.map((d) => d.variante)),
    )
    // Unbekannte Artikel/Varianten in der Adresse: sichtbar ignorieren, nie 500.
    if (gewaehlt) {
      const artikelIds = new Set(baum.map((a) => a.id))
      const variantenIds = new Set(baum.flatMap((a) => a.varianten.map((v) => v.id)))
      const artikel = gewaehlt.artikel.filter((a) => artikelIds.has(a))
      const varianten = gewaehlt.varianten.filter((v) => variantenIds.has(v))
      const fehlen = gewaehlt.artikel.length - artikel.length + gewaehlt.varianten.length - varianten.length
      if (fehlen > 0) {
        ignoriert.push(`Filter ${produktFeld.label}: ${fehlen === 1 ? 'ein unbekannter Artikel' : `${fehlen} unbekannte Artikel`} ignoriert.`)
        zustand = mitFilter(zustand, produktFeld.schluessel, { ...gewaehlt, artikel, varianten })
      }
    }
  }

  const auswahl = def.felder.filter((f): f is Extract<SqlListe['felder'][number], { typ: 'auswahl' }> => f.typ === 'auswahl')
  const [jeFeld, produkte, [{ n }]] = await Promise.all([
    Promise.all(
      auswahl.map(async (f) => {
        const q = zaehlAbfrage(t, def, zustand, f.schluessel, kontext)
        return q ? ((await q) as unknown as ZaehlZeile[]) : []
      }),
    ),
    (async () => {
      const q = produktFeld ? produktZaehlAbfrage(t, def, zustand, produktFeld.schluessel, kontext) : null
      return q ? ((await q) as unknown as { artikel: string | null; variante: string | null; anzahl: number }[]) : []
    })(),
    sql<{ n: number }[]>`select count(*)::int as n from ${def.von(t)} where ${def.basis ? def.basis(t) : t`true`}`,
  ])

  const optionen: Record<string, ZaehlOption[]> = {}
  auswahl.forEach((f, i) => {
    const gewaehlt = zustand.filter[f.schluessel]?.typ === 'auswahl' ? (zustand.filter[f.schluessel] as { werte: string[] }).werte : []
    optionen[f.schluessel] = optionenAusZaehlung(f, jeFeld[i], gewaehlt, kontext)
  })
  const artikel = new Map<string, number>()
  const varianten = new Map<string, number>()
  for (const p of produkte) {
    if (p.artikel) artikel.set(p.artikel, Number(p.anzahl))
    else if (p.variante) varianten.set(p.variante, Number(p.anzahl))
  }
  return { optionen, artikel, varianten, gesamt: Number(n), baum, zustand, ignoriert }
}
