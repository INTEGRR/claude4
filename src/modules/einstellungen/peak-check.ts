import { sql } from '@/db/client'
import { mitZeitlimit } from '@/modules/integrationen/wache'
import { standardSonden } from '@/modules/integrationen/wache-sonden'
import { WEBHOOK_TOPICS, fetchWebhooks, shopifyConfigured } from '@/modules/integrationen/shopify'
import { shopifyModus } from '@/modules/integrationen/shopify-modus'
import { madeToOrderEinstellung } from '@/modules/integrationen/made-to-order'
import { druckbrueckeKonfig } from '@/modules/versand/druckbruecke'
import { plural } from '@/modules/shared/format'
import type { CheckPunkt, CheckStatus, PeakCheck } from './peak-logik.ts'

/**
 * Vorab-Check des Peak-Modus (Entscheidungslog 2026-11-29): Vor dem
 * Einschalten wird einmal alles geprüft, woran der Shop-Weg hängt —
 * Datenbank, Shop-Verbindung und Schreibmodus, Webhooks, Eingang und
 * Warteschlange, der Zeitplaner, die Sperre und was Shop und KRNL gerade
 * über die Angebote sagen. Erst mit grünem Licht wird der Peak aktiv.
 *
 * „fehler" heißt: der Shop-Weg selbst ist gefährdet (rot, kein Start ohne
 * ausdrückliches „trotzdem"). „warnung" heißt: läuft, aber etwas daneben
 * stimmt nicht (gelb, Start erlaubt).
 */

const ZEITLIMIT_MS = 8000

/** Themen, ohne die keine Bestellung in Sekunden ankommt — fehlen sie, ist der Punkt rot. */
const PFLICHT_THEMEN = ['ORDERS_CREATE', 'ORDERS_UPDATED', 'ORDERS_CANCELLED']

type Ergebnis = { status: CheckStatus; text: string }

async function punkt(
  schluessel: string,
  name: string,
  beiAusfall: CheckStatus,
  pruefen: () => Promise<Ergebnis>,
): Promise<CheckPunkt> {
  try {
    return { schluessel, name, ...(await mitZeitlimit(pruefen(), ZEITLIMIT_MS)) }
  } catch (err) {
    return { schluessel, name, status: beiAusfall, text: err instanceof Error ? err.message : String(err) }
  }
}

const ok = (text: string): Ergebnis => ({ status: 'ok', text })
const warnung = (text: string): Ergebnis => ({ status: 'warnung', text })
const fehler = (text: string): Ergebnis => ({ status: 'fehler', text })

function vor(minuten: number | null): string {
  if (minuten === null) return 'noch nie'
  if (minuten < 1) return 'gerade eben'
  if (minuten < 90) return `vor ${Math.round(minuten)} min`
  return `vor ${Math.round(minuten / 60)} h`
}

/** Herzschlag des Zeitplaners: jede geplante Aufgabe meldet ihren Lauf (Cron-Route). */
export async function cronHerzschlag(task: string): Promise<void> {
  await sql`
    insert into shopify_sync_state (key, value) values (${`cron:${task}`}, jsonb_build_object('am', now()))
    on conflict (key) do update set value = excluded.value, updated_at = now()`
}

async function datenbank(): Promise<Ergebnis> {
  const beginn = Date.now()
  const [r] = await sql<{ max: number; jetzt: number; lang: number }[]>`
    select (select setting::int from pg_settings where name = 'max_connections') as max,
           (select count(*)::int from pg_stat_activity where datname = current_database()) as jetzt,
           (select count(*)::int from pg_stat_activity
             where datname = current_database() and state = 'active' and pid <> pg_backend_pid()
               and now() - query_start > interval '10 seconds') as lang`
  const ms = Date.now() - beginn
  const text = `antwortet in ${ms} ms, ${r.jetzt} von ${r.max} Verbindungen belegt`
  if (r.lang > 0) return warnung(`${text} — ${plural(r.lang, 'Abfrage läuft', 'Abfragen laufen')} seit über 10 Sekunden`)
  if (r.jetzt > r.max * 0.7) return warnung(`${text} — das ist viel`)
  if (ms > 1500) return warnung(`${text} — das ist langsam`)
  return ok(text)
}

async function shopVerbindung(): Promise<Ergebnis> {
  if (!shopifyConfigured()) return fehler('Shopify ist nicht angebunden')
  const sonde = standardSonden().find((s) => s.dienst === 'shopify')
  await sonde?.pruefen()
  return ok(process.env.SHOPIFY_FAKE === '1' ? 'Attrappe — erreichbar' : 'erreichbar, Zugang gültig')
}

