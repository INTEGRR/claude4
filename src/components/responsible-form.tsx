import { sql } from '@/db/client'
import { ActionForm } from '@/components/action-button'
import type { ActionResult } from '@/modules/shared/action'
import { Auswahl } from '@/components/auswahl'

/**
 * Kompakte Zeile "Verantwortlich + Dringend" für Beleg-Detailseiten
 * (stock.picking / mrp.production / repair.order: user_id, priority).
 */
export async function ResponsibleForm({
  action,
  userId,
  priority,
  gesperrt,
}: {
  action: (formData: FormData) => Promise<ActionResult>
  userId: string | null
  priority: string
  /** Grund, wenn der Beleg abgeschlossen ist (F6, schreibschutzGrund) — dann nur Anzeige. */
  gesperrt: string | null
}) {
  const benutzer = await sql<{ id: string; name: string }[]>`
    select id, name from users where active or id = ${userId}::uuid order by name`

  if (gesperrt) {
    const name = benutzer.find((u) => u.id === userId)?.name
    return (
      <div className="small" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span><span className="mono-label">Verantwortlich</span> {name ?? '—'}</span>
        {priority === '1' && <span className="mono-label"><span className="led on" /> Dringend</span>}
        <span className="muted">{gesperrt}</span>
      </div>
    )
  }

  return (
    <ActionForm action={action} style={{ marginBottom: 0 }}>
      {/* .row richtet standardmäßig an der Unterkante aus — damit sitzen
          Auswahl, Schalter und Taste auf einer Linie, ohne geratene Abstände. */}
      <div className="row" style={{ marginBottom: 0 }}>
        <label className="field" style={{ marginBottom: 0, minWidth: 180 }}>
          <span>Verantwortlich</span>
          <Auswahl name="user_id" defaultValue={userId ?? ''}>
            <option value="">—</option>
            {benutzer.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </Auswahl>
        </label>
        {/* "Dringend" ist ein kritischer Zustand — hier darf die Leuchte glühen. */}
        <label title="Kennzeichnet den Beleg als dringend — wirksam erst mit Übernehmen." className="shrink" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, paddingBottom: 7 }}>
          <input type="checkbox" name="priority" defaultChecked={priority === '1'} />
          {priority === '1' && <span className="led on" />}
          <span className="mono-label">Dringend</span>
        </label>
        <div className="shrink">
          <button title="Speichert Verantwortlichen und Dringlichkeit am Beleg." className="small" type="submit">Übernehmen</button>
        </div>
      </div>
    </ActionForm>
  )
}
