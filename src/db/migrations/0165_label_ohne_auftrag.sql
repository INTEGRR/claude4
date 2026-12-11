-- ===========================================================================
-- 0165  Versandlabel ohne Auftrag: Sendung an einen Kontakt
-- ===========================================================================
-- Entscheidungslog 2026-12-11: Im Versand entsteht ein DHL-Label auch ohne
-- Lieferung und ohne Reparatur — der Empfänger wird aus den Kontakten
-- gewählt, die Adresse daraus übernommen und ist vor dem Label änderbar.
-- Kein Warenausgang, keine Shop-Meldung: nur das Label.
--
-- Expand: eine Sendung hängt jetzt an GENAU EINEM von dreien — Lieferung,
-- Reparatur oder (neu) direkt am Kontakt. Bestehende Zeilen erfüllen die
-- weitere Bedingung unverändert.

alter table shipments
  add column if not exists partner_id uuid references partners on delete restrict,
  add column if not exists empfaenger jsonb,
  add column if not exists referenz text;

-- DESTRUKTIV: der Check wird nur durch eine weitere Fassung ersetzt (zwei Belege ODER Kontakt); keine Zeile und keine Spalte geht verloren.
alter table shipments drop constraint if exists shipments_genau_ein_beleg;
alter table shipments
  add constraint shipments_genau_ein_beleg
  check (num_nonnulls(picking_id, repair_order_id, partner_id) = 1);

create index if not exists shipments_partner_idx on shipments (partner_id)
  where partner_id is not null;

comment on column shipments.partner_id is
  'Versandlabel ohne Auftrag (0165): Empfänger ist ein Kontakt — Sendung ohne Lieferung und ohne Reparatur, kein Warenausgang, keine Shop-Meldung.';
comment on column shipments.empfaenger is
  'Nur beim Label ohne Auftrag (0165): die Adresse, wie sie auf dem Label steht (name, company, street, house_number, addition, zip, city, country_code) — sie darf von der Kontaktadresse abweichen.';
comment on column shipments.referenz is
  'Nur beim Label ohne Auftrag (0165): freier Vermerk, z. B. „Muster Presse" — steht als Referenz auf dem Label.';
