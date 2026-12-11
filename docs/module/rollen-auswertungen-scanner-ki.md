# Rollen, Kommentare, Auswertungen, Scanner, KI-Analyse

Querschnittsfunktionen, die im Ausbau nach dem ersten Praxistest dazukamen.

## Rollen & Benutzer

Fünf Rollen (`user_role`-Enum, Matrix in `src/modules/auth/permissions.ts`):

| Rolle | Sichtbar & bearbeitbar | Nur lesend |
|---|---|---|
| `admin` (Systemadministrator) | alles | — |
| `verwaltung` (Administrator ohne System, seit 0153) | alles außer Integrationen und Systemaktionen | — |
| `mitarbeiter` (Büro) | alles außer Integrationen/Einstellungen | — |
| `lager` | Lager, Versand, Reparatur, Scanner | Produkte |
| `fertigung` | Fertigung (inkl. Stücklisten), Reparatur, Scanner | Produkte |

### Zwei Administratoren (seit 2026-12-01, Migration 0153)

Der **Systemadministrator** (`admin`) darf alles. Der **Administrator (ohne
System)** (`verwaltung`) führt das Tagesgeschäft mit vollen Rechten — alle
Bereiche inklusive Finanzen (ohne eigene Befugnis), Benutzer, Stammdaten,
fachliche Einstellungen, Löschen und Wiederherstellen von Produkten. Ihm
verschlossen bleibt, was das System mit der Außenwelt verbindet oder seinen
Zustand ändert:

- **der ganze Bereich Integrationen** — Shopify, Odoo, Abgleiche, Webhooks,
  Einkaufspostfach, Protokoll der Schnittstellen;
- **Systemaktionen** (`nurSystem` in der Registry): Shopify-Modus und
  -Meldung, 17TRACK, Telegram, KI-Anbindung und Einkaufs-Agent, Druckbrücke
  und Druckweg, Dienste prüfen, Peak-Modus, Sicherheit (zweiter Faktor),
  Registrierungen, Prozess-Design, Daten löschen/Werkszustand/Einrichtung,
  Einkaufsablage, Varianten als eigene Shop-Produkte herauslösen;
- **Systemseiten der Einstellungen** (`system` in
  `einstellungen/bereiche.ts`): Sicherheit, Anbindungen, Odoo,
  Benachrichtigungen, KI, Nutzung, Registrierungen, Produktivgang,
  Gefahrenzone — in der Navigation ausgeblendet, beim Aufruf Umleitung auf
  die Übersicht (`requireSystemadmin()`).
- **Konten von Systemadministratoren:** er sieht sie, ändert sie aber nicht
  (Rolle, Befugnisse, Passwort, zweiter Faktor, deaktivieren, löschen) und
  vergibt die Rolle Systemadministrator nicht — auch nicht an sich selbst.

Regel im Code: `istAdmin()` meint beide, `istSystemadmin()` nur `admin`.
Was nicht ausdrücklich für beide geöffnet wurde, bleibt beim
Systemadministrator — ein vergessener Fall ist zu streng, nie zu offen.
Wächter: `tests/rollen-system.test.ts` (geschlossene Liste der
Systemaktionen und Systemseiten), `tests/prozesse/rollen-benutzer.test.ts`.

Durchsetzung an drei Stellen:

- **Seiten**: `requireArea('<bereich>')` leitet Unbefugte zur Übersicht um
  (mit Hinweis `?verweigert=`).
- **Server Actions**: `requireWrite('<bereich>')` wirft eine Fehlermeldung.
- **Sidebar/Dashboard**: zeigen nur erlaubte Bereiche (`canAccess`).

Benutzerverwaltung unter **Einstellungen → Benutzer** (beide Administratoren): anlegen,
Rollen ändern, deaktivieren (beendet laufende Sitzungen), Passwort
zurücksetzen, **löschen** (seit 2026-10-01, `einstellungen.benutzer_loeschen`).
Der letzte aktive Administrator lässt sich weder herabstufen noch
deaktivieren noch löschen; das eigene Konto ist nicht löschbar.

