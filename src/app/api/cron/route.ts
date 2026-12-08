import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { sql } from '@/db/client'
import { processPendingWebhooks, reconcileOrders } from '@/modules/integrationen/import'
import { KI_SPUR_BUDGET_MS, runDueJobs } from '@/modules/integrationen/jobs'
import { pruneMonitorData } from '@/modules/integrationen/transaktionen'
import {
  benachrichtigungenAufraeumen,
  faelligeAufgabenMelden,
  fehlgeschlageneJobsMelden,
} from '@/modules/integrationen/benachrichtigungen'
import { benachrichtigungenVersenden } from '@/modules/integrationen/benachrichtigungen-versand'
import { versandMeldungenPruefen } from '@/modules/integrationen/versand-waechter'
import { datenbankAusfallMelden, wacheAusfuehren } from '@/modules/integrationen/wache-sonden'
import { pruneTrackingData, syncTracking } from '@/modules/versand/service'
import { track17Konfiguriert } from '@/modules/versand/track17'
import { verfolgungAbrufen } from '@/modules/versand/zulauf-verfolgung'
import { pruneLoginVersuche, pruneSessions, pruneGeraete } from '@/modules/auth'
import { shopifyConfigured } from '@/modules/integrationen/shopify'
import { ausloeserAktiv, shopifyModus } from '@/modules/integrationen/shopify-modus'
import { dhlConfigured } from '@/modules/versand/dhl'
import { postfachKonfiguriert } from '@/modules/google/auth'
import { postfachAbgleichen } from '@/modules/einkauf/postfach-abgleich'
import { helpscoutKonfiguriert } from '@/modules/support/helpscout-token'
import { supportAbgleichen } from '@/modules/support/abgleich'
import { cronImPeakPausiert } from '@/modules/einstellungen/peak-logik'
import { peakAktiv, peakUhrzeit } from '@/modules/einstellungen/peak'
import { cronHerzschlag } from '@/modules/einstellungen/peak-check'
import { peakStartCheck } from '@/modules/einstellungen/peak-start'

export const maxDuration = 60

/**
 * Sammelendpunkt für geplante Aufgaben. Aufruf über Vercel Cron:
 *
 *   /api/cron?task=webhooks      jede Minute   - Shopify-Events verarbeiten
 *   /api/cron?task=jobs          jede Minute   - Outbox abarbeiten, Telegram senden
 *   /api/cron?task=mail          jede Minute   - Einkaufspostfach abgleichen (Gmail)
 *   /api/cron?task=ki            jede Minute   - KI-Spur: Mails sichten, Dokumente lesen (0109)
 *   /api/cron?task=support       alle 5 Min    - Support-Tickets aus Help Scout mitlesen (nur lesend, 0162)
 *   /api/cron?task=reconcile     alle 15 Min   - Abgleich mit Shopify
 *   /api/cron?task=tracking      stündlich     - DHL-Sendungsstatus + Zulauf über 17TRACK (0112)
 *   /api/cron?task=housekeeping  täglich       - Aufräumen
 *   /api/cron?task=einkauf       täglich       - Einkaufs-Zusammenfassung (Telegram)
 *   /api/cron?task=sicherheit    täglich       - Sicherheits-Check, Telegram nur bei Befunden (0132)
 *
 * Im Peak-Modus (Entscheidungslog 2026-11-29) ruhen `mail`, `ki`,
 * `tracking` und `support`; alles andere läuft weiter.
 */
