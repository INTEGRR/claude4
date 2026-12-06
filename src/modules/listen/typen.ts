/**
 * Filterleiste (Entscheidungslog 2026-12-06): Typen einer Listen-Definition.
 *
 * Eine Liste beschreibt ihre Felder einmal — Schlüssel (steht in der
 * Adresse), Beschriftung, Bedienung (Typ) und woher der Wert kommt. Daraus
 * entstehen Adresse, Chips, Editor, Zähler und die Auswertung. Rein, ohne
 * Server-Abhängigkeit, unter blankem Node testbar (tests/filterleiste.test.ts).
 *
 * Zwei Arten von Listen teilen dieselbe Beschreibung ({@link ListenBeschreibung}):
 * im Speicher ({@link ListenDefinition}: `wert`/`werte`/`positionen` je
 * Zeile, src/modules/listen/auswerten.ts) und in der Datenbank (`SqlListe`
 * mit SQL-Ausdrücken je Feld, src/modules/listen/sql.ts — Schritt 3, für
 * Listen, die in SQL blättern). Adresse, Zustand, Chips und Prüfung sind für
 * beide dieselben; Adresse und Editor brauchen nur das {@link ListenSchema}.
 */

/** Bedienung eines Feldes — überall gleich (docs/module/filterleiste.md). */
export type FeldTyp = 'auswahl' | 'janein' | 'zahl' | 'gewicht' | 'datum' | 'text' | 'produkt'

/** Feldschlüssel in der Adresse: klein, ohne Punkt (der Punkt trennt die Bedingung). */
export const SCHLUESSEL_MUSTER = /^[a-z][a-z0-9_]*$/

export interface FeldOption {
  wert: string
  label: string
}

interface FeldBasis {
  /** Steht in der Adresse — nie umbenennen ohne Alias (Wächter mit Schnappschuss). */
  schluessel: string
  label: string
  /** Steht als gestrichelter Chip bereit, ohne „+ Filter". */
  standard?: boolean
  /** Ein Satz im Editor: was genau das Feld prüft. */
  hinweis?: string
  /**
   * Betragsfeld (Summe, Preis, Wert): nur mit diesem Recht — Feldmenü,
   * Filter aus der Adresse, Sortierung und Zähler gleich
   * (src/modules/listen/rechte.ts, Wächter in tests/filterleiste.test.ts).
   */
  recht?: 'kosten'
}

/** Haken: angehakt = gezeigt, mehrere Haken = eines davon. Keine Bedingung. */
export interface AuswahlFeld<Z> extends FeldBasis {
  typ: 'auswahl'
  /** Feste Optionen (Code + Beschriftung). Ohne: die Werte der geladenen Zeilen. */
  optionen?: readonly FeldOption[]
  /**
   * Prüft und normalisiert einen Adresswert (z. B. `ch` → `CH`, `CHE` → `CH`);
   * null = ungültig. Ohne: nur die festen Optionen sind gültig.
   */
  pruefe?: (roh: string) => string | null
  /** Beschriftung eines Werts ohne feste Option, aus dem Wert selbst. */
  wertLabel?: (wert: string) => string
  /** Beschriftung des Werts aus der Zeile (z. B. Name zur Kartonage-ID). */
  beschriftung?: (zeile: Z) => string
  /** Wert der Zeile (null = „ohne", Option `-`). */
  wert: (zeile: Z) => string | null
}

export interface JaNeinFeld<Z> extends FeldBasis {
  typ: 'janein'
  wert: (zeile: Z) => boolean
}

/** Von … bis; beim Gewicht in Gramm (Eingabe g oder kg). */
export interface ZahlFeld<Z> extends FeldBasis {
  typ: 'zahl' | 'gewicht'
  wert: (zeile: Z) => number | null
}

/**
 * Datum (Schritt 3): Schnellwahl (heute, gestern, diese Woche …) oder von–bis,
 * Tage nach deutscher Zeit (Europe/Berlin). Wert = ISO-Zeitpunkt oder -Datum.
 */
export interface DatumFeld<Z> extends FeldBasis {
  typ: 'datum'
  wert: (zeile: Z) => string | null
}

/** Nur Textfelder haben eine Bedingung (enthält, beginnt mit …). */
export interface TextFeld<Z> extends FeldBasis {
  typ: 'text'
  /**
   * Werte der Zeile. Mehrere Werte: positive Bedingungen genügen mit einem
   * Treffer, „enthält nicht" verlangt, dass keiner passt.
   */
  werte: (zeile: Z) => (string | null | undefined)[]
  /**
   * Je Position (z. B. SKU): „ist leer" = mindestens eine Position ohne
   * Wert. Sonst heißt „ist leer": kein einziger Wert.
   */
  jePosition?: boolean
  /** „#1234" und „1234" gelten gleich (Shop-Nummern). */
  ohneRaute?: boolean
  /** Platzhalter im Editor, z. B. „z. B. KC-". */
  beispiel?: string
}

/** Position einer Zeile für den Produktfilter. */
export interface ProduktPosition {
  variante: string
  artikel: string
}

