/**
 * Fertigungsaufträge (/fertigung) als Liste der Filterleiste (Schritt 3,
 * Entscheidungslog 2026-12-06): gefiltert in der Datenbank (SQL-Baustein
 * src/modules/listen/sql.ts), VOR limit/offset — die Liste blättert über
 * alle Aufträge. Rein: die SQL-Ausdrücke sind Vorlagentexte, der Tag kommt
 * herein.
 *
 * Quellen je Feld am Code geprüft (src/app/(erp)/fertigung/page.tsx, bulk.tsx):
 * - Status: mo.state, nur gelesen; Texte aus LABELS.mo (format.ts).
 * - Material: dieselbe Bedingung wie die Spalte „n fehlt" (Bedarfsbewegung
 *   offen und nicht voll reserviert); erledigte/stornierte zeigen „—".
 * - Startbar: genau der alte Filter `material=bereit` (bestätigt, nichts
 *   fehlt). Der Bulk-Haken schließt zusätzlich im Shop angehaltene aus —
 *   dafür gibt es das Feld „Im Shop angehalten".
 * - Überfällig: Termin vor dem heutigen deutschen Kalendertag, nicht
 *   erledigt/storniert (früher `status=ueberfaellig`).
 * - Lieferland: Formel des Labels über den Verkaufsauftrag; ohne Auftrag „ohne".
 * Bewusst KEINE Betragsfelder (Herstellkosten: Werker-Sicht ohne 'kosten').
 */
import { LABELS } from '../shared/format.ts'
import { landAusEingabe } from '../versand/dhl-codes.ts'
import { lieferlandSql } from '../versand/lieferland-sql.ts'
import type { SqlListe } from '../listen/sql.ts'
import type { SqlTag } from '../listen/sql.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const nurUuids = (w: string) => w.split(',').every((t) => UUID.test(t.trim()))

/** Offene, nicht voll reservierte Bedarfsbewegungen — die Spalte „Material". */
const fehlend = <F>(t: SqlTag<F>) => t`(select count(*) from stock_moves m
  where m.production_id = mo.id and m.state not in ('done','cancel') and m.reserved_qty < m.qty)`

export const MO_STATUS = Object.entries(LABELS.mo).map(([wert, label]) => ({ wert, label }))

