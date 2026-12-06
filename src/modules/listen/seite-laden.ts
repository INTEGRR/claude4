import 'server-only'
import { fremdeAus, leseAdresse, schreibeAdresse } from './adresse'
import { bedingungen, type SqlKontext, type SqlListe } from './sql'
import { type SqlLeser, type SqlZaehlung, ZEITLIMIT_TEXT, istZeitlimit, listenLesen, sqlTag, sqlZaehlung } from './sql-laden'
import { schemaVon } from './typen'
import type { FilterZustand } from './zustand'

/**
 * Filterleiste, Schritt 4 (Entscheidungslog 2026-12-06): das Laden einer
 * Listenseite in der Datenbank — einmal für alle Listen, die nach dem
 * Muster von /fertigung angeschlossen sind:
 * - Adresse lesen (Unsinn wird Hinweis), Zähler je Haken und Produktbaum,
 *   Zeilen der Seite und Treffer — alles in EINER Nur-Lese-Transaktion mit
 *   Zeitlimit 5 s ({@link listenLesen}); reißt eine Abfrage das Limit, zeigt
 *   die Seite die Leiste mit einer freundlichen Meldung statt eines Fehlers.
 * - Blättern behält Filter und Sortierung (Seitenleiste mit allen
 *   Parametern); eine Filteränderung beginnt auf Seite 1 (`fremde` ohne
 *   `seite`), die Seitengröße bleibt.
 * Die Definition kommt schon auf die Rechte des Betrachters zugeschnitten
 * herein (fuerRechte, ./rechte.ts).
 */
export interface LeisteSeite<Z> {
  zustand: FilterZustand
  zaehlung: SqlZaehlung
  rows: Z[]
  treffer: number
  ignoriert: string[]
  /** Parameter, die eine Filteränderung mitnimmt (Umschalter, Seitengröße — ohne `seite`). */
  fremde: [string, string][]
  /** Kanonische Adresse samt Seite — Schlüssel für Auswahl/Sitzungsablage. */
  schluessel: string
  /** Das Zeitlimit wurde gerissen: Meldung statt Zeilen. */
  zeitlimit: boolean
}

/** Treffer unter allen Filtern (für eine Seite hinter dem Ende, dort liefert `count(*) over ()` nichts). */
export async function sqlTreffer(def: SqlListe, zustand: FilterZustand, kontext: SqlKontext, db: SqlLeser): Promise<number> {
  const t = sqlTag
  const [{ n }] = await db<{ n: number }[]>`
    select count(*)::int as n from ${def.von(t)} where ${bedingungen(t, def, zustand, { kontext })}`
  return Number(n)
}

export async function leisteLaden<Z extends { gesamt?: number | string }>(
  def: SqlListe,
  params: Record<string, string | string[] | undefined>,
  seite: { limit: number; offset: number },
  zeilen: (db: SqlLeser, zustand: FilterZustand) => Promise<Z[]>,
  kontext: SqlKontext = {},
): Promise<LeisteSeite<Z>> {
  const gelesen = leseAdresse(def, params)
  const schema = schemaVon(def)
  const alleFremden = fremdeAus(schema, params)
  const fremde = alleFremden.filter(([k]) => k !== 'seite')
  try {
    return await listenLesen(async (db) => {
      const zaehlung = await sqlZaehlung(def, gelesen.zustand, kontext, db)
      const zustand = zaehlung.zustand
      const rows = await zeilen(db, zustand)
      const treffer =
        rows.length === 0 ? (seite.offset > 0 ? await sqlTreffer(def, zustand, kontext, db) : 0) : Number(rows[0].gesamt ?? rows.length)
      return {
        zustand,
        zaehlung,
        rows,
        treffer,
        ignoriert: [...gelesen.ignoriert, ...zaehlung.ignoriert],
        fremde,
        schluessel: schreibeAdresse(schema, zustand, alleFremden),
        zeitlimit: false,
      }
    })
  } catch (fehler) {
    if (!istZeitlimit(fehler)) throw fehler
    const zustand = gelesen.zustand
    return {
      zustand,
      zaehlung: { optionen: {}, artikel: new Map(), varianten: new Map(), gesamt: 0, baum: [], zustand, ignoriert: [] },
      rows: [],
      treffer: 0,
      ignoriert: [...gelesen.ignoriert, ZEITLIMIT_TEXT],
      fremde,
      schluessel: schreibeAdresse(schema, zustand, alleFremden),
      zeitlimit: true,
    }
  }
}
