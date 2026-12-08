# Support: Kundentickets (Trockenlauf neben Help Scout)

Stand 2026-12-08 (Migration 0162). Entscheidung: [Entscheidungslog
2026-12-08](../entscheidungen.md). Zweite Phase des Support-Plans; die
erste ist das [Kunden-Cockpit](kunden-cockpit.md).

**Im Trockenlauf sendet KRNL nichts an Kunden.** Geantwortet wird weiter
in Help Scout. KRNL liest mit, ordnet zu und zeigt an.

## Was man sieht

- `/support` (Navigation: Service → Support, nur mit Befugnis
  `support:zugriff`): Liste der Tickets mit den Ansichten „Offen",
  „Wartet auf uns" (offen, letzte Nachricht vom Kunden), „Wartet auf
  Kunde", „Nicht zugeordnet", „Geschlossen", „Alle"; Suche über Nummer, Betreff, Absender und Text.
  Die Zahl an der Navigation ist „Wartet auf uns".
- `/support/[id]`: der Verlauf (Kunde, Team, interne Notizen farblich
  getrennt), daneben die Kunden-Leiste mit Kopf und „Jetzt offen" aus dem
  Cockpit. Ist kein Kunde zugeordnet, stehen dort Vorschläge und eine
  Kundensuche. „In Help Scout öffnen" führt zum Original.
- Im Kunden-Cockpit (`/kontakte/[id]`) stehen die Tickets in der
  Zeitleiste, in der Schnellsuche (Strg+K) findet man sie über die
  Nummer — beides nur mit `support:zugriff`.
- Admins sehen auf `/support` den Stand des Abgleichs und die Knöpfe
  „Jetzt abgleichen", „Alte Tickets übernehmen" und gegebenenfalls die Wahl des
  Postfachs.

## Einrichten

Umgebungsvariablen (Vercel, Production): `HELPSCOUT_APP_ID`,
`HELPSCOUT_APP_SECRET`, freiwillig `HELPSCOUT_POSTFACH_ID`. Die App wird
in Help Scout unter „Your Profile → My Apps" angelegt. Zum Ausprobieren
ohne Konto: `HELPSCOUT_FAKE=1` (zwei Beispieltickets). Ob die Anbindung
steht, zeigt Einstellungen → Anbindungen.

## Abgleich

| Was | Wann | Wo |
|---|---|---|
| Geänderte Tickets holen | alle 5 Minuten | `/api/cron?task=support` → `supportAbgleichen` |
| Ganze Historie holen | einmal nach dem ersten Lauf, sonst von Hand | Job `support_historie` → `historieHaeppchen` |

Der Merker liegt in `settings['support_helpscout']`. Jeder Abruf steht in
`api_transactions` mit System `helpscout`. Im Peak ruht beides.

Nachrichten werden über `unique (ticket_id, extern_id)` wiedererkannt, ein
Ticket über `unique (quelle, extern_id)` — ein zweiter Lauf legt nichts
doppelt an. Entwürfe und ausgeblendete Beiträge aus Help Scout werden
nicht übernommen.

## Zuordnung zum Kunden

`support_ticket_zuordnen(ticket)` ordnet nur zu, wenn die Absenderadresse
auf genau einen Hauptkontakt zeigt (Kontakt-Mail, zugeordnete Adressen,
Lieferadresse einer Bestellung, Retoure). Von Hand: Aktionen
`support.kunde_zuordnen` und `support.zuordnung_loesen`. Was ein Mensch
zugeordnet hat, fasst die Regel nicht mehr an.

## Versandsperre

Fünf Schichten, vom Wächter `tests/support.test.ts` geprüft: kein
Mailversand im Modul, Help-Scout-Client nur lesend (einziger POST ist die
Anmeldung in `helpscout-token.ts`), kein Sende-Status, keine
Antwort-Aktion und kein Kopieren-Knopf, sichtbares Band „Trockenlauf".
Wer später das Senden baut, muss diesen Wächter bewusst ändern und die
Entscheidung im Log festhalten.

## Dateien

- `src/modules/support/`: `logik.ts` (reine Umrechnung), `helpscout.ts`
  und `helpscout-token.ts` (Client), `helpscout-fake.ts` (Attrappe),
  `abgleich.ts`, `lesen.ts`
- `src/modules/prozesse/registry/support.ts` und `support-ausfuehren.ts`
- `src/app/(erp)/support/`
- Tests: `tests/support.test.ts`, `tests/prozesse/support-abgleich.test.ts`

## Noch nicht gebaut

Auswertung der alten Tickets, Wissen, KI-Entwürfe, eigenes Postfach und
das Senden (spätere Phasen des Plans).
