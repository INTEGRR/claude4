-- ============================================================================
-- 0166 — Ohne Berechnung: kostenfreies Muster oder Leihgabe am Verkaufsauftrag
-- (Entscheidungslog 2026-12-11)
--
-- Manchmal geht Ware umsonst raus (Muster an Presse, Influencer) oder nur
-- leihweise. Der Ablauf ist bis auf die Zahlung derselbe: Fertigung,
-- Lieferung, Versand. `sales_orders.ohne_berechnung` ('muster' | 'leihgabe')
-- kennzeichnet den Auftrag:
--   * Es entsteht KEINE Rechnung — weder automatisch mit der Lieferung noch
--     von Hand. Damit auch keine Zahlung, Mahnung, Fälligkeit, kein DATEV-Satz.
--   * Alle Positionen tragen 100 % Rabatt, der Preis der Position bleibt
--     stehen (Warenwert fürs Zolldokument). Auftragssumme und Umsatz sind
--     dadurch 0, ohne dass eine Auswertung umgebaut wird (sale_line_subtotal).
--
--  * sales_orders.ohne_berechnung, sales_order_lines.rabatt_vor_ohne_berechnung
--  * sales_order_ohne_berechnung_aenderbar / sales_order_ohne_berechnung_setzen
--  * Trigger: neue Zeile eines solchen Auftrags bekommt 100 % Rabatt
--  * Trigger: keine Rechnung zu einem solchen Auftrag
--  * stock_pickings_kundenrechnung (Körper aus 0117): Automatik überspringt sie
-- ============================================================================

alter table sales_orders add column if not exists ohne_berechnung text
  check (ohne_berechnung in ('muster', 'leihgabe'));

comment on column sales_orders.ohne_berechnung is
  'Ohne Berechnung (0166): ''muster'' = kostenfreies Muster (Presse, Influencer), ''leihgabe'' = Leihgabe; NULL = normaler Auftrag. Es entsteht keine Rechnung, alle Positionen tragen 100 % Rabatt, der Preis bleibt als Warenwert stehen; Fertigung und Lieferung laufen normal.';

alter table sales_order_lines add column if not exists rabatt_vor_ohne_berechnung numeric(5, 2);

comment on column sales_order_lines.rabatt_vor_ohne_berechnung is
  'Rabatt der Zeile, bevor der Auftrag „ohne Berechnung“ wurde (0166) — kommt zurück, wenn die Kennzeichnung fällt. NULL = Zeile war nie umgestellt.';

create or replace function ohne_berechnung_text(p_art text) returns text
language sql immutable as $$
  select case p_art when 'muster' then 'Kostenfreies Muster' when 'leihgabe' then 'Leihgabe' end
$$;

comment on function ohne_berechnung_text(text) is
  'Anzeigename der Kennzeichnung sales_orders.ohne_berechnung (0166).';

-- NULL = die Kennzeichnung darf gesetzt, gewechselt oder genommen werden, sonst der Grund.
create or replace function sales_order_ohne_berechnung_aenderbar(p_order uuid) returns text
language sql stable as $$
  select case
    when o.source = 'shopify'
      then 'Shop-Bestellungen rechnet der Shop ab — Muster und Leihgaben bitte in KRNL als eigenen Auftrag anlegen'
    when o.state = 'cancel'
      then 'Auftrag ' || o.number || ' ist storniert'
    when o.locked
      then 'Auftrag ' || o.number || ' ist gesperrt und kann nicht geändert werden'
    when exists (select 1 from sales_order_lines l
                 where l.order_id = o.id and (l.qty_delivered > 0 or l.qty_invoiced > 0))
      then 'Auftrag ' || o.number || ' ist schon geliefert oder berechnet — die Abrechnung lässt sich nicht mehr umstellen (bitte einen neuen Auftrag anlegen)'
  end
  from sales_orders o where o.id = p_order
$$;

comment on function sales_order_ohne_berechnung_aenderbar(uuid) is
  'NULL = „Ohne Berechnung“ (Muster/Leihgabe) darf am Auftrag geändert werden, sonst der Grund (0166).';

create or replace function sales_order_ohne_berechnung_setzen(p_order uuid, p_art text, p_actor text default 'system')
returns boolean
language plpgsql
set search_path = public, pg_temp as $$
declare
  o       sales_orders%rowtype;
  v_art   text := nullif(p_art, '');
  v_grund text;
