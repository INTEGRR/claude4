import { redirect } from 'next/navigation'
import { requireArea } from '@/modules/auth'
import { idOderNull } from '@/modules/druck/routing'

export const dynamic = 'force-dynamic'

/**
 * Sammeldruck der Fertigungszettel (?ids=…,…) — der Browser-Weg des
 * Bulk-Drucks, wenn kein Drucker eingerichtet ist. Seit 2026-11-29 derselbe
 * Zettel wie auf dem großen Etikett, als PDF auf DIN A4 (eine Seite je
 * Auftrag); diese Adresse leitet dorthin weiter.
 */
export default async function MoSammeldruckPage({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string }>
}) {
  await requireArea('fertigung')
  const { ids } = await searchParams
  const liste = (ids ?? '')
    .split(',')
    .map((s) => idOderNull(s.trim()))
    .filter((s): s is string => s !== null)
    .slice(0, 50)
  // Ohne Auswahl (Lesezeichen, Zurück-Taste) zur Liste statt auf eine 404 (UX-Audit).
  if (liste.length === 0) redirect('/fertigung')
  redirect(`/api/etikett/fertigung?ids=${liste.join(',')}&a4=1`)
}
