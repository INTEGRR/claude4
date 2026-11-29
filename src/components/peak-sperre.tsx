import Link from 'next/link'
import { Card, PageHeader } from '@/components/ui'
import { peakAktiv, peakUhrzeit } from '@/modules/einstellungen/peak'

/**
 * Peak-Modus (Entscheidungslog 2026-11-29): schwere Seiten laden im Fenster
 * nicht von selbst. Wer sie wirklich braucht (Fehlersuche), lädt sie mit
 * einem bewussten Klick trotzdem — die Sperre verhindert das Versehen, nicht
 * die Diagnose.
 */

/** Bis wann die Seite ruht — null, wenn kein Peak läuft oder bewusst „trotzdem" geladen wird. */
export async function peakSeitenSperre(trotzdem: string | undefined): Promise<string | null> {
  if (trotzdem === '1') return null
  const peak = await peakAktiv().catch(() => null)
  return peak ? peakUhrzeit(peak.bis) : null
}

export function PeakSeitenSperre({ titel, bis, trotzdemHref }: { titel: string; bis: string; trotzdemHref: string }) {
  return (
    <>
      <PageHeader title={titel} subtitle={`Peak-Modus bis ${bis}`} />
      <Card>
        <div className="notice warn">
          <strong>Peak-Modus bis {bis}.</strong> Diese Seite rechnet viel und lädt deshalb im Peak nicht von selbst — der
          Shop-Weg (Bestellungen, Reservierung, Sperre) hat Vorrang. Nach dem Peak ist sie wieder normal da.
        </div>
        <p className="small" style={{ margin: '12px 0 0' }}>
          Für die Fehlersuche: <Link href={trotzdemHref}>trotzdem jetzt laden</Link>.
        </p>
      </Card>
    </>
  )
}
