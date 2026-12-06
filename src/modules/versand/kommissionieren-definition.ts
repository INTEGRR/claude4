/**
 * Sammelvorrat (/kommissionieren) als Liste der Filterleiste (Schritt 3,
 * Entscheidungslog 2026-12-06): gefiltert in der Datenbank (SQL-Baustein
 * src/modules/listen/sql.ts) VOR der Grenze von 200 Zeilen — an
 * Release-Tagen fehlen sonst Treffer. „Nächste Bestellung" zieht aus der
 * gefilterten Menge (src/modules/versand/kommissionieren.ts).
 *
 * Grundmenge wie sammelVorrat: shipping_ready ohne „Adresse klären" (0158).
 * Feldschlüssel wie bei Versandbereit, wo die Bedeutung dieselbe ist
 * (produkt, sku, einzel, positionen, stueck, kommissionierung, land, kunde,
 * lieferung, auftrag, dringend) — ein Filter lässt sich von /versand
 * herübertragen. Positionen = verschiedene Varianten (wie gesammelt wird).
 * Bewusst KEINE Betragsfelder (Werker-Sicht).
 */
import type { SqlListe, SqlTag } from '../listen/sql.ts'
import { landAusEingabe } from './dhl-codes.ts'
import { SPERRE_MINUTEN } from './kommissionier-logik.ts'
import { lieferlandSql } from './lieferland-sql.ts'

/** Positionen der Lieferung (nicht stornierte Bewegungen). */
const bewegungen = <F>(t: SqlTag<F>) => t`stock_moves m where m.picking_id = p.id and m.state <> 'cancel'`

/** Wer gerade sammelt — nur solange die Sperre frisch ist (wie sammelVorrat). */
const sammler = <F>(t: SqlTag<F>) =>
  t`case when p.kommissionierung_seit > now() - make_interval(mins => ${SPERRE_MINUTEN}) then p.kommissionierung_von end`

