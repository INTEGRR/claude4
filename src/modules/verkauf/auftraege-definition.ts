/**
 * Verkaufsaufträge (/verkauf) als Liste der Filterleiste (Schritt 4,
 * Entscheidungslog 2026-12-06): gefiltert in der Datenbank (SQL-Baustein
 * src/modules/listen/sql.ts) VOR limit/offset. Rein: die SQL-Ausdrücke sind
 * Vorlagentexte, der Tag kommt herein.
 *
 * Quellen je Feld am Code geprüft (src/app/(erp)/verkauf/page.tsx, Migrationen):
 * - Status: so.state (sale_state draft|sent|sale|cancel), nur gelesen; Texte
 *   LABELS.sale. Alter Link `status=draft` = genau „Angebot" (ohne „gesendet").
 * - Lieferstatus: so.delivery_status (pending|started|partial|full), LABELS.delivery.
 * - Herkunft: so.source (order_source manual|shopify — nicht 'manuell').
 * - Produkt/SKU/Shop-Projekt: über die Produktpositionen (sales_order_lines,
 *   display_type is null); Dienstleistungen (pt.type = 'service') zählen
 *   nicht — „nur Gewähltes" scheitert sonst an einer Gravur-Position.
 * - Positionen: verschiedene Varianten der Produktpositionen (bestellt).
 * - Fertigung offen: wie die Spalte (Fertigungsaufträge nicht erledigt/storniert).
 * - Summe: brutto aus sales_order_total(so.id) wie die Spalte — nur mit dem
 *   Recht 'kosten' (src/modules/listen/rechte.ts); als Unterabfrage nur dann
 *   je Zeile gerechnet, wenn nach ihr gefiltert oder sortiert wird.
 * - Lieferland: dieselbe Formel wie das Label (lieferlandSql).
 */
import { LABELS } from '../shared/format.ts'
import { landAusEingabe } from '../versand/dhl-codes.ts'
import { lieferlandSql } from '../versand/lieferland-sql.ts'
import type { SqlListe, SqlTag } from '../listen/sql.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOderOhne = (roh: string) => {
  const w = roh.trim().toLowerCase()
  return w === '-' || UUID.test(w) ? w : null
}

/** Produktpositionen des Auftrags (ohne Dienstleistungen) — Variante und Artikel. */
const produktZeilen = <F>(t: SqlTag<F>) => t`from sales_order_lines l
  join product_variants lpv on lpv.id = l.variant_id
  join product_templates lpt on lpt.id = lpv.template_id
  where l.order_id = so.id and l.display_type is null and lpt.type <> 'service'`

const optionen = (labels: Record<string, string>) => Object.entries(labels).map(([wert, label]) => ({ wert, label }))

