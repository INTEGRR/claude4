import { requireWrite } from '@/modules/auth'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { ColumnChart } from '@/components/charts'
import { isoDatum, money } from '@/modules/shared/format'
import { Auswahl } from '@/components/auswahl'
import { Schublade } from '@/components/schublade'
import type { IstMonat, PlanArt, Planprodukt } from '@/modules/finanzen/produktplan'
import {
  planVorschlaegeAktualisieren,
  planZeileSetzen,
  planproduktAendern,
  planproduktAnlegen,
  planproduktEntfernen,
  planproduktMengenSetzen,
  planproduktPreisSetzen,
} from '../actions'
import { ProduktPlan } from './produkt-plan'

export const dynamic = 'force-dynamic'

const SZENARIEN = ['worst', 'base', 'best'] as const
const SZENARIO_LABEL: Record<string, string> = { worst: 'Worst', base: 'Basis', best: 'Best' }

/**
 * Umsatzplan-Editor: 13 Monate (laufender + 12) × drei Szenarien. Die
 * Vorschläge kommen aus umsatzplan_vorschlag() (Vorjahresmonat × Trend);
 * jede Zelle ist von Hand übersteuerbar und bleibt dann dauerhaft manuell.
 * Der Vorjahres-Ist daneben macht die Vorschläge nachrechenbar.
 */