export async function GET(request: Request) {
  // Beginn dieses Aufrufs — die Adress-Eingangsprüfung (DHL, bis 8 s je
  // Auftrag) läuft nur, solange noch Luft bis maxDuration ist.
  const start = Date.now()
  const secret = process.env.CRON_SECRET
  // Auf Vercel ist der Endpunkt öffentlich erreichbar — ohne CRON_SECRET
  // bleibt er ZU, statt still offen zu stehen. Im Docker-Betrieb (hinter
  // VPN, Aufruf vom Host) ist das Secret optional, siehe betrieb.md.
  if (!secret && process.env.VERCEL) {
    return NextResponse.json({ error: 'CRON_SECRET fehlt' }, { status: 401 })
  }
  if (secret) {
    const geliefert = Buffer.from(request.headers.get('authorization') ?? '')
    const erwartet = Buffer.from(`Bearer ${secret}`)
    if (geliefert.length !== erwartet.length || !timingSafeEqual(geliefert, erwartet)) {
      return NextResponse.json({ error: 'Nicht berechtigt' }, { status: 401 })
    }
  }

  const task = new URL(request.url).searchParams.get('task') ?? 'jobs'

  try {
    // Herzschlag (Peak-Modus, 2026-11-29): der Vorab-Check sieht daran, dass
    // der Zeitplaner läuft. Nie blockierend.
    await cronHerzschlag(task).catch(() => undefined)
    // Im Peak ruhen Postfach, KI-Spur und Sendungsverfolgung — sie holen
    // danach von selbst nach, was liegen blieb.
    if (cronImPeakPausiert(task)) {
      const peak = await peakAktiv().catch(() => null)
      if (peak) return NextResponse.json({ task, skipped: `Peak-Modus bis ${peakUhrzeit(peak.bis)}` })
    }
    switch (task) {
      case 'webhooks': {
        if (!shopifyConfigured()) return NextResponse.json({ skipped: 'Shopify nicht konfiguriert' })
        return NextResponse.json({ task, ...(await processPendingWebhooks()) })
      }
      case 'jobs': {
        // Minütlicher Bestandsabgleich (nur schreibend): Änderungen in KRNL —
        // Wareneingang, Inventur, Fertigmeldung — erreichen den Shop binnen
        // einer Minute; ein Lauf ohne Änderung kostet keinen API-Aufruf.
        if (shopifyConfigured() && ausloeserAktiv(await shopifyModus(sql))) {
          await sql`select inventar_abgleich_anstossen()`
        }
        // Nummerierte Auflagen (0144): verkaufte Stück bekommen ihre Nummer in
        // Bestellreihenfolge, frei gewordene Nummern gehen an das nächste Stück.
        const [auflage] = await sql<{ vergeben: number; frei_geworden: number }[]>`
          select * from auflage_nummern_vergeben()`.catch(() => [])
        const jobs = await runDueJobs()
        // Geplanter Peak (2026-11-29): beim Beginn des Fensters läuft der
        // Vorab-Check noch einmal und meldet sein Ergebnis. Nie blockierend.
        await peakStartCheck().catch(() => undefined)
        // Telegram: endgültig gescheiterte Jobs melden, dann die Outbox der
        // Benachrichtigungen senden (Anmeldungen, Fehlversuche, Dienste).
        const gemeldet = await fehlgeschlageneJobsMelden(sql)
        // Versand-Wächter (0155): was in KRNL versendet ist, muss im Shop als
        // versendet stehen — unabhängige Gegenprobe zur Meldung. Im Peak ruht
        // er (nur lesend, aber Shop-Aufrufe) und holt danach nach. Nie blockierend.
        const imPeak = await peakAktiv().catch(() => null)
        const versandWaechter = imPeak ? null : await versandMeldungenPruefen().catch(() => null)
        // Bruttopreise für Aufträge von vor 0156 nachlesen (nur lesend, fünf
        // je Lauf), bis nichts mehr offen ist — danach kostet es eine Abfrage.
        const bruttoNachgezogen =
          imPeak || !shopifyConfigured()
            ? null
            : await import('@/modules/integrationen/brutto-nachziehen').then((m) => m.bruttoNachziehen(5)).catch(() => null)
        // Fällige Aufgaben der Verwaltung: eine Telegram-Nachricht am Fälligkeitstag (0140).
        const aufgaben = await faelligeAufgabenMelden(
          sql,
          process.env.ERP_PUBLIC_URL ??
            (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null),
        ).catch(() => 0)
        const benachrichtigungen = await benachrichtigungenVersenden()
        // Ab hier nur noch Adressarbeit — als LETZTES (2026-12-03), damit ein
        // langsamer DHL-Aufruf nie Outbox und Benachrichtigungen aufhält.
        // Lieferadressen einmal nachholen (2026-12-03): offene Bestellungen
        // und Entwürfe, deren Adresse in Shopify geändert wurde, bevor KRNL
        // nachzog — aus den gespeicherten Webhooks, ohne Shop-Aufruf. Danach
        // eine Abfrage.
        const adressenNachgeholt = await import('@/modules/integrationen/adresse-nachziehen')
          .then((m) => m.adressenAusWebhooksNachholen())
          .catch(() => null)
        // Adresse klären (0158): neue Aufträge gleich nach dem Eingang prüfen
        // (Packstation vollständig? DHL validate=true, ohne Label) — die
        // jüngsten zuerst, drei je Lauf. Im Peak ruht sie; nach 34 s dieses
        // Aufrufs auch (maxDuration 60 s, DHL bis 8 s je Auftrag). Nie
        // blockierend.
        const adressen =
          imPeak || Date.now() - start >= 34_000
            ? null
            : await import('@/modules/versand/adress-eingang').then((m) => m.adressenBeiEingangPruefen(3)).catch(() => null)
        return NextResponse.json({ task, ...jobs, auflage_nummern: auflage?.vergeben ?? 0, jobs_gemeldet: gemeldet, versand_waechter: versandWaechter, brutto_nachgezogen: bruttoNachgezogen, adressen_geprueft: adressen, adressen_nachgeholt: adressenNachgeholt, aufgaben_gemeldet: aufgaben, benachrichtigungen })
      }

      case 'mail': {
        if (!postfachKonfiguriert()) return NextResponse.json({ skipped: 'Einkaufspostfach nicht konfiguriert' })
        return NextResponse.json({ task, ...(await postfachAbgleichen()) })
      }

      case 'support': {
        // Kundentickets aus Help Scout mitlesen — nur GET, gesendet wird nichts (0162).
        if (!helpscoutKonfiguriert()) return NextResponse.json({ skipped: 'Help Scout nicht konfiguriert' })
        return NextResponse.json({ task, ...(await supportAbgleichen()) })
      }

      case 'ki': {
        // Eigene Spur der KI-Jobs (0109): Mail sichten, Dokumente lesen.
        // Wenige je Lauf — ein Agentenlauf dauert Sekunden bis eine halbe
        // Minute; nicht begonnene bleiben für den nächsten Lauf (15-s-Budget).
        return NextResponse.json({ task, ...(await runDueJobs(3, KI_SPUR_BUDGET_MS, 'ki')) })
      }

      case 'reconcile': {
        if (!shopifyConfigured()) return NextResponse.json({ skipped: 'Shopify nicht konfiguriert' })
        const orders = await reconcileOrders()
        // Bestandsmeldung über die Outbox statt direkt: der Job hat Retry und
        // Backoff, und der Dedupe-Schlüssel verhindert Stapelbildung.
        await sql`select inventar_abgleich_anstossen()`
        // Ist-Stand des Shops für die Shop-Verfügbarkeit (nur lesend, best effort).
        let shopStand: unknown = null
        try {
          const { buchAbgleichen, shopStandHolen } = await import('@/modules/integrationen/inventar')
          shopStand = await shopStandHolen()
          // Buch heilen (S7): Abweichungen zwischen Shop und Buch übernehmen bzw. melden.
          shopStand = { ...(shopStand as object), buch: await buchAbgleichen() }
        } catch (err) {
          shopStand = { fehler: err instanceof Error ? err.message : String(err) }
        }
        return NextResponse.json({ task, ...orders, inventar: 'eingereiht', shopStand })
      }
      case 'tracking': {
        // Eigene DHL-Sendungen (Ausgang) und der Zulauf über 17TRACK (0112) —
        // beide stündlich; ein nicht angebundener Dienst wird übersprungen.
        const dhl = dhlConfigured() ? await syncTracking() : { skipped: 'DHL nicht konfiguriert' }
        const zulauf = track17Konfiguriert() ? await verfolgungAbrufen() : { skipped: '17TRACK nicht konfiguriert' }
        return NextResponse.json({ task, ...dhl, zulauf })
      }
      case 'wache': {
        // Dienste-Wächter: erst die Datenbank selbst — ohne sie gibt es keine
        // Outbox, dann Direktversand mit Zeitfenster (wache.ts).
        try {
          await sql`select 1`
        } catch (err) {
          const gemeldet = await datenbankAusfallMelden(err)
          return NextResponse.json(
            { task, error: 'Datenbank nicht erreichbar', telegram: gemeldet },
            { status: 503 },
          )
        }
        const lauf = await wacheAusfuehren()
        const benachrichtigungen = await benachrichtigungenVersenden()
        return NextResponse.json({ task, ...lauf, benachrichtigungen })
      }
      case 'housekeeping': {
        // Daten-TÜV über die Outbox (Retry + Monitor-Sichtbarkeit inklusive);
        // Befunde erscheinen als fehlgeschlagener Job — siehe daten-tuev.ts.
        await sql`select enqueue_job('daten_tuev', '{}'::jsonb, 'daten-tuev')`
        return NextResponse.json({
          task,
          sessions: await pruneSessions(),
          logins: await pruneLoginVersuche(),
          geraete: await pruneGeraete(),
          tracking: await pruneTrackingData(),
          monitor: await pruneMonitorData(),
          benachrichtigungen: await benachrichtigungenAufraeumen(sql),
          tuev: 'eingereiht',
        })
      }
      case 'finanzen': {
        // Tageslauf: abgelaufene Verträge beenden, USt-Vorschlag für den
        // Vormonat anlegen (idempotent, Logik in finanz_tageslauf/0060),
        // EZB-Kurse holen.
        const [row] = await sql<{ finanz_tageslauf: Record<string, unknown> }[]>`
          select finanz_tageslauf('cron')`
        // EZB-Kurse (0097) als Job: ein Ausfall der EZB bricht den Tageslauf nicht.
        await sql`select enqueue_job('ezb_kurse_abrufen', '{}'::jsonb, ${`ezb-kurse:${new Date().toISOString().slice(0, 10)}`})`
        return NextResponse.json({ task, ...row.finanz_tageslauf, ezb: 'eingereiht' })
      }
      case 'einkauf': {
        // Tägliche Einkaufs-Zusammenfassung (0108) als Job — Dedupe je Tag,
        // gesendet wird sie vom Cron „jobs" über die Benachrichtigungs-Outbox.
        const tag = new Date().toISOString().slice(0, 10)
        await sql`select enqueue_job('einkauf_digest', ${sql.json({ datum: tag })}, ${`einkauf-digest:${tag}`})`
        return NextResponse.json({ task, digest: 'eingereiht' })
      }
      case 'sicherheit': {
        // Täglicher Sicherheits-Check (0132) als Job — Dedupe je Tag, Retry
        // bei Netzfehlern; gemeldet wird nur bei Befunden.
        const tag = new Date().toISOString().slice(0, 10)
        await sql`select enqueue_job('sicherheits_check', ${sql.json({ datum: tag })}, ${`sicherheits-check:${tag}`})`
        return NextResponse.json({ task, check: 'eingereiht' })
      }
      default:
        return NextResponse.json({ error: `Unbekannte Aufgabe: ${task}` }, { status: 400 })
    }
  } catch (err) {
    return NextResponse.json(
      { task, error: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    )
  }
}
