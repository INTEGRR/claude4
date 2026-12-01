import { requireArea } from '@/modules/auth'
import Link from 'next/link'
import { sql } from '@/db/client'
import { ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { Schublade } from '@/components/schublade'
import { qty } from '@/modules/shared/format'
import { createBom } from '../actions'
import { Auswahl } from '@/components/auswahl'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { Seiten } from '@/components/seiten'

export const dynamic = 'force-dynamic'

/**
 * Stücklisten: standardmäßig nur aktive — abgelöste (z. B. die früheren
 * Varianten-Stücklisten der Odoo-Übernahme) bleiben als Historie für
 * Fertigungsaufträge erhalten, stehen aber nicht mehr in der Liste
 * (Entscheidungslog 2026-09-30, „Stücklisten-Liste nur aktive").
 */
export default async function BomListPage({
  searchParams,
}: {
  searchParams: Promise<{ inaktiv?: string; seite?: string; pro?: string }>
}) {
  await requireArea('stuecklisten')
  const params = await searchParams
  const alle = params.inaktiv === '1'
  // Seitenaufteilung (F3, 2026-10-18: 10/25/100 wählbar).
  const seite = seitenParameter(params)
  const [{ inaktiv }] = await sql<{ inaktiv: number }[]>`select count(*)::int as inaktiv from boms where not active`
  const boms = await sql<
    {
      id: string
      product: string
      variant: string | null
      qty: number
      uom: string
      lines: number
      filtered: number
      active: boolean
      gesamt: number
    }[]
  >`
    select count(*) over ()::int as gesamt, b.id, pt.name as product,
           case when b.variant_id is not null then variant_display_name(b.variant_id) end as variant,
           b.qty, u.name as uom, b.active,
           (select count(*) from bom_lines l where l.bom_id = b.id)::int as lines,
           (select count(distinct l.id) from bom_lines l
             join bom_line_variant_filters f on f.bom_line_id = l.id
            where l.bom_id = b.id)::int as filtered
    from boms b
    join product_templates pt on pt.id = b.template_id
    join uoms u on u.id = b.uom_id
    where b.active or ${alle}
    order by b.active desc, pt.name, b.created_at desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(boms)

  const templates = await sql<{ id: string; name: string }[]>`
    select id, name from product_templates where active and type = 'goods' order by name limit 300`

  return (
    <>
      <PageHeader
        title="Stücklisten"
        subtitle="Eine Stückliste je Produkt — einzelne Positionen lassen sich auf Varianten einschränken"
      actions={
            <Schublade id="neu-stueckliste" knopf="+ Neue Stückliste" titel="Neue Stückliste">
            <ActionForm action={createBom}>
              <div className="row">
                <label className="field" style={{ flex: 3 }}>
                  <span>Produkt</span>
                  <Auswahl name="template_id" required defaultValue="">
                    <option value="" disabled>— auswählen —</option>
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </Auswahl>
                </label>
                <label className="field">
                  <span>Referenzmenge</span>
                  <input type="number" name="qty" step="0.001" min="0.001" defaultValue={1} required />
                </label>
                <div className="shrink field">
                  <button title="Legt die Stückliste für das Produkt an und öffnet sie." className="primary" type="submit">Anlegen</button>
                </div>
              </div>
            </ActionForm>

          </Schublade>
        }
      />

      <Card tight>
        {inaktiv > 0 && (
          <div className="actions" style={{ padding: '10px 12px' }}>
            <Link title="Blendet inaktive, abgelöste Stücklisten ein oder aus." href={alle ? '/fertigung/stuecklisten' : '/fertigung/stuecklisten?inaktiv=1'} className="btn small">
              <span className={alle ? 'led on' : 'led off'} />
              {alle ? 'Nur aktive zeigen' : `Auch ${qty(inaktiv)} inaktive (abgelöste) zeigen`}
            </Link>
          </div>
        )}
        {boms.length === 0 ? (
          <Empty>Noch keine Stücklisten.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th>Gilt für</th>
                  <th className="num">Referenzmenge</th>
                  <th className="num">Positionen</th>
                  <th>Variantenabhängig</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {boms.map((b) => (
                  <tr key={b.id}>
                    <td><Link href={`/fertigung/stuecklisten/${b.id}`}>{b.product}</Link></td>
                    <td>{b.variant ?? <span className="muted">alle Varianten</span>}</td>
                    <td className="num">{qty(b.qty)} {b.uom}</td>
                    <td className="num">{b.lines}</td>
                    <td>
                      {b.filtered > 0 ? (
                        <span className="badge info">{b.filtered} gefiltert</span>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    {/* Inaktive Stücklisten sahen bisher aus wie aktive. */}
                    <td className="nowrap">
                      <span className={`led ${b.active ? 'ok' : 'off'}`} />{' '}
                      {b.active ? 'aktiv' : 'inaktiv'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/fertigung/stuecklisten" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
