-- ===========================================================================
-- 0155  Versand-Wächter: jede Sendung wird im Shop gegengeprüft
-- ===========================================================================
-- Entscheidungslog 2026-12-01: sieben Sendungen gingen hinaus, ohne dass der
-- Shop davon erfuhr — die Versandmeldung hatte sich als „erledigt"
-- abgemeldet, niemand wurde benachrichtigt. Der Wächter prüft deshalb
-- unabhängig von der Meldung selbst: 15 Minuten nach dem Ausbuchen fragt er
-- den Shop, ob die Bestellung dort als versendet steht, und meldet sich,
-- wenn nicht. Diese Spalte merkt, dass eine Sendung geprüft ist — jede
-- genau einmal.

alter table shipments add column if not exists shop_meldung_geprueft_at timestamptz;

comment on column shipments.shop_meldung_geprueft_at is
  'Versand-Wächter (0155): wann im Shop gegengeprüft wurde, ob die Bestellung dort als versendet steht. NULL = noch nicht geprüft.';

-- Offene Prüfungen findet der Wächter jede Minute — der Teilindex hält das billig.
create index if not exists shipments_shop_pruefung_idx
  on shipments (created_at) where shop_meldung_geprueft_at is null and state <> 'cancelled';