Löschen ist für Seed- und Testkonten gedacht: Sitzungen, zweiter Faktor,
vertraute Geräte, Nutzungszähler und Sprachprotokolle gehen mit
(`cascade`), Zuständigkeiten an Belegen (Auftrag, Bestellung, Lieferung,
Fertigung, Kontakt …) werden geleert (`set null`), der Verlauf behält den
Namen als Text. Wer im Betrieb gearbeitet hat, wird besser deaktiviert —
dann bleibt die Zuständigkeit sichtbar.

### Protokoll: wer hat wann was gemacht (seit 2026-12-01, Migration 0154)

`/einstellungen/protokoll` — nur für den Systemadministrator, nur lesend.

**Woher die Zeilen kommen** (eine Tabelle, `audit_log`):

| Was | Wer schreibt | Erkennbar an |
|---|---|---|
| Jede ausgeführte Aktion | Torwächter | `model = 'aktion'`, `kind = 'state'` |
| Jeder abgewiesene Versuch | Torwächter | `model = 'aktion'`, `kind = 'error'`, Text „… — verweigert: …" |
| Anmeldungen, Kontoänderungen | Anmeldung, Benutzerverwaltung | `model = 'user'` |
| Statuswechsel, Notizen, E-Mails | Datenbank und Fachfunktionen | `model` = Belegart |

**Filter** (die Adresszeile ist der Filterzustand):

- **Wer** — Personen und Automaten der letzten 90 Tage.
- **Was** — Aktionen und Anmeldungen (Standard) · Belegverlauf · Fehler und
  Verweigertes · Alles.
- **Von / Bis** — nach Berliner Tagen.
- **Text enthält** — sucht im Ereignistext.
- **auch Automaten** — zeigt zusätzlich, was Shop, Zeitplan und KI von
  selbst getan haben. Ein ausdrücklich gewählter Automat erscheint auch
  ohne den Haken.

**Spalten:** Wann · Wer · Was (Knopfbeschriftung der Aktion bzw. Belegart) ·
Einzelheiten (Kennungen sind durch Namen ersetzt) · Beleg (verlinkt). Eine
gelbe Leuchte markiert Abgewiesenes und Fehler. 100 Zeilen je Seite.

**Was nicht drinsteht:** Lesezugriffe (wer hat was angesehen), fachliche
Fehlermeldungen (falsche Eingabe, gesperrter Beleg) und Änderungen direkt
an der Datenbank.

Code: `src/modules/einstellungen/protokoll.ts` (pur: Filter, Zerlegen,
Automaten, Namen der Belegarten), `protokoll-daten.ts` (Abfragen, Namen zu
Kennungen), Seite `src/app/(erp)/einstellungen/protokoll/page.tsx`. Eine
neue Belegart, die `log_event` ruft, braucht einen Namen in `MODELL_LABEL`
— der Wächter `tests/protokoll.test.ts` meldet es.

### Mehrere Rollen und Anmeldung ohne E-Mail (seit 0096)

- **Hauptrolle + Zusatzrollen:** Wer im Lager und in der Fertigung
  arbeitet, bekommt z. B. Hauptrolle `lager` und Zusatzrolle `fertigung`
  (`users.role` + `users.zusatz_rollen`). Die Rechte sind die
  **Vereinigung** aller Rollen: `canAccess`/`canWrite` nehmen eine Rolle
  oder eine Liste (`Rollen`), `User.rollen` trägt die Liste, und der
  Torwächter prüft Aktions- und Schrittrechte gegen alle Rollen
  (`schrittRollenErfuellt`). Wählbar als Zusatz sind `mitarbeiter`,
  `lager` und `fertigung`. `admin` gibt es nur als Hauptrolle (Constraint
  `users_zusatz_rollen_ohne_admin`); wer Administrator wird, verliert
  seine Zusatzrollen, und die Hauptrolle fällt aus den Zusatzrollen
  heraus. Aktion `einstellungen.benutzer_rolle` (Hauptrolle, optional
  `zusatz_rollen`; ohne das Feld bleiben die Zusatzrollen).
- **Benutzername statt E-Mail:** Lager- und Fertigungsleute haben oft
  keine E-Mail-Adresse. Ein Konto braucht E-Mail **oder** Benutzername
  (`users_kennung`). Der Benutzername ist klein geschrieben, 2–40 Zeichen
  aus a–z, 0–9 und `._-`. Kennungen sind über beide Felder eindeutig,
  ohne Groß/Klein. Angemeldet wird mit
  „E-Mail oder Benutzername" im selben Feld; Drossel und zweiter Faktor
  gelten unverändert (die Authenticator-App zeigt dann den Benutzernamen).
  Aktion `einstellungen.benutzer_anlegen` mit `email` und/oder
  `benutzername`.

