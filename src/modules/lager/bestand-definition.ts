/**
 * Bestand (/lager/bestand) als Liste der Filterleiste (Schritt 4,
 * Entscheidungslog 2026-12-06): eine Variante je Zeile, gefiltert in der
 * Datenbank VOR limit/offset. Rein: die SQL-Ausdrücke sind Vorlagentexte.
 *
 * Quellen je Feld am Code geprüft (src/app/(erp)/lager/bestand/page.tsx,
 * 0003_lager.sql, src/app/(erp)/produkte/page.tsx):
 * - Grundmenge wie bisher: aktive Varianten aktiver Lagerprodukte (goods).
 * - Bestand/Frei/Eingehend/Ausgehend/Prognose: dieselben SQL-Funktionen wie
 *   die Spalten (on_hand_qty, free_to_use, incoming_qty, outgoing_qty,
 *   forecasted_qty). Je Zeile eine Funktion — deshalb als Zahl (nur beim
 *   Filtern/Sortieren gerechnet, einmal je Zeile und Abfrage), nie als Haken.
 * - Unterdeckung: forecasted_qty < 0, genau der alte Filter `filter=unterdeckung`.
 * - Beschaffung: wie die Produktliste — Fertigung (Route Fertigen mit
 *   aktiver Stückliste), Fertigung ohne Stückliste, Einkauf (Route Einkaufen);
 *   ein Produkt kann beides haben (mehrere Werte je Zeile).
 * - Auf Bestellung gefertigt: product_templates.route_mto.
 * Keine Betragsfelder (die Seite zeigt keine Werte).
 */
import type { SqlListe, SqlTag } from '../listen/sql.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOderOhne = (roh: string) => {
  const w = roh.trim().toLowerCase()
  return w === '-' || UUID.test(w) ? w : null
}

/** Beschaffungswege eines Produkts (Alias `pt`) — dieselben Schilder wie /produkte. */
export const BESCHAFFUNG = [
  { wert: 'fertigung', label: 'Fertigung' },
  { wert: 'fertigung_ohne', label: 'Fertigung ohne Stückliste' },
  { wert: 'einkauf', label: 'Einkauf' },
]
export const beschaffungWerte = <F>(t: SqlTag<F>) => t`select x.wert, null::text as label from (
    select case when exists (select 1 from boms bb where bb.template_id = pt.id and bb.active)
                then 'fertigung' else 'fertigung_ohne' end as wert where pt.route_manufacture
    union all
    select 'einkauf' where pt.route_buy
  ) x`

/** Shop-Projekt als Haken: jeder Text bis 100 Zeichen ist ein gültiger Wert. */
export const projektPruefen = (roh: string) => roh.trim().slice(0, 100) || null

