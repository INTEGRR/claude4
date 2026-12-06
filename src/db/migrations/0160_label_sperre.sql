-- ===========================================================================
-- 0160  Schutz gegen doppelte Labels: Sperre je Lieferung + eindeutiger Index
-- ===========================================================================
-- Entscheidungslog 2026-12-06: Vor dem Label prüfte KRNL nur per Zählung, ob
-- schon eines existiert. Zwei Arbeitsplätze mit überlappender Auswahl
-- (Massendruck, Einzel-Label, Packtisch) konnten fast gleichzeitig zwei
-- kostenpflichtige Labels für dieselbe Lieferung erzeugen.
--
-- 1. label_sperren: eine Zeile je Lieferung, solange ein Label entsteht.
--    Einfügen = Sperre nehmen (Primärschlüssel), Löschen = freigeben. Eine
--    Sperre älter als 5 Minuten gilt als verwaist (Absturz mitten im
--    DHL-Aufruf) und darf übernommen werden. Kein Session-Lock und keine
--    Transaktion über den DHL-Aufruf (bis 25 s) — die App läuft über einen
--    Transaktions-Pooler.
-- 2. Eindeutiger Teil-Index als Rückhalt: je Lieferung höchstens eine
--    gültige Sendung (nicht storniert, nicht fehlgeschlagen) — dieselbe
--    Bedingung wie die Prüfung in createLabelForPicking. Rein additiv; in
--    der Produktion hat keine Lieferung zwei gültige Sendungen (geprüft).

create table if not exists label_sperren (
  picking_id uuid primary key references stock_pickings (id) on delete cascade,
  seit       timestamptz not null default now()
);

comment on table label_sperren is
  'Label-Sperre je Lieferung (0160): besteht, solange createLabelForPicking ein DHL-Label erzeugt; nach 5 Minuten übernehmbar. Keine Betriebsdaten — leer, wenn gerade kein Label entsteht.';

create unique index if not exists shipments_picking_gueltig_uq
  on shipments (picking_id)
  where picking_id is not null and state not in ('cancelled', 'failure');
