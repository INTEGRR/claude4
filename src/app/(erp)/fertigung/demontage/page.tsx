import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import { BereichsLink } from '@/components/bereichs-link'
import Link from 'next/link'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { dateTime, qty } from '@/modules/shared/format'
import { applyUnbuild, createUnbuild } from '../actions'
import { Auswahl } from '@/components/auswahl'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { Seiten } from '@/components/seiten'

export const dynamic = 'force-dynamic'

export default async function DemontagePage({ searchParams }: { searchParams: Promise<{ seite?: string; pro?: string }> }) {
  const user = await requireArea('fertigung')
  // Werker-Sicht (2026-11-29): Links und Beträge nur, wo die Rolle das Ziel sehen darf.
  const siehtProdukte = canAccess(user.rollen, 'produkte', user.befugnisse)
  const params = await searchParams
  // Seitenaufteilung (F3, 2026-10-18: 10/25/100 wählbar).
  const seite = seitenParameter(params)
  const orders = await sql<
    {
      id: string
      number: string
      product: string
      variant_id: string
      mo_id: string | null
      mo_number: string | null
      qty: number
      state: string
      created_at: string
      on_hand: number
      gesamt: number
    }[]
  >`
    select count(*) over ()::int as gesamt, u.id, u.number, variant_display_name(u.variant_id) as product, u.variant_id,
           u.mo_id, mo.number as mo_number, u.qty, u.state,
           u.created_at, on_hand_qty(u.variant_id, u.src_location_id) as on_hand
    from unbuild_orders u
    left join manufacturing_orders mo on mo.id = u.mo_id
    order by u.created_at desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(orders)

  const products = await sql<{ id: string; label: string; on_hand: number }[]>`
    select pv.id, coalesce(pv.display_name, pt.name) as label, on_hand_qty(pv.id) as on_hand
    from product_variants pv
    join product_templates pt on pt.id = pv.template_id
    where pv.active and pt.active and resolve_bom(pv.id) is not null
    order by label limit 300`

  return (
    <>
      <PageHeader
        title="Demontage"
        subtitle="Ein gefertigtes Produkt wieder in seine Komponenten zerlegen — anhand der Stückliste der jeweiligen Variante"
      />

      <Card title="Neuer Demontageauftrag">
        <ActionForm action={createUnbuild}>
          <div className="row">
            <label className="field" style={{ flex: 3 }}>
              <span>Produkt</span>
              <Auswahl name="variant_id" required defaultValue="">
                <option value="" disabled>— auswählen —</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} (Bestand: {qty(p.on_hand)})
                  </option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Menge</span>
              <input type="number" name="qty" step="0.001" min="0.001" defaultValue={1} required />
            </label>
            <div className="shrink field">
              <button title="Legt einen Demontageauftrag als Entwurf an, noch ohne Bestandsbuchung." className="primary" type="submit">Anlegen</button>
            </div>
          </div>
        </ActionForm>
      </Card>

      <Card tight>
        {orders.length === 0 ? (
          <Empty>Noch keine Demontageaufträge.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Produkt</th>
                  <th className="num">Menge</th>
                  <th className="num">Bestand</th>
                  <th>Status</th>
                  <th>Angelegt</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => {
                  const short = Number(o.on_hand) < Number(o.qty)
                  return (
                    <tr key={o.id}>
                      <td className="mono">
                        {o.number}
                        {o.mo_id && (
                          <div className="small">
                            aus <Link href={`/fertigung/${o.mo_id}`}>{o.mo_number}</Link>
                          </div>
                        )}
                      </td>
                      <td><BereichsLink darf={siehtProdukte} href={`/produkte/variante/${o.variant_id}`}>{o.product}</BereichsLink></td>
                      <td className="num">{qty(o.qty)}</td>
                      {/* Deckung als LED plus Wort — die Zahl bleibt ausgerichtet. */}
                      <td className="num">
                        {o.state === 'done' ? (
                          <span className="muted">{qty(o.on_hand)}</span>
                        ) : (
                          <>
                            <span className={`led ${short ? 'warn' : 'ok'}`} />{' '}
                            <span className="muted small">{short ? 'zu wenig' : 'gedeckt'}</span>{' '}
                            {qty(o.on_hand)}
                          </>
                        )}
                      </td>
                      <td className="nowrap">
                        <span className={`led ${o.state === 'done' ? 'ok' : 'off'}`} />{' '}
                        {o.state === 'done' ? 'Demontiert' : 'Entwurf'}
                      </td>
                      <td className="mono nowrap small">{dateTime(o.created_at)}</td>
                      <td className="num">
                        {o.state !== 'done' && (
                          <div className="actions" style={{ justifyContent: 'flex-end' }}>
                            {/* Neutral statt Primär: die Taste steht in jeder Zeile,
                                der Akzent bleibt dem Formular oben vorbehalten. */}
                            <ActionButton title="Bucht die Demontage: Erzeugnis aus dem Bestand, Komponenten zurück ins Lager."
                              className="small"
                              action={applyUnbuild.bind(null, o.id, false)}
                            >
                              Demontieren
                            </ActionButton>
                            {short && (
                              <ActionButton title="Bucht die Demontage trotz fehlendem Bestand; der Bestand wird negativ."
                                className="small danger"
                                action={applyUnbuild.bind(null, o.id, true)}
                                confirm="Der Bestand reicht nicht aus. Trotzdem demontieren? Das führt zu einem negativen Bestand."
                              >
                                Trotzdem
                              </ActionButton>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/fertigung/demontage" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
