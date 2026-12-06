/**
 * Transfers (/lager) als Liste der Filterleiste (Schritt 4,
 * Entscheidungslog 2026-12-06): gefiltert in der Datenbank (SQL-Baustein
 * src/modules/listen/sql.ts) VOR limit/offset. Rein: die SQL-Ausdrücke sind
 * Vorlagentexte, der Tag kommt herein.
 *
 * Quellen je Feld am Code geprüft (src/app/(erp)/lager/page.tsx, Migrationen):
 * - Grundmenge: wie bisher nur offene (nicht erledigt/storniert); `offen=0`
 *   (ein Umschalter der Seite, kein Feld) zeigt alle Zustände — genau die
 *   alte Bedeutung (`offen` ≠ '0' heißt „nur offene").
 * - Art: operation_types.kind (picking_kind receipt|delivery|internal|repair).
 * - Status: stock_pickings.state (picking_state), nur gelesen; LABELS.picking.
 * - Positionen: wie die Spalte — alle Bewegungen des Transfers (auch stornierte).
 * - Produkt/SKU: über die nicht stornierten Bewegungen.
 * - Verkaufsauftrag: der Quellbeleg, wenn er ein Verkaufsauftrag ist
 *   (`auftrag=<ID>` aus dem Verkauf, Chip „S00811 · #1234" wie in der Fertigung).
 * - Lieferland: nur bei Warenausgängen, Formel des Labels über den Auftrag.
 * - Überfällig: offen und Termin vor dem heutigen deutschen Kalendertag
 *   (sommerzeitsicher; früher `date_trunc('day', now() at time zone …)`
 *   gegen timestamptz, abhängig von der Zeitzone der Sitzung).
 * Keine Betragsfelder.
 */
import { LABELS } from '../shared/format.ts'
import { lieferlandSql } from '../versand/lieferland-sql.ts'
import { landAusEingabe } from '../versand/dhl-codes.ts'
import type { SqlListe, SqlTag } from '../listen/sql.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOderOhne = (roh: string) => {
  const w = roh.trim().toLowerCase()
  return w === '-' || UUID.test(w) ? w : null
}

/** Die Arten wie die Schilder der Seite (Plural) — Werte = operation_types.kind. */
export const TRANSFER_ARTEN = [
  { wert: 'receipt', label: 'Wareneingang' },
  { wert: 'delivery', label: 'Warenausgang' },
  { wert: 'internal', label: 'Interner Transfer' },
  { wert: 'repair', label: 'Reparatur' },
]

/** Nicht stornierte Bewegungen des Transfers mit Variante. */
const bewegungen = <F>(t: SqlTag<F>) => t`from stock_moves bm
  join product_variants bpv on bpv.id = bm.variant_id
  where bm.picking_id = p.id and bm.state <> 'cancel'`

