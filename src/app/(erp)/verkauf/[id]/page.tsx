import { requireArea } from '@/modules/auth'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Badge, Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { MehrMenue } from '@/components/mehr-menue'
import { Statusleiste } from '@/components/statusleiste'
import { MailVerlauf } from '@/components/mail-verlauf'
import { RecordComments } from '@/components/record-comments'
import { date, isoDatum, money, qty } from '@/modules/shared/format'
import { TagEditor } from '@/components/tag-editor'
import { herkunftHref } from '@/app/(erp)/lager/herkunft'
import { adressePruefen } from '@/app/(erp)/versand/actions'
import { dhlConfigured } from '@/modules/versand/dhl'
import { shopifyBestellungUrl } from '@/modules/integrationen/shopify-links'
import { zahlungOffen } from '@/modules/integrationen/shop-halt-logik'
import {
  addLine,
  cancelOrder,
  confirmOrder,
  removeLine,
  resetToDraft,
  setLocked,
  updateOrderHeader,
} from '../actions'
import { Auswahl } from '@/components/auswahl'
import { kurzArtikel } from '@/app/(erp)/kurzanlage'

export const dynamic = 'force-dynamic'

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireArea('verkauf')
  const { id } = await params

  const [order] = await sql<
    {
      id: string
      number: string
      state: string
      locked: boolean
      delivery_status: string
      source: string
      shopify_order_id: string | null
      shopify_order_name: string | null
      order_date: string
      currency: string
      note: string | null
      partner_id: string
      partner_name: string
      ship_name: string | null
      ship_street: string | null
      ship_house_number: string | null
      ship_zip: string | null
      ship_city: string | null
      ship_country_code: string | null
      net: number
      tax: number
      gross: number
      historisch: boolean
      versandkosten: number
      shopify_halt: boolean
      shopify_halt_grund: string | null
      shopify_halt_notiz: string | null
      shopify_halt_seit: string | null
      shopify_zahlstatus: string | null
      origin_model: string | null
      origin_id: string | null
      origin_label: string | null
      ohne_berechnung: 'muster' | 'leihgabe' | null
    }[]
  >`
    select so.*, p.name as partner_name,
           t.net, t.tax, t.gross
    from sales_orders so
    join partners p on p.id = so.partner_id
    cross join lateral sales_order_total(so.id) t
    where so.id = ${id}`

  if (!order) notFound()
  const shopAuftrag = order.source === 'shopify'
  // Noch rücksendbare Menge (0125) — der Retoure-Knopf erscheint nur, wenn etwas übrig ist.
  const [{ rest: retoureRest }] = shopAuftrag
    ? await sql<{ rest: number }[]>`select retoure_restmenge(${id}) as rest`
    : [{ rest: 0 }]
  // Bestehende Retouren verlinken (UX-Audit 107#2) — sonst sieht man sie am Auftrag nicht.
  const retouren = shopAuftrag
    ? await sql<{ id: string; nummer: string }[]>`
        select id, nummer from retouren where sales_order_id = ${id} order by created_at`
    : []
  const shopUrl = shopAuftrag ? shopifyBestellungUrl(order.shopify_order_id) : null

  const kopf = (order as unknown) as {
    user_id: string | null
    client_order_ref: string | null
    // Der Treiber liefert timestamptz/date als Date-Objekt — isoDatum()
    // verträgt beides (BUG/00002: .slice auf einem Date stürzte ab).
    commitment_date: string | Date | null
    validity_date: string | Date | null
    payment_term_id: string | null
    incoterm_code: string | null
    incoterm_location: string | null
  }
  const benutzer = await sql<{ id: string; name: string }[]>`
    select id, name from users where active order by name`
  const terms = await sql<{ id: string; name: string }[]>`
    select id, name from payment_terms where active order by sequence, nb_days`
  const incoterms = await sql<{ code: string; name: string }[]>`
    select code, name from incoterms order by code`

  const lines = await sql<
    {
      id: string
      name: string
      qty: number
      uom: string
      price_unit: number
      discount: number
      tax_rate: number
      qty_delivered: number
      subtotal: number
      variant_id: string | null
      sperrgrund: string | null
      auflage: string | null
    }[]
  >`
    select l.id, l.name, l.qty, u.name as uom, l.price_unit, l.discount, l.tax_rate,
           l.qty_delivered, sale_line_subtotal(l) as subtotal, l.variant_id,
           sales_order_line_entfernbar(l.id) as sperrgrund,
           auflage_nummern_text(l.id) as auflage
    from sales_order_lines l
    left join uoms u on u.id = l.uom_id
    where l.order_id = ${id} and l.display_type is null
    order by l.sequence`

  const pickings = await sql<
    {
      id: string
      number: string
      state: string
      kind: string
      type_name: string
      date_done: string | null
      extern: string | null
    }[]
  >`
    select p.id, p.number, p.state, ot.kind, ot.name as type_name, p.date_done,
           nullif(concat_ws(' ', p.extern_versand ->> 'carrier', p.extern_versand ->> 'nummer'), '') as extern
    from stock_pickings p
    join operation_types ot on ot.id = p.operation_type_id
    where p.origin_model = 'sales_order' and p.origin_id = ${id} order by p.created_at`

  const mos = await sql<
    {
      id: string
      number: string
      state: string
      qty_to_produce: number
      product: string
      template_id: string
    }[]
  >`
    select mo.id, mo.number, mo.state, mo.qty_to_produce,
           variant_display_name(mo.variant_id) as product, pv.template_id
    from manufacturing_orders mo
    join product_variants pv on pv.id = mo.variant_id
    where mo.sales_order_id = ${id} order by mo.created_at`

  // Herkunft in beide Richtungen: die Reparatur, aus der dieses Angebot
  // entstand (repair_orders.sales_order_id), und ein Quellbeleg über origin
  // (z. B. ein Vorgang) — beides als Weg zurück (Betreiber 2026-10-01).
  const reparaturen = await sql<{ id: string; number: string }[]>`
    select id, number from repair_orders where sales_order_id = ${id} order by created_at`

  // BUG/00014: „Keine Fertigung nötig" war eine Behauptung — auch dann, wenn
  // eine Position sehr wohl eine Stückliste hat und nur die Route fehlt.
  // sales_order_fertigungslage nennt genau diese Fälle mit Grund.
  const fertigungslage = await sql<
    { variant_id: string; bezeichnung: string; grund: string | null }[]
  >`select variant_id, bezeichnung, grund from sales_order_fertigungslage(${id})
    where grund is not null`

  // Kundenrechnungen (0115) zu diesem Auftrag — entstehen mit der Lieferung.
  const rechnungen = await sql<
    { id: string; nummer: string; art: string; status: string; rechnungsdatum: string; zahlungsart: string | null; brutto: number }[]
  >`
    select id, nummer, art::text as art, status::text as status, rechnungsdatum::text as rechnungsdatum, zahlungsart, brutto
    from kundenrechnungen where sales_order_id = ${id} order by created_at`

  const shipments = await sql<
    {
      id: string
      shipment_number: string
      state: string
      tracking_url: string
      picking_id: string | null
      picking_number: string | null
    }[]
  >`
    select s.id, s.shipment_number, s.state, s.tracking_url,
           p.id as picking_id, p.number as picking_number
    from shipments s
    left join stock_pickings p on p.id = s.picking_id
    where s.sales_order_id = ${id} order by s.created_at`

  const products = await sql<{ id: string; label: string }[]>`
    select pv.id, coalesce(pv.display_name, pt.name) ||
           coalesce(' · ' || pv.sku, '') as label
    from product_variants pv join product_templates pt on pt.id = pv.template_id
    where pv.active and pt.can_be_sold and pt.active
    order by label limit 500`

  const editable = order.state !== 'cancel' && !order.locked
  // Statusleiste (2026-10-18, M1): Belegzustände aus dem Prozess „verkauf",
  // dazu Lieferung und Rechnung als Folgestufen — sie haben keinen eigenen
  // Zustand am Auftrag, stehen aber für den Kunden im Mittelpunkt.
  const mengeGesamt = lines.reduce((sum, l) => sum + Number(l.qty), 0)
  const mengeGeliefert = lines.reduce((sum, l) => sum + Math.min(Number(l.qty_delivered), Number(l.qty)), 0)
  const gueltigeRechnungen = rechnungen.filter((r) => r.art === 'rechnung' && r.status !== 'storniert')
  const folgestufen =
    order.state === 'sale' || order.state === 'done'
      ? [
          {
            name: 'Geliefert',
            stand: (order.delivery_status === 'full' ? 'erledigt' : order.delivery_status === 'pending' ? 'offen' : 'aktuell') as
              'erledigt' | 'aktuell' | 'offen',
          },
          {
            name: 'Berechnet',
            // Nur eine Stufe ist aktuell: berechnet wird mit der Lieferung —
            // erst nach der letzten Lieferung ist „Berechnet" dran bzw. fertig.
            stand: (order.delivery_status !== 'full'
              ? 'offen'
              : gueltigeRechnungen.length > 0
                ? 'erledigt'
                : 'aktuell') as 'erledigt' | 'aktuell' | 'offen',
          },
          // 0166: Muster und Leihgabe werden nicht berechnet — die Stufe entfällt.
        ].filter((stufe) => stufe.name !== 'Berechnet' || !order.ohne_berechnung)
      : []
  // Option (c), 0129: Positionen ändert bei Shop-Aufträgen Shopify, bei B2B nur bis zur ersten Lieferung.
  const [{ grund: positionenGrund }] = await sql<{ grund: string | null }[]>`
    select sales_order_positionen_aenderbar(${id}) as grund`
  const positionenAenderbar = editable && !positionenGrund
  // Ohne Berechnung (0166): Muster/Leihgabe ist änderbar, solange nichts geliefert oder berechnet ist.
  const [{ grund: ohneBerechnungGrund }] = await sql<{ grund: string | null }[]>`
    select sales_order_ohne_berechnung_aenderbar(${id}) as grund`
  const ohneBerechnungAenderbar = editable && !ohneBerechnungGrund
  const ohneBerechnungName = order.ohne_berechnung === 'leihgabe' ? 'Leihgabe' : 'Kostenfreies Muster'

  // Lieferstatus-Schild als Weg: genau eine offene (oder überhaupt nur eine)
  // Lieferung → direkt dorthin, sonst die Transfers des Auftrags.
  const lieferungen = pickings.filter((p) => p.kind === 'delivery')
  const offeneLieferungen = lieferungen.filter((p) => p.state !== 'done' && p.state !== 'cancel')
  const lieferstatusHref =
    offeneLieferungen.length === 1
      ? `/lager/${offeneLieferungen[0].id}`
      : lieferungen.length === 1
        ? `/lager/${lieferungen[0].id}`
        : lieferungen.length > 1
          ? `/lager?auftrag=${id}${offeneLieferungen.length > 0 ? '' : '&offen=0'}`
          : undefined
  const quelleHref = herkunftHref(order.origin_model, order.origin_id)
  // Die Lieferung, deren Sendung „Adresse prüfen" bei DHL prüft: die (erste)
  // offene — ohne offene Lieferung gibt es nichts mehr zu verschicken.
  const adressLieferung = offeneLieferungen[0] ?? null

  return (
    <>
      <PageHeader
        title={
          <>
            <span className="mono">{order.number}</span>
            {order.shopify_order_name && (
              <span className="mono muted"> · {order.shopify_order_name}</span>
            )}
          </>
        }
        subtitle={
          <>
            <Link href={`/kontakte/${order.partner_id}`}>{order.partner_name}</Link> ·{' '}
            <span className="mono">{date(order.order_date)}</span>
            {order.source === 'shopify' && <> · aus Shopify importiert</>}
            {order.origin_label && (
              <>
                {' '}· entstanden aus{' '}
                {quelleHref ? (
                  <Link className="mono" href={quelleHref}>{order.origin_label}</Link>
                ) : (
                  <span className="mono">{order.origin_label}</span>
                )}
              </>
            )}
            {reparaturen.map((r) => (
              <span key={r.id}>
                {' '}· Angebot zu Reparatur{' '}
                <Link className="mono" href={`/reparatur/${r.id}`}>{r.number}</Link>
              </span>
            ))}
            {order.historisch && <> · Historie (ohne Lieferung/Fertigung)</>}
          </>
        }
        actions={
          <>
            {/* Sperre: Leuchte plus Wort statt grauem Chip. */}
            {order.locked && (
              <span className="actions nowrap" style={{ gap: 6, flexWrap: 'nowrap' }}>
                <span className="led warn" />
                <span className="mono-label">Gesperrt</span>
              </span>
            )}
            {(order.state === 'draft' || order.state === 'sent') && (
              <ActionButton title="Bestätigt das Angebot als Auftrag; Lieferung und nötige Fertigung entstehen." className="primary" action={confirmOrder.bind(null, id)}>
                Bestätigen
              </ActionButton>
            )}
            {order.state === 'sale' && order.locked && (
              <ActionButton title="Gibt den gesperrten Auftrag wieder zum Bearbeiten frei." action={setLocked.bind(null, id, false)}>Entsperren</ActionButton>
            )}
            {/* Retoure (0119): gelieferte Shop-Ware zurücknehmen — Erstattung bleibt im Shop. */}
            {shopAuftrag && ['partial', 'full'].includes(order.delivery_status) && Number(retoureRest) > 0 && (
              <Link title="Öffnet das Formular für eine Retoure zu diesem Auftrag." className="btn" href={`/versand/retouren/neu?auftrag=${id}`}>Retoure anlegen</Link>
            )}
            {retouren.map((r) => (
              <Link key={r.id} className="btn small" href={`/versand/retouren/${r.id}`} title="Retoure zu diesem Auftrag">
                {r.nummer}
              </Link>
            ))}
            {/* Seltenes und Zerstörendes im ⋯-Menü (2026-10-18, M5). Storno
                führt bei Shop-Aufträgen Shopify (2026-10-02): im Shopify-Admin
                stornieren (mit Erstattung); der Webhook storniert hier samt
                Lieferung, Fertigung und Label. */}
            {(order.state !== 'cancel' || !shopAuftrag) && (
              <MehrMenue>
                {order.state === 'sale' && !order.locked && (
                  <ActionButton title="Sperrt den bestätigten Auftrag gegen Änderungen." action={setLocked.bind(null, id, true)}>Auftrag sperren</ActionButton>
                )}
                {!shopAuftrag && (order.state === 'cancel' || order.state === 'sent') && (
                  <ActionButton title="Holt den stornierten oder versendeten Beleg zurück in den Entwurf." action={resetToDraft.bind(null, id)}>Auf Angebot zurücksetzen</ActionButton>
                )}
                {order.state !== 'cancel' && shopAuftrag && (
                  shopUrl ? (
                    <a
                      className="btn danger"
                      href={shopUrl}
                      target="_blank"
                      rel="noopener"
                      title="Öffnet den Shopify-Admin für Storno und Erstattung — KRNL storniert danach von selbst."
                    >
                      In Shopify stornieren ↗
                    </a>
                  ) : (
                    <span className="muted small" title="SHOPIFY_SHOP_DOMAIN fehlt — deshalb kein Link">
                      Storno in Shopify
                    </span>
                  )
                )}
                {order.state !== 'cancel' && !shopAuftrag && (
                  <ActionButton title="Storniert den Auftrag samt offenen Lieferungen, Fertigung und DHL-Labels."
                    className="danger"
                    action={cancelOrder.bind(null, id)}
                    confirm="Auftrag wirklich stornieren? Offene Lieferungen, nicht begonnene Fertigung und DHL-Labels werden storniert."
                  >
                    Stornieren …
                  </ActionButton>
                )}
              </MehrMenue>
            )}
          </>
        }
      />

      <Statusleiste
        prozessCode="verkauf"
        art="sale"
        zustand={order.state}
        danach={folgestufen}
        hinweis={
          order.delivery_status === 'partial' || order.delivery_status === 'started'
            ? `${qty(mengeGeliefert)} von ${qty(mengeGesamt)} Stück geliefert — der Rest folgt mit der offenen Lieferung.`
            : undefined
        }
      />

      {/* Fulfillment-Halt (0134): gesetzt und aufgehoben wird nur im Shop. */}
      {order.shopify_halt && order.state !== 'cancel' && (
        <div className="notice danger">
          <span className="led warn" /> <strong>In Shopify angehalten</strong>
          {order.shopify_halt_seit ? ` seit ${date(order.shopify_halt_seit)}` : ''}:{' '}
          {[order.shopify_halt_grund, order.shopify_halt_notiz].filter(Boolean).join(': ') || 'ohne Angabe'} — der
          Versand ist gesperrt, die Reservierung bleibt. Freigeben in Shopify, KRNL zieht nach.
        </div>
      )}
      {!order.shopify_halt && order.shopify_halt_notiz && order.delivery_status !== 'full' && order.state !== 'cancel' && (
        <div className="notice info">
          War in Shopify angehalten — Hinweis fürs Packen: {order.shopify_halt_notiz}
        </div>
      )}

      {/* Zahlung offen (0135): reserviert beim Eingang, Versand erst nach Zahlung. */}
      {shopAuftrag && zahlungOffen(order.shopify_zahlstatus) && order.state === 'sale' && order.delivery_status !== 'full' && (
        <div className="notice warn">
          <span className="led warn" /> <strong>Zahlung laut Shopify offen</strong> — die Ware ist reserviert, der
          Versand ist gesperrt, bis Shopify den Zahlungseingang meldet.
        </div>
      )}

      {/* Ohne Berechnung (0166): Ablauf wie immer, nur ohne Rechnung. */}
      {order.ohne_berechnung && order.state !== 'cancel' && (
        <div className="notice info">
          <strong>{ohneBerechnungName}</strong> — die Ware geht ohne Berechnung raus, es entsteht keine Rechnung.
          Fertigung, Lieferung und Versand laufen wie bei jedem Auftrag. Der Preis der Positionen bleibt als Warenwert
          stehen (Zolldokument bei Auslandssendungen).
          {order.ohne_berechnung === 'leihgabe' && <> Die Rückgabe verfolgt KRNL nicht — bitte selbst nachhalten.</>}
        </div>
      )}

      {order.locked && (
        <div className="notice info">
          Der Auftrag ist gesperrt und kann nicht geändert werden. Zum Bearbeiten bitte entsperren.
        </div>
      )}

      <div style={{ marginBottom: 12 }}>
        <TagEditor model="sales_order" recordId={id} path={`/verkauf/${id}`} />
      </div>

      {/* Kennzahlenreihe: .stat mit Mono-Typenschild statt drei Kartenkopfleisten. */}
      <div className="grid-3" style={{ marginBottom: 16 }}>
        <div className="card" style={{ marginBottom: 0 }}>
          <div className="stat">
            <div className="label">Lieferstatus</div>
            <div style={{ marginTop: 6 }}>
              <Badge
                state={order.delivery_status}
                kind="delivery"
                href={lieferstatusHref}
                title={
                  lieferungen.length > 1
                    ? `${lieferungen.length} Lieferungen, davon ${offeneLieferungen.length} offen`
                    : undefined
                }
              />
            </div>
          </div>
        </div>
        {/* Bewusst keine Abrechnungs-Kachel: ein Kundenrechnungs-Modul gibt es
            (noch) nicht — invoice_status bleibt als Faktum am Beleg, aber ohne
            Modul dahinter wäre die Anzeige ein Signal ins Leere. Kommt ein
            AR-Modul, kommt die Kachel mit prozessschritt_aktiv() zurück. */}
        <div className="card" style={{ marginBottom: 0 }}>
          <div className="stat">
            <div className="label">Lieferadresse</div>
            <div className="small" style={{ marginTop: 6 }}>
              {order.ship_name ?? (
                <Link href={`/kontakte/${order.partner_id}`}>{order.partner_name}</Link>
              )}
              <br />
              {order.ship_street} {order.ship_house_number}
              <br />
              {/* PLZ und Ländercode sind Codes, Ort bleibt Fließtext. */}
              <span className="mono">{order.ship_zip}</span> {order.ship_city}{' '}
              <span className="mono">{order.ship_country_code}</span>
            </div>
            {/* Adresse prüfen (2026-10-01): an der offenen Lieferung, mit
                demselben DHL-Request wie das Label — nur validate=true. */}
            {adressLieferung && (
              <div style={{ marginTop: 8 }}>
                <ActionButton
                  className="small"
                  action={adressePruefen.bind(null, adressLieferung.id)}
                  disabled={!dhlConfigured()}
                  title={
                    dhlConfigured()
                      ? `DHL prüft die Sendung von ${adressLieferung.number} samt Adresse, ohne Label`
                      : 'DHL ist nicht konfiguriert'
                  }
                >
                  Adresse prüfen
                </ActionButton>
              </div>
            )}
          </div>
        </div>
        {order.source === 'shopify' && order.shopify_order_id && (
          <div className="info-panel">
            <div className="display-head">
              <span>Shopify-Verknüpfung</span>
              <span>ID</span>
            </div>
            <div className="mono" style={{ fontSize: 15, color: 'var(--text)' }}>
              {shopUrl ? (
                <a href={shopUrl} target="_blank" rel="noopener" style={{ color: 'inherit' }} title="Im Shopify-Admin öffnen">
                  {order.shopify_order_name ?? 'Shopify'} ↗
                </a>
              ) : (
                (order.shopify_order_name ?? '—')
              )}
            </div>
            <div className="mono small">{order.shopify_order_id}</div>
          </div>
        )}
      </div>

      <Card title="Details">
        <ActionForm action={updateOrderHeader.bind(null, id)}>
          <div className="row">
            <label className="field">
              <span>Verkäufer</span>
              <Auswahl name="user_id" defaultValue={kopf.user_id ?? ''} disabled={!editable}>
                <option value="">—</option>
                {benutzer.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Kundenreferenz</span>
              <input name="client_order_ref" defaultValue={kopf.client_order_ref ?? ''} disabled={!editable} />
            </label>
            <label className="field">
              <span>Zugesagter Liefertermin</span>
              <input
                type="date"
                name="commitment_date"
                defaultValue={isoDatum(kopf.commitment_date)}
                disabled={!editable}
              />
            </label>
            <label className="field">
              <span>Angebot gültig bis</span>
              <input
                type="date"
                name="validity_date"
                defaultValue={isoDatum(kopf.validity_date)}
                disabled={!editable}
              />
            </label>
            <label className="field">
              <span>Zahlungsbedingung</span>
              <Auswahl name="payment_term_id" defaultValue={kopf.payment_term_id ?? ''} disabled={!editable}>
                <option value="">—</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Incoterm</span>
              <Auswahl name="incoterm_code" defaultValue={kopf.incoterm_code ?? ''} disabled={!editable}>
                <option value="">—</option>
                {incoterms.map((i) => (
                  <option key={i.code} value={i.code}>{i.code} — {i.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Incoterm-Ort</span>
              <input name="incoterm_location" defaultValue={kopf.incoterm_location ?? ''} disabled={!editable} />
            </label>
            {/* Ohne Berechnung (0166): bei Shop-Aufträgen gar nicht, sonst
                änderbar, bis etwas geliefert oder berechnet ist. */}
            {!shopAuftrag && (
              <label
                className="field"
                title={
                  ohneBerechnungAenderbar
                    ? 'Kostenfreies Muster (Presse, Influencer) oder Leihgabe: die Ware geht ohne Berechnung raus, es entsteht keine Rechnung. Fertigung, Lieferung und Versand laufen normal.'
                    : (ohneBerechnungGrund ?? 'Der Auftrag ist gesperrt oder storniert.')
                }
              >
                <span>Abrechnung</span>
                <Auswahl name="ohne_berechnung" defaultValue={order.ohne_berechnung ?? 'normal'} disabled={!ohneBerechnungAenderbar}>
                  <option value="normal">Normal (mit Rechnung)</option>
                  <option value="muster">Kostenfreies Muster</option>
                  <option value="leihgabe">Leihgabe</option>
                </Auswahl>
              </label>
            )}
            {editable && (
              <div className="shrink field">
                <button title="Speichert Verkäufer, Referenz, Termine, Zahlungsbedingung, Incoterm und Abrechnung." type="submit">Speichern</button>
              </div>
            )}
          </div>
        </ActionForm>
      </Card>

      <Card title="Positionen" tight>
        {lines.length === 0 ? (
          <Empty>Noch keine Positionen.</Empty>
        ) : (
          <TableWrap karten>
            <table>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th className="num">Menge</th>
                  <th>Einheit</th>
                  <th className="num">Geliefert</th>
                  <th className="num">Einzelpreis</th>
                  <th className="num">MwSt.</th>
                  <th className="num">Netto</th>
                  {positionenAenderbar && <th />}
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>
                      {l.variant_id ? (
                        <Link href={`/produkte/variante/${l.variant_id}`}>{l.name}</Link>
                      ) : (
                        l.name
                      )}
                      {/* Nummerierte Auflage (0144): welche Nummer dieses Stück trägt. */}
                      {l.auflage && <div><span className="badge info">{l.auflage}</span></div>}
                    </td>
                    <td className="num">{qty(l.qty)}</td>
                    <td>{l.uom}</td>
                    <td className="num">
                      {/* Vollständig geliefert zeigt die Leuchte, nicht die Farbe der Zahl. */}
                      <span
                        className="nowrap"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                      >
                        <span
                          className={
                            Number(l.qty_delivered) >= Number(l.qty) ? 'led ok' : 'led off'
                          }
                        />
                        <span className="mono">{qty(l.qty_delivered)}</span>
                      </span>
                    </td>
                    <td className="num">
                      {money(l.price_unit, order.currency)}
                      {Number(l.discount) > 0 && <div className="small muted">− {qty(l.discount)} % Rabatt</div>}
                    </td>
                    <td className="num">{qty(l.tax_rate)} %</td>
                    <td className="num">{money(l.subtotal, order.currency)}</td>
                    {positionenAenderbar && (
                      <td className="num">
                        {l.sperrgrund ? (
                          <span className="small muted" title={l.sperrgrund}>
                            —
                          </span>
                        ) : (
                          <ActionButton title="Entfernt die Position aus dem Auftrag; eine offene Lieferung zieht nach." className="small danger" action={removeLine.bind(null, id, l.id)}>
                            Entfernen
                          </ActionButton>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              {/* Summenzeilen: Kennzahlen-Labels als Typenschild, die Gesamtsumme
                  trennt eine Linie ab — keine Fettung. */}
              <tfoot>
                <tr>
                  <td colSpan={6} className="num mono-label">Netto</td>
                  <td className="num">{money(order.net, order.currency)}</td>
                  {positionenAenderbar && <td />}
                </tr>
                <tr>
                  <td colSpan={6} className="num mono-label">MwSt.</td>
                  <td className="num">{money(order.tax, order.currency)}</td>
                  {positionenAenderbar && <td />}
                </tr>
                <tr style={{ borderTop: '2px solid var(--border-strong)' }}>
                  <td colSpan={6} className="num mono-label">Gesamt</td>
                  <td className="num">{money(order.gross, order.currency)}</td>
                  {positionenAenderbar && <td />}
                </tr>
                {Number(order.versandkosten) > 0 && (
                  <tr>
                    <td colSpan={6} className="num mono-label">zzgl. Versand netto (Shopify)</td>
                    <td className="num muted">{money(order.versandkosten, order.currency)}</td>
                    {positionenAenderbar && <td />}
                  </tr>
                )}
              </tfoot>
            </table>
          </TableWrap>
        )}

        {editable && positionenGrund && (
          <div className="small muted" style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
            {shopAuftrag ? (
              <>
                Positionen ändert Shopify — KRNL übernimmt Änderungen automatisch samt Lieferung und Fertigung.{' '}
                {shopUrl ? (
                  <a href={shopUrl} target="_blank" rel="noopener">In Shopify bearbeiten ↗</a>
                ) : (
                  <span title="SHOPIFY_SHOP_DOMAIN fehlt — deshalb kein Link">Bearbeiten im Shopify-Admin</span>
                )}
              </>
            ) : (
              positionenGrund
            )}
          </div>
        )}

        {positionenAenderbar && (
          <div style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
            <ActionForm action={addLine.bind(null, id)}>
              <div className="row">
                <label className="field" style={{ flex: 3 }}>
                  <span>Produkt</span>
                  <Auswahl nachladen="variante-verkauf" kurzanlage={kurzArtikel(user, 'verkauf')} name="variant_id" required>
                    <option value="">— auswählen —</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </Auswahl>
                </label>
                <label className="field">
                  <span>Menge</span>
                  <input type="number" name="qty" step="0.001" min="0.001" defaultValue={1} required />
                </label>
                <label className="field">
                  <span>Preis (optional)</span>
                  <input type="number" name="price_unit" step="0.01" placeholder="aus Produkt" />
                </label>
                <div className="shrink field">
                  <button title="Fügt das Produkt mit Menge und Preis als Position hinzu." className="primary" type="submit">Position hinzufügen</button>
                </div>
              </div>
            </ActionForm>
          </div>
        )}
      </Card>

      <div className="grid-2">
        <Card
          title={`Lieferungen (${pickings.length})`}
          actions={
            pickings.length > 1 ? (
              <Link className="small" href={`/lager?auftrag=${id}&offen=0`}>als Transferliste</Link>
            ) : null
          }
          tight
        >
          {pickings.length === 0 ? (
            <Empty>Noch keine Lieferung. Sie entsteht beim Bestätigen.</Empty>
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Nummer</th>
                    <th>Art</th>
                    <th>Status</th>
                    <th>Datum</th>
                  </tr>
                </thead>
                <tbody>
                  {pickings.map((p) => (
                    <tr key={p.id}>
                      <td className="mono"><Link href={`/lager/${p.id}`}>{p.number}</Link></td>
                      <td className="small">{p.type_name}</td>
                      <td>
                        <Badge state={p.state} kind="picking" href={`/lager/${p.id}`} />
                        {p.extern !== null && (
                          <span className="small muted" title="Versand außerhalb von KRNL — der Shop meldet das Fulfillment">
                            {' '}extern{p.extern ? ` · ${p.extern}` : ''}
                          </span>
                        )}
                      </td>
                      <td className="mono nowrap">{date(p.date_done)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>

        <Card
          title={`Fertigungsaufträge (${mos.length})`}
          actions={
            mos.length > 1 ? (
              <Link className="small" href={`/fertigung?auftrag=${id}`}>in der Fertigung</Link>
            ) : null
          }
          tight
        >
          {mos.length === 0 ? (
            fertigungslage.length === 0 ? (
              <Empty>Keine Fertigung nötig.</Empty>
            ) : (
              <div className="notice warn" style={{ margin: 12 }}>
                <p style={{ marginTop: 0 }}>
                  Es entsteht <strong>kein</strong> Fertigungsauftrag, obwohl diese
                  Positionen fertigbar wären:
                </p>
                <ul style={{ margin: '0 0 8px', paddingLeft: 18 }}>
                  {fertigungslage.map((f) => (
                    <li key={f.variant_id}>
                      <Link href={`/produkte/variante/${f.variant_id}`}>{f.bezeichnung}</Link>
                      {' — '}
                      {f.grund}
                    </li>
                  ))}
                </ul>
                <span className="muted small">
                  Automatisch angelegt wird nur, was beide Routen trägt: „fertigen" und
                  „auf Bestellung fertigen" — plus eine auflösbare Stückliste. Am Produkt
                  ändern, dann den Auftrag erneut bestätigen.
                </span>
              </div>
            )
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Nummer</th>
                    <th>Produkt</th>
                    <th className="num">Menge</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {mos.map((m) => (
                    <tr key={m.id}>
                      <td className="mono"><Link href={`/fertigung/${m.id}`}>{m.number}</Link></td>
                      <td><Link href={`/produkte/${m.template_id}`}>{m.product}</Link></td>
                      <td className="num">{qty(m.qty_to_produce)}</td>
                      <td><Badge state={m.state} kind="mo" href={`/fertigung/${m.id}`} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      </div>

      {rechnungen.length > 0 && (
        <Card title="Rechnungen" tight>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Datum</th>
                  <th>Zahlungsart</th>
                  <th>Status</th>
                  <th className="num">Betrag</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rechnungen.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">
                      <span className="actions" style={{ gap: 6 }}>
                        <Link href={`/verkauf/rechnungen/${r.id}`}>{r.nummer}</Link>
                        {r.art === 'gutschrift' && <span className="badge info">Gutschrift</span>}
                      </span>
                    </td>
                    <td className="mono">{date(r.rechnungsdatum)}</td>
                    <td className="muted">{r.zahlungsart ?? '—'}</td>
                    <td><Badge state={r.status} kind="kundenrechnung" href={`/verkauf/rechnungen/${r.id}`} /></td>
                    <td className="num">{r.art === 'gutschrift' ? `− ${money(r.brutto)}` : money(r.brutto)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <a title="Öffnet den Beleg als PDF in einem neuen Tab." className="btn small" href={`/api/verkauf/rechnung/${r.id}`} target="_blank" rel="noreferrer">PDF</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {shipments.length > 0 && (
        <Card title="Sendungen" tight>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Sendungsnummer</th>
                  <th>Lieferung</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {shipments.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">
                      <a href={s.tracking_url} target="_blank" rel="noreferrer">{s.shipment_number}</a>
                    </td>
                    <td className="mono small">
                      {s.picking_id ? (
                        <Link href={`/lager/${s.picking_id}`}>{s.picking_number}</Link>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td><Badge state={s.state} kind="shipment" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      <MailVerlauf modell="sales_order" recordId={id} />

      <RecordComments model="sales_order" recordId={id} path={`/verkauf/${id}`} />
    </>
  )
}
