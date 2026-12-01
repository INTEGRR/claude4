import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Badge, Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { MehrMenue } from '@/components/mehr-menue'
import { Statusleiste } from '@/components/statusleiste'
import { RecordComments } from '@/components/record-comments'
import { DokumenteKarte } from '@/components/dokumente'
import { KiVorschlaegeKarte } from '@/components/ki-vorschlaege'
import { MailThreadsKarte, WiedervorlagenKarte } from '@/components/mail-threads'
import { SendungenKarte } from '@/components/sendungen-karte'
import { Sendungsverfolgung } from '@/components/sendungsverfolgung'
import { date, isoDatum, money, qty, stueckpreis } from '@/modules/shared/format'
import {
  addPoLine,
  approvePo,
  cancelPo,
  confirmPo,
  createBill,
  lockPo,
  removePoLine,
  sendPoEmail,
  updatePoHeader,
  zulaufAbfragen,
} from '../actions'
import {
  poZahlplanSetzen,
  rateZahlen,
  verschiffungErfassen,
  zahlplanRateEntfernen,
} from '../../finanzen/actions'
import { belegLink } from '../querverweise'
import { Auswahl } from '@/components/auswahl'
import { kurzArtikel, kurzEinheiten } from '@/app/(erp)/kurzanlage'

