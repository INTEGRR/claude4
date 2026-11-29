/**
 * Artikelbilder (Entscheidungslog 2026-11-29) — reine Helfer, ohne Datenbank
 * und ohne Netz.
 */

/**
 * Das Bild in kleiner Auflösung: das Shop-CDN verkleinert selbst (`width`),
 * und `format=jpg` hält es bei JPEG — react-pdf druckt nur JPEG und PNG.
 * Fremde Adressen bleiben, wie sie sind.
 */
export function bildKlein(url: string | null | undefined, breite: number): string | null {
  const roh = url?.trim()
  if (!roh) return null
  let ziel: URL
  try {
    ziel = new URL(roh)
  } catch {
    return null
  }
  if (ziel.protocol !== 'https:') return null
  if (!/(^|\.)shopify\.com$/.test(ziel.hostname) && !/(^|\.)shopifycdn\.com$/.test(ziel.hostname)) return ziel.toString()
  ziel.searchParams.set('width', String(Math.max(40, Math.min(1200, Math.round(breite)))))
  ziel.searchParams.set('format', 'jpg')
  return ziel.toString()
}

/** Bildformat an den ersten Bytes erkennen — nur JPEG und PNG lassen sich ins PDF setzen. */
export function bildFormat(bytes: Uint8Array): 'jpg' | 'png' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  return null
}
