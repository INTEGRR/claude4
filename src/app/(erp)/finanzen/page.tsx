import Link from 'next/link'
import { requireArea } from '@/modules/auth'
import { sql } from '@/db/client'
import { Card, Empty, PageHeader, Stat, TableWrap } from '@/components/ui'
import { LineBandChart } from '@/components/charts'
import { date, money, ueberfaellig as ueberfaelligSeit } from '@/modules/shared/format'
import type { PlanPeriode, Planbestellung } from '@/modules/finanzen/einkaufsplanung'
import { UUID_MUSTER } from '@/modules/prozesse/registry/typen'
import { planbestellungAnlegen, planbestellungEntfernen, planbestellungVerschieben } from './actions'
import { EinkaufsPlanung, type PlanTeil } from './einkaufs-planung'

export const dynamic = 'force-dynamic'

interface PrognoseZeile {
  periode_start: string
  periode_ende: string
  anfangssaldo: number
  einzahlungen: number
  aus_bestellungen: number
  aus_vertraegen: number
  aus_darlehen: number
  aus_steuern: number
  aus_variable_quote: number
  auszahlungen: number
  endsaldo: number
  /** Davon fest: aus Bestellungen, die schon da sind (0152). */
  ein_fest: number
  /** Davon Plan: aus dem Planumsatz ab morgen. */
  ein_plan: number
  /** Periodengrenzen als Text (JJJJ-MM-TT) — für die Planungsfläche. */
  von: string
  bis: string
}

/**
 * Finanzen-Cockpit: Kassenstand, Cashflow-Prognose (13 Wochen / 12 Monate,
 * Szenario-Band Best/Base/Worst), Fremdkapitalbedarf, fällige Zahlungen und
 * das Register. Die Prognose rechnet finanz_cashflow() in der Datenbank —
 * hier wird nur gezeichnet.
 *
 * Controlling Phase 1 (0152, Entscheidungslog 2026-12-01): oben steht das
 * Ist aus dem Verkauf; die Einzahlungen zeigen, was davon fest ist (schon
 * bestellt) und was Plan; Warnungen nennen, was die Prognose verfälscht.
 */
