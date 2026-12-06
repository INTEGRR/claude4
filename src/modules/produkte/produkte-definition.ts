/**
 * Produkte (/produkte) als Liste der Filterleiste (Schritt 4,
 * Entscheidungslog 2026-12-06): eine Zeile je Eltern-Artikel
 * (product_templates), gefiltert in der Datenbank VOR limit/offset.
 * Rein: die SQL-Ausdrücke sind Vorlagentexte.
 *
 * Quellen je Feld am Code geprüft (src/app/(erp)/produkte/page.tsx,
 * src/modules/shared/artikel-suche.ts produktPasst):
 * - Grundmenge wie bisher: aktive Produkte; `archiv=1` (Schilder „Aktive /
 *   Archivierte", ein Umschalter der Seite) zeigt nur die archivierten.
 * - Produkt/SKU: „hat eine Variante mit …" — Varianten aller Zustände
 *   (auch archivierte), wie produktPasst die Nummern aller Varianten sucht.
 * - Beschaffung: dieselben Schilder wie die Spalte (Fertigung, Fertigung
 *   ohne Stückliste, Einkauf; mehrere Werte je Zeile).
 * - Preis: list_price wie die Spalte — Betrag, nur mit dem Recht 'kosten'.
 */
import { BESCHAFFUNG, beschaffungWerte, projektPruefen } from '../lager/bestand-definition.ts'
import type { SqlListe } from '../listen/sql.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOderOhne = (roh: string) => {
  const w = roh.trim().toLowerCase()
  return w === '-' || UUID.test(w) ? w : null
}

export const PRODUKTE: SqlListe = {
  id: 'produkte',
  titel: 'Produkte',
  suchHinweis: 'Suchen: Produkt, Shop-Projekt, Artikelnummer oder Barcode einer Variante …',
  // archiv gehört den Schildern „Aktive / Archivierte", seite/pro der Seitenleiste.
  fremdeParameter: ['seite', 'pro', 'archiv'],
  von: (t) => t`product_templates pt
    join uoms u on u.id = pt.uom_id
    left join product_categories pc on pc.id = pt.category_id`,
  // Wie bisher: ohne archiv=1 die aktiven, mit archiv=1 nur die archivierten.
  basis: (t, k) => (k.umschalter?.archiv === '1' ? t`not pt.active` : t`pt.active`),
  idSpalte: (t) => t`pt.id`,
  // Unverändert: nach Name.
  standardOrdnung: (t) => t`pt.name`,
  suchtext: (t) => t`concat_ws(' ', pt.name, pt.projekt, (select string_agg(concat_ws(' ', x.sku, x.barcode, x.display_name), ' ')
    from product_variants x where x.template_id = pt.id))`,
  felder: [
    {
      schluessel: 'produkt',
      label: 'Produkt',
      typ: 'produkt',
      standard: true,
      hinweis: 'Haken am Artikel = dieses Produkt; eine Variante = das Produkt, das sie hat.',
      positionen: (t) => t`select x.id as variante, x.template_id as artikel from product_variants x where x.template_id = pt.id`,
    },
    {
      schluessel: 'sku',
      label: 'SKU',
      typ: 'text',
      standard: true,
      jePosition: true,
      beispiel: 'z. B. KC-',
      hinweis: 'Hat eine Variante mit dieser Artikelnummer; „ist leer" = eine Variante ohne Nummer.',
      positionWerte: (t) => t`select x.sku as wert from product_variants x where x.template_id = pt.id`,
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
      hinweis: 'Shop-Projekt wie in der Spalte; „ohne" = keins.',
      pruefe: projektPruefen,
      ausdruck: (t) => t`pt.projekt`,
    },
    {
      schluessel: 'beschaffung',
      label: 'Beschaffung',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Die Schilder der Spalte; „ohne" = keine Route.',
      optionen: BESCHAFFUNG,
      werte: beschaffungWerte,
    },
    {
      schluessel: 'name',
      label: 'Name',
      typ: 'text',
      hinweis: 'Name des Produkts.',
      spalten: [(t) => t`pt.name`],
    },
    {
      schluessel: 'verkaufbar',
      label: 'Verkaufbar',
      typ: 'janein',
      hinweis: 'In Verkaufsaufträgen auswählbar.',
      bedingung: (t) => t`pt.can_be_sold`,
    },
    {
      schluessel: 'einkaufbar',
      label: 'Einkaufbar',
      typ: 'janein',
      hinweis: 'In Bestellungen auswählbar.',
      bedingung: (t) => t`pt.can_be_purchased`,
    },
    {
      schluessel: 'mto',
      label: 'Auf Bestellung gefertigt',
      typ: 'janein',
      hinweis: 'Route „Auf Bestellung (MTO)".',
      bedingung: (t) => t`pt.route_mto`,
    },
    {
      schluessel: 'art',
      label: 'Produktart',
      typ: 'auswahl',
      hinweis: 'Lagerprodukt oder Dienstleistung.',
      optionen: [
        { wert: 'goods', label: 'Lagerprodukt' },
        { wert: 'service', label: 'Dienstleistung' },
      ],
      ausdruck: (t) => t`pt.type::text`,
    },
    {
      schluessel: 'gewicht',
      label: 'Artikelgewicht',
      typ: 'gewicht',
      hinweis: 'Gewicht des Produkts in Gramm (Eingabe g oder kg).',
      ausdruck: (t) => t`pt.weight_g`,
    },
    {
      schluessel: 'varianten',
      label: 'Varianten',
      typ: 'zahl',
      hinweis: 'Zahl der Varianten wie die Spalte (aktive; im Archiv alle).',
      // Wie die Spalte: im Archiv zählen auch archivierte Varianten — dort sind alle archiviert.
      ausdruck: (t) => t`(select count(*) from product_variants x where x.template_id = pt.id and (x.active or not pt.active))`,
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
    {
      schluessel: 'auflage',
      label: 'Nummerierte Auflage',
      typ: 'janein',
      hinweis: 'Das Produkt hängt an einer nummerierten Auflage.',
      bedingung: (t) => t`pt.auflage_id is not null`,
    },
    {
      schluessel: 'preis',
      label: 'Preis',
      typ: 'zahl',
      recht: 'kosten',
      hinweis: 'Verkaufspreis in € wie die Spalte.',
      ausdruck: (t) => t`pt.list_price`,
    },
  ],
  sortierungen: [
    { schluessel: 'name', label: 'Name', ausdruck: (t) => t`lower(pt.name)` },
    { schluessel: 'shop_projekt', label: 'Shop-Projekt', ausdruck: (t) => t`lower(pt.projekt)` },
    {
      schluessel: 'varianten',
      label: 'Varianten',
      ausdruck: (t) => t`(select count(*) from product_variants x where x.template_id = pt.id and (x.active or not pt.active))`,
    },
    { schluessel: 'preis', label: 'Preis', recht: 'kosten', ausdruck: (t) => t`pt.list_price` },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Alle Produkte (aktive oder archivierte je nach Schild).' },
    { name: 'Fertigung', abfrage: 'beschaffung=fertigung,fertigung_ohne', titel: 'Produkte mit Route Fertigen.' },
    { name: 'Einkauf', abfrage: 'beschaffung=einkauf', titel: 'Produkte mit Route Einkaufen.' },
    { name: 'Ohne Shop-Projekt', abfrage: 'shop_projekt=-', titel: 'Produkte, die noch keinem Shop-Projekt angehören.' },
    { name: 'Verkaufbar', abfrage: 'verkaufbar=ja', titel: 'Nur verkaufbare Produkte.' },
  ],
}