async function schreibmodus(): Promise<Ergebnis> {
  const modus = await shopifyModus(sql)
  if (modus === 'schreiben') return ok('KRNL schreibt in den Shop')
  return fehler(
    modus === 'probe'
      ? 'Probelauf: KRNL meldet nichts an den Shop — eine Sperre käme dort nicht an'
      : 'Nur lesen: KRNL meldet nichts an den Shop — eine Sperre käme dort nicht an',
  )
}

async function webhooks(): Promise<Ergebnis> {
  if (!shopifyConfigured()) return fehler('Shopify ist nicht angebunden')
  if (process.env.SHOPIFY_FAKE === '1') return ok('Attrappe — keine Abos nötig')
  const abos = await fetchWebhooks()
  const hier = abos.filter((a) => (a.callbackUrl ?? '').replace(/\/$/, '').endsWith('/api/webhooks/shopify'))
  const da = new Set(hier.map((a) => a.topic))
  const fehlen = WEBHOOK_TOPICS.filter((t) => !da.has(t))
  if (fehlen.length === 0) return ok(`alle ${WEBHOOK_TOPICS.length} Abos zeigen auf KRNL`)
  const text = `es fehlen: ${fehlen.join(', ')} — unter Einstellungen → Anbindungen neu registrieren`
  return fehlen.some((t) => PFLICHT_THEMEN.includes(t)) ? fehler(text) : warnung(text)
}

async function eingang(): Promise<Ergebnis> {
  const [r] = await sql<{ liegt: number; gescheitert: number; letzter: number | null }[]>`
    select (select count(*)::int from shopify_webhook_events
             where status = 'pending' and received_at < now() - interval '2 minutes') as liegt,
           (select count(*)::int from shopify_webhook_events
             where status = 'failed' and received_at > now() - interval '1 hour') as gescheitert,
           (select extract(epoch from now() - max(received_at)) / 60 from shopify_webhook_events)::float as letzter`
  const letzter = `letzte Meldung des Shops ${vor(r.letzter)}`
  if (r.liegt > 0 || r.gescheitert > 0) {
    return warnung(`${plural(r.liegt, 'Meldung liegt', 'Meldungen liegen')} seit über 2 Minuten, ${r.gescheitert} in der letzten Stunde gescheitert — ${letzter}`)
  }
  return ok(`nichts offen — ${letzter}`)
}

async function warteschlange(): Promise<Ergebnis> {
  const [r] = await sql<{ liegt: number; haengt: number; gescheitert: number }[]>`
    select (select count(*)::int from integration_jobs
             where status = 'pending' and next_run_at < now() - interval '2 minutes') as liegt,
           (select count(*)::int from integration_jobs
             where status = 'running' and started_at < now() - interval '5 minutes') as haengt,
           (select count(*)::int from integration_jobs
             where status = 'failed' and kind like 'shopify_%' and updated_at > now() - interval '6 hours') as gescheitert`
  if (r.liegt > 0 || r.haengt > 0 || r.gescheitert > 0) {
    return warnung(
      `${plural(r.liegt, 'Aufgabe wartet', 'Aufgaben warten')} seit über 2 Minuten, ${r.haengt} hängen, ` +
        `${plural(r.gescheitert, 'Shop-Aufgabe', 'Shop-Aufgaben')} in den letzten 6 Stunden gescheitert`,
    )
  }
  return ok('leer, nichts gescheitert')
}

async function zeitplaner(): Promise<Ergebnis> {
  const zeilen = await sql<{ task: string; minuten: number }[]>`
    select substr(key, 6) as task, (extract(epoch from now() - updated_at) / 60)::float as minuten
    from shopify_sync_state where key in ('cron:jobs', 'cron:webhooks', 'cron:reconcile')`
  const alter = (task: string) => zeilen.find((z) => z.task === task)?.minuten ?? null
  const jobs = alter('jobs')
  const hooks = alter('webhooks')
  const abgleich = alter('reconcile')
  const text = `Aufgaben ${vor(jobs)}, Nachholer ${vor(hooks)}, Abgleich mit dem Shop ${vor(abgleich)}`
  if (jobs === null || hooks === null) return warnung(`noch kein Lauf gesehen — der erste kommt binnen einer Minute (${text})`)
  if (jobs > 3 || hooks > 3) return fehler(`der Minutentakt steht — ${text}`)
  if (abgleich !== null && abgleich > 20) return warnung(`der Viertelstunden-Abgleich ist überfällig — ${text}`)
  return ok(text)
}

