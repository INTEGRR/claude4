import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import Link from 'next/link'
import { sql } from '@/db/client'
import { Badge, Card, Empty, HaltMarke, PageHeader, TableWrap, Ueberfaellig } from '@/components/ui'
import { date } from '@/modules/shared/format'
import { UUID, herkunftHref } from './herkunft'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { Seiten } from '@/components/seiten'
import { einstellung } from '@/modules/einstellungen/lesen'
import { Filterleiste, SortKopf, SortWahl } from '@/components/filterleiste'
import { hrefFuer } from '@/modules/listen/adresse'
import { schemaVon } from '@/modules/listen/typen'
import { istGefiltert } from '@/modules/listen/zustand'
import { leisteLaden } from '@/modules/listen/seite-laden'
import { LAGER_TRANSFERS } from '@/modules/lager/transfers-definition'
import { lagerTransfers } from '@/modules/lager/transferliste'

export const dynamic = 'force-dynamic'

const KINDS = [
  { key: undefined, label: 'Alle' },
  { key: 'receipt', label: 'Wareneingänge' },
  { key: 'delivery', label: 'Warenausgänge' },
  { key: 'internal', label: 'Interne Transfers' },
]

export default async function LagerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await requireArea('lager')
  // Werker-Sicht (2026-11-29): Bestand und Inventur nur fürs Büro.
  const siehtBestand = canAccess(user.rollen, 'bestand', user.befugnisse)
  const params = await searchParams
  const { art, offen, auftrag: auftragRoh } = params as { art?: string; offen?: string; auftrag?: string; ueberfaellig?: string }
  const seite = seitenParameter(params)
  // Filterleiste (Entscheidungslog 2026-12-06): per Einstellung, Standard aus.
  // Aus = die Seite wie bisher (Art-Schilder, Überfällig, nur offene).
  if ((await einstellung<{ lager?: boolean }>('filterleiste')).lager === true) {
    return <TransfersMitLeiste params={params} seite={seite} siehtBestand={siehtBestand} />
  }
  const onlyOpen = offen !== '0'
  // „Überfällig" (F4): offen und Termin vor heute (Berlin).
  const nurUeberfaellig = (params as { ueberfaellig?: string }).ueberfaellig === '1'
  // Filter „Transfers zum Auftrag" (Querverweis aus dem Verkauf, z. B. vom
  // Lieferstatus-Schild): nur gültige UUIDs — Unsinn in der Adresszeile
  // wäre sonst ein 500 statt einer leeren Liste.
  const auftrag = auftragRoh && UUID.test(auftragRoh) ? auftragRoh : undefined

  const [auftragKopf] = auftrag
    ? await sql<{ id: string; number: string; shopify_order_name: string | null }[]>`
        select id, number, shopify_order_name from sales_orders where id = ${auftrag}`
    : []

  const rows = await sql<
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
      lines: number
      halt: string | null
    }[]
  >`
    select count(*) over () as gesamt, p.id, p.number, ot.kind, ot.name as type_name, p.state,
           part.name as partner, p.partner_id, p.origin_model, p.origin_id, p.origin_label,
           p.scheduled_date,
           -- Im Shop angehalten (0134, Entscheidungslog 2026-12-06): offene Lieferung zu angehaltenem,
           -- nicht storniertem Auftrag — Grund und Notiz für die rote Marke.
           (select coalesce(nullif(concat_ws(': ', hso.shopify_halt_grund, hso.shopify_halt_notiz), ''), 'ohne Angabe')
              from sales_orders hso
             where p.origin_model = 'sales_order' and hso.id = p.origin_id
               and hso.shopify_halt and hso.state <> 'cancel'
               and ot.kind = 'delivery' and p.state not in ('done', 'cancel')) as halt,
           (select count(*) from stock_moves m where m.picking_id = p.id)::int as lines
    from stock_pickings p
    join operation_types ot on ot.id = p.operation_type_id
    left join partners part on part.id = p.partner_id
    where (${art ?? null}::text is null or ot.kind = ${art ?? null}::picking_kind)
      and (${onlyOpen} = false or p.state not in ('done', 'cancel'))
      and (not ${nurUeberfaellig} or (p.state not in ('done', 'cancel')
                                     and p.scheduled_date < date_trunc('day', now() at time zone 'Europe/Berlin')))
      and (${auftrag ?? null}::uuid is null
           or (p.origin_model = 'sales_order' and p.origin_id = ${auftrag ?? null}::uuid))
    order by p.scheduled_date desc, p.number desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(rows)

  // Adresse mit den übrigen Filtern — Art, Zustand und Auftrag bleiben beim
  // Umschalten erhalten.
  const href = (f: { art?: string; offen: boolean; auftrag?: string; ueberfaellig?: boolean }) => {
    const q = new URLSearchParams()
    if (f.art) q.set('art', f.art)
    if (!f.offen) q.set('offen', '0')
    if (f.auftrag) q.set('auftrag', f.auftrag)
    if (f.ueberfaellig) q.set('ueberfaellig', '1')
    const s = q.toString()
    return s ? `/lager?${s}` : '/lager'
  }

  return (
    <>
      <PageHeader
        title="Transfers"
        subtitle="Wareneingänge, Warenausgänge und interne Umlagerungen"
        actions={
          siehtBestand ? (
            <>
              <Link title="Öffnet die Bestandsübersicht." className="btn" href="/lager/bestand">Bestand</Link>
              <Link title="Öffnet die Inventur zum Erfassen und Buchen von Zählungen." className="btn" href="/lager/inventur">Inventur</Link>
            </>
          ) : undefined
        }
      />

      {auftrag && (
        <div className="notice info">
          <span className="led" style={{ background: 'var(--info)' }} /> Gefiltert auf Auftrag{' '}
          {auftragKopf ? (
            <Link className="mono" href={`/verkauf/${auftragKopf.id}`}>
              {auftragKopf.number}
              {auftragKopf.shopify_order_name ? ` · ${auftragKopf.shopify_order_name}` : ''}
            </Link>
          ) : (
            <span className="muted">(nicht gefunden)</span>
          )}
          {' '}·{' '}
          <Link href={href({ art, offen: onlyOpen })}>Filter aufheben</Link>
        </div>
      )}

      <Card tight>
        <div className="actions" style={{ padding: 12 }}>
          {KINDS.map((k) => {
            const aktiv = art === k.key
            return (
              <Link title="Filtert die Transfers nach dieser Art."
                key={k.label}
                href={href({ art: k.key, offen: onlyOpen, auftrag })}
                className="btn small"
                aria-current={aktiv ? 'page' : undefined}
              >
                <span className={aktiv ? 'led on' : 'led off'} />
                {k.label}
              </Link>
            )
          })}
          <Link title="Schaltet den Filter auf überfällige offene Transfers ein oder aus."
            href={href({ art, offen: onlyOpen, auftrag, ueberfaellig: !nurUeberfaellig })}
            className="btn small"
            aria-current={nurUeberfaellig ? 'page' : undefined}
          >
            <span className={nurUeberfaellig ? 'led on' : 'led off'} />
            Überfällig
          </Link>
          <span className="mono-label" style={{ marginLeft: 'auto' }}>
            <span className={onlyOpen ? 'led on' : 'led off'} /> {onlyOpen ? 'nur offene' : 'alle Zustände'}
          </span>
          <Link title="Schaltet zwischen nur offenen und allen Transfers um." href={href({ art, offen: !onlyOpen, auftrag })} className="btn small">
            {onlyOpen ? 'Auch erledigte zeigen' : 'Nur offene zeigen'}
          </Link>
        </div>

        {rows.length === 0 ? (
          <Empty>
            {auftrag && onlyOpen
              ? 'Keine offenen Transfers zu diesem Auftrag — „Auch erledigte zeigen" blendet die erledigten ein.'
              : 'Keine Transfers.'}
          </Empty>
        ) : (
          <TableWrap karten>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Art</th>
                  <th>Partner</th>
                  <th>Quellbeleg</th>
                  <th className="num">Positionen</th>
                  <th>Status</th>
                  <th>Termin</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const quelle = herkunftHref(r.origin_model, r.origin_id)
                  return (
                    <tr key={r.id}>
                      <td className="mono"><Link href={`/lager/${r.id}`}>{r.number}</Link></td>
                      <td>{r.type_name}</td>
                      <td>
                        {r.partner && r.partner_id ? (
                          <Link href={`/kontakte/${r.partner_id}`}>{r.partner}</Link>
                        ) : (
                          (r.partner ?? <span className="muted">—</span>)
                        )}
                      </td>
                      <td className="mono small">
                        {r.origin_label && quelle ? (
                          <Link href={quelle}>{r.origin_label}</Link>
                        ) : (
                          (r.origin_label ?? '—')
                        )}
                      </td>
                      <td className="num">{r.lines}</td>
                      <td>
                        {/* Im Shop angehalten (Entscheidungslog 2026-12-06): rote Marke, Statusmarke neutral. */}
                        <Badge state={r.state} kind="picking" href={`/lager/${r.id}`} neutral={!!r.halt} />
                        <HaltMarke grund={r.halt} />
                      </td>
                      <td className="nowrap mono small">
                        {date(r.scheduled_date)}{' '}
                        <Ueberfaellig termin={r.scheduled_date} erledigt={r.state === 'done' || r.state === 'cancel'} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/lager" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}

/**
 * /lager mit der Filterleiste (Schritt 4, Entscheidungslog 2026-12-06):
 * gefiltert in der Datenbank vor limit/offset, in einer Nur-Lese-Transaktion
 * mit Zeitlimit 5 s. „Nur offene" bleibt die Vorgabe — `offen=0` ist ein
 * Umschalter der Seite (fremder Parameter), den jede Filteränderung mitnimmt.
 */
async function TransfersMitLeiste({
  params,
  seite,
  siehtBestand,
}: {
  params: Record<string, string | string[] | undefined>
  seite: ReturnType<typeof seitenParameter>
  siehtBestand: boolean
}) {
  const def = LAGER_TRANSFERS
  const alleZustaende = params.offen === '0'
  const kontext = { umschalter: { offen: alleZustaende ? '0' : '' } }
  const leiste = await leisteLaden(def, params, seite, (db, zustand) => lagerTransfers(db, zustand, seite, kontext), kontext)
  const umschalten = hrefFuer(
    '/lager',
    schemaVon(def),
    leiste.zustand,
    [...leiste.fremde.filter(([k]) => k !== 'offen'), ...(alleZustaende ? [] : ([['offen', '0']] as [string, string][]))],
  )
  const kopf = (k: string, text: string) => (
    <SortKopf definition={def} pfad="/lager" zustand={leiste.zustand} fremde={leiste.fremde} schluessel={k}>
      {text}
    </SortKopf>
  )
  return (
    <>
      <PageHeader
        title="Transfers"
        subtitle="Wareneingänge, Warenausgänge und interne Umlagerungen"
        actions={
          siehtBestand ? (
            <>
              <Link title="Öffnet die Bestandsübersicht." className="btn" href="/lager/bestand">Bestand</Link>
              <Link title="Öffnet die Inventur zum Erfassen und Buchen von Zählungen." className="btn" href="/lager/inventur">Inventur</Link>
            </>
          ) : undefined
        }
      />
      <Card tight>
        <Filterleiste
          definition={LAGER_TRANSFERS}
          pfad="/lager"
          zaehlung={leiste.zaehlung}
          treffer={leiste.treffer}
          zustand={leiste.zustand}
          fremde={leiste.fremde}
          ignoriert={leiste.ignoriert}
          produktBaum={leiste.zaehlung.baum}
          einheit={['Transfer', 'Transfers']}
        />
        <div className="actions small" style={{ padding: '0 12px 8px' }}>
          <span className="mono-label">
            <span className={alleZustaende ? 'led off' : 'led on'} /> {alleZustaende ? 'alle Zustände' : 'nur offene'}
          </span>
          <Link title="Schaltet zwischen nur offenen und allen Transfers um — die Filter bleiben." href={umschalten} className="btn small" scroll={false}>
            {alleZustaende ? 'Nur offene zeigen' : 'Auch erledigte zeigen'}
          </Link>
        </div>
        {leiste.rows.length === 0 ? (
          <Empty>
            {leiste.zeitlimit
              ? 'Die Liste wurde nach 5 Sekunden abgebrochen — bitte enger filtern.'
              : !alleZustaende
                ? 'Keine offenen Transfers zu diesen Filtern — „Auch erledigte zeigen" blendet die erledigten ein.'
                : istGefiltert(leiste.zustand)
                  ? 'Kein Transfer passt zu diesen Filtern.'
                  : 'Keine Transfers.'}
          </Empty>
        ) : (
          <>
            <SortWahl definition={def} pfad="/lager" zustand={leiste.zustand} fremde={leiste.fremde} />
            <TableWrap karten>
              <table>
                <thead>
                  <tr>
                    <th>{kopf('nummer', 'Nummer')}</th>
                    <th>{kopf('art', 'Art')}</th>
                    <th>{kopf('partner', 'Partner')}</th>
                    <th>{kopf('quelle', 'Quellbeleg')}</th>
                    <th className="num">{kopf('positionen', 'Positionen')}</th>
                    <th>{kopf('status', 'Status')}</th>
                    <th>{kopf('termin', 'Termin')}</th>
                  </tr>
                </thead>
                <tbody>
                  {leiste.rows.map((r) => {
                    const quelle = herkunftHref(r.origin_model, r.origin_id)
                    return (
                      <tr key={r.id}>
                        <td className="mono"><Link href={`/lager/${r.id}`}>{r.number}</Link></td>
                        <td>{r.type_name}</td>
                        <td>
                          {r.partner && r.partner_id ? (
                            <Link href={`/kontakte/${r.partner_id}`}>{r.partner}</Link>
                          ) : (
                            (r.partner ?? <span className="muted">—</span>)
                          )}
                        </td>
                        <td className="mono small">
                          {r.origin_label && quelle ? <Link href={quelle}>{r.origin_label}</Link> : (r.origin_label ?? '—')}
                        </td>
                        <td className="num">{r.lines}</td>
                        <td>
                          {/* Im Shop angehalten (Entscheidungslog 2026-12-06): rote Marke, Statusmarke neutral. */}
                          <Badge state={r.state} kind="picking" href={`/lager/${r.id}`} neutral={!!r.halt} />
                          <HaltMarke grund={r.halt} />
                        </td>
                        <td className="nowrap mono small">
                          {date(r.scheduled_date)}{' '}
                          <Ueberfaellig termin={r.scheduled_date} erledigt={r.state === 'done' || r.state === 'cancel'} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </TableWrap>
          </>
        )}
        {/* Blättern behält Filter, Sortierung und den Umschalter (alle Parameter der Adresse). */}
        <Seiten pfad="/lager" params={params} seite={seite} gesamt={leiste.treffer} />
      </Card>
    </>
  )
}
