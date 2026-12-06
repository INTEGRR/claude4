import Link from 'next/link'
import { sql } from '@/db/client'
import { requireArea } from '@/modules/auth'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { dateTime, qty } from '@/modules/shared/format'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { GroesseBehalten, Seiten } from '@/components/seiten'
import { textPasst } from '@/modules/shared/schnellsuche'

export const dynamic = 'force-dynamic'

/** Los-/Seriennummernübersicht (stock.lot) mit Bestand je Los. */
export default async function LosePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; seite?: string; pro?: string }>
}) {
  await requireArea('bestand')
  const params = await searchParams
  const { q } = params
  const seite = seitenParameter(params)

  const lose = await sql<
    {
      id: string
      name: string
      product: string
      variant_id: string
      tracking: string
      on_hand: number
      created_at: string
    }[]
  >`
    select count(*) over () as gesamt, sl.id, sl.name, variant_display_name(sl.variant_id) as product, sl.variant_id,
           pt.tracking,
           coalesce((select sum(lq.on_hand) from stock_lot_quants lq
                     join stock_locations loc on loc.id = lq.location_id
                     where lq.lot_id = sl.id and loc.type = 'internal'), 0) as on_hand,
           sl.created_at
    from stock_lots sl
    join product_variants pv on pv.id = sl.variant_id
    join product_templates pt on pt.id = pv.template_id
    -- Schnellsuche (Schritt 5, gemeinsame Regel): jedes Wort in Los-/Seriennummer, Referenz, Produkt oder SKU.
    where ${textPasst(q, [sql`sl.name`, sql`sl.ref`, sql`variant_display_name(sl.variant_id)`, sql`pv.sku`])}
    order by sl.created_at desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(lose)

  return (
    <>
      <PageHeader
        title="Lose & Seriennummern"
        subtitle="Rückverfolgung: welches Los steckt wo — vom Wareneingang bis zur Auslieferung"
      />

      <Card tight>
        <div style={{ padding: 12 }}>
          <form>
            <label className="field" style={{ maxWidth: 340, marginBottom: 0 }}>
              <span>Suche</span>
              <GroesseBehalten params={params} />
              <input
                type="search"
                name="q"
                placeholder="Los-/Seriennummer oder Produkt suchen"
                defaultValue={q ?? ''}
              />
            </label>
          </form>
        </div>
        {lose.length === 0 ? (
          <Empty>
            Noch keine Lose. Sie entstehen automatisch, sobald ein Produkt auf
            Los- oder Serienverfolgung steht (Produkt → Rückverfolgung).
          </Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Produkt</th>
                  <th>Art</th>
                  <th className="num">Bestand</th>
                  <th>Angelegt</th>
                </tr>
              </thead>
              <tbody>
                {lose.map((l) => (
                  <tr key={l.id}>
                    <td className="mono">
                      <Link href={`/lager/lose/${l.id}`}>{l.name}</Link>
                    </td>
                    <td><Link href={`/produkte/variante/${l.variant_id}`}>{l.product}</Link></td>
                    <td>
                      <span className="badge neutral">
                        {l.tracking === 'serial' ? 'Seriennummer' : 'Los'}
                      </span>
                    </td>
                    <td className="num">
                      {qty(l.on_hand)}
                      <div className="small muted nowrap">
                        <span className={Number(l.on_hand) > 0 ? 'led ok' : 'led off'} />{' '}
                        {Number(l.on_hand) > 0 ? 'auf Lager' : 'leer'}
                      </div>
                    </td>
                    <td className="nowrap small muted mono">{dateTime(l.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/lager/lose" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
