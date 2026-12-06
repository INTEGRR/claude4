import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import { BereichsLink } from '@/components/bereichs-link'
import Link from 'next/link'
import { sql } from '@/db/client'
import { ActionForm } from '@/components/action-button'
import { Badge, Card, Empty, PageHeader, TableWrap, Ueberfaellig } from '@/components/ui'
import { Schublade } from '@/components/schublade'
import { LABELS, date } from '@/modules/shared/format'
import { createRepair } from './actions'
import { Auswahl } from '@/components/auswahl'
import { kurzKunde } from '@/app/(erp)/kurzanlage'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { Seiten } from '@/components/seiten'
import { Schnellsuche } from '@/components/schnellsuche'
import { suchbegriff, textPasst } from '@/modules/shared/schnellsuche'

export const dynamic = 'force-dynamic'

const ZUSTAENDE = Object.keys(LABELS.repair) as (keyof typeof LABELS.repair)[]

export default async function ReparaturPage({
  searchParams,
}: {
  searchParams: Promise<{ zustand?: string; seite?: string; q?: string }>
}) {
  const user = await requireArea('reparatur')
  // Werker-Sicht (2026-11-29): Links und Beträge nur, wo die Rolle das Ziel sehen darf.
  const siehtAnfragen = canAccess(user.rollen, 'vorgaenge', user.befugnisse)
  const siehtKontakte = canAccess(user.rollen, 'kontakte', user.befugnisse)
  const siehtProdukte = canAccess(user.rollen, 'produkte', user.befugnisse)
  const params = await searchParams
  const { zustand } = params
  const seite = seitenParameter(params)
  const filter = ZUSTAENDE.find((z) => z === zustand) ?? null
  // „Überfällig" (F4): Termin verstrichen, Auftrag weder versendet noch storniert —
  // fängt auch „repariert, aber seit Monaten nicht zurückgeschickt".
  const nurUeberfaellig = zustand === 'ueberfaellig'

  const rows = await sql<
    {
      id: string
      number: string
      partner_id: string
      customer: string
      variant_id: string
      product: string
      state: string
      under_warranty: boolean
      sales_order_id: string | null
      sales_order_number: string | null
      scheduled_date: string
      received_at: string | null
      origin_model: string | null
      origin_id: string | null
      origin_label: string | null
      parts: number
    }[]
  >`
    select count(*) over () as gesamt, r.id, r.number, r.partner_id, p.name as customer, r.variant_id,
           variant_display_name(r.variant_id) as product,
           r.state, r.under_warranty, r.sales_order_id, so.number as sales_order_number,
           r.scheduled_date, r.received_at, r.origin_model, r.origin_id, r.origin_label,
           (select count(*) from repair_parts rp where rp.repair_id = r.id)::int as parts
    from repair_orders r
    join partners p on p.id = r.partner_id
    left join sales_orders so on so.id = r.sales_order_id
    where ${filter ? sql`r.state = ${filter}::repair_state` : sql`true`}
      and (not ${nurUeberfaellig} or (r.state not in ('shipped', 'cancel')
                                     and r.scheduled_date < date_trunc('day', now() at time zone 'Europe/Berlin')))
      -- Schnellsuche (Schritt 5): jedes Wort in Nummer, Kunde, Produkt, Auftrag, Herkunft oder Notiz.
      and ${textPasst(suchbegriff(params.q), [
        sql`r.number`, sql`p.name`, sql`variant_display_name(r.variant_id)`, sql`so.number`, sql`so.shopify_order_name`,
        sql`r.origin_label`, sql`r.note`,
      ])}
    order by
      case r.state
        when 'received' then 0 when 'under_repair' then 1 when 'confirmed' then 2
        when 'awaiting_device' then 3 when 'new' then 4 when 'repaired' then 5 else 6 end,
      r.scheduled_date desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(rows)

  const partners = await sql<{ id: string; name: string }[]>`
    select id, name from partners where is_customer and active order by name limit 500`

  const products = await sql<{ id: string; label: string }[]>`
    select pv.id, coalesce(pv.display_name, pt.name) as label
    from product_variants pv join product_templates pt on pt.id = pv.template_id
    where pv.active and pt.active order by label limit 500`

  return (
    <>
      <PageHeader
        title="Reparaturen"
        subtitle="Reparaturaufträge mit Teileverbrauch — Ersatzteile verlassen das Lager, ausgebaute Teile werden entsorgt oder wiederverwendet"
        actions={<>
            {siehtAnfragen && <Link title="Öffnet die Liste der Reparaturanfragen." className="btn" href="/vorgaenge/prozess/reparatur_anfrage">Reparaturanfragen</Link>}
            <Link title="Öffnet den Zulauf mit erwarteten Wareneingängen und Rücksendungen." className="btn" href="/lager/zulauf">Zulauf</Link>
            <Schublade id="neu-reparatur" knopf="+ Neuer Reparaturauftrag" titel="Neuer Reparaturauftrag">
              <ActionForm action={createRepair}>
                <div className="row">
                  <label className="field" style={{ flex: 2 }}>
                    <span>Kunde</span>
                    <Auswahl nachladen="kunde" kurzanlage={kurzKunde(user)} name="partner_id" required defaultValue="">
                      <option value="" disabled>— auswählen —</option>
                      {partners.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </Auswahl>
                  </label>
                  <label className="field" style={{ flex: 2 }}>
                    <span>Produkt</span>
                    <Auswahl nachladen="variante" name="variant_id" required defaultValue="">
                      <option value="" disabled>— auswählen —</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </Auswahl>
                  </label>
                  <label className="field">
                    <span>Menge</span>
                    <input type="number" name="qty" step="1" min="1" defaultValue={1} />
                  </label>
                  <div className="shrink field">
                    <label title="Kennzeichnet die Reparatur als Garantiefall statt kostenpflichtig." className="shrink" style={{ display: 'block', marginBottom: 8 }}>
                      <input type="checkbox" name="under_warranty" /> <span className="mono-label">Garantie</span>
                    </label>
                    <button title="Legt den Reparaturauftrag an und öffnet ihn." className="primary" type="submit">Anlegen</button>
                  </div>
                </div>
                <label className="field">
                  <span>Fehlerbeschreibung</span>
                  <textarea name="note" rows={2} placeholder="z. B. Taste klemmt, Switch defekt" />
                </label>
              </ActionForm>
  
            </Schublade>
          </>}
      />

      <Card tight>
        {/* Filter als Links: die Adresszeile ist der Filterzustand. */}
        <div className="actions" style={{ padding: '10px 12px 0', flexWrap: 'wrap', gap: 6 }}>
          <Link title="Zeigt alle Reparaturaufträge." className="btn small" aria-current={filter || nurUeberfaellig ? undefined : 'page'} href="/reparatur">
            Alle
          </Link>
          {ZUSTAENDE.map((z) => (
            <Link title="Zeigt nur Reparaturaufträge in diesem Zustand."
              key={z}
              className="btn small"
              aria-current={filter === z ? 'page' : undefined}
              href={`/reparatur?zustand=${z}`}
            >
              {LABELS.repair[z]}
            </Link>
          ))}
          <Link title="Zeigt nur überfällige Reparaturaufträge." className="btn small" aria-current={nurUeberfaellig ? 'page' : undefined} href="/reparatur?zustand=ueberfaellig">
            Überfällig
          </Link>
          <span style={{ marginLeft: 'auto' }}>
            <Schnellsuche pfad="/reparatur" params={params} platzhalter="Nummer, Kunde, Produkt, Auftrag" />
          </span>
        </div>
        {rows.length === 0 ? (
          <Empty>Keine Reparaturaufträge{filter ? ` im Zustand „${LABELS.repair[filter]}"` : ''}{suchbegriff(params.q) ? ' zu dieser Suche' : ''}.</Empty>
        ) : (
          <TableWrap karten>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Kunde</th>
                  <th>Produkt</th>
                  <th className="num">Teile</th>
                  <th>Status</th>
                  <th>Abrechnung</th>
                  <th>Eingang</th>
                  <th>Termin</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">
                      <Link href={`/reparatur/${r.id}`}>{r.number}</Link>
                      {r.origin_label && (
                        <span className="muted small">
                          {' · '}
                          {r.origin_model === 'vorgang' && r.origin_id ? (
                            // Herkunft: die Reparaturanfrage (Vorgang), aus der der Auftrag entstand.
                            <BereichsLink darf={siehtAnfragen} className="muted" href={`/vorgaenge/${r.origin_id}`}>{r.origin_label}</BereichsLink>
                          ) : (
                            r.origin_label
                          )}
                        </span>
                      )}
                    </td>
                    <td>
                      <BereichsLink darf={siehtKontakte} href={`/kontakte/${r.partner_id}`}>{r.customer}</BereichsLink>
                    </td>
                    <td>
                      <BereichsLink darf={siehtProdukte} href={`/produkte/variante/${r.variant_id}`}>{r.product}</BereichsLink>
                    </td>
                    <td className="num">{r.parts}</td>
                    <td><Badge state={r.state} kind="repair" href={`/reparatur/${r.id}`} /></td>
                    <td>
                      {r.under_warranty ? (
                        <span className="badge success">Garantie</span>
                      ) : r.sales_order_id ? (
                        // Kostenpflichtig mit Angebot → das Angebot dahinter.
                        <Link
                          className="badge neutral"
                          href={`/verkauf/${r.sales_order_id}`}
                          title={`Angebot ${r.sales_order_number ?? ''}`}
                        >
                          kostenpflichtig · {r.sales_order_number}
                        </Link>
                      ) : (
                        <span className="badge neutral">kostenpflichtig</span>
                      )}
                    </td>
                    <td className="mono nowrap">{r.received_at ? date(r.received_at) : '—'}</td>
                    <td className="mono nowrap">
                      {date(r.scheduled_date)}{' '}
                      <Ueberfaellig termin={r.scheduled_date} erledigt={r.state === 'shipped' || r.state === 'cancel'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/reparatur" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
