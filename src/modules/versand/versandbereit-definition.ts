/**
 * Versandbereit als Liste der Filterleiste (Entscheidungslog 2026-12-06):
 * Felder, Sortierungen und Ansichten. Rein — die Zeilen
 * ({@link VersandbereitEintrag}) baut src/modules/versand/versandbereit-eintraege.ts
 * aus den geladenen Lieferungen; ausgewertet wird im Speicher, weil der
 * Regelvorschlag (Versandmethode, Versandgewicht, Kartonage) erst in
 * TypeScript entsteht.
 *
 * Bewusst KEINE Betragsfelder (Werker-Sicht). Quellen je Feld am Code geprüft:
 * - Versandmethode: wirksames DHL-Produkt = Regelvorschlag, sonst die
 *   Länder-Rückfallebene mit {@link lieferland} (wie das Label).
 * - Versandgewicht: was die Spalte zeigt (versandgewichtG des Vorschlags =
 *   Ware + Leergewicht der Kartonage, sonst das Warengewicht der Sicht).
 * - Lieferland/Versandzone: {@link lieferland} (Auftragsland, sonst
 *   Partnerland, sonst DE; Alpha-3 → Alpha-2) und zoneForCountry.
 * - Positionen: verschiedene Varianten der Lieferung (wie Kommissionieren).
 */
import type { ListenDefinition } from '../listen/typen.ts'
import { landAusEingabe } from './dhl-codes.ts'
import { DHL_PRODUKTE, ZONEN, dhlProduktKurz } from './dhl-produkte.ts'
import type { Zone } from './regeln-logik'

export interface VersandbereitPosition {
  variante: string
  artikel: string
  artikelName: string
  /** Merkmale der Variante, z. B. „Layout: ISO-DE" — leer bei Artikeln ohne Varianten. */
  varianteName: string
  sku: string | null
  menge: number
}

export type KommissionierStand = 'offen' | 'teilweise' | 'kommissioniert'

export interface VersandbereitEintrag {
  id: string
  lieferung: string
  auftrag: string | null
  shopNummer: string | null
  kunde: string | null
  empfaenger: string | null
  firma: string | null
  plz: string | null
  ort: string | null
  /** Lieferland als Alpha-2 (Formel wie das Label). */
  land: string
  zone: Zone
  /** Wirksames DHL-Produkt (Regel, sonst Rückfallebene). */
  methode: string
  versandgewichtG: number
  positionen: VersandbereitPosition[]
  stueck: number
  label: boolean
  kommissionierung: KommissionierStand
  kartonage: { id: string; name: string } | null
  dringend: boolean
  termin: string | null
}

const KOMMI: readonly { wert: KommissionierStand; label: string }[] = [
  { wert: 'offen', label: 'offen' },
  { wert: 'teilweise', label: 'teilweise' },
  { wert: 'kommissioniert', label: 'kommissioniert' },
]

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const IST_PRODUKTCODE = new Set(DHL_PRODUKTE.map((p) => p.code))

/** Position als Text für Spalte und Suche: „2 × Artikel (Merkmal) · SKU". */
export function positionText(p: VersandbereitPosition): string {
  const name = p.varianteName ? `${p.artikelName} (${p.varianteName})` : p.artikelName
  return `${p.menge !== 1 ? `${p.menge.toLocaleString('de-DE')} × ` : ''}${name}${p.sku ? ` · ${p.sku}` : ''}`
}

