/**
 * Alle Listen mit Filterleiste (Entscheidungslog 2026-12-06). Eine Seite,
 * die <Filterleiste> zeigt, nimmt ihre Definition von hier — der Wächter
 * tests/filterleiste.test.ts prüft Schlüssel, Eindeutigkeit und den
 * Schnappschuss der Adress-Schlüssel. Im Speicher ausgewertet: Versandbereit;
 * in der Datenbank (SQL-Baustein, ./sql.ts): Fertigungsaufträge, Kommissionieren,
 * Verkaufsaufträge, Transfers, Bestand, Produkte, Kontakte.
 */
import type { ListenBeschreibung } from './typen.ts'
import { VERSANDBEREIT } from '../versand/versandbereit-definition.ts'
import { KOMMISSIONIEREN } from '../versand/kommissionieren-definition.ts'
import { FERTIGUNG_AUFTRAEGE } from '../fertigung/auftraege-definition.ts'
import { VERKAUF_AUFTRAEGE } from '../verkauf/auftraege-definition.ts'
import { LAGER_TRANSFERS } from '../lager/transfers-definition.ts'
import { LAGER_BESTAND } from '../lager/bestand-definition.ts'
import { PRODUKTE } from '../produkte/produkte-definition.ts'
import { KONTAKTE } from '../kontakte/kontakte-definition.ts'

export const LISTEN: Record<string, ListenBeschreibung> = {
  VERSANDBEREIT,
  KOMMISSIONIEREN,
  FERTIGUNG_AUFTRAEGE,
  // Schritt 4 (2026-12-06): lesende Listen, je Liste ein Schalter.
  VERKAUF_AUFTRAEGE,
  LAGER_TRANSFERS,
  LAGER_BESTAND,
  PRODUKTE,
  KONTAKTE,
}
