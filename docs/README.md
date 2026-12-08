# Doku-Landkarte

Der Einstieg in die gesamte KRNL-Dokumentation. **Jede Doku-Datei ist hier
verlinkt** — der Doku-Wächter (`tests/doku.test.ts`) macht die Suite rot,
wenn eine Datei fehlt oder ein Link ins Leere zeigt. Die Pflegeregeln
(Entscheidungen loggen, Fachdoku im selben Commit aktualisieren) stehen in
der [AGENTS.md](../AGENTS.md).

## Einstieg

- [lokal-starten.md](lokal-starten.md) — Schritt-für-Schritt lokal
  ausprobieren (Docker oder ohne), Rundgang durch die Beispieldaten.
- [vercel-supabase.md](vercel-supabase.md) — Deployment auf Vercel +
  Supabase, so läuft die Prod-Instanz.
- [website.md](website.md) — die öffentliche Startseite vor dem Login,
  das Registrierungsformular, die Reparaturanfrage (auf der Website und
  im Shop über den Shopify App Proxy) und die Schreibwege ohne Sitzung;
  dazu die Liste offener Platzhalter vor dem Livegang.

## Für Entwickler

- [entwicklung.md](entwicklung.md) — die ersten Handgriffe: einrichten,
  `npm run check`, wie man eine Aktion hinzufügt, wie man eine Migration
  schreibt, wo die aktuelle Fassung einer SQL-Funktion steht, welche Wächter
  es gibt.
- [abnahmetest.md](abnahmetest.md) — **der Abnahmetest**: Drei-Monats-Plan
  über alle Belege, vorher im Modell gerechnet, live über die Registry
  wiederholt, Feld für Feld verglichen (Bestand, Bewertung, Umsatz,
  Cashflow, Verträge, Shopify-Mengen).
- [code-review.md](code-review.md) — Zustand der Codebasis (08/2026):
  was gut ist, was behoben wurde, was zur Entscheidung ansteht.

## Konzepte & Architektur (in dieser Reihenfolge lesen)

- [entscheidungen.md](entscheidungen.md) — **das Entscheidungslog**: jede
  Architektur-, Produkt- und Betriebsentscheidung, datiert, mit Begründung.
  Wer wissen will, WARUM etwas so ist, fängt hier an.
- [architektur.md](architektur.md) — Tech-Stack, Modulschnitt,
  Ledger-Prinzip, Statusmaschinen, Outbox; dazu die Weiterentwicklung seit
  dem Gründungsstand.
- [prozesse.md](prozesse.md) — **die lebendige Systemdoku**: Prozess-ERP
  (Registry, Torwächter, Chamäleon), KI-Integration, Sprachmodus,
  Finanzmodul, Schutzschicht für den Kundenbetrieb. Wächst mit jedem
  Ausbau.
- [datenmodell.md](datenmodell.md) — das Datenmodell der Gründungsphase
  (Notation + Odoo-Statuswerte). Das stets aktuelle Tabelleninventar ist
  `src/modules/ki/schema-doku.ts` — ein Wächter-Test gleicht es gegen die
  echte Datenbank ab. Die zweite Prompt-Wissensquelle der KI ist
  `src/modules/ki/wissen.ts` (Prozess-Best-Practices für Werkstatt und
  Aufnahme, ebenfalls wächter-geprüft) — bewusst im Code versioniert,
  nicht als Doku-Datei.

## Herkunft

