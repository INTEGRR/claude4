import Link from 'next/link'
import { sql } from '@/db/client'
import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import { ActionButton } from '@/components/action-button'
import { BereichsLink } from '@/components/bereichs-link'
import { Badge, Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { dateTime } from '@/modules/shared/format'
import { dhlConfigured } from '@/modules/versand/dhl'
import { bekannteLaender, brauchtZoll } from '@/modules/versand/dhl-codes'
import { dhlProduktKurz } from '@/modules/versand/dhl-produkte'
import { kurzKunde } from '@/app/(erp)/kurzanlage'
import { cancelLabel } from '../actions'
import { LabelFormular } from './label-formular'

export const dynamic = 'force-dynamic'

/**
 * Label ohne Auftrag (0165, Entscheidungslog 2026-12-11): ein DHL-Label an
 * einen Kontakt, ohne Lieferung — für alles, was ohne Verkaufsauftrag aus
 * dem Haus geht. Kein Warenausgang; Ware mit Bestand gehört in einen Auftrag.
 */
export default async function LabelOhneAuftragPage() {
  const user = await requireArea('versand')
  const siehtKontakte = canAccess(user.rollen, 'kontakte', user.befugnisse)
  const configured = dhlConfigured()

  const partners = await sql<{ id: string; name: string; city: string | null }[]>`
    select id, name, city from partners where active order by name limit 500`

  const sendungen = await sql<
    {
      id: string
      shipment_number: string
      state: string
      tracking_url: string
      dhl_product: string
      weight_g: number
      referenz: string | null
      hat_label: boolean
      created_at: string
      partner_id: string
      partner: string
      empfaenger: { name?: string; city?: string; country_code?: string } | null
    }[]
  >`
    select s.id, s.shipment_number, s.state, s.tracking_url, s.dhl_product, s.weight_g, s.referenz,
           (s.label_pdf is not null or s.label_path is not null) as hat_label,
           s.created_at, s.partner_id, p.name as partner, s.empfaenger
    from shipments s join partners p on p.id = s.partner_id
    order by s.created_at desc limit 30`

  return (
    <>
      <PageHeader
        title="Label ohne Auftrag"
        subtitle="DHL-Label an einen Kontakt, ohne Lieferung und ohne Warenausgang"
        actions={<Link title="Zurück zur Versandliste." className="btn" href="/versand">Zum Versand</Link>}
      />

      {!configured && (
        <div className="notice warn">
          DHL ist noch nicht konfiguriert — ohne Zugang entsteht kein Label (Einstellungen → Schnittstellen).
        </div>
      )}

      <Card title="Neues Label">
        <LabelFormular
          laender={bekannteLaender().filter((l) => !brauchtZoll(l))}
          kurzanlage={kurzKunde(user)}
          bereit={configured}
        >
          {partners.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}{p.city ? ` · ${p.city}` : ''}
            </option>
          ))}
        </LabelFormular>
      </Card>

      <Card title={`Zuletzt ohne Auftrag erstellt (${sendungen.length})`} tight>
        {sendungen.length === 0 ? (
          <Empty>Noch kein Label ohne Auftrag.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Sendungsnummer</th>
                  <th>Empfänger</th>
                  <th>Vermerk</th>
                  <th>Produkt</th>
                  <th>Status</th>
                  <th>Erstellt</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sendungen.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">
                      <a href={s.tracking_url} target="_blank" rel="noreferrer">{s.shipment_number}</a>
                    </td>
                    <td>
                      <BereichsLink darf={siehtKontakte} href={`/kontakte/${s.partner_id}`}>{s.partner}</BereichsLink>
                      {s.empfaenger && (
                        <div className="muted small">
                          {s.empfaenger.name && s.empfaenger.name !== s.partner ? `${s.empfaenger.name}, ` : ''}
                          {s.empfaenger.city} ({s.empfaenger.country_code})
                        </div>
                      )}
                    </td>
                    <td className="small">{s.referenz ?? '—'}</td>
                    <td className="mono small nowrap">{dhlProduktKurz(s.dhl_product)} · {(Number(s.weight_g) / 1000).toLocaleString('de-DE')} kg</td>
                    <td><Badge state={s.state} kind="shipment" /></td>
                    <td className="mono nowrap small">{dateTime(s.created_at)}</td>
                    <td className="num">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {s.hat_label && (
                          <a title="Öffnet das Versandlabel als PDF in einem neuen Tab." className="btn small" href={`/api/label/${s.id}`} target="_blank" rel="noopener">
                            Label
                          </a>
                        )}
                        {s.state === 'created' && (
                          <ActionButton
                            title="Storniert die Sendung bei DHL; nur vor dem Tagesabschluss möglich."
                            className="small danger"
                            action={cancelLabel.bind(null, s.id)}
                            confirm="Sendung bei DHL stornieren? Das geht nur vor dem Tagesabschluss."
                          >
                            Stornieren
                          </ActionButton>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </>
  )
}
