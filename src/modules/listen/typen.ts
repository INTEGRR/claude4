/**
 * Filterleiste (Entscheidungslog 2026-12-06): Typen einer Listen-Definition.
 *
 * Eine Liste beschreibt ihre Felder einmal — Schlüssel (steht in der
 * Adresse), Beschriftung, Bedienung (Typ) und woher der Wert kommt. Daraus
 * entstehen Adresse, Chips, Editor, Zähler und die Auswertung. Rein, ohne
 * Server-Abhängigkeit, unter blankem Node testbar (tests/filterleiste.test.ts).
 *
 * Heute rechnet jede angeschlossene Liste im Speicher (`wert`/`werte`/
 * `positionen` je Zeile). Schritt 3 ergänzt für datenbankgefilterte Listen
 * einen SQL-Baustein: dafür bekommt ein Feld zusätzlich einen SQL-Ausdruck
 * (z. B. `sql?: SqlAusdruck`) — Adresse, Zustand, Chips und Prüfung bleiben
 * dieselben, nur die Auswertung wandert in die Abfrage. Adresse und Editor
 * brauchen deshalb nur das {@link ListenSchema} (Schlüssel und Typ), nie
 * die Getter.
 */

/** Bedienung eines Feldes — überall gleich (docs/module/filterleiste.md). */
export type FeldTyp = 'auswahl' | 'janein' | 'zahl' | 'gewicht' | 'text' | 'produkt'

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
  positionen: (zeile: Z) => ProduktPosition[]
}

export type ListenFeld<Z> = AuswahlFeld<Z> | JaNeinFeld<Z> | ZahlFeld<Z> | TextFeld<Z> | ProduktFeld<Z>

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

export interface ListenDefinition<Z> extends ListenSchema {
  /** Eindeutige Kennung (Wächter-Schnappschuss). */
  id: string
  titel: string
  felder: readonly ListenFeld<Z>[]
  sortierungen: readonly Sortierung<Z>[]
  aliase?: readonly Alias[]
  /** Alle Textspalten der Zeile für die Schnellsuche. */
  suchtext: (zeile: Z) => string
  ansichten: readonly Ansicht[]
  /** Platzhalter der Schnellsuche. */
  suchHinweis: string
}

/** Das serialisierbare Schema einer Definition — für die Client-Inseln. */
export function schemaVon<Z>(def: ListenDefinition<Z>): ListenSchema {
  return {
    felder: def.felder.map((f) => ({ schluessel: f.schluessel, typ: f.typ })),
    sortierungen: def.sortierungen.map((s) => ({ schluessel: s.schluessel })),
    fremdeParameter: [...def.fremdeParameter],
    aliase: (def.aliase ?? []).map((a) => ({ von: a.von, nach: a.nach })),
  }
}
