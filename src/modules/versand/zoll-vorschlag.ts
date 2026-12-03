/**
 * Zolldaten am Produkt (Entscheidungslog 2026-12-02): was für ein
 * Drittland-Paket fehlt, und ein Vorschlag für die Zolltarifnummer.
 *
 * Pur, ohne Datenbank. Die Vorschläge sind die gängigen sechsstelligen
 * HS-Positionen (weltweit gleich) für das Sortiment — sie sind ein
 * Ausgangspunkt, keine Auskunft: für die Angaben auf dem Zolldokument
 * haftet der Absender. Deshalb steht jeder Vorschlag sichtbar als
 * Vorschlag im Feld und wird erst mit „Speichern" übernommen.
 */

export interface HsVorschlag {
  code: string
  /** Wofür die Position steht — als Hinweis neben dem Feld. */
  text: string
}

/** Die Regeln, die genaueste zuerst: ein Teil der Tastatur ist keine Tastatur. */
const REGELN: { muster: RegExp; vorschlag: HsVorschlag }[] = [
  {
    muster: /switch[\s-]*tester|\bswitch(es)?\b|\btaster?\b|gateron|cherry|kailh/i,
    vorschlag: { code: '853650', text: 'Schalter (8536 50)' },
  },
  {
    muster: /keycap|tastenkappe|mounting[\s-]*plate|\bplate\b|\bpcb\b|platine|\bcase\b|geh(ä|ae)use|accent|stabili[sz]er/i,
    vorschlag: { code: '847330', text: 'Teile und Zubehör für Tastaturen (8473 30)' },
  },
  {
    muster: /tastatur|keyboard|native\s*(75|1800)|black\s*friday\s*edition/i,
    vorschlag: { code: '847160', text: 'Tastatur, Eingabeeinheit (8471 60)' },
  },
]

/** Vorschlag für die Zolltarifnummer nach dem Produktnamen — null, wenn keine Regel passt. */
export function hsVorschlag(name: string | null | undefined): HsVorschlag | null {
  const text = (name ?? '').trim()
  if (!text) return null
  return REGELN.find((r) => r.muster.test(text))?.vorschlag ?? null
}

/** Zolltarifnummer, wie DHL sie annimmt: 6 bis 11 Ziffern; Leerzeichen und Punkte fallen weg. */
export function hsNormalisieren(eingabe: string | null | undefined): string | null {
  const ziffern = (eingabe ?? '').replace(/[\s.]/g, '')
  return /^[0-9]{6,11}$/.test(ziffern) ? ziffern : null
}

/**
 * Die Zolltarifnummer, wie DHL sie annimmt (2026-12-03): nur Ziffern, 6, 8
 * oder 10 Stellen. „8471.60" (so am Produkt gepflegt) lehnte DHL ab —
 * Prüfung wie Label. Passt die Nummer auch bereinigt nicht, null: dann
 * lieber ohne Nummer senden (bei DHL optional) als das Label verlieren.
 */
export function hsFuerDhl(eingabe: string | null | undefined): string | null {
  const ziffern = (eingabe ?? '').replace(/\D/g, '')
  return /^(\d{6}|\d{8}|\d{10})$/.test(ziffern) ? ziffern : null
}

export interface ZollLuecke {
  /** Zolltarifnummer fehlt. */
  hs: boolean
  /** Herkunftsland fehlt oder ist kein bekannter Ländercode. */
  herkunft: boolean
  /** Gewicht fehlt — DHL braucht es je Stück. */
  gewicht: boolean
}

/** Was am Produkt für das Zolldokument fehlt. `istLand` prüft den Ländercode. */
export function zollLuecken(
  p: { hs_code: string | null; country_of_origin: string | null; weight_g: number | null },
  istLand: (code: string) => boolean,
): ZollLuecke {
  return {
    hs: hsNormalisieren(p.hs_code) === null,
    herkunft: !p.country_of_origin || !istLand(p.country_of_origin),
    gewicht: !(Number(p.weight_g) > 0),
  }
}

export function hatLuecke(l: ZollLuecke): boolean {
  return l.hs || l.herkunft || l.gewicht
}

/** Die Lücken in Worten — für die Spalte „Fehlt". */
export function lueckenText(l: ZollLuecke): string {
  return [l.hs ? 'Zolltarifnummer' : null, l.herkunft ? 'Herkunftsland' : null, l.gewicht ? 'Gewicht' : null]
    .filter(Boolean)
    .join(', ')
}
