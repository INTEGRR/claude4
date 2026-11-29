import { bildKlein } from '@/modules/shared/bild'

/**
 * Artikelbild im ERP (Entscheidungslog 2026-11-29, 0149) — immer klein: das
 * Shop-CDN liefert die Fassung in doppelter Anzeigegröße (scharf auf
 * Retina, wenige Kilobyte), geladen wird erst, wenn das Bild sichtbar wird,
 * und die feste Größe verhindert, dass die Seite beim Laden springt.
 * Ohne Bild rendert die Komponente nichts.
 */
export function ArtikelBild({
  url,
  groesse,
  alt = '',
}: {
  url: string | null | undefined
  /** Kantenlänge der Anzeige in Pixeln. */
  groesse: number
  alt?: string
}) {
  const src = bildKlein(url, groesse * 2)
  if (!src) return null
  return (
    <img
      className="artikel-bild"
      src={src}
      alt={alt}
      width={groesse}
      height={groesse}
      loading="lazy"
      decoding="async"
    />
  )
}
