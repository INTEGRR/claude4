import { requireArea } from '@/modules/auth'
import { EinstellungenNav } from '@/components/einstellungen-nav'
import { istSystemadmin } from '@/modules/auth/permissions'

/**
 * Rahmen der Einstellungen: links die gruppierte Unternavigation, rechts der
 * Bereich. Der Guard hier ist Komfort — Layouts laufen bei Navigation
 * zwischen Geschwisterseiten nicht neu, deshalb prüft JEDE Seite selbst
 * (requireArea('einstellungen')).
 */
export default async function EinstellungenLayout({ children }: { children: React.ReactNode }) {
  const user = await requireArea('einstellungen')
  return (
    <div className="einstellungen">
      <EinstellungenNav system={istSystemadmin(user.rollen)} />
      <div className="einstellungen-inhalt">{children}</div>
    </div>
  )
}