### Anmeldung und Login-Drossel

Passwörter liegen als scrypt-Hash mit Salz in `users`, Sitzungen als
SHA-256-Hash des Cookie-Werts in `sessions` (30 Tage, `httpOnly`, `secure`,
`sameSite=lax`). Unbekannte Konten kosten dieselbe Antwortzeit wie falsche
Passwörter. Weil die Anmeldung an einer öffentlichen URL hängt, gibt es seit
0079 eine **Drossel**: nach 5 Fehlversuchen je Konto oder 30 je Absender in
15 Minuten ist die Anmeldung gesperrt (Meldung im Formular, Prüfung VOR der
Passwortprüfung). Gespeichert wird nur ein Hash aus Konto bzw. IP mit
`SESSION_SECRET` — kein Klartext; der Housekeeping-Cron räumt nach einem
Tag ab. Die Tabelle `login_versuche` steht auf der KI-Sperrliste.

### Zweiter Faktor (Authenticator-App, seit 0083)

Nach dem Passwort verlangt KRNL einen sechsstelligen Code aus einer
Authenticator-App (TOTP: Google Authenticator, Authy, 1Password, Bitwarden …).
Technisch ist der zweite Faktor ein **Zustand der Sitzung**: das Passwort
erzeugt eine *wartende* Sitzung (zehn Minuten, `zweiter_faktor_ok = false`),
der Code bestätigt sie auf 30 Tage. `currentUser()` liefert nur bestätigte
Sitzungen — Seiten und API-Routen brauchen dafür nichts zu wissen.

- **Pflicht** steuert der Betreiber unter Einstellungen → Sicherheit
  (`settings.sicherheit.zwei_faktor`): `alle` (Standard), `admins` oder
  `freiwillig`. Wer unter die Pflicht fällt und noch keinen Faktor hat,
  landet beim nächsten Seitenaufruf auf `/login/einrichten` — auch mit einer
  Altsitzung.
- **Einrichtung** (`/login/einrichten`): QR-Code scannen oder Geheimnis
  abtippen, ersten Code eingeben. Danach zeigt Konto & Sicherheit **einmalig
  zehn Backup-Codes** (`xxxx-xxxx`, jeder gilt einmal, nur Hashes in der
  Datenbank) — für den Notfall ohne Telefon. Neue Codes gibt es dort gegen
  den aktuellen App-Code; die alten verfallen sofort.
- **Vertraute Geräte**: beim Code-Eingeben „Dieses Gerät 30 Tage merken"
  (Cookie `erp_geraet`, Hash in `vertraute_geraete`). Der Benutzer sieht seine
  Geräte unter Konto & Sicherheit (`/konto`, jede Rolle) und entfernt sie
  dort; ein Admin-Reset räumt sie mit.
- **Drossel**: falsche Codes zählen wie falsche Passwörter (fünf je Konto in
  15 Minuten). Ein Code gilt nur einmal (`users.totp_letzter_schritt`), auch
  nicht aus zwei Browsern gleichzeitig; das Prüf-Fenster ist ±30 Sekunden
  (Uhrenabweichung des Telefons).
- **Telefon verloren**: Backup-Code, sonst Einstellungen → Benutzer → „2FA
  zurücksetzen" (entfernt Geheimnis, Codes, Geräte und Sitzungen; der nächste
  Login richtet neu ein). Ist der **einzige Administrator** ausgesperrt,
  bleibt der Notfallweg über die Datenbank:
  `update users set totp_secret = null, totp_aktiviert_at = null,
  totp_letzter_schritt = null where email = '…';` (dann bei Pflicht
  Neu-Einrichtung beim nächsten Login).
- **Geheimnisse** liegen AES-256-GCM-verschlüsselt in `users.totp_secret`;
  Schlüssel ist `ZWEIFAKTOR_SCHLUESSEL`, ersatzweise `SESSION_SECRET`.
  Schlüsselwechsel ohne Neueinrichtung: gelesen wird auch mit den alten
  Schlüsseln (`SESSION_SECRET` nach dem nachträglichen Setzen,
  `ZWEIFAKTOR_SCHLUESSEL_ALT` nach einer Rotation); beim nächsten gültigen
  Code wird mit dem aktuellen neu verschlüsselt. `backup_codes` und
  `vertraute_geraete` stehen auf der KI-Sperrliste und überleben
  „Betriebsdaten löschen".
