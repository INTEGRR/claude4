import { sql } from '@/db/client'
import { requireArea } from '@/modules/auth'
import { Card, Empty, PageHeader, Ueberfaellig } from '@/components/ui'
import { date as datum, heuteBerlin, isoDatum, plural, ueberfaellig as ueberfaelligSeit } from '@/modules/shared/format'
import { VerfolgungKurz } from '@/components/sendungsverfolgung'
import type { Ereignis, VerfolgungStatus } from '@/modules/versand/track17-logik'
import Link from 'next/link'

export const dynamic = 'force-dynamic'

/**
 * Wareneingangskalender (BUG/00004): der Lagerist sieht, was wann ankommt —
 * Wochenansicht über die offenen Eingangs-Transfers. Der Termin kommt aus
 * scheduled_date (von der Bestellung synchronisiert: bestätigte ETA vor
 * Schätzung), Überfälliges steht rot obenan, Sendungen sind verlinkt.
 */

interface Eingang {
  id: string
  number: string
  state: string
  vendor: string | null
  vendor_id: string | null
  bestellung: string | null
  bestellung_id: string | null
  eta_bestaetigt: string | null
  carrier: string | null
  tracking_number: string | null
  tracking_url: string | null
  termin: string | null
  positionen: number
  // Zulauf-Sendungsverfolgung (0112): Stand laut 17TRACK und wann zuletzt gefragt.
  v_status: VerfolgungStatus | null
  v_sub_status: string | null
  v_ereignis: Ereignis | null
  v_abgefragt: string | null
  v_via: 'registrierung' | 'abruf' | 'webhook' | 'manuell' | null
  v_fehler: string | null
}

const WOCHENTAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag']


function EingangsKarte({ e, heute }: { e: Eingang; heute: string }) {
  const ueberfaellig = ueberfaelligSeit(e.termin, false, heute) !== null
  const bestaetigt = e.eta_bestaetigt != null && e.eta_bestaetigt === e.termin
  return (
    <div
      className="info-panel"
      style={{ marginBottom: 6, ...(ueberfaellig ? { borderColor: 'var(--danger)' } : {}) }}
    >
      <div className="small">
        <span className={`led ${ueberfaellig ? 'warn' : bestaetigt ? 'ok' : 'off'}`} />{' '}
        <Link className="mono" href={`/lager/${e.id}`}>{e.number}</Link>
        {e.vendor && (
          <>
            {' '}·{' '}
            {e.vendor_id ? <Link href={`/kontakte/${e.vendor_id}`}>{e.vendor}</Link> : e.vendor}
          </>
        )}
      </div>
      <div className="small muted">
        {e.bestellung && e.bestellung_id && (
          <>
            <Link className="mono" href={`/einkauf/${e.bestellung_id}`}>{e.bestellung}</Link> ·{' '}
          </>
        )}
        {plural(e.positionen, 'Position', 'Positionen')}
        {bestaetigt ? ' · bestätigt' : e.termin ? ' · geschätzt' : ''}{' '}
        <Ueberfaellig termin={e.termin} erledigt={false} />
      </div>
      {(e.carrier || e.tracking_number) && (
        <div className="small muted">
          {e.carrier}
          {e.tracking_number && (
            <>
              {e.carrier ? ' · ' : ''}
              {e.tracking_url ? (
                <a href={e.tracking_url} target="_blank" rel="noreferrer">
                  <span className="mono">{e.tracking_number}</span>
                </a>
              ) : (
                <span className="mono">{e.tracking_number}</span>
              )}
            </>
          )}
        </div>
      )}
      {e.v_status && (
        <VerfolgungKurz
          v={{
            status: e.v_status,
            sub_status: e.v_sub_status,
            letztes_ereignis: e.v_ereignis,
            zuletzt_abgefragt_am: e.v_abgefragt,
            zuletzt_abgefragt_via: e.v_via,
            registrierung_fehler: e.v_fehler,
          }}
        />
      )}
    </div>
  )
}

