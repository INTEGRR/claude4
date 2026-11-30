-- ===========================================================================
-- 0150  Einkaufsplanung im Cashflow: Planbestellungen
-- ===========================================================================
-- „Was passiert mit der Kasse, wenn ich im Februar PCBs bestelle?" — bisher
-- zeigte die Prognose nur bestätigte Bestellungen (0123) und darüber hinaus
-- die pauschale Wareneinsatz-Quote. Eine Planbestellung ist die Antwort
-- dazwischen (Entscheidungslog 2026-11-30): ein Betrag mit Zahlmonat, auf
-- der Cashflow-Seite in den Monat gezogen und wieder verschoben. Sie ist
-- KEINE Bestellung — kein Beleg im Einkauf, kein Zulauf im Lager, nichts an
-- den Shop. Sie rechnet nur in der Prognose mit.
--
--  * planbestellungen: Bezeichnung, optional Artikel × Menge × EK-Preis,
--    Betrag in Euro (die Zahlung), Zahltag.
--  * finanz_prognose_kern: der volle Körper aus 0123 mit einem Schalter
--    p_mit_planung. Planbestellungen zählen wie bestätigte Bestellungen:
--    die Zahlung im Zahlmonat (Spalte aus_bestellungen), ihr Wert im
--    Deckungskonto — der Wareneinkauf wird vorgezogen, nicht verdoppelt.
--  * finanz_prognose(szenario, raster, perioden) bleibt mit gleicher
--    Signatur und Rückgabe bestehen und rechnet MIT Planung; die Seite fragt
--    den Kern zusätzlich OHNE Planung, um die Wirkung je Periode zu zeigen.

create table planbestellungen (
  id           uuid primary key default gen_random_uuid(),
  bezeichnung  text not null check (length(trim(bezeichnung)) > 0),
  -- Optional: der Artikel, für den geplant wird (Teil aus einer Stückliste).
  variant_id   uuid references product_variants on delete set null,
  menge        numeric(16,4) check (menge is null or menge > 0),
  -- EK-Preis je Stück in Euro, wie er beim Planen galt.
  preis        numeric(18,6) check (preis is null or preis >= 0),
  -- Die Zahlung in Euro — das, womit die Prognose rechnet.
  betrag       numeric(16,2) not null check (betrag > 0),
  zahlung_am   date not null,
  notiz        text,
  erstellt_von text not null default 'system',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz
);
select attach_touch_trigger('planbestellungen');
create index planbestellungen_zahlung_idx on planbestellungen (zahlung_am);
comment on table planbestellungen is
  'Einkaufsplanung im Cashflow (0150): geplante Bestellungen als Betrag mit Zahltag — keine Belege, kein Zulauf; sie zählen nur in finanz_prognose (Zahlung im Zahlmonat, Wert im Deckungskonto).';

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
    and gs::date >= current_date        -- Vergangenheit ist Sache des Ist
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
  select (up.monat + (e.ust_frist_monate || ' months')::interval)::date + (e.ust_zahltag - 1),
         round(up.umsatz_netto * e.ust_quote_pct / 100, 2)
  from umsatzplan up
  join par on up.szenario = par.szenario
  cross join e
  where up.umsatz_netto > 0
    and not exists (select 1 from steuerzahlungen s
                    where s.art = 'ust' and s.zeitraum_von = up.monat)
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

-- Zusammenbau ----------------------------------------------------------------
fluss as (
  select 'ein' as art, datum, betrag from umsatz_ein
  union all select 'ein',      datum, betrag from sonst_ein
  union all select 'po',       datum, betrag from po_aus
  union all select 'vertrag',  datum, betrag from vertrag_aus
  union all select 'darlehen', datum, betrag from darlehen_aus
  union all select 'steuer',   datum, betrag from steuer_aus
),
je_periode as (
  select p.nr,
         coalesce(sum(f.betrag) filter (where f.art = 'ein'), 0)      as ein,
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
         jp.ein, jp.po, jp.vertrag, jp.darlehen, jp.steuer,
         qa.wareneinsatz + pn.netto * (e.versand_pct + e.fees_pct) / 100 as variabel
  from perioden p
  join je_periode jp on jp.nr = p.nr
  join quote_aus qa on qa.nr = p.nr
  join periode_netto pn on pn.nr = p.nr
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
       round(s.saldo + sum(v.ein - v.aus_summe) over (order by v.nr), 2)
from (select verlauf.*,
             po + vertrag + darlehen + steuer + variabel as aus_summe
      from verlauf) v
cross join start s
order by v.nr;
$$;

-- Gleiche Signatur und Rückgabe wie bisher (0123) — alle bestehenden Aufrufe
-- (Seite, finanz_unterdeckung, Tests, KI) rechnen damit MIT Planung.
create or replace function finanz_prognose(
  p_szenario text default 'base',
  p_raster text default 'monat',
  p_perioden int default null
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
  select * from finanz_prognose_kern(p_szenario, p_raster, p_perioden, true);
$$;

comment on function finanz_prognose_kern is
  'Cashflow-Prognose mit Schalter: p_mit_planung = false lässt die Planbestellungen (0150) weg — für den Vergleich „ohne Planung".';
