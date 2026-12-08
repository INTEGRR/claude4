-- ============================================================================
-- 0162  Support, Phase 2 — Kundentickets mitlesen (Trockenlauf)
-- ----------------------------------------------------------------------------
-- KRNL liest die Tickets aus Help Scout NUR MIT (Inbox API 2.0, ausschließlich
-- GET) und legt sie als Beleg `support_ticket` mit ihren Nachrichten ab.
-- Geschickt wird nichts: es gibt in diesem Modul weder einen Sendeweg noch
-- einen Status „freigegeben" oder „gesendet". Der Ticketstatus kommt im
-- Trockenlauf aus Help Scout und wird hier nur gespiegelt.
--
-- Eigene Tabellen statt mail_threads/mail_nachrichten des Einkaufs:
-- Kundenpost braucht eigene Rechte (Befugnis support:zugriff) und später
-- eigene Löschfristen, und der laufende Einkauf bleibt unberührt.
-- Entscheidungslog 2026-12-08.
-- ============================================================================

create type support_status as enum ('offen', 'wartend', 'geschlossen', 'spam');

insert into sequences (code, prefix, padding, next_number) values ('support_ticket', 'SUP/', 5, 1);

create table support_tickets (
  id                     uuid primary key default gen_random_uuid(),
  nummer                 text not null unique default next_sequence('support_ticket'),
  status                 support_status not null default 'offen',
  -- Woher das Ticket stammt. Im Trockenlauf nur 'helpscout'; 'postfach' und
  -- 'formular' kommen erst mit dem Umstieg.
  quelle                 text not null default 'helpscout' check (quelle in ('helpscout', 'postfach', 'formular')),
  extern_id              text not null,
  extern_nummer          text,
  extern_link            text,
  betreff                text,
  kunde_email            text,
  kunde_name             text,
  partner_id             uuid references partners on delete set null,
  sales_order_id         uuid references sales_orders on delete set null,
  zugeordnet_durch       zuordnung_quelle,
  -- Bearbeiter laut Help Scout (Name) — kein KRNL-Benutzer, solange das Team dort antwortet.
  bearbeiter             text,
  schlagworte            text[] not null default '{}',
  anzahl                 int not null default 0,
  eroeffnet_am           timestamptz,
  geschlossen_am         timestamptz,
  letzte_kundenmail_am   timestamptz,
  letzte_teamantwort_am  timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz,
  unique (quelle, extern_id)
);
select attach_touch_trigger('support_tickets');
create index support_tickets_partner_idx on support_tickets (partner_id, eroeffnet_am desc);
create index support_tickets_status_idx on support_tickets (status, letzte_kundenmail_am desc);
create index support_tickets_email_idx on support_tickets (lower(kunde_email));
create index support_tickets_nummer_trgm on support_tickets using gin (nummer gin_trgm_ops);
create index support_tickets_extern_nummer_idx on support_tickets (extern_nummer);

comment on table support_tickets is
  'Kundentickets des Supports (0162) — im Trockenlauf aus Help Scout mitgelesen, Status gespiegelt; KRNL sendet nichts';

create table support_nachrichten (
  id             uuid primary key default gen_random_uuid(),
  ticket_id      uuid not null references support_tickets on delete cascade,
  extern_id      text not null,
  -- kunde = Mail des Kunden, team = Antwort des Teams (aus Help Scout), notiz = interne Notiz.
  richtung       text not null check (richtung in ('kunde', 'team', 'notiz')),
  von            text,
  von_name       text,
  an             text[] not null default '{}',
  cc             text[] not null default '{}',
  text           text,
  html           text,
  datum          timestamptz not null default now(),
  -- Nur Metadaten der Anhänge (Dateiname, Typ, Größe) — keine Dateien.
  anhaenge       jsonb not null default '[]'::jsonb,
  -- Zufriedenheitsbewertung des Kunden zu dieser Teamantwort (great | okay | not_good).
  bewertung      text,
  bewertung_text text,
  suche          tsvector generated always as (to_tsvector('simple', coalesce(text, ''))) stored,
  created_at     timestamptz not null default now(),
  unique (ticket_id, extern_id)
);
create index support_nachrichten_ticket_idx on support_nachrichten (ticket_id, datum);
create index support_nachrichten_suche_idx on support_nachrichten using gin (suche);

