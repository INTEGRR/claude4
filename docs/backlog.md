# Backlog

Vorgemerkte Arbeiten, die der Betreiber angehen will, aber noch nicht
beauftragt hat. Ein Eintrag hier ist **kein Auftrag**: angefangen wird erst,
wenn der Betreiber ihn freigibt. Erledigtes wandert ins Entscheidungslog
und wird hier gestrichen.

Format je Eintrag: Titel mit Datum der Aufnahme, Anlass, was bekannt ist,
was zu tun wäre.

## Bestandsabgleich: die Artikelabfrage ist der größte Verbraucher der Datenbank (aufgenommen 2026-12-02)

**Anlass:** Blick auf die Supabase-Auslastung nach dem Drop vom 29.11.
Die Datenbank ist entspannt (Speicher 5 %, Disk-IO-Reserve 99 %, CPU und
Arbeitsspeicher unter der Hälfte, 14 von 120 Verbindungen) — aber eine
einzige Abfrage verbraucht rund drei Viertel der gesamten Rechenzeit.

**Was bekannt ist** (`pg_stat_statements`, Stand 02.12.2026):

| Abfrage | Aufrufe | Schnitt | Summe |
|---|---|---|---|
| Artikelliste des Bestandsabgleichs (`variantenLaden`, `src/modules/integrationen/inventar.ts`) | 82.379 | 0,8 s | ≈ 18,7 h |
| verwandte Variante mit `shopify_variant_id` | 6.240 | 3,0 s | ≈ 5,2 h |
| verwandte Variante mit `shopify_variant_id` | 2.298 | 4,3 s | ≈ 2,7 h |

Zum Vergleich: die nächste Abfrage (Zweitangebote) braucht 6 ms im Schnitt.
Der Bestandsabgleich läuft minütlich (`inventar_abgleich_anstossen()` im
Zeitplan `jobs`) und nach jeder Aktion des Torwächters.

**Warum es zählt:** heute kein Problem. Bei mehr Artikeln oder dem nächsten
Drop ist es der Teil, der als Erstes knapp wird — und er läuft genau dann
am häufigsten.

**Zu tun:**
1. Die drei Abfragen mit `explain (analyze, buffers)` auf einer Kopie der
   Produktionsdaten ansehen: welche Teilberechnung (Bestand, Baubarkeit,
   Reservierungen, Stücklisten) kostet die Zeit.
2. Gezielt beschleunigen — fehlender Index, einmal statt je Variante
   gerechnete Teilergebnisse, oder nur geänderte Artikel neu rechnen.
3. Vorher/Nachher messen; die gemeldeten Mengen müssen exakt gleich
   bleiben (Bestandsbuchungen sind die Wahrheit, Shopify bekommt nur das
   Ergebnis).
