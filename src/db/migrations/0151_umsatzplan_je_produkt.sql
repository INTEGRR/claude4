-- ===========================================================================
-- 0151  Umsatzplan je Produkt: Planprodukte mit Stückzahl und Preis
-- ===========================================================================
-- Der Umsatzplan (0061) war EINE Summe je Monat und Szenario — vorgeschlagen
-- aus dem Vorjahresmonat. Für ein Sortiment, dessen Umsatz an wenigen
-- Produkten hängt (und an einem, das es im Vorjahr noch nicht gab), plant
-- man anders: Stück je Monat mal Preis, je Produkt, mit eigener Annahme für
-- Worst, Basis und Best (Entscheidungslog 2026-11-30).
--
--  * planprodukte: das, wofür geplant wird — ein Name, ein Nettopreis.
--    Art 'stueck' rechnet Menge × Preis; Art 'pauschal' ist ein Betrag je
--    Monat (das übrige Sortiment, das niemand einzeln plant).
--  * planprodukt_artikel: welche Artikel zu einem Planprodukt zählen („1800
--    HE" sind drei Artikel) — daraus kommen Ist-Absatz und Durchschnittspreis.
--    Ein Artikel zählt in genau einem Planprodukt, sonst zählte der Ist doppelt.
--  * planprodukt_mengen: geplante Menge je Monat und Szenario. Ohne eigene
--    Worst-/Best-Menge gilt die Basis des Planprodukts.
--  * umsatzplan_aus_produkten: die Summe je Monat und Szenario wird als
--    Handwert in den Umsatzplan geschrieben (plan_setzen). Die Prognose
--    liest weiter nur den Umsatzplan — eine Wahrheit, keine zweite Rechnung.

create table planprodukte (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  art         text not null default 'stueck' check (art in ('stueck', 'pauschal')),
  -- Nettopreis je Stück in Euro; bei 'pauschal' ohne Bedeutung.
  preis_netto numeric(16,2) not null default 0 check (preis_netto >= 0),
  sequence    int not null default 10,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz
);
create unique index planprodukte_name_idx on planprodukte (lower(name));
select attach_touch_trigger('planprodukte');
comment on table planprodukte is
  'Umsatzplan je Produkt (0151): Planprodukte — Stück × Nettopreis (art stueck) oder ein Betrag je Monat (art pauschal). Ihre Summe speist den Umsatzplan.';

create table planprodukt_artikel (
  planprodukt_id uuid not null references planprodukte on delete cascade,
  template_id    uuid not null references product_templates on delete cascade,
  primary key (planprodukt_id, template_id),
  unique (template_id)
);
comment on table planprodukt_artikel is
  'Welche Artikel zu einem Planprodukt zählen (0151) — Grundlage für Ist-Absatz und Durchschnittspreis; ein Artikel zählt in genau einem Planprodukt.';

create table planprodukt_mengen (
  planprodukt_id uuid not null references planprodukte on delete cascade,
  monat          date not null check (monat = date_trunc('month', monat)::date),
  szenario       text not null check (szenario in ('best', 'base', 'worst')),
  -- Stück (art stueck) bzw. Nettobetrag in Euro (art pauschal).
  menge          numeric(16,2) not null check (menge >= 0),
  primary key (planprodukt_id, monat, szenario)
);
comment on table planprodukt_mengen is
  'Geplante Menge je Planprodukt, Monat und Szenario (0151): Stück bzw. bei pauschalen Planprodukten der Nettobetrag.';

-- Ist-Absatz je Planprodukt und Monat: bestätigte Aufträge, Zeilenpreise sind
-- netto. Ab dem ersten Tag des Monats vor p_monate Monaten bis heute.
create or replace function planprodukt_ist(p_monate int default 3)
returns table (planprodukt_id uuid, monat date, stueck numeric, netto numeric)
language sql stable as $$
  select pa.planprodukt_id,
         date_trunc('month', so.order_date)::date as monat,
         sum(l.qty) as stueck,
         round(sum(l.qty * l.price_unit * (1 - coalesce(l.discount, 0) / 100.0)), 2) as netto
  from planprodukt_artikel pa
  join product_variants pv on pv.template_id = pa.template_id
  join sales_order_lines l on l.variant_id = pv.id and l.display_type is null
  join sales_orders so on so.id = l.order_id
  where so.state = 'sale'
    and so.order_date >= date_trunc('month', current_date) - make_interval(months => greatest(p_monate, 0))
  group by 1, 2;
$$;
comment on function planprodukt_ist is
  'Ist-Absatz je Planprodukt und Monat (Stück, Nettoumsatz) aus bestätigten Aufträgen — die letzten p_monate vollen Monate plus der laufende.';

-- Die Summe der Planprodukte in den Umsatzplan schreiben: je Monat alle drei
-- Szenarien, für den laufenden und alle künftigen Monate, für die es
-- Produktmengen gibt. Hat ein Planprodukt für Worst oder Best keine eigene
-- Menge, gilt seine Basis — sonst fehlte es dort ganz, und „Best" könnte
-- unter „Basis" liegen. Monate ohne Produktmengen bleiben, wie sie sind.
create or replace function umsatzplan_aus_produkten(p_actor text default 'system')
returns int
language plpgsql as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select mon.monat, sz.szenario,
           round(sum(coalesce(m.menge, b.menge, 0)
                     * case p.art when 'stueck' then p.preis_netto else 1 end), 2) as summe
    from (select distinct monat from planprodukt_mengen
          where monat >= date_trunc('month', current_date)::date) mon
    cross join (values ('worst'), ('base'), ('best')) sz(szenario)
    cross join planprodukte p
    left join planprodukt_mengen m
      on m.planprodukt_id = p.id and m.monat = mon.monat and m.szenario = sz.szenario
    left join planprodukt_mengen b
      on b.planprodukt_id = p.id and b.monat = mon.monat and b.szenario = 'base'
    group by mon.monat, sz.szenario
  loop
    perform plan_setzen(r.monat, r.szenario, r.summe, p_actor);
    n := n + 1;
  end loop;
  return n;
end $$;
comment on function umsatzplan_aus_produkten is
  'Schreibt die Summe der Planprodukte (Menge × Nettopreis bzw. Pauschalbetrag) je Monat für alle drei Szenarien als Handwert in den Umsatzplan; ohne eigene Worst-/Best-Menge gilt die Basis des Planprodukts.';
