-- ===========================================================================
-- 0156  Rechnungen vom Bruttopreis des Shops
-- ===========================================================================
-- Entscheidungslog 2026-12-01: der Shop führt Bruttopreise. KRNL speicherte
-- je Position nur den Nettopreis (zwei Stellen) und rechnete auf der Rechnung
-- 19 % wieder hoch — bei Preisen wie 9,99 € fehlte ein Cent (8,39 + 1,59 =
-- 9,98). Im Probelauf wichen 164 von 400 Bestellungen um einen Cent ab.
--
-- Jetzt trägt die Auftragszeile zusätzlich den Bruttopreis des Shops (nach
-- Rabatt) und der Auftrag den Brutto-Versand; die Rechnung rechnet davon
-- herunter: USt = Brutto × Satz / (100 + Satz), Netto = Brutto − USt.
-- Ohne Bruttopreis (eigene Aufträge, B2B netto) bleibt alles wie bisher.

alter table sales_order_lines add column if not exists preis_brutto numeric(16, 2);
alter table sales_order_lines add column if not exists listenpreis_brutto numeric(16, 2);
alter table sales_orders add column if not exists versand_brutto numeric(16, 2);
alter table kundenrechnung_positionen add column if not exists einzelpreis_brutto numeric(16, 2);
alter table kundenrechnung_positionen add column if not exists listenpreis_brutto numeric(16, 2);

comment on column sales_order_lines.preis_brutto is
  'Brutto-Stückpreis nach Rabatt, wie ihn der Shop berechnet (0156). NULL = Nettopreis führt (eigene Aufträge); dann rechnet die Rechnung vom Netto hoch.';
comment on column sales_order_lines.listenpreis_brutto is
  'Brutto-Listenpreis vor Rabatt (0156) — nur bei Shop-Positionen mit Rabatt.';
comment on column sales_orders.versand_brutto is
  'Versandkosten brutto laut Shop (0156). NULL = versandkosten (netto) führt.';
comment on column kundenrechnung_positionen.einzelpreis_brutto is
  'Brutto-Stückpreis der Position (0156) — gesetzt, wenn die Rechnung vom Brutto heruntergerechnet wurde.';

-- --- Rechnung aus der Lieferung: vom Brutto herunter, wo der Shop brutto führt --------------
create or replace function kundenrechnung_aus_lieferung(p_picking uuid, p_actor text default 'system')
returns uuid
language plpgsql
set search_path = public, pg_temp as $$
declare
  p          stock_pickings%rowtype;
  o          sales_orders%rowtype;
  k          partners%rowtype;
  v_kind     text;
  v_einst    jsonb;
  v_probe    boolean := rechnung_modus() = 'test';
  v_id       uuid;
  v_nr       text;
  v_datum    date := current_date;
  v_faellig  date;
  v_anschrift jsonb;
  v_ansprech text;
  v_kundennr text;
  v_seq      int := 10;
  v_netto    numeric;
  v_steuer   numeric;
  v_brutto   numeric;
  v_rate     numeric;
  v_zeilen   int := 0;
  m          record;
