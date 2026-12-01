import { revalidatePath } from 'next/cache'
import Link from 'next/link'
import { sql } from '@/db/client'
import { requireSystemadmin, requireArea } from '@/modules/auth'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, Stat, TableWrap } from '@/components/ui'
import { date, dateTime, label, plural, qty, tone } from '@/modules/shared/format'
import { klaerfallGruppen } from '@/modules/integrationen/klaerfaelle'
import { shopifyConfigured, shopifyModus } from '@/modules/integrationen/shopify'
import { dhlConfigured, dhlFehlendeVariablen } from '@/modules/versand/dhl'
import { druckbrueckeKonfig } from '@/modules/versand/druckbruecke'
import { processPendingWebhooks, reconcileOrders, retryWebhookEvent } from '@/modules/integrationen/import'
import { resetRunningJob, retryJob, runDueJobs } from '@/modules/integrationen/jobs'
import { serverAktion } from '@/modules/prozesse/server-aktion'
import { DIENST_LABELS, dienstStatusLesen } from '@/modules/integrationen/wache'
import { actionError, actionInfo } from '@/modules/shared/action'
import { Auswahl } from '@/components/auswahl'

export const dynamic = 'force-dynamic'

async function pruefeDienste() {
  'use server'
  // Dienste-Wächter von Hand anstoßen — Registry-Aktion, auditiert.
  return serverAktion('einstellungen.dienste_pruefen', { parameter: {} })
}

async function runJobs() {
  'use server'
  await requireSystemadmin()
  const r = await runDueJobs()
  revalidatePath('/integrationen')
  return actionInfo(
    r.ran === 0
      ? 'Nichts zu tun — die Outbox ist leer.'
      : `${plural(r.ran, 'Job', 'Jobs')} ausgeführt: ${r.succeeded} erfolgreich, ${r.failed} fehlgeschlagen.`,
  )
}

async function processWebhooks() {
  'use server'
  await requireSystemadmin()
  const r = await processPendingWebhooks()
  revalidatePath('/integrationen')
  return actionInfo(
    r.processed + r.failed === 0
      ? 'Keine offenen Webhooks.'
      : `${plural(r.processed, 'Webhook', 'Webhooks')} verarbeitet, ${r.failed} fehlgeschlagen.`,
  )
}

async function runReconcile() {
  'use server'
  await requireSystemadmin()
  try {
    await reconcileOrders()
  } catch (err) {
    return actionError((err instanceof Error ? err.message : String(err)).replace(/^error: /, ''))
  }
  revalidatePath('/integrationen')
}

async function versandAbgleichenJetzt() {
  'use server'
  return serverAktion('integrationen.versand_abgleichen', {})
}

async function pushInventarJetzt() {
  'use server'
  await requireSystemadmin()
  try {
    const { inventarAbgleichen } = await import('@/modules/integrationen/inventar')
    const r = await inventarAbgleichen()
    revalidatePath('/integrationen')
    if (r.gesperrt) return actionInfo('Ein Abgleich läuft gerade — er rechnet am Ende noch eine Runde.')
    // Zweitangebote (0106) bekommen dieselbe Menge — die Zahl gehört dazu.
    const zweit =
      r.angebote > 0
        ? ` Zweitangebote: ${r.angeboteUebertragen} von ${r.angebote} gemeldet` +
          `${r.angeboteAbgelehnt ? `, ${r.angeboteAbgelehnt} abgelehnt` : ''}.`
        : ''
    return actionInfo(
      (r.uebertragen > 0
        ? `Bestand gemeldet: ${r.uebertragen} von ${plural(r.geprueft, 'Variante', 'Varianten')} geändert.`
        : `Alles aktuell — ${plural(r.geprueft, 'Variante', 'Varianten')} geprüft, nichts zu melden.`) + zweit,
    )
  } catch (err) {
    return actionError((err instanceof Error ? err.message : String(err)).replace(/^error: /, ''))
  }
}

/** Artikelbilder aus dem Shop (0149) — für Packtisch und Packzettel. */
async function produktbilderHolen() {
  'use server'
  return serverAktion('integrationen.produktbilder_holen', { parameter: {} })
}

async function starteProduktUebernahme() {
  'use server'
  await requireSystemadmin()
  try {
    await sql`insert into shopify_sync_state (key, value)
              values ('backfill_products', ${sql.json({ verknuepft: 0, angelegt: 0, fertig: false })})
              on conflict (key) do update set value = excluded.value, updated_at = now()`
    await sql`select enqueue_job('shopify_product_import', '{}'::jsonb, 'produkt-import:start')`
    await runDueJobs()
  } catch (err) {
    return actionError((err instanceof Error ? err.message : String(err)).replace(/^error: /, ''))
  }
  revalidatePath('/integrationen')
  return actionInfo('Produktübernahme läuft — Ergebnis auf dieser Karte und in der Outbox.')
}