export const FERTIGUNG_AUFTRAEGE: SqlListe = {
  id: 'fertigung-auftraege',
  titel: 'Fertigungsaufträge',
  suchHinweis: 'Suchen: Nummer, Auftrag, Shop-Nummer, Kunde, Artikel, SKU …',
  // seite/pro gehören der Seitenleiste darunter.
  fremdeParameter: ['seite', 'pro'],
  aliase: [
    {
      von: 'status',
      nach: 'ueberfaellig',
      wenn: (w) => w.trim().toLowerCase() === 'ueberfaellig',
      umschreiben: () => 'ja',
      grund: 'Bis 2026-12-06 war „Überfällig" ein Schild unter den Status (status=ueberfaellig) — es ist kein Belegstatus.',
    },
    {
      von: 'material',
      nach: 'startbar',
      wenn: (w) => w.trim().toLowerCase() === 'bereit',
      umschreiben: () => 'ja',
      grund: 'Bis 2026-12-06 hieß der Haken „nur startbare" (material=bereit).',
    },
    {
      von: 'produkt',
      nach: 'produkt',
      wenn: (w) => !/(^|,)\s*[tv]:/i.test(w) && nurUuids(w),
      umschreiben: (w) => w.split(',').map((t) => `v:${t.trim()}`).join(','),
      grund: 'Bis 2026-12-06 nahm /fertigung?produkt= genau eine Varianten-ID (Artikelseite, Auswahl).',
    },
    {
      von: 'auftrag',
      nach: 'verkauf',
      wenn: (w) => UUID.test(w.trim()),
      grund: 'Querverweise aus dem Verkauf (/fertigung?auftrag=<ID>) meinen den Verkaufsauftrag als Beleg.',
    },
  ],
  von: (t) => t`manufacturing_orders mo
    join product_variants pv on pv.id = mo.variant_id
    join product_templates pt on pt.id = pv.template_id
    left join sales_orders so on so.id = mo.sales_order_id
    left join partners kp on kp.id = so.partner_id
    left join users ma on ma.id = mo.user_id`,
  idSpalte: (t) => t`mo.id`,
  // Unverändert: In Bearbeitung → Bestätigt → Entwurf → Rest, dann Termin, Nummer.
  standardOrdnung: (t) => t`case mo.state when 'progress' then 0 when 'confirmed' then 1 when 'draft' then 2 else 3 end,
    mo.scheduled_date, mo.number`,
  suchtext: (t) => t`concat_ws(' ', mo.number, so.number, so.shopify_order_name, kp.name, so.ship_name, so.ship_company,
    pt.name, pv.display_name, pv.sku, pv.barcode)`,
  felder: [
    {
      schluessel: 'produkt',
      label: 'Produkt',
      typ: 'produkt',
      standard: true,
      hinweis: 'Das gefertigte Erzeugnis. Haken am Artikel = alle Varianten (auch künftige); aufklappen für einzelne.',
      // Eine Variante je Auftrag — „nur Gewähltes" hieße dasselbe, deshalb kein Zusatzhaken.
      positionen: (t) => t`select mo.variant_id as variante, pv.template_id as artikel`,
    },
    {
      schluessel: 'status',
      label: 'Status',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Belegstatus des Fertigungsauftrags.',
      optionen: MO_STATUS,
      ausdruck: (t) => t`mo.state::text`,
    },
    {
      schluessel: 'termin',
      label: 'Termin',
      typ: 'datum',
      standard: true,
      hinweis: 'Geplanter Termin, Tage nach deutscher Zeit.',
      ausdruck: (t) => t`mo.scheduled_date`,
    },
    {
      schluessel: 'material',
      label: 'Material',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Wie die Spalte: vollständig reserviert oder es fehlt etwas; erledigte und stornierte zeigen „—".',
      optionen: [
        { wert: 'vollstaendig', label: 'vollständig' },
        { wert: 'fehlt', label: 'fehlt' },
        { wert: '-', label: '— (erledigt/storniert)' },
      ],
      ausdruck: (t) => t`case when mo.state in ('done','cancel') then null
        when ${fehlend(t)} > 0 then 'fehlt' else 'vollstaendig' end`,
    },
    {
      schluessel: 'auftrag',
      label: 'Auftrag',
      typ: 'text',
      standard: true,
      ohneRaute: true,
      beispiel: 'z. B. S00811 oder 1234',
      hinweis: 'Auftragsnummer oder Shop-Nummer; „#" ist egal. „ist leer" = ohne Verkaufsauftrag.',
      spalten: [(t) => t`so.number`, (t) => t`so.shopify_order_name`],
    },
    {
      schluessel: 'ueberfaellig',
      label: 'Überfällig',
      typ: 'janein',
      hinweis: 'Termin vor heute (deutsche Zeit), nicht erledigt oder storniert.',
      bedingung: (t) => t`mo.scheduled_date < (((now() at time zone 'Europe/Berlin')::date)::timestamp at time zone 'Europe/Berlin')
        and mo.state not in ('done', 'cancel')`,
    },
    {
      schluessel: 'startbar',
      label: 'Startbar',
      typ: 'janein',
      hinweis: 'Bestätigt und Material vollständig reserviert (früher „nur startbare"). Angehaltene zählen mit — anhaken lassen sie sich nicht.',
      bedingung: (t) => t`mo.state = 'confirmed' and ${fehlend(t)} = 0`,
    },
    {
      schluessel: 'kunde',
      label: 'Kunde/Empfänger',
      typ: 'text',
      hinweis: 'Kunde des Verkaufsauftrags, Empfänger oder Firma der Lieferadresse.',
      spalten: [(t) => t`kp.name`, (t) => t`so.ship_name`, (t) => t`so.ship_company`],
    },
    {
      schluessel: 'land',
      label: 'Lieferland',
      typ: 'auswahl',
      hinweis: 'Land der Lieferadresse wie auf dem Label; „ohne" = ohne Verkaufsauftrag.',
      pruefe: (roh) => (roh.trim() === '-' ? '-' : landAusEingabe(roh)),
      ausdruck: (t) => t`case when so.id is not null then ${lieferlandSql(t, t`so.ship_country_code`, t`kp.country_code`)} end`,
    },
    {
      schluessel: 'dringend',
      label: 'Dringend',
      typ: 'janein',
      hinweis: 'Der Auftrag ist als dringend markiert.',
      bedingung: (t) => t`mo.priority = '1'`,
    },
    {
      schluessel: 'verantwortlich',
      label: 'Verantwortlich',
      typ: 'auswahl',
      hinweis: 'Wer am Auftrag als verantwortlich eingetragen ist; „ohne" = niemand.',
      pruefe: (roh) => {
        const w = roh.trim().toLowerCase()
        return w === '-' || UUID.test(w) ? w : null
      },
      wertLabel: () => 'Benutzer',
      ausdruck: (t) => t`mo.user_id::text`,
      beschriftung: (t) => t`ma.name`,
    },
    {
      schluessel: 'sku',
      label: 'SKU',
      typ: 'text',
      beispiel: 'z. B. KB-N75-',
      hinweis: 'SKU des gefertigten Erzeugnisses.',
      spalten: [(t) => t`pv.sku`],
    },
    {
      schluessel: 'angehalten',
      label: 'Im Shop angehalten',
      typ: 'janein',
      hinweis: 'Der Verkaufsauftrag ist in Shopify angehalten — gebaut wird nicht.',
      bedingung: (t) => t`coalesce(so.shopify_halt, false) and so.state <> 'cancel'`,
    },
    {
      schluessel: 'menge',
      label: 'Menge',
      typ: 'zahl',
      hinweis: 'Geplante Menge des Auftrags.',
      ausdruck: (t) => t`mo.qty_to_produce`,
    },
    {
      schluessel: 'bestelldatum',
      label: 'Bestelldatum',
      typ: 'datum',
      hinweis: 'Bestelldatum des Verkaufsauftrags (deutsche Zeit); ohne Auftrag kein Treffer.',
      ausdruck: (t) => t`so.order_date`,
    },
    {
      schluessel: 'verkauf',
      label: 'Verkaufsauftrag',
      typ: 'auswahl',
      hinweis: 'Ein bestimmter Verkaufsauftrag — so verlinkt der Verkauf „Fertigung zum Auftrag".',
      pruefe: (roh) => {
        const w = roh.trim().toLowerCase()
        return w === '-' || UUID.test(w) ? w : null
      },
      wertLabel: () => 'Auftrag (nicht gefunden)',
      ausdruck: (t) => t`mo.sales_order_id::text`,
      beschriftung: (t) => t`concat_ws(' · ', so.number, so.shopify_order_name)`,
    },
    {
      schluessel: 'lieferung',
      label: 'Lieferung',
      typ: 'text',
      beispiel: 'z. B. WH/OUT/',
      hinweis: 'Jede Lieferung zum Verkaufsauftrag (die Spalte zeigt die offene oder jüngste).',
      jePosition: true,
      positionWerte: (t) => t`select sp.number as wert from stock_pickings sp
        join operation_types ot on ot.id = sp.operation_type_id and ot.kind = 'delivery'
        where sp.origin_model = 'sales_order' and sp.origin_id = so.id`,
    },
  ],
  sortierungen: [
    { schluessel: 'nummer', label: 'Nummer', ausdruck: (t) => t`mo.number` },
    { schluessel: 'produkt', label: 'Produkt', ausdruck: (t) => t`coalesce(pv.display_name, pt.name)` },
    { schluessel: 'menge', label: 'Menge', ausdruck: (t) => t`mo.qty_to_produce` },
    {
      schluessel: 'status',
      label: 'Status',
      ausdruck: (t) => t`case mo.state when 'progress' then 0 when 'confirmed' then 1 when 'draft' then 2 when 'to_close' then 3 when 'done' then 4 else 5 end`,
    },
    { schluessel: 'material', label: 'Material', ausdruck: (t) => t`case when mo.state in ('done','cancel') then null else ${fehlend(t)} end` },
    { schluessel: 'auftrag', label: 'Auftrag', ausdruck: (t) => t`so.number` },
    { schluessel: 'termin', label: 'Termin', ausdruck: (t) => t`mo.scheduled_date` },
    { schluessel: 'bestelldatum', label: 'Bestelldatum', ausdruck: (t) => t`so.order_date` },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Zeigt alle Fertigungsaufträge ohne Filter.' },
    { name: 'Bestätigt', abfrage: 'status=confirmed', titel: 'Nur bestätigte Aufträge.' },
    { name: 'In Bearbeitung', abfrage: 'status=progress', titel: 'Nur Aufträge in Bearbeitung.' },
    { name: 'Startbar', abfrage: 'startbar=ja', titel: 'Bestätigt und Material vollständig — bereit für Zettel und Start.' },
    { name: 'Material fehlt', abfrage: 'status=confirmed,draft&material=fehlt', titel: 'Entwurf oder bestätigt, aber Material fehlt noch.' },
    { name: 'Überfällig', abfrage: 'ueberfaellig=ja', titel: 'Termin vor heute, noch nicht erledigt.' },
    { name: 'Erledigt', abfrage: 'status=done', titel: 'Nur erledigte Aufträge.' },
  ],
}
