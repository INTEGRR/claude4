import 'server-only'
import type postgres from 'postgres'
import { sql } from '@/db/client'
import { suchMuster } from './auswahl-suche.ts'

/**
 * Schnellsuche für Listen ohne Filterleiste (Schritt 5, Entscheidungslog
 * 2026-12-06): EINE Regel für alle — wie die Artikelsuche
 * (src/modules/shared/artikel-suche.ts): jedes Wort der Eingabe muss
 * irgendwo in den Textspalten der Zeile vorkommen, Groß-/Kleinschreibung
 * und Reihenfolge egal, die Platzhalter des Nutzers (% _ \) gelten wörtlich
 * (suchMuster). Eine Obermenge der alten Suchen „ILIKE '%eingabe%'" über
 * dieselben Spalten — ein bisheriger Suchbegriff trifft weiter.
 *
 * Die Spalten sind feste SQL-Fragmente der Seite (nie Nutzerwerte); die
 * Wörter gehen als Parameter. Leere Eingabe = alles. Wächter:
 * tests/schnellsuche.test.ts (die Listen nutzen diese Funktion, kein
 * handgebautes `ilike ${'%' + …}`).
 */
export type SuchSpalte = postgres.PendingQuery<postgres.Row[]>

/** Bedingung „jedes Wort kommt in einer der Spalten vor"; leere Eingabe = `true`. */
export function textPasst(eingabe: string | null | undefined, spalten: readonly SuchSpalte[]) {
  const muster = suchMuster(typeof eingabe === 'string' ? eingabe.slice(0, 200) : '')
  if (muster.length === 0 || spalten.length === 0) return sql`true`
  const text = spalten.slice(1).reduce((a, b) => sql`${a}, ${b}`, spalten[0])
  return sql`(select bool_and(lower(concat_ws(' ', ${text})) like m) from unnest(${muster}::text[]) m)`
}

/** Der Suchbegriff aus der Adresse (ein Wert; Mehrfachangaben: der erste). */
export function suchbegriff(roh: string | string[] | undefined): string {
  const w = Array.isArray(roh) ? roh[0] : roh
  return typeof w === 'string' ? w.trim().slice(0, 200) : ''
}