/**
 * Sind die Shopify-Produkte da? Bestellungen brauchen sie: ohne Artikel
 * landet jede Position in der Klärliste, und bereits versandte Bestellungen
 * würden als Historie OHNE Positionen übernommen (ein zweiter Lauf füllt
 * sie nicht nach). Bereit = mindestens eine verknüpfte Variante und keine
 * Produktübernahme mehr in der Outbox.
 */
async function produkteBereit(): Promise<boolean> {
  const [r] = await sql<{ bereit: boolean }[]>`
    select exists (select 1 from product_variants where shopify_variant_id is not null)
       and not exists (select 1 from integration_jobs
                       where kind = 'shopify_product_import' and status in ('pending', 'running')) as bereit`
  return Boolean(r?.bereit)
}

/** Erstübernahme anstoßen: Kunden und/oder Bestellungen ab Zeitraum. */
async function starteUebernahme(formData: FormData) {
  'use server'
  await requireSystemadmin()
  const was = String(formData.get('was') ?? 'beides')
  const tage = Number(formData.get('tage') ?? 365)
  const seit = new Date(Date.now() - tage * 24 * 60 * 60 * 1000).toISOString()

  if ((was === 'bestellungen' || was === 'beides') && !(await produkteBereit())) {
    return actionError(
      'Erst Schritt 1: Produkte aus Shopify übernehmen und warten, bis sie abgeschlossen ist — sonst landen alle ' +
        'Bestellpositionen in der Klärliste und versandte Bestellungen ohne Positionen.',
    )
  }

  try {
    if (was === 'kunden' || was === 'beides') {
      await sql`update shopify_sync_state set value = ${sql.json({ importiert: 0, fertig: false })}
                where key = 'backfill_customers'`
      await sql`insert into shopify_sync_state (key, value)
                values ('backfill_customers', ${sql.json({ importiert: 0, fertig: false })})
                on conflict (key) do nothing`
      await sql`select enqueue_job('shopify_customer_import', '{}'::jsonb, 'kunden-import:start')`
    }
    if (was === 'bestellungen' || was === 'beides') {
      await sql`update shopify_sync_state set value = ${sql.json({ importiert: 0, fertig: false })}
                where key = 'backfill_orders'`
      await sql`insert into shopify_sync_state (key, value)
                values ('backfill_orders', ${sql.json({ importiert: 0, fertig: false })})
                on conflict (key) do nothing`
      await sql`select enqueue_job('shopify_order_backfill',
        ${sql.json({ seit })}, 'bestell-import:start')`
    }
    // Sofort loslegen statt auf die nächste Cron-Minute zu warten.
    await runDueJobs()
  } catch (err) {
    return actionError((err instanceof Error ? err.message : String(err)).replace(/^error: /, ''))
  }
  revalidatePath('/integrationen')
  return actionInfo('Übernahme läuft — Fortschritt unten in der Outbox und hier auf der Karte.')
}

async function retry(jobId: string) {
  'use server'
  await requireSystemadmin()
  await retryJob(jobId)
  revalidatePath('/integrationen')
}

async function resetRunning(jobId: string) {
  'use server'
  await requireSystemadmin()
  await resetRunningJob(jobId)
  revalidatePath('/integrationen')
}

async function retryWebhook(eventId: string) {
  'use server'
  await requireSystemadmin()
  await retryWebhookEvent(eventId)
  revalidatePath('/integrationen')
}

/** Ordnet ALLE offenen Klärfälle eines Shop-Artikels zu und zieht die Bestellungen nach (Registry). */
async function klaerfaelleAufloesen(formData: FormData) {
  'use server'
  return serverAktion('integrationen.klaerfaelle_aufloesen', { formData })
}

/** Ordnet eine unbekannte Shopify-SKU einer Variante zu (Registry: Klärfall). */
async function resolveUnmatched(lineId: string, formData: FormData) {
  'use server'
  return serverAktion('integrationen.klaerfall_aufloesen', { recordId: lineId, formData })
}

/**
 * Zustand einer Warteschlange: „läuft" ist ein Betriebszustand und bekommt
 * die Leuchte, alles andere bleibt ein abgeschlossenes Ergebnis (Chip).
 */
/** Queue-Zustand (Outbox bzw. Webhook) — Beschriftung und Ton aus der Zustandstabelle. */
function QueueStatus({ status, art }: { status: string; art: 'job' | 'webhook' }) {
  const wort = label(art, status)
  if (status === 'running') {
    return (
      <span className="mono-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <span className="led on" />
        {wort}
      </span>
    )
  }
  return <span className={`badge ${tone(status, art)}`}>{wort}</span>
}

/** Verbindungszustand einer Anbindung: Leuchte plus Wort, nicht als Kennzahl. */
function Verbindung({ ok }: { ok: boolean }) {
  return (
    <span
      className="mono-label"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12 }}
    >
      <span className={ok ? 'led ok' : 'led off'} />
      {ok ? 'verbunden' : 'nicht konfiguriert'}
    </span>
  )
}

