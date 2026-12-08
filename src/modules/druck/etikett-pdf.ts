import { createElement as h, type ReactElement } from 'react'
import { Document, Page, Path, Svg, Text, View, renderToBuffer } from '@react-pdf/renderer'
import { date, qty } from '../shared/format.ts'
import { kundenVorname } from '../shared/vorname.ts'
import {
  type ArtikeletikettLayout,
  type CodeMasse,
  type EtikettFormat,
  type FertigungsetikettLayout,
  type Strichcode,
  ZEILENHOEHE,
  type ZettelKachel,
  artikelCode,
  artikeletikettLayout,
  balkenPfad,
  codeMasse,
  fertigungsetikettLayout,
  istZettelFormat,
  mmZuPt,
  strichcode,
  zettelKacheln,
  zettelKopf,
  zettelMassstab,
  zettelNummer,
  zettelWeitere,
} from './etikett-layout.ts'

/**
 * Fertigungsetikett und Artikel-Etikett als PDF — eine Seite je Etikett,
 * Seitengröße = Etikett des Zieldruckers (etikett-layout.ts). Für die
 * Druckbrücke (Agent druckt mit `fit`) und für den Browser, wenn kein
 * Drucker eingerichtet ist (Entscheidungslog 2026-10-01).
 *
 * Bewusst ohne JSX (`createElement`) und ohne Datenbank: die Daten kommen
 * fertig herein (etiketten.ts lädt sie), so rendern Unit- und Prozesstests
 * unter blankem Node denselben Code wie die App.
 */

export interface FertigungsetikettDaten {
  number: string
  /** Produkt samt Variante (variant_display_name). */
  produkt: string
  sku: string | null
  menge: number
  einheit: string
  termin: string | Date | null
  auftrag: string | null
  shopifyName: string | null
  kunde: string | null
  komponenten: number
  /** Nummerierte Auflage (0144): „Founders Edition Nr. 17" — steht vorn in der Detailzeile. */
  auflage?: string | null
  // --- nur für den Fertigungszettel auf großem Etikett (2026-11-29) ---
  /** Produktname der Vorlage, ohne Merkmale — Kopf des Zettels. */
  produktName?: string | null
  /** Merkmale der Variante in Reihenfolge: Mounting Plate, Switches, Keycaps … */
  merkmale?: { name: string; wert: string }[] | null
  /** Name des Gehäuse-Teils aus der Stückliste („Native 1800 Case Blue"). */
  gehaeuse?: string | null
  /** Hinweis am Auftrag bzw. am Fertigungsauftrag (Sonderwunsch). */
  hinweis?: string | null
  /** Weitere Artikel derselben Bestellung: „1× Deskmat". */
  weitere?: string[] | null
  /** Nummer der Lieferung — der VERSAND-Barcode unten. */
  lieferung?: string | null
  /** Feld `vorname` am Kontakt des Auftrags — der Zettel druckt „für <Vorname>" (2026-12-08). */
  kundeVorname?: string | null
  /** Kontakt ist eine Firma: dann steht kein Vorname auf dem Zettel. */
  kundeFirma?: boolean | null
}

export interface ArtikeletikettDaten {
  /** Produktname (Vorlage). */
  name: string
  /** Merkmale der Variante, z. B. „Farbe: Weiß · Schalter: Linear". */
  merkmale: string
  sku: string | null
  barcode: string | null
}

const SCHWARZ = '#000'

function codeBild(code: Strichcode, masse: CodeMasse): ReactElement {
  return h(
    Svg,
    { width: masse.breitePt, height: masse.hoehePt, viewBox: `0 0 ${masse.breitePt} ${masse.hoehePt}` },
    h(Path, { d: balkenPfad(code, masse), fill: SCHWARZ }),
  )
}

function zeile(text: string, schriftPt: number, extra: Record<string, unknown> = {}): ReactElement {
  return h(
    Text,
    {
      style: {
        fontSize: schriftPt,
        lineHeight: ZEILENHOEHE,
        maxLines: 1,
        textOverflow: 'ellipsis',
        ...extra,
      },
    },
    text,
  )
}

/**
 * Eine Etikettenseite. Der Inhalt steckt in einem Kasten genau der
 * Innenfläche, der nicht umbricht und überstehenden Text abschneidet — so
 * bleibt es bei EINER Seite je Etikett in voller Etikettengröße, auch wenn
 * ein Name länger ist als geschätzt (die Kopienzahl stimmt immer).
 * Kinder als einzelne Argumente (nicht als Liste) — so braucht React keine
 * Schlüssel.
 */
