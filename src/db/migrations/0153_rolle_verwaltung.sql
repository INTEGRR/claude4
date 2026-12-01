-- ===========================================================================
-- 0153  Rolle „Administrator (ohne System)"
-- ===========================================================================
-- Zwei Administratoren (Entscheidungslog 2026-12-01): 'admin' bleibt der
-- Systemadministrator; 'verwaltung' ist der Administrator im Tagesgeschäft —
-- alles außer Integrationen, Abgleichen, Schnittstellen und dem
-- Systemzustand. Die Rechte selbst stehen im Code (auth/permissions.ts,
-- Torwächter); die Datenbank kennt nur den neuen Wert.

alter type user_role add value if not exists 'verwaltung';

-- Wie 'admin' ist 'verwaltung' nur als Hauptrolle vorgesehen. Der Vergleich
-- läuft über Text: der neue Wert des Typs ist in derselben Transaktion noch
-- nicht verwendbar.
alter table users add constraint users_zusatz_rollen_ohne_verwaltung
  check (not ('verwaltung' = any (zusatz_rollen::text[])));

comment on column users.role is
  'Hauptrolle: admin (Systemadministrator), verwaltung (Administrator ohne System), mitarbeiter (Büro), lager, fertigung.';