export default async function ZulaufPage({
  searchParams,
}: {
  searchParams: Promise<{ w?: string }>
}) {
  await requireArea('lager')
  const { w } = await searchParams
  const offset = Number.isFinite(Number(w)) ? Number(w) : 0

  const eingaenge = await sql<Eingang[]>`
    select p.id, p.number, p.state,
           part.name as vendor, p.partner_id as vendor_id,
           po.number as bestellung, po.id as bestellung_id,
           po.eta_confirmed::text as eta_bestaetigt,
           po.carrier, po.tracking_number, po.tracking_url,
           coalesce(po.eta_confirmed::text, p.scheduled_date::date::text) as termin,
           (select count(*) from stock_moves m
             where m.picking_id = p.id and m.state <> 'cancel')::int as positionen,
           v.status as v_status, v.sub_status as v_sub_status, v.letztes_ereignis as v_ereignis,
           v.zuletzt_abgefragt_am::text as v_abgefragt, v.zuletzt_abgefragt_via as v_via,
           v.registrierung_fehler as v_fehler
    from stock_pickings p
    join operation_types ot on ot.id = p.operation_type_id and ot.kind = 'receipt'
    left join partners part on part.id = p.partner_id
    left join purchase_orders po
      on p.origin_model = 'purchase_order' and po.id = p.origin_id
    -- Die aktive Verfolgung der Bestellung (0112), sonst die jüngste.
    left join lateral (
      select * from sendungsverfolgung sv
      where sv.modell = 'purchase_order' and sv.record_id = po.id
      order by sv.aktiv desc, sv.created_at desc limit 1) v on true
    where p.state not in ('done', 'cancel')
    order by termin nulls last, p.number`

  // Wochenraster: Montag der angezeigten Woche in UTC — dieselbe Basis, auf
  // der auch die Termine (date-Spalten) liegen.
  const jetzt = new Date()
  const heute = heuteBerlin(jetzt)
  const montag = new Date(jetzt)
  montag.setUTCDate(jetzt.getUTCDate() - ((jetzt.getUTCDay() + 6) % 7) + offset * 7)
  const tage = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(montag)
    d.setUTCDate(montag.getUTCDate() + i)
    return isoDatum(d)
  })

  // Reparaturen, deren Gerät unterwegs ist: Retourenlabel raus, Paket noch
  // nicht da. Ohne Termin (Retouren haben keine ETA) — deshalb eine eigene
  // Karte statt eines Kalendereintrags. Der Scan der Sendungsnummer am
  // Wareneingang führt zum Auftrag und öffnet „Gerät eingegangen".
  const ruecksendungen = await sql<
    {
      id: string
      number: string
      kunde: string
      kunde_id: string
      shipment_number: string | null
      emailed_at: string | null
      label_am: string | null
    }[]
  >`
    select r.id, r.number, p.name as kunde, p.id as kunde_id,
           rl.shipment_number, rl.emailed_at, rl.created_at as label_am
    from repair_orders r
    join partners p on p.id = r.partner_id
    left join lateral (
      select shipment_number, emailed_at, created_at from return_labels
      where repair_order_id = r.id order by created_at desc limit 1
    ) rl on true
    where r.state = 'awaiting_device'
    order by rl.created_at nulls last, r.number`

  // Kunden-Retouren (0119), deren Ware unterwegs ist: genehmigt, Label raus.
  const retourenUnterwegs = await sql<
    { id: string; nummer: string; kunde: string; kunde_id: string; shipment_number: string | null; emailed_at: string | null }[]
  >`
    select r.id, r.nummer, p.name as kunde, p.id as kunde_id, rl.shipment_number, rl.emailed_at
    from retouren r
    join partners p on p.id = r.partner_id
    left join lateral (
      select shipment_number, emailed_at from return_labels
      where retoure_id = r.id order by created_at desc limit 1
    ) rl on true
    where r.status = 'genehmigt'
    order by r.genehmigt_am nulls last, r.nummer`

  const ueberfaellige = eingaenge.filter((e) => ueberfaelligSeit(e.termin, false, heute) !== null)
  const ohneTermin = eingaenge.filter((e) => e.termin == null)
  const jeTag = new Map<string, Eingang[]>(tage.map((t) => [t, []]))
  for (const e of eingaenge) {
    if (e.termin != null && jeTag.has(e.termin)) jeTag.get(e.termin)!.push(e)
  }

  return (
    <>
      <PageHeader
        title="Zulauf"
        subtitle="Erwartete Wareneingänge und Reparatur-Rücksendungen — Termine kommen von der Bestellung (bestätigte ETA vor Schätzung)"
        actions={
          <>
            <Link title="Zeigt den Zulauf der Vorwoche." className="btn" href={`/lager/zulauf?w=${offset - 1}`}>← Vorwoche</Link>
            <Link title="Zeigt den Zulauf der aktuellen Woche." className="btn" href="/lager/zulauf" aria-current={offset === 0 ? 'page' : undefined}>
              Heute
            </Link>
            <Link title="Zeigt den Zulauf der Folgewoche." className="btn" href={`/lager/zulauf?w=${offset + 1}`}>Folgewoche →</Link>
          </>
        }
      />

      {ueberfaellige.length > 0 && (
        <Card title={`Überfällig (${ueberfaellige.length})`}>
          <div className="grid-3">
            {ueberfaellige.map((e) => (
              <div key={e.id}>
                <div className="small muted" style={{ marginBottom: 2 }}>
                  erwartet {datum(e.termin)}
                </div>
                <EingangsKarte e={e} heute={heute} />
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card
        title={`Woche ${datum(tage[0])} – ${datum(tage[6])}`}
        tight
      >
        {eingaenge.length === 0 ? (
          <Empty>Keine offenen Wareneingänge.</Empty>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(7, minmax(150px, 1fr))',
                gap: 0,
                minWidth: 1050,
              }}
            >
              {tage.map((t, i) => (
                <div
                  key={t}
                  style={{
                    padding: 10,
                    borderLeft: i > 0 ? '1px solid var(--border)' : undefined,
                    background: t === heute ? 'var(--surface-2)' : undefined,
                    minHeight: 140,
                  }}
                >
                  <div className="mono-label" style={{ marginBottom: 8 }}>
                    {WOCHENTAGE[i]}
                    <br />
                    <span className={t === heute ? '' : 'muted'}>{datum(t)}</span>
                  </div>
                  {jeTag.get(t)!.map((e) => (
                    <EingangsKarte key={e.id} e={e} heute={heute} />
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>

      {ruecksendungen.length > 0 && (
        <Card title={`Erwartete Reparatur-Rücksendungen (${ruecksendungen.length})`}>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            Kundengeräte mit gesendetem Retourenlabel. Beim Eingang die DHL-Sendungsnummer
            oder die RMA-Nummer scannen — der Auftrag springt auf „Gerät eingegangen".
            Keine Bestandsbuchung: das Gerät gehört dem Kunden.
          </p>
          <div className="grid-3">
            {ruecksendungen.map((r) => (
              <div key={r.id} className="info-panel" style={{ marginBottom: 6 }}>
                <div className="small">
                  <span className={`led ${r.emailed_at ? 'ok' : 'warn'}`} />{' '}
                  <Link className="mono" href={`/reparatur/${r.id}?schritt=eingang`}>{r.number}</Link>
                  {' '}· <Link href={`/kontakte/${r.kunde_id}`}>{r.kunde}</Link>
                </div>
                <div className="small muted">
                  {r.shipment_number ? (
                    <>Retoure <span className="mono">{r.shipment_number}</span></>
                  ) : (
                    'noch kein Retourenlabel'
                  )}
                  {r.emailed_at
                    ? ` · Label gemailt ${datum(r.emailed_at)}`
                    : r.label_am
                      ? ' · Mail in Warteschlange'
                      : ''}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {retourenUnterwegs.length > 0 && (
        <Card title={`Erwartete Kunden-Retouren (${retourenUnterwegs.length})`}>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            Genehmigte Rücksendungen. Beim Eingang die DHL-Sendungsnummer oder die Retourennummer scannen —
            die Retoure springt auf „Ware eingegangen", gebucht wird erst mit der Prüfung.
          </p>
          <div className="grid-3">
            {retourenUnterwegs.map((r) => (
              <div key={r.id} className="info-panel" style={{ marginBottom: 6 }}>
                <div className="small">
                  <span className={`led ${r.emailed_at ? 'ok' : 'warn'}`} />{' '}
                  <Link className="mono" href={`/versand/retouren/${r.id}?schritt=eingang`}>{r.nummer}</Link>
                  {' '}· <Link href={`/kontakte/${r.kunde_id}`}>{r.kunde}</Link>
                </div>
                <div className="small muted">
                  {r.shipment_number ? <>Retoure <span className="mono">{r.shipment_number}</span></> : 'ohne Retourenlabel'}
                  {r.emailed_at ? ` · Label gemailt ${datum(r.emailed_at)}` : ''}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {ohneTermin.length > 0 && (
        <Card title={`Ohne Termin (${ohneTermin.length})`}>
          <p className="small muted" style={{ margin: '0 0 8px' }}>
            Diese Eingänge haben keinen Liefertermin — an der Bestellung ETA pflegen, dann
            erscheinen sie im Kalender.
          </p>
          <div className="grid-3">
            {ohneTermin.map((e) => (
              <EingangsKarte key={e.id} e={e} heute={heute} />
            ))}
          </div>
        </Card>
      )}
    </>
  )
}
