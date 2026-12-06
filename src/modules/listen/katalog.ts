/**
 * Alle Listen mit Filterleiste (Entscheidungslog 2026-12-06). Eine Seite,
 * die <Filterleiste> zeigt, nimmt ihre Definition von hier — der Wächter
 * tests/filterleiste.test.ts prüft Schlüssel, Eindeutigkeit und den
 * Schnappschuss der Adress-Schlüssel. Im Speicher ausgewertet: Versandbereit;
 * in der Datenbank (SQL-Baustein, ./sql.ts): Fertigungsaufträge.
 */
import type { ListenBeschreibung } from './typen.ts'
import { VERSANDBEREIT } from '../versand/versandbereit-definition.ts'
import { FERTIGUNG_AUFTRAEGE } from '../fertigung/auftraege-definition.ts'

export const LISTEN: Record<string, ListenBeschreibung> = {
  VERSANDBEREIT,
  FERTIGUNG_AUFTRAEGE,
}