export default async function IntegrationenPage() {
  await requireArea('integrationen')
  const [stats] = await sql<
    {
      pending_events: number
      failed_events: number
      pending_jobs: number
      failed_jobs: number
      running_stuck: number
      unmatched: number
      tx_failed_24h: number
      tx_24h: number
    }[]
  >`
    select
      (select count(*) from shopify_webhook_events where status = 'pending')::int as pending_events,
      (select count(*) from shopify_webhook_events where status = 'failed')::int as failed_events,
      (select count(*) from integration_jobs where status = 'pending')::int as pending_jobs,
      (select count(*) from integration_jobs where status = 'failed')::int as failed_jobs,
      (select count(*) from integration_jobs
        where status = 'running' and started_at < now() - interval '10 minutes')::int as running_stuck,
      (select count(*) from shopify_unmatched_lines where resolved_at is null)::int as unmatched,
      (select count(*) from api_transactions
        where not ok and created_at > now() - interval '24 hours')::int as tx_failed_24h,
      (select count(*) from api_transactions
        where created_at > now() - interval '24 hours')::int as tx_24h`

  const [syncState] = await sql<{ value: string }[]>`
    select value #>> '{}' as value from shopify_sync_state where key = 'last_reconciliation_at'`
  const modus = await shopifyModus(sql)

  // Druckbrücke: welche Agenten leben (letzter Abruf je Agent), und hängt
  // etwas fest?
  const [druck] = await sql<{ agenten: Record<string, string> | null; offen: number; fehler: number }[]>`
    select
      (select value -> 'agenten' from settings where key = 'druckbruecke') as agenten,
      (select count(*) from druckauftraege where status = 'offen')::int as offen,
      (select count(*) from druckauftraege where status = 'fehler'
        and created_at > now() - interval '7 days')::int as fehler`
  // Agenten je Drucker (0087) melden sich am Drucker, Alt-Agenten in settings.
  const druckerAgenten = await sql<{ name: string; zuletzt: string }[]>`
    select name, zuletzt_gesehen::text as zuletzt from drucker
    where aktiv and zuletzt_gesehen is not null`
  const druckAgenten = [
    ...Object.entries(druck.agenten ?? {}),
    ...druckerAgenten.map((d) => [d.name, d.zuletzt] as [string, string]),
  ].sort((a, b) => (new Date(a[1]) < new Date(b[1]) ? 1 : -1))
  const druckKonfig = await druckbrueckeKonfig()
  const brueckeAktiv = druckKonfig.modus === 'bruecke' && Boolean(druckKonfig.token)
  const dienste = await dienstStatusLesen(sql)

  const events = await sql<
    {
      id: string
      topic: string
      status: string
      error: string | null
      received_at: string
      order_id: string | null
      so_id: string | null
      so_number: string | null
    }[]
  >`
    select e.id, e.topic, e.status, e.error, e.received_at, e.shopify_order_id as order_id,
           so.id as so_id, so.number as so_number
    from shopify_webhook_events e
    -- Querverweis: der Auftrag, der aus der Shopify-Order entstanden ist.
    left join lateral (
      select s.id, s.number from sales_orders s where s.shopify_order_id = e.shopify_order_id limit 1
    ) so on e.shopify_order_id is not null
    order by e.received_at desc limit 20`

  const jobs = await sql<
    {
      id: string
      kind: string
      status: string
      attempts: number
      last_error: string | null
      last_result: string | null
      next_run_at: string
      started_at: string | null
    }[]
  >`
    select id, kind, status, attempts, last_error, last_result, next_run_at, started_at
    from integration_jobs order by created_at desc limit 25`

  const unmatched = await sql<
    {
      id: string
      order_name: string | null
      sku: string | null
      title: string | null
      qty: number
      so_id: string | null
    }[]
  >`
    select u.id, u.order_name, u.sku, u.title, u.qty, so.id as so_id
    from shopify_unmatched_lines u
    left join lateral (
      select s.id from sales_orders s where s.shopify_order_id = u.shopify_order_id limit 1
    ) so on true
    where u.resolved_at is null order by u.created_at desc limit 25`

  // Klärfälle je Shop-Artikel — eine Zuordnung je Artikel (modules/integrationen/klaerfaelle.ts).
  const klaerGruppen = await klaerfallGruppen(sql)

  const variants = await sql<{ id: string; label: string }[]>`
    select pv.id, coalesce(pv.display_name, pt.name) || coalesce(' · ' || pv.sku, '') as label
    from product_variants pv join product_templates pt on pt.id = pv.template_id
    where pv.active order by label limit 500`

  // Bestandsabgleich: was ist gekoppelt, wann wurde zuletzt gemeldet, und wo
  // glaubt der Shop etwas anderes als das ERP?
  const [inventar] = await sql<
    { gekoppelt: number; gemeldet: number; letzter_push: string | null; standort: string | null }[]
  >`
    select
      (select count(*) from product_variants
        where shopify_variant_id is not null and active)::int as gekoppelt,
      (select count(*) from shopify_inventory_state where pushed_at is not null)::int as gemeldet,
      (select max(pushed_at) from shopify_inventory_state)::text as letzter_push,
      (select value ->> 'name' from shopify_sync_state
        where key = 'inventory_location') as standort`

  const abweichungen = await sql<
    { variant_id: string; sku: string | null; erp_menge: number; shop_menge: number; shop_seen_at: string }[]
  >`
    select variant_id, sku, erp_menge, shop_menge, shop_seen_at
    from shopify_inventory_drift order by sku limit 50`

  const bereitFuerBestellungen = await produkteBereit()

  // Artikelbilder (0149): wie viele Shop-Artikel schon ein Bild haben.
  const [bilder] = await sql<{ verknuepft: number; mit: number }[]>`
    select count(*)::int as verknuepft, count(*) filter (where bild_url is not null)::int as mit
    from product_variants where shopify_variant_id is not null and active`

  // Stand der Erstübernahme (Kunden/Bestellungen) für die Karte.
  const uebernahme = Object.fromEntries(
    (
      await sql<{ key: string; value: { importiert: number; fertig: boolean } }[]>`
        select key, value from shopify_sync_state
        where key in ('backfill_customers', 'backfill_orders', 'backfill_products')`
    ).map((r) => [r.key, r.value]),
  ) as Record<
    string,
    | { importiert?: number; verknuepft?: number; angelegt?: number; zweitangebote?: number; bundles?: number; fertig: boolean }
    | undefined
  >

  return (
    <>
      <PageHeader
        title="Ereignis-Monitor"
        subtitle="Shopify-Import, ausgehende Aufträge, API-Transaktionen und Zustand der Anbindungen"
        actions={
          <>
            <Link title="Öffnet den Shopify-Import: Bestellungen ansehen und gezielt übernehmen." className="btn" href="/integrationen/import">Shopify-Import</Link>
            <Link title="Öffnet das Protokoll aller API-Aufrufe nach außen." className="btn" href="/integrationen/transaktionen">Transaktionsprotokoll</Link>
            <ActionButton title="Verarbeitet offene Shopify-Webhooks sofort statt im Minutenlauf." action={processWebhooks}>Webhooks verarbeiten</ActionButton>
            <ActionButton title="Führt fällige ausgehende Aufträge der Outbox sofort aus statt im Minutenlauf." action={runJobs}>Jobs ausführen</ActionButton>
            <ActionButton title="Startet einen Abgleich: holt geänderte Shopify-Bestellungen, legt fehlende an." action={runReconcile}>Mit Shopify abgleichen</ActionButton>
            <ActionButton title="Prüft im Shop den Versand offener Aufträge und bucht Warenausgänge nach." action={versandAbgleichenJetzt} linkOeffnen>Versand offener Shop-Aufträge prüfen</ActionButton>
          </>
        }
      />

      <div className="grid-3" style={{ marginBottom: 16 }}>
        <Stat
          label="Shopify"
          href="/einstellungen/anbindungen"
          value={<Verbindung ok={shopifyConfigured()} />}
          hint={
            <>
              {modus === 'lesen' ? (
                <strong>Nur lesend (Staging)</strong>
              ) : modus === 'probe' ? (
                <strong>Probelauf (nichts gesendet)</strong>
              ) : (
                <>Schreibend (scharf)</>
              )}
              {' · '}Letzter Abgleich:{' '}
              <span className="mono">{syncState ? dateTime(syncState.value) : '—'}</span>
            </>
          }
        />
        <Stat
          label="DHL"
          href="/einstellungen/anbindungen"
          value={<Verbindung ok={dhlConfigured()} />}
          hint={
            dhlConfigured()
              ? 'Parcel DE Shipping API v2'
              : `es fehlt: ${dhlFehlendeVariablen().join(', ') || 'Redeploy nach dem Setzen der Variablen'}`
          }
        />
        <Stat
          label="Druckbrücke"
          value={<Verbindung ok={brueckeAktiv} />}
          hint={
            !brueckeAktiv ? (
              'PDF-Modus — Labels/Zettel öffnen im Browser (Einstellungen → Versand & Druck)'
            ) : (
              <>
                {druckAgenten.length === 0
                  ? 'Noch kein Agent gemeldet'
                  : druckAgenten.map(([name, zeit]) => (
                      <span key={name}>
                        {name}: <span className="mono">{dateTime(zeit)}</span>{' '}
                      </span>
                    ))}
                {druck.offen > 0 && <> · {druck.offen} offen</>}
                {druck.fehler > 0 && <> · {druck.fehler} Fehler (7 Tage)</>}
              </>
            )
          }
        />
        <Stat
          label="Warteschlange"
          value={qty(stats.pending_events + stats.pending_jobs)}
          hint={`${stats.failed_events + stats.failed_jobs} fehlgeschlagen${
            stats.running_stuck > 0 ? ` · ${stats.running_stuck} hängend` : ''
          }`}
        />
        <Stat
          label="API-Transaktionen (24 h)"
          value={qty(stats.tx_24h)}
          hint={`${stats.tx_failed_24h} fehlgeschlagen`}
          href="/integrationen/transaktionen"
        />
      </div>

      {(stats.failed_events + stats.failed_jobs > 0 || stats.tx_failed_24h > 0 || stats.running_stuck > 0) && (
        <div className="notice danger">
          <span className="led on" />{' '}
          {stats.failed_jobs > 0 && <>{plural(stats.failed_jobs, 'Job', 'Jobs')} endgültig fehlgeschlagen. </>}
          {stats.failed_events > 0 && <>{plural(stats.failed_events, 'Webhook', 'Webhooks')} fehlgeschlagen. </>}
          {stats.running_stuck > 0 && <>{plural(stats.running_stuck, 'Job hängt', 'Jobs hängen')} in „running". </>}
          {stats.tx_failed_24h > 0 && (
            <>
              {stats.tx_failed_24h} API-Fehler in 24 h —{' '}
              <Link href="/integrationen/transaktionen?nur=fehler">zum Protokoll</Link>.
            </>
          )}
        </div>
      )}

      <Card
        title="Dienste (Wächter, alle fünf Minuten)"
        actions={<ActionButton title="Lässt den Dienste-Wächter sofort laufen und prüft alle externen Dienste." className="small" action={pruefeDienste}>Jetzt prüfen</ActionButton>}
        tight
      >
        {dienste.length === 0 ? (
          <Empty>Noch kein Lauf — der Cron „wache" prüft alle fünf Minuten, oder „Jetzt prüfen".</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Dienst</th>
                  <th>Zustand</th>
                  <th>Seit</th>
                  <th>Geprüft</th>
                  <th>Antwort</th>
                  <th>Fehler</th>
                </tr>
              </thead>
              <tbody>
                {dienste.map((d) => (
                  <tr key={d.dienst}>
                    <td>{DIENST_LABELS[d.dienst] ?? d.dienst}</td>
                    <td>
                      <span className="mono-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className={d.status === 'ok' ? 'led ok' : d.status === 'gestoert' ? 'led warn' : 'led off'} />
                        {d.status === 'ok' ? 'erreichbar' : d.status === 'gestoert' ? 'gestört' : 'nicht konfiguriert'}
                      </span>
                    </td>
                    <td className="small muted mono">{d.seit ? dateTime(d.seit) : '—'}</td>
                    <td className="small muted mono">{d.geprueft_at ? dateTime(d.geprueft_at) : '—'}</td>
                    <td className="small muted mono">{d.dauer_ms != null ? `${d.dauer_ms} ms` : '—'}</td>
                    <td className="small">{d.fehler ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {shopifyConfigured() && modus === 'lesen' && (
        <div className="notice warn">
          Shopify ist verbunden, steht aber auf <strong>nur lesen</strong>: Bestellungen, Kunden
          und Produkte kommen herein, Fulfillments, Tracking, Bestände, Produktänderungen und
          Webhook-Registrierung gehen nicht hinaus (Schreibjobs werden als übersprungen abgehakt).
          Scharfschalten unter <Link href="/einstellungen/anbindungen">Einstellungen → Schnittstellen</Link>.
        </div>
      )}

      {shopifyConfigured() && modus === 'probe' && (
        <div className="notice warn">
          Shopify im <strong>Probelauf</strong>: KRNL arbeitet wie scharf, sendet aber nichts. Was an Shopify gegangen
          wäre, steht in der Debug-Box unten rechts und im Monitor als <span className="mono">probe:…</span>.
        </div>
      )}

      {!shopifyConfigured() && (
        <div className="notice warn">
          Shopify ist nicht konfiguriert — was fehlt und wie die App eingerichtet wird, steht unter{' '}
          <Link href="/einstellungen/anbindungen">Einstellungen → Schnittstellen</Link>.
        </div>
      )}

      {klaerGruppen.length > 0 && (
        <Card
          title={`Klärfälle je Shop-Artikel (${plural(klaerGruppen.reduce((n, g) => n + g.zeilen, 0), 'Position', 'Positionen')})`}
          tight
        >
          <div className="notice warn" style={{ margin: 12 }}>
            Diese Shop-Artikel kennt KRNL nicht — die Bestellungen damit stehen als Entwurf, ohne Reservierung und
            ohne Fertigungsauftrag. Eine Zuordnung je Artikel löst alle Positionen auf einmal: die Position kommt in
            den Auftrag, bezahlte Aufträge werden bestätigt (läuft im Hintergrund, etwa 20 Bestellungen je Minute).
            Den Artikel vorher anlegen oder über „Produkte aus Shopify" übernehmen — dann steht er unten schon als
            „erkannt".
          </div>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Shop-Artikel</th>
                  <th className="num">Positionen</th>
                  <th className="num">Stück</th>
                  <th className="num">Bestellungen</th>
                  <th>Seit</th>
                  <th style={{ width: 420 }}>Alle zuordnen</th>
                </tr>
              </thead>
              <tbody>
                {klaerGruppen.map((g) => (
                  <tr key={`${g.variant_gid ?? ''}|${g.sku ?? ''}|${g.title ?? ''}`}>
                    <td>
                      {g.title ?? '—'}
                      <div className="small muted mono">{g.sku ? g.sku : 'ohne Artikelnummer im Shop'}</div>
                    </td>
                    <td className="num mono">{g.zeilen}</td>
                    <td className="num mono">{qty(g.stueck)}</td>
                    <td className="num mono">{g.bestellungen}</td>
                    <td className="mono small nowrap">{date(g.seit)}</td>
                    <td>
                      <ActionForm action={klaerfaelleAufloesen}>
                        <input type="hidden" name="variant_gid" value={g.variant_gid ?? ''} />
                        <input type="hidden" name="sku" value={g.sku ?? ''} />
                        <input type="hidden" name="titel" value={g.title ?? ''} />
                        <div className="row" style={{ gap: 6 }}>
                          <Auswahl nachladen="variante" name="variant_id" required defaultValue={g.erkannt_id ?? ''}>
                            <option value="" disabled>— Variante wählen —</option>
                            {variants.map((v) => (
                              <option key={v.id} value={v.id}>{v.label}</option>
                            ))}
                          </Auswahl>
                          <div className="shrink">
                            <button title="Ordnet alle Positionen dieses Shop-Artikels zu und zieht die Bestellungen nach." className="small" type="submit">
                              {g.erkannt_id ? 'Erkannt — alle zuordnen' : 'Alle zuordnen'}
                            </button>
                          </div>
                        </div>
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {unmatched.length > 0 && (
        <Card title={`Einzelne Positionen (die neuesten ${unmatched.length})`} tight>
          <div className="notice warn" style={{ margin: 12 }}>
            Diese Positionen konnten keinem Produkt zugeordnet werden und fehlen in den Aufträgen.
            Nach der Zuordnung wird die Shopify-Variante dauerhaft am Produkt gespeichert.
          </div>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Bestellung</th>
                  <th>Artikel</th>
                  <th>SKU</th>
                  <th className="num">Menge</th>
                  <th style={{ width: 380 }}>Zuordnen</th>
                </tr>
              </thead>
              <tbody>
                {unmatched.map((u) => (
                  <tr key={u.id}>
                    <td className="mono small">
                      {u.so_id ? <Link href={`/verkauf/${u.so_id}`}>{u.order_name ?? 'Auftrag'}</Link> : (u.order_name ?? '—')}
                    </td>
                    <td>{u.title}</td>
                    <td className="mono small">{u.sku ?? '—'}</td>
                    <td className="num">{qty(u.qty)}</td>
                    <td>
                      <ActionForm action={resolveUnmatched.bind(null, u.id)}>
                        <div className="row" style={{ gap: 6 }}>
                          <Auswahl nachladen="variante" name="variant_id" required defaultValue="">
                            <option value="" disabled>— Variante wählen —</option>
                            {variants.map((v) => (
                              <option key={v.id} value={v.id}>{v.label}</option>
                            ))}
                          </Auswahl>
                          <div className="shrink">
                            <button title="Ordnet die Position der Variante zu und merkt die Zuordnung dauerhaft." className="small" type="submit">Zuordnen</button>
                          </div>
                        </div>
                      </ActionForm>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {shopifyConfigured() && (
        <Card title="Erstübernahme aus Shopify">
          <p className="small muted" style={{ marginTop: 0 }}>
            Gezielt einzelne Bestellungen ansehen und übernehmen: <Link href="/integrationen/import">Shopify-Import</Link>.
            Per Schnittstelle liefert Shopify nur die <strong>letzten 60 Tage</strong> — die ältere Historie kommt aus dem
            CSV-Export: <Link href="/integrationen/historie">Historie aus Shopify</Link>.
            Diese Karte holt dagegen alles auf einmal — Kunden und vergangene Bestellungen in Häppchen über die Outbox. In Shopify bereits
            versandte Bestellungen werden als historische Belege übernommen — <strong>ohne</strong>{' '}
            Lieferungen oder Fertigungsaufträge anzustoßen. Bereits Importiertes wird erkannt und
            übersprungen; die Übernahme darf mehrfach laufen. Im ERP gepflegte Kontaktdaten werden
            nicht überschrieben, nur Lücken gefüllt.
          </p>
          <div className="small" style={{ marginBottom: 6 }}>
            <strong>Schritt 1 — Produkte.</strong> Immer zuerst: Bestellungen finden ihre Artikel über die Produkte.
          </div>
          <div style={{ marginBottom: 14 }}>
            <ActionButton title="Startet die Produktübernahme: verknüpft Shop-Produkte oder legt sie an." action={starteProduktUebernahme}>
              1 · Produkte aus Shopify verknüpfen/übernehmen
            </ActionButton>
            {uebernahme.backfill_products && (
              <span className="small" style={{ marginLeft: 12 }}>
                <span className={`led ${uebernahme.backfill_products.fertig ? 'ok' : 'on'}`} style={{ marginRight: 6 }} />
                {qty(uebernahme.backfill_products.verknuepft ?? 0)} verknüpft,{' '}
                {qty(uebernahme.backfill_products.angelegt ?? 0)} angelegt
                {uebernahme.backfill_products.zweitangebote
                  ? `, ${qty(uebernahme.backfill_products.zweitangebote)} Zweitangebote per SKU`
                  : ''}
                {uebernahme.backfill_products.bundles
                  ? `, ${qty(uebernahme.backfill_products.bundles)} Bundles ohne eigenen Artikel`
                  : ''}
                {uebernahme.backfill_products.fertig ? ' — abgeschlossen' : ' — läuft'}
              </span>
            )}
          </div>
          <div style={{ marginBottom: 14 }}>
            <ActionButton title="Holt je Shop-Artikel ein Bild für Packtisch und Packzettel — nur lesend." action={produktbilderHolen}>Produktbilder aus Shopify holen</ActionButton>
            <span className="small" style={{ marginLeft: 12 }}>
              {qty(bilder.mit)} von {qty(bilder.verknuepft)} Shop-Artikeln haben ein Bild — es erscheint am Packtisch und auf
              dem Packzettel. Nach neuen Produkten oder Bildern im Shop noch einmal holen.
            </span>
          </div>
          <div className="small" style={{ marginBottom: 6 }}>
            <strong>Schritt 2 — Kunden und Bestellungen.</strong>{' '}
            {bereitFuerBestellungen
              ? 'Produkte sind da — die Positionen finden ihre Artikel.'
              : 'Erst möglich, wenn Schritt 1 abgeschlossen ist (für „Nur Kunden" schon jetzt).'}{' '}
            Stücklisten aus Odoo kommen am besten dazwischen (Einstellungen → Odoo-Übernahme).
          </div>
          <ActionForm action={starteUebernahme}>
            <div className="row">
              <label className="field">
                <span>Was</span>
                <Auswahl name="was" defaultValue="beides">
                  <option value="beides">Kunden (mit Bestellung) und Bestellungen</option>
                  <option value="kunden">Nur Kunden (mit Bestellung)</option>
                  <option value="bestellungen">Nur Bestellungen</option>
                </Auswahl>
              </label>
              <label className="field">
                <span>Bestellungen ab</span>
                <Auswahl name="tage" defaultValue="365">
                  <option value="90">letzte 90 Tage</option>
                  <option value="365">letzte 12 Monate</option>
                  <option value="1095">letzte 3 Jahre</option>
                  <option value="3650">alles (10 Jahre)</option>
                </Auswahl>
              </label>
              <div className="shrink field">
                <button title="Startet die Übernahme von Kunden und Bestellungen aus Shopify." className="primary" type="submit">2 · Übernahme starten</button>
              </div>
            </div>
          </ActionForm>
          {(uebernahme.backfill_customers || uebernahme.backfill_orders) && (
            <div className="small" style={{ marginTop: 10, display: 'flex', gap: 18, flexWrap: 'wrap' }}>
              {uebernahme.backfill_customers && (
                <span>
                  <span className={`led ${uebernahme.backfill_customers.fertig ? 'ok' : 'on'}`} style={{ marginRight: 6 }} />
                  Kunden: {qty(uebernahme.backfill_customers.importiert)} neu
                  {uebernahme.backfill_customers.fertig ? ' — abgeschlossen' : ' — läuft'}
                </span>
              )}
              {uebernahme.backfill_orders && (
                <span>
                  <span className={`led ${uebernahme.backfill_orders.fertig ? 'ok' : 'on'}`} style={{ marginRight: 6 }} />
                  Bestellungen: {qty(uebernahme.backfill_orders.importiert)} übernommen
                  {uebernahme.backfill_orders.fertig ? ' — abgeschlossen' : ' — läuft'}
                </span>
              )}
            </div>
          )}
        </Card>
      )}

      <Card
        title="Bestandsabgleich mit Shopify"
        actions={
          shopifyConfigured() ? (
            <ActionButton title="Startet den Bestandsabgleich und meldet geänderte Bestände an Shopify." className="small" action={pushInventarJetzt}>
              Bestand jetzt melden
            </ActionButton>
          ) : undefined
        }
      >
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="mono-label">Gekoppelte Varianten</div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{qty(inventar.gekoppelt)}</div>
          </div>
          <div>
            <div className="mono-label">Zuletzt gemeldet</div>
            <div className="mono small" style={{ paddingTop: 4 }}>
              {inventar.letzter_push ? dateTime(inventar.letzter_push) : 'noch nie'}
            </div>
          </div>
          <div>
            <div className="mono-label">Shopify-Standort</div>
            <div className="small" style={{ paddingTop: 4 }}>
              {inventar.standort ?? 'wird beim ersten Abgleich ermittelt'}
            </div>
          </div>
        </div>
        {abweichungen.length > 0 ? (
          <>
            <div className="notice warn" style={{ marginTop: 12 }}>
              Der Shop meldet für {plural(abweichungen.length, 'Variante', 'Varianten')} andere Mengen als das ERP —
              vermutlich Handkorrekturen im Shopify-Admin. Der nächste Abgleich überschreibt sie
              mit dem ERP-Stand.
            </div>
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th className="num">ERP</th>
                    <th className="num">Shop</th>
                    <th>Gemeldet vom Shop</th>
                  </tr>
                </thead>
                <tbody>
                  {abweichungen.map((a) => (
                    <tr key={a.variant_id}>
                      <td className="mono">
                        <Link href={`/produkte/variante/${a.variant_id}`}>{a.sku ?? a.variant_id}</Link>
                      </td>
                      <td className="num">{qty(a.erp_menge)}</td>
                      <td className="num">{qty(a.shop_menge)}</td>
                      <td className="mono small">{dateTime(a.shop_seen_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </>
        ) : (
          <div className="small muted" style={{ marginTop: 10 }}>
            Keine Abweichungen bekannt. Der Abgleich läuft viertelstündlich mit; der Webhook{' '}
            <code className="mono">inventory_levels/update</code> meldet Handänderungen im Shop.
          </div>
        )}
        <p className="small" style={{ margin: '12px 0 0' }}>
          <Link href="/integrationen/bestandsabgleich">Vollständige Liste: alle Shop-Varianten mit KRNL-Meldung und Shop-Stand</Link>
          {abweichungen.length >= 50 ? ' — oben stehen nur die ersten 50 Abweichungen.' : ''}
        </p>
      </Card>

      <Card title="Ausgehende Aufträge (Outbox)" tight>
        {jobs.length === 0 ? (
          <Empty>Keine Jobs.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Art</th>
                  <th>Status</th>
                  <th className="num">Versuche</th>
                  <th>Meldung</th>
                  <th>Nächster Lauf</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="mono small">{j.kind}</td>
                    <td>
                      {/* Übersprungene Jobs (Schreibschutz, fehlende Konfiguration) enden
                          als done — „erledigt" täuschte Vollzug vor (UX-Audit). */}
                      <QueueStatus
                        status={j.status === 'done' && j.last_result?.startsWith('Übersprungen') ? 'skipped' : j.status}
                        art="job"
                      />
                      {j.status === 'running' && j.started_at && (
                        <span className="muted small mono"> seit {dateTime(j.started_at)}</span>
                      )}
                    </td>
                    <td className="num">{j.attempts}</td>
                    <td className="small" style={{ maxWidth: 380 }}>
                      {j.last_error ? (
                        // Freitext bleibt Freitext — der Chip ist dem Statuswort vorbehalten.
                        <span style={{ color: 'var(--danger)' }}>{j.last_error}</span>
                      ) : (
                        j.last_result ?? '—'
                      )}
                    </td>
                    <td className="nowrap small mono">{dateTime(j.next_run_at)}</td>
                    <td className="num">
                      {j.status === 'failed' && (
                        <ActionButton title="Stellt den fehlgeschlagenen Job erneut in die Warteschlange." className="small" action={retry.bind(null, j.id)}>
                          Erneut
                        </ActionButton>
                      )}
                      {j.status === 'running' && (
                        <ActionButton title="Wertet den Lauf als abgebrochen und stellt den Job zurück in die Warteschlange."
                          className="small"
                          action={resetRunning.bind(null, j.id)}
                          confirm="Diesen Lauf als abgebrochen behandeln und den Job zurück in die Queue stellen?"
                        >
                          Zurücksetzen
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      <Card title="Eingehende Shopify-Webhooks" tight>
        {events.length === 0 ? (
          <Empty>Noch keine Webhooks empfangen.</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Empfangen</th>
                  <th>Ereignis</th>
                  <th>Shopify-Order</th>
                  <th>Status</th>
                  <th>Meldung</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td className="nowrap small mono">{dateTime(e.received_at)}</td>
                    <td className="mono small">{e.topic}</td>
                    <td className="mono small">
                      {e.order_id?.split('/').pop() ?? '—'}
                      {e.so_id && (
                        <>
                          {' → '}
                          <Link href={`/verkauf/${e.so_id}`}>{e.so_number}</Link>
                        </>
                      )}
                    </td>
                    <td>
                      <QueueStatus status={e.status} art="webhook" />
                    </td>
                    <td className="small" style={{ maxWidth: 420 }}>{e.error ?? '—'}</td>
                    <td className="num">
                      {(e.status === 'failed' || e.status === 'skipped') && (
                        <ActionButton title="Stellt den Webhook zur erneuten Verarbeitung ein." className="small" action={retryWebhook.bind(null, e.id)}>
                          Erneut
                        </ActionButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

    </>
  )
}
