-- ===========================================================================
-- 0154  Protokoll: die Ereignisleiste nach Zeit blättern
-- ===========================================================================
-- Das Protokoll „wer hat wann was gemacht" (Entscheidungslog 2026-12-01)
-- liest audit_log über alle Belege hinweg, das Neueste zuerst. Der
-- bestehende Index (model, record_id, created_at) trägt nur den Verlauf
-- EINES Belegs — für das Blättern nach Zeit kommt dieser dazu.

create index if not exists audit_log_zeit_idx on audit_log (created_at desc, id desc);

comment on table audit_log is
  'Ereignisleiste: Statuswechsel, Notizen, E-Mails und Fehler je Datensatz; model=''aktion'' ist jede ausgeführte Aktion des Torwächters (kind=''error'' = abgewiesener Versuch), model=''user'' sind Anmeldungen und Kontoänderungen. Lesart für Menschen: Einstellungen › Protokoll.';