begin
  select * into p from stock_pickings where id = p_picking for update;
  if p.id is null then raise exception 'Lieferung nicht gefunden'; end if;
  if p.origin_model <> 'sales_order' then
    raise exception 'Nur Lieferungen zu Verkaufsaufträgen werden abgerechnet';
  end if;
  select ot.kind::text into v_kind from operation_types ot where ot.id = p.operation_type_id;
  if v_kind <> 'delivery' then raise exception 'Nur Warenausgänge werden abgerechnet'; end if;
  if p.state <> 'done' then raise exception 'Die Lieferung % ist noch nicht gebucht', p.number; end if;
  if exists (select 1 from kundenrechnungen
             where picking_id = p.id and art = 'rechnung' and status <> 'storniert' and probe = v_probe) then
    raise exception 'Die Lieferung % ist bereits abgerechnet', p.number;
  end if;

  select * into o from sales_orders where id = p.origin_id;
  select * into k from partners where id = o.partner_id;
  select coalesce(value, '{}'::jsonb) into v_einst from settings where key = 'rechnung';

  -- Anschrift: Rechnungsanschrift des Shops, sonst Lieferadresse des Auftrags, sonst Kundenstamm.
  if o.rechnungsanschrift is not null and coalesce(o.rechnungsanschrift ->> 'name', '') <> '' then
    v_anschrift := o.rechnungsanschrift;
  elsif o.ship_name is not null then
    v_anschrift := jsonb_build_object(
      'name', o.ship_name, 'street', o.ship_street, 'house', o.ship_house_number, 'street2', o.ship_street2,
      'zip', o.ship_zip, 'city', o.ship_city, 'country', o.ship_country_code,
      'email', coalesce(o.ship_email, k.email), 'vat', k.vat);
  else
    v_anschrift := jsonb_build_object(
      'name', k.name, 'street', k.street, 'house', k.house_number, 'street2', k.street2,
      'zip', k.zip, 'city', k.city, 'country', k.country_code, 'email', k.email, 'vat', k.vat);
  end if;
  v_kundennr := coalesce(nullif(k.ref, ''), nullif(regexp_replace(coalesce(k.shopify_customer_id, ''), '\D', '', 'g'), ''));
  select u.name into v_ansprech from users u where u.id = o.user_id;
  v_faellig := coalesce(
    payment_term_due_date(coalesce(o.payment_term_id, k.customer_payment_term_id), v_datum),
    v_datum + coalesce((v_einst ->> 'zahlungsziel_tage')::int, 14));

  v_nr := next_sequence(case when v_probe then 'kundenrechnung_probe' else 'kundenrechnung' end);
  insert into kundenrechnungen (
    nummer, art, status, sales_order_id, partner_id, picking_id, rechnungsdatum, leistungsdatum,
    faellig_am, zahlungsart, waehrung, anschrift, kundennummer, kundenreferenz, ansprechpartner, probe)
  values (
    v_nr, 'rechnung', 'offen', o.id, o.partner_id, p.id, v_datum, coalesce(p.date_done::date, v_datum),
    v_faellig, case when o.source = 'shopify' then coalesce(o.zahlungsart, 'Shopify') else 'Überweisung' end,
    o.currency, v_anschrift, v_kundennr, coalesce(o.shopify_order_name, o.client_order_ref, o.number), v_ansprech, v_probe)
  returning id into v_id;

  -- Positionen: gelieferte Menge je Variante (mehrere Bewegungen derselben
  -- Variante — etwa nach einer Bestelländerung — werden EINE Rechnungszeile)
  -- × Preis der Auftragszeile (erste Zeile der Variante).
  for m in
    select g.variant_id, g.qty_done, l.id as line_id, l.name, l.price_unit, l.discount, l.tax_rate, l.listenpreis,
           l.preis_brutto, l.listenpreis_brutto,
           coalesce(uo.name, 'Stk') as einheit, l.sequence as lseq
    from (
      select sm.variant_id, sm.uom_id, sum(sm.qty_done) as qty_done, min(sm.created_at) as erste
      from stock_moves sm
      where sm.picking_id = p.id and sm.state = 'done' and sm.qty_done > 0
      group by sm.variant_id, sm.uom_id
    ) g
    left join lateral (
      select l.* from sales_order_lines l
      where l.order_id = o.id and l.variant_id = g.variant_id
      order by l.sequence limit 1
    ) l on true
    left join uoms uo on uo.id = g.uom_id
    order by l.sequence nulls last, g.erste
  loop
    -- Bewegungen ohne Auftragszeile (Kit-Bestandteile) tragen keinen Preis — die Kit-Zeile selbst ist nicht lagergeführt.
    continue when m.line_id is null;
    if m.preis_brutto is not null then
      -- 0156: der Shop führt Bruttopreise — vom Brutto herunterrechnen, sonst
      -- fehlt bei Preisen wie 9,99 € ein Cent (8,39 + 19 % = 9,98).
      v_brutto := round(m.qty_done * m.preis_brutto * (1 - coalesce(m.discount, 0) / 100.0), 2);
      v_steuer := round(v_brutto * m.tax_rate / (100.0 + m.tax_rate), 2);
      v_netto  := v_brutto - v_steuer;
    else
      v_netto  := round(m.qty_done * m.price_unit * (1 - coalesce(m.discount, 0) / 100.0), 2);
      v_steuer := round(v_netto * m.tax_rate / 100.0, 2);
      v_brutto := v_netto + v_steuer;
    end if;
    insert into kundenrechnung_positionen (
      rechnung_id, sequence, art, variant_id, sales_order_line_id, bezeichnung, menge, einheit,
      einzelpreis, listenpreis, rabatt_pct, steuersatz, netto, steuer, brutto, einzelpreis_brutto, listenpreis_brutto)
    values (
      v_id, v_seq, 'position', m.variant_id, m.line_id, m.name, m.qty_done, m.einheit,
      m.price_unit, m.listenpreis, coalesce(m.discount, 0), m.tax_rate, v_netto, v_steuer, v_brutto,
      m.preis_brutto, m.listenpreis_brutto);
    update sales_order_lines set qty_invoiced = qty_invoiced + m.qty_done where id = m.line_id;
    v_seq := v_seq + 10;
    v_zeilen := v_zeilen + 1;
  end loop;

  if v_zeilen = 0 then
    raise exception 'Lieferung %: keine abrechenbare Position', p.number;
  end if;

  -- Versand: einmal je Auftrag, auf der ersten nicht stornierten Rechnung.
  if coalesce(o.versandkosten, 0) > 0 and not exists (
    select 1 from kundenrechnung_positionen kp
    join kundenrechnungen kr on kr.id = kp.rechnung_id
    where kr.sales_order_id = o.id and kr.id <> v_id and kr.art = 'rechnung' and kr.probe = v_probe
      and kr.status <> 'storniert' and kp.art = 'versand') then
    select coalesce(max(steuersatz), 19) into v_rate from kundenrechnung_positionen where rechnung_id = v_id;
    if o.versand_brutto is not null then
      v_brutto := round(o.versand_brutto, 2);
      v_steuer := round(v_brutto * v_rate / (100.0 + v_rate), 2);
      v_netto  := v_brutto - v_steuer;
    else
      v_netto  := round(o.versandkosten, 2);
      v_steuer := round(v_netto * v_rate / 100.0, 2);
      v_brutto := v_netto + v_steuer;
    end if;
    insert into kundenrechnung_positionen (
      rechnung_id, sequence, art, bezeichnung, menge, einheit, einzelpreis, steuersatz, netto, steuer, brutto, einzelpreis_brutto)
    values (v_id, v_seq, 'versand', 'Versand', 1, 'Stk', round(o.versandkosten, 2), v_rate, v_netto, v_steuer, v_brutto, o.versand_brutto);
  end if;

  perform kundenrechnung_summen(v_id);

  -- Shop-Aufträge: bezahlt, wenn der Shop das Geld hat. 0130: meldet Shopify
  -- einen offenen Betrag (Aufpreis nach Bestelländerung, PARTIALLY_PAID),
  -- bleibt die Rechnung offen mit dem Restbetrag und regulärem Zahlungsziel.
  if o.source = 'shopify' and coalesce(o.shopify_offen, 0) > 0 then
    update kundenrechnungen set shop_offen = brutto where id = v_id;
    perform kundenrechnung_shop_abgleich(o.id, p_actor);
  elsif o.source = 'shopify' then
    update kundenrechnungen
       set status = 'bezahlt', bezahlt_am = o.order_date::date, faellig_am = v_datum
     where id = v_id;
  elsif (select brutto from kundenrechnungen where id = v_id) = 0 then
    -- 0124: eine Rechnung über 0,00 € ist ausgeglichen, nicht offen (sonst
    -- bliebe sie dauerhaft offen und wäre mahnbar).
    update kundenrechnungen
       set status = 'bezahlt', bezahlt_am = v_datum, faellig_am = v_datum
     where id = v_id;
  end if;

  perform sales_order_recompute_status(o.id);
  perform log_event('kundenrechnung', v_id, 'state',
    format('%s %s aus Lieferung %s erstellt', case when v_probe then 'Testrechnung (Probelauf)' else 'Rechnung' end, v_nr, p.number), p_actor);
  perform log_event('sales_order', o.id, 'note',
    format('%s %s erstellt (%s)', case when v_probe then 'Testrechnung' else 'Rechnung' end, v_nr, money_text((select brutto from kundenrechnungen where id = v_id))), p_actor);
  return v_id;
