import Link from 'next/link'
import Form from 'next/form'
import { hrefFuer, leseAdresse, naechsteSortierung, schreibeAdresse } from '@/modules/listen/adresse'
import { optionenFuer, zaehleProdukte } from '@/modules/listen/auswerten'
import { type ProduktNamen, chips as chipsVon } from '@/modules/listen/chips'
import { type ListenBeschreibung, type ListenDefinition, schemaVon } from '@/modules/listen/typen'
import { type FilterZustand, istGefiltert } from '@/modules/listen/zustand'
import { FilterleisteInsel, type InselArtikel, type InselOption } from './filterleiste-insel'

/**
 * Filterleiste (Entscheidungslog 2026-12-06, docs/module/filterleiste.md):
 * eingebaute Ansichten als Schilder, Schnellsuche, Chips je aktivem Feld
 * (Client-Insel) und die Ergebniszeile „37 von 89 · Filter zurücksetzen".
 * Die Server-Hülle besteht aus Links und einem GET-Formular — die Adresse
 * ist der Zustand; die Liste darunter rechnet die Seite mit derselben
 * Definition.
 */

/** Produktbaum-Eintrag, wie ihn die Seite lädt (ohne Zähler). */
export interface BaumArtikel {
  id: string
  name: string
  variantenAktiv: number
  varianten: { id: string; name: string; sku: string | null; aktiv: boolean }[]
}

/**
 * Zähler einer Liste, die in der Datenbank filtert (src/modules/listen/sql.ts):
 * Haken je Feld mit Anzahl, Zeilen je Artikel/Variante, Gesamtzahl ohne Filter.
 */
export interface FilterZaehlung {
  optionen: Record<string, InselOption[]>
  artikel: ReadonlyMap<string, number>
  varianten: ReadonlyMap<string, number>
  gesamt: number
}

