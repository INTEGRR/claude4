import { NextResponse } from 'next/server'
import { currentUser } from '@/modules/auth'
import { canWrite } from '@/modules/auth/permissions'
import { UUID_MUSTER } from '@/modules/prozesse/registry/typen'
import { adresseVonKontakt } from '@/modules/versand/service'

/**
 * Adresse eines Kontakts als Vorgabe für das Label ohne Auftrag (0165):
 * `/versand/label` füllt damit die Adressfelder, sobald ein Kontakt gewählt
 * ist. Nur lesend, nur für Benutzer, die im Versand schreiben dürfen — sie
 * sehen dieselbe Adresse ohnehin auf jedem Label.
 */
export async function GET(request: Request) {
  const user = await currentUser()
  if (!user) return NextResponse.json({ error: 'Nicht angemeldet' }, { status: 401 })
  if (!canWrite(user.rollen, 'versand', user.befugnisse)) {
    return NextResponse.json({ error: 'Keine Berechtigung' }, { status: 403 })
  }
  const id = new URL(request.url).searchParams.get('partner_id') ?? ''
  if (!UUID_MUSTER.test(id)) return NextResponse.json({ error: 'Ungültiger Kontakt' }, { status: 400 })
  const adresse = await adresseVonKontakt(id)
  if (!adresse) return NextResponse.json({ error: 'Kontakt nicht gefunden' }, { status: 404 })
  return NextResponse.json({ adresse })
}