comment on table support_nachrichten is
  'Gesprächsverlauf eines Support-Tickets (0162): Kundenmail, Teamantwort, interne Notiz — nur gelesen, nie gesendet';

-- Zuordnung zum Kunden (Regel, nie über eine menschliche Zuordnung hinweg):
-- nur, wenn die Absenderadresse auf GENAU EINEN Kunden zeigt — über
-- Stammdaten, Zweitadressen (partner_adressen), Lieferadressen der Aufträge
-- und Retouren. Unterkontakte zählen als ihr Hauptkontakt. Liefert true,
-- wenn zugeordnet wurde.
create or replace function support_ticket_zuordnen(p_ticket uuid)
returns boolean language plpgsql as $$
declare
  t support_tickets%rowtype;
  v_email text;
  v_partner uuid;
  v_anzahl int;
begin
  select * into t from support_tickets where id = p_ticket for update;
  if t.id is null or t.partner_id is not null or t.zugeordnet_durch is not null then return false; end if;
  v_email := lower(trim(coalesce(t.kunde_email, '')));
  if v_email = '' then return false; end if;

  select count(distinct k.haupt), (array_agg(k.haupt))[1] into v_anzahl, v_partner
  from (
    select coalesce(p.parent_id, p.id) as haupt from partners p where lower(p.email) = v_email and p.active
    union
    select coalesce(p.parent_id, p.id) from partner_adressen a join partners p on p.id = a.partner_id
      where a.email = v_email
    union
    select coalesce(p.parent_id, p.id) from sales_orders so join partners p on p.id = so.partner_id
      where lower(so.ship_email) = v_email
    union
    select coalesce(p.parent_id, p.id) from retouren r join partners p on p.id = r.partner_id
      where lower(r.email) = v_email
  ) k;
  if v_anzahl is distinct from 1 then return false; end if;

  update support_tickets set partner_id = v_partner, zugeordnet_durch = 'regel' where id = p_ticket;
  return true;
end $$;

-- Belegmodell für Verlauf und Kommentare am Ticket. Ein Prozess folgt erst,
-- wenn es menschliche Schritte gibt (Entwurf prüfen, Phase 5) — bis dahin ist
-- der Status ein Spiegel von Help Scout.
insert into prozess_modelle (modell, tabelle, status_spalte, routen_muster)
values ('support_ticket', 'support_tickets', 'status', '/support/:id');

-- Zeitleiste für das Kunden-Cockpit (0161) — bewusst eine EIGENE Sicht mit
-- denselben Spalten wie kunden_zeitleiste: die bestehende Sicht bleibt
-- unverändert, und Kundenpost erscheint nur für Benutzer mit der Befugnis
-- support:zugriff (die Anwendung hängt sie an). Spam bleibt draußen.
create view support_zeitleiste as
  select t.partner_id, 'ticket'::text as art,
         coalesce(t.letzte_kundenmail_am, t.eroeffnet_am, t.created_at) as datum,
         t.nummer, coalesce(nullif(t.betreff, ''), '(ohne Betreff)') as titel,
         t.status::text as status, null::numeric as betrag, null::text as waehrung,
         'support_ticket'::text as ziel_modell, t.id as ziel_id, null::text as extern_link
    from support_tickets t
   where t.partner_id is not null and t.status <> 'spam';

-- DESTRUKTIV: Check-Constraint api_transactions_system_check wird nur um 'helpscout' erweitert — keine Zeile geht verloren.
alter table api_transactions drop constraint api_transactions_system_check;
alter table api_transactions
  add constraint api_transactions_system_check
  check (system in ('shopify', 'dhl', 'mail', 'telegram', 'google', 'ezb', 'track17', 'helpscout'));
