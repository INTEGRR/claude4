-- ===========================================================================
-- 0152  Controlling, Phase 1: das Ist wird sichtbar
-- ===========================================================================
-- Finanzen rechnete nur mit Plan: der Umsatz aus dem Verkauf stand nirgends,
-- der Cashflow kannte schon eingegangene Bestellungen nicht, und die
-- Umsatzsteuer eines Monats sprang erst am Monatsersten vom Plan auf das Ist
-- (Entscheidungslog 2026-12-01). Grundsatz ab jetzt: jede Zahl ist Ist (aus
-- Belegen), Fest (steht fest, kommt noch) oder Plan (Annahme).
--
--  * bestelltag(): EIN Monatsbegriff — der Tag einer Bestellung in deutscher
--    Zeit. Umsatz-Ist, USt-Vorschlag und Ist je Planprodukt schneiden damit
--    gleich; bisher schnitt jede Stelle für sich (UTC).
--  * umsatz_ist(), verkauf_ist_monate(): Umsatz aus bestätigten Bestellungen
--    nach Bestelldatum, netto — je Monat und Planprodukt; was keinem
--    Planprodukt zugeordnet ist, steht unter planprodukt_id NULL („Übriges"),
--    damit die Summe immer dem Verkauf entspricht.
--  * finanz_cashflow(): die Prognose mit zwei Änderungen —
--      - Fest-Einzahlungen: Bestellungen nach dem Stichtag der Kontostände
--        kommen mit dem Auszahlungsversatz; der Plan zählt erst ab morgen.
--      - USt für Monate ohne Termin: bis heute das Ist, ab morgen die Quote
--        auf den Plan.
--      - Versand und Gebühren (Quote) fallen auch auf die festen
--        Bestellungen an, nicht nur auf den Planumsatz.
--    finanz_prognose_kern() und finanz_prognose() behalten Namen und Spalten.
--  * Fehler behoben: der USt-Vorschlag ließ den letzten Tag des Monats aus.

create or replace function bestelltag(p_zeit timestamptz)
returns date
language sql immutable as $$
  select (p_zeit at time zone 'Europe/Berlin')::date;
$$;
comment on function bestelltag is
  'Der Tag einer Bestellung in deutscher Zeit — der eine Monatsbegriff für Umsatz-Ist, USt und Planung (0152).';

-- --- Umsatz-Ist --------------------------------------------------------------

-- Je Monat und Planprodukt: Stück und Nettoumsatz aus bestätigten Bestellungen
-- (auch importierte Alt-Bestellungen — es ist derselbe Umsatz). Positionen
-- ohne Planprodukt (nicht zugeordnete Artikel, Versand, Rabatte) stehen unter
-- planprodukt_id NULL; dort ist „Stück" ohne Aussage und bleibt NULL.
create or replace function umsatz_ist(p_monate int default 6)
returns table (monat date, planprodukt_id uuid, stueck numeric, netto numeric, bestellungen int)
language sql stable as $$
  select date_trunc('month', bestelltag(so.order_date))::date as monat,
         pa.planprodukt_id,
         case when pa.planprodukt_id is not null then sum(l.qty) end as stueck,
         round(sum(sale_line_subtotal(l)), 2) as netto,
         count(distinct so.id)::int as bestellungen
  from sales_orders so
  join sales_order_lines l on l.order_id = so.id and l.display_type is null
  left join product_variants pv on pv.id = l.variant_id
  left join planprodukt_artikel pa on pa.template_id = pv.template_id
  where so.state = 'sale'
    and bestelltag(so.order_date)
        >= (date_trunc('month', bestelltag(now())) - make_interval(months => greatest(p_monate, 0)))::date
  group by 1, 2;
$$;
comment on function umsatz_ist is
  'Umsatz-Ist je Monat und Planprodukt (Stück, netto, Bestellungen) aus bestätigten Bestellungen nach Bestelldatum; planprodukt_id NULL = Übriges (nicht zugeordnet, Versand, Rabatte). Die letzten p_monate vollen Monate plus der laufende.';

-- Je Monat: Bestellungen, netto, Umsatzsteuer, brutto — die Summe, gegen die
-- sich umsatz_ist() abgleichen lässt.
create or replace function verkauf_ist_monate(p_monate int default 6)
returns table (monat date, bestellungen int, netto numeric, steuer numeric, brutto numeric)
language sql stable as $$
  select date_trunc('month', bestelltag(so.order_date))::date,
         count(*)::int,
         round(coalesce(sum(t.net), 0), 2),
         round(coalesce(sum(t.tax), 0), 2),
         round(coalesce(sum(t.gross), 0), 2)
  from sales_orders so
  cross join lateral sales_order_total(so.id) t
  where so.state = 'sale'
    and bestelltag(so.order_date)
        >= (date_trunc('month', bestelltag(now())) - make_interval(months => greatest(p_monate, 0)))::date
  group by 1;
$$;
comment on function verkauf_ist_monate is
  'Verkauf-Ist je Monat (Bestellungen, netto, Umsatzsteuer, brutto) aus bestätigten Bestellungen nach Bestelldatum — der laufende Monat bis heute.';

-- Ist je Planprodukt (0151): derselbe Monatsbegriff.
create or replace function planprodukt_ist(p_monate int default 3)
returns table (planprodukt_id uuid, monat date, stueck numeric, netto numeric)
language sql stable as $$
  select u.planprodukt_id, u.monat, u.stueck, u.netto
  from umsatz_ist(p_monate) u
  where u.planprodukt_id is not null;
$$;

-- USt-Vorschlag (0060): Bestellungen des Monats nach deutscher Zeit.
create or replace function ust_zahllast_vorschlag(p_monat date)
returns table (umsatzsteuer numeric, vorsteuer numeric, zahllast numeric, faellig_am date)
language sql stable as $$
  with grenzen as (
    select date_trunc('month', p_monat)::date as von,
           (date_trunc('month', p_monat) + interval '1 month' - interval '1 day')::date as bis
  ), ust as (
    select coalesce(sum(t.tax), 0) as wert
    from sales_orders so
    cross join lateral sales_order_total(so.id) t, grenzen g
    where so.state = 'sale' and bestelltag(so.order_date) between g.von and g.bis
  ), vst as (
    select coalesce(sum(case when b.is_credit_note then -t.tax else t.tax end), 0) as wert
    from vendor_bills b
    cross join lateral vendor_bill_total(b.id) t, grenzen g
    where b.state in ('posted', 'paid')
      and b.bill_date between g.von and g.bis
  )
  select round(ust.wert, 2), round(vst.wert, 2), round(ust.wert - vst.wert, 2),
         (date_trunc('month', p_monat)
          + make_interval(months => coalesce(
              (select (value->>'ust_frist_monate')::int from settings where key = 'finanzen'), 1))
          + make_interval(days => coalesce(
              (select (value->>'ust_zahltag')::int from settings where key = 'finanzen'), 10) - 1))::date
  from ust, vst;
$$;

-- Der bisherige Vorschlag verglich den Zeitstempel der Bestellung mit dem
-- Datum des Monatsletzten — und ließ damit den letzten Tag des Monats aus.
-- Offene Vorschläge, die noch nicht fällig sind, werden neu gerechnet;
-- fällige, bezahlte und von Hand erfasste Termine bleiben, wie sie sind.
update steuerzahlungen s
set betrag = n.zahllast,
    notiz = concat_ws(' · ', nullif(s.notiz, ''),
              format('Neu gerechnet (vorher %s €): der letzte Tag des Monats fehlte', s.betrag))
from (
  select x.id, (select v.zahllast from ust_zahllast_vorschlag(x.zeitraum_von) v) as zahllast
  from steuerzahlungen x
  where x.art = 'ust' and x.quelle = 'vorschlag'
    and x.bezahlt_am is null and x.faellig_am >= current_date
) n
where n.id = s.id and n.zahllast is distinct from s.betrag;

-- --- Cashflow ----------------------------------------------------------------

-- Der Rumpf ist finanz_prognose_kern aus 0150 mit den zwei Änderungen oben
-- (fest_ein, steuer_aus) und zwei zusätzlichen Spalten: ein_fest (aus schon
-- eingegangenen Bestellungen) und ein_plan (aus dem Planumsatz).
create or replace function finanz_cashflow(
  p_szenario text,
  p_raster text,
  p_perioden int,
  p_mit_planung boolean
) returns table (
  periode_start date,
  periode_ende date,
  anfangssaldo numeric,
  einzahlungen numeric,
  aus_bestellungen numeric,
  aus_vertraegen numeric,
  aus_darlehen numeric,
  aus_steuern numeric,
  aus_variable_quote numeric,
  auszahlungen numeric,
  endsaldo numeric,
  ein_fest numeric,
  ein_plan numeric
)
language sql stable as $$
with par as (
  select case when p_szenario in ('best', 'base', 'worst') then p_szenario else 'base' end as szenario,
         case when p_raster = 'woche' then 'woche' else 'monat' end as raster,
         coalesce(p_perioden, case when p_raster = 'woche' then 13 else 12 end) as n
),
e as (
  select finanz_einstellung('wareneinsatz_pct', 30)       as wareneinsatz_pct,
         finanz_einstellung('versand_pct', 6)             as versand_pct,
         finanz_einstellung('fees_pct', 3)                as fees_pct,
         finanz_einstellung('ust_satz_pct', 19)           as ust_satz_pct,
         finanz_einstellung('ust_zahltag', 10)::int       as ust_zahltag,
         finanz_einstellung('ust_frist_monate', 1)::int   as ust_frist_monate,
         finanz_einstellung('ust_zahllast_quote_pct', 8)  as ust_quote_pct,
         finanz_einstellung('shopify_versatz_tage', 0)::int  as shopify_versatz,
         finanz_einstellung('rechnung_versatz_tage', 14)::int as rechnung_versatz
),
perioden as (
  select gs + 1 as nr,
         case when par.raster = 'woche'
              then (date_trunc('week', current_date) + gs * interval '1 week')::date
              else (date_trunc('month', current_date) + gs * interval '1 month')::date end as von,
         case when par.raster = 'woche'
              then (date_trunc('week', current_date) + (gs + 1) * interval '1 week')::date - 1
              else (date_trunc('month', current_date) + (gs + 1) * interval '1 month')::date - 1 end as bis
  from par
  cross join lateral generate_series(0, par.n - 1) gs
),
horizont as (select min(von) as von, max(bis) as bis from perioden),
-- Der jüngste Kontostand: was bis dahin bestellt wurde, steckt in den Kontoständen.
stichtag as (select max(s.stichtag) as tag from finanz_saldo() s),

-- Einzahlungen aus dem Planumsatz -------------------------------------------
kanal as (
  -- Shopify-Anteil der letzten drei vollen Monate; ohne Historie: alles
  -- Shopify (D2C-Grundannahme, Versatz 0 ist die konservativere Richtung
  -- nur scheinbar — beim Rechnungsversatz käme Geld später, dafür fehlt es
  -- am Anfang; die Quote ist schlicht die beste verfügbare Schätzung).
  select coalesce(
    sum(t.net) filter (where so.source = 'shopify') / nullif(sum(t.net), 0), 1
  ) as shopify_quote
  from sales_orders so
  cross join lateral sales_order_total(so.id) t
  where so.state = 'sale'
    and so.order_date >= date_trunc('month', current_date) - interval '3 months'
    and so.order_date <  date_trunc('month', current_date)
),
plan_tage as (
  select gs::date as tag,
         up.umsatz_netto
           / extract(day from (up.monat + interval '1 month' - interval '1 day'))::numeric as netto_tag
  from umsatzplan up
  join par on up.szenario = par.szenario
  cross join horizont h
  cross join lateral generate_series(up.monat, (up.monat + interval '1 month')::date - 1,
                                     interval '1 day') gs
  where up.umsatz_netto > 0
    and gs::date > current_date         -- bis heute zählt das Ist (fest_ein), ab morgen der Plan
    and gs::date <= h.bis
),
umsatz_ein as (
  select pt.tag + e.shopify_versatz as datum,
         pt.netto_tag * (1 + e.ust_satz_pct / 100) * k.shopify_quote as betrag
  from plan_tage pt, e, kanal k
  union all
  select pt.tag + e.rechnung_versatz,
         pt.netto_tag * (1 + e.ust_satz_pct / 100) * (1 - k.shopify_quote)
  from plan_tage pt, e, kanal k
),
-- Fest: Bestellungen, die schon da sind, deren Geld aber noch nicht im
-- Kontostand steckt — alles nach dem Stichtag der Kontostände (ohne
-- Kontostand: ab heute). Das Geld kommt mit dem Auszahlungsversatz.
fest_ein as (
  select bestelltag(so.order_date)
           + case when so.source = 'shopify' then e.shopify_versatz else e.rechnung_versatz end as datum,
         t.gross as betrag,
         t.net as netto
  from sales_orders so
  cross join lateral sales_order_total(so.id) t
  cross join e
  cross join stichtag st
  where so.state = 'sale'
    and bestelltag(so.order_date) >= coalesce(st.tag + 1, current_date)
),
sonst_ein as (
  select d.auszahlung_am as datum, d.betrag
  from darlehen d
  where d.status = 'geplant' and d.auszahlung_am is not null
  union all
  select s.faellig_am, abs(s.betrag)
  from steuerzahlungen s
  where s.bezahlt_am is null and s.betrag < 0
),

-- Auszahlungen: Bestellungen (drei disjunkte Quellen) ------------------------
po_aus as (
  -- (a) offene Zahlplan-Raten
  select zahlplan_faelligkeit(r) as datum, zahlplan_betrag(r) as betrag
  from zahlplan_raten r
  join purchase_orders po on po.id = r.purchase_order_id
  where r.bezahlt_am is null
    and po.state in ('purchase', 'done')   -- 0123: nur bestätigte (auch gesperrte), keine Anfragen
  union all
  -- (b) gebuchte Rechnungen mit offenem Rest — nur ohne Zahlplan an der PO
  select coalesce(b.due_date, b.bill_date), vendor_bill_offen(b.id)
  from vendor_bills b
  where b.state = 'posted'
    and not b.is_credit_note
    and vendor_bill_offen(b.id) > 0
    and not exists (select 1 from zahlplan_raten r
                    where r.purchase_order_id = b.purchase_order_id)
  union all
  -- (c) Restobligo: bestellt, aber weder Zahlplan noch (deckende) Rechnung.
  -- Fällig nach Zahlungsbedingung auf die erwartete Ankunft.
  select payment_term_due_date(po.payment_term_id,
           coalesce(po.eta_confirmed, po.expected_arrival::date, current_date)),
         rest.betrag
  from purchase_orders po
  cross join lateral (
    select round(t.gross * po.exchange_rate, 2)
         - coalesce((select sum(round(bt.gross * exchange_rate_at(b.currency, b.bill_date), 2))
                     from vendor_bills b
                     cross join lateral vendor_bill_total(b.id) bt
                     where b.purchase_order_id = po.id
                       and b.state in ('posted', 'paid')
                       and not b.is_credit_note), 0) as betrag
    from purchase_order_total(po.id) t
  ) rest
  where po.state in ('purchase', 'done')   -- 0123: gesperrte Bestellungen verschwanden sonst
    and rest.betrag > 0
    and not exists (select 1 from zahlplan_raten r where r.purchase_order_id = po.id)
  union all
  -- (d) 0150: Planbestellungen — die Zahlung im geplanten Monat.
  select pb.zahlung_am, pb.betrag
  from planbestellungen pb
  where p_mit_planung
),
vertrag_aus as (
  select z.faellig_am as datum, z.betrag_eur as betrag
  from vertraege v
  cross join horizont h
  cross join lateral vertrag_zahlungen_bis(v.id, h.bis) z
  where not exists (
    select 1 from zahlungen za
    where za.vertrag_id = v.id and za.storniert_am is null
      and date_trunc('month', za.gezahlt_am) = date_trunc('month', z.faellig_am))
),
darlehen_aus as (
  select r.faellig_am as datum, r.zins + r.tilgung as betrag
  from darlehen_raten r
  join darlehen d on d.id = r.darlehen_id
  where r.bezahlt_am is null
    and d.status in ('geplant', 'laufend')
    and r.zins + r.tilgung > 0
),
steuer_aus as (
  select s.faellig_am as datum, s.betrag
  from steuerzahlungen s
  where s.bezahlt_am is null and s.betrag > 0
  union all
  -- Monate ohne USt-Termin (Vormonat, laufender Monat, Planmonate): bis heute
  -- das Ist — Umsatzsteuer der Bestellungen minus Vorsteuer —, für die Tage
  -- ab morgen die Quote auf den Planumsatz. So springt die Zahl nicht erst
  -- am Monatsersten vom Plan auf das Ist.
  select x.faellig, x.betrag
  from (
    select (m.monat + (e.ust_frist_monate || ' months')::interval)::date + (e.ust_zahltag - 1) as faellig,
           case when m.monat <= date_trunc('month', current_date)::date
                then (select v.zahllast from ust_zahllast_vorschlag(m.monat) v) else 0 end
           + round(coalesce((select sum(pt.netto_tag) from plan_tage pt
                             where pt.tag >= m.monat and pt.tag < (m.monat + interval '1 month')::date), 0)
                   * e.ust_quote_pct / 100, 2) as betrag
    from (select gs::date as monat
          from horizont h
          cross join lateral generate_series(
            (date_trunc('month', current_date) - interval '1 month')::date,
            date_trunc('month', h.bis)::date, interval '1 month') gs) m
    cross join e
    where not exists (select 1 from steuerzahlungen s
                      where s.art = 'ust' and s.zeitraum_von = m.monat)
  ) x
  where x.betrag > 0
),

-- Variable Quote mit kumulativem Deckungskonto -------------------------------
deckung as (
  select coalesce((select sum(pv.valuation_total)
                   from product_variants pv
                   join product_templates pt2 on pt2.id = pv.template_id
                   where pv.active and pt2.type = 'goods'), 0)
       + coalesce((select sum(round((l.qty - l.qty_received) * l.price_unit
                                    * (1 - l.discount / 100) * po.exchange_rate, 2))
                   from purchase_order_lines l
                   join purchase_orders po on po.id = l.order_id
                   where po.state = 'purchase' and l.qty > l.qty_received), 0)
       -- 0150: eine Planbestellung deckt wie eine bestätigte Bestellung —
       -- ihr Wert wandert von der Quote in die konkrete Zahlung. Nur was im
       -- Zeitraum auch bezahlt wird, sonst deckte Ware, deren Zahlung die
       -- Prognose gar nicht zeigt.
       + coalesce((select sum(pb.betrag)
                   from planbestellungen pb
                   cross join horizont h
                   where p_mit_planung and pb.zahlung_am <= h.bis), 0) as wert
),
periode_netto as (
  select p.nr, coalesce(sum(pt.netto_tag), 0) as netto
  from perioden p
  left join plan_tage pt on pt.tag between p.von and p.bis
  group by p.nr
),
quote_rest as (
  select pn.nr,
         greatest(0, sum(pn.netto) over (order by pn.nr) * e.wareneinsatz_pct / 100
                     - d.wert) as rest
  from periode_netto pn, e, deckung d
),
quote_aus as (
  select nr, rest - coalesce(lag(rest) over (order by nr), 0) as wareneinsatz
  from quote_rest
),
-- Auch feste Bestellungen kosten Versand und Gebühren: ihr Netto je Periode
-- (zum Zeitpunkt der Einzahlung) geht in dieselbe Quote wie der Planumsatz.
fest_periode as (
  select p.nr, coalesce(sum(f.netto), 0) as netto
  from perioden p
  left join fest_ein f on greatest(f.datum, current_date) between p.von and p.bis
  group by p.nr
),

-- Zusammenbau ----------------------------------------------------------------
fluss as (
  select 'plan' as art, datum, betrag from umsatz_ein
  union all select 'fest',     datum, betrag from fest_ein
  union all select 'ein',      datum, betrag from sonst_ein
  union all select 'po',       datum, betrag from po_aus
  union all select 'vertrag',  datum, betrag from vertrag_aus
  union all select 'darlehen', datum, betrag from darlehen_aus
  union all select 'steuer',   datum, betrag from steuer_aus
),
je_periode as (
  select p.nr,
         coalesce(sum(f.betrag) filter (where f.art in ('ein', 'plan', 'fest')), 0) as ein,
         coalesce(sum(f.betrag) filter (where f.art = 'fest'), 0)     as ein_fest,
         coalesce(sum(f.betrag) filter (where f.art = 'plan'), 0)     as ein_plan,
         coalesce(sum(f.betrag) filter (where f.art = 'po'), 0)       as po,
         coalesce(sum(f.betrag) filter (where f.art = 'vertrag'), 0)  as vertrag,
         coalesce(sum(f.betrag) filter (where f.art = 'darlehen'), 0) as darlehen,
         coalesce(sum(f.betrag) filter (where f.art = 'steuer'), 0)   as steuer
  from perioden p
  left join fluss f on greatest(f.datum, current_date) between p.von and p.bis
  group by p.nr
),
start as (select coalesce((select sum(saldo) from finanz_saldo()), 0) as saldo),
verlauf as (
  select p.nr, p.von, p.bis,
         jp.ein, jp.ein_fest, jp.ein_plan, jp.po, jp.vertrag, jp.darlehen, jp.steuer,
         qa.wareneinsatz + (pn.netto + fp.netto) * (e.versand_pct + e.fees_pct) / 100 as variabel
  from perioden p
  join je_periode jp on jp.nr = p.nr
  join quote_aus qa on qa.nr = p.nr
  join periode_netto pn on pn.nr = p.nr
  join fest_periode fp on fp.nr = p.nr
  cross join e
)
select v.von,
       v.bis,
       round(s.saldo + coalesce(sum(v.ein - v.aus_summe)
               over (order by v.nr rows between unbounded preceding and 1 preceding), 0), 2),
       round(v.ein, 2),
       round(v.po, 2),
       round(v.vertrag, 2),
       round(v.darlehen, 2),
       round(v.steuer, 2),
       round(v.variabel, 2),
       round(v.aus_summe, 2),
       round(s.saldo + sum(v.ein - v.aus_summe) over (order by v.nr), 2),
       round(v.ein_fest, 2),
       round(v.ein_plan, 2)
from (select verlauf.*,
             po + vertrag + darlehen + steuer + variabel as aus_summe
      from verlauf) v
cross join start s
order by v.nr;
$$;

comment on function finanz_cashflow is
  'Cashflow-Prognose (0152): wie finanz_prognose, zusätzlich ein_fest (Einzahlungen aus schon eingegangenen Bestellungen nach dem Stichtag der Kontostände) und ein_plan (aus dem Planumsatz ab morgen). USt für Monate ohne Termin: Ist bis heute + Quote auf den Plan ab morgen.';

-- Name und Spalten bleiben: alle bisherigen Aufrufer rechnen mit der neuen Regel.
create or replace function finanz_prognose_kern(
  p_szenario text,
  p_raster text,
  p_perioden int,
  p_mit_planung boolean
) returns table (
  periode_start date,
  periode_ende date,
  anfangssaldo numeric,
  einzahlungen numeric,
  aus_bestellungen numeric,
  aus_vertraegen numeric,
  aus_darlehen numeric,
  aus_steuern numeric,
  aus_variable_quote numeric,
  auszahlungen numeric,
  endsaldo numeric
)
language sql stable as $$
  select c.periode_start, c.periode_ende, c.anfangssaldo, c.einzahlungen, c.aus_bestellungen,
         c.aus_vertraegen, c.aus_darlehen, c.aus_steuern, c.aus_variable_quote, c.auszahlungen, c.endsaldo
  from finanz_cashflow(p_szenario, p_raster, p_perioden, p_mit_planung) c;
$$;