- **Verlauf**: Anmeldungen (Methode, vertrautes Gerät), Backup-Code-Nutzung,
  Einrichtung und Resets stehen als `audit_log`-Einträge am Benutzer —
  sichtbar unter Konto & Sicherheit. Zusätzlich gehen Anmeldungen,
  Fehlversuche (gebündelt) und Sperren als Telegram-Nachricht an den
  Betreiber ([module/integrationen.md](integrationen.md), Monitoring).

## Kommentare an jedem Datensatz

Jede Detailseite (Verkauf, Einkauf, Rechnung, Fertigung, Stückliste,
Transfer, Reparatur, Produkt, Variante, Kontakt) trägt eine Karte
„Verlauf & Kommentare": derselbe `audit_log`, der auch Statuswechsel
protokolliert, nimmt Notizen (`kind='note'`) auf. Gemeinsame Action
`src/app/(erp)/comments-action.ts` mit Modell-Whitelist und
Existenzprüfung; kommentieren darf, wer den Bereich sehen kann.

## Auswertungen (`/auswertungen`)

Zeitraumfilter (Standard: letzte 6 Monate), vier Karten — reine
SQL-Aggregationen über das Bewegungs-Ledger, keine Chart-Bibliothek:

- **Inventarwert**: Bestandswert laut Bewertung (`stock_value`, gleitender
  Durchschnitt aus den Wertschichten). Ein geänderter Einkaufspreis bewertet
  den Bestand sofort neu (Neubewertungsschicht, Migration 0088) — auch
  Bestand, der mit 0 € eingebucht wurde.
- **Produktion je Endvariante**: `stock_moves` mit `reference='Fertigmeldung'`,
  `state='done'`, gruppiert nach Variante und Monat.
- **Verbaute Komponenten**: dieselbe Quelle mit
  `reference='Komponentenverbrauch'` — beantwortet „wie oft wurde weißes
  Gehäuse verbaut" (Komponenten sind eigene Varianten).
- **Abverkauf (Sell-Through)**: je verkaufter Variante
  verkauft ÷ (verkauft + Bestand) über bestätigte Aufträge im Zeitraum,
  mit Monatsverlauf.

Querverweise (seit 2026-10-01): Produkte in allen Tabellen von
`/auswertungen` und in der RMA-Quote der Kennzahlen führen zur Variante.

## Scannen — das eine Scanfeld (`/scanner`)

**Eine Nummer, der passende Ablauf** (Entscheidungslog 2026-10-01): Es gibt
genau ein Scanfeld (Menüpunkt „Scannen", in der Navigation violett
markiert — Kernfunktion wie das orange „Sprechen"). Die gescannte Nummer
entscheidet:

| Gescannt | Ablauf |
|---|---|
| Packzettel / Lieferung (`WH/OUT/…`, Auftrags- oder Shop-Nummer) | Packen: Artikel gegenscannen (oder ohne Artikel-Scan den Zettel erneut scannen: Positionen füllen sich auf Soll), dann Label, Warenausgang, Kartonage und Shop-Rückmeldung (`versand.packtisch_abschliessen`, docs/module/versand.md); bei Drittland-Sendungen danach die Abfrage „Zolldokument gedruckt?", bestätigt mit einem weiteren Scan des Zettels |
| Wareneingang, interner Transfer (`WH/IN/…`, `WH/INT/…`) | Checkliste, Doppelscan bucht (`picking_validate`) |
| Fertigungsauftrag (`WH/MO/…`) | Komponenten-Checkliste, Doppelscan meldet fertig (`mo_produce`) |

Der frühere eigene „Packtisch" ist darin aufgegangen (`/packtisch` leitet
um): vorher buchte ein versehentlich am Scanner gescannter Packzettel die
Lieferung als bloßen Transfer — ohne Label, ohne Shop-Meldung. Nach einem
Paket ordnet das Scanfeld den nächsten Scan wieder zu. Lieferungen
brauchen Schreibrechte im Versand (sonst Klartext-Fehler).