export const dynamic = 'force-dynamic'

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireArea('einkauf')
  const { id } = await params
  // Zahlungskonditionen sind Finanzsache: die Zahlplan-Karte sieht nur, wer
  // den Finanzbereich betreten darf (Admin oder Befugnis finanzen:zugriff).
  const darfFinanzen = canAccess(user.rollen, 'finanzen', user.befugnisse)

  const [order] = await sql<
    {
      id: string
      number: string
      state: string
      vendor_id: string
      vendor: string
      vendor_email: string | null
      vendor_reference: string | null
      expected_arrival: string | null
      billing_status: string
      currency: string
      net: number
      tax: number
      gross: number
      einkaufsprojekt_id: string | null
      projekt_nummer: string | null
    }[]
  >`
    select po.*, p.name as vendor, p.email as vendor_email, t.net, t.tax, t.gross,
           ep.nummer as projekt_nummer
    from purchase_orders po
    join partners p on p.id = po.vendor_id
    left join einkaufsprojekte ep on ep.id = po.einkaufsprojekt_id
    cross join lateral purchase_order_total(po.id) t
    where po.id = ${id}`

  if (!order) notFound()

  // Zahlplan (0058): Raten mit gerechneter Fälligkeit + Plausibilitätswarnung.
  const zahlplan = darfFinanzen
    ? await sql<
        { id: string; bezeichnung: string; ausloeser: string; termin: string | null;
          versatz_tage: number; anteil_pct: number | null; betrag: number | null;
          bezahlt_am: string | null; faellig: string; betrag_eur: number; verschifft_am: string | null }[]
      >`
        select r.id, r.bezeichnung, r.ausloeser, r.termin, r.versatz_tage,
               r.anteil_pct, r.betrag, r.bezahlt_am,
               zahlplan_faelligkeit(r) as faellig, zahlplan_betrag(r) as betrag_eur,
               po.verschifft_am
        from zahlplan_raten r
        join purchase_orders po on po.id = r.purchase_order_id
        where r.purchase_order_id = ${id}
        order by r.sequence`
    : []
  const [zahlplanWarnung] = darfFinanzen
    ? await sql<{ w: string | null }[]>`select zahlplan_pruefen(${id}) as w`
    : [{ w: null }]

  // Belegsignal folgt dem Prozessschritt: abgeschalteter Rechnungsschritt
  // (Abrechnung extern) blendet Knopf und leere Rechnungs-Karte aus —
  // vorhandene Rechnungen aus früherer Zeit bleiben sichtbar.
  const [{ rechnung_aktiv: rechnungAktiv }] = await sql<{ rechnung_aktiv: boolean }[]>`
    select prozessschritt_aktiv('einkauf_wareneingang_rechnung', 'rechnung') as rechnung_aktiv`

  // Freigabepflicht: das Limit kommt aus den Einstellungen (leer = aus).
  // Der harte Riegel sitzt an der Statusmaschine — hier nur das Signal.
  const [freigabe] = await sql<
    {
      noetig: boolean
      limit: number | null
      freigegeben_von: string | null
      freigegeben_am: string | null
    }[]
  >`
    select einkauf_freigabe_noetig(${id}) as noetig,
           (select (value ->> 'einkauf_limit')::numeric from settings where key = 'freigaben') as limit,
           po.freigegeben_von, po.freigegeben_am
    from purchase_orders po where po.id = ${id}`

  const lines = await sql<
    {
      id: string
      name: string
      qty: number
      uom: string
      price_unit: number
      discount: number
      qty_received: number
      qty_billed: number
      tax_rate: number
      subtotal: number
    }[]
  >`
    select l.id, l.name, l.qty, u.name as uom, l.price_unit, l.discount,
           l.qty_received, l.qty_billed, l.tax_rate, purchase_line_subtotal(l) as subtotal
    from purchase_order_lines l join uoms u on u.id = l.uom_id
    where l.order_id = ${id} order by l.sequence`

  const kopf = (order as unknown) as {
    user_id: string | null
    payment_term_id: string | null
    incoterm_code: string | null
    priority: string
    receipt_reminder_email: boolean
    reminder_date_before_receipt: number
    eta_confirmed: string | null
    carrier: string | null
    tracking_number: string | null
    tracking_url: string | null
  }
  const benutzer = await sql<{ id: string; name: string }[]>`
    select id, name from users where active order by name`
  const terms = await sql<{ id: string; name: string }[]>`
    select id, name from payment_terms where active order by sequence, nb_days`
  const incoterms = await sql<{ code: string; name: string }[]>`
    select code, name from incoterms order by code`

  const receipts = await sql<{ id: string; number: string; state: string; date_done: string | null }[]>`
    select id, number, state, date_done from stock_pickings
    where origin_model = 'purchase_order' and origin_id = ${id} order by created_at`

  const bills = await sql<{ id: string; number: string; state: string; bill_date: string | null }[]>`
    select id, number, state, bill_date from vendor_bills
    where purchase_order_id = ${id} order by created_at`


  const products = await sql<{ id: string; label: string }[]>`
    select pv.id, coalesce(pv.display_name, pt.name) || coalesce(' · ' || pv.sku, '') as label
    from product_variants pv join product_templates pt on pt.id = pv.template_id
    where pv.active and pt.active and pt.can_be_purchased
    order by label limit 500`

  const editable = order.state === 'draft' || order.state === 'sent'

  return (
    <>
      <PageHeader
        title={<span className="mono">{order.number}</span>}
        subtitle={
          <>
            <Link href={`/einkauf/lieferanten/${order.vendor_id}`}>{order.vendor}</Link>
            {order.einkaufsprojekt_id && (
              <>
                {' '}· Projekt{' '}
                <Link className="mono" href={`/einkauf/projekte/${order.einkaufsprojekt_id}`}>
                  {order.projekt_nummer}
                </Link>
              </>
            )}
            {order.vendor_reference && (
              <> · Referenz <span className="mono">{order.vendor_reference}</span></>
            )}
            {kopf.eta_confirmed ? (
              <> · bestätigt <span className="mono">{date(kopf.eta_confirmed)}</span></>
            ) : order.expected_arrival ? (
              <> · erwartet <span className="mono">{date(order.expected_arrival)}</span></>
            ) : null}
          </>
        }
        actions={
          <>
            {/* Bestellt → Wareneingang dahinter; abgerechnet → Rechnung dahinter. */}
            <Badge
              state={order.state}
              kind="purchase"
              href={belegLink(
                receipts.filter((r) => r.state !== 'cancel').map((r) => r.id),
                (x) => `/lager/${x}`,
                '#wareneingaenge',
              )}
              title="Wareneingang öffnen"
            />
            {(rechnungAktiv || bills.length > 0) && order.billing_status !== 'nothing' && (
              <Badge
                state={order.billing_status}
                kind="billing"
                href={
                  belegLink(
                    bills.filter((b) => b.state !== 'cancel').map((b) => b.id),
                    (x) => `/einkauf/rechnungen/${x}`,
                    '#rechnungen',
                  ) ?? '#rechnungen'
                }
                title="Rechnung öffnen"
              />
            )}
            {editable && (
              <ActionButton
                action={sendPoEmail.bind(null, id)}
                title={`Erstellt die Bestell-Mail an ${order.vendor_email ?? 'den Lieferanten'} — mit Einkaufspostfach zuerst als Entwurf.`}
              >
                Per E-Mail senden
              </ActionButton>
            )}
            {editable && (
              <ActionButton title="Bestätigt die Bestellung — der Wareneingang entsteht." className="primary" action={confirmPo.bind(null, id)}>
                Bestellung bestätigen
              </ActionButton>
            )}
            {order.state === 'done' && (
              <ActionButton title="Hebt die Sperre auf — die Bestellung lässt sich wieder bearbeiten." action={lockPo.bind(null, id, false)}>Entsperren</ActionButton>
            )}
            {(order.state === 'purchase' || order.state === 'done') && rechnungAktiv && (
              <ActionButton title="Erstellt die Lieferantenrechnung als Entwurf und öffnet sie." action={createBill.bind(null, id)}>Rechnung erstellen</ActionButton>
            )}
            {/* Seltenes und Zerstörendes im ⋯-Menü (2026-10-18, M5). */}
            {order.state !== 'cancel' && (
              <MehrMenue>
                {order.state === 'purchase' && (
                  <ActionButton title="Sperrt die bestätigte Bestellung gegen Änderungen." action={lockPo.bind(null, id, true)}>Bestellung sperren</ActionButton>
                )}
                {order.state !== 'cancel' && (
                  <ActionButton title="Storniert die Bestellung samt offener Wareneingänge." className="danger" action={cancelPo.bind(null, id)} confirm="Bestellung stornieren?">
                    Stornieren …
                  </ActionButton>
                )}
              </MehrMenue>
            )}
          </>
        }
      />

      <Statusleiste
        prozessCode="einkauf_wareneingang_rechnung"
        art="purchase"
        zustand={order.state === 'done' ? 'purchase' : order.state}
        danach={
          order.state === 'purchase' || order.state === 'done'
            ? [
                {
                  name: 'Wareneingang',
                  stand: (() => {
                    const gueltig = receipts.filter((r) => r.state !== 'cancel')
                    if (gueltig.length > 0 && gueltig.every((r) => r.state === 'done')) return 'erledigt' as const
                    return gueltig.some((r) => r.state === 'done') ? ('aktuell' as const) : ('offen' as const)
                  })(),
                },
                ...(rechnungAktiv || bills.length > 0
                  ? [
                      {
                        name: 'Rechnung',
                        stand:
                          order.billing_status === 'fully_billed'
                            ? ('erledigt' as const)
                            : bills.some((b) => b.state !== 'cancel')
                              ? ('aktuell' as const)
                              : ('offen' as const),
                      },
                    ]
                  : []),
              ]
            : []
        }
      />

      {order.state === 'done' && (
        <div className="notice info">Die Bestellung ist gesperrt. Zum Bearbeiten bitte entsperren.</div>
      )}

      {/* Freigabe: Signal + Knopf. Wer freigeben darf, entscheidet der
          Torwächter über die Schritt-Befugnis; der Bestell-Riegel sitzt in
          der Datenbank — dieser Block macht beides nur sichtbar. */}
      {editable && freigabe?.noetig && (
        <div className="notice wichtig">
          <div className="row" style={{ alignItems: 'center' }}>
            <div style={{ flex: 1 }}>
              <span className="led wichtig" />{' '}
              <strong>Freigabe erforderlich:</strong> Die Bestellsumme{' '}
              <span className="mono">{money(order.net)}</span> netto liegt über dem Limit von{' '}
              <span className="mono">{money(freigabe.limit ?? 0)}</span> — ohne Freigabe lässt
              sich nicht bestellen. Positionsänderungen lassen eine Freigabe erlöschen.
            </div>
            <div className="shrink">
              <ActionButton title="Gibt die Bestellung frei — über dem Limit lässt sich sonst nicht bestellen." className="wichtig" action={approvePo.bind(null, id)}>
                Freigeben
              </ActionButton>
            </div>
          </div>
        </div>
      )}
      {editable && freigabe?.freigegeben_am && (
        <div className="notice success">
          <span className="led ok" /> Freigegeben von {freigabe.freigegeben_von} am{' '}
          {date(freigabe.freigegeben_am)}.
        </div>
      )}

      <Card title="Details">
        {/* Tippen und dann oben „Bestellung bestätigen" drücken verlor die
            Eingaben stumm (2026-10-15): deshalb der Hinweis und ein Knopf,
            der beides tut. */}
        <ActionForm action={updatePoHeader.bind(null, id)} ungespeichertHinweis>
          <div className="row">
            <label className="field">
              <span>Einkäufer</span>
              <Auswahl name="user_id" defaultValue={kopf.user_id ?? ''}>
                <option value="">—</option>
                {benutzer.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Zahlungsbedingung</span>
              <Auswahl name="payment_term_id" defaultValue={kopf.payment_term_id ?? ''}>
                <option value="">— vom Lieferanten —</option>
                {terms.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Incoterm</span>
              <Auswahl name="incoterm_code" defaultValue={kopf.incoterm_code ?? ''}>
                <option value="">—</option>
                {incoterms.map((i) => (
                  <option key={i.code} value={i.code}>{i.code} — {i.name}</option>
                ))}
              </Auswahl>
            </label>
            <label title="Kennzeichnet die Bestellung als dringend." className="shrink field">
              <input type="checkbox" name="priority" defaultChecked={kopf.priority === '1'} /> Dringend
            </label>
            <label title="Vermerkt eine Empfangserinnerung an der Bestellung — Vorlauf im Feld Tage vorher." className="shrink field">
              <input
                type="checkbox"
                name="receipt_reminder_email"
                defaultChecked={kopf.receipt_reminder_email}
              />{' '}
              Empfangserinnerung
            </label>
            <label className="field" style={{ maxWidth: 130 }}>
              <span>Tage vorher</span>
              <input
                type="number"
                name="reminder_date_before_receipt"
                min="0"
                defaultValue={kopf.reminder_date_before_receipt}
              />
            </label>
          </div>
          {/* Liefertermin und Sendung: EINMAL hier gepflegt, sichtbar am
              Wareneingangs-Transfer und im Zulauf-Kalender. Der bestätigte
              Termin gilt vor der Schätzung. */}
          <div className="row" style={{ marginTop: 8 }}>
            <label className="field">
              <span>ETA (geschätzt)</span>
              {/* timestamptz kommt als Date-Objekt, date je nach Treiber als
                  String — beides sicher auf JJJJ-MM-TT bringen. */}
              <input
                type="date"
                name="eta"
                defaultValue={
                  order.expected_arrival
                    ? isoDatum(new Date(order.expected_arrival))
                    : ''
                }
              />
            </label>
            <label className="field">
              <span>Vom Lieferanten bestätigt</span>
              <input
                type="date"
                name="eta_bestaetigt"
                defaultValue={
                  kopf.eta_confirmed
                    ? isoDatum(new Date(kopf.eta_confirmed))
                    : ''
                }
              />
            </label>
            <label className="field">
              <span>Carrier</span>
              <input name="carrier" defaultValue={kopf.carrier ?? ''} placeholder="z. B. DHL Freight" />
            </label>
            <label className="field">
              <span>Tracking-Nummer</span>
              <input name="tracking_nummer" defaultValue={kopf.tracking_number ?? ''} />
            </label>
            <label className="field" style={{ flex: 2 }}>
              <span>Tracking-Link</span>
              <input name="tracking_url" defaultValue={kopf.tracking_url ?? ''} placeholder="https://…" />
            </label>
            <div className="shrink field">
              <button title="Speichert die Details — Termine gehen an die offenen Wareneingänge." type="submit">Speichern</button>
            </div>
            {editable && (
              <div className="shrink field">
                <button type="submit" className="primary" name="weiter" value="bestaetigen" title="Speichert die Details und bestätigt die Bestellung">
                  Speichern &amp; bestätigen
                </button>
              </div>
            )}
          </div>
        </ActionForm>
        {/* Was 17TRACK zur Sendung weiß — und wann KRNL zuletzt gefragt hat (0112). */}
        <Sendungsverfolgung
          modell="purchase_order"
          recordId={id}
          nummer={kopf.tracking_number}
          abfragen={zulaufAbfragen.bind(null, id)}
        />
      </Card>

      <Card title="Positionen" tight>
        {lines.length === 0 ? (
          <Empty>Noch keine Positionen.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th className="num">Menge</th>
                  <th>Einheit</th>
                  <th className="num">Erhalten</th>
                  <th className="num">Abgerechnet</th>
                  <th className="num">Preis</th>
                  <th className="num">Rabatt</th>
                  <th className="num">Netto</th>
                  {editable && <th />}
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => {
                  // Fortschritt als LED plus Zahl ("3 / 5") statt als Farbchip:
                  // vollständig / teilweise / offen bleibt ohne Farbe lesbar.
                  const fortschritt = (ist: number) =>
                    Number(ist) >= Number(l.qty)
                      ? { led: 'ok', wort: 'vollständig' }
                      : Number(ist) > 0
                        ? { led: 'warn', wort: 'teilweise' }
                        : { led: 'off', wort: 'offen' }
                  const erhalten = fortschritt(l.qty_received)
                  const abgerechnet = fortschritt(l.qty_billed)
                  return (
                    <tr key={l.id}>
                      <td>{l.name}</td>
                      <td className="num">{qty(l.qty)}</td>
                      <td>{l.uom}</td>
                      <td className="num">
                        <span className="actions" style={{ gap: 6, justifyContent: 'flex-end' }}>
                          <span className={`led ${erhalten.led}`} title={erhalten.wort} />
                          <span className="mono nowrap">
                            {qty(l.qty_received)} / {qty(l.qty)}
                          </span>
                        </span>
                      </td>
                      <td className="num">
                        <span className="actions" style={{ gap: 6, justifyContent: 'flex-end' }}>
                          <span className={`led ${abgerechnet.led}`} title={abgerechnet.wort} />
                          <span className="mono nowrap">
                            {qty(l.qty_billed)} / {qty(l.qty)}
                          </span>
                        </span>
                      </td>
                      <td className="num">{stueckpreis(l.price_unit, order.currency)}</td>
                      <td className="num">{Number(l.discount) > 0 ? `${qty(l.discount)} %` : '—'}</td>
                      <td className="num">{money(l.subtotal, order.currency)}</td>
                      {editable && (
                        <td className="num">
                          <ActionButton title="Entfernt die Position aus der Bestellung." className="small danger" action={removePoLine.bind(null, id, l.id)}>
                            Entfernen
                          </ActionButton>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={7} className="num mono-label">Netto</td>
                  <td className="num">{money(order.net, order.currency)}</td>
                  {editable && <td />}
                </tr>
                <tr>
                  <td colSpan={7} className="num mono-label">Gesamt (brutto)</td>
                  <td className="num" style={{ fontWeight: 650 }}>{money(order.gross, order.currency)}</td>
                  {editable && <td />}
                </tr>
              </tfoot>
            </table>
          </TableWrap>
        )}

        {editable && (
          <div style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
            <ActionForm action={addPoLine.bind(null, id)}>
              <div className="row">
                <label className="field" style={{ flex: 3 }}>
                  <span>Produkt</span>
                  <Auswahl nachladen="variante-einkauf" kurzanlage={kurzArtikel(user, 'einkauf', await kurzEinheiten())} name="variant_id" required defaultValue="">
                    <option value="" disabled>— auswählen —</option>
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
                  <input type="number" name="price_unit" step="any" min={0} placeholder="aus Preisliste" />
                </label>
                <label className="field">
                  <span>Rabatt % (optional)</span>
                  <input type="number" name="discount" step="0.1" min="0" max="100" placeholder="aus Preisliste" />
                </label>
                <div className="shrink field">
                  <button title="Nimmt das Produkt in die Bestellung auf — Preis ohne Angabe aus der Preisliste." className="primary" type="submit">Hinzufügen</button>
                </div>
              </div>
            </ActionForm>
          </div>
        )}
      </Card>

      {/* Zahlplan (Finanzen): Raten mit Auslöser und gerechneter Fälligkeit.
          Der harte Zahlungspfad läuft über das Register (0058) — hier wird
          geplant und abgehakt. */}
      {darfFinanzen && (
        <div id="zahlplan">
        <Card title="Zahlplan">
          {zahlplanWarnung.w && (
            <div className="notice warn" style={{ marginBottom: 10 }}>{zahlplanWarnung.w}</div>
          )}
          {zahlplan.length > 0 && (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Rate</th>
                    <th>Fällig bei</th>
                    <th>Fällig am</th>
                    <th style={{ textAlign: 'right' }}>Betrag</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {zahlplan.map((r) => (
                    <tr key={r.id}>
                      <td>{r.bezeichnung}</td>
                      <td className="muted">
                        {{ bestellung: 'Bestellung', verschiffung: 'Verschiffung',
                           ankunft: 'Ankunft', termin: 'Termin' }[r.ausloeser]}
                        {r.versatz_tage > 0 ? ` +${r.versatz_tage} T` : ''}
                      </td>
                      <td className="mono muted">{date(r.faellig)}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{money(r.betrag_eur)}</td>
                      <td>
                        {r.bezahlt_am ? (
                          <><span className="led ok" /> bezahlt am {date(r.bezahlt_am)}</>
                        ) : (
                          <><span className="led warn" /> offen</>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {!r.bezahlt_am && (
                          <span className="actions" style={{ justifyContent: 'flex-end' }}>
                            <ActionButton title="Erfasst die Rate als heute bezahlt — Betrag laut Zahlplan." className="small" action={rateZahlen.bind(null, r.id)}>
                              Bezahlt
                            </ActionButton>
                            <ActionButton title="Entfernt die unbezahlte Rate aus dem Zahlplan." className="small danger" action={zahlplanRateEntfernen.bind(null, r.id)}>
                              Entfernen
                            </ActionButton>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
          {editable && (
            <div style={{ marginTop: zahlplan.length > 0 ? 12 : 0 }}>
              <ActionForm action={poZahlplanSetzen.bind(null, id)}>
                <div className="row" style={{ alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <label className="field shrink">
                    <span>Anzahlung (%)</span>
                    <input type="number" name="anzahlung_pct" defaultValue={30} min={0} max={100} style={{ width: 110 }} />
                  </label>
                  <label className="field shrink">
                    <span>Rest fällig bei</span>
                    <Auswahl name="rest_ausloeser" defaultValue="verschiffung">
                      <option value="verschiffung">Verschiffung</option>
                      <option value="ankunft">Ankunft</option>
                      <option value="termin">Termin</option>
                    </Auswahl>
                  </label>
                  <label className="field shrink">
                    <span>Rest-Termin (optional)</span>
                    <input type="date" name="rest_termin" />
                  </label>
                  <div className="shrink field">
                    <button title="Setzt den Zahlplan aus Anzahlung und Rest — unbezahlte Raten werden ersetzt." className="small" type="submit">
                      {zahlplan.length > 0 ? 'Zahlplan neu setzen' : 'Zahlplan anlegen'}
                    </button>
                  </div>
                </div>
              </ActionForm>
            </div>
          )}
          <div className="row" style={{ alignItems: 'flex-end', marginTop: 10, flexWrap: 'wrap' }}>
            <ActionForm action={verschiffungErfassen.bind(null, id)}>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <label className="field shrink">
                  <span>Verschifft am</span>
                  <input
                    type="date"
                    name="verschifft_am"
                    defaultValue={zahlplan[0]?.verschifft_am
                      ? isoDatum(new Date(zahlplan[0].verschifft_am))
                      : undefined}
                  />
                </label>
                <div className="shrink field">
                  <button title="Speichert den Verschiffungstag — Auslöser für Raten bei Verschiffung." className="small" type="submit">Speichern</button>
                </div>
              </div>
            </ActionForm>
          </div>
        </Card>
        </div>
      )}

      <div className="grid-2">
        <div id="wareneingaenge">
        <Card title={`Wareneingänge (${receipts.length})`} tight>
          {receipts.length === 0 ? (
            <Empty>Entsteht beim Bestätigen der Bestellung.</Empty>
          ) : (
            <TableWrap>
              <table>
                <tbody>
                  {receipts.map((r) => (
                    <tr key={r.id}>
                      <td className="mono"><Link href={`/lager/${r.id}`}>{r.number}</Link></td>
                      <td><Badge state={r.state} kind="picking" href={`/lager/${r.id}`} /></td>
                      <td className="mono nowrap">{date(r.date_done)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
        </div>

        {(rechnungAktiv || bills.length > 0) && (
        <div id="rechnungen">
        <Card title={`Rechnungen (${bills.length})`} tight>
          {bills.length === 0 ? (
            <Empty>Noch keine Rechnung.</Empty>
          ) : (
            <TableWrap>
              <table>
                <tbody>
                  {bills.map((b) => (
                    <tr key={b.id}>
                      <td className="mono">
                        <Link href={`/einkauf/rechnungen/${b.id}`}>{b.number}</Link>
                      </td>
                      <td><Badge state={b.state} kind="bill" href={`/einkauf/rechnungen/${b.id}`} /></td>
                      <td className="mono nowrap">{date(b.bill_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
        </div>
        )}
      </div>

      <SendungenKarte purchaseOrderId={id} />
      <KiVorschlaegeKarte purchaseOrderId={id} pfad={`/einkauf/${id}`} />
      <MailThreadsKarte purchaseOrderId={id} />
      <WiedervorlagenKarte modell="purchase_order" recordId={id} pfad={`/einkauf/${id}`} />
      <DokumenteKarte modell="purchase_order" recordId={id} />
      <RecordComments model="purchase_order" recordId={id} path={`/einkauf/${id}`} />
    </>
  )
}
