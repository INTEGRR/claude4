-- ===========================================================================
-- 0158  Adresse klären bei Bestelleingang — Firma, Packstation, DHL-Prüfung
-- ===========================================================================
-- Entscheidungslog 2026-12-02: Die Lieferadresse wird nicht erst am
-- Packtisch geprüft, sondern gleich nach dem Eingang — der Kunde soll nicht
-- tagelang auf eine Rückfrage warten, und am Packtisch muss kein Paket zur
-- Seite. Ein Mangel (Packstation ohne Postnummer, DHL lehnt die Adresse ab)
-- hält den Auftrag an, bis die Adresse stimmt oder jemand ihn bewusst
-- freigibt.
--
-- Außerdem die Firma der Lieferadresse: Shopify führt sie in einem eigenen
-- Feld, KRNL hat sie bisher nicht gelesen — dort stehen Firmennamen, aber
-- auch „Packstation 577".

alter table sales_orders
  add column if not exists ship_company text,
  add column if not exists adresse_mangel text,
  add column if not exists adresse_geprueft_at timestamptz,
  add column if not exists adresse_freigabe_at timestamptz,
  add column if not exists adresse_freigabe_von text,
  add column if not exists adresse_nach_label text;

comment on column sales_orders.ship_company is
  'Firma der Lieferadresse (0158) — aus Shopify shippingAddress.company; zweite Namenszeile auf dem DHL-Label.';
comment on column sales_orders.adresse_mangel is
  'Adresse klären (0158): was die Eingangsprüfung beanstandet (Klartext). NULL = in Ordnung oder noch nicht geprüft. Hält das Label an, solange nicht freigegeben.';
comment on column sales_orders.adresse_geprueft_at is
  'Adresse klären (0158): wann die Eingangsprüfung lief. NULL = noch nicht geprüft.';
comment on column sales_orders.adresse_freigabe_at is
  'Adresse klären (0158): trotz Mangel bewusst zum Versand freigegeben (Aktion versand.adresse_freigeben).';
comment on column sales_orders.adresse_freigabe_von is
  'Adresse klären (0158): wer freigegeben hat.';
comment on column sales_orders.adresse_nach_label is
  'Lieferadresse in Shopify geändert, nachdem das Label erstellt war (2026-12-03) — „alt → neu", NICHT übernommen. Steht im Versand, bis versand.adresse_hinweis_erledigt sie auf NULL setzt.';

-- Die Karte „Adresse klären" im Versand liest nur Aufträge mit Mangel.
create index if not exists sales_orders_adresse_mangel_idx
  on sales_orders (order_date) where adresse_mangel is not null;

-- Firma für bereits importierte Aufträge aus den gespeicherten Webhooks
-- nachtragen (jüngstes Ereignis je Bestellung; nur wo die PLZ noch passt —
-- eine inzwischen geänderte Adresse bekommt keine fremde Firma).
update sales_orders so
   set ship_company = left(trim(e.company), 200)
  from (
    select distinct on (shopify_order_id) shopify_order_id,
           payload -> 'shipping_address' ->> 'company' as company,
           payload -> 'shipping_address' ->> 'zip' as zip
      from shopify_webhook_events
     where shopify_order_id is not null and payload ? 'shipping_address'
     order by shopify_order_id, received_at desc nulls last
  ) e
 where e.shopify_order_id = so.shopify_order_id
   and so.ship_company is null
   and nullif(trim(e.company), '') is not null
   and so.ship_zip is not distinct from e.zip;