begin
  if v_art is not null and v_art not in ('muster', 'leihgabe') then
    raise exception 'Unbekannte Art „%“ — möglich sind Kostenfreies Muster und Leihgabe', p_art;
  end if;
  select * into o from sales_orders where id = p_order for update;
  if o.id is null then raise exception 'Verkaufsauftrag nicht gefunden'; end if;
  if o.ohne_berechnung is not distinct from v_art then return false; end if;

  v_grund := sales_order_ohne_berechnung_aenderbar(p_order);
  if v_grund is not null then raise exception '%', v_grund; end if;

  update sales_orders set ohne_berechnung = v_art where id = p_order;
  if v_art is not null and o.ohne_berechnung is null then
    update sales_order_lines
       set rabatt_vor_ohne_berechnung = discount, discount = 100
     where order_id = p_order and display_type is null;
  elsif v_art is null then
    update sales_order_lines
       set discount = coalesce(rabatt_vor_ohne_berechnung, 0), rabatt_vor_ohne_berechnung = null
     where order_id = p_order and display_type is null;
  end if;

  perform log_event('sales_order', p_order, 'note',
    case when v_art is not null
      then format('Als %s markiert — ohne Berechnung, es entsteht keine Rechnung', ohne_berechnung_text(v_art))
      else format('%s zurückgenommen — der Auftrag wird wieder berechnet', ohne_berechnung_text(o.ohne_berechnung))
    end, p_actor);
  return true;
end $$;

comment on function sales_order_ohne_berechnung_setzen(uuid, text, text) is
  'Setzt „Ohne Berechnung“ am Auftrag (0166): ''muster'', ''leihgabe'' oder NULL/leer = normal. Positionen auf 100 % Rabatt bzw. zurück auf den Rabatt davor. true = geändert.';

-- Jede neue Zeile eines solchen Auftrags ist ebenfalls ohne Berechnung —
-- egal, über welchen Weg sie entsteht.
create or replace function sales_order_line_ohne_berechnung() returns trigger
language plpgsql as $$
begin
  if new.display_type is null
     and exists (select 1 from sales_orders o where o.id = new.order_id and o.ohne_berechnung is not null) then
    new.rabatt_vor_ohne_berechnung := coalesce(new.discount, 0);
    new.discount := 100;
  end if;
  return new;
end $$;

create trigger sales_order_lines_ohne_berechnung
  before insert on sales_order_lines
  for each row execute function sales_order_line_ohne_berechnung();

-- Zu Muster und Leihgabe gibt es keine Rechnung — auch nicht von Hand.
create or replace function kundenrechnung_ohne_berechnung_sperre() returns trigger
language plpgsql as $$
declare
  v_art text; v_nummer text;
begin
  if new.art = 'rechnung' and new.sales_order_id is not null then
    select o.ohne_berechnung, o.number into v_art, v_nummer from sales_orders o where o.id = new.sales_order_id;
    if v_art is not null then
      raise exception 'Auftrag % ist als % markiert — dazu entsteht keine Rechnung', v_nummer, ohne_berechnung_text(v_art);
    end if;
  end if;
  return new;
end $$;

create trigger kundenrechnungen_ohne_berechnung
  before insert on kundenrechnungen
  for each row execute function kundenrechnung_ohne_berechnung_sperre();

-- Die Automatik überspringt solche Aufträge still (sonst stünde an jeder
-- Lieferung ein Fehler „Rechnung konnte nicht erzeugt werden“).
create or replace function stock_pickings_kundenrechnung() returns trigger
language plpgsql
set search_path = public, pg_temp as $$
declare
  v_kind text;
begin
  if new.origin_model <> 'sales_order' or new.origin_id is null then return null; end if;
  select ot.kind::text into v_kind from operation_types ot where ot.id = new.operation_type_id;
  if v_kind <> 'delivery' then return null; end if;
  if rechnung_modus() = 'aus' then return null; end if;
  -- 0166: Muster und Leihgabe gehen ohne Rechnung raus.
  if exists (select 1 from sales_orders o where o.id = new.origin_id and o.ohne_berechnung is not null) then
    return null;
  end if;
  begin
    perform kundenrechnung_aus_lieferung(new.id, 'system');
  exception when others then
    -- Die Lieferung darf nie an der Rechnung scheitern — der Fehler steht am Beleg.
    perform log_event('stock_picking', new.id, 'error',
      left('Rechnung konnte nicht erzeugt werden: ' || sqlerrm, 500), 'system');
  end;
  return null;
end $$;