export const KOMMISSIONIEREN: SqlListe = {
  id: 'kommissionieren',
  titel: 'Kommissionieren',
  suchHinweis: 'Suchen: Lieferung, Auftrag, Kunde, Artikel, SKU …',
  fremdeParameter: [],
  von: (t) => t`shipping_ready r
    join stock_pickings p on p.id = r.picking_id
    left join sales_orders so on so.id = r.sales_order_id
    left join partners part on part.id = p.partner_id`,
  // Adresse klären (0158): angehaltene Aufträge werden nicht gesammelt.
  basis: (t) => t`not exists (select 1 from sales_orders sx
    where sx.id = p.origin_id and p.origin_model = 'sales_order'
      and sx.adresse_mangel is not null and sx.adresse_freigabe_at is null)`,
  idSpalte: (t) => t`p.id`,
  // Unverändert: bereits kommissionierte hinten, Priorität, Termin, Nummer.
  standardOrdnung: (t) => t`(p.kommissioniert_am is not null), p.priority desc, r.scheduled_date nulls last, r.picking_number`,
  suchtext: (t) => t`concat_ws(' ', r.picking_number, r.sales_order_number, r.shopify_order_name, r.customer_name,
    so.ship_name, so.ship_company, so.ship_zip, so.ship_city,
    (select string_agg(concat_ws(' ', pt.name, pv.display_name, pv.sku), ' ')
       from stock_moves m join product_variants pv on pv.id = m.variant_id join product_templates pt on pt.id = pv.template_id
      where m.picking_id = p.id and m.state <> 'cancel'))`,
  felder: [
    {
      schluessel: 'produkt',
      label: 'Produkt',
      typ: 'produkt',
      standard: true,
      hinweis: 'Haken am Artikel = alle Varianten (auch künftige); aufklappen für einzelne Varianten.',
      nurText: 'nur Lieferungen, die ausschließlich Gewähltes enthalten',
      positionen: (t) => t`select m.variant_id as variante, pv.template_id as artikel
        from stock_moves m join product_variants pv on pv.id = m.variant_id
        where m.picking_id = p.id and m.state <> 'cancel'`,
    },
    {
      schluessel: 'sku',
      label: 'SKU',
      typ: 'text',
      standard: true,
      jePosition: true,
      beispiel: 'z. B. KC-',
      hinweis: 'Je Position: mindestens eine passt; „enthält nicht" = keine Position passt.',
      positionWerte: (t) => t`select pv.sku as wert from stock_moves m join product_variants pv on pv.id = m.variant_id
        where m.picking_id = p.id and m.state <> 'cancel'`,
    },
    {
      schluessel: 'einzel',
      label: 'Einzelposition',
      typ: 'janein',
      standard: true,
      hinweis: 'Genau ein Artikel (eine Variante) in der Lieferung — die Menge darf größer als 1 sein.',
      bedingung: (t) => t`(select count(distinct m.variant_id) from ${bewegungen(t)}) = 1`,
    },
    {
      schluessel: 'dringend',
      label: 'Dringend',
      typ: 'janein',
      standard: true,
      hinweis: 'Die Lieferung ist als dringend markiert (Marke „Priorität").',
      bedingung: (t) => t`p.priority = '1'`,
    },
    {
      schluessel: 'sammler',
      label: 'Sammler',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Wer die Lieferung gerade sammelt (Sperre jünger als 30 Minuten); „niemand" = frei.',
      optionen: [
        { wert: 'ich', label: 'ich' },
        { wert: '-', label: 'niemand' },
      ],
      pruefe: (roh) => {
        const w = roh.trim()
        if (w === '-' || w.toLowerCase() === 'ich') return w.toLowerCase()
        return w.length > 0 && w.length <= 100 ? w : null
      },
      imKontext: (w, k) => (w === 'ich' ? (k.benutzer ?? '') : w),
      ausdruck: sammler,
    },
    {
      schluessel: 'positionen',
      label: 'Positionen',
      typ: 'zahl',
      hinweis: 'Zahl verschiedener Artikel (Varianten) in der Lieferung.',
      ausdruck: (t) => t`(select count(distinct m.variant_id) from ${bewegungen(t)})`,
    },
    {
      schluessel: 'stueck',
      label: 'Stück',
      typ: 'zahl',
      hinweis: 'Summe der Mengen aller Positionen.',
      ausdruck: (t) => t`(select coalesce(sum(m.qty), 0) from ${bewegungen(t)})`,
    },
    {
      schluessel: 'kommissionierung',
      label: 'Kommissionier-Stand',
      typ: 'auswahl',
      hinweis: 'Offen, teilweise gesammelt oder kommissioniert (wartet am Packtisch).',
      optionen: [
        { wert: 'offen', label: 'offen' },
        { wert: 'teilweise', label: 'teilweise' },
        { wert: 'kommissioniert', label: 'kommissioniert' },
      ],
      ausdruck: (t) => t`case when p.kommissioniert_am is not null then 'kommissioniert'
        when (select coalesce(sum(m.qty_kommissioniert), 0) from ${bewegungen(t)}) > 0 then 'teilweise'
        else 'offen' end`,
    },
    {
      schluessel: 'land',
      label: 'Lieferland',
      typ: 'auswahl',
      hinweis: 'Land der Lieferadresse wie auf dem Label (sonst Land des Kunden).',
      pruefe: landAusEingabe,
      ausdruck: (t) => lieferlandSql(t, t`so.ship_country_code`, t`part.country_code`),
    },
    {
      schluessel: 'kunde',
      label: 'Kunde/Empfänger',
      typ: 'text',
      hinweis: 'Kundenname, Empfänger oder Firma der Lieferadresse.',
      spalten: [(t) => t`r.customer_name`, (t) => t`so.ship_name`, (t) => t`so.ship_company`],
    },
    {
      schluessel: 'lieferung',
      label: 'Lieferung',
      typ: 'text',
      beispiel: 'z. B. WH/OUT/',
      spalten: [(t) => t`r.picking_number`],
    },
    {
      schluessel: 'auftrag',
      label: 'Auftrag',
      typ: 'text',
      ohneRaute: true,
      hinweis: 'Auftragsnummer oder Shop-Nummer; „#" ist egal.',
      spalten: [(t) => t`r.sales_order_number`, (t) => t`r.shopify_order_name`],
    },
    {
      schluessel: 'zettel',
      label: 'Packzettel gedruckt',
      typ: 'janein',
      hinweis: 'Ja = der Packzettel ist gedruckt (Papierweg).',
      bedingung: (t) => t`p.packzettel_gedruckt_am is not null`,
    },
    {
      schluessel: 'termin',
      label: 'Termin',
      typ: 'datum',
      hinweis: 'Geplantes Datum der Lieferung, Tage nach deutscher Zeit.',
      ausdruck: (t) => t`r.scheduled_date`,
    },
  ],
  sortierungen: [
    { schluessel: 'termin', label: 'Termin', ausdruck: (t) => t`r.scheduled_date` },
    { schluessel: 'lieferung', label: 'Lieferung', ausdruck: (t) => t`r.picking_number` },
    { schluessel: 'auftrag', label: 'Auftrag', ausdruck: (t) => t`coalesce(r.shopify_order_name, r.sales_order_number)` },
    { schluessel: 'kunde', label: 'Kunde', ausdruck: (t) => t`r.customer_name` },
    { schluessel: 'positionen', label: 'Positionen', ausdruck: (t) => t`(select count(distinct m.variant_id) from ${bewegungen(t)})` },
    { schluessel: 'stueck', label: 'Stück', ausdruck: (t) => t`(select coalesce(sum(m.qty), 0) from ${bewegungen(t)})` },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Zeigt den ganzen Sammelvorrat ohne Filter.' },
    { name: 'Meine', abfrage: 'sammler=ich', titel: 'Was ich gerade sammle.' },
    { name: 'Einzelpositionen', abfrage: 'einzel=ja&kommissionierung=offen', titel: 'Offene Lieferungen mit genau einem Artikel — eine Welle.' },
    { name: 'Dringend', abfrage: 'dringend=ja', titel: 'Nur dringende Lieferungen.' },
    { name: 'Papierweg offen', abfrage: 'kommissionierung=offen&zettel=nein', titel: 'Offen und noch ohne gedruckten Packzettel.' },
  ],
}
