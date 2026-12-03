-- ===========================================================================
-- 0159  Adresse klären: zu Unrecht angehaltene Aufträge neu prüfen
-- ===========================================================================
-- Entscheidungslog 2026-12-03 (Korrektur am selben Tag): die Eingangsprüfung
-- (0158) hielt alle Österreich-Aufträge an — DHL antwortet bei validate=true
-- auch auf reine Hinweise mit „0 von 1 Sendung validiert", KRNL las die
-- Kopfzeile als Fehler. Und Schweiz-Aufträge scheiterten an der
-- Zolltarifnummer „8471.60" (DHL nimmt nur Ziffern) — die bereinigt der
-- Code jetzt. Beide Gruppen gehen zurück auf „ungeprüft"; der nächste
-- Cron-Lauf prüft sie mit der berichtigten Auswertung neu. Bewusst
-- freigegebene Aufträge bleiben unberührt.

update sales_orders
   set adresse_mangel = null, adresse_geprueft_at = null
 where adresse_mangel is not null
   and adresse_freigabe_at is null
   and (adresse_mangel like '%0 von 1 Sendung validiert%'
        or adresse_mangel like '%Zolltarifnummer%');