**Sprachansagen** (seit 2026-10-01): Zu jedem Ereignis spricht das
Scanfeld einen kurzen Satz mit derselben Stimme wie „Sprechen" —
„Lieferung geladen", „Passt", „Position vollständig", „Falscher Artikel",
„Menge schon erreicht", „Noch nicht alles im Paket", „Gebucht",
„Versandfertig. Das Label kommt.", „Nicht gefunden", „Wartet noch auf die
Fertigung", „Schon erledigt" … Der Katalog ist fest
(`src/modules/scanner-ansagen.ts`), Serverfehler werden einem Satz
zugeordnet (der Klartext bleibt am Bildschirm). Die Sätze erzeugt die
OpenAI-Sprachausgabe (`gpt-4o-mini-tts`, Stimme `SPRECHEN_STIMME`, Standard
`marin`) einmal je Server-Instanz; der Browser lädt sie beim Öffnen des
Scanfelds vor und speichert sie (`/api/scanner/ansage/<satz>`, nur
Katalogsätze, nur mit Scanner-Zugang). Eine neue Ansage unterbricht die
laufende. Schalter „Stimme an/aus" oben rechts, je Gerät gemerkt. Ohne
`OPENAI_API_KEY` (oder mit `KI_FAKE=1`) piept das Scanfeld wie bisher.

Für Barcodescanner im Tastatur-Modus (Keyboard-Wedge): ein unsichtbares,
dauerfokussiertes Eingabefeld nimmt Scans entgegen; Rückmeldung über
Signaltöne (WebAudio) und Farbblitze. Ohne Scanner gibt es im
Ruhezustand ein sichtbares Feld zum Eintippen der Belegnummer — nach dem
Öffnen springt der Fokus zurück ans Scanfeld. Das Scanfeld holt sich den
Fokus nur zurück, wenn er ins Leere ging: sichtbare Eingabefelder
(Nummer, Fertigmenge) und Knöpfe bleiben normal bedienbar (gleiches
Muster am Packtisch, docs/module/versand.md).