export function Filterleiste<Z>({
  definition,
  pfad,
  zeilen,
  zaehlung,
  treffer,
  zustand,
  fremde,
  ignoriert,
  produktBaum = [],
  einheit = ['Eintrag', 'Einträge'],
}: {
  /** Eine Liste im Speicher (mit `zeilen`) oder in der Datenbank (mit `zaehlung`). */
  definition: ListenBeschreibung
  pfad: string
  /** Im Speicher: alle geladenen Zeilen — Zähler rechnen über sie. */
  zeilen?: readonly Z[]
  /** In der Datenbank: die fertigen Zähler. */
  zaehlung?: FilterZaehlung
  /** Zahl der Treffer unter allen Filtern. */
  treffer: number
  zustand: FilterZustand
  /** Parameter, die jede Filteränderung unverändert mitnimmt. */
  fremde: [string, string][]
  ignoriert: string[]
  produktBaum?: BaumArtikel[]
  einheit?: [string, string]
}) {
  const schema = schemaVon(definition)
  const abfrage = schreibeAdresse(schema, zustand)
  const ohneSort = schreibeAdresse(schema, { ...zustand, sort: null })
  const imSpeicher = zaehlung ? null : (definition as ListenDefinition<Z>)
  const alle = zeilen ?? []

  // Haken je Feld mit Anzahl unter allen übrigen Filtern.
  const optionen: Record<string, InselOption[]> = {}
  const wertLabels = new Map<string, Map<string, string>>()
  for (const f of definition.felder) {
    if (f.typ !== 'auswahl') continue
    const liste = imSpeicher
      ? optionenFuer(imSpeicher, alle, zustand, f.schluessel).map(({ wert, label, anzahl }) => ({ wert, label, anzahl }))
      : (zaehlung?.optionen[f.schluessel] ?? [])
    optionen[f.schluessel] = liste
    wertLabels.set(f.schluessel, new Map(liste.map((o) => [o.wert, o.label])))
  }

  // Produktbaum mit Zählern; Namen für den Chip.
  const produktFeld = definition.felder.find((f) => f.typ === 'produkt')
  const zahlen = zaehlung
    ? { artikel: zaehlung.artikel, varianten: zaehlung.varianten }
    : produktFeld && imSpeicher
      ? zaehleProdukte(imSpeicher, alle, zustand, produktFeld.schluessel)
      : { artikel: new Map<string, number>(), varianten: new Map<string, number>() }
  const gesamt = zaehlung ? zaehlung.gesamt : alle.length
  const baum: InselArtikel[] = produktBaum
    .map((a) => ({
      ...a,
      anzahl: zahlen.artikel.get(a.id) ?? 0,
      varianten: a.varianten.map((v) => ({ ...v, anzahl: zahlen.varianten.get(v.id) ?? 0 })),
    }))
    .sort((a, b) => b.anzahl - a.anzahl || a.name.localeCompare(b.name, 'de'))
  const namen: ProduktNamen = {
    artikel: new Map(produktBaum.map((a) => [a.id, { name: a.name, varianten: a.variantenAktiv }])),
    varianten: new Map(produktBaum.flatMap((a) => a.varianten.map((v) => [v.id, { name: v.name, artikel: a.id }] as const))),
  }
  const chips = chipsVon(definition, zustand, namen, wertLabels)

  // Die Suche schickt alle übrigen Parameter als versteckte Felder mit.
  const ohneSuche = new URLSearchParams(schreibeAdresse(schema, { ...zustand, q: '' }, fremde))
  const gefiltert = istGefiltert(zustand)
  const zuruecksetzen = hrefFuer(pfad, schema, { q: '', filter: {}, sort: zustand.sort }, fremde)

  return (
    <div className="filterleiste">
      <nav className="fl-ansichten" aria-label="Ansichten">
        {definition.ansichten.map((a) => {
          const an = a.abfrage === ohneSort
          // Die Ansicht ersetzt Filter und Suche; Sortierung und fremde Parameter bleiben.
          const ziel = { ...leseAdresse(definition, a.abfrage).zustand, sort: zustand.sort }
          return (
            <Link
              key={a.name}
              className="btn small"
              href={hrefFuer(pfad, schema, ziel, fremde)}
              aria-current={an ? 'true' : undefined}
              title={a.titel}
              scroll={false}
            >
              {a.name}
            </Link>
          )
        })}
      </nav>

      <Form action={pfad} className="fl-suche" scroll={false}>
        <input
          type="search"
          name="q"
          defaultValue={zustand.q}
          placeholder={definition.suchHinweis}
          aria-label="Schnellsuche in allen Spalten"
          maxLength={200}
        />
        {[...ohneSuche.entries()].map(([k, v]) => (
          <input key={`${k}=${v}`} type="hidden" name={k} value={v} />
        ))}
        <button type="submit" title="Sucht in allen Textspalten — jedes Wort muss vorkommen.">
          Suchen
        </button>
      </Form>

      <FilterleisteInsel
        pfad={pfad}
        schema={schema}
        zustand={zustand}
        fremde={fremde}
        felder={definition.felder.map((f) => ({
          schluessel: f.schluessel,
          label: f.label,
          typ: f.typ,
          standard: !!f.standard,
          hinweis: f.hinweis,
          beispiel: f.typ === 'text' ? f.beispiel : undefined,
          nurText: f.typ === 'produkt' ? f.nurText : undefined,
        }))}
        chips={chips}
        optionen={optionen}
        produktBaum={baum}
        abfrage={abfrage}
      />

      {ignoriert.length > 0 && (
        <div className="notice warn fl-ignoriert" role="status">
          {ignoriert.map((t) => (
            <div key={t}>{t}</div>
          ))}
        </div>
      )}

      <div className="fl-ergebnis small" role="status">
        <span>
          <b>{treffer.toLocaleString('de-DE')}</b> von {gesamt.toLocaleString('de-DE')}{' '}
          {gesamt === 1 ? einheit[0] : einheit[1]}
        </span>
        {(gefiltert || zustand.q) && (
          <>
            {' · '}
            <Link href={zuruecksetzen} scroll={false} title="Hebt alle Filter und die Suche auf.">
              Filter zurücksetzen
            </Link>
          </>
        )}
      </div>
    </div>
  )
}

/** Sortierbarer Spaltenkopf: Klick auf-, nochmal absteigend, dritter Klick zurück zur Standardreihenfolge. */
export function SortKopf({
  definition,
  pfad,
  zustand,
  fremde,
  schluessel,
  children,
}: {
  definition: ListenBeschreibung
  pfad: string
  zustand: FilterZustand
  fremde: [string, string][]
  schluessel: string
  children: React.ReactNode
}) {
  const s = zustand.sort
  const an = s?.schluessel === schluessel
  const pfeil = an ? (s?.absteigend ? ' ↓' : ' ↑') : ''
  return (
    <Link
      className="fl-sort"
      href={hrefFuer(pfad, schemaVon(definition), naechsteSortierung(zustand, schluessel), fremde)}
      scroll={false}
      title="Sortiert nach dieser Spalte — nochmal klicken kehrt die Richtung um."
    >
      {children}
      {pfeil && <span aria-hidden>{pfeil}</span>}
    </Link>
  )
}

/** Sortierung am Handy (dort fehlen die Spaltenköpfe): Schilder je Sortierung. */
export function SortWahl({
  definition,
  pfad,
  zustand,
  fremde,
}: {
  definition: ListenBeschreibung
  pfad: string
  zustand: FilterZustand
  fremde: [string, string][]
}) {
  return (
    <nav className="fl-sortwahl small" aria-label="Sortieren">
      <span className="muted">Sortieren:</span>
      {definition.sortierungen.map((x) => (
        <SortKopf key={x.schluessel} definition={definition} pfad={pfad} zustand={zustand} fremde={fremde} schluessel={x.schluessel}>
          {x.label}
        </SortKopf>
      ))}
    </nav>
  )
}
