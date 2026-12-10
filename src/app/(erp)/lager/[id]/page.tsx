import { requireArea } from '@/modules/auth'
import { BereichsLink } from '@/components/bereichs-link'
import { canWrite, canAccess } from '@/modules/auth/permissions'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Badge, Card, PageHeader, TableWrap } from '@/components/ui'
import { MehrMenue } from '@/components/mehr-menue'
import { ResponsibleForm } from '@/components/responsible-form'
import { LandedCosts } from '@/components/landed-costs'
import { MailVerlauf } from '@/components/mail-verlauf'
import { RecordComments } from '@/components/record-comments'
import { ProzessPanel } from '@/components/prozess-panel'
import { VerfolgungKurz } from '@/components/sendungsverfolgung'
import type { Ereignis, VerfolgungStatus } from '@/modules/versand/track17-logik'
import { date, qty, schreibschutzGrund } from '@/modules/shared/format'
import {
  artikeletikettenDrucken,
  cancelPicking,
  checkAvailability,
  confirmPicking,
  returnPicking,
  updatePickingDetails,
  validatePicking,
} from '../actions'
import { herkunftHref } from '../herkunft'
import { Auswahl } from '@/components/auswahl'

export const dynamic = 'force-dynamic'

/** Eine Zeile der Karte „Artikel-Etiketten" (je Variante summiert). */
interface EtikettZeile {
  variant_id: string
  product: string
  sku: string | null
  uom: string
  /** Barcode oder SKU vorhanden — sonst gibt es kein Etikett. */
  code: boolean
  qty: number
}

