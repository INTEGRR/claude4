import { requireArea } from '@/modules/auth'
import Link from 'next/link'
import { sql } from '@/db/client'
import { ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { plural, qty } from '@/modules/shared/format'
import { scrapProduct } from '../actions'
import { Auswahl } from '@/components/auswahl'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { GroesseBehalten, Seiten } from '@/components/seiten'
import { artikelPasst } from '@/modules/shared/artikel-suche'
import { einstellung } from '@/modules/einstellungen/lesen'
import { Filterleiste, SortKopf, SortWahl } from '@/components/filterleiste'
import { istGefiltert } from '@/modules/listen/zustand'
import { leisteLaden } from '@/modules/listen/seite-laden'
import { LAGER_BESTAND } from '@/modules/lager/bestand-definition'
import { lagerBestand } from '@/modules/lager/bestandsliste'

export const dynamic = 'force-dynamic'

export default async function BestandPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireArea('bestand')
  const params = await searchParams
  const { q, filter } = params as { q?: string; filter?: string }
  const seite = seitenParameter(params)
  // Filterleiste (Entscheidungslog 2026-12-06): per Einstellung, Standard aus.
  const leisteAn = (await einstellung<{ bestand?: boolean }>('filterleiste')).bestand === true
  const leiste = leisteAn ? await leisteLaden(LAGER_BESTAND, params, seite, (db, zustand) => lagerBestand(db, zustand, seite)) : null

  const rows = leiste ? [] : await sql<
    {
      id: string
      product: string
      sku: string | null
      uom: string
      on_hand: number
      free: number
      incoming: number
      outgoing: number
      forecasted: number
    }[]
  >`
    select count(*) over () as gesamt, pv.id, coalesce(pv.display_name, pt.name) as product, pv.sku, u.name as uom,
           on_hand_qty(pv.id) as on_hand,
           free_to_use(pv.id) as free,
           incoming_qty(pv.id) as incoming,
           outgoing_qty(pv.id) as outgoing,
           forecasted_qty(pv.id) as forecasted
    from product_variants pv
    join product_templates pt on pt.id = pv.template_id
    join uoms u on u.id = pt.uom_id
    where pv.active and pt.active and pt.type = 'goods'
      and ${artikelPasst(q)}
      -- Filter in der Abfrage (F3) — sonst wirkte er nur auf die aktuelle Seite.
      and (${filter ?? null}::text is distinct from 'unterdeckung' or forecasted_qty(pv.id) < 0)
    order by product
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(rows)

  const shown = rows

  const variants = await sql<{ id: string; label: string }[]>`
    select pv.id, coalesce(pv.display_name, pt.name) as label
    from product_variants pv join product_templates pt on pt.id = pv.template_id
    where pv.active and pt.type = 'goods' order by label limit 500`

  // Unterdeckung über ALLE Artikel, nicht über die Seite.
  const [{ under }] = await sql<{ under: number }[]>`
    select count(*)::int as under from product_variants pv join product_templates pt on pt.id = pv.template_id
    where pv.active and pt.active and pt.type = 'goods' and forecasted_qty(pv.id) < 0`

  return (
    <>
      <PageHeader
        title="Bestand"
        subtitle="Prognose = Bestand + erwartete Eingänge − geplante Abgänge"
        actions={<Link title="Öffnet die Inventur zum Erfassen und Buchen von Zählungen." className="btn" href="/lager/inventur">Inventur</Link>}
      />

      {under > 0 && filter !== 'unterdeckung' && !leiste?.zustand.filter.unterdeckung && (
        <div className="notice warn">
          <span className="led warn" />{' '}
          {plural(under, 'Produkt läuft', 'Produkte laufen')} in eine Unterdeckung.{' '}
          <Link href={leiste ? '/lager/bestand?unterdeckung=ja' : '/lager/bestand?filter=unterdeckung'}>Nur diese anzeigen</Link>
        </div>
      )}

      {leiste ? (
        <Card tight>
          <Filterleiste
            definition={LAGER_BESTAND}
            pfad="/lager/bestand"
            zaehlung={leiste.zaehlung}
            treffer={leiste.treffer}
            zustand={leiste.zustand}
            fremde={leiste.fremde}
            ignoriert={leiste.ignoriert}
            produktBaum={leiste.zaehlung.baum}
            einheit={['Variante', 'Varianten']}
          />
          {leiste.rows.length === 0 ? (
            <Empty>
              {leiste.zeitlimit
                ? 'Die Liste wurde nach 5 Sekunden abgebrochen — bitte enger filtern.'
                : istGefiltert(leiste.zustand)
                  ? 'Keine Variante passt zu diesen Filtern.'
                  : 'Keine Produkte gefunden.'}
            </Empty>
          ) : (
            <>
              <SortWahl definition={LAGER_BESTAND} pfad="/lager/bestand" zustand={leiste.zustand} fremde={leiste.fremde} />
              <TableWrap karten>
                <table>
                  <thead>
                    <tr>
                      {(
                        [
                          ['produkt', 'Produkt'],
                          ['sku', 'Artikelnr.'],
                          ['bestand', 'Bestand'],
                          ['frei', 'Frei'],
                          [null, 'Eingehend'],
                          [null, 'Ausgehend'],
                          ['prognose', 'Prognose'],
                          [null, 'Einheit'],
                        ] as const
                      ).map(([k, text], i) => (
                        <th key={text} className={i >= 2 && i <= 6 ? 'num' : undefined}>
                          {k ? (
                            <SortKopf definition={LAGER_BESTAND} pfad="/lager/bestand" zustand={leiste.zustand} fremde={leiste.fremde} schluessel={k}>
                              {text}
                            </SortKopf>
                          ) : (
                            text
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {leiste.rows.map((r) => (
                      <tr key={r.id}>
                        <td><Link href={`/produkte/variante/${r.id}`}>{r.product}</Link></td>
                        <td className="mono small">{r.sku ?? '—'}</td>
                        <td className="num">{qty(r.on_hand)}</td>
                        <td className="num">{qty(r.free)}</td>
                        <td className="num muted">{qty(r.incoming)}</td>
                        <td className="num muted">{qty(r.outgoing)}</td>
                        <td className="num">
                          {qty(r.forecasted)}
                          {Number(r.forecasted) < 0 && (
                            <div className="small muted nowrap">
                              <span className="led warn" /> Unterdeckung
                            </div>
                          )}
                        </td>
                        <td className="mono small">{r.uom}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </>
          )}
          {/* Blättern behält Filter und Sortierung (alle Parameter der Adresse). */}
          <Seiten pfad="/lager/bestand" params={params} seite={seite} gesamt={leiste.treffer} />
        </Card>
      ) : (
      <Card tight>
        <div className="actions" style={{ padding: 12 }}>
          <form className="row" style={{ flex: 1 }}>
            <label className="field" style={{ maxWidth: 340, marginBottom: 0 }}>
              <span>Suche</span>
              <GroesseBehalten params={params} />
              <input type="search" name="q" placeholder="Produkt oder Artikelnummer" defaultValue={q ?? ''} />
            </label>
            <div className="shrink field">
              <button title="Durchsucht die Liste nach dem eingegebenen Begriff." type="submit">Suchen</button>
            </div>
          </form>
          {filter === 'unterdeckung' && (
            <Link title="Hebt den Filter auf und zeigt wieder alle Produkte." className="btn small" href="/lager/bestand">Filter aufheben</Link>
          )}
        </div>

        {shown.length === 0 ? (
          <Empty>Keine Produkte gefunden.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th>Artikelnr.</th>
                  <th className="num">Bestand</th>
                  <th className="num">Frei</th>
                  <th className="num">Eingehend</th>
                  <th className="num">Ausgehend</th>
                  <th className="num">Prognose</th>
                  <th>Einheit</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td><Link href={`/produkte/variante/${r.id}`}>{r.product}</Link></td>
                    <td className="mono small">{r.sku ?? '—'}</td>
                    <td className="num">{qty(r.on_hand)}</td>
                    <td className="num">{qty(r.free)}</td>
                    <td className="num muted">{qty(r.incoming)}</td>
                    <td className="num muted">{qty(r.outgoing)}</td>
                    <td className="num">
                      {qty(r.forecasted)}
                      {Number(r.forecasted) < 0 && (
                        <div className="small muted nowrap">
                          <span className="led warn" /> Unterdeckung
                        </div>
                      )}
                    </td>
                    <td className="mono small">{r.uom}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/lager/bestand" params={params} seite={seite} gesamt={gesamt} />
      </Card>
      )}

      <Card title="Ausschuss buchen">
        <ActionForm action={scrapProduct}>
          <div className="row">
            <label className="field" style={{ flex: 3 }}>
              <span>Produkt</span>
              <Auswahl nachladen="variante-ware" name="variant_id" required defaultValue="">
                <option value="" disabled>— auswählen —</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Menge</span>
              <input type="number" name="qty" step="0.001" min="0.001" required />
            </label>
            <label className="field" style={{ flex: 2 }}>
              <span>Grund</span>
              <input name="reason" placeholder="z. B. Transportschaden" />
            </label>
            <div className="shrink field">
              <button title="Bucht die Menge als Ausschuss aus dem Bestand des Hauptlagers aus." type="submit">Ausbuchen</button>
            </div>
          </div>
        </ActionForm>
      </Card>
    </>
  )
}
