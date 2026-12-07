# Kunden-Cockpit und Suche über jede Spur

Stand 2026-12-07 (Migration 0161). Entscheidung: [Entscheidungslog
2026-12-07](../entscheidungen.md). Erste Phase des Support-Plans: Das
Ticketsystem (Trockenlauf neben Help Scout) hängt später seine Tickets in
dieselbe Zeitleiste und zeigt das Cockpit als Leiste am Ticket.

## Was man sieht

Auf `/kontakte/[id]` erscheint bei Kontakten mit Kundenrolle das Cockpit:

1. **Kopf**: Kunde seit (erste bestätigte Bestellung), Anzahl Bestellungen,
   Umsatz (berechnet: Rechnungen minus Gutschriften, ohne Stornos), offene
   Rechnungsbeträge, erste Mail-Adresse und Telefon. Darunter gelbe
   Warnungen: im Shop angehalten, Adresse unklar (noch nicht freigegeben),
   Mahnstufe.
2. **Jetzt offen**: bestätigte Bestellungen, die noch nicht vollständig
   geliefert sind oder deren Sendung unterwegs ist (mit letztem
   Tracking-Text und Link zur Sendungsverfolgung), offene Retouren,
   laufende Reparaturen, offene Rechnungen mit Fälligkeit. Historische
   Odoo-Aufträge zählen nicht.
3. **Zeitleiste**: alle Belege, neueste zuerst, höchstens 200 Zeilen —
   Bestellungen, Shop-Halt, Sendungen, Rechnungen und Gutschriften,
   Retouren, Reparaturen, Vorgänge, Notizen. Filterknöpfe je Art und eine
   Suche im Kunden (Nummer oder Text). Jede Nummer führt zum Beleg.
4. **Seitenspalte**: Geräte (Lose, die über eine erledigte Lieferung eines
   Verkaufsauftrags beim Kunden gelandet sind, mit gesetzlicher
   Gewährleistung zwei Jahre ab Lieferung) und alle Mail-Adressen mit
   Herkunft (Stammdaten, zugeordnet, aus Bestellung, aus Retoure). Weitere
   Adressen lassen sich zuordnen und wieder entfernen.

Die Stammdaten stehen bei Kunden eingeklappt unter „Stammdaten bearbeiten".
Kontakte ohne Kundenrolle (reine Lieferanten) sehen die Seite wie bisher.

Ein **Kunde** ist der Kontakt samt seiner Unterkontakte (Liefer- und
Rechnungsadressen mit `parent_id`).

## Schnellsuche

Die Schnellsuche (Strg+K, auch das Feld auf der Übersicht) findet Kontakte
über jede Spur in `kunden_spuren`: Name, jede Mail-Adresse, Telefon,
Bestell- und Shopify-Nummer, Rechnung, Sendungsnummer, Retoure, Reparatur,
Los. Der Treffer nennt die Spur („Kunde · Sendung 0034…") und öffnet das
Cockpit; die Zeilen des gefundenen Belegs sind gelb markiert.

Telefonnummern stehen in der Sicht nur als Ziffern. Sieht die Eingabe wie
eine Nummer aus (mindestens sechs Ziffern), wird die Vorwahl (+49, 0049,
führende 0) abgeschnitten — „0151 2345678" und „+49 151 2345678" finden
dasselbe.

## Technik

| Teil | Ort |
| --- | --- |
| Tabelle `partner_adressen`, Sichten `kunden_spuren`, `kunden_zeitleiste`, `kunden_geraete`, Trigramm-Indizes | `src/db/migrations/0161_kunden_cockpit.sql` |
| Abfragen des Cockpits und der Suche | `src/modules/kontakte/cockpit.ts` |
| Ziel-Links, Spur-Namen, Telefon-Normalisierung | `src/modules/kontakte/cockpit-logik.ts` |
| Ansicht | `src/app/(erp)/kontakte/[id]/kunden-cockpit.tsx` |
| Suche | `src/app/api/suche/route.ts` |
| Aktionen | `kontakte.adresse_hinzufuegen`, `kontakte.adresse_entfernen` |

Die Sichten lesen live aus den Belegen; es gibt keine Kopie und keinen
zusätzlichen Schreibpfad.

## Wenn etwas fehlt

- **Kein Cockpit**: Der Kontakt hat keine Kundenrolle — in den Stammdaten
  „Kunde" anhaken.
- **Gerät fehlt**: Nur Lose aus erledigten Lieferungen von
  Verkaufsaufträgen erscheinen. Ohne Los-Zuordnung beim Versand kein Gerät.
- **Suche findet eine Adresse nicht**: Die Adresse steht weder in den
  Stammdaten noch in einer Bestellung oder Retoure — im Cockpit unter
  „E-Mail-Adressen" zuordnen.
