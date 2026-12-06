/**
 * Kontakte (/kontakte) als Liste der Filterleiste (Schritt 4,
 * Entscheidungslog 2026-12-06): gefiltert in der Datenbank VOR
 * limit/offset. Rein: die SQL-Ausdrücke sind Vorlagentexte.
 *
 * Quellen je Feld am Code geprüft (src/app/(erp)/kontakte/page.tsx,
 * kontakte/[id]/page.tsx, Tabelle partners):
 * - Grundmenge (Betreiber 2026-12-06, nur mit Schalter ein): aktive
 *   Kontakte OHNE Unterkontakte (parent_id gesetzt — Liefer-/
 *   Rechnungsadressen, Ansprechpartner). Die alte Gesamtmenge bleibt über
 *   den Umschalter „Alle inkl. Adressen" (`adressen=1`) erreichbar.
 * - Rolle: is_customer/is_vendor — ein Kontakt kann beides sein (mehrere
 *   Werte je Zeile). Alter Link `art=kunden|lieferanten` → Rolle.
 * - Kontaktart: partner_type (contact|invoice|delivery|other), Texte wie
 *   auf der Kontaktseite.
 * - Land: country_code (Pflichtfeld), Alpha-3 → Alpha-2 wie beim Label.
 * Weggelassen: die Spalte „Belege" als Feld (zwei Zählungen je Zeile über
 * Aufträge und Bestellungen — teuer). Keine Betragsfelder.
 */
import { landAusEingabe } from '../versand/dhl-codes.ts'
import { lieferlandSql } from '../versand/lieferland-sql.ts'
import type { SqlListe } from '../listen/sql.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const uuidOderOhne = (roh: string) => {
  const w = roh.trim().toLowerCase()
  return w === '-' || UUID.test(w) ? w : null
}

/** Texte wie auf der Kontaktseite (TYPE_LABEL in kontakte/[id]/page.tsx). */
export const KONTAKTARTEN = [
  { wert: 'contact', label: 'Kontakt' },
  { wert: 'invoice', label: 'Rechnungsadresse' },
  { wert: 'delivery', label: 'Lieferadresse' },
  { wert: 'other', label: 'Sonstige' },
]

const ART_ALT: Record<string, string> = { kunden: 'kunde', lieferanten: 'lieferant' }