export const LAGER_BESTAND: SqlListe = {
  id: 'lager-bestand',
  titel: 'Bestand',
  suchHinweis: 'Suchen: Produkt, Variante, Artikelnummer, Barcode, Shop-Projekt …',
  fremdeParameter: ['seite', 'pro'],
  aliase: [
    {
      von: 'filter',
      nach: 'unterdeckung',
      wenn: (w) => w.trim().toLowerCase() === 'unterdeckung',
      umschreiben: () => 'ja',
      grund: 'Bis 2026-12-06 hieß der Filter „Nur diese anzeigen" filter=unterdeckung.',
    },
  ],
  von: (t) => t`product_variants pv
    join product_templates pt on pt.id = pv.template_id
    join uoms u on u.id = pt.uom_id
    left join product_categories pc on pc.id = pt.category_id`,
  basis: (t) => t`pv.active and pt.active and pt.type = 'goods'`,
  idSpalte: (t) => t`pv.id`,
  // Unverändert: nach dem Anzeigenamen.
  standardOrdnung: (t) => t`coalesce(pv.display_name, pt.name)`,
  suchtext: (t) => t`concat_ws(' ', pt.name, pv.display_name, pv.sku, pv.barcode, pt.projekt)`,
  felder: [
    {
      schluessel: 'produkt',
      label: 'Produkt',
      typ: 'produkt',
      standard: true,
      hinweis: 'Haken am Artikel = alle Varianten; aufklappen für einzelne.',
      positionen: (t) => t`select pv.id as variante, pv.template_id as artikel`,
    },
    {
      schluessel: 'sku',
      label: 'SKU',
      typ: 'text',
      standard: true,
      beispiel: 'z. B. KC-',
      hinweis: 'Artikelnummer der Variante.',
      spalten: [(t) => t`pv.sku`],
    },
    {
      schluessel: 'kategorie',
      label: 'Kategorie',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Produktkategorie; „ohne" = keine Kategorie.',
      pruefe: uuidOderOhne,
      wertLabel: () => 'Kategorie (nicht gefunden)',
      ausdruck: (t) => t`pt.category_id::text`,
      beschriftung: (t) => t`coalesce(pc.full_path, pc.name)`,
    },
    {
      schluessel: 'shop_projekt',
      label: 'Shop-Projekt',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Shop-Projekt des Produkts; „ohne" = keins.',
      pruefe: projektPruefen,
      ausdruck: (t) => t`pt.projekt`,
    },
    {
      schluessel: 'beschaffung',
      label: 'Beschaffung',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Wie das Produkt beschafft wird (Schilder der Produktliste); „ohne" = keine Route.',
      optionen: BESCHAFFUNG,
      werte: beschaffungWerte,
    },
    {
      schluessel: 'frei',
      label: 'Frei',
      typ: 'zahl',
      hinweis: 'Frei verfügbar an internen Orten (Bestand minus reserviert) wie die Spalte.',
      ausdruck: (t) => t`free_to_use(pv.id)`,
    },
    {
      schluessel: 'bestand',
      label: 'Bestand',
      typ: 'zahl',
      hinweis: 'Bestand an internen Orten wie die Spalte.',
      ausdruck: (t) => t`on_hand_qty(pv.id)`,
    },
    {
      schluessel: 'prognose',
      label: 'Prognose',
      typ: 'zahl',
      hinweis: 'Bestand + erwartete Eingänge − geplante Abgänge wie die Spalte.',
      ausdruck: (t) => t`forecasted_qty(pv.id)`,
    },
    {
      schluessel: 'unterdeckung',
      label: 'Unterdeckung',
      typ: 'janein',
      hinweis: 'Prognose unter null (früher „Nur diese anzeigen").',
      bedingung: (t) => t`forecasted_qty(pv.id) < 0`,
    },
    {
      schluessel: 'eingehend',
      label: 'Eingehend',
      typ: 'zahl',
      hinweis: 'Erwartete Zugänge aus offenen Bewegungen wie die Spalte.',
      ausdruck: (t) => t`incoming_qty(pv.id)`,
    },
    {
      schluessel: 'ausgehend',
      label: 'Ausgehend',
      typ: 'zahl',
      hinweis: 'Geplante Abgänge aus offenen Bewegungen wie die Spalte.',
      ausdruck: (t) => t`outgoing_qty(pv.id)`,
    },
    {
      schluessel: 'mto',
      label: 'Auf Bestellung gefertigt',
      typ: 'janein',
      hinweis: 'Route „Auf Bestellung (MTO)": je Auftragsposition ein Fertigungsauftrag.',
      bedingung: (t) => t`pt.route_mto`,
    },
    {
      schluessel: 'gewicht',
      label: 'Artikelgewicht',
      typ: 'gewicht',
      hinweis: 'Gewicht des Produkts in Gramm (Eingabe g oder kg).',
      ausdruck: (t) => t`pt.weight_g`,
    },
    {
      schluessel: 'tag',
      label: 'Tag',
      typ: 'auswahl',
      hinweis: 'Tags am Produkt; „ohne" = kein Tag.',
      pruefe: uuidOderOhne,
      wertLabel: () => 'Tag (nicht gefunden)',
      werte: (t) => t`select tg.id::text as wert, tg.name as label
        from product_tag_links tl join tags tg on tg.id = tl.tag_id where tl.template_id = pt.id`,
    },
  ],
  sortierungen: [
    { schluessel: 'produkt', label: 'Produkt', ausdruck: (t) => t`lower(coalesce(pv.display_name, pt.name))` },
    { schluessel: 'sku', label: 'Artikelnr.', ausdruck: (t) => t`pv.sku` },
    { schluessel: 'bestand', label: 'Bestand', ausdruck: (t) => t`on_hand_qty(pv.id)` },
    { schluessel: 'frei', label: 'Frei', ausdruck: (t) => t`free_to_use(pv.id)` },
    { schluessel: 'prognose', label: 'Prognose', ausdruck: (t) => t`forecasted_qty(pv.id)` },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Alle aktiven Varianten der Lagerprodukte.' },
    { name: 'Unterdeckung', abfrage: 'unterdeckung=ja', titel: 'Varianten, deren Prognose unter null fällt.' },
    { name: 'Fertigung', abfrage: 'beschaffung=fertigung,fertigung_ohne', titel: 'Produkte mit Route Fertigen.' },
    { name: 'Einkauf', abfrage: 'beschaffung=einkauf', titel: 'Produkte mit Route Einkaufen.' },
    { name: 'Nichts frei', abfrage: 'frei.bis=0', titel: 'Varianten ohne frei verfügbaren Bestand.' },
  ],
}