/** Baum Eltern-Artikel → Varianten; Haken am Artikel = alle Varianten (über die Artikel-ID). */
export interface ProduktFeld<Z> extends FeldBasis {
  typ: 'produkt'
  /**
   * Beschriftung des Zusatzhakens „nur …, die ausschließlich Gewähltes
   * enthalten". Ohne: kein Zusatzhaken (z. B. eine Variante je Zeile —
   * „nur" hieße dasselbe wie der Haken selbst), `.nur` in der Adresse wird
   * ignoriert.
   */
  nurText?: string
  positionen: (zeile: Z) => ProduktPosition[]
}

export type ListenFeld<Z> = AuswahlFeld<Z> | JaNeinFeld<Z> | ZahlFeld<Z> | DatumFeld<Z> | TextFeld<Z> | ProduktFeld<Z>

/**
 * Was Adresse, Chips und Editor über ein Feld wissen — ohne die Getter der
 * Auswertung. Eine Liste im Speicher ({@link ListenFeld}) und eine in der
 * Datenbank (src/modules/listen/sql.ts) haben dieselbe Beschreibung.
 */
export type FeldBeschreibung =
  | (FeldBasis & { typ: 'auswahl' } & Pick<AuswahlFeld<never>, 'optionen' | 'pruefe' | 'wertLabel'>)
  | (FeldBasis & { typ: 'janein' | 'zahl' | 'gewicht' | 'datum' })
  | (FeldBasis & { typ: 'text' } & Pick<TextFeld<never>, 'jePosition' | 'ohneRaute' | 'beispiel'>)
  | (FeldBasis & { typ: 'produkt'; nurText?: string })

export interface Sortierung<Z> {
  schluessel: string
  label: string
  wert: (zeile: Z) => string | number | null
}

/** Eingebaute Ansicht als Schild: eine fertige Abfrage in kanonischer Form. */
export interface Ansicht {
  name: string
  /** Kanonische Abfrage ohne `?` (leer = alles). */
  abfrage: string
  titel: string
}

/**
 * Alte oder umbenannte Parameter: `von` wird als `nach` gelesen — nur wenn
 * `wenn` zutrifft (z. B. `produkt=V53WPAK` ist die Versandmethode, weil
 * Artikelwerte `t:`/`v:` tragen). Ein Feldschlüssel verschwindet nur so.
 */
export interface Alias {
  von: string
  nach: string
  wenn?: (wert: string) => boolean
  /** Schreibt den Wert um, z. B. `status=ueberfaellig` → `ueberfaellig=ja`. */
  umschreiben?: (wert: string) => string
  grund: string
}

/** Was Adresse und Editor über die Liste wissen müssen — serialisierbar (geht an den Client). */
export interface ListenSchema {
  felder: readonly { schluessel: string; typ: FeldTyp }[]
  sortierungen: readonly { schluessel: string }[]
  /** Parameter, die anderen Teilen der Seite gehören (z. B. `seite`/`pro`) — nie angefasst. */
  fremdeParameter: readonly string[]
  aliase?: readonly Pick<Alias, 'von' | 'nach'>[]
}

/**
 * Die Beschreibung einer Liste ohne Auswertung — gemeinsam für Listen im
 * Speicher ({@link ListenDefinition}) und in der Datenbank
 * (`SqlListe`, src/modules/listen/sql.ts). Adresse, Chips und
 * Filterleiste brauchen nur sie.
 */
export interface ListenBeschreibung extends ListenSchema {
  /** Eindeutige Kennung (Wächter-Schnappschuss). */
  id: string
  titel: string
  felder: readonly FeldBeschreibung[]
  sortierungen: readonly { schluessel: string; label: string; recht?: 'kosten' }[]
  aliase?: readonly Alias[]
  ansichten: readonly Ansicht[]
  /**
   * Felder und Sortierungen, die dem Betrachter fehlen (fehlendes Recht,
   * {@link fuerRechte} in ./rechte.ts) — stehen sie in der Adresse, sagt der
   * Hinweis warum, statt „unbekanntes Feld".
   */
  gesperrt?: readonly { schluessel: string; grund: string }[]
  /** Platzhalter der Schnellsuche. */
  suchHinweis: string
}

export interface ListenDefinition<Z> extends ListenBeschreibung {
  felder: readonly ListenFeld<Z>[]
  sortierungen: readonly Sortierung<Z>[]
  /** Alle Textspalten der Zeile für die Schnellsuche. */
  suchtext: (zeile: Z) => string
}

/** Das serialisierbare Schema einer Definition — für die Client-Inseln. */
export function schemaVon(def: ListenBeschreibung): ListenSchema {
  return {
    felder: def.felder.map((f) => ({ schluessel: f.schluessel, typ: f.typ })),
    sortierungen: def.sortierungen.map((s) => ({ schluessel: s.schluessel })),
    fremdeParameter: [...def.fremdeParameter],
    aliase: (def.aliase ?? []).map((a) => ({ von: a.von, nach: a.nach })),
  }
}