export const KONTAKTE: SqlListe = {
  id: 'kontakte',
  titel: 'Kontakte',
  suchHinweis: 'Suchen: Name, E-Mail, Ort, PLZ, Telefon, Referenz, USt-ID …',
  // adressen gehört dem Umschalter „Alle inkl. Adressen", seite/pro der Seitenleiste.
  fremdeParameter: ['seite', 'pro', 'adressen'],
  aliase: [
    {
      von: 'art',
      nach: 'rolle',
      wenn: (w) => Object.hasOwn(ART_ALT, w.trim().toLowerCase()),
      umschreiben: (w) => ART_ALT[w.trim().toLowerCase()],
      grund: 'Bis 2026-12-06 filterten die Schilder „Kunden"/„Lieferanten" mit art=kunden bzw. art=lieferanten.',
    },
  ],
  von: (t) => t`partners p left join partners eltern on eltern.id = p.parent_id`,
  // Ohne adressen=1 keine Unterkontakte; mit adressen=1 die alte Gesamtmenge (alle aktiven).
  basis: (t, k) => (k.umschalter?.adressen === '1' ? t`p.active` : t`p.active and p.parent_id is null`),
  idSpalte: (t) => t`p.id`,
  // Unverändert: nach Name.
  standardOrdnung: (t) => t`p.name`,
  suchtext: (t) => t`concat_ws(' ', p.name, p.email, p.city, p.zip, p.phone, p.mobile, p.ref, p.vat, eltern.name)`,
  felder: [
    {
      schluessel: 'rolle',
      label: 'Rolle',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Kunde, Lieferant oder beides; „ohne" = weder noch.',
      optionen: [
        { wert: 'kunde', label: 'Kunde' },
        { wert: 'lieferant', label: 'Lieferant' },
      ],
      werte: (t) => t`select x.wert, null::text as label from (
          select 'kunde' as wert where p.is_customer
          union all
          select 'lieferant' where p.is_vendor
        ) x`,
    },
    {
      schluessel: 'land',
      label: 'Land',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Land der Adresse des Kontakts.',
      pruefe: (roh) => landAusEingabe(roh),
      ausdruck: (t) => lieferlandSql(t, t`p.country_code`, t`null::text`),
    },
    {
      schluessel: 'ort',
      label: 'Ort',
      typ: 'text',
      standard: true,
      hinweis: 'Ort der Adresse.',
      spalten: [(t) => t`p.city`],
    },
    {
      schluessel: 'tag',
      label: 'Tag',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Tags am Kontakt; „ohne" = kein Tag.',
      pruefe: uuidOderOhne,
      wertLabel: () => 'Tag (nicht gefunden)',
      werte: (t) => t`select tg.id::text as wert, tg.name as label
        from partner_tag_links tl join tags tg on tg.id = tl.tag_id where tl.partner_id = p.id`,
    },
    {
      schluessel: 'firma',
      label: 'Firma',
      typ: 'janein',
      hinweis: 'Als Firma angelegt (sonst Person).',
      bedingung: (t) => t`p.is_company`,
    },
    {
      schluessel: 'kontaktart',
      label: 'Kontaktart',
      typ: 'auswahl',
      hinweis: 'Art des Kontakts; Liefer- und Rechnungsadressen nur mit „Alle inkl. Adressen".',
      optionen: KONTAKTARTEN,
      ausdruck: (t) => t`p.partner_type`,
    },
    {
      schluessel: 'shopify',
      label: 'Shopify-Kunde',
      typ: 'janein',
      hinweis: 'Mit einem Kunden in Shopify verknüpft.',
      bedingung: (t) => t`p.shopify_customer_id is not null`,
    },
    {
      schluessel: 'email',
      label: 'E-Mail',
      typ: 'text',
      beispiel: 'z. B. @firma.de',
      hinweis: 'E-Mail-Adresse; „ist nicht leer" = E-Mail vorhanden.',
      spalten: [(t) => t`p.email`],
    },
    {
      schluessel: 'plz',
      label: 'PLZ',
      typ: 'text',
      beispiel: 'z. B. 10',
      hinweis: 'Postleitzahl der Adresse.',
      spalten: [(t) => t`p.zip`],
    },
    {
      schluessel: 'gehoert_zu',
      label: 'Gehört zu',
      typ: 'text',
      hinweis: 'Name des übergeordneten Kontakts (bei Adressen und Ansprechpartnern).',
      spalten: [(t) => t`eltern.name`],
    },
    {
      schluessel: 'angelegt',
      label: 'Angelegt',
      typ: 'datum',
      hinweis: 'Wann der Kontakt angelegt wurde (deutsche Zeit).',
      ausdruck: (t) => t`p.created_at`,
    },
  ],
  sortierungen: [
    { schluessel: 'name', label: 'Name', ausdruck: (t) => t`lower(p.name)` },
    { schluessel: 'email', label: 'E-Mail', ausdruck: (t) => t`lower(p.email)` },
    { schluessel: 'ort', label: 'Ort', ausdruck: (t) => t`lower(p.city)` },
    { schluessel: 'angelegt', label: 'Angelegt', ausdruck: (t) => t`p.created_at` },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Alle Kontakte ohne Filter (ohne oder mit Adressen je nach Schild).' },
    { name: 'Kunden', abfrage: 'rolle=kunde', titel: 'Nur Kunden (wie das bisherige Schild).' },
    { name: 'Lieferanten', abfrage: 'rolle=lieferant', titel: 'Nur Lieferanten (wie das bisherige Schild).' },
    { name: 'Firmen', abfrage: 'firma=ja', titel: 'Nur als Firma angelegte Kontakte.' },
    { name: 'Shopify-Kunden', abfrage: 'shopify=ja', titel: 'Kontakte mit Verknüpfung zu einem Shopify-Kunden.' },
  ],
}