**Tastaturbelegung des Scanners:** Ein Handscanner tippt wie eine
Tastatur. Steht er auf US-Belegung und Windows auf Deutsch, kommen andere
Zeichen an als gedruckt: „WH/OUT/00003" wird „WH-OUT-00003", „KC-001"
wird „KCß001", Y und Z tauschen, „#" wird „§". Deshalb sucht jeder
Scan-Einstieg erst wie getippt und dann in der Rückübersetzung
(`src/modules/shared/scan.ts`): das Scanfeld samt Packablauf, das
Scanfeld im Kopf (`/api/scan`), Kommissionieren, das Gegenscannen der
Artikel und der Stempel-Ausweis. Die eigentliche Abhilfe ist trotzdem,
den Scanner per Konfigurations-Barcode aus seinem Handbuch auf deutsche
Tastatur („Keyboard Country: Germany") zu stellen — dann stimmt auch jede
andere Eingabe.

Ablauf:

1. **Beleg scannen** — Transfer (`WH/…`) oder Fertigungsauftrag (`MO/…`);
   eine Lieferung geht in den Packablauf (siehe oben).
   Rollenfilter: Lager Transfers und Lieferungen, Fertigung nur MOs.
2. **Positionen abhaken** — jeder Scan eines Produkt-Barcodes/SKU zählt die
   passende Zeile hoch; volle Zeilen werden grün, Über-Scans warnen.
   Manuelle ±-Knöpfe als Ausweichweg.
3. **Doppelscan** des Belegs öffnet die Bestätigen-Ansicht, ein dritter
   Scan (oder der Knopf) bucht über die vorhandenen Server Actions
   (`picking_validate` / `mo_produce`) — keine eigene Buchungslogik.

Buchungsregeln:

- **Transfer**: gescannte Mengen = erledigte Mengen, Rest wandert in den
  Rückstand. Ganz ohne Positionsscans werden die Sollmengen gebucht
  (schneller Komplett-Abschluss).
- **Fertigungsauftrag**: Scans sind eine Checkliste — gebucht werden
  standardmäßig die **Sollmengen**. Abweichenden Verbrauch bucht nur, wer
  in der Bestätigen-Ansicht ausdrücklich auf „nur gescannte Mengen"
  umstellt. (Sonst entstünden Fertigprodukte ohne Materialverbrauch.)

## KI-Analyse (`/ki`)

Chat-Agent (Claude, `@anthropic-ai/sdk`) für Ad-hoc-Auswertungen, Listen
und Übersichten „auf Zuruf" — ergänzend zu den festen Auswertungen.

Drei Werkzeuge:

**1. `sql_abfrage` — lesen.** Läuft in einer **Read-only-Transaktion**
  (Schreiben auf Datenbankebene ausgeschlossen) mit 10-Sekunden-Timeout und
  Kappung bei 500 Zeilen (`src/modules/ki/sql-tool.ts`). Zusätzlich kappt
  `ergebnisFuerModell()` nach **Größe** (30.000 Zeichen ≈ 8.000 Tokens):
  breite Ergebnisse werden zeilenweise gekürzt, mit Hinweis ans Modell,
  zu aggregieren — sonst hängt ein Riesenergebnis in jeder Folgerunde
  erneut im Kontext.

### Anhänge: Belege lesen und daraus anlegen (seit 2026-10-15)

Die **Büroklammer** im Composer hängt Bilder (JPEG, PNG, WebP, GIF) und
PDFs an — ebenso Ziehen auf das Eingabefeld und Einfügen aus der
Zwischenablage (Screenshot). Der Browser verkleinert Fotos vorab auf
2000 px (JPEG); je Datei gelten 3 MB, je Anfrage 4 MB, höchstens fünf
Anhänge je Nachricht ([`src/modules/ki/anhaenge.ts`](../../src/modules/ki/anhaenge.ts)).
Die Dateien gehen als Bild- bzw. Dokument-Block **vor** dem Text an das
Modell — derselbe Aufrufweg wie beim Dokument-Leser des Einkaufs — und
bleiben für die letzten vier Benutzer-Nachrichten im Verlauf, damit
Rückfragen („die Menge in Zeile 2 stimmt nicht") den Beleg noch sehen.
Ältere Anhänge schrumpfen auf ihren Dateinamen.

Der typische Fall: eine **Commercial Invoice** eines Lieferanten, Ware
schon bezahlt und unterwegs. Der Agent liest Lieferant, Positionen,
Währung, Incoterm und Fracht, gleicht Lieferant und Artikel per SQL ab und
schlägt **eine** Aktion `einkauf.bestellung_erfassen` vor (Abschnitt
„Bestellung aus Beleg erfassen" in [einkauf.md](einkauf.md)) — fehlende
Lieferanten und Artikel legt sie mit an. Nach dem Klick auf „Anlegen"
schickt der Chat die Datei mit; der Server legt sie über
`einkauf.beleg_ablegen` am neuen Datensatz ab (nur mit angebundener
Google-Ablage, sonst steht ein Hinweis im Ergebnis). Beide Wege laufen
über den Torwächter.

### Region der Verarbeitung (seit 2026-10-16)

Einstellungen → KI-Modelle, Karte **Region der KI-Verarbeitung**
(Registry `einstellungen.ki_region_setzen`, settings-Schlüssel `ki_region`,
Env-Notausgang `KI_REGION`). Zwei Wege, derselbe Code:

- **Standard** (Vorgabe, der bisherige Weg): Claude über die Anthropic-API
  (`ANTHROPIC_API_KEY`), OpenAI über `api.openai.com`.
- **EU**: Claude über **Amazon Bedrock** mit EU-Inferenzprofil
  (`eu.`-Präfix → Verarbeitung in EU-Regionen, Irland/Stockholm; AWS-Zugang
  per `AWS_BEARER_TOKEN_BEDROCK` oder `AWS_ACCESS_KEY_ID` +
  `AWS_SECRET_ACCESS_KEY`, Region `BEDROCK_REGION`, Vorgabe `eu-west-1`);
  OpenAI über **`eu.api.openai.com`** (Speicherung und Verarbeitung in
  EWR + Schweiz; das OpenAI-Projekt muss für Zero Data Retention oder
  Modified Abuse Monitoring freigeschaltet sein). Betroffen sind Diktat,
  Ansage, Realtime-Secrets und der WebRTC-Aufbau im Browser (die Session
  liefert `basis_url` mit).

Alle Claude-Aufrufe laufen über `src/modules/ki/client.ts`
(`kiClientMitModell(sql, ebene)`): Region lesen, Client bauen, Katalogmodell
in das Bedrock-Profil übersetzen (`src/modules/ki/region.ts`, Tabelle
`BEDROCK_IDS`, einzeln per `BEDROCK_MODELL_<ID>` übersteuerbar). **Kein
stiller Rückfall:** fehlt der Zugang der gewählten Region, wirft der Aufruf
mit Hinweis auf die Einstellung — Daten wandern nicht unbemerkt in eine
andere Region. Der Dienste-Wächter prüft region-bewusst (Standard:
Modellliste, EU: Ein-Token-Nachricht über Bedrock, beweist Zugang, Region und
Profil-ID). Die Seite Anbindungen listet die Variablen beider Wege.

Der Bedrock-Client bringt eine eigene Fassung des Anthropic-SDK mit; die
Aufrufstellen sehen nur `client.messages` (Typ `KiClient`), deshalb bleibt
der Rest unverändert. Grenzen: Bedrock kennt keine Modellliste und keine
Batches; beides nutzt KRNL nicht. Wächter: `tests/ki-region.test.ts`.

### Kosten

Der Agent nutzt **Prompt-Caching** (`cache_control: ephemeral`, zwei
Anker in `agent.ts`): einen festen auf dem Systemprompt (deckt als Präfix
auch die Werkzeug-Definitionen ab) und einen wandernden auf der jeweils
letzten Nachricht. Jede Folgerunde liest Schema-Doku, Verlauf und alle
bisherigen SQL-Ergebnisse zum Cache-Lesepreis (10 % des Eingabepreises)
statt voll neu — bei bis zu 15 Runden je Frage der größte Kostenhebel.
Interview und Prozess-Aufnahme cachen ihren Systemprompt genauso.

**Modellwahl je Ebene ist Betreiber-Einstellung** (Einstellungen →
KI-Modelle, Registry-Aktion `einstellungen.ki_modelle_setzen`,
settings-Schlüssel `ki_modelle`): Auswertungen/SQL, Prozess-Aufnahme &
-Entwurf, Onboarding-Interview, die schnelle Datenfrage und seit 0094 die
Übersetzung im Einkauf lassen sich getrennt auf Opus 5, Sonnet 5 oder
Haiku 4.5 stellen — nur Katalog-Modelle aus `src/modules/ki/modelle.ts`
sind wählbar (Tippfehler-Schutz). Auflösungsreihenfolge: Einstellung →
Env-Notausgang (`ANTHROPIC_MODEL`, `AUFNAHME_MODELL`, `DATENFRAGE_MODELL`,
`UEBERSETZUNG_MODELL`) → Standard der Ebene. Entscheidungslog 2026-08-25.

**Übersetzung und Verbrauch (0094):** `src/modules/ki/uebersetzen.ts`
übersetzt Lieferanten-Mails ins Deutsche und Entwürfe nach Englisch/
Chinesisch; jeder Aufruf schreibt Ebene, Modell, Zweck, Bezugsbeleg und
Tokens in `ki_verbrauch`. `KI_FAKE=1` (Prozesstests, Staging, lokaler
Browsertest) übersetzt nicht, sondern markiert nur (`[zh] …`) —
deterministisch und ohne Schlüssel.

**2. `diagramm` — zeigen.** Der Agent liefert eine schmale Beschreibung
  (`src/modules/ki/diagramm.ts`): Art (`saeulen`, `balken`, `anteile`), Titel,
  Einheit und die Werte. Gezeichnet wird mit denselben Komponenten wie die
  festen Auswertungen — der Agent bestimmt *was* gezeigt wird, nicht *wie*.
  Die Beschreibung wird serverseitig geprüft: passen die Werte nicht zu den
  Kategorien, bekommt das Modell die Meldung zurück und kann korrigieren.

**3. `aktion_vorschlagen` — anlegen, aber nur mit Bestätigung.** Der Agent
  schreibt **kein** SQL. Er wählt eine Registry-Aktion mit `ki: true`
  (Werkzeugkatalog aus `kiKatalog()`, gebaut in `agent.ts` — inklusive
  Feldliste je Aktion) und füllt deren Felder; der Vorschlag
  erscheint im Chat als Karte mit Zusammenfassung, Begründung — und den
  Feldern direkt als **editierbares Formular** (kein rohes JSON; Objektlisten
  wie Attributwerte als Tabelle mit editierbaren Zellen). Zusätzlich lässt
  die Zuruf-Zeile („Kürzel für Grün auf GN") die KI den Feldsatz über
  `/api/ki/aktion/aendern` neu schreiben — eine kurze, isolierte Runde ohne
  Datenbankzugriff, deren Ergebnis wieder gegen das Aktionsschema geprüft
  wird.

  Viele gleichartige Datensätze (etwa ein Meldebestand je Produkt) schlägt
  der Agent in **einer** Antwort vor — je Datensatz ein Werkzeugaufruf. Der
  Chat gruppiert aufeinanderfolgende Vorschläge derselben Aktion mit flachem
  Feldsatz zu einer **Sammelkarte** (`src/modules/ki/vorschlag-gruppen.ts`):
  eine Tabelle, je Vorschlag eine Zeile, Zellen editierbar, einzelne Zeilen
  verwerfbar, „Alle anlegen" bestätigt den Rest gemeinsam. Ausgeführt wird
  trotzdem je Zeile einzeln über `/api/ki/aktion`, damit jede Zeile ihr
  eigenes Ergebnis bekommt — ein Fehler in Zeile 3 hält Zeile 4 nicht auf.
  Beleg-IDs (`record_id`) zeigt die Tabelle nur an, editierbar sind sie
  nicht — die hat der Agent nachgeschlagen. Erst der Klick auf „Anlegen"
  (bzw. „Alle anlegen") schickt den Vorschlag an `/api/ki/aktion`, die den
  **kompletten Torwächter-Weg** läuft (`bestaetigteAktionAusfuehren` →
  `aktionAusfuehrenGeprueft`): Schema, Rechte inkl. `nurAdmin`,
  Beleg-Existenz, Ausführung, `log_event` und Nutzungszähler — exakt
  dieselbe Prüfung wie bei Maske und Prozesstest. Seit der Auflösung des
  KI-Anlage-Katalogs (Entscheidungslog 2026-08-27) gibt es **keinen
  zweiten Schreibweg** mehr; ein Wächter-Test verbietet Schreib-SQL in
  `src/modules/ki/**` (Allowlist: `produkt-anlegen.ts` als Fachlogik der
  Registry-Aktion, `sprechen-werkzeuge.ts` für die Sprachprotokolle).

  Verweisfelder der Anlage-Aktionen sind **Kennungsfelder**: sie nehmen
  neben der UUID auch SKU, Barcode, Referenz oder Namen
  (`registry/aufloesen.ts`) — exakte Treffer gewinnen, mehrdeutige Namen
  werden abgewiesen statt zufällig aufgelöst. Die Kombi-Aktionen
  `verkauf.auftrag_mit_positionen` und `einkauf.bestellung_mit_positionen`
  legen Kopf + Zeilen in einem Zug an und komponieren dabei die
  bestehenden Aktionen (Lieferadresse, Listen-/Staffelpreis, Steuersatz
  inklusive). Belege entstehen im Entwurf — das Bestätigen bleibt ein
  bewusster Schritt in der Oberfläche. Jede freie `ki`-Aktion braucht
  eine `zusammenfassung` (Wächter in `schema-felder.test.ts`), sonst
  degradiert der Bestätigungstext zum Label.

- Sperrliste hält Geheimnisse fern: `users`, `sessions`, `settings`,
  `integration_jobs`, `password_hash` sind tabu.
- Jede Frage, jede SQL-Abfrage, jeder Vorschlag und jede ausgeführte Aktion
  landet im `audit_log` (Modell `ki`); angelegte Produkte tragen eine Notiz
  „Produkt angelegt" in ihrem eigenen Verlauf (seit 2026-12-01 neutral — der
  Weg ist derselbe wie aus der Maske, wer es war, sagt der Akteur).
- Antworten streamen; Markdown-Tabellen werden gerendert und lassen sich
  als CSV herunterladen.
- Konfiguration: `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL`, Standard
  `claude-opus-5`). Ohne Schlüssel zeigt die Seite einen Hinweis — alle
  anderen Module laufen unabhängig davon.
- Zugriff auf die Seite: nur `admin` und `mitarbeiter`. Für schreibende
  Aktionen zählt zusätzlich der Zielbereich — ein Fertigungsmitarbeiter kann
  sich auch über die KI keinen Kunden anlegen.
