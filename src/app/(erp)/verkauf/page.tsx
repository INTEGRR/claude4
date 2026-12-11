import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import Link from 'next/link'
import { sql } from '@/db/client'
import { Badge, Card, Empty, HaltMarke, PageHeader, TableWrap } from '@/components/ui'
import { date, money } from '@/modules/shared/format'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { GroesseBehalten, Seiten } from '@/components/seiten'
import { einstellung } from '@/modules/einstellungen/lesen'
import { Filterleiste, SortKopf, SortWahl } from '@/components/filterleiste'
import { istGefiltert } from '@/modules/listen/zustand'
import { fuerRechte } from '@/modules/listen/rechte'
import { leisteLaden } from '@/modules/listen/seite-laden'
import { VERKAUF_AUFTRAEGE } from '@/modules/verkauf/auftraege-definition'
import { verkaufAuftraege } from '@/modules/verkauf/auftragsliste'

export const dynamic = 'force-dynamic'

interface Row {
  id: string
  number: string
  state: string
  locked: boolean
  ohne_berechnung: 'muster' | 'leihgabe' | null
  delivery_status: string
  source: string
  shopify_order_name: string | null
  partner_id: string
  partner_name: string
  order_date: string
  gross: number
  open_mos: number
  lieferungen: number
  lieferungen_offen: number
  lieferung_id: string | null
  halt: string | null
}

/**
 * Wohin das Lieferstatus-Schild führt (Betreiber 2026-10-01: Status sind
 * Wege): genau eine offene Lieferung → direkt dorthin; keine offene, aber
 * genau eine überhaupt → zu ihr; sonst die Transfers des Auftrags.
 */
function lieferungHref(r: Pick<Row, 'id' | 'lieferungen' | 'lieferungen_offen' | 'lieferung_id'>): string | undefined {
  if (r.lieferungen === 0) return undefined
  if (r.lieferung_id && (r.lieferungen_offen === 1 || r.lieferungen === 1)) {
    return `/lager/${r.lieferung_id}`
  }
  return `/lager?auftrag=${r.id}${r.lieferungen_offen > 0 ? '' : '&offen=0'}`
}