export const LAGER_TRANSFERS: SqlListe = {
  id: 'lager-transfers',
  titel: 'Transfers',
  suchHinweis: 'Suchen: Nummer, Partner, Quellbeleg, Auftrag, Shop-Nummer, Art …',
  // offen gehört dem Umschalter „nur offene / alle Zustände", seite/pro der Seitenleiste.
  fremdeParameter: ['seite', 'pro', 'offen'],
  aliase: [
    {
      von: 'auftrag',
      nach: 'verkauf',
      wenn: (w) => UUID.test(w.trim()),
      grund: 'Querverweise aus dem Verkauf (/lager?auftrag=<ID>, Lieferstatus-Schild) meinen den Verkaufsauftrag als Quellbeleg.',
    },
  ],
  von: (t) => t`stock_pickings p
    join operation_types ot on ot.id = p.operation_type_id
    left join partners part on part.id = p.partner_id
    left join sales_orders so on p.origin_model = 'sales_order' and so.id = p.origin_id
    left join partners kp on kp.id = so.partner_id
    left join users vu on vu.id = p.user_id`,
  // Wie bisher: ohne `offen=0` nur offene Transfers.
  basis: (t, k) => (k.umschalter?.offen === '0' ? t`true` : t`p.state not in ('done', 'cancel')`),
  idSpalte: (t) => t`p.id`,
  // Unverändert: neuester Termin zuerst, dann Nummer absteigend.
  standardOrdnung: (t) => t`p.scheduled_date desc, p.number desc`,
  suchtext: (t) => t`concat_ws(' ', p.number, part.name, p.origin_label, ot.name, so.number, so.shopify_order_name)`,
  felder: [
    {
      schluessel: 'art',
      label: 'Art',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Wareneingang, Warenausgang, interner Transfer oder Reparatur.',
      optionen: TRANSFER_ARTEN,
      ausdruck: (t) => t`ot.kind::text`,
    },
    {
      schluessel: 'status',
      label: 'Status',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Belegstatus des Transfers. Erledigte und stornierte erst mit „Auch erledigte zeigen".',
      optionen: Object.entries(LABELS.picking).map(([wert, label]) => ({ wert, label })),
      ausdruck: (t) => t`p.state::text`,
    },
    {
      schluessel: 'termin',
      label: 'Termin',
      typ: 'datum',
      standard: true,
      hinweis: 'Geplanter Termin, Tage nach deutscher Zeit.',
      ausdruck: (t) => t`p.scheduled_date`,
    },
    {
      schluessel: 'partner',
      label: 'Partner',
      typ: 'text',
      standard: true,
      hinweis: 'Name des Partners am Transfer (Kunde, Lieferant).',
      spalten: [(t) => t`part.name`],
    },
    {
      schluessel: 'produkt',
      label: 'Produkt',
      typ: 'produkt',
      standard: true,
      nurText: 'nur Transfers, die ausschließlich Gewähltes enthalten',
      hinweis: 'Bewegte Produkte (nicht stornierte Positionen). Haken am Artikel = alle Varianten.',
      positionen: (t) => t`select bpv.id as variante, bpv.template_id as artikel ${bewegungen(t)}`,
    },
    {
      schluessel: 'ueberfaellig',
      label: 'Überfällig',
      typ: 'janein',
      hinweis: 'Offen und Termin vor heute (deutsche Zeit).',
      bedingung: (t) => t`p.state not in ('done', 'cancel')
        and p.scheduled_date < (((now() at time zone 'Europe/Berlin')::date)::timestamp at time zone 'Europe/Berlin')`,
    },
    {
      schluessel: 'quelle',
      label: 'Quellbeleg',
      typ: 'text',
      beispiel: 'z. B. S00811 oder P00012',
      hinweis: 'Bezeichnung des Quellbelegs wie in der Spalte (Auftrag, Bestellung, Reparatur …).',
      spalten: [(t) => t`p.origin_label`],
    },
    {
      schluessel: 'verkauf',
      label: 'Verkaufsauftrag',
      typ: 'auswahl',
      hinweis: 'Ein bestimmter Verkaufsauftrag als Quellbeleg — so verlinkt der Verkauf „Transfers zum Auftrag".',
      pruefe: uuidOderOhne,
      wertLabel: () => 'Auftrag (nicht gefunden)',
      ausdruck: (t) => t`case when p.origin_model = 'sales_order' then p.origin_id::text end`,
      beschriftung: (t) => t`concat_ws(' · ', so.number, so.shopify_order_name)`,
    },
    {
      schluessel: 'auftrag',
      label: 'Auftrag',
      typ: 'text',
      ohneRaute: true,
      beispiel: 'z. B. S00811 oder 1234',
      hinweis: 'Auftragsnummer oder Shop-Nummer des Verkaufsauftrags; „#" ist egal.',
      spalten: [(t) => t`so.number`, (t) => t`so.shopify_order_name`],
    },
    {
      schluessel: 'land',
      label: 'Lieferland',
      typ: 'auswahl',
      hinweis: 'Nur Warenausgänge: Land der Lieferadresse wie auf dem Label; „ohne" = keine Lieferung an Kunden.',
      pruefe: (roh) => (roh.trim() === '-' ? '-' : landAusEingabe(roh)),
      ausdruck: (t) => t`case when ot.kind = 'delivery'
        then ${lieferlandSql(t, t`so.ship_country_code`, t`coalesce(kp.country_code, part.country_code)`)} end`,
    },
    {
      schluessel: 'dringend',
      label: 'Dringend',
      typ: 'janein',
      hinweis: 'Der Transfer ist als dringend markiert.',
      bedingung: (t) => t`p.priority = '1'`,
    },
    {
      schluessel: 'positionen',
      label: 'Positionen',
      typ: 'zahl',
      hinweis: 'Zahl der Bewegungen wie in der Spalte „Positionen".',
      ausdruck: (t) => t`(select count(*) from stock_moves m where m.picking_id = p.id)`,
    },
    {
      schluessel: 'sku',
      label: 'SKU',
      typ: 'text',
      jePosition: true,
      beispiel: 'z. B. KC-',
      hinweis: 'SKU einer bewegten Variante; „ist leer" = eine Position ohne SKU.',
      positionWerte: (t) => t`select bpv.sku as wert ${bewegungen(t)}`,
    },
    {
      schluessel: 'verantwortlich',
      label: 'Verantwortlich',
      typ: 'auswahl',
      hinweis: 'Wer am Transfer als verantwortlich eingetragen ist; „ohne" = niemand.',
      pruefe: uuidOderOhne,
      wertLabel: () => 'Benutzer',
      ausdruck: (t) => t`p.user_id::text`,
      beschriftung: (t) => t`vu.name`,
    },
    {
      schluessel: 'erledigt',
      label: 'Erledigt am',
      typ: 'datum',
      hinweis: 'Wann der Transfer gebucht wurde (nur mit „Auch erledigte zeigen").',
      ausdruck: (t) => t`p.date_done`,
    },
  ],
  sortierungen: [
    { schluessel: 'nummer', label: 'Nummer', ausdruck: (t) => t`p.number` },
    { schluessel: 'art', label: 'Art', ausdruck: (t) => t`ot.name` },
    { schluessel: 'partner', label: 'Partner', ausdruck: (t) => t`lower(part.name)` },
    { schluessel: 'quelle', label: 'Quellbeleg', ausdruck: (t) => t`p.origin_label` },
    { schluessel: 'positionen', label: 'Positionen', ausdruck: (t) => t`(select count(*) from stock_moves m where m.picking_id = p.id)` },
    {
      schluessel: 'status',
      label: 'Status',
      ausdruck: (t) => t`case p.state when 'draft' then 0 when 'waiting' then 1 when 'confirmed' then 2 when 'assigned' then 3 when 'done' then 4 else 5 end`,
    },
    { schluessel: 'termin', label: 'Termin', ausdruck: (t) => t`p.scheduled_date` },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Alle Transfers ohne Filter (offen oder alle Zustände je nach Umschalter).' },
    { name: 'Wareneingänge', abfrage: 'art=receipt', titel: 'Nur Wareneingänge.' },
    { name: 'Warenausgänge', abfrage: 'art=delivery', titel: 'Nur Warenausgänge.' },
    { name: 'Interne Transfers', abfrage: 'art=internal', titel: 'Nur interne Umlagerungen.' },
    { name: 'Überfällig', abfrage: 'ueberfaellig=ja', titel: 'Offen und Termin vor heute.' },
    { name: 'Dringend', abfrage: 'dringend=ja', titel: 'Nur als dringend markierte Transfers.' },
  ],
}
