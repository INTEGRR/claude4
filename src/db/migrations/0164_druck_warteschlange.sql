-- ===========================================================================
-- 0164  Druck-Warteschlange in KRNL: abbrechen, anhalten, verfallen, Zustand
-- ===========================================================================
-- Entscheidungslog 2026-12-11. Bisher schob der Agent jeden Auftrag sofort in
-- die Windows-Warteschlange; KRNL meldete „gedruckt", sobald Windows ihn
-- angenommen hatte, und wusste danach nichts mehr. Hing der Drucker, stapelten
-- sich die Aufträge in Windows, wo Abbrechen und Anhalten nicht greifen.
--
-- Jetzt lebt die Warteschlange hier: der Agent gibt immer nur EINEN Auftrag an
-- Windows und meldet, was Windows über den Drucker sagt. Dafür:
--
--   * druckauftraege: zwei neue Endzustände („abgebrochen", „verfallen"), der
--     Sammeldruck (beleg_ids: mehrere Zettel in EINEM Auftrag), eine Vorfahrt
--     (prio) und wer abgebrochen hat.
--   * drucker: Pause, der zuletzt gemeldete Zustand des Geräts, die Bitte um
--     Zurücksetzen und wann zuletzt Aufträge abgeholt wurden (für den Verfall).
--
-- Rein additiv (Expand): „gedruckt" behält seine Bedeutung („an Windows
-- übergeben und dort abgearbeitet"), alte Agenten drucken unverändert weiter.

alter table druckauftraege
  add column if not exists beleg_ids uuid[],
  add column if not exists prio int not null default 0,
  add column if not exists beendet_von text,
  add column if not exists neudruck_von uuid references druckauftraege (id) on delete set null;

comment on column druckauftraege.beleg_ids is
  'Sammeldruck (0164): alle Belege dieses Auftrags in Druckreihenfolge — Fertigungsaufträge bei art zettel, Lieferungen bei art packzettel. Null = ein Beleg (mo_id bzw. picking_id).';
comment on column druckauftraege.prio is
  'Vorfahrt in der Warteschlange (0164): höher druckt zuerst, bei Gleichstand der ältere.';
comment on column druckauftraege.beendet_von is
  'Wer den Auftrag abgebrochen hat (0164) — Benutzername oder „system" beim Verfall.';
comment on column druckauftraege.neudruck_von is
  'Neudruck (0164): der Auftrag, dessen Dokument noch einmal geschickt wurde.';

-- DESTRUKTIV: nur der Check der Zustände fällt — er wird direkt darunter um „abgebrochen" und „verfallen" breiter neu angelegt; keine Daten gehen verloren.
alter table druckauftraege drop constraint druckauftraege_status_check;
alter table druckauftraege add constraint druckauftraege_status_check
  check (status in ('offen', 'gedruckt', 'fehler', 'abgebrochen', 'verfallen'));

-- Die Seite „Druck" zeigt je Drucker die jüngsten Aufträge.
create index if not exists druckauftraege_drucker_zeit_idx
  on druckauftraege (drucker_id, created_at desc);

alter table drucker
  add column if not exists pausiert boolean not null default false,
  add column if not exists zustand jsonb,
  add column if not exists zustand_am timestamptz,
  add column if not exists reset_angefordert_am timestamptz,
  add column if not exists reset_erledigt_am timestamptz,
  add column if not exists zuletzt_abgeholt_am timestamptz;

comment on column drucker.pausiert is
  'Angehalten (0164): Aufträge sammeln sich sichtbar, der Agent bekommt keine, bis „Weiter" gedrückt wird.';
comment on column drucker.zustand is
  'Zuletzt vom Agenten gemeldeter Zustand des Geräts (0164): bereit, text, in_windows, laufend, agent, admin.';
comment on column drucker.zustand_am is
  'Wann der Agent den Zustand zuletzt gemeldet hat (0164).';
comment on column drucker.reset_angefordert_am is
  'Bitte um Zurücksetzen (0164): der Agent leert die Windows-Warteschlange des Druckers und setzt reset_erledigt_am.';
comment on column drucker.zuletzt_abgeholt_am is
  'Wann der Agent zuletzt Aufträge abholen wollte (0164). War er länger weg als die Verfallsfrist, verfallen die alten offenen Aufträge, statt Stunden später still zu drucken.';

-- Start ohne Verfallswelle: wer sich bisher gemeldet hat, gilt als bis eben
-- abholbereit — sonst verfielen beim ersten Abruf nach dem Einspielen alle
-- offenen Aufträge, die älter als die Frist sind.
update drucker set zuletzt_abgeholt_am = zuletzt_gesehen where zuletzt_abgeholt_am is null;
