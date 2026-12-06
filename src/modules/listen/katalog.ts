/**
 * Alle Listen mit Filterleiste (Entscheidungslog 2026-12-06). Eine Seite,
 * die <Filterleiste> zeigt, nimmt ihre Definition von hier — der Wächter
 * tests/filterleiste.test.ts prüft Schlüssel, Eindeutigkeit und den
 * Schnappschuss der Adress-Schlüssel. Im Speicher ausgewertet: Versandbereit;
 * in der Datenbank (SQL-Baustein, ./sql.ts): Fertigungsaufträge, Kommissionieren.
 */
import type { ListenBeschreibung } from './typen.ts'
import { VERSANDBEREIT } from '../versand/versandbereit-definition.ts'
import { KOMMISSIONIEREN } from '../versand/kommissionieren-definition.ts'
import { FERTIGUNG_AUFTRAEGE } from '../fertigung/auftraege-definition.ts'

export const LISTEN: Record<string, ListenBeschreibung> = {
  VERSANDBEREIT,
  KOMMISSIONIEREN,
  FERTIGUNG_AUFTRAEGE,
}
