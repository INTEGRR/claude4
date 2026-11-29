import { redirect } from 'next/navigation'
import { requireArea } from '@/modules/auth'
import { idOderNull } from '@/modules/druck/routing'

export const dynamic = 'force-dynamic'

/**
 * Fertigungszettel eines Auftrags im Browser. Seit 2026-11-29 ist der
 * A4-Zettel derselbe wie auf dem großen Etikett (Kacheln für Gehäuse,
 * Plate, Switches, Keycaps; Barcode FERTIGUNG oben, VERSAND unten) — als
 * PDF auf DIN A4. Die alte Seite mit der ganzen Stückliste war in der
 * Werkstatt zu überladen; die Komponenten stehen weiter am Auftrag.
 * Diese Adresse bleibt als Weiterleitung, damit der Knopf „Drucken" und
 * alte Lesezeichen funktionieren.
 */
export default async function MoPrintPage({ params }: { params: Promise<{ id: string }> }) {
  await requireArea('fertigung')
  const { id } = await params
  if (!idOderNull(id)) redirect('/fertigung')
  redirect(`/api/etikett/fertigung?ids=${id}&a4=1`)
}