export default async function FinanzenSeite({
  searchParams,
}: {
  searchParams: Promise<{ raster?: string; stueckliste?: string }>
}) {
  await requireArea('finanzen')
  const { raster: rasterParam, stueckliste: stuecklisteParam } = await searchParams
  const raster = rasterParam === 'woche' ? 'woche' : 'monat'
  const stueckliste = stuecklisteParam && UUID_MUSTER.test(stuecklisteParam) ? stuecklisteParam : null

  const salden = await sql<
    { bankkonto_id: string | null; name: string; saldo: number; stichtag: string | null }[]
  >`select * from finanz_saldo()`
  const gesamt = salden.reduce((s, k) => s + Number(k.saldo), 0)

  // Drei Szenarien für das Band; die Perioden sind in allen drei identisch.
  const plan = await sql<Planbestellung[]>`
    select id, bezeichnung, betrag, zahlung_am::text as zahlung_am, menge, preis
    from planbestellungen order by zahlung_am, created_at`
  const [base, best, worst, ohnePlanung] = await Promise.all([
    sql<PrognoseZeile[]>`
      select *, periode_start::text as von, periode_ende::text as bis from finanz_cashflow('base', ${raster}, null, true)`,
    sql<PrognoseZeile[]>`select endsaldo from finanz_prognose('best', ${raster})`,
    sql<PrognoseZeile[]>`select endsaldo from finanz_prognose('worst', ${raster})`,
    // Einkaufsplanung (0150): derselbe Verlauf ohne Planbestellungen — die
    // Differenz je Periode ist die Wirkung der Planung. Ohne Plan ist er der
    // Basisverlauf selbst; dann spart sich die Seite die Rechnung.
    plan.length > 0
      ? sql<{ endsaldo: number }[]>`select endsaldo from finanz_prognose_kern('base', ${raster}, null, false)`
      : Promise.resolve([] as { endsaldo: number }[]),
  ])

  const [{ heute }] = await sql<{ heute: string }[]>`select current_date::text as heute`

  // --- Ist aus dem Verkauf (0152) --------------------------------------------
  const verkaufIst = await sql<{ monat: string; bestellungen: number; netto: number; steuer: number; brutto: number }[]>`
    select to_char(monat, 'YYYY-MM') as monat, bestellungen, netto, steuer, brutto
    from verkauf_ist_monate(3) order by monat`
  // Was seit dem jüngsten Kontostand bestellt wurde — das steht als feste Einzahlung in der Prognose.
  const [seitStichtag] = await sql<{ stichtag: string | null; verschieden: boolean; alter_tage: number | null; n: number; brutto: number }[]>`
    select st.tag::text as stichtag,
           st.verschieden,
           (current_date - st.tag)::int as alter_tage,
           count(so.id)::int as n,
           coalesce(sum(t.gross), 0) as brutto
    from (select max(stichtag) as tag, count(distinct stichtag) > 1 as verschieden
          from finanz_saldo() where bankkonto_id is not null) st
    left join sales_orders so
      on so.state = 'sale' and bestelltag(so.order_date) >= coalesce(st.tag + 1, current_date)
    left join lateral sales_order_total(so.id) t on true
    group by st.tag, st.verschieden`
  // Steuertermine, die überfällig und nicht abgehakt sind — sie zählen in der Prognose als sofort fällig.
  const steuerOffen = await sql<{ bezeichnung: string; betrag: number; faellig_am: string; quelle: string }[]>`
    select bezeichnung, betrag, faellig_am::text as faellig_am, quelle
    from steuerzahlungen
    where bezahlt_am is null and betrag > 0 and faellig_am < current_date
    order by faellig_am`
  const [versatz] = await sql<{ shop: number }[]>`select finanz_einstellung('shopify_versatz_tage', 0)::int as shop`
  const stuecklisten = await sql<{ id: string; name: string }[]>`
    select b.id,
           pt.name || case when b.variant_id is not null
                           then ' — ' || coalesce((select pv.display_name from product_variants pv where pv.id = b.variant_id), 'Variante')
                           else '' end as name
    from boms b
    join product_templates pt on pt.id = b.template_id
    where b.active and b.bom_type = 'manufacture'
    order by pt.name`
  // Die Teile der gewählten Stückliste: jeder Artikel einmal, mit der größten
  // Menge je Stück über alle Ausführungen und seinem Einkaufspreis.
  const teile = stueckliste
    ? await sql<PlanTeil[]>`
        select cv.id as variant_id, cv.sku, coalesce(cv.display_name, ct.name) as name,
               l.je_stueck, ct.standard_cost as ek
        from (select component_variant_id, max(qty) as je_stueck
              from bom_lines where bom_id = ${stueckliste} group by component_variant_id) l
        join product_variants cv on cv.id = l.component_variant_id
        join product_templates ct on ct.id = cv.template_id
        order by coalesce(cv.display_name, ct.name)`
    : []
  const perioden: PlanPeriode[] = base.map((z, i) => ({
    von: z.von,
    bis: z.bis,
    endsaldo: Number(z.endsaldo),
    ohnePlanung: Number(ohnePlanung[i]?.endsaldo ?? z.endsaldo),
  }))
  const planLabels = base.map((z) =>
    raster === 'woche'
      ? `ab ${new Date(z.periode_start).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}`
      : new Date(z.periode_start).toLocaleDateString('de-DE', { month: 'short', year: '2-digit' }),
  )
  const [bedarf] = await sql<
    { min_saldo: number; min_periode: string; fremdkapitalbedarf: number }[]
  >`select * from finanz_unterdeckung('base')`
  const planGefuellt = await sql<{ n: number }[]>`
    select count(*)::int as n from umsatzplan where monat >= date_trunc('month', current_date)`

  const kategorien = base.map((z) =>
    raster === 'woche'
      ? new Date(z.periode_start).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })
      : new Date(z.periode_start).toLocaleDateString('de-DE', { month: 'short' }),
  )

  // Partner-ID für den Querverweis: finanz_faellig liefert nur den Namen,
  // die Quelle (quelle/ref) führt aber eindeutig zum Partner — ein Join je Art.
  const faellig = await sql<
    { quelle: string; ref: string; label: string; partner: string | null; partner_id: string | null;
      faellig_am: string; betrag_eur: number; richtung: string; link: string }[]
  >`
    select f.*, coalesce(po.vendor_id, vb.vendor_id, v.partner_id, d.partner_id) as partner_id
    from finanz_faellig(current_date + 14) f
    left join zahlplan_raten zr on f.quelle = 'po_rate' and zr.id = f.ref
    left join purchase_orders po on po.id = zr.purchase_order_id
    left join vendor_bills vb on f.quelle = 'vendor_bill' and vb.id = f.ref
    left join vertraege v on f.quelle = 'vertrag' and v.id = f.ref
    left join darlehen_raten dr on f.quelle = 'darlehen_rate' and dr.id = f.ref
    left join darlehen d on d.id = dr.darlehen_id
    order by f.faellig_am`
  const faelligSumme = faellig.reduce((s, f) => s + Number(f.betrag_eur), 0)
  // Überfällig erst ab morgen — vorher war „heute fällig“ schon rot (UTC-Mitternacht, F4).
  const ueberfaellig = faellig.filter((f) => ueberfaelligSeit(f.faellig_am, false) !== null)

  const zahlungen = await sql<
    { id: string; nummer: string; richtung: string; betrag_eur: number; gezahlt_am: string;
      quelle: string; verwendungszweck: string | null; partner_id: string | null; partner: string | null;
      konto: string | null; storniert: boolean; beleg: string | null; beleg_pfad: string | null }[]
  >`
    select z.id, z.nummer, z.richtung, z.betrag_eur, z.gezahlt_am, z.quelle,
           z.verwendungszweck, z.partner_id, p.name as partner, k.name as konto,
           (z.storniert_am is not null) as storniert,
           -- Querverweis: der Beleg, aus dem die Zahlung stammt.
           coalesce(vb.number, po.number, v.nummer, d.nummer, s.bezeichnung) as beleg,
           case
             when vb.id is not null then '/einkauf/rechnungen/' || vb.id
             when po.id is not null then '/einkauf/' || po.id
             when v.id is not null then '/finanzen/vertraege/' || v.id
             when d.id is not null then '/finanzen/darlehen/' || d.id
             when s.id is not null then '/finanzen/steuern'
           end as beleg_pfad
    from zahlungen z
    left join partners p on p.id = z.partner_id
    left join bankkonten k on k.id = z.bankkonto_id
    left join vendor_bills vb on vb.id = z.vendor_bill_id
    left join zahlplan_raten zr on zr.id = z.zahlplan_rate_id
    left join purchase_orders po on po.id = zr.purchase_order_id
    left join vertraege v on v.id = z.vertrag_id
    left join darlehen_raten dr on dr.id = z.darlehen_rate_id
    left join darlehen d on d.id = coalesce(z.darlehen_id, dr.darlehen_id)
    left join steuerzahlungen s on s.id = z.steuerzahlung_id
    order by z.gezahlt_am desc, z.created_at desc
    limit 15`

  const bedarfBetrag = Number(bedarf?.fremdkapitalbedarf ?? 0)

  return (
    <>
      <PageHeader
        title="Finanzen"
        subtitle="Kassenstand, Cashflow-Prognose, fällige Zahlungen, Register"
        actions={
          <>
            <Link title="Öffnet Umsatz-Ist und Umsatzplan." className="btn small" href="/finanzen/plan">
              Umsatz
            </Link>
            <Link title="Öffnet das Formular für ein neues Bankkonto." className="btn small" href="/aktion/finanzen.bankkonto_anlegen">
              Bankkonto anlegen
            </Link>
            <Link title="Öffnet das Formular für den Kontostand eines Bankkontos." className="btn small" href="/aktion/finanzen.kontostand_erfassen">
              Kontostand erfassen
            </Link>
            <Link title="Öffnet das Formular für eine freie Ein- oder Auszahlung." className="btn small" href="/aktion/finanzen.zahlung_erfassen">
              Zahlung erfassen
            </Link>
          </>
        }
      />

      <div className="grid-3" style={{ marginBottom: 16 }}>
        <Stat label="Kassenstand gesamt" value={money(gesamt)} />
        {/* Die Zahl, für die dieses Modul gebaut wurde: was fehlt im
            schlechtesten Monat der 12-Monats-Prognose? Violett = hier wird
            entschieden (Fremdkapital aufnehmen oder Einkauf strecken). */}
        <Stat
          label="Fremdkapitalbedarf (12 Monate)"
          value={
            bedarfBetrag > 0 ? (
              <span style={{ color: 'var(--wichtig)' }}>{money(bedarfBetrag)}</span>
            ) : (
              money(0)
            )
          }
          hint={
            bedarfBetrag > 0
              ? `Tiefpunkt ${date(bedarf.min_periode)}: ${money(bedarf.min_saldo)}${plan.length > 0 ? ' · mit Planbestellungen' : ''}`
              : `Prognose bleibt über dem Puffer${plan.length > 0 ? ' · mit Planbestellungen' : ''}`
          }
        />
        <Stat
          label="Fällig in 14 Tagen"
          value={money(faelligSumme)}
          hint={`${faellig.length} Posten`}
        />
        <Stat
          label="Überfällig"
          value={money(ueberfaellig.reduce((s, f) => s + Number(f.betrag_eur), 0))}
          hint={ueberfaellig.length > 0 ? `${ueberfaellig.length} Posten` : 'nichts'}
        />
      </div>

      {steuerOffen.length > 0 && (
        <p className="notice warn">
          <strong>
            {steuerOffen.length === 1 ? 'Ein Steuertermin ist' : `${steuerOffen.length} Steuertermine sind`} überfällig und nicht abgehakt
          </strong>{' '}
          ({steuerOffen.map((t) => `${t.bezeichnung} ${money(t.betrag)}`).join(', ')}) — zusammen{' '}
          {money(steuerOffen.reduce((x, t) => x + Number(t.betrag), 0))} zählen in der Prognose als sofort fällig. Bezahlt?
          Dann unter <Link href="/finanzen/steuern">Steuern</Link> abhaken.
        </p>
      )}
      {seitStichtag?.stichtag && (seitStichtag.verschieden || Number(seitStichtag.alter_tage ?? 0) > 14) && (
        <p className="notice warn">
          {seitStichtag.verschieden
            ? 'Die Kontostände haben unterschiedliche Stichtage — gerechnet wird ab dem jüngsten. Am besten alle Konten am selben Tag erfassen.'
            : `Die Kontostände sind vom ${date(seitStichtag.stichtag)} (${seitStichtag.alter_tage} Tage alt). Auszahlungen seither kennt die Prognose nur, wenn sie im Zahlungsregister stehen — ein neuer Kontostand macht sie wieder genau.`}
        </p>
      )}

      <Card
        title="Verkauf (Ist)"
        actions={<Link className="small" href="/finanzen/plan">je Produkt</Link>}
        tight
      >
        {verkaufIst.length === 0 ? (
          <Empty>Noch keine bestätigten Bestellungen.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Monat</th>
                  <th style={{ textAlign: 'right' }}>Bestellungen</th>
                  <th style={{ textAlign: 'right' }}>Umsatz netto</th>
                  <th style={{ textAlign: 'right' }}>Umsatzsteuer</th>
                  <th style={{ textAlign: 'right' }}>Brutto (Geld vom Kunden)</th>
                </tr>
              </thead>
              <tbody>
                {verkaufIst.map((v, i) => (
                  <tr key={v.monat}>
                    <td>
                      {new Date(`${v.monat}-01T00:00:00Z`).toLocaleDateString('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
                      {i === verkaufIst.length - 1 && v.monat === heute.slice(0, 7) && <span className="muted small"> · bis heute</span>}
                    </td>
                    <td className="mono" style={{ textAlign: 'right' }}>{v.bestellungen.toLocaleString('de-DE')}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{money(v.netto)}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{money(v.steuer)}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>{money(v.brutto)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <p className="small muted" style={{ margin: 0, padding: '8px 12px' }}>
          {seitStichtag?.stichtag ? (
            <>
              Was bis zum Kontostand vom {date(seitStichtag.stichtag)} bestellt wurde, steckt in den Kontoständen. Seither:{' '}
              <strong>{seitStichtag.n.toLocaleString('de-DE')} {seitStichtag.n === 1 ? 'Bestellung' : 'Bestellungen'}, {money(seitStichtag.brutto)} brutto</strong>{' '}
              — sie stehen unten als feste Einzahlung, {versatz.shop} Tage nach der Bestellung.
            </>
          ) : (
            <>Ohne Kontostand rechnet die Prognose nur mit Bestellungen ab heute. Ein Kontostand je Konto ist der Anker.</>
          )}
        </p>
      </Card>

      <Card
        title={`Cashflow-Prognose (${raster === 'woche' ? '13 Wochen' : '12 Monate'})`}
        actions={
          <span style={{ display: 'inline-flex', gap: 6 }}>
            <Link title="Zeigt die Cashflow-Prognose über 13 Wochen."
              className={`btn small${raster === 'woche' ? ' primary' : ''}`}
              href={`/finanzen?raster=woche${stueckliste ? `&stueckliste=${stueckliste}` : ''}`}
            >
              13 Wochen
            </Link>
            <Link title="Zeigt die Cashflow-Prognose über 12 Monate."
              className={`btn small${raster === 'monat' ? ' primary' : ''}`}
              href={`/finanzen${stueckliste ? `?stueckliste=${stueckliste}` : ''}`}
            >
              12 Monate
            </Link>
          </span>
        }
      >
        {Number(planGefuellt[0]?.n ?? 0) === 0 ? (
          <Empty>
            Noch kein Umsatzplan — unter <Link href="/finanzen/plan">Umsatzplan</Link> die
            Vorschläge übernehmen, dann rechnet die Prognose mit Einnahmen statt nur mit
            den bekannten Auszahlungen.
          </Empty>
        ) : (
          <LineBandChart
            categories={kategorien}
            base={base.map((z) => Number(z.endsaldo))}
            best={best.map((z) => Number(z.endsaldo))}
            worst={worst.map((z) => Number(z.endsaldo))}
            vergleich={perioden.map((p) => p.ohnePlanung)}
            vergleichLabel="ohne Planbestellungen"
            unit="€"
          />
        )}
        <TableWrap>
          <table>
            <thead>
              <tr>
                <th>Periode</th>
                <th style={{ textAlign: 'right' }}>Einzahlungen</th>
                <th style={{ textAlign: 'right' }}>Bestellungen</th>
                <th style={{ textAlign: 'right' }}>Verträge</th>
                <th style={{ textAlign: 'right' }}>Darlehen</th>
                <th style={{ textAlign: 'right' }}>Steuern</th>
                <th style={{ textAlign: 'right' }}>Variable (Quote)</th>
                <th style={{ textAlign: 'right' }}>Endsaldo</th>
              </tr>
            </thead>
            <tbody>
              {base.map((z) => (
                <tr key={z.periode_start}>
                  <td className="mono muted">
                    {date(z.periode_start)} – {date(z.periode_ende)}
                  </td>
                  <td className="mono" style={{ textAlign: 'right' }}>
                    {money(z.einzahlungen)}
                    {Number(z.ein_fest) > 0 && (
                      <div className="muted small" title="Aus Bestellungen, die schon da sind — der Rest ist Plan">
                        davon fest {money(z.ein_fest)}
                      </div>
                    )}
                  </td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money(z.aus_bestellungen)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money(z.aus_vertraegen)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money(z.aus_darlehen)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money(z.aus_steuern)}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>{money(z.aus_variable_quote)}</td>
                  <td
                    className="mono"
                    style={{
                      textAlign: 'right',
                      color: Number(z.endsaldo) < 0 ? 'var(--danger)' : undefined,
                      fontWeight: Number(z.endsaldo) < 0 ? 600 : undefined,
                    }}
                  >
                    {money(z.endsaldo)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </Card>

      <Card title={`Einkaufsplanung (${raster === 'woche' ? 'Wochen' : 'Monate'})`}>
        <EinkaufsPlanung
          perioden={perioden}
          labels={planLabels}
          heute={heute}
          plan={plan.map((p) => ({
            ...p,
            betrag: Number(p.betrag),
            menge: p.menge === null ? null : Number(p.menge),
            preis: p.preis === null ? null : Number(p.preis),
          }))}
          stuecklisten={[...stuecklisten]}
          gewaehlt={stueckliste}
          teile={teile.map((t) => ({ ...t, je_stueck: Number(t.je_stueck), ek: Number(t.ek) }))}
          raster={raster}
          anlegen={planbestellungAnlegen}
          verschieben={planbestellungVerschieben}
          entfernen={planbestellungEntfernen}
        />
      </Card>

      <div className="grid-2">
        <Card title="Bankkonten">
          {salden.length === 0 ? (
            <Empty>
              Noch kein Bankkonto — mit „Bankkonto anlegen" starten, dann den Kontostand
              als Anker erfassen.
            </Empty>
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Konto</th>
                    <th>Anker (Stichtag)</th>
                    <th style={{ textAlign: 'right' }}>Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {salden.map((k) => (
                    <tr key={k.bankkonto_id ?? 'ohne'}>
                      <td>{k.name}</td>
                      <td className="muted">{k.stichtag ? date(k.stichtag) : '—'}</td>
                      <td className="mono" style={{ textAlign: 'right' }}>{money(k.saldo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>

        <Card title="Fällig (14 Tage)">
          {faellig.length === 0 ? (
            <Empty>Keine fälligen Zahlungen in den nächsten zwei Wochen.</Empty>
          ) : (
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Posten</th>
                    <th>Partner</th>
                    <th>Fällig</th>
                    <th style={{ textAlign: 'right' }}>Betrag</th>
                  </tr>
                </thead>
                <tbody>
                  {faellig.map((f) => (
                    <tr key={`${f.quelle}-${f.ref}`}>
                      <td><Link href={f.link}>{f.label}</Link></td>
                      <td className="muted">
                        {f.partner_id ? <Link href={`/kontakte/${f.partner_id}`}>{f.partner}</Link> : (f.partner ?? '—')}
                      </td>
                      <td className={ueberfaelligSeit(f.faellig_am, false) !== null ? 'mono' : 'mono muted'}>
                        {ueberfaelligSeit(f.faellig_am, false) !== null && <span className="led warn" style={{ marginRight: 6 }} />}
                        {date(f.faellig_am)}
                      </td>
                      <td className="mono" style={{ textAlign: 'right' }}>{money(f.betrag_eur)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      </div>

      <Card title="Zahlungsregister (letzte 15)">
        {zahlungen.length === 0 ? (
          <Empty>Noch keine Zahlungen erfasst.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Nummer</th>
                  <th>Datum</th>
                  <th>Richtung</th>
                  <th>Quelle</th>
                  <th>Partner</th>
                  <th>Konto</th>
                  <th>Zweck</th>
                  <th style={{ textAlign: 'right' }}>Betrag</th>
                </tr>
              </thead>
              <tbody>
                {zahlungen.map((z) => (
                  <tr key={z.id} style={z.storniert ? { opacity: 0.45 } : undefined}>
                    <td className="mono">{z.nummer}{z.storniert ? ' (storniert)' : ''}</td>
                    <td className="mono muted">{date(z.gezahlt_am)}</td>
                    <td>{z.richtung === 'ein' ? 'Eingang' : 'Ausgang'}</td>
                    <td className="muted">
                      {z.beleg_pfad ? (
                        <Link href={z.beleg_pfad} title={z.quelle}>
                          {z.beleg ?? z.quelle}
                        </Link>
                      ) : (
                        z.quelle
                      )}
                    </td>
                    <td className="muted">
                      {z.partner_id ? <Link href={`/kontakte/${z.partner_id}`}>{z.partner}</Link> : (z.partner ?? '—')}
                    </td>
                    <td className="muted">{z.konto ?? '—'}</td>
                    <td className="muted">{z.verwendungszweck ?? '—'}</td>
                    <td className="mono" style={{ textAlign: 'right' }}>
                      {z.richtung === 'ein' ? '+' : '−'}{money(z.betrag_eur)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </>
  )
}
