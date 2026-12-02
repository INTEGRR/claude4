-- ===========================================================================
-- 0157  Zolldokument (CN23) an der Sendung — Drittland-Versand
-- ===========================================================================
-- Entscheidungslog 2026-12-02: für DHL Paket International (V53WPAK) liefert
-- DHL das CN23 als EIGENES Dokument neben dem Label (`customsDoc`; der
-- Schalter `combine` hängt es ausdrücklich nicht ans Label). KRNL las bis
-- dahin nur das Label — ein Schweiz-Paket hätte kein CN23 gehabt. Jetzt wird
-- es an der Sendung gespeichert und auf dem A4-Drucker des Platzes gedruckt
-- (Druckart wie der Packzettel).

alter table shipments add column if not exists zoll_pdf bytea;

comment on column shipments.zoll_pdf is
  'Zolldokument CN23 von DHL (0157) — nur bei Drittland-Sendungen; wird mit dem Label erstellt, auf dem A4-Drucker gedruckt und gehört ins Paket.';

-- DESTRUKTIV: nur die Checks für Art und Beleg der Druckaufträge fallen — beide werden direkt darunter um „zolldokument" erweitert neu angelegt; keine Daten gehen verloren.
alter table druckauftraege drop constraint druckauftraege_art_check;
alter table druckauftraege add constraint druckauftraege_art_check
  check (art in ('label', 'zettel', 'packzettel', 'fertigungsetikett', 'artikeletikett', 'zolldokument'));
alter table druckauftraege drop constraint druckauftraege_beleg_check;
alter table druckauftraege add constraint druckauftraege_beleg_check
  check ((art in ('label', 'zolldokument') and shipment_id is not null)
      or (art in ('zettel', 'fertigungsetikett') and mo_id is not null)
      or (art = 'packzettel' and picking_id is not null)
      or (art = 'artikeletikett' and variant_id is not null));
