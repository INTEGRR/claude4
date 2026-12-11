'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'

export interface DruckKurzAnzeige {
  ampel: 'ok' | 'warn' | 'fehler'
  wort: string
  text: string
}

const TAKT_MS = 15_000

/**
 * Kurzanzeige der Drucker im Kopf (0164): Leuchte plus ein Wort — „Drucker
 * bereit", „druckt (3)", „Drucker steht" — und der ganze Satz im title. Ein
 * Klick führt zur Seite „Druck" mit der Warteschlange. Fragt im Takt nach,
 * solange der Tab sichtbar ist; der erste Stand kommt vom Server mit.
 */
export function DruckAnzeige({ start }: { start: DruckKurzAnzeige }) {
  const [kurz, setKurz] = useState<DruckKurzAnzeige | null>(start)

  useEffect(() => {
    let weg = false
    async function holen() {
      if (document.visibilityState !== 'visible') return
      try {
        const res = await fetch('/api/druck/zustand', { cache: 'no-store' })
        if (!res.ok) return
        const daten = (await res.json()) as { kurz: DruckKurzAnzeige | null }
        if (!weg) setKurz(daten.kurz)
      } catch {
        // Netz weg: der letzte Stand bleibt stehen, der nächste Takt versucht es wieder.
      }
    }
    const takt = setInterval(() => void holen(), TAKT_MS)
    const sichtbar = () => void holen()
    document.addEventListener('visibilitychange', sichtbar)
    return () => {
      weg = true
      clearInterval(takt)
      document.removeEventListener('visibilitychange', sichtbar)
    }
  }, [])

  if (!kurz) return null
  const led = kurz.ampel === 'ok' ? 'ok' : kurz.ampel === 'warn' ? 'warn' : 'wichtig'
  return (
    <Link
      href="/druck"
      className={`druck-anzeige mono-label${kurz.ampel === 'fehler' ? ' steht' : ''}`}
      title={`${kurz.text} — Klick öffnet die Druck-Warteschlange.`}
    >
      <span className={`led ${led}`} />
      <span className="druck-anzeige-wort">{kurz.wort}</span>
    </Link>
  )
}