export default async function PlanSeite() {
  await requireWrite('finanzen')

  const monate = await sql<{ monat: string; vorschlag: number }[]>`
    select ((date_trunc('month', current_date) + (n || ' months')::interval)::date)::text as monat,
           umsatzplan_vorschlag((date_trunc('month', current_date) + (n || ' months')::interval)::date) as vorschlag
    from generate_series(0, 12) n`

  const zeilen = await sql<
    { monat: string; szenario: string; umsatz_netto: number; quelle: string }[]
  >`
    select monat::text, szenario, umsatz_netto, quelle
    from umsatzplan
    where monat >= date_trunc('month', current_date)`
  const plan = new Map(zeilen.map((z) => [`${z.monat}|${z.szenario}`, z]))

  const hist = await sql<{ monat: string; netto: number }[]>`
    select (date_trunc('month', so.order_date)::date)::text as monat, sum(t.net) as netto
    from sales_orders so
    cross join lateral sales_order_total(so.id) t
    where so.state = 'sale'
    group by 1`
  const ist = new Map(hist.map((h) => [h.monat, Number(h.netto)]))
  const vorjahr = (monat: string) => {
    const d = new Date(monat)
    d.setUTCFullYear(d.getUTCFullYear() - 1)
    return ist.get(isoDatum(d))
  }

  const label = (monat: string) =>
    new Date(monat).toLocaleDateString('de-DE', { month: 'short', year: '2-digit' })
  const gefuellt = zeilen.length > 0

  // --- Umsatzplan je Produkt (0151) ------------------------------------------
  const produktZeilen = await sql<
    { id: string; name: string; art: PlanArt; preis_netto: number; artikel: string[]; artikel_ids: string[] }[]
  >`
    select p.id, p.name, p.art, p.preis_netto,
           coalesce(array_agg(pt.name order by pt.name) filter (where pt.id is not null), '{}') as artikel,
           coalesce(array_agg(pt.id::text order by pt.name) filter (where pt.id is not null), '{}') as artikel_ids
    from planprodukte p
    left join planprodukt_artikel pa on pa.planprodukt_id = p.id
    left join product_templates pt on pt.id = pa.template_id
    group by p.id
    order by p.sequence, p.name`
  const produktMengen = await sql<{ planprodukt_id: string; monat: string; szenario: string; menge: number }[]>`
    select planprodukt_id, to_char(monat, 'YYYY-MM') as monat, szenario, menge
    from planprodukt_mengen
    where monat >= date_trunc('month', current_date)`
  const produktIst = await sql<{ planprodukt_id: string; monat: string; stueck: number; netto: number }[]>`
    select planprodukt_id, to_char(monat, 'YYYY-MM') as monat, stueck, netto from planprodukt_ist(3)`
  // Artikel für die Auswahl: verkaufbare, mit dem Planprodukt, in dem sie schon zählen.
  const artikelWahl = await sql<{ id: string; name: string; planprodukt_id: string | null }[]>`
    select pt.id, pt.name, pa.planprodukt_id
    from product_templates pt
    left join planprodukt_artikel pa on pa.template_id = pt.id
    where pt.active and pt.can_be_sold
    order by pt.name`
  const [spanne] = await sql<{ best: number; worst: number }[]>`
    select finanz_einstellung('best_aufschlag_pct', 15) as best,
           finanz_einstellung('worst_abschlag_pct', 20) as worst`

  const planprodukte: (Planprodukt & { artikel_ids: string[] })[] = produktZeilen.map((p) => ({
    id: p.id,
    name: p.name,
    art: p.art,
    preis_netto: Number(p.preis_netto),
    artikel: p.artikel,
    artikel_ids: p.artikel_ids,
  }))
  const mengen: Record<string, number> = Object.fromEntries(
    produktMengen.map((m) => [`${m.planprodukt_id}|${m.monat}|${m.szenario}`, Number(m.menge)]),
  )
  const istJeProdukt: Record<string, IstMonat[]> = {}
  for (const z of produktIst) {
    ;(istJeProdukt[z.planprodukt_id] ??= []).push({ monat: z.monat, stueck: Number(z.stueck), netto: Number(z.netto) })
  }
  /** Artikel, die ein Planprodukt wählen darf: freie und die eigenen. */
  const waehlbar = (planproduktId: string | null) =>
    artikelWahl.filter((a) => a.planprodukt_id === null || a.planprodukt_id === planproduktId)

  return (
    <>
      <PageHeader
        kicker="Finanzen"
        title="Umsatzplan"
        subtitle="Monat × Szenario, netto — Vorschlag aus Vorjahr und Trend, jede Zelle übersteuerbar"
        actions={
          <ActionButton className="small" action={planVorschlaegeAktualisieren}>
            Vorschläge aktualisieren
          </ActionButton>
        }
      />

      {gefuellt && (
        <Card title="Plan (Basis) gegen Vorjahres-Ist">
          <ColumnChart
            categories={monate.map((m) => label(m.monat))}
            series={[
              {
                name: 'Plan (Basis)',
                values: monate.map((m) => Number(plan.get(`${m.monat}|base`)?.umsatz_netto ?? 0)),
              },
              {
                name: 'Vorjahr (Ist)',
                values: monate.map((m) => vorjahr(m.monat) ?? 0),
              },
            ]}
            unit="€"
          />
        </Card>
      )}

      <Card
        title="Planung je Produkt"
        actions={
          <Schublade id="planprodukt-neu" knopf="+ Planprodukt" titel="Planprodukt anlegen" knopfKlasse="small">
            <ActionForm action={planproduktAnlegen}>
              <label className="field">
                <span>Name</span>
                <input name="name" required placeholder="z. B. Native 1800 HE" />
              </label>
              <label className="field">
                <span>Art</span>
                <Auswahl name="art" defaultValue="stueck">
                  <option value="stueck">Stück × Nettopreis</option>
                  <option value="pauschal">Betrag je Monat (übriges Sortiment)</option>
                </Auswahl>
              </label>
              <label className="field">
                <span>Artikel, die dazu zählen</span>
                <Auswahl name="template_ids" multiple placeholder="Artikel wählen …">
                  {waehlbar(null).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Auswahl>
              </label>
              <label className="field">
                <span>Preis netto (leer = Schnitt aus dem Ist)</span>
                <input name="preis_netto" inputMode="decimal" placeholder="z. B. 377,31" />
              </label>
              <button type="submit" className="primary">
                Anlegen
              </button>
            </ActionForm>
          </Schublade>
        }
      >
        {planprodukte.length === 0 ? (
          <Empty>
            Noch keine Planprodukte. Mit „+ Planprodukt" die Produkte anlegen, deren Umsatz geplant werden soll —
            je Produkt Stück im Monat und Nettopreis, für Worst, Basis und Best. Die Summe steht danach im
            Umsatzplan unten und rechnet im Cashflow; für alles Übrige ein Planprodukt der Art „Betrag je Monat".
          </Empty>
        ) : (
          <>
            <ProduktPlan
              monate={monate.map((m) => ({ monat: m.monat.slice(0, 7), label: label(m.monat) }))}
              laufenderMonat={monate[0].monat.slice(0, 7)}
              produkte={planprodukte.map(({ artikel_ids: _ids, ...p }) => p)}
              mengen={mengen}
              ist={istJeProdukt}
              bestAufschlagPct={Number(spanne.best)}
              worstAbschlagPct={Number(spanne.worst)}
              mengenSetzen={planproduktMengenSetzen}
              preisSetzen={planproduktPreisSetzen}
            />
            <div className="produktplan-verwalten">
              <span className="mono-label">Planprodukte</span>
              {planprodukte.map((p) => (
                <span key={p.id} className="produktplan-eintrag">
                  <span>{p.name}</span>
                  <Schublade
                    id={`planprodukt-${p.id}`}
                    knopf="Ändern"
                    titel={`Planprodukt ${p.name}`}
                    knopfKlasse="small"
                  >
                    <ActionForm action={planproduktAendern}>
                      <input type="hidden" name="planprodukt_id" value={p.id} />
                      <input type="hidden" name="artikel_gesendet" value="1" />
                      <label className="field">
                        <span>Name</span>
                        <input name="name" required defaultValue={p.name} />
                      </label>
                      <label className="field">
                        <span>Artikel, die dazu zählen</span>
                        <Auswahl name="template_ids" multiple defaultValue={p.artikel_ids} placeholder="Artikel wählen …">
                          {waehlbar(p.id).map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </Auswahl>
                      </label>
                      <button type="submit" className="primary">
                        Speichern
                      </button>
                    </ActionForm>
                    <div style={{ marginTop: 16 }}>
                      <ActionButton
                        className="small danger"
                        action={planproduktEntfernen.bind(null, p.id)}
                        confirm={`Planprodukt „${p.name}" mit allen geplanten Mengen entfernen?`}
                      >
                        Planprodukt entfernen
                      </ActionButton>
                    </div>
                  </Schublade>
                </span>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card title="Planwerte" tight>
        {!gefuellt ? (
          <Empty>
            Noch kein Plan — „Vorschläge aktualisieren" füllt alle drei Szenarien aus der
            Verkaufshistorie (und läuft danach täglich im Hintergrund mit).
          </Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Monat</th>
                  <th style={{ textAlign: 'right' }}>Vorjahr (Ist)</th>
                  <th style={{ textAlign: 'right' }}>Vorschlag</th>
                  {SZENARIEN.map((s) => (
                    <th key={s} style={{ textAlign: 'right' }}>{SZENARIO_LABEL[s]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {monate.map((m) => {
                  const vj = vorjahr(m.monat)
                  return (
                    <tr key={m.monat}>
                      <td className="mono">{label(m.monat)}</td>
                      <td className="mono muted" style={{ textAlign: 'right' }}>
                        {vj != null ? money(vj) : '—'}
                      </td>
                      <td className="mono muted" style={{ textAlign: 'right' }}>
                        {money(Number(m.vorschlag))}
                      </td>
                      {SZENARIEN.map((s) => {
                        const zelle = plan.get(`${m.monat}|${s}`)
                        return (
                          <td key={s} style={{ textAlign: 'right' }}>
                            <ActionForm
                              action={planZeileSetzen}
                              style={{
                                display: 'inline-flex',
                                gap: 4,
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                              }}
                            >
                              <input type="hidden" name="monat" value={m.monat} />
                              <input type="hidden" name="szenario" value={s} />
                              {/* Handwerte tragen die violette Kante: hier hat
                                  jemand entschieden, die Automatik fasst die
                                  Zelle nie wieder an. */}
                              <input
                                className="mono"
                                type="number"
                                name="umsatz_netto"
                                step="100"
                                min="0"
                                defaultValue={zelle ? Number(zelle.umsatz_netto) : ''}
                                style={{
                                  width: 110,
                                  textAlign: 'right',
                                  ...(zelle?.quelle === 'manuell'
                                    ? { borderColor: 'var(--wichtig)' }
                                    : {}),
                                }}
                                title={
                                  zelle?.quelle === 'manuell'
                                    ? 'Von Hand gesetzt — Automatik überschreibt nicht mehr'
                                    : 'Vorschlagswert'
                                }
                              />
                              <button className="small" type="submit" title="Wert speichern">
                                ✓
                              </button>
                            </ActionForm>
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </>
  )
}