export default async function VerkaufPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await requireArea('verkauf')
  const params = await searchParams
  const { status, q } = params as { status?: string; q?: string }
  const seite = seitenParameter(params)
  // Filterleiste (Entscheidungslog 2026-12-06): per Einstellung, Standard aus.
  // Aus = die Seite wie bisher (Status-Schilder mit Zählern, Suche).
  if ((await einstellung<{ verkauf?: boolean }>('filterleiste')).verkauf === true) {
    return <VerkaufMitLeiste params={params} seite={seite} kosten={canAccess(user.rollen, 'kosten', user.befugnisse)} />
  }

  const rows = await sql<Row[]>`
    select count(*) over () as gesamt, so.id, so.number, so.state, so.locked, so.ohne_berechnung, so.delivery_status,
           so.source, so.shopify_order_name, so.partner_id, p.name as partner_name, so.order_date,
           (select gross from sales_order_total(so.id)) as gross,
           (select count(*) from manufacturing_orders mo
             where mo.sales_order_id = so.id and mo.state not in ('done','cancel'))::int as open_mos,
           coalesce(lf.anzahl, 0) as lieferungen,
           coalesce(lf.offen, 0) as lieferungen_offen,
           lf.ziel as lieferung_id,
           -- Im Shop angehalten (0134, Entscheidungslog 2026-12-06): Grund und Notiz für die rote Marke.
           case when so.shopify_halt and so.state <> 'cancel'
                then coalesce(nullif(concat_ws(': ', so.shopify_halt_grund, so.shopify_halt_notiz), ''), 'ohne Angabe') end as halt
    from sales_orders so
    join partners p on p.id = so.partner_id
    -- Warenausgänge des Auftrags (Index origin_model/origin_id): Anzahl,
    -- davon offen, und das Sprungziel — die offene zuerst, sonst die jüngste.
    left join lateral (
      select count(*)::int as anzahl,
             (count(*) filter (where sp.state not in ('done', 'cancel')))::int as offen,
             (array_agg(sp.id order by (sp.state in ('done', 'cancel')), sp.scheduled_date desc))[1] as ziel
      from stock_pickings sp
      join operation_types ot on ot.id = sp.operation_type_id and ot.kind = 'delivery'
      where sp.origin_model = 'sales_order' and sp.origin_id = so.id
    ) lf on true
    where (${status ?? null}::text is null or so.state = ${status ?? null}::sale_state)
      and (${q ?? null}::text is null
           or so.number ilike ${'%' + (q ?? '') + '%'}
           or coalesce(so.shopify_order_name, '') ilike ${'%' + (q ?? '') + '%'}
           or p.name ilike ${'%' + (q ?? '') + '%'})
    order by so.order_date desc, so.number desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(rows)

  // Zähler je Filter (2026-10-18, M11): wie viele Belege dahinter stehen.
  const zaehler = new Map(
    (await sql<{ state: string; n: number }[]>`
      select state::text as state, count(*)::int as n from sales_orders group by state`).map((r) => [r.state, r.n]),
  )
  const filters = [
    { key: undefined, label: 'Alle' },
    { key: 'draft', label: 'Angebote' },
    { key: 'sale', label: 'Aufträge' },
    { key: 'cancel', label: 'Storniert' },
  ]

  return (
    <>
      <PageHeader
        title="Verkaufsaufträge"
        subtitle="Aufträge aus Shopify und manuell erfasste Aufträge"
        actions={
          <>
            <Link title="Öffnet die Liste der Kundenrechnungen." className="btn" href="/verkauf/rechnungen">Rechnungen</Link>
            <Link title="Öffnet das Formular für einen neuen Auftrag." className="btn primary" href="/verkauf/neu">
              + Neuer Auftrag
            </Link>
          </>
        }
      />

      <Card tight>
        <div className="actions" style={{ padding: 12 }}>
          {filters.map((f) => (
            // Aktiver Filter: einheitliches Filter-Schild (aria-current, 2026-10-18, M11) —
            // nicht als gefüllte Primärtaste, Orange bleibt der echten Primäraktion vorbehalten.
            <Link title="Zeigt in der Liste nur die Belege dieser Auswahl."
              key={f.label}
              href={f.key ? `/verkauf?status=${f.key}` : '/verkauf'}
              className="btn small"
              aria-current={status === f.key ? 'page' : undefined}
            >
              {f.label}{' '}
              <span className="filter-zahl">
                {f.key ? (zaehler.get(f.key) ?? 0) : [...zaehler.values()].reduce((a, b) => a + b, 0)}
              </span>
            </Link>
          ))}
          <form className="actions" style={{ marginLeft: 'auto', gap: 6 }}>
            <span className="mono-label">Suche</span>
            <GroesseBehalten params={params} />
            <input
              type="search"
              name="q"
              aria-label="Suche nach Nummer oder Kunde"
              placeholder="Nummer oder Kunde"
              defaultValue={q ?? ''}
              style={{ width: 240 }}
            />
          </form>
        </div>

        {rows.length === 0 ? (
          <Empty>Keine Aufträge gefunden.</Empty>
        ) : (
          <TableWrap karten>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Kunde</th>
                  <th>Datum</th>
                  <th>Status</th>
                  <th>Lieferung</th>
                  <th>Fertigung</th>
                  <th className="num">Summe</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">
                      <Link href={`/verkauf/${r.id}`}>{r.number}</Link>
                      {r.shopify_order_name && (
                        <span className="muted small"> · {r.shopify_order_name}</span>
                      )}
                      {/* Sperre ist ein Betriebszustand: Leuchte plus Wort, nicht nur ein graues Chip. */}
                      {r.ohne_berechnung && <span className="badge info" style={{ marginLeft: 6 }}>{r.ohne_berechnung === 'leihgabe' ? 'Leihgabe' : 'Muster'}</span>}
                      {r.locked && (
                        <span className="nowrap" style={{ marginLeft: 8 }}>
                          <span className="led warn" /> <span className="mono-label">Gesperrt</span>
                        </span>
                      )}
                    </td>
                    <td><Link href={`/kontakte/${r.partner_id}`}>{r.partner_name}</Link></td>
                    <td className="mono nowrap">{date(r.order_date)}</td>
                    <td>
                      {/* Im Shop angehalten (Entscheidungslog 2026-12-06): rote Marke, Statusmarke neutral. */}
                      <Badge state={r.state} kind="sale" href={`/verkauf/${r.id}`} neutral={!!r.halt} />
                      <HaltMarke grund={r.halt} />
                    </td>
                    <td>
                      <Badge
                        state={r.delivery_status}
                        kind="delivery"
                        href={lieferungHref(r)}
                        title={
                          r.lieferungen > 1
                            ? `${r.lieferungen} Lieferungen, davon ${r.lieferungen_offen} offen`
                            : undefined
                        }
                      />
                    </td>
                    <td>
                      {r.open_mos > 0 ? (
                        <Link
                          className="badge warn"
                          href={`/fertigung?auftrag=${r.id}`}
                          title="Fertigungsaufträge dieses Auftrags"
                        >
                          {r.open_mos} offen
                        </Link>
                      ) : (
                        <span className="muted small">—</span>
                      )}
                    </td>
                    <td className="num nowrap">{money(r.gross)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/verkauf" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}

/**
 * /verkauf mit der Filterleiste (Schritt 4, Entscheidungslog 2026-12-06):
 * Ansichten, Schnellsuche, Filter je Feld — gefiltert in der Datenbank vor
 * limit/offset, in einer Nur-Lese-Transaktion mit Zeitlimit 5 s. Die Summe
 * als Filter/Sortierung nur mit dem Recht 'kosten' (die Spalte bleibt).
 */
async function VerkaufMitLeiste({
  params,
  seite,
  kosten,
}: {
  params: Record<string, string | string[] | undefined>
  seite: ReturnType<typeof seitenParameter>
  kosten: boolean
}) {
  const def = fuerRechte(VERKAUF_AUFTRAEGE, { kosten })
  const leiste = await leisteLaden(def, params, seite, (db, zustand) => verkaufAuftraege(db, zustand, seite, def))
  const kopf = (k: string, text: string) =>
    def.sortierungen.some((s) => s.schluessel === k) ? (
      <SortKopf definition={def} pfad="/verkauf" zustand={leiste.zustand} fremde={leiste.fremde} schluessel={k}>
        {text}
      </SortKopf>
    ) : (
      text
    )
  return (
    <>
      <PageHeader
        title="Verkaufsaufträge"
        subtitle="Aufträge aus Shopify und manuell erfasste Aufträge"
        actions={
          <>
            <Link title="Öffnet die Liste der Kundenrechnungen." className="btn" href="/verkauf/rechnungen">Rechnungen</Link>
            <Link title="Öffnet das Formular für einen neuen Auftrag." className="btn primary" href="/verkauf/neu">
              + Neuer Auftrag
            </Link>
          </>
        }
      />
      <Card tight>
        <Filterleiste
          definition={def}
          pfad="/verkauf"
          zaehlung={leiste.zaehlung}
          treffer={leiste.treffer}
          zustand={leiste.zustand}
          fremde={leiste.fremde}
          ignoriert={leiste.ignoriert}
          produktBaum={leiste.zaehlung.baum}
          einheit={['Auftrag', 'Aufträge']}
        />
        {leiste.rows.length === 0 ? (
          <Empty>
            {leiste.zeitlimit
              ? 'Die Liste wurde nach 5 Sekunden abgebrochen — bitte enger filtern.'
              : istGefiltert(leiste.zustand)
                ? 'Kein Auftrag passt zu diesen Filtern.'
                : 'Keine Aufträge gefunden.'}
          </Empty>
        ) : (
          <>
            <SortWahl definition={def} pfad="/verkauf" zustand={leiste.zustand} fremde={leiste.fremde} />
            <TableWrap karten>
              <table>
                <thead>
                  <tr>
                    <th>{kopf('nummer', 'Nummer')}</th>
                    <th>{kopf('kunde', 'Kunde')}</th>
                    <th>{kopf('bestelldatum', 'Datum')}</th>
                    <th>{kopf('status', 'Status')}</th>
                    <th>{kopf('lieferstatus', 'Lieferung')}</th>
                    <th>Fertigung</th>
                    <th className="num">{kopf('summe', 'Summe')}</th>
                  </tr>
                </thead>
                <tbody>
                  {leiste.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="mono">
                        <Link href={`/verkauf/${r.id}`}>{r.number}</Link>
                        {r.shopify_order_name && <span className="muted small"> · {r.shopify_order_name}</span>}
                        {r.ohne_berechnung && <span className="badge info" style={{ marginLeft: 6 }}>{r.ohne_berechnung === 'leihgabe' ? 'Leihgabe' : 'Muster'}</span>}
                        {r.locked && (
                          <span className="nowrap" style={{ marginLeft: 8 }}>
                            <span className="led warn" /> <span className="mono-label">Gesperrt</span>
                          </span>
                        )}
                      </td>
                      <td><Link href={`/kontakte/${r.partner_id}`}>{r.partner_name}</Link></td>
                      <td className="mono nowrap">{date(r.order_date)}</td>
                      <td>
                        {/* Im Shop angehalten (Entscheidungslog 2026-12-06): rote Marke, Statusmarke neutral. */}
                        <Badge state={r.state} kind="sale" href={`/verkauf/${r.id}`} neutral={!!r.halt} />
                        <HaltMarke grund={r.halt} />
                      </td>
                      <td>
                        <Badge
                          state={r.delivery_status}
                          kind="delivery"
                          href={lieferungHref(r)}
                          title={r.lieferungen > 1 ? `${r.lieferungen} Lieferungen, davon ${r.lieferungen_offen} offen` : undefined}
                        />
                      </td>
                      <td>
                        {r.open_mos > 0 ? (
                          <Link className="badge warn" href={`/fertigung?auftrag=${r.id}`} title="Fertigungsaufträge dieses Auftrags">
                            {r.open_mos} offen
                          </Link>
                        ) : (
                          <span className="muted small">—</span>
                        )}
                      </td>
                      <td className="num nowrap">{money(r.gross)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </>
        )}
        {/* Blättern behält Filter und Sortierung (alle Parameter der Adresse). */}
        <Seiten pfad="/verkauf" params={params} seite={seite} gesamt={leiste.treffer} />
      </Card>
    </>
  )
}
