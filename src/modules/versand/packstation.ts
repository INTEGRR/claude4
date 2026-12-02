/**
 * Packstation erkennen (Entscheidungslog 2026-12-02) — rein, ohne Datenbank.
 *
 * Kunden schreiben die Packstation nicht immer gleich: „DHL Packstation 231"
 * in der Straße, „Packstation 577" im Firmenfeld (mit der Adresse des
 * Standorts in der Straße), die Postnummer im Adresszusatz, im Firmenfeld,
 * hinter dem Namen oder als „Postnummer: 123 313 298 7". Gesucht wird
 * deshalb in ALLEN Feldern. Erkannt wird nur, wo das Wort „Packstation"
 * steht — eine Zahl im Adresszusatz allein macht keine Packstation.
 *
 * Eine vollständige Packstation (Stationsnummer + Postnummer, Deutschland)
 * geht im DHL-Format „Locker" raus; was fehlt, ist ein Mangel, der den
 * Auftrag bis zur Klärung anhält.
 */

export interface PackstationAdresse {
  name?: string | null
  company?: string | null
  street?: string | null
  houseNumber?: string | null
  addition?: string | null
}

export interface Packstation {
  /** Stationsnummer, dreistellig (DHL: 100–999); null = „Packstation" ohne gültige Nummer. */
  nummer: number | null
  /** DHL-Postnummer, 6–10 Ziffern; null = nicht gefunden. */
  postnummer: string | null
}

const WORT = /pack\s*-?\s*station/i
const MIT_NUMMER = /(?:dhl[\s-]*)?pack\s*-?\s*station\s*(?:nr\.?|nummer|no\.?)?\s*:?\s*(\d{3})(?!\d)/gi

/** Die Felder in Suchreihenfolge; Straße und Hausnummer wieder zusammengesetzt. */
function felder(a: PackstationAdresse): string[] {
  return [a.company, [a.street, a.houseNumber].filter((x) => x?.trim()).join(' '), a.addition, a.name].map((x) =>
    (x ?? '').trim(),
  )
}

/** Packstation in der Adresse? null = keine Packstation-Adresse. */
export function packstationErkennen(a: PackstationAdresse): Packstation | null {
  const alle = felder(a)
  if (!alle.some((f) => WORT.test(f))) return null

  let nummer: number | null = null
  for (const f of alle) {
    const treffer = [...f.matchAll(MIT_NUMMER)]
    if (treffer.length > 0) {
      const n = Number(treffer[0][1])
      nummer = n >= 100 && n <= 999 ? n : null
      break
    }
  }

  // Postnummer: 6–10 Ziffern, auch mit Leerzeichen, Punkten oder Strichen
  // gegliedert — nach Entfernen der Packstation-Angabe selbst.
  let postnummer: string | null = null
  for (const f of alle) {
    const rest = f.replace(MIT_NUMMER, ' ')
    for (const k of rest.match(/\d[\d .\-/]*\d/g) ?? []) {
      const ziffern = k.replace(/\D/g, '')
      if (ziffern.length >= 6 && ziffern.length <= 10) {
        postnummer = ziffern
        break
      }
    }
    if (postnummer) break
  }
  return { nummer, postnummer }
}

/** Ist die Packstation so adressierbar? Rückgabe: der Mangel in Klartext oder null. */
export function packstationMangel(p: Packstation | null, countryAlpha2: string): string | null {
  if (!p) return null
  if (countryAlpha2.toUpperCase() !== 'DE') {
    return 'Packstation-Zustellung gibt es nur in Deutschland — Kunden nach einer Hausadresse fragen.'
  }
  if (p.nummer === null) {
    return 'Packstation ohne gültige Stationsnummer (drei Ziffern) — beim Kunden erfragen.'
  }
  if (!p.postnummer) {
    return `Packstation ${p.nummer} ohne Postnummer — die DHL-Postnummer (6–10 Ziffern) beim Kunden erfragen.`
  }
  return null
}

/** Vollständig und in Deutschland — geht im DHL-Format „Locker" raus. */
export function packstationVollstaendig(
  p: Packstation | null,
  countryAlpha2: string,
): { nummer: number; postnummer: string } | null {
  if (!p || packstationMangel(p, countryAlpha2)) return null
  return { nummer: p.nummer!, postnummer: p.postnummer! }
}
