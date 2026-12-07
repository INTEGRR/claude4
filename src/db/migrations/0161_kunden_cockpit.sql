-- ===========================================================================
-- 0161  Kunden-Cockpit: Zweitadressen, Spuren-Suche, Zeitleiste
-- ===========================================================================
-- Entscheidungslog 2026-12-07 („Kunden-Cockpit"): Jeder Kunde bekommt eine
-- Seite, auf der alles hängt, was zu ihm gehört, und die Schnellsuche findet
-- ihn über jede Spur (Mail, Telefon, Bestell-, Rechnungs-, Sendungs-,
-- Retouren-, Reparatur- und Losnummer). Rein additiv.
--
-- 1. partner_adressen: weitere Mail-Adressen eines Kontakts (ein Kunde
--    schreibt von der Arbeit, bestellt privat). Je Adresse genau ein Kontakt.
-- 2. kunden_spuren: Sicht, kein Abbild. Jede Zeile ist ein Wert, über den
--    ein Kunde gefunden wird. Die Suche filtert mit ilike; Postgres reicht
--    den Filter in jeden Zweig durch, die Trigramm-Indizes unten tragen ihn.
--    Bewusst keine per Trigger gepflegte Tabelle: kein zusätzlicher
--    Schreibpfad im Shopify-Import, nichts, das auseinanderlaufen kann.
-- 3. kunden_zeitleiste: Sicht über alle Belege eines Kontakts, liest live —
--    der Belegstatus bleibt die einzige Wahrheit.

create extension if not exists pg_trgm;

create table if not exists partner_adressen (
  id            uuid primary key default gen_random_uuid(),
  partner_id    uuid not null references partners(id) on delete cascade,
  email         text not null check (email = lower(trim(email)) and email like '%_@_%'),
  notiz         text,
  erfasst_von   text,
  created_at    timestamptz not null default now(),
  unique (email)
);
create index if not exists partner_adressen_partner_idx on partner_adressen (partner_id);

create index if not exists partners_name_trgm on partners using gin (name gin_trgm_ops);
create index if not exists partners_email_trgm on partners using gin (email gin_trgm_ops);
create index if not exists partners_tel_trgm on partners
  using gin (regexp_replace(coalesce(phone, ''), '\D', '', 'g') gin_trgm_ops);
create index if not exists partners_mobil_trgm on partners
  using gin (regexp_replace(coalesce(mobile, ''), '\D', '', 'g') gin_trgm_ops);
create index if not exists partner_adressen_email_trgm on partner_adressen using gin (email gin_trgm_ops);
create index if not exists sales_orders_number_trgm on sales_orders using gin (number gin_trgm_ops);
create index if not exists sales_orders_shopname_trgm on sales_orders using gin (shopify_order_name gin_trgm_ops);
create index if not exists sales_orders_shipmail_trgm on sales_orders using gin (ship_email gin_trgm_ops);
create index if not exists sales_orders_shipname_trgm on sales_orders using gin (ship_name gin_trgm_ops);
create index if not exists sales_orders_shiptel_trgm on sales_orders
  using gin (regexp_replace(coalesce(ship_phone, ''), '\D', '', 'g') gin_trgm_ops);
create index if not exists kundenrechnungen_nummer_trgm on kundenrechnungen using gin (nummer gin_trgm_ops);
create index if not exists shipments_nummer_trgm on shipments using gin (shipment_number gin_trgm_ops);
create index if not exists retouren_nummer_trgm on retouren using gin (nummer gin_trgm_ops);
create index if not exists retouren_email_trgm on retouren using gin (email gin_trgm_ops);
create index if not exists repair_orders_number_trgm on repair_orders using gin (number gin_trgm_ops);
create index if not exists stock_lots_name_trgm on stock_lots using gin (name gin_trgm_ops);

-- Lose, die über eine erledigte Lieferung eines Verkaufsauftrags beim Kunden
-- gelandet sind — die Geräte des Kunden.
create or replace view kunden_geraete as
select so.partner_id, l.id as lot_id, l.name as los, m.variant_id,
       so.id as sales_order_id, coalesce(so.shopify_order_name, so.number) as auftrag,
       coalesce(m.date_done, sp.date_done, so.order_date) as geliefert_am
from move_lot_assignments mla
join stock_lots l on l.id = mla.lot_id
join stock_moves m on m.id = mla.move_id and m.state = 'done'
join stock_pickings sp on sp.id = m.picking_id and sp.state = 'done' and sp.origin_model = 'sales_order'
join operation_types ot on ot.id = sp.operation_type_id and ot.kind = 'delivery'
join sales_orders so on so.id = sp.origin_id;

create or replace view kunden_spuren as
select id as partner_id, 'name' as art, name as wert, 'partner' as ziel_modell, id as ziel_id
  from partners where active
union all
select id, 'mail', email, 'partner', id from partners where active and email is not null
union all
select id, 'telefon', regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 'partner', id
  from partners where active and phone is not null
union all
select id, 'telefon', regexp_replace(coalesce(mobile, ''), '\D', '', 'g'), 'partner', id
  from partners where active and mobile is not null
union all
select partner_id, 'mail', email, 'partner', partner_id from partner_adressen
union all
select partner_id, 'bestellung', number, 'sales_order', id from sales_orders where partner_id is not null
union all
select partner_id, 'bestellung', shopify_order_name, 'sales_order', id
  from sales_orders where partner_id is not null and shopify_order_name is not null
union all
select partner_id, 'mail', ship_email, 'sales_order', id
  from sales_orders where partner_id is not null and ship_email is not null
union all
select partner_id, 'name', ship_name, 'sales_order', id
  from sales_orders where partner_id is not null and ship_name is not null
union all
select partner_id, 'telefon', regexp_replace(coalesce(ship_phone, ''), '\D', '', 'g'), 'sales_order', id
  from sales_orders where partner_id is not null and ship_phone is not null
union all
select partner_id, 'rechnung', nummer, 'kundenrechnung', id from kundenrechnungen where partner_id is not null
union all
select coalesce(so.partner_id, r.partner_id), 'sendung', s.shipment_number,
       case when s.repair_order_id is not null then 'repair_order' else 'sales_order' end,
       coalesce(s.sales_order_id, s.repair_order_id)
  from shipments s
  left join sales_orders so on so.id = s.sales_order_id
  left join repair_orders r on r.id = s.repair_order_id
  where s.shipment_number is not null and coalesce(so.partner_id, r.partner_id) is not null
union all
select partner_id, 'retoure', nummer, 'retoure', id from retouren where partner_id is not null
union all
select partner_id, 'mail', email, 'retoure', id from retouren where partner_id is not null and email is not null
union all
select partner_id, 'reparatur', number, 'repair_order', id from repair_orders where partner_id is not null
union all
select partner_id, 'los', los, 'sales_order', sales_order_id from kunden_geraete where partner_id is not null;

create or replace view kunden_zeitleiste as
select so.partner_id, 'bestellung' as art, so.order_date as datum,
       coalesce(so.shopify_order_name, so.number) as nummer, 'Bestellung' as titel,
       so.state::text as status, so.shopify_brutto as betrag, so.currency as waehrung,
       'sales_order' as ziel_modell, so.id as ziel_id, null::text as extern_link
  from sales_orders so where so.partner_id is not null
union all
select so.partner_id, 'hinweis', so.shopify_halt_seit, coalesce(so.shopify_order_name, so.number),
       'Im Shop angehalten' || coalesce(': ' || so.shopify_halt_grund, ''),
       'angehalten', null, null, 'sales_order', so.id, null
  from sales_orders so where so.partner_id is not null and so.shopify_halt and so.shopify_halt_seit is not null
union all
select coalesce(so.partner_id, r.partner_id), 'sendung', coalesce(s.delivered_at, s.created_at), s.shipment_number,
       coalesce(nullif(s.last_tracking_event ->> 'description', ''), 'Sendung erstellt'),
       s.state::text, null, null,
       case when s.repair_order_id is not null then 'repair_order' else 'sales_order' end,
       coalesce(s.sales_order_id, s.repair_order_id), s.tracking_url
  from shipments s
  left join sales_orders so on so.id = s.sales_order_id
  left join repair_orders r on r.id = s.repair_order_id
  where coalesce(so.partner_id, r.partner_id) is not null
union all
select k.partner_id, 'rechnung', k.rechnungsdatum::timestamptz, k.nummer,
       case when k.art = 'gutschrift' then 'Gutschrift' else 'Rechnung' end
         || case when k.mahnstufe > 0 then ' · Mahnstufe ' || k.mahnstufe else '' end,
       k.status::text, k.brutto, k.waehrung, 'kundenrechnung', k.id, null
  from kundenrechnungen k where k.partner_id is not null
union all
select rt.partner_id, 'retoure', rt.created_at, rt.nummer, 'Retoure' || coalesce(': ' || rt.grund, ''),
       rt.status::text, null, null, 'retoure', rt.id, null
  from retouren rt where rt.partner_id is not null
union all
select r.partner_id, 'reparatur', r.created_at, r.number,
       'Reparatur · ' || variant_display_name(r.variant_id) || case when r.under_warranty then ' · Garantie' else '' end,
       r.state::text, null, null, 'repair_order', r.id, null
  from repair_orders r where r.partner_id is not null
union all
select v.partner_id, 'vorgang', v.created_at, v.number, coalesce(v.titel, v.prozess_code),
       v.state, null, null, 'vorgang', v.id, null
  from vorgaenge v where v.partner_id is not null
union all
select a.record_id, 'notiz', a.created_at, null, a.message, a.actor, null, null, 'partner', a.record_id, null
  from audit_log a where a.model = 'partner' and a.kind = 'note';