function seite(format: EtikettFormat, randPt: number, luftPt: number, kinder: ReactElement[], key: string) {
  return h(
    Page,
    {
      key,
      size: [format.breitePt, format.hoehePt],
      style: { padding: randPt, fontFamily: 'Helvetica', color: SCHWARZ },
    },
    h(
      View,
      {
        wrap: false,
        style: {
          // Ein Hauch unter der Innenhöhe: Rundung darf den Kasten nicht
          // „größer als die Seite" machen (react-pdf warnt sonst).
          height: format.hoehePt - 2 * randPt - 0.05,
          overflow: 'hidden',
          flexDirection: 'column',
          // Kürzere Inhalte (Code gekappt, große Etiketten) stehen mittig.
          justifyContent: 'center',
          gap: luftPt,
        },
      },
      ...kinder,
    ),
  )
}

// --- Fertigungsetikett ---------------------------------------------------------

function detailText(d: FertigungsetikettDaten): string {
  return [
    d.auflage || null,
    d.sku ? `SKU ${d.sku}` : null,
    d.termin ? `Termin ${date(d.termin)}` : null,
    d.komponenten > 0 ? `${d.komponenten} Komponente${d.komponenten === 1 ? '' : 'n'}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

function auftragText(d: FertigungsetikettDaten): string | null {
  if (!d.auftrag) return null
  return `Auftrag ${d.auftrag}${d.shopifyName ? ` (${d.shopifyName})` : ''}${d.kunde ? ` · ${d.kunde}` : ''}`
}

/** Aufbau und Maße eines Fertigungsetiketts — getrennt vom Rendern, damit Tests sie prüfen können. */
export function fertigungsetikettPlan(d: FertigungsetikettDaten, format: EtikettFormat) {
  const code = strichcode(d.number, 'code128')
  const auftrag = auftragText(d)
  const layout = fertigungsetikettLayout(format, code, { name: d.produkt, mitAuftrag: auftrag !== null })
  return { code, layout, details: detailText(d), auftrag }
}

// --- Fertigungszettel auf großem Etikett (2026-11-29) --------------------------

/** Was auf dem Zettel steht — getrennt vom Rendern, damit Tests es prüfen können. */
export function fertigungszettelPlan(d: FertigungsetikettDaten) {
  const produktName = d.produktName?.trim() || d.produkt
  return {
    kopf: zettelKopf(produktName),
    nummer: zettelNummer(d.auflage),
    kacheln: zettelKacheln({ produktName, gehaeuse: d.gehaeuse, merkmale: d.merkmale ?? [] }),
    hinweis: d.hinweis?.trim() || null,
    weitere: zettelWeitere(d.weitere),
    vorname: d.auftrag ? kundenVorname({ vorname: d.kundeVorname, kunde: d.kunde, firma: d.kundeFirma }) : null,
    auftrag: d.auftrag ? `Auftrag ${d.shopifyName ? `${d.shopifyName} · ` : ''}${d.auftrag}` : null,
    codeOben: d.number,
    codeUnten: d.lieferung?.trim() || null,
  }
}

function fertigungszettelSeite(d: FertigungsetikettDaten, format: EtikettFormat, key: string) {
  const plan = fertigungszettelPlan(d)
  const s = zettelMassstab(format)
  const mm = (n: number) => mmZuPt(n * s)
  const f = (pt: number) => Math.round(pt * s * 10) / 10
  const rand = mm(4)
  const innen = format.breitePt - 2 * rand
  const luft = mm(1.8)
  const strich = Math.max(0.9, 1.3 * s)
  const fett = { fontFamily: 'Helvetica-Bold' }
  const klein = { ...fett, letterSpacing: 0.6 }

  // Ein Barcode samt Beschriftung — oben die Fertigung, unten der Versand.
  // Bewusst je am Rand des Etiketts: zwei Codes nebeneinander liest der Scanner falsch.
  const codeBlock = (wert: string, name: string, oben: boolean): ReactElement => {
    const code = strichcode(wert, 'code128')
    const bild = h(View, { style: { alignItems: 'center' } }, codeBild(code, codeMasse(code, innen - mm(8), mm(9))))
    const schrift = h(
      View,
      { style: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: mm(3) } },
      zeile(name, f(8), klein),
      zeile(wert, f(8), klein),
    )
    return h(
      View,
      {
        style: oben
          ? { borderBottomWidth: strich, borderBottomColor: SCHWARZ, paddingBottom: mm(1.6), gap: mm(0.8) }
          : { borderTopWidth: strich, borderTopColor: SCHWARZ, paddingTop: mm(1.4), gap: mm(0.8) },
      },
      ...(oben ? [bild, schrift] : [schrift, bild]),
    )
  }

  const kachelBreite = (innen - luft) / 2
  const kachel = (k: ZettelKachel, i: number): ReactElement =>
    h(
      View,
      {
        key: `k${i}`,
        style: {
          width: kachelBreite,
          minHeight: mm(20.5),
          borderWidth: strich,
          borderColor: SCHWARZ,
          paddingVertical: mm(1.6),
          paddingHorizontal: mm(2),
        },
      },
      // Kästchen zum Abhaken beim Bauen.
      h(View, {
        style: {
          position: 'absolute',
          top: mm(1.8),
          right: mm(1.8),
          width: mm(5.5),
          height: mm(5.5),
          borderWidth: strich,
          borderColor: SCHWARZ,
        },
      }),
      zeile(k.titel.toUpperCase(), f(7.5), { ...klein, marginRight: mm(7) }),
      zeile(k.kurz, f(22), { ...fett, lineHeight: 1.05, marginTop: mm(0.6) }),
      zeile(k.text, f(9), { ...fett, maxLines: 2, marginTop: mm(0.8) }),
    )
  const reihen: ReactElement[] = []
  for (let i = 0; i < plan.kacheln.length; i += 2) {
    reihen.push(
      h(
        View,
        { key: `r${i}`, style: { flexDirection: 'row', gap: luft } },
        ...plan.kacheln.slice(i, i + 2).map((k, j) => kachel(k, i + j)),
      ),
    )
  }

  const kinder: ReactElement[] = [
    codeBlock(plan.codeOben, 'FERTIGUNG', true),
    h(
      View,
      {
        style: {
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: luft,
          borderBottomWidth: strich,
          borderBottomColor: SCHWARZ,
          paddingBottom: mm(1.6),
        },
      },
      h(
        View,
        { style: { flexGrow: 1, flexShrink: 1 } },
        zeile(`FERTIGUNG · ${qty(d.menge)} ${d.einheit}${plan.vorname ? ` · für ${plan.vorname}` : ''}`.toUpperCase(), f(7.5), klein),
        zeile(plan.kopf.modell, f(14), { ...fett, maxLines: 2, lineHeight: 1.08 }),
        ...(plan.kopf.ausfuehrung ? [zeile(plan.kopf.ausfuehrung, f(9), fett)] : []),
      ),
      ...(plan.nummer
        ? [
            h(
              View,
              { style: { flexShrink: 0, alignItems: 'flex-end' } },
              zeile('NR.', f(7.5), klein),
              zeile(plan.nummer, f(21), { ...fett, lineHeight: 1.05 }),
            ),
          ]
        : []),
    ),
    ...reihen,
  ]
  if (plan.hinweis) {
    kinder.push(
      h(
        View,
        { style: { backgroundColor: SCHWARZ, paddingVertical: mm(1.6), paddingHorizontal: mm(2.4) } },
        zeile('HINWEIS ZUM AUFTRAG', f(7.5), { ...klein, color: '#fff' }),
        zeile(plan.hinweis, f(10), { ...fett, color: '#fff', maxLines: 3, lineHeight: 1.22, marginTop: mm(0.5) }),
      ),
    )
  }
  if (plan.weitere) {
    kinder.push(
      h(
        View,
        {
          style: {
            borderWidth: strich,
            borderColor: SCHWARZ,
            borderStyle: 'dashed',
            paddingVertical: mm(1.5),
            paddingHorizontal: mm(2.4),
          },
        },
        zeile(plan.weitere, f(9.5), { ...fett, maxLines: 2, lineHeight: 1.22 }),
      ),
    )
  }
  // Fuß: Unterschriften, Auftrag und der Versand-Barcode ganz unten.
  const fuss: ReactElement[] = [
    h(
      View,
      { style: { flexDirection: 'row', gap: mm(3) } },
      ...['Gebaut von', 'Geprüft von'].map((t) =>
        h(
          View,
          { key: t, style: { flexGrow: 1, flexBasis: 0, borderBottomWidth: 0.7, borderBottomColor: SCHWARZ, paddingBottom: mm(4.2) } },
          zeile(t, f(7.5), fett),
        ),
      ),
    ),
    h(
      View,
      { style: { flexDirection: 'row', justifyContent: 'space-between', gap: luft } },
      zeile(plan.auftrag ?? 'Lagerfertigung — kein Auftrag', f(8), { ...fett, flexShrink: 1 }),
      zeile(d.termin ? date(d.termin) : '', f(8), { ...fett, flexShrink: 0 }),
    ),
  ]
  if (plan.codeUnten) fuss.push(codeBlock(plan.codeUnten, 'VERSAND', false))

  return h(
    Page,
    { key, size: [format.breitePt, format.hoehePt], style: { padding: rand, fontFamily: 'Helvetica', color: SCHWARZ } },
    h(
      View,
      {
        wrap: false,
        style: { height: format.hoehePt - 2 * rand - 0.05, overflow: 'hidden', flexDirection: 'column', gap: luft },
      },
      ...kinder,
      h(View, { style: { marginTop: 'auto', gap: luft } }, ...fuss),
    ),
  )
}

function fertigungsetikettSeite(d: FertigungsetikettDaten, format: EtikettFormat, key: string) {
  // Großes Etikett (ab 90 × 130 mm): der Fertigungszettel mit Kacheln.
  if (istZettelFormat(format)) return fertigungszettelSeite(d, format, key)
  const { code, layout, details, auftrag } = fertigungsetikettPlan(d, format)
  const l: FertigungsetikettLayout = layout
  const kinder: ReactElement[] = [
    h(View, { style: { alignItems: 'center' } }, codeBild(code, l.code)),
    h(
      View,
      { style: { flexDirection: 'row', justifyContent: 'space-between', gap: l.luftPt } },
      zeile(d.number, l.schrift.nummer, { fontFamily: 'Helvetica-Bold', flexGrow: 1, flexShrink: 1 }),
      zeile(`${qty(d.menge)} ${d.einheit}`, l.schrift.nummer, { fontFamily: 'Helvetica-Bold', flexShrink: 0 }),
    ),
    zeile(d.produkt, l.schrift.name, { fontFamily: 'Helvetica-Bold', maxLines: l.nameZeilen }),
  ]
  if (l.details && details) kinder.push(zeile(details, l.schrift.text))
  if (l.auftrag && auftrag) kinder.push(zeile(auftrag, l.schrift.text))
  return seite(format, l.randPt, l.luftPt, kinder, key)
}

/** Ein PDF mit einem Etikett je Fertigungsauftrag. */
export async function fertigungsetikettenPdf(
  etiketten: readonly FertigungsetikettDaten[],
  format: EtikettFormat,
): Promise<Buffer> {
  if (etiketten.length === 0) throw new Error('Keine Fertigungsaufträge für Etiketten.')
  const dokument = h(
    Document,
    { title: `Fertigungsetiketten ${etiketten.map((e) => e.number).join(', ')}`, creator: 'KRNL' },
    ...etiketten.map((d, i) => fertigungsetikettSeite(d, format, `mo-${i}`)),
  )
  return renderToBuffer(dokument)
}

// --- Artikel-Etikett -------------------------------------------------------------

/** Aufbau und Maße eines Artikel-Etiketts; null, wenn die Variante weder Barcode noch SKU hat. */
export function artikeletikettPlan(d: ArtikeletikettDaten, format: EtikettFormat) {
  const wahl = artikelCode(d.barcode, d.sku)
  if (!wahl) return null
  const code = strichcode(wahl.wert, wahl.symbol)
  const skuZeile = Boolean(d.sku && d.sku.trim() !== wahl.wert)
  const layout = artikeletikettLayout(format, code, { name: d.name, merkmale: d.merkmale, skuZeile })
  return { code, layout }
}

function artikeletikettSeite(d: ArtikeletikettDaten, format: EtikettFormat, key: string) {
  const plan = artikeletikettPlan(d, format)
  if (!plan) {
    throw new Error(`„${d.name}" hat weder Barcode noch SKU — ohne Code kein Artikel-Etikett.`)
  }
  const l: ArtikeletikettLayout = plan.layout
  const kinder: ReactElement[] = [
    zeile(d.name, l.schrift.name, { fontFamily: 'Helvetica-Bold', maxLines: l.nameZeilen }),
  ]
  if (l.merkmalZeilen > 0 && d.merkmale) {
    kinder.push(zeile(d.merkmale, l.schrift.merkmale, { maxLines: l.merkmalZeilen }))
  }
  kinder.push(
    h(
      View,
      { style: { alignItems: 'center' } },
      codeBild(plan.code, l.code),
      zeile(plan.code.wert, l.schrift.klartext, { fontFamily: 'Courier-Bold', letterSpacing: 0.5 }),
    ),
  )
  if (l.sku && d.sku) kinder.push(zeile(`SKU ${d.sku}`, l.schrift.sku, { fontFamily: 'Helvetica-Bold' }))
  return seite(format, l.randPt, l.luftPt, kinder, key)
}

/** Ein PDF mit `anzahl` gleichen Etiketten je Position, in der Reihenfolge der Positionen. */
export async function artikeletikettenPdf(
  positionen: readonly { daten: ArtikeletikettDaten; anzahl: number }[],
  format: EtikettFormat,
): Promise<Buffer> {
  const seiten: ReactElement[] = []
  for (const [p, { daten, anzahl }] of positionen.entries()) {
    for (let i = 0; i < anzahl; i++) seiten.push(artikeletikettSeite(daten, format, `v${p}-${i}`))
  }
  if (seiten.length === 0) throw new Error('Keine Artikel-Etiketten zu drucken.')
  return renderToBuffer(h(Document, { title: 'Artikel-Etiketten', creator: 'KRNL' }, ...seiten))
}
