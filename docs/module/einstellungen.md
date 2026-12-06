# Einstellungen

Die Einstellungen sind die **Konfiguration der Instanz** — nur für
Administratoren (Bereich `einstellungen`). Aufgebaut als **ein Bereich je
Thema** mit linker, gruppierter Unternavigation (auf dem Telefon als
Chip-Leiste); die Landkarte steht in
`src/modules/einstellungen/bereiche.ts` und ist die einzige Liste — die
Navigation, die Seitenköpfe (`EinstellungenKopf`) und der Wächter
`tests/einstellungen.test.ts` lesen sie. Entscheidungslog 2026-09-26.

Nicht hier: die **persönlichen** Einstellungen (zweiter Faktor, Backup-Codes,
vertraute Geräte) unter Konto & Sicherheit (`/konto`, jede Rolle), die
**Abläufe** selbst unter Prozesse (`/prozesse`) und der **Betrieb** der
Anbindungen (Outbox, Webhooks, Protokoll, Dienste-Wächter) im
Ereignis-Monitor (`/integrationen`).

## Landkarte

| Gruppe | Bereich | Pfad | Was | Gespeichert in | Registry-Aktion(en) |
|---|---|---|---|---|---|
| Organisation | Firma | `/einstellungen` | Firmendaten = Absender auf Labels, Belegen, Mails; Pflichtangaben für den Rechnungsfuß (Registergericht, Handelsregister, Steuernummer, Geschäftsführung, Web, IBAN/BIC/Bank, seit 0115); „Einrichtung erneut ansehen" | `settings.company` | `einstellungen.firma_speichern` |
| | Benutzer | `/einstellungen/benutzer` | Konten (E-Mail oder Benutzername), Hauptrolle + Zusatzrollen, Befugnisse, Passwort- und 2FA-Reset | `users` | `einstellungen.benutzer_*` |
| | Sicherheit | `/einstellungen/sicherheit` | Pflicht für den zweiten Faktor, Konten ohne 2FA, Regeln der Anmeldung (Info) | `settings.sicherheit` | `einstellungen.sicherheit_setzen` |
| | Stammdaten | `/einstellungen/stammdaten` | Produktkategorien, Steuern, Zahlungsbedingungen, Tags (löschen mit Rückfrage) | `product_categories`, `taxes`, `payment_terms`, `tags` | `einstellungen.kategorie_anlegen`, `…steuer_anlegen`, `…zahlungsbedingung_anlegen`, `…tag_loeschen` |
| Abläufe | Belege & Freigaben | `/einstellungen/belege` | Sperren beim Bestätigen, Freigabegrenze Einkauf, **Kundenrechnungen** (Modus aus / Probelauf / scharf, Zahlungsziel, Mahnfrist, Kontenrahmen und DATEV-Konten, seit 0117 „Probelauf löschen"), Nummernkreise (Prefix und nächste Nummer setzbar, seit 0115) | `settings.sales`, `settings.purchase`, `settings.freigaben`, `settings.rechnung`, `sequences` | `einstellungen.belegverhalten_setzen`, `einstellungen.freigaben_setzen`, `einstellungen.rechnungen_setzen`, `verkauf.rechnung_probelauf_loeschen`, `einstellungen.nummernkreis_setzen` |
| | Versand & Druck | `/einstellungen/versand` | Standard-Labelformat, Kommissionieren „ohne Scan bestätigen", Filterleiste je Liste ein/aus — Versandbereit, Kommissionieren, Fertigungsaufträge, Verkaufsaufträge, Transfers, Bestand, Produkte, Kontakte (je Standard aus, [filterleiste.md](filterleiste.md)), Druckweg (PDF oder Druckbrücke), Alt-Agenten | `settings.dhl.print_format`, `settings.kommissionieren.manuell_bestaetigen`, `settings.filterleiste.versand/.kommissionieren/.fertigung/.verkauf/.lager/.bestand/.produkte/.kontakte`, `settings.druckbruecke` | `einstellungen.versand_vorgaben_setzen`, `einstellungen.kommissionieren_setzen`, `einstellungen.filterleiste_setzen`, `einstellungen.druckbruecke_setzen` |
| | Arbeitsplätze & Drucker | `/einstellungen/arbeitsplaetze` | Arbeitsplätze mit Art, Drucker (Typ, Maße, DHL-Format, Agent-Stand, Paket je Drucker), Druckwege je Platz und Druckart samt Ersatz | `work_centers`, `drucker`, `arbeitsplatz_druckwege` | `fertigung.arbeitsplatz_anlegen/_aendern`, `einstellungen.drucker_speichern/_schalten/_loeschen`, `einstellungen.druckweg_setzen` |
| | Versandregeln | `/einstellungen/versandregeln` | Produkt/Versandart je Bedingung, von oben nach unten | `shipping_rules` | `versand.versandregel_*` |
| | Kartonagen | `/einstellungen/kartonagen` | Verpackungen, Gewicht, Verbrauch | `packagings` | `versand.kartonage_*` |
| | Finanzen | `/einstellungen/finanzen` | Stellschrauben der Cashflow-Prognose (14 Felder) | `settings.finanzen` (Merge) | `einstellungen.finanz_parameter_setzen` |
| Anbindungen | Schnittstellen | `/einstellungen/anbindungen` | je Anbindung (Shopify, DHL, E-Mail, Telegram, KI, Sprache, Betrieb): gesetzte Umgebungsvariablen (nur Namen), Wächter-Zustand, Einrichtungshinweise; Shopify lesen/schreiben und Webhook-Registrierung | `settings.shopify.modus`; Variablenliste in `src/modules/einstellungen/umgebung.ts` | `einstellungen.shopify_modus_setzen`, `integrationen.webhooks_registrieren` |
| | Benachrichtigungen | `/einstellungen/benachrichtigungen` | Telegram: was gemeldet wird, Test, Chat-IDs, letzte Meldungen | `settings.benachrichtigungen` | `einstellungen.benachrichtigungen_setzen`, `…telegram_test`, `…telegram_chats` |
| | KI-Modelle | `/einstellungen/ki` | Region der KI-Verarbeitung (Standard: Anthropic direkt + OpenAI global; EU: Bedrock-EU-Profil + eu.api.openai.com, seit 2026-10-16), Modell je KI-Ebene, Einkaufs-Agent | `settings.ki_region`, `settings.ki_modelle`, `settings.ki_einkauf` | `einstellungen.ki_region_setzen`, `einstellungen.ki_modelle_setzen`, `einstellungen.ki_einkauf_setzen` |
| Verwaltung | Nutzung | `/einstellungen/nutzung` | Monatsbericht (Nutzer, Belege, KI) — Bericht, keine Einstellung | — | — |
| | Produktivgang | `/einstellungen/produktivgang` | Go-live-Checkliste, die sich selbst prüft (seit 2026-10-17): Ampel je Punkt — Betriebs-Geheimnisse, Abhängigkeiten ohne bekannte Lücke (Stand aus dem Build, `scripts/audit-stand.ts`), Firmendaten, Nummernkreise RE-/GU-, Rechnungsmodus, Shopify verbunden und schreibend, DHL/E-Mail/17TRACK/Telegram, KI-Region, 2FA der Admins, Startkonto, Einrichtungsaufgaben — plus Handarbeit, die KRNL nicht sieht; Rechnungsmodus, Nummernkreise und die Rechnungs-Aufgaben stehen grau, solange die Rechnungen zurückgestellt sind (Entscheidungslog 2026-11-13); Logik pur in `src/modules/einstellungen/produktivgang.ts`, Ablauf in [go-live.md](../go-live.md) §7 | — (liest nur) | `einstellungen.dienste_pruefen` |
| | Registrierungen | `/einstellungen/registrierungen` | Posteingang der öffentlichen Startseite | `registrierungen` | `einstellungen.registrierung_status` |
| | Gefahrenzone | `/einstellungen/gefahrenzone` | Stufe 1 Betriebsdaten löschen, Stufe 2 Werkszustand (Bestätigungswort) | — | `einstellungen.betriebsdaten_loeschen`, `einstellungen.werkszustand` |

**Rechte:** Seit dem Umzug der Stammdaten-Konfiguration (2026-09-26) legen
nur Administratoren Kategorien, Steuern und Zahlungsbedingungen an — vorher
durfte es jede Rolle mit Schreibrecht auf Produkte. `/produkte/konfiguration`
leitet weiter; der Knopf auf der Produktliste erscheint nur für Admins.

## Regeln

- **Zugangsdaten sind Umgebungsvariablen, Verhalten ist `settings`.** API-
  Schlüssel, Passwörter und Tokens externer Dienste stehen in Vercel bzw.
  `.env`, nie in der Datenbank; die Einstellungen zeigen nur, ob sie da sind.
  Ausnahme mit Begründung: das Agent-Token der Druckbrücke (Entscheidungslog
  2026-08-27).
- **Jeder Schreibweg über die Registry** (`nurAdmin`, `prozessfrei`,
  `bindung 'frei'`), gespeichert per **Merge** — ein Formular überschreibt
  nie Schlüssel, die es nicht kennt. Der Wächter verbietet direkte
  `settings`-Schreiber in `src/app` (einzige Ausnahme: der Heartbeat der
  Alt-Agenten der Druckbrücke, `api/druck/abholen`; Agenten mit Drucker
  melden sich an `drucker.zuletzt_gesehen`).
- **Ein Bereich je Thema, eine Karte je Einstellung**: Titel ohne Klammer-
  Erklärung, Formular, Speichern, darunter ein Satz zur Wirkung („gilt
  sofort", „ab dem nächsten Label"). `notice` nur für Zustände und
  Warnungen, gespeicherte Zustände als Leuchte plus Wort (`Zustand`).
- **Keine toten Felder.** Das frühere „Standardprodukt" (`settings.dhl.
  default_product`) wurde entfernt — es wurde nirgends gelesen; das Produkt
  kommt aus den Versandregeln bzw. der Zielzone. Der Wert bleibt in der
  Datenbank liegen und stört nicht.
- **Destruktives nur in der Gefahrenzone**, immer zuletzt in der Navigation,
  bestätigt durch ein eingetipptes Wort, das das Schema prüft.

## Neue Einstellung — Checkliste

1. Registry-Aktion in `src/modules/prozesse/registry/einstellungen.ts`
   (Schema, `formdata`, `revalidate` auf den Bereichspfad), Ausführung in
   `einstellungen-ausfuehren.ts` (Merge über `einstellungMergen`), Eintrag im
   Dispatch `src/modules/prozesse/ausfuehren.ts`.
2. Karte im passenden Bereich — oder, für ein neues Thema, eine neue Seite
   mit `<EinstellungenKopf href=…>`, eigenem `requireArea('einstellungen')`,
   Eintrag in `bereiche.ts` und in `src/modules/befehle.ts`.
3. Zeile in der Landkarte oben; Leser der Einstellung in der Fachdoku.
