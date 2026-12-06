/**
 * Filterleiste: die Listen mit eigenem Schalter (settings.filterleiste,
 * Entscheidungslog 2026-12-06) — Standard aus, aus = die Seite wie bisher.
 * Eine Stelle für Registry-Aktion, Einstellungskarte und Revalidierung.
 */
export const FILTERLEISTE_LISTEN = [
  { k: 'versand', pfad: '/versand', titel: 'Versandbereit' },
  { k: 'kommissionieren', pfad: '/kommissionieren', titel: 'Sammelvorrat' },
  { k: 'fertigung', pfad: '/fertigung', titel: 'Fertigungsaufträge' },
  // Schritt 4 (2026-12-06): lesende Listen.
  { k: 'verkauf', pfad: '/verkauf', titel: 'Verkaufsaufträge' },
  { k: 'lager', pfad: '/lager', titel: 'Transfers' },
  { k: 'bestand', pfad: '/lager/bestand', titel: 'Bestand' },
  { k: 'produkte', pfad: '/produkte', titel: 'Produkte' },
  { k: 'kontakte', pfad: '/kontakte', titel: 'Kontakte' },
] as const

export type FilterleisteListe = (typeof FILTERLEISTE_LISTEN)[number]['k']