export const VERSANDBEREIT: ListenDefinition<VersandbereitEintrag> = {
  id: 'versand-bereit',
  titel: 'Versandbereit',
  suchHinweis: 'Suchen: Nummer, Kunde, Ort, Artikel, SKU …',
  // seite/pro und die Suche sq gehören der Karte „Sendungen" auf derselben Seite.
  fremdeParameter: ['seite', 'pro', 'sq'],
  aliase: [
    {
      von: 'produkt',
      nach: 'methode',
      // Alt-Adresse produkt=V53WPAK (DHL-Produkt) — Artikelwerte tragen t:/v:.
      wenn: (wert) => !/(^|,)\s*[tv]:/i.test(wert) && wert.split(',').every((w) => IST_PRODUKTCODE.has(w.trim().toUpperCase()) || !w.trim()),
      grund: 'Bis 2026-12-06 hieß der Filter „Produkt (laut Regel)" und meinte das DHL-Produkt.',
    },
  ],
  felder: [
    {
      schluessel: 'produkt',
      label: 'Produkt',
      typ: 'produkt',
      standard: true,
      hinweis: 'Haken am Artikel = alle Varianten (auch künftige); aufklappen für einzelne Varianten.',
      nurText: 'nur Lieferungen, die ausschließlich Gewähltes enthalten',
      positionen: (z) => z.positionen.map((p) => ({ variante: p.variante, artikel: p.artikel })),
    },
    {
      schluessel: 'methode',
      label: 'Versandmethode',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Das DHL-Produkt, das aufs Label käme: laut Versandregel, sonst nach Lieferland.',
      optionen: DHL_PRODUKTE.map((p) => ({ wert: p.code, label: `${p.code} · ${dhlProduktKurz(p.code)}` })),
      pruefe: (roh) => {
        const c = roh.trim().toUpperCase()
        return IST_PRODUKTCODE.has(c) ? c : null
      },
      wert: (z) => z.methode,
    },
    {
      schluessel: 'gewicht',
      label: 'Versandgewicht',
      typ: 'gewicht',
      standard: true,
      hinweis: 'Wie in der Spalte: Ware plus Leergewicht der vorgeschlagenen Kartonage.',
      wert: (z) => z.versandgewichtG,
    },
    {
      schluessel: 'sku',
      label: 'SKU',
      typ: 'text',
      standard: true,
      jePosition: true,
      beispiel: 'z. B. KC-',
      hinweis: 'Je Position: mindestens eine passt; „enthält nicht" = keine Position passt.',
      werte: (z) => z.positionen.map((p) => p.sku),
    },
    {
      schluessel: 'land',
      label: 'Lieferland',
      typ: 'auswahl',
      standard: true,
      hinweis: 'Land der Lieferadresse wie auf dem Label (sonst Land des Kunden).',
      pruefe: landAusEingabe,
      wert: (z) => z.land,
    },
    {
      schluessel: 'zone',
      label: 'Versandzone',
      typ: 'auswahl',
      hinweis: 'Zone des Lieferlands — Welt heißt: Zolldokument nötig.',
      optionen: ZONEN.map((z) => ({ wert: z.wert, label: z.label })),
      wert: (z) => z.zone,
    },
    {
      schluessel: 'einzel',
      label: 'Einzelposition',
      typ: 'janein',
      hinweis: 'Genau ein Artikel (eine Variante) in der Lieferung — die Menge darf größer als 1 sein.',
      wert: (z) => z.positionen.length === 1,
    },
    {
      schluessel: 'positionen',
      label: 'Positionen',
      typ: 'zahl',
      hinweis: 'Zahl verschiedener Artikel (Varianten) in der Lieferung.',
      wert: (z) => z.positionen.length,
    },
    {
      schluessel: 'stueck',
      label: 'Stück',
      typ: 'zahl',
      hinweis: 'Summe der Mengen aller Positionen.',
      wert: (z) => z.stueck,
    },
    {
      schluessel: 'kunde',
      label: 'Kunde/Empfänger',
      typ: 'text',
      hinweis: 'Kundenname, Empfänger oder Firma der Lieferadresse.',
      werte: (z) => [z.kunde, z.empfaenger, z.firma],
    },
    {
      schluessel: 'lieferung',
      label: 'Lieferung',
      typ: 'text',
      beispiel: 'z. B. WH/OUT/',
      werte: (z) => [z.lieferung],
    },
    {
      schluessel: 'auftrag',
      label: 'Auftrag',
      typ: 'text',
      ohneRaute: true,
      hinweis: 'Auftragsnummer oder Shop-Nummer; „#" ist egal.',
      werte: (z) => [z.auftrag, z.shopNummer],
    },
    {
      schluessel: 'label',
      label: 'Label vorhanden',
      typ: 'janein',
      hinweis: 'Ja = Label erstellt, noch nicht ausgebucht.',
      wert: (z) => z.label,
    },
    {
      schluessel: 'kommissionierung',
      label: 'Kommissionier-Stand',
      typ: 'auswahl',
      hinweis: 'Offen, teilweise gesammelt oder kommissioniert (am Packtisch).',
      optionen: KOMMI,
      wert: (z) => z.kommissionierung,
    },
    {
      schluessel: 'kartonage',
      label: 'Kartonage',
      typ: 'auswahl',
      hinweis: 'Die vorgeschlagene Verpackung; „ohne" = keine passende gefunden.',
      pruefe: (roh) => {
        const w = roh.trim().toLowerCase()
        return w === '-' || UUID.test(w) ? w : null
      },
      beschriftung: (z) => z.kartonage?.name ?? 'ohne',
      wert: (z) => z.kartonage?.id ?? null,
    },
    {
      schluessel: 'dringend',
      label: 'Dringend',
      typ: 'janein',
      hinweis: 'Die Lieferung ist als dringend markiert.',
      wert: (z) => z.dringend,
    },
  ],
  sortierungen: [
    { schluessel: 'termin', label: 'Termin', wert: (z) => z.termin },
    { schluessel: 'lieferung', label: 'Lieferung', wert: (z) => z.lieferung },
    { schluessel: 'auftrag', label: 'Auftrag', wert: (z) => z.shopNummer ?? z.auftrag },
    { schluessel: 'kunde', label: 'Kunde', wert: (z) => z.kunde ?? z.empfaenger },
    { schluessel: 'positionen', label: 'Positionen', wert: (z) => z.positionen.length },
    { schluessel: 'ziel', label: 'Ziel', wert: (z) => `${z.land} ${z.plz ?? ''}` },
    { schluessel: 'gewicht', label: 'Versandgewicht', wert: (z) => z.versandgewichtG },
    { schluessel: 'methode', label: 'Versandmethode', wert: (z) => z.methode },
  ],
  ansichten: [
    { name: 'Alle', abfrage: '', titel: 'Zeigt alle versandbereiten Lieferungen ohne Filter.' },
    { name: 'Einzelpositionen', abfrage: 'einzel=ja', titel: 'Nur Lieferungen mit genau einem Artikel.' },
    { name: 'Kleinpaket', abfrage: 'methode=V62KP,V66WPI', titel: 'Nur Lieferungen, die als Kleinpaket rausgehen.' },
    { name: 'Welt (zollpflichtig)', abfrage: 'zone=world', titel: 'Nur Lieferungen in Drittländer — mit Zolldokument.' },
    { name: 'Am Packtisch', abfrage: 'label=nein&kommissionierung=kommissioniert', titel: 'Kommissioniert, noch ohne Label.' },
  ],
  suchtext: (z) =>
    [
      z.lieferung,
      z.auftrag,
      z.shopNummer,
      z.kunde,
      z.empfaenger,
      z.firma,
      z.plz,
      z.ort,
      z.land,
      z.methode,
      dhlProduktKurz(z.methode),
      ...z.positionen.flatMap((p) => [p.artikelName, p.varianteName, p.sku]),
    ]
      .filter(Boolean)
      .join(' '),
}
