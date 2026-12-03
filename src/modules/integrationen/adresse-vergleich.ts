import { splitStreet } from '../shared/address.ts'

/**
 * Lieferadresse aus Shopify nachziehen (Entscheidungslog 2026-12-03) —
 * der reine Teil: Shop-Adresse in KRNL-Felder übersetzen und entscheiden,
 * ob sich wirklich etwas geändert hat. Eine reine Schreibweisen-Abweichung
 * („Ringstraße, 26" statt „Ringstraße 26", „6 A" statt „6A", „Str." statt
 * „Str", Groß/klein, ß/ss) zählt NICHT als Änderung — sonst stünde bei
 * jeder Bestellung ein falscher Vermerk im Verlauf.
 */

export interface LieferAdresse {
  name: string | null
  company: string | null
  street: string | null
  houseNumber: string | null
  street2: string | null
  zip: string | null
  city: string | null
  countryCode: string | null
  phone: string | null
}

const leer = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim()
  return t ? t : null
}

/** Aus der Shop-Adresse (GraphQL: address1, countryCodeV2 …). */
export function adresseAusShop(
  a:
    | {
        name: string | null
        company?: string | null
        address1: string | null
        address2: string | null
        zip: string | null
        city: string | null
        countryCodeV2: string | null
        phone: string | null
      }
    | null
    | undefined,
): LieferAdresse | null {
  if (!a) return null
  const { street, houseNumber } = splitStreet(a.address1)
  return {
    name: leer(a.name),
    company: leer(a.company),
    street: leer(street),
    houseNumber: leer(houseNumber),
    street2: leer(a.address2),
    zip: leer(a.zip),
    city: leer(a.city),
    countryCode: leer(a.countryCodeV2)?.toUpperCase() ?? null,
    phone: leer(a.phone),
  }
}

/** Aus dem gespeicherten Webhook (REST: address1, country_code …). */
export function adresseAusWebhook(a: Record<string, unknown> | null | undefined): LieferAdresse | null {
  if (!a || typeof a !== 'object') return null
  const s = (k: string) => (typeof a[k] === 'string' ? (a[k] as string) : null)
  return adresseAusShop({
    name: s('name'),
    company: s('company'),
    address1: s('address1'),
    address2: s('address2'),
    zip: s('zip'),
    city: s('city'),
    countryCodeV2: s('country_code'),
    phone: s('phone'),
  })
}

/** Vergleichsform: ohne Leerraum, Kommas und Punkte, klein, ß = ss. */
function norm(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/[\s,.]+/g, '')
}

/**
 * Hat sich die Adresse wirklich geändert? Verglichen werden Name, Firma,
 * Straße+Hausnummer (zusammen — die Aufteilung kann je Schreibweise anders
 * ausfallen), Zusatz, PLZ, Ort und Land. Die Telefonnummer allein ist keine
 * Adressänderung.
 */
export function echteAdressAenderung(alt: LieferAdresse, neu: LieferAdresse): boolean {
  const felder: ((a: LieferAdresse) => string | null)[] = [
    (a) => a.name,
    (a) => a.company,
    (a) => `${a.street ?? ''} ${a.houseNumber ?? ''}`,
    (a) => a.street2,
    (a) => a.zip,
    (a) => a.city,
    (a) => a.countryCode,
  ]
  return felder.some((f) => norm(f(alt)) !== norm(f(neu)))
}

/** Für den Verlaufseintrag: „Name, Firma, Straße Nr, Zusatz, PLZ Ort, Land". */
export function adresseZeile(a: LieferAdresse): string {
  return [
    a.name,
    a.company,
    [a.street, a.houseNumber].filter(Boolean).join(' '),
    a.street2,
    [a.zip, a.city].filter(Boolean).join(' '),
    a.countryCode,
  ]
    .filter((x) => x && x.trim())
    .join(', ')
}