async function bestandsabgleich(): Promise<Ergebnis> {
  const [r] = await sql<{ gemeldet: number | null; gelesen: number | null }[]>`
    select (select extract(epoch from now() - max(updated_at)) / 60 from integration_jobs
             where kind = 'shopify_inventory_push' and status = 'done')::float as gemeldet,
           (select extract(epoch from now() - max(shop_seen_at)) / 60 from shopify_inventory_state)::float as gelesen`
  const text = `zuletzt gemeldet ${vor(r.gemeldet)}, Shop-Stand gelesen ${vor(r.gelesen)}`
  if (r.gemeldet === null || r.gemeldet > 20 || r.gelesen === null || r.gelesen > 20) return warnung(`${text} — älter als 20 Minuten`)
  return ok(text)
}

async function sperre(): Promise<Ergebnis> {
  const mto = await madeToOrderEinstellung()
  const [r] = await sql<{ not_aus: boolean | null }[]>`
    select (value -> 'not_aus' ->> 'aktiv')::boolean as not_aus from settings where key = 'shopify'`
  if (r?.not_aus) return warnung('Not-Aus ist aktiv — alle Angebote stehen im Shop auf 0')
  return ok(
    mto.modus === 'fest'
      ? `feste Menge ${mto.deckel}: ein Angebot geht auf 0, sobald ein Teil nur noch für ${mto.puffer} Stück reicht`
      : `aufgeteilt: der Shop zählt selbst herunter, Puffer ${mto.puffer}`,
  )
}

async function abweichungen(): Promise<Ergebnis> {
  const { bestandsliste } = await import('@/modules/integrationen/bestandsliste')
  const { zeilen } = await bestandsliste()
  const nurShop = zeilen.filter((z) => z.einordnung === 'nur_shop')
  const nurKrnl = zeilen.filter((z) => z.einordnung === 'nur_krnl')
  if (nurShop.length > 0) {
    const bsp = nurShop.slice(0, 3).map((z) => z.sku ?? z.variante ?? z.produkt).join(', ')
    return fehler(`${plural(nurShop.length, 'Angebot ist', 'Angebote sind')} im Shop kaufbar, obwohl KRNL 0 meldet (${bsp}) — Bestandsabgleich ansehen`)
  }
  if (nurKrnl.length > 0) return warnung(`${plural(nurKrnl.length, 'Angebot steht', 'Angebote stehen')} im Shop auf ausverkauft, obwohl KRNL eine Menge meldet`)
  return ok(`${zeilen.length} Angebote: Shop und KRNL sind sich einig, was kaufbar ist`)
}

/** DHL, Druck und Telegram: die Sonden des Dienste-Wächters, einmal jetzt. */
async function dienst(schluessel: string, name: string, dienstName: 'dhl' | 'druckbruecke' | 'telegram', ohne: string): Promise<CheckPunkt> {
  return punkt(schluessel, name, 'warnung', async () => {
    const sonde = standardSonden().find((s) => s.dienst === dienstName)
    let konfiguriert = sonde?.konfiguriert ?? false
    if (dienstName === 'druckbruecke') {
      const druck = await druckbrueckeKonfig()
      konfiguriert = druck.modus === 'bruecke' && Boolean(druck.token)
    }
    if (!sonde || !konfiguriert) return dienstName === 'telegram' ? warnung(ohne) : ok(ohne)
    await sonde.pruefen()
    return ok('erreichbar')
  })
}

/** Der ganze Check — alle Punkte gleichzeitig, jeder mit eigenem Zeitlimit. */
export async function peakCheckAusfuehren(): Promise<PeakCheck> {
  const punkte = await Promise.all([
    punkt('datenbank', 'Datenbank', 'fehler', datenbank),
    punkt('shopify', 'Shopify-Verbindung', 'fehler', shopVerbindung),
    punkt('modus', 'Schreibmodus', 'fehler', schreibmodus),
    punkt('webhooks', 'Webhooks des Shops', 'fehler', webhooks),
    punkt('eingang', 'Eingang (Bestellungen)', 'warnung', eingang),
    punkt('warteschlange', 'Warteschlange', 'warnung', warteschlange),
    punkt('zeitplaner', 'Zeitplaner', 'warnung', zeitplaner),
    punkt('bestandsabgleich', 'Bestandsabgleich', 'warnung', bestandsabgleich),
    punkt('sperre', 'Sperre knapper Varianten', 'warnung', sperre),
    punkt('abweichungen', 'Shop und KRNL', 'warnung', abweichungen),
    dienst('dhl', 'DHL (Versandlabel)', 'dhl', 'nicht angebunden'),
    dienst('druck', 'Druck', 'druckbruecke', 'Druckbrücke nicht eingerichtet'),
    dienst('telegram', 'Telegram (Störungsmeldungen)', 'telegram', 'nicht eingerichtet — Störungen würden nicht gemeldet'),
  ])
  return { am: new Date().toISOString(), punkte }
}
