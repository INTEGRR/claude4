/**
 * Alle Listen mit Filterleiste (Entscheidungslog 2026-12-06). Eine Seite,
 * die <Filterleiste> zeigt, nimmt ihre Definition von hier — der Wächter
 * tests/filterleiste.test.ts prüft Schlüssel, Eindeutigkeit und den
 * Schnappschuss der Adress-Schlüssel.
 */
import type { ListenDefinition } from './typen.ts'
import { VERSANDBEREIT } from '../versand/versandbereit-definition.ts'

export const LISTEN: Record<string, ListenDefinition<never>> = {
  VERSANDBEREIT: VERSANDBEREIT as unknown as ListenDefinition<never>,
}
