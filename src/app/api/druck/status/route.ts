import { NextResponse } from 'next/server'
import { zuruecksetzenErledigt, zustandMelden } from '@/modules/druck/abholen'
import { zustandAusAnfrage } from '@/modules/druck/lage'
import { idOderNull } from '@/modules/druck/routing'
import { agentBerechtigt } from '@/modules/versand/druckbruecke'

/**
 * Zustandsmeldung der Druckbrücke (0164): der Agent sagt im Takt, was Windows
 * über seinen Drucker meldet (bereit, offline, Papier, Aufträge in der
 * Windows-Warteschlange) und welchen Auftrag er gerade druckt — auch während
 * er auf den Drucker wartet. Die Antwort trägt die Befehle aus KRNL:
 * angehalten, zurücksetzen, den laufenden Auftrag abbrechen.
 *
 * Körper: { drucker, zustand: { bereit, text, in_windows, agent, admin },
 *           laufend?: <Auftrags-ID>, zurueckgesetzt?: true }
 */
export async function POST(request: Request) {
  if (!(await agentBerechtigt(request))) {
    return NextResponse.json({ error: 'Kein gültiges Agent-Token' }, { status: 401 })
  }

  let body: { drucker?: string; zustand?: unknown; laufend?: string; zurueckgesetzt?: boolean }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Kein JSON' }, { status: 400 })
  }
  const druckerId = idOderNull(body.drucker)
  if (!druckerId) return NextResponse.json({ error: 'drucker ist Pflicht' }, { status: 400 })

  if (body.zurueckgesetzt === true) await zuruecksetzenErledigt(druckerId)
  const antwort = await zustandMelden(druckerId, zustandAusAnfrage(body.zustand), idOderNull(body.laufend))
  if (!antwort) {
    return NextResponse.json(
      { error: 'Drucker unbekannt — Paket unter Einstellungen → Arbeitsplätze neu laden' },
      { status: 404 },
    )
  }
  return NextResponse.json(antwort)
}