end $$;

-- --- Gutschrift: die ganze Position hebt die Rechnung auf den Cent auf ---------------------
create or replace function kundenrechnung_gutschrift(
  p_id uuid,
  p_positionen jsonb default null,
  p_grund text default null,
  p_actor text default 'system'
) returns uuid
language plpgsql
set search_path = public, pg_temp as $$
declare
  r        kundenrechnungen%rowtype;
  v_id     uuid;
  v_nr     text;
  v_voll   boolean := p_positionen is null;
  v_status kundenrechnung_status;
  v_menge  numeric;
  v_netto  numeric;
  v_steuer numeric;
  v_brutto numeric;
  v_seq    int := 10;
  pos      record;
begin
  select * into r from kundenrechnungen where id = p_id for update;
  if r.id is null then raise exception 'Rechnung nicht gefunden'; end if;
  if r.art <> 'rechnung' then raise exception 'Gutschriften lassen sich nicht gutschreiben — bitte eine neue Rechnung stellen'; end if;
  if r.status = 'storniert' then raise exception 'Die Rechnung % ist bereits storniert', r.nummer; end if;

  -- Erstattung steht aus, wenn Geld geflossen ist und nicht der Shop erstattet.
  v_status := case when r.status = 'bezahlt' and coalesce(r.zahlungsart, '') = 'Überweisung'
                   then 'offen'::kundenrechnung_status else 'bezahlt'::kundenrechnung_status end;

  v_nr := next_sequence(case when r.probe then 'gutschrift_probe' else 'gutschrift' end);
  insert into kundenrechnungen (
    nummer, art, status, sales_order_id, partner_id, picking_id, storno_von_id, grund,
    rechnungsdatum, leistungsdatum, faellig_am, zahlungsart, bezahlt_am, waehrung,
    anschrift, kundennummer, kundenreferenz, ansprechpartner, probe)
  values (
    v_nr, 'gutschrift', v_status, r.sales_order_id, r.partner_id, r.picking_id, r.id, p_grund,
    current_date, r.leistungsdatum, current_date, r.zahlungsart,
    case when v_status = 'bezahlt' then current_date end, r.waehrung,
    r.anschrift, r.kundennummer, r.kundenreferenz, r.ansprechpartner, r.probe)
  returning id into v_id;

  for pos in
    select kp.*, g.menge as gut_menge
    from kundenrechnung_positionen kp
    left join lateral (
      select (e ->> 'menge')::numeric as menge
      from jsonb_array_elements(coalesce(p_positionen, '[]'::jsonb)) e
      where (e ->> 'position_id')::uuid = kp.id
      limit 1
    ) g on true
    where kp.rechnung_id = r.id
      and (v_voll or g.menge is not null)
    order by kp.sequence
  loop
    v_menge := case when v_voll then pos.menge else least(pos.gut_menge, pos.menge) end;
    continue when v_menge <= 0;
    if v_menge = pos.menge then
      -- Die ganze Position: genau die Beträge der Rechnung — die Gutschrift hebt sie auf den Cent auf.
      v_netto := pos.netto; v_steuer := pos.steuer; v_brutto := pos.brutto;
    elsif pos.einzelpreis_brutto is not null then
      -- 0156: Bruttopreis des Shops — wie die Rechnung vom Brutto herunterrechnen.
      v_brutto := round(v_menge * pos.einzelpreis_brutto * (1 - coalesce(pos.rabatt_pct, 0) / 100.0), 2);
      v_steuer := round(v_brutto * pos.steuersatz / (100.0 + pos.steuersatz), 2);
      v_netto  := v_brutto - v_steuer;
    else
      v_netto  := round(v_menge * pos.einzelpreis * (1 - coalesce(pos.rabatt_pct, 0) / 100.0), 2);
      v_steuer := round(v_netto * pos.steuersatz / 100.0, 2);
      v_brutto := v_netto + v_steuer;
    end if;
    insert into kundenrechnung_positionen (
      rechnung_id, sequence, art, variant_id, sales_order_line_id, bezeichnung, menge, einheit,
      einzelpreis, listenpreis, rabatt_pct, steuersatz, netto, steuer, brutto, einzelpreis_brutto, listenpreis_brutto)
    values (
      v_id, v_seq, pos.art, pos.variant_id, pos.sales_order_line_id, pos.bezeichnung, v_menge, pos.einheit,
      pos.einzelpreis, pos.listenpreis, pos.rabatt_pct, pos.steuersatz, v_netto, v_steuer, v_brutto,
      pos.einzelpreis_brutto, pos.listenpreis_brutto);
    if pos.sales_order_line_id is not null then
      update sales_order_lines set qty_invoiced = greatest(qty_invoiced - v_menge, 0)
      where id = pos.sales_order_line_id;
    end if;
    v_seq := v_seq + 10;
  end loop;

  if v_seq = 10 then raise exception 'Gutschrift ohne Position — bitte Mengen angeben'; end if;
  perform kundenrechnung_summen(v_id);

  if v_voll then
    update kundenrechnungen set status = 'storniert' where id = r.id;
    perform log_event('kundenrechnung', r.id, 'state',
      format('Storniert durch Gutschrift %s%s', v_nr, case when p_grund is not null then ' — ' || p_grund else '' end), p_actor);
  else
    perform log_event('kundenrechnung', r.id, 'note',
      format('Teilgutschrift %s über %s%s', v_nr,
             money_text((select brutto from kundenrechnungen where id = v_id)),
             case when p_grund is not null then ' — ' || p_grund else '' end), p_actor);
  end if;
  perform log_event('kundenrechnung', v_id, 'state',
    format('Gutschrift %s zu Rechnung %s', v_nr, r.nummer), p_actor);
  if r.sales_order_id is not null then
    perform sales_order_recompute_status(r.sales_order_id);
    perform log_event('sales_order', r.sales_order_id, 'note',
      format('Gutschrift %s zu Rechnung %s (%s)', v_nr, r.nummer,
             money_text((select brutto from kundenrechnungen where id = v_id))), p_actor);
  end if;
  return v_id;
end $$;
