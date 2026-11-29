import { bildFormat, bildKlein } from '../shared/bild.ts'

/**
 * Artikelbild für ein PDF laden (Entscheidungslog 2026-11-29, 0149). Der
 * Packzettel darf an einem Bild nie scheitern: Zeitlimit, Größenlimit, nur
 * JPEG/PNG — alles andere heißt „kein Bild", und der Zettel druckt ohne.
 */

const ZEITLIMIT_MS = 3000
const MAX_BYTES = 1_500_000

export interface GeladenesBild {
  data: Buffer
  format: 'jpg' | 'png'
}

/** Kleinstes gültiges PNG (1 × 1, weiß) — die Attrappe lädt nichts aus dem Netz. */
const ATTRAPPE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

export async function bildLaden(url: string | null | undefined, breite = 160): Promise<GeladenesBild | null> {
  const ziel = bildKlein(url, breite)
  if (!ziel) return null
  // Tests und Staging mit Shop-Attrappe: kein Netz. „fehlt" im Namen = Bild nicht ladbar.
  if (process.env.SHOPIFY_FAKE === '1') {
    return ziel.includes('fehlt') ? null : { data: ATTRAPPE, format: 'png' }
  }
  try {
    const res = await fetch(ziel, { signal: AbortSignal.timeout(ZEITLIMIT_MS) })
    if (!res.ok) return null
    const laenge = Number(res.headers.get('content-length') ?? 0)
    if (laenge > MAX_BYTES) return null
    const data = Buffer.from(await res.arrayBuffer())
    if (data.length === 0 || data.length > MAX_BYTES) return null
    const format = bildFormat(data)
    return format ? { data, format } : null
  } catch {
    return null
  }
}

/** Mehrere Bilder gleichzeitig, jede Adresse nur einmal — Schlüssel ist die Adresse. */
export async function bilderLaden(urls: readonly (string | null | undefined)[], breite = 160): Promise<Map<string, GeladenesBild>> {
  const verschieden = [...new Set(urls.filter((u): u is string => Boolean(u)))].slice(0, 40)
  const geladen = await Promise.all(verschieden.map(async (u) => [u, await bildLaden(u, breite)] as const))
  return new Map(geladen.filter((g): g is readonly [string, GeladenesBild] => g[1] !== null))
}
