import { NextResponse } from 'next/server'
import { currentUser } from '@/modules/auth'
import { arbeitsplatzIdDesGeraets } from '@/modules/druck/arbeitsplatz'
import { druckKurz, druckerMitLage } from '@/modules/druck/warteschlange'
import { druckbrueckeAktiv } from '@/modules/versand/druckbruecke'

/**
 * GET /api/druck/zustand — die Lage der Drucker dieses Arbeitsplatzes für die
 * Kurzanzeige im Kopf (0164). Angemeldete Benutzer; ohne aktive Druckbrücke
 * oder ohne Drucker gibt es nichts anzuzeigen (`kurz: null`).
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  const nutzer = await currentUser()
  if (!nutzer) return NextResponse.json({ error: 'Nicht angemeldet' }, { status: 401 })
  if (!(await druckbrueckeAktiv())) return NextResponse.json({ kurz: null })
  const kurz = druckKurz(await druckerMitLage(await arbeitsplatzIdDesGeraets()))
  return NextResponse.json({ kurz }, { headers: { 'cache-control': 'no-store' } })
}
