import { requireArea } from '@/modules/auth'
import Link from 'next/link'
import { sql } from '@/db/client'
import { Badge, Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { date, money } from '@/modules/shared/format'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { Seiten } from '@/components/seiten'
import { Schnellsuche } from '@/components/schnellsuche'
import { suchbegriff, textPasst } from '@/modules/shared/schnellsuche'

export const dynamic = 'force-dynamic'

export default async function BillsPage({ searchParams }: { searchParams: Promise<{ seite?: string; q?: string }> }) {
  const params = await searchParams
  const seite = seitenParameter(params)
  await requireArea('einkauf')
  const bills = await sql<
    {
      id: string
      number: string
      state: string
      vendor_id: string
      vendor: string
      bill_date: string | null
      is_credit_note: boolean
      purchase_order_id: string | null
      po_number: string | null
      gross: number
    }[]
  >`
    select count(*) over () as gesamt, b.id, b.number, b.state, b.vendor_id, p.name as vendor, b.bill_date, b.is_credit_note,
           b.purchase_order_id, po.number as po_number, t.gross
    from vendor_bills b
    join partners p on p.id = b.vendor_id
    left join purchase_orders po on po.id = b.purchase_order_id
    cross join lateral vendor_bill_total(b.id) t
    -- Schnellsuche (Schritt 5): jedes Wort in Nummer, Lieferant, Rechnungsnummer des Lieferanten, Zahlungsreferenz oder Bestellung.
    where ${textPasst(suchbegriff(params.q), [
      sql`b.number`, sql`p.name`, sql`b.vendor_bill_reference`, sql`b.payment_reference`, sql`po.number`,
    ])}
    order by b.created_at desc limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(bills)

  return (
    <>
      <PageHeader
        title="Lieferantenrechnungen"
        subtitle="Rechnungen entstehen aus der Bestellung"
        actions={
          <>
            <Link title="Öffnet die DATEV-Vorbereitung — zeigt, wo die Rechnungsdatei noch fehlt." className="btn" href="/einkauf/datev">DATEV-Vorbereitung</Link>
            <Link title="Öffnet die Liste der Bestellungen." className="btn" href="/einkauf">Bestellungen</Link>
          </>
        }
      />

      <Card tight>
        <div className="actions" style={{ padding: 12 }}>
          <span style={{ marginLeft: 'auto' }}>
            <Schnellsuche pfad="/einkauf/rechnungen" params={params} platzhalter="Nummer, Lieferant, Referenz, Bestellung" />
          </span>
        </div>
        {bills.length === 0 ? (
          <Empty>{suchbegriff(params.q) ? 'Keine Rechnung passt zu dieser Suche.' : 'Noch keine Rechnungen.'}</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Lieferant</th>
                  <th>Bestellung</th>
                  <th>Datum</th>
                  <th>Status</th>
                  <th className="num">Betrag</th>
                </tr>
              </thead>
              <tbody>
                {bills.map((b) => (
                  <tr key={b.id}>
                    <td className="mono">
                      <span className="actions" style={{ gap: 6 }}>
                        <Link href={`/einkauf/rechnungen/${b.id}`}>{b.number}</Link>
                        {b.is_credit_note && <span className="badge info">Gutschrift</span>}
                      </span>
                    </td>
                    <td>
                      <Link href={`/einkauf/lieferanten/${b.vendor_id}`}>{b.vendor}</Link>
                    </td>
                    <td className="mono small">
                      {b.purchase_order_id ? (
                        <Link href={`/einkauf/${b.purchase_order_id}`}>{b.po_number}</Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="mono nowrap">{date(b.bill_date)}</td>
                    <td><Badge state={b.state} kind="bill" href={`/einkauf/rechnungen/${b.id}`} /></td>
                    <td className="num nowrap">
                      {b.is_credit_note ? `− ${money(b.gross)}` : money(b.gross)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/einkauf/rechnungen" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