export const VERKAUF_AUFTRAEGE: SqlListe = {
  id: 'verkauf-auftraege',
  titel: 'Verkaufsaufträge',
  suchHinweis: 'Suchen: Nummer, Shop-Nummer, Kunde, Empfänger, E-Mail, Kundenreferenz …',
  fremdeParameter: ['seite', 'pro'],
  von: (t) => t`sales_orders so join partners p on p.id = so.partner_id`,
  idSpalte: (t) => t`so.id`,
  // Unverändert: neueste zuerst, dann Nummer absteigend.
  standardOrdnung: (t) => t`so.order_date desc, so.number desc`,
  suchtext: (t) => t`concat_ws(' ', so.number, so.shopify_order_name, p.name, so.ship_name, so.ship_company,
    so.ship_email, p.email, so.client_order_ref)`,
  felder: [
    {
      schluessel: 'kunde',
      label: 'Kunde',
      typ: 'text',
      standard: true,
      hinweis: 'Name des Kunden (Partner des Auftrags).',
      spalten: [(t) => t`p.name`],
    },
    {
      schluessel: 'status',
      label: 'Status',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Belegstatus des Auftrags.',
      optionen: optionen(LABELS.sale),
      ausdruck: (t) => t`so.state::text`,
    },
    {
      schluessel: 'lieferstatus',
      label: 'Lieferstatus',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Wie weit der Auftrag geliefert ist (die Spalte „Lieferung").',
      optionen: optionen(LABELS.delivery),
      ausdruck: (t) => t`so.delivery_status::text`,
    },
    {
      schluessel: 'bestelldatum',
      label: 'Bestelldatum',
      typ: 'datum',
      standard: true,
      hinweis: 'Bestelldatum des Auftrags, Tage nach deutscher Zeit.',
      ausdruck: (t) => t`so.order_date`,
    },
    {
      schluessel: 'produkt',
      label: 'Produkt',
      typ: 'produkt',
      standard: true,
      nurText: 'nur Aufträge, die ausschließlich Gewähltes enthalten',
      hinweis: 'Bestellte Produkte (Positionen, ohne Dienstleistungen). Haken am Artikel = alle Varianten.',
      positionen: (t) => t`select lpv.id as variante, lpv.template_id as artikel ${produktZeilen(t)}`,
    },
    {
      schluessel: 'land',
      label: 'Lieferland',
      typ: 'auswahl',
      hinweis: 'Land der Lieferadresse wie auf dem Label (sonst Land des Kunden).',
      pruefe: (roh) => landAusEingabe(roh),
      ausdruck: (t) => lieferlandSql(t, t`so.ship_country_code`, t`p.country_code`),
    },
    {
      schluessel: 'herkunft',
      label: 'Herkunft',
      typ: 'auswahl',
      hinweis: 'Kanal des Auftrags: aus Shopify eingelesen oder in KRNL erfasst.',
      optionen: [
        { wert: 'shopify', label: 'Shopify' },
        { wert: 'manual', label: 'Manuell' },
      ],
      ausdruck: (t) => t`so.source::text`,
    },
    {
      schluessel: 'shop_projekt',
      label: 'Shop-Projekt',
      typ: 'auswahl',
      hinweis: 'Shop-Projekt eines bestellten Produkts; „ohne" = kein Produkt mit Shop-Projekt.',
      pruefe: (roh) => roh.trim().slice(0, 100) || null,
      werte: (t) => t`select distinct lpt.projekt as wert, lpt.projekt as label ${produktZeilen(t)} and lpt.projekt is not null`,
    },
    {
      schluessel: 'positionen',
      label: 'Positionen',
      typ: 'zahl',
      hinweis: 'Zahl der verschiedenen bestellten Varianten (1 = Einzelposition).',
      ausdruck: (t) => t`(select count(distinct l.variant_id) ${produktZeilen(t)})`,
    },
    {
      schluessel: 'auftrag',
      label: 'Auftrag',
      typ: 'text',
      ohneRaute: true,
      beispiel: 'z. B. S00811 oder 1234',
      hinweis: 'Auftragsnummer oder Shop-Nummer; „#" ist egal.',
      spalten: [(t) => t`so.number`, (t) => t`so.shopify_order_name`],
    },
    {
      schluessel: 'tag',
      label: 'Tag',
      typ: 'auswahl',
      hinweis: 'Tags am Auftrag; „ohne" = kein Tag.',
      pruefe: uuidOderOhne,
      wertLabel: () => 'Tag (nicht gefunden)',
      werte: (t) => t`select tg.id::text as wert, tg.name as label
        from sales_order_tag_links tl join tags tg on tg.id = tl.tag_id where tl.order_id = so.id`,
    },
    {
      schluessel: 'sku',
      label: 'SKU',
      typ: 'text',
      jePosition: true,
      beispiel: 'z. B. KC-',
      hinweis: 'SKU einer bestellten Variante; „ist leer" = eine Position ohne SKU.',
      positionWerte: (t) => t`select lpv.sku as wert ${produktZeilen(t)}`,
    },
    {
      schluessel: 'fertigung',
      label: 'Fertigung offen',
      typ: 'janein',
      hinweis: 'Es gibt einen Fertigungsauftrag zum Auftrag, der nicht erledigt oder storniert ist.',
      bedingung: (t) => t`exists (select 1 from manufacturing_orders mo
        where mo.sales_order_id = so.id and mo.state not in ('done', 'cancel'))`,
    },
    {
      schluessel: 'angehalten',
      label: 'Im Shop angehalten',
      typ: 'janein',
      hinweis: 'Das Fulfillment ist in Shopify angehalten (nicht bei stornierten).',
      bedingung: (t) => t`coalesce(so.shopify_halt, false) and so.state <> 'cancel'`,
    },
    {
      schluessel: 'gesperrt',
      label: 'Gesperrt',
      typ: 'janein',
      hinweis: 'Der Auftrag ist gesperrt (nach Bestätigung nicht mehr änderbar).',
      bedingung: (t) => t`so.locked`,
    },
    {
      schluessel: 'muster',
      label: 'Muster oder Leihgabe',
      typ: 'janein',
      hinweis: 'Der Auftrag geht ohne Berechnung raus (kostenfreies Muster oder Leihgabe).',
      bedingung: (t) => t`so.ohne_berechnung is not null`,
    },
    {
      schluessel: 'summe',
      label: 'Summe',
      typ: 'zahl',
      recht: 'kosten',
      hinweis: 'Bruttosumme der Positionen in € wie die Spalte (ohne Versandkosten).',
      ausdruck: (t) => t`(select tot.gross from sales_order_total(so.id) tot)`,
    },
  ],
  sortierungen: [
    { schluessel: 'nummer', label: 'Nummer', ausdruck: (t) => t`so.number` },
    { schluessel: 'kunde', label: 'Kunde', ausdruck: (t) => t`lower(p.name)` },
    { schluessel: 'bestelldatum', label: 'Datum', ausdruck: (t) => t`so.order_date` },
    {
      schluessel: 'status',
      label: 'Status',
      ausdruck: (t) => t`case so.state when 'draft' then 0 when 'sent' then 1 when 'sale' then 2 else 3 end`,
    },
    {
      schluessel: 'lieferstatus',
      label: 'Lieferung',
      ausdruck: (t) => t`case so.delivery_status when 'pending' then 0 when 'started' then 1 when 'partial' then 2 else 3 end`,
    },
    { schluessel: 'summe', label: 'Summe', recht: 'kosten', ausdruck: (t) => t`(select tot.gross from sales_order_total(so.id) tot)` },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Zeigt alle Aufträge und Angebote ohne Filter.' },
    { name: 'Angebote', abfrage: 'status=draft', titel: 'Nur Angebote (wie das bisherige Schild, ohne „gesendet").' },
    { name: 'Aufträge', abfrage: 'status=sale', titel: 'Nur bestätigte Verkaufsaufträge.' },
    { name: 'Storniert', abfrage: 'status=cancel', titel: 'Nur stornierte Aufträge.' },
    {
      name: 'Offen zu liefern',
      abfrage: 'status=sale&lieferstatus=partial,pending,started',
      titel: 'Bestätigte Aufträge, die noch nicht vollständig geliefert sind.',
    },
    { name: 'Heute eingegangen', abfrage: 'bestelldatum=heute', titel: 'Aufträge mit Bestelldatum heute (deutsche Zeit).' },
  ],
}
