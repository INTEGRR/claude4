-- ===========================================================================
-- 0163  Mailverlauf (vom System verschickte E-Mails) + lesbare Vorgangsmaske
-- ===========================================================================
-- Zwei kleine, unabhängige Dinge (Entscheidungslog 2026-12-10):
--
--   1. system_mails — jede E-Mail, die KRNL über sendMail (Resend) verschickt
--      oder verschicken wollte, mit Empfänger, Betreff, Inhalt, Anlass und dem
--      Beleg, zu dem sie gehört. Bisher stand nur „Betreff an Adresse" 30 Tage
--      im Transaktionsprotokoll (api_transactions) — ohne Inhalt und ohne
--      Belegbezug. Das Transaktionsprotokoll bleibt, wie es ist; die neue
--      Tabelle ist der fachliche Verlauf und wird nicht automatisch geleert.
--      Die Mails des Einkaufspostfachs (mail_threads, mail_nachrichten,
--      mail_entwuerfe — Gmail) sind etwas anderes und bleiben unberührt.
--   2. feld_definitionen bekommt den Typ 'mehrzeilig' und eine optionale
--      Gruppe; die Reparaturanfrage nutzt beides (Fehlerbeschreibung als
--      Textfeld, Felder in Kontakt / Adresse / Anliegen). Die Maske selbst
--      bleibt generisch — sie kennt weiterhin keinen Prozess beim Namen.
--
-- Rein additiv bis auf den erweiterten Check-Constraint.

-- --- 1. Mailverlauf ---------------------------------------------------------

create table system_mails (
  id          uuid primary key default gen_random_uuid(),
  an          text not null,
  betreff     text not null,
  html        text,                       -- null = Inhalt nicht gespeichert (Altbestand)
  anhaenge    text[] not null default '{}', -- nur Dateinamen, nie der Inhalt
  anlass      text not null default 'sonstige',
  empfaenger  text not null default 'kunde'
              check (empfaenger in ('kunde', 'lieferant', 'intern')),
  modell      text,                       -- Beleg, zu dem die Mail gehört
  record_id   uuid,
  beleg_nummer text,
  partner_id  uuid references partners (id) on delete set null,
  status      text not null check (status in ('gesendet', 'nicht_versendet', 'fehler')),
  fehler      text,
  created_at  timestamptz not null default now()
);

create index system_mails_beleg_idx on system_mails (modell, record_id) where record_id is not null;
create index system_mails_partner_idx on system_mails (partner_id) where partner_id is not null;
create index system_mails_an_idx on system_mails (lower(an));
create index system_mails_zeit_idx on system_mails (created_at desc);

comment on table system_mails is
  'Verlauf der vom System über sendMail (Resend) verschickten E-Mails: Empfänger, Betreff, Inhalt, Anlass, Beleg. status nicht_versendet = Mailversand war nicht eingerichtet, fehler = der Maildienst hat abgelehnt.';

-- Altbestand: was das Transaktionsprotokoll noch weiß (30 Tage, ohne Inhalt).
-- Der Beleg wird über die Nummer im Betreff gefunden, wo eine drinsteht.
insert into system_mails
  (an, betreff, html, anlass, empfaenger, modell, record_id, beleg_nummer, partner_id,
   status, fehler, created_at)
select t.reference,
       t.request ->> 'subject',
       null,
       case
         when t.request ->> 'subject' like 'Deine Reparaturanfrage %' then 'anfrage_bestaetigung'
         when t.request ->> 'subject' like 'Dein Retourenlabel%' then 'retourenlabel'
         when t.request ->> 'subject' like 'Deine Rücksendeanfrage % ist eingegangen' then 'retoure_eingang'
         when t.request ->> 'subject' like 'Deine Rücksendeanfrage %' then 'retoure_ablehnung'
         when t.request ->> 'subject' like 'Neue Reparaturanfrage %' then 'service_hinweis'
         when t.request ->> 'subject' like 'KRNL · neue Registrierung%' then 'registrierung_hinweis'
         when t.request ->> 'subject' like 'Bestellung %' then 'bestellung_lieferant'
         else 'sonstige'
       end,
       case
         when t.request ->> 'subject' like 'Neue Reparaturanfrage %'
           or t.request ->> 'subject' like 'KRNL · neue Registrierung%' then 'intern'
         when t.request ->> 'subject' like 'Bestellung %' then 'lieferant'
         else 'kunde'
       end,
       b.modell, b.id, b.nummer, b.partner_id,
       case
         when not t.ok then 'fehler'
         when t.error is not null then 'nicht_versendet'
         else 'gesendet'
       end,
       case when not t.ok then t.error end,
       t.created_at
from api_transactions t
left join lateral (
  select * from (
    select 'vorgang'::text as modell, v.id, v.number as nummer, v.partner_id
      from vorgaenge v
     where t.request ->> 'subject' ~ (v.number || '([^0-9]|$)')
    union all
    select 'repair_order', r.id, r.number, r.partner_id
      from repair_orders r
     where t.request ->> 'subject' ~ (r.number || '([^0-9]|$)')
    union all
    select 'retoure', rt.id, rt.nummer, rt.partner_id
      from retouren rt
     where t.request ->> 'subject' ~ (rt.nummer || '([^0-9]|$)')
    union all
    select 'purchase_order', po.id, po.number, po.vendor_id
      from purchase_orders po
     where t.request ->> 'subject' ~ (po.number || '([^0-9]|$)')
  ) treffer
  limit 1
) b on true
where t.system = 'mail' and t.kind = 'send'
  and t.reference is not null
  and t.request ->> 'subject' is not null;

-- --- 2. Felder: mehrzeilig + Gruppe -----------------------------------------

-- DESTRUKTIV: Check-Constraint feld_definitionen_typ_check wird nur um 'mehrzeilig' erweitert — keine Zeile geht verloren.
alter table feld_definitionen drop constraint feld_definitionen_typ_check;
alter table feld_definitionen
  add constraint feld_definitionen_typ_check
  check (typ in ('text', 'mehrzeilig', 'nummer', 'schalter', 'auswahl', 'datum'));

alter table feld_definitionen add column gruppe text;

comment on column feld_definitionen.gruppe is
  'Optionale Überschrift, unter der das Feld in der Details-Karte des Belegs steht (z. B. Kontakt, Adresse). null = ohne Gruppe.';

update feld_definitionen set gruppe = 'Kontakt'
 where modell = 'vorgang' and prozess_code = 'reparatur_anfrage'
   and name in ('kontakt_name', 'email', 'telefon');

update feld_definitionen set gruppe = 'Adresse'
 where modell = 'vorgang' and prozess_code = 'reparatur_anfrage'
   and name in ('strasse', 'hausnummer', 'plz', 'ort', 'land');

update feld_definitionen set gruppe = 'Anliegen'
 where modell = 'vorgang' and prozess_code = 'reparatur_anfrage'
   and name in ('fehlerbeschreibung', 'bestellnummer');

-- Bestellnummer vor die Fehlerbeschreibung: das Textfeld nimmt die ganze
-- Breite, das kurze Feld stünde sonst allein in einer eigenen Zeile darunter.
update feld_definitionen set sequence = 85
 where modell = 'vorgang' and prozess_code = 'reparatur_anfrage' and name = 'bestellnummer';

update feld_definitionen set typ = 'mehrzeilig'
 where modell = 'vorgang' and prozess_code = 'reparatur_anfrage' and name = 'fehlerbeschreibung';
