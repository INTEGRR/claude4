-- ===========================================================================
-- 0149  Artikelbild: ein Bild je Variante für Packtisch und Packzettel
-- ===========================================================================
-- Beim Packen soll auf einen Blick zu sehen sein, WAS ins Paket gehört — ein
-- grünes und ein schwarzes Gehäuse unterscheiden sich im Text nur in einem
-- Wort (Entscheidungslog 2026-11-29). KRNL kannte bisher keine Produktbilder.
--
-- Gespeichert wird nur die Adresse des Bildes (im Shop gehostet), nicht das
-- Bild selbst: das Bild der Variante, sonst das Titelbild ihres Shop-Produkts.
-- Gefüllt per Aktion integrationen.produktbilder_holen — bewusst getrennt vom
-- laufenden Produktabgleich mit dem Shop.

alter table product_variants add column if not exists bild_url text;
alter table product_variants add column if not exists bild_at timestamptz;

comment on column product_variants.bild_url is
  'Adresse des Artikelbilds (0149): Bild der Shop-Variante, sonst Titelbild des Shop-Produkts — für Packtisch und Packzettel';
comment on column product_variants.bild_at is
  'Wann das Artikelbild zuletzt aus dem Shop gelesen wurde (0149)';
