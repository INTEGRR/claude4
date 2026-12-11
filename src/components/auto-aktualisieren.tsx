'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/**
 * Lädt die Serverdaten der Seite im Takt neu (router.refresh), solange der
 * Tab sichtbar ist — für Seiten, die einen laufenden Zustand zeigen (Druck-
 * Warteschlange, 0164). Eingaben und Scrollposition bleiben erhalten.
 */
export function AutoAktualisieren({ sekunden = 4 }: { sekunden?: number }) {
  const router = useRouter()
  useEffect(() => {
    const takt = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh()
    }, Math.max(2, sekunden) * 1000)
    return () => clearInterval(takt)
  }, [router, sekunden])
  return null
}