- [historie/plan-gruendung.md](historie/plan-gruendung.md) — der
  abgearbeitete Gründungsplan (Arbeitstitel „Odoo-Nachbau"). Historisch, aber
  aufschlussreich: er erklärt, warum die Statuswerte und Buchungsfunktionen
  Odoo-Semantik tragen. Lag bis 08/2026 als PLAN.md im Wurzelverzeichnis und
  wurde dort als aktuelle Anweisung missverstanden.

## Betrieb

- [betrieb.md](betrieb.md) — Deployment-Varianten (Docker, VPN, Vercel),
  Netzwerk, Secrets. Backup/PITR und Update-Ringe: siehe „Schutzschicht"
  in [prozesse.md](prozesse.md).
- [migration-odoo.md](migration-odoo.md) — die Datenübernahme aus Odoo 18
  (ANVIL): Architektur des Importers, Phasen, Verzichtsliste,
  Cutover-Runbook.
- [go-live.md](go-live.md) — **der Go-Live-Plan**: Checkliste aller
  Zugänge, Einstellungen und Prüfungen vor dem Stichtag (DHL-Keys,
  Supabase, Vercel, Konten, Versandtests); verweist aufs Cutover-Runbook.
- [go-live-leitfaden.md](go-live-leitfaden.md) — **Leitfaden in fünf
  Etappen** (Stand 23.11.2026): aufräumen, neue Stammdaten, zählen,
  umschalten, Release — mit „fertig"-Kriterium je Etappe; Empfehlung
  gegen einen Neuimport aus Odoo.
- [release-neue-produkte.md](release-neue-produkte.md) — **Plan für den
  Produkt-Release** (Stand 17.11.2026): Reihenfolge beim Anlegen neuer
  Produkte und Stücklisten, was geht und was fehlt, Schutz gegen
  Überverkauf am Release-Tag, Arbeitspakete für fünf Tage.
- [../design/ux-audit/README.md](../design/ux-audit/README.md) — **UX-Audit
  vom 17.10.2026**: jede Route und Detailseite je Belegzustand fotografiert
  und bewertet (UI, Abläufe, Status), mit übergreifenden Mustern und
  maschinenlesbaren Befunden — Grundlage für die UI-Überarbeitung.

## Entscheidungsvorlagen (offen, Betreiber entscheidet)

- [backlog.md](backlog.md) — **Backlog**: vorgemerkte Arbeiten, die der
  Betreiber bald angehen will — kein Auftrag, bis er sie freigibt.

- [vorlagen/auftragsaenderung.md](vorlagen/auftragsaenderung.md) — Auftrag
  nach der Bestätigung ändern: heutiger Weg (Shopify führt, KRNL zieht
  nach), Aufpreis, rechtlicher Rahmen, Optionen mit Empfehlung.

## Module (Fachdoku der Gründungsphase, je Bereich)

- [module/verkauf.md](module/verkauf.md) — Verkaufsaufträge, Shopify-Import,
  Lieferung.
- [module/einkauf.md](module/einkauf.md) — Bestellungen, Wareneingang,
  Rechnungen mit 3-Wege-Abgleich.
- [module/einkaufstool.md](module/einkaufstool.md) — Einkaufstool (Sourcing):
  Dokumente in Google Drive, Lieferantenakte, Postfach, Projekte, Muster,
  Werkzeuge, Sendungen/Zoll, Cockpit, DATEV-Vorbereitung, später Agent —
  Ausbaustufen und Stand.
- [module/lager.md](module/lager.md) — Bewegungs-Ledger, Transfers,
  Inventur, Meldebestände.
- [module/fertigung.md](module/fertigung.md) — Stücklisten, Varianten,
  Fertigungsaufträge, Arbeitsplätze.
- [module/versand.md](module/versand.md) — DHL, Versandregeln, Kartonagen,
  Massendruck.
- [module/filterleiste.md](module/filterleiste.md) — gemeinsamer Baustein
  „Filterleiste" für Listen: Bedienung, Adress-Grammatik, eine Liste
  anschließen, Umschalter (erste Liste: Versandbereit).
- [module/reparatur.md](module/reparatur.md) — Reparaturaufträge mit
  Teileverbrauch.
- [module/retouren.md](module/retouren.md) — Rücksendungen von Shop-Kunden:
  Portal, Genehmigung mit Label, Eingang, Prüfung, Erstattung im Shop,
  überflüssige Fertigung entfällt.
- [module/personal.md](module/personal.md) — Mitarbeiter, Zeiterfassung,
  Schichten, Abwesenheiten.
- [module/stammdaten.md](module/stammdaten.md) — Produkte, Kategorien,
  Steuern, Zahlungsbedingungen, Kontakte.
- [module/kunden-cockpit.md](module/kunden-cockpit.md) — Kunden-Cockpit
  (alles zu einem Kunden auf einer Seite) und Schnellsuche über jede Spur.
- [module/support.md](module/support.md) — Support: Kundentickets aus Help
  Scout mitlesen (Trockenlauf, nichts wird gesendet), Versandsperre.
- [module/integrationen.md](module/integrationen.md) — Shopify-Sync,
  Webhooks, Outbox, Ereignis-Monitor.
- [module/kennzahlen.md](module/kennzahlen.md) — Auswertungen und
  Kennzahlen-Definitionen.
- [module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)
  — Rollen, Scanner-Arbeitsplatz, KI-Analyse (Chat).
- [module/einstellungen.md](module/einstellungen.md) — Landkarte der
  Einstellungen: Bereiche, wo was gespeichert ist, Regeln und Checkliste.
- [module/odoo-vervollstaendigung.md](module/odoo-vervollstaendigung.md) —
  Abgleichliste: welche Odoo-Funktionen nachgebaut sind.

Finanzen und Sprachmodus sind nach der Gründungsphase entstanden und in
[prozesse.md](prozesse.md) dokumentiert (Abschnitte Finanzen/Sprachmodus).

## API-Referenzen (extern)

- [api-referenz/shopify.md](api-referenz/shopify.md) — Shopify Admin API
  (GraphQL), Webhooks, Eigenheiten der Version 2026-07.
- [api-referenz/dhl.md](api-referenz/dhl.md) — DHL Parcel DE Shipping API v2.
- [api-referenz/sendcloud-shopify-funktionsumfang.md](api-referenz/sendcloud-shopify-funktionsumfang.md)
  — historisch: Sendcloud-Funktionsumfang von vor der DHL-Entscheidung
  (siehe Entscheidungslog 2026-08-05).

## Odoo-Referenz (historisch, Gründungsreferenz)

Die Odoo-18-Semantik, die nachgebaut wurde — Statuswerte und Abläufe als
Vergleichsbasis, kein Betriebswissen:

- [odoo-referenz/verkauf.md](odoo-referenz/verkauf.md)
- [odoo-referenz/einkauf.md](odoo-referenz/einkauf.md)
- [odoo-referenz/fertigung.md](odoo-referenz/fertigung.md)
- [odoo-referenz/lager-reparatur.md](odoo-referenz/lager-reparatur.md)