export default async function PickingPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireArea('lager')
  // Werker-Sicht (2026-11-29): Links und Beträge nur, wo die Rolle das Ziel sehen darf.
  const siehtKontakte = canAccess(user.rollen, 'kontakte', user.befugnisse)
  const siehtKosten = canAccess(user.rollen, 'kosten', user.befugnisse)
  const siehtProdukte = canAccess(user.rollen, 'produkte', user.befugnisse)
  const { id } = await params

  const [picking] = await sql<
    {
      id: string
      number: string
      kind: string
      type_name: string
      state: string
      partner: string | null
      partner_id: string | null
      origin_model: string | null
      origin_id: string | null
      origin_label: string | null
      scheduled_date: string
      date_done: string | null
      backorder_of: string | null
      backorder_of_id: string | null
      return_of: string | null
      return_of_id: string | null
      note: string | null
      user_id: string | null
      priority: string
      extern_versand: { carrier: string | null; nummer: string | null; url: string | null; am: string } | null
      halt: boolean | null
      halt_grund: string | null
      halt_notiz: string | null
    }[]
  >`
    select p.id, p.number, ot.kind, ot.name as type_name, p.state, part.name as partner,
           p.partner_id, p.origin_model, p.origin_id, p.origin_label, p.scheduled_date, p.date_done,
           bo.number as backorder_of, p.backorder_of_id, ro.number as return_of, p.return_of_id, p.note,
           p.user_id, p.priority, p.extern_versand,
           so.shopify_halt as halt, so.shopify_halt_grund as halt_grund, so.shopify_halt_notiz as halt_notiz
    from stock_pickings p
    join operation_types ot on ot.id = p.operation_type_id
    left join partners part on part.id = p.partner_id
    left join stock_pickings bo on bo.id = p.backorder_of_id
    left join stock_pickings ro on ro.id = p.return_of_id
    left join sales_orders so on so.id = p.origin_id and p.origin_model = 'sales_order' and ot.kind = 'delivery'
    where p.id = ${id}`

  if (!picking) notFound()

  const [prozessWahl] = await sql<{ code: string | null }[]>`
    select prozess_fuer_beleg('stock_picking', ${id}) as code`
  const prozessCode = prozessWahl?.code ?? null

  const moves = await sql<
    {
      id: string
      variant_id: string
      product: string
      sku: string | null
      barcode: string | null
      qty: number
      qty_done: number
      reserved_qty: number
      uom: string
      state: string
      src: string
      dest: string
      tracking: string
      lots: string | null
    }[]
  >`
    select m.id, m.variant_id, variant_display_name(m.variant_id) as product, pv.sku, pv.barcode, m.qty, m.qty_done,
           m.reserved_qty, u.name as uom, m.state, src.full_path as src, dst.full_path as dest,
           pt.tracking,
           (select string_agg(sl.name || ' × ' || round(a.qty, 2), ', ' order by sl.name)
            from move_lot_assignments a join stock_lots sl on sl.id = a.lot_id
            where a.move_id = m.id) as lots
    from stock_moves m
    join product_variants pv on pv.id = m.variant_id
    join product_templates pt on pt.id = pv.template_id
    join uoms u on u.id = m.uom_id
    join stock_locations src on src.id = m.src_location_id
    join stock_locations dst on dst.id = m.dest_location_id
    where m.picking_id = ${id}
    order by m.created_at`

  const shipments = await sql<
    { id: string; shipment_number: string; state: string; tracking_url: string }[]
  >`select id, shipment_number, state, tracking_url from shipments where picking_id = ${id}`

  // Folgebelege in beide Richtungen: Rückstände und Retouren zu diesem
  // Transfer sowie die Reparatur, deren Rückversand er ist — Querverweise
  // statt Sackgassen (Betreiber 2026-10-01).
  const folgebelege = await sql<{ id: string; number: string; art: string }[]>`
    select id, number, case when backorder_of_id = ${id} then 'Rückstand' else 'Retoure' end as art
    from stock_pickings
    where backorder_of_id = ${id} or return_of_id = ${id}
    order by created_at`
  const reparaturen = await sql<{ id: string; number: string }[]>`
    select id, number from repair_orders where return_picking_id = ${id} order by created_at`

  const open = picking.state !== 'done' && picking.state !== 'cancel'
  const originHref = herkunftHref(picking.origin_model, picking.origin_id)

  // Nach dem Wareneingang: Artikel-Etiketten je Variante, vorbelegt mit der
  // gebuchten Menge (ganze Stück; sonst 1) — gedruckt wird über
  // lager.artikeletikett_drucken am Etikettendrucker des Arbeitsplatzes.
  const etikettZeilen =
    picking.kind === 'receipt' && picking.state === 'done' && canWrite(user.rollen, 'lager', user.befugnisse)
      ? [
          ...moves
            .filter((m) => m.state === 'done' && Number(m.qty_done) > 0)
            .reduce((summe, m) => {
              const bisher = summe.get(m.variant_id)
              summe.set(m.variant_id, {
                variant_id: m.variant_id,
                product: m.product,
                sku: m.sku,
                uom: m.uom,
                code: Boolean(m.barcode?.trim() || m.sku?.trim()),
                qty: (bisher?.qty ?? 0) + Number(m.qty_done),
              })
              return summe
            }, new Map<string, EtikettZeile>())
            .values(),
        ].map((z) => ({ ...z, anzahl: Number.isInteger(z.qty) ? Math.min(500, z.qty) : 1 }))
      : []

  // Zulauf-Infos der Herkunfts-Bestellung: Termin (bestätigt vor geschätzt),
  // Carrier und Tracking — gepflegt am Einkauf, hier nur angezeigt.
  const [zulauf] =
    picking.origin_model === 'purchase_order' && picking.origin_id
      ? await sql<
          {
            expected_arrival: string | null
            eta_confirmed: string | null
            carrier: string | null
            tracking_number: string | null
            tracking_url: string | null
            v_status: VerfolgungStatus | null
            v_sub_status: string | null
            v_ereignis: Ereignis | null
            v_abgefragt: string | null
            v_via: 'registrierung' | 'abruf' | 'webhook' | 'manuell' | null
            v_fehler: string | null
          }[]
        >`
          select po.expected_arrival, po.eta_confirmed::text, po.carrier, po.tracking_number, po.tracking_url,
                 v.status as v_status, v.sub_status as v_sub_status, v.letztes_ereignis as v_ereignis,
                 v.zuletzt_abgefragt_am::text as v_abgefragt, v.zuletzt_abgefragt_via as v_via,
                 v.registrierung_fehler as v_fehler
          from purchase_orders po
          -- Zulauf-Sendungsverfolgung (0112): die aktive, sonst die jüngste.
          left join lateral (
            select * from sendungsverfolgung sv
            where sv.modell = 'purchase_order' and sv.record_id = po.id
            order by sv.aktiv desc, sv.created_at desc limit 1) v on true
          where po.id = ${picking.origin_id}`
      : [undefined]

  return (
    <>
      <PageHeader
        title={<span className="mono">{picking.number}</span>}
        subtitle={
          <>
            {picking.type_name}
            {picking.partner && (
              <>
                {' '}·{' '}
                {picking.partner_id ? (
                  <BereichsLink darf={siehtKontakte} href={`/kontakte/${picking.partner_id}`}>{picking.partner}</BereichsLink>
                ) : (
                  picking.partner
                )}
              </>
            )}
            {picking.origin_label && (
              <>
                {' '}· Quellbeleg{' '}
                {originHref ? (
                  <Link className="mono" href={originHref}>{picking.origin_label}</Link>
                ) : (
                  <span className="mono">{picking.origin_label}</span>
                )}
              </>
            )}
            {picking.backorder_of && picking.backorder_of_id && (
              <>
                {' '}· Rückstand zu{' '}
                <Link className="mono" href={`/lager/${picking.backorder_of_id}`}>{picking.backorder_of}</Link>
              </>
            )}
            {picking.return_of && picking.return_of_id && (
              <>
                {' '}· Retoure zu{' '}
                <Link className="mono" href={`/lager/${picking.return_of_id}`}>{picking.return_of}</Link>
              </>
            )}
            {folgebelege.map((f) => (
              <span key={f.id}>
                {' '}· {f.art}{' '}
                <Link className="mono" href={`/lager/${f.id}`}>{f.number}</Link>
              </span>
            ))}
            {reparaturen.map((r) => (
              <span key={r.id}>
                {' '}· Rückversand zu Reparatur{' '}
                <Link className="mono" href={`/reparatur/${r.id}`}>{r.number}</Link>
              </span>
            ))}
          </>
        }
        actions={
          <>
            <a title="Öffnet den Packzettel zum Drucken in einem neuen Tab." className="btn" href={`/lager/${id}/druck`} target="_blank" rel="noopener">
              Packzettel
            </a>
            {picking.state === 'draft' && (
              <ActionButton title="Bestätigt den Transfer-Entwurf und reserviert je nach Vorgangsart Bestand." action={confirmPicking.bind(null, id)}>
                Bestätigen
              </ActionButton>
            )}
            {open && picking.state !== 'draft' && (
              <ActionButton title="Reserviert den Transfer erneut aus inzwischen eingetroffenem Bestand." action={checkAvailability.bind(null, id)}>Verfügbarkeit prüfen</ActionButton>
            )}
            {picking.state === 'done' && (
              <ActionButton title="Legt zu diesem Transfer eine Retoure mit getauschten Lagerorten an."
                action={returnPicking.bind(null, id)}
                confirm="Retoure zu diesem Transfer anlegen?"
              >
                Retoure
              </ActionButton>
            )}
            {open && (
              <MehrMenue>
                <ActionButton title="Storniert den Transfer samt seinen Bewegungen." className="danger" action={cancelPicking.bind(null, id)} confirm="Transfer stornieren?">
                  Stornieren …
                </ActionButton>
              </MehrMenue>
            )}
          </>
        }
      />
      {/* Statusleiste mit den nächsten Schritten oben (2026-10-18, M1); welcher
          Prozess den Transfer führt, entscheidet der Beleg-Filter (Eingang =
          Wareneingang, Ausgang = Shop-Versand). Ohne Prozess: das Schild. */}
      {prozessCode ? (
        <ProzessPanel prozessCode={prozessCode} recordId={id} rolle={user.rollen} befugnisse={user.befugnisse} art="picking" />
      ) : (
        <div style={{ marginBottom: 12 }}><Badge state={picking.state} kind="picking" led /></div>
      )}
      <div style={{ marginBottom: 12 }}>
        <ResponsibleForm action={updatePickingDetails.bind(null, id)} userId={picking.user_id} priority={picking.priority} gesperrt={schreibschutzGrund('picking', picking.state)} />
      </div>

      {zulauf &&
        (zulauf.eta_confirmed || zulauf.expected_arrival || zulauf.carrier || zulauf.tracking_number) && (
        <div className="info-panel" style={{ marginBottom: 12 }}>
          <div className="display-head">
            <span>Zulauf</span>
            <span>{zulauf.eta_confirmed ? 'Termin vom Lieferanten bestätigt' : 'Termin geschätzt'}</span>
          </div>
          <div className="small">
            {(zulauf.eta_confirmed || zulauf.expected_arrival) && (
              <>
                <span className={`led ${zulauf.eta_confirmed ? 'ok' : 'off'}`} /> Erwartet am{' '}
                <span className="mono">{date(zulauf.eta_confirmed ?? zulauf.expected_arrival)}</span>
              </>
            )}
            {zulauf.carrier && <> · {zulauf.carrier}</>}
            {zulauf.tracking_number && (
              <>
                {' '}·{' '}
                {zulauf.tracking_url ? (
                  <a href={zulauf.tracking_url} target="_blank" rel="noreferrer">
                    <span className="mono">{zulauf.tracking_number}</span>
                  </a>
                ) : (
                  <span className="mono">{zulauf.tracking_number}</span>
                )}
              </>
            )}
          </div>
          {zulauf.v_status && (
            <VerfolgungKurz
              v={{
                status: zulauf.v_status,
                sub_status: zulauf.v_sub_status,
                letztes_ereignis: zulauf.v_ereignis,
                zuletzt_abgefragt_am: zulauf.v_abgefragt,
                zuletzt_abgefragt_via: zulauf.v_via,
                registrierung_fehler: zulauf.v_fehler,
              }}
            />
          )}
        </div>
      )}

      {/* Fulfillment-Halt (0134): die Datenbank lässt das Ausbuchen ohnehin nicht zu. */}
      {picking.halt && !['done', 'cancel'].includes(picking.state) && (
        <div className="notice danger">
          <span className="led warn" /> <strong>In Shopify angehalten:</strong>{' '}
          {[picking.halt_grund, picking.halt_notiz].filter(Boolean).join(': ') || 'ohne Angabe'} — nicht versenden. Erst in
          Shopify freigeben, KRNL zieht nach.
        </div>
      )}
      {!picking.halt && picking.halt_notiz && !['done', 'cancel'].includes(picking.state) && (
        <div className="notice info">Hinweis aus Shopify fürs Packen: {picking.halt_notiz}</div>
      )}
      {picking.state === 'done' && (
        <div className="notice success">
          <span className="led ok" />{' '}
          Validiert am {date(picking.date_done)}. Erledigte Transfers sind unveränderlich — Korrekturen
          laufen über eine Retoure.
        </div>
      )}
      {/* Versand außerhalb von KRNL (Sendcloud → Shopify, 2026-10-15): der Shop
          hat das Fulfillment, KRNL hat nur nachgebucht — die Spur steht hier. */}
      {picking.extern_versand && (
        <div className="notice info">
          <span className="led wichtig" />{' '}
          Außerhalb von KRNL versendet — der Shop meldet das Fulfillment
          {picking.extern_versand.carrier || picking.extern_versand.nummer ? (
            <>
              {' '}({[picking.extern_versand.carrier, picking.extern_versand.nummer].filter(Boolean).join(' ')}
              {picking.extern_versand.url && (
                <>
                  {' · '}
                  <a href={picking.extern_versand.url} target="_blank" rel="noreferrer">Sendung verfolgen</a>
                </>
              )}
              )
            </>
          ) : (
            ' (ohne Trackingdaten)'
          )}
          , gemeldet am {date(picking.extern_versand.am)}. Keine eigene Shop-Rückmeldung.
        </div>
      )}

      <Card title="Positionen" tight>
        {open ? (
          <ActionForm action={validatePicking.bind(null, id)}>
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Produkt</th>
                    <th>Von → Nach</th>
                    <th className="num">Bedarf</th>
                    <th className="num">Reserviert</th>
                    <th className="num" style={{ width: 150 }}>Erledigt</th>
                    <th>Einheit</th>
                  </tr>
                </thead>
                <tbody>
                  {moves.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <BereichsLink darf={siehtProdukte} href={`/produkte/variante/${m.variant_id}`}>{m.product}</BereichsLink>
                        {m.sku && <span className="muted small mono"> · {m.sku}</span>}
                      </td>
                      <td className="small muted nowrap mono">{m.src} → {m.dest}</td>
                      <td className="num">{qty(m.qty)}</td>
                      <td className="num">
                        {qty(m.reserved_qty)}
                        <div className="small muted nowrap">
                          <span className={Number(m.reserved_qty) >= Number(m.qty) ? 'led ok' : 'led warn'} />{' '}
                          {Number(m.reserved_qty) >= Number(m.qty) ? 'reserviert' : 'Teilmenge'}
                        </div>
                      </td>
                      <td>
                        <input
                          type="number"
                          name={`done_${m.id}`}
                          step="0.001"
                          min="0"
                          max={m.qty}
                          defaultValue={m.qty}
                          required
                        />
                        {m.tracking !== 'none' && (
                          <input
                            name={`lots_${m.id}`}
                            className="mono"
                            style={{ marginTop: 4 }}
                            placeholder={
                              m.tracking === 'serial'
                                ? 'Seriennummern: SN1, SN2, … (leer = automatisch)'
                                : 'Lose: NAME:MENGE, … (leer = automatisch)'
                            }
                          />
                        )}
                      </td>
                      <td className="mono small">{m.uom}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>

            <div style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
              <div className="row">
                <label className="field" style={{ maxWidth: 340 }}>
                  <span>Bei Teilmenge</span>
                  <Auswahl name="backorder" defaultValue="yes">
                    <option value="yes">Rückstand für die Restmenge anlegen</option>
                    <option value="no">Restmenge aufgeben</option>
                  </Auswahl>
                </label>
                <div className="shrink field">
                  <button title="Bucht die Mengen in den Bestand und meldet Shop-Sendungen an Shopify." className="primary" type="submit">Validieren</button>
                </div>
              </div>
            </div>
          </ActionForm>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th>Von → Nach</th>
                  <th className="num">Bedarf</th>
                  <th className="num">Gebucht</th>
                  <th>Einheit</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {moves.map((m) => (
                  <tr key={m.id}>
                    <td><BereichsLink darf={siehtProdukte} href={`/produkte/variante/${m.variant_id}`}>{m.product}</BereichsLink></td>
                    <td className="small muted nowrap mono">{m.src} → {m.dest}</td>
                    <td className="num">{qty(m.qty)}</td>
                    <td className="num">{qty(m.qty_done)}</td>
                    <td className="mono small">{m.uom}</td>
                    <td><Badge state={m.state} kind="picking" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {shipments.length > 0 && (
        <Card title="Sendungen" tight>
          <TableWrap>
            <table>
              <tbody>
                {shipments.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">
                      <a href={s.tracking_url} target="_blank" rel="noreferrer">{s.shipment_number}</a>
                    </td>
                    <td><Badge state={s.state} kind="shipment" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {etikettZeilen.length > 0 && (
        <Card title="Artikel-Etiketten" tight actions={<span className="mono-label">je gebuchtem Stück eins</span>}>
          <ActionForm action={artikeletikettenDrucken} linkOeffnen behalten>
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Produkt</th>
                    <th className="num">Gebucht</th>
                    <th className="num" style={{ width: 130 }}>Etiketten</th>
                  </tr>
                </thead>
                <tbody>
                  {etikettZeilen.map((z) => (
                    <tr key={z.variant_id}>
                      <td>
                        <BereichsLink darf={siehtProdukte} href={`/produkte/variante/${z.variant_id}`}>{z.product}</BereichsLink>
                        {z.sku && <span className="muted small mono"> · {z.sku}</span>}
                      </td>
                      <td className="num">
                        {qty(z.qty)} <span className="mono small">{z.uom}</span>
                      </td>
                      <td className="num">
                        {z.code ? (
                          <>
                            <input type="hidden" name="variant_id" value={z.variant_id} />
                            <input
                              type="number"
                              name="anzahl"
                              aria-label={`Etiketten für ${z.product}`}
                              min="0"
                              max="500"
                              step="1"
                              defaultValue={z.anzahl}
                            />
                          </>
                        ) : (
                          <span className="small muted" title="An der Variante Barcode oder SKU hinterlegen">
                            kein Code
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <div className="row" style={{ padding: 12, borderTop: '1px solid var(--border)', alignItems: 'center' }}>
              <div className="shrink">
                <button title="Druckt die Artikel-Etiketten am Etikettendrucker, ohne Drucker als PDF." type="submit">Artikel-Etiketten drucken</button>
              </div>
              <span className="small muted">0 = Zeile auslassen</span>
            </div>
          </ActionForm>
        </Card>
      )}

      {/* Nebenkosten nur beim Wareneingang: dort entsteht der Einstand. */}
      {siehtKosten && picking.kind === 'receipt' && picking.state === 'done' && (
        <LandedCosts pickingId={id} />
      )}

      <MailVerlauf modell="stock_picking" recordId={id} />

      <RecordComments model="stock_picking" recordId={id} path={`/lager/${id}`} />

      {prozessCode && <ProzessPanel prozessCode={prozessCode} recordId={id} rolle={user.rollen} nurDiagramm />}
    </>
  )
}
