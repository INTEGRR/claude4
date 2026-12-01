import { requireWrite } from '@/modules/auth'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { ColumnChart } from '@/components/charts'
import { isoDatum, money } from '@/modules/shared/format'
import { Auswahl } from '@/components/auswahl'
import { Schublade } from '@/components/schublade'
import type { IstMonat, PlanArt, Planprodukt } from '@/modules/finanzen/produktplan'
import { type IstZeile, istMatrix, monatKurz, monatsListe } from '@/modules/finanzen/umsatz-ist'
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
import { UmsatzIst } from './umsatz-ist'

export const dynamic = 'force-dynamic'

const SZENARIEN = ['worst', 'base', 'best'] as const
const SZENARIO_LABEL: Record<string, string> = { worst: 'Worst', base: 'Basis', best: 'Best' }

/**
 * Umsatz: oben das Ist aus dem Verkauf (0152, Entscheidungslog 2026-12-01) —
 * je Monat und Planprodukt, netto, nach Bestelldatum —, darunter der Plan:
 * je Produkt (0151) und der Editor mit 13 Monaten × drei Szenarien. Die
 * Vorschläge kommen aus umsatzplan_vorschlag() (Vorjahresmonat × Trend);
 * jede Zelle ist von Hand übersteuerbar und bleibt dann dauerhaft manuell.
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

  // --- Ist aus dem Verkauf (0152) --------------------------------------------
  const IST_MONATE = 6
  const [zeit] = await sql<{ laufend: string; tag: number; tage: number }[]>`
    select to_char(bestelltag(now()), 'YYYY-MM') as laufend,
           extract(day from bestelltag(now()))::int as tag,
           extract(day from (date_trunc('month', bestelltag(now())) + interval '1 month' - interval '1 day'))::int as tage`
  const verkaufIst = await sql<{ monat: string; bestellungen: number; netto: number; brutto: number }[]>`
    select to_char(monat, 'YYYY-MM') as monat, bestellungen, netto, brutto from verkauf_ist_monate(${IST_MONATE})`
  const umsatzIst = await sql<{ monat: string; planprodukt_id: string | null; stueck: number | null; netto: number }[]>`
    select to_char(monat, 'YYYY-MM') as monat, planprodukt_id, stueck, netto from umsatz_ist(${IST_MONATE})`
  // Was in „Übriges" steckt: die größten Artikel ohne Planprodukt, letzte drei Monate und der laufende.
  const unzugeordnet = await sql<{ name: string; stueck: number; netto: number }[]>`
    select coalesce(pt.name, l.name) as name, sum(l.qty) as stueck, round(sum(sale_line_subtotal(l)), 2) as netto
    from sales_orders so
    join sales_order_lines l on l.order_id = so.id and l.display_type is null
    left join product_variants pv on pv.id = l.variant_id
    left join product_templates pt on pt.id = pv.template_id
    left join planprodukt_artikel pa on pa.template_id = pv.template_id
    where so.state = 'sale' and pa.planprodukt_id is null
      and bestelltag(so.order_date) >= (date_trunc('month', bestelltag(now())) - interval '3 months')::date
    group by 1
    having sum(sale_line_subtotal(l)) <> 0
    order by 3 desc
    limit 12`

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
  const istMonate = monatsListe(zeit.laufend, IST_MONATE)
  const istZeilen: IstZeile[] = umsatzIst.map((z) => ({
    monat: z.monat,
    planproduktId: z.planprodukt_id,
    stueck: z.stueck === null ? null : Number(z.stueck),
    netto: Number(z.netto),
  }))
  const matrix = istMatrix(istMonate, istZeilen, planprodukte)
  const istNetto = new Map(verkaufIst.map((v) => [v.monat, Number(v.netto)]))
  const planBasis = (monat: string) => {
    const z = plan.get(`${monat}-01|base`)
    return z ? Number(z.umsatz_netto) : null
  }
  // Eine Zeitachse: sechs Monate zurück (Ist), der laufende (Ist bis heute und Plan), zwölf voraus (Plan).
  const achse = monatsListe(zeit.laufend, IST_MONATE, 12)
  const hatIst = verkaufIst.length > 0
  const hatPlan = zeilen.length > 0

  /** Artikel, die ein Planprodukt wählen darf: freie und die eigenen. */
  const waehlbar = (planproduktId: string | null) =>
    artikelWahl.filter((a) => a.planprodukt_id === null || a.planprodukt_id === planproduktId)

  return (
    <>
      <PageHeader
        kicker="Finanzen"
        title="Umsatz"
        subtitle="Ist aus dem Verkauf und Plan — netto, nach Bestelldatum"
        actions={
          <ActionButton title="Rechnet die Vorschlagswerte des Umsatzplans neu; Handeingaben bleiben." className="small" action={planVorschlaegeAktualisieren}>
            Vorschläge aktualisieren
          </ActionButton>
        }
      />

      {(hatIst || hatPlan) && (
        <Card title="Ist und Plan (Basis)" actions={<span className="muted small">zurück das Ist aus dem Verkauf, voraus der Plan</span>}>
          <ColumnChart
            categories={achse.map(monatKurz)}
            series={[
              { name: 'Ist', values: achse.map((m) => (m <= zeit.laufend ? istNetto.get(m) ?? 0 : 0)) },
              { name: 'Plan (Basis)', values: achse.map((m) => (m >= zeit.laufend ? planBasis(m) ?? 0 : 0)) },
            ]}
            unit="€"
          />
        </Card>
      )}

      <Card
        title="Ist aus dem Verkauf"
        actions={<span className="muted small">bestätigte Bestellungen · automatisch, nichts einzutragen</span>}
        tight
      >
        {!hatIst ? (
          <Empty>Noch keine bestätigten Bestellungen in den letzten Monaten.</Empty>
        ) : (
          <div style={{ padding: '0 12px 12px' }}>
            <UmsatzIst
              monate={istMonate}
              zeilen={matrix.zeilen}
              summe={matrix.summe}
              verkauf={verkaufIst.map((v) => ({ monat: v.monat, bestellungen: v.bestellungen, netto: Number(v.netto), brutto: Number(v.brutto) }))}
              planMonat={planBasis(zeit.laufend)}
              tag={zeit.tag}
              tageImMonat={zeit.tage}
              unzugeordnet={unzugeordnet.map((u) => ({ name: u.name, stueck: Number(u.stueck), netto: Number(u.netto) }))}
            />
          </div>
        )}
      </Card>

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
              <button title="Legt das Planprodukt für den Umsatzplan an." type="submit" className="primary">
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
                      <button title="Speichert Name und Artikel; der Umsatzplan wird neu gerechnet." type="submit" className="primary">
                        Speichern
                      </button>
                    </ActionForm>
                    <div style={{ marginTop: 16 }}>
                      <ActionButton title="Entfernt das Planprodukt endgültig samt allen geplanten Mengen."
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
        {!hatPlan ? (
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
