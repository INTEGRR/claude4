import { istSystemadmin } from '../../auth/permissions.ts'
import { randomBytes } from 'node:crypto'
import { sql, tx } from '@/db/client'
import { REGISTRY } from './index.ts'
import { JOB_KATALOG } from '../jobs-katalog.ts'
import { EREIGNISSE } from '../ereignisse.ts'
import { entwurfPruefen } from '../entwurf-pruefen.ts'
import type { AktionsErgebnis, AktionsKontext } from './typen.ts'
import { RechteFehler } from '../fehler.ts'
import { zweifaktorZuruecksetzen } from '../../auth/zweifaktor.ts'
import { einreihen, textTest } from '../../integrationen/benachrichtigungen.ts'
import { telegramChatsFinden, telegramConfigured } from '../../integrationen/telegram.ts'
import { money, plural } from '@/modules/shared/format'

/** Ausführung der Prozess-Verwaltungsaktionen. */

// --- Einrichtung (Onboarding) ----------------------------------------------

export async function firmaSpeichern(
  p: {
    name: string
    street: string
    house: string
    zip: string
    city: string
    country: string
    email: string
    phone: string
    eori?: string
    ust_id?: string
    registergericht?: string
    handelsregister?: string
    steuernummer?: string
    geschaeftsfuehrung?: string
    web?: string
    iban?: string
    bic?: string
    bank?: string
    versand_name?: string
    versand_street?: string
    versand_house?: string
    versand_zip?: string
    versand_city?: string
  },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  // Zusammenführen statt ersetzen: Formulare ohne EORI/USt-IdNr. (die
  // Einrichtung) lassen die gepflegten Werte stehen.
  await sql`update settings set value = coalesce(value, '{}'::jsonb) || ${sql.json(JSON.parse(JSON.stringify(p)))} where key = 'company'`
  return { text: `Firmendaten von „${p.name}" gespeichert.` }
}

export async function kiModelleSetzen(
  p: { auswertung: string; prozess: string; interview: string; datenfrage: string; uebersetzung?: string; einkauf?: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    insert into settings (key, value) values ('ki_modelle', ${sql.json(JSON.parse(JSON.stringify(p)))})
    on conflict (key) do update set value = excluded.value`
  return { text: 'KI-Modelle gespeichert — gilt ab der nächsten Anfrage.' }
}

/** Region der KI-Verarbeitung (2026-10-16): standard (Anthropic direkt) oder eu (Bedrock + OpenAI-EU). */
export async function kiRegionSetzen(p: { region: string }, _ctx: AktionsKontext): Promise<AktionsErgebnis> {
  await sql`
    insert into settings (key, value) values ('ki_region', ${sql.json({ region: p.region })})
    on conflict (key) do update set value = excluded.value`
  return {
    text:
      p.region === 'eu'
        ? 'KI-Region EU gespeichert — Claude läuft über Bedrock (EU-Profil), OpenAI über eu.api.openai.com. Gilt ab der nächsten Anfrage; der Dienste-Wächter prüft den Zugang beim nächsten Lauf.'
        : 'KI-Region Standard gespeichert — Anthropic-API direkt, OpenAI global. Gilt ab der nächsten Anfrage.',
  }
}

/**
 * KI-Ebene „Einkauf" (0109): Schalter und Monatsgrenze in Token. Der Agent
 * liest beides vor jedem Lauf (ki/einkauf-ki.ts) — aus heißt „übersprungen",
 * nie ein Fehler.
 */
export async function kiEinkaufSetzen(
  p: { aktiv: boolean; monats_tokens: number | null },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await einstellungMergen('ki_einkauf', { aktiv: p.aktiv, monats_tokens: p.monats_tokens })
  return {
    text: p.aktiv
      ? 'Einkaufs-Agent an — ab der nächsten eingehenden Mail entstehen Vorschläge und Entwürfe (gesendet wird nur nach Freigabe).'
      : 'Einkaufs-Agent aus — eingehende Mails werden nicht mehr gesichtet.',
  }
}

/**
 * Druckweg als Betreiber-Einstellung (kein Env-Deployment nötig): „pdf"
 * zum Testen im Browser, „bruecke" für den stillen Druck. Beim ersten
 * Umstellen auf die Brücke entsteht das Agent-Token automatisch; die
 * Agenten-Herzschläge im selben Settings-Schlüssel bleiben erhalten.
 */
export async function druckbrueckeSetzen(
  p: { modus: 'pdf' | 'bruecke'; token?: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [vorhanden] = await sql<{ token: string | null }[]>`
    select value ->> 'token' as token from settings where key = 'druckbruecke'`
  const token =
    p.token ??
    vorhanden?.token ??
    (p.modus === 'bruecke' ? randomBytes(24).toString('hex') : null)

  await sql`
    insert into settings (key, value)
    values ('druckbruecke', ${sql.json({ modus: p.modus, token })})
    on conflict (key) do update set value =
      settings.value || ${sql.json({ modus: p.modus, token })}::jsonb`

  return {
    text:
      p.modus === 'pdf'
        ? 'PDF-Modus aktiv — Labels und Fertigungszettel öffnen im Browser.'
        : 'Druckbrücke aktiv — Agenten mit dem Token aus der Karte starten (Anleitung: docs/module/versand.md).',
  }
}

/**
 * Lese-/Schreibmodus der Shopify-Anbindung. Gilt sofort an der Naht
 * shopifyGraphQL() — kein Redeploy, kein Neustart (shopify-modus.ts).
 */
export async function shopifyMtoSetzen(
  p: { modus: 'baubar' | 'fest'; puffer: number; deckel: number },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const mto = { modus: p.modus, puffer: p.puffer, deckel: p.deckel }
  await sql`
    insert into settings (key, value)
    values ('shopify', ${sql.json({ mto })})
    on conflict (key) do update set value = settings.value || ${sql.json({ mto })}::jsonb`
  // Gilt sofort: neu rechnen und melden (im Lesemodus übersprungen).
  await sql`select inventar_abgleich_anstossen()`
  return {
    text:
      p.modus === 'fest'
        ? `Made-to-Order: Shopify bekommt ${p.deckel}, solange mehr als ${p.puffer} baubar sind, sonst 0.`
        : `Made-to-Order: Shopify bekommt die baubare Menge − ${p.puffer}, höchstens ${p.deckel}.`,
  }
}

export async function shopifyModusSetzen(
  p: { modus: 'lesen' | 'probe' | 'schreiben' },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [vorher] = await sql<{ modus: string | null }[]>`
    select value ->> 'modus' as modus from settings where key = 'shopify'`
  await sql`
    insert into settings (key, value)
    values ('shopify', ${sql.json({ modus: p.modus })})
    on conflict (key) do update set value =
      settings.value || ${sql.json({ modus: p.modus })}::jsonb`

  // Buch (0136): Beim Scharfschalten weiß KRNL nicht, was der Shop gerade
  // zeigt — die erste Meldung setzt deshalb jedes Angebot einmal absolut,
  // erst danach laufen Buch und Differenzen.
  if (p.modus === 'schreiben' && vorher?.modus !== 'schreiben') {
    await sql`update shopify_inventory_state set pushed_qty = null, buch_ab = null where pushed_qty is not null or buch_ab is not null`
    await sql`update shopify_zweitangebote set pushed_qty = null, buch_ab = null where pushed_qty is not null or buch_ab is not null`
  }

  return {
    text:
      p.modus === 'lesen'
        ? 'Shopify nur lesend — Bestellungen und Produkte kommen herein, nichts geht hinaus.'
        : p.modus === 'probe'
          ? 'Shopify im Probelauf — KRNL arbeitet wie scharf, sendet aber nichts. Was an Shopify ginge, ' +
            'zeigt die Debug-Box unten rechts.'
          : 'Shopify schreibend — Fulfillments, Tracking, Bestände und Produkte werden ab jetzt ' +
          'zurückgemeldet. Bestand einmal per „Mit Shopify abgleichen" melden und Webhooks registrieren.',
  }
}

/** Merge in einen settings-Schlüssel — andere Schlüssel im Eintrag bleiben stehen. */
async function einstellungMergen(key: string, patch: Record<string, unknown>): Promise<void> {
  await sql`
    insert into settings (key, value) values (${key}, ${sql.json(patch as never)})
    on conflict (key) do update set value = settings.value || excluded.value`
}

export async function versandVorgabenSetzen(
  p: { print_format: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await einstellungMergen('dhl', { print_format: p.print_format })
  return { text: `Labelformat ${p.print_format} gespeichert — gilt ab dem nächsten Label.` }
}

export async function kommissionierenSetzen(
  p: { manuell_bestaetigen: boolean },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await einstellungMergen('kommissionieren', { manuell_bestaetigen: p.manuell_bestaetigen })
  return {
    text: p.manuell_bestaetigen
      ? 'Kommissionieren: Artikel lassen sich jetzt ohne Scan per Knopf bestätigen.'
      : 'Kommissionieren: wieder scannen — ohne Scan nur noch Artikel ohne SKU und Barcode.',
  }
}

/** Filterleiste (Entscheidungslog 2026-12-06): je Liste bewusst vom Betreiber eingeschaltet, Standard aus. */
export async function filterleisteSetzen(
  p: { versand?: boolean; kommissionieren?: boolean; fertigung?: boolean },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const namen = { versand: '/versand', kommissionieren: '/kommissionieren', fertigung: '/fertigung' } as const
  const neu: Record<string, boolean> = {}
  for (const k of Object.keys(namen) as (keyof typeof namen)[]) if (typeof p[k] === 'boolean') neu[k] = p[k] as boolean
  await einstellungMergen('filterleiste', neu)
  const teile = Object.entries(neu).map(([k, an]) => `${namen[k as keyof typeof namen]} ${an ? 'ein' : 'aus'}`)
  return {
    text: `Filterleiste: ${teile.join(', ')}${Object.values(neu).some(Boolean) ? ' — Ansichten, Suche und Filter je Feld.' : ' — wieder die bisherige Seite.'}`,
  }
}

export async function belegverhaltenSetzen(
  p: { sales_lock: boolean; purchase_lock: boolean },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await einstellungMergen('sales', { lock_confirmed: p.sales_lock })
  await einstellungMergen('purchase', { lock_confirmed: p.purchase_lock })
  return { text: 'Belegverhalten gespeichert — gilt ab der nächsten Bestätigung.' }
}

export async function rechnungenSetzen(
  p: {
    modus: 'aus' | 'test' | 'scharf'
    zahlungsziel_tage: number
    mahnfrist_tage: number
    kontenrahmen: 'SKR03' | 'SKR04'
    debitorenkonto: string
    erloeskonto_19: string
    erloeskonto_7: string
    erloeskonto_0: string
  },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  // Scharf erst ohne Probelauf: Testbelege und echte Belege dürfen sich nie mischen (0117).
  if (p.modus === 'scharf') {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from kundenrechnungen where probe`
    if (n > 0) {
      throw new Error(
        `Noch ${plural(n, 'Testbeleg', 'Testbelege')} aus dem Probelauf in der Datenbank — erst unter Verkauf → Rechnungen → Probelauf vergleichen und „Probelauf löschen", dann scharf schalten.`,
      )
    }
  }
  // `automatisch` bleibt als Spiegel für ältere Leser (0115), der Modus ist die Wahrheit.
  await einstellungMergen('rechnung', { ...p, automatisch: p.modus !== 'aus' })
  const lage =
    p.modus === 'scharf'
      ? 'scharf — echte Rechnungen RE-… mit jeder Lieferung'
      : p.modus === 'test'
        ? 'Probelauf — Testrechnungen PROBE-RE-… parallel zum Shop, zählen nirgends'
        : 'aus — Rechnung nur von Hand aus der Lieferung'
  return { text: `Kundenrechnungen: ${lage}, Zahlungsziel ${p.zahlungsziel_tage} Tage.` }
}

export async function nummernkreisSetzen(
  p: { code: string; naechste: number; prefix?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`select sequence_setzen(${p.code}, ${p.naechste}, ${p.prefix ?? null})`
  await sql`select log_event('settings', gen_random_uuid(), 'note',
    ${`Nummernkreis ${p.code}: nächste Nummer ${p.prefix ?? ''}${p.naechste}`}, ${ctx.actor})`
  return { text: `Nummernkreis ${p.code}: die nächste Nummer ist ${p.naechste}.` }
}

export async function freigabenSetzen(
  p: { einkauf_limit: number | null },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  if (p.einkauf_limit == null) {
    // Nur diesen Schlüssel entfernen — künftige Grenzen (z. B. Zahlungen)
    // im selben Eintrag bleiben stehen.
    await sql`
      insert into settings (key, value) values ('freigaben', '{}'::jsonb)
      on conflict (key) do update set value = settings.value - 'einkauf_limit'`
    return { text: 'Freigabepflicht abgeschaltet — Bestellungen brauchen keine Freigabe mehr.' }
  }
  await einstellungMergen('freigaben', { einkauf_limit: p.einkauf_limit })
  return {
    text: `Gespeichert: Bestellungen ab ${money(p.einkauf_limit)} netto brauchen eine Freigabe.`,
  }
}

export async function finanzParameterSetzen(
  p: Record<string, number>,
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await einstellungMergen('finanzen', p)
  return { text: 'Finanz-Stellschrauben gespeichert — die Prognose rechnet ab sofort damit.' }
}

/** Eindeutiger Name schon vergeben → Klartext statt Datenbankfehler. */
function istDoppelt(err: unknown): boolean {
  return (err as { code?: string })?.code === '23505'
}

export async function kategorieAnlegen(
  p: { name: string; parent_id?: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [row] = await sql<{ id: string; full_path: string }[]>`
    insert into product_categories (name, parent_id, full_path)
    values (${p.name}, ${p.parent_id ?? null}, '')
    returning id, full_path`
  return { text: `Kategorie „${row.full_path}" angelegt.`, recordId: row.id }
}

export async function steuerAnlegen(
  p: { name: string; amount: number; type_tax_use: string; price_include: boolean; description?: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into taxes (name, amount, type_tax_use, price_include, description)
      values (${p.name}, ${p.amount}, ${p.type_tax_use}, ${p.price_include}, ${p.description ?? null})
      returning id`
    return { text: `Steuer „${p.name}" (${p.amount} %) angelegt.`, recordId: row.id }
  } catch (err) {
    if (istDoppelt(err)) throw new Error(`Eine Steuer „${p.name}" gibt es schon`)
    throw err
  }
}

export async function zahlungsbedingungAnlegen(
  p: {
    name: string
    nb_days: number
    delay_type: string
    early_discount: boolean
    discount_percentage?: number
    discount_days?: number
  },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  try {
    const [row] = await sql<{ id: string }[]>`
      insert into payment_terms
        (name, nb_days, delay_type, early_discount, discount_percentage, discount_days)
      values (${p.name}, ${p.nb_days}, ${p.delay_type}, ${p.early_discount},
              ${p.early_discount ? (p.discount_percentage ?? null) : null},
              ${p.early_discount ? (p.discount_days ?? null) : null})
      returning id`
    return { text: `Zahlungsbedingung „${p.name}" angelegt.`, recordId: row.id }
  } catch (err) {
    if (istDoppelt(err)) throw new Error(`Eine Zahlungsbedingung „${p.name}" gibt es schon`)
    throw err
  }
}

export async function tagLoeschen(
  _p: Record<string, never>,
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [row] = await sql<{ name: string }[]>`delete from tags where id = ${ctx.recordId!} returning name`
  if (!row) throw new Error('Tag nicht gefunden')
  return { text: `Tag „${row.name}" gelöscht.` }
}

export async function demodatenEinspielenAktion(
  _p: Record<string, never>,
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  // Das Demodaten-Modul ist bewusst skriptfähig (kein server-only) und
  // wirft selbst, wenn schon Produkte existieren — Idempotenz-Wächter.
  const { demodatenEinspielen } = await import('@/modules/demo/daten')
  const zeilen = await demodatenEinspielen(sql)
  return {
    text: `Beispieldaten eingespielt (${zeilen.length} Bausteine) — Rundgang: docs/lokal-starten.md.`,
  }
}

export async function einrichtungAbschliessen(
  p: { modus: 'demo' | 'gefuehrt' },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    insert into settings (key, value)
    values ('einrichtung', ${sql.json({
      abgeschlossen: true,
      modus: p.modus,
      am: new Date().toISOString(),
      durch: ctx.actor,
    })})
    on conflict (key) do update set value = excluded.value`
  return { text: 'Einrichtung abgeschlossen — willkommen in KRNL.' }
}

export async function prozessschrittSchalten(
  p: { prozess_code: string; schritt_code: string; aktiv: boolean },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [schritt] = await sql<{ optional: boolean; name: string }[]>`
    select s.optional, s.name from prozess_schritte s
    where s.version_id = prozess_aktive_version(${p.prozess_code})
      and s.code = ${p.schritt_code}`
  if (!schritt) {
    throw new Error(
      `Schritt „${p.schritt_code}" existiert nicht in der aktiven Version von ${p.prozess_code}.`,
    )
  }
  if (!p.aktiv && !schritt.optional) {
    throw new Error('Nur optionale Schritte lassen sich abschalten.')
  }

  await sql`
    insert into prozess_overrides (prozess_code, schritt_code, aktiv, geaendert_von)
    values (${p.prozess_code}, ${p.schritt_code}, ${p.aktiv}, ${ctx.actor})
    on conflict (prozess_code, schritt_code)
    do update set aktiv = excluded.aktiv, geaendert_von = excluded.geaendert_von`

  return {
    text: `„${schritt.name}" ist jetzt ${p.aktiv ? 'aktiv' : 'abgeschaltet'}.`,
    recordId: p.prozess_code,
  }
}

export async function prozessSchalten(
  p: { prozess_code: string; aktiv: boolean },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  if (p.prozess_code === 'bug_ticket' && !p.aktiv) {
    throw new Error('Der Bug-Loop ist Infrastruktur und lässt sich nicht abschalten.')
  }
  // Konsistenz-Wächter: solange ein aktiver Elternprozess diesen Prozess als
  // Teilprozess einbindet, würde das Abschalten dessen Ablauf mitten
  // durchtrennen — der Elternschritt würde nie fertig.
  if (!p.aktiv) {
    const eltern = await sql<{ code: string; schritt: string }[]>`
      select e.code, s.code as schritt
      from prozesse e
      join prozess_schritte s on s.version_id = prozess_aktive_version(e.code)
      where e.aktiv and s.art = 'prozess' and s.teilprozess = ${p.prozess_code}
      order by e.code`
    if (eltern.length > 0) {
      throw new Error(
        `„${p.prozess_code}" ist Teilprozess von ` +
          eltern.map((e) => `${e.code} (Schritt „${e.schritt}")`).join(', ') +
          ' — erst den Elternprozess abschalten oder den Schritt aus dessen Version nehmen.',
      )
    }
  }
  const [prozess] = await sql<{ name: string }[]>`
    update prozesse set aktiv = ${p.aktiv}
    where code = ${p.prozess_code}
    returning name`
  if (!prozess) throw new Error(`Prozess „${p.prozess_code}" existiert nicht.`)

  // Einschalten zieht die eigenen Teilprozesse (transitiv) mit — ein aktiver
  // Prozess referenziert nie einen abgeschalteten.
  let mitgezogen: string[] = []
  if (p.aktiv) {
    mitgezogen = (
      await sql<{ code: string }[]>`
        with recursive kinder(code) as (
          select s.teilprozess from prozess_schritte s
          where s.version_id = prozess_aktive_version(${p.prozess_code})
            and s.art = 'prozess' and s.teilprozess is not null
          union
          select s2.teilprozess
          from kinder k
          join prozess_schritte s2 on s2.version_id = prozess_aktive_version(k.code)
          where s2.art = 'prozess' and s2.teilprozess is not null
        )
        update prozesse set aktiv = true
        where code in (select code from kinder) and not aktiv
        returning code`
    ).map((r) => r.code)
  }

  await sql`select log_event('prozess', gen_random_uuid(), 'state',
    ${`Prozess ${p.prozess_code} ${p.aktiv ? 'aktiviert' : 'abgeschaltet'}` +
      (mitgezogen.length > 0 ? ` (Teilprozesse mit: ${mitgezogen.join(', ')})` : '')}, ${ctx.actor})`
  return {
    text:
      `„${prozess.name}" ist jetzt ${p.aktiv ? 'aktiv' : 'abgeschaltet'}.` +
      (mitgezogen.length > 0
        ? ` Teilprozesse mit aktiviert: ${mitgezogen.join(', ')}.`
        : ''),
    recordId: p.prozess_code,
  }
}

export async function paketAktivieren(
  p: { paket_code: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [paket] = await sql<{ name: string; prozess_codes: string[] }[]>`
    select name, prozess_codes from prozess_pakete where code = ${p.paket_code}`
  if (!paket) throw new Error(`Paket „${p.paket_code}" existiert nicht.`)

  // Konsistenz-Wächter: Teilprozess-Kanten transitiv mitziehen — ein Paket,
  // das den Einkauf nennt, bekommt Wareneingang und Lieferantenrechnung
  // automatisch dazu, statt sie stumm abzuschalten.
  const geschlossen = (
    await sql<{ code: string }[]>`
      with recursive ziel(code) as (
        select unnest(${paket.prozess_codes}::text[])
        union
        select s.teilprozess
        from ziel z
        join prozess_schritte s on s.version_id = prozess_aktive_version(z.code)
        where s.art = 'prozess' and s.teilprozess is not null
      )
      select code from ziel`
  ).map((r) => r.code)
  const mitgezogen = geschlossen.filter((c) => !paket.prozess_codes.includes(c))

  // Pivot = Paketwechsel: exakt die Paket-Prozesse (plus Abhängigkeiten) an,
  // der Rest aus. bug_ticket ist Infrastruktur und bleibt in jedem
  // Geschäftsmodell an.
  await sql`
    update prozesse
    set aktiv = (code = any(${geschlossen}) or code = 'bug_ticket')`

  // Weicher Blick auf Querbezüge: nutzt ein aktiver Prozessschritt eine
  // Aktion aus einem Bereich ohne aktiven Prozess, laufen die dort erzeugten
  // Belege ohne Prozessbegleitung. Kein Fehler — aber es steht im Ergebnis.
  const schritte = await sql<{ prozess: string; schritt: string; aktion: string }[]>`
    select pr.code as prozess, s.code as schritt, s.aktion
    from prozesse pr
    join prozess_schritte s on s.version_id = prozess_aktive_version(pr.code)
    where pr.aktiv and s.aktion is not null`
  const aktiveBereiche = new Set(
    (await sql<{ bereich: string }[]>`
      select distinct bereich from prozesse where aktiv`).map((b) => b.bereich),
  )
  const querbezuege = schritte.filter((s) => {
    const eintrag = (REGISTRY as Record<string, { bereich?: string }>)[s.aktion]
    return eintrag?.bereich !== undefined && !aktiveBereiche.has(eintrag.bereich)
  })

  const aktive = await sql<{ code: string }[]>`
    select code from prozesse where aktiv order by code`
  await sql`select log_event('prozess', gen_random_uuid(), 'state',
    ${`Paket ${p.paket_code} aktiviert: ${aktive.map((a) => a.code).join(', ')}` +
      (mitgezogen.length > 0 ? ` (Teilprozesse mit: ${mitgezogen.join(', ')})` : '')}, ${ctx.actor})`
  return {
    text:
      `Paket „${paket.name}" aktiviert — aktive Prozesse: ${aktive
        .map((a) => a.code)
        .join(', ')}.` +
      (mitgezogen.length > 0
        ? ` Teilprozesse automatisch mit aktiviert: ${mitgezogen.join(', ')}.`
        : '') +
      (querbezuege.length > 0
        ? ` Hinweis: ${querbezuege
            .slice(0, 5)
            .map((q) => `${q.prozess}/${q.schritt} nutzt ${q.aktion}`)
            .join('; ')} — der Zielbereich hat keinen aktiven Prozess, Belege daraus laufen ohne Prozessbegleitung.`
        : ''),
    recordId: p.paket_code,
  }
}

// --- Prozessentwurf (KI entwirft, Mensch aktiviert) --------------------------

interface EntwurfSchritt {
  code: string
  name: string
  art: 'start' | 'aktion' | 'dienst' | 'ereignis' | 'prozess' | 'xor' | 'ende'
  aktion?: string
  job_kind?: string
  ereignis?: string
  teilprozess?: string
  teilprozess_link?: Record<string, unknown>
  zustand?: string
  rollen?: string[]
  befugnis?: string
  params?: Record<string, unknown>
  optional: boolean
}

/**
 * Ein eigenes Feld, das MIT dem Prozess entsteht — der zweite Teil eines
 * Ablaufs neben den Schritten. Ohne das hier bekäme ein Kunde, der seinen
 * Prozess aufnimmt, zwar Maske und Navigation geschenkt, müsste die Daten
 * darin aber von Hand nachtragen.
 */
export interface EntwurfFeld {
  name: string
  label: string
  typ: 'text' | 'nummer' | 'schalter' | 'auswahl' | 'datum'
  pflicht: boolean
  auswahl?: string[]
  schritte?: string[]
  in_liste: boolean
}

/**
 * Beleg-Aktionen mit fremdem Modell, die TROTZDEM in einem Schritt stehen
 * dürfen — geschlossene, begründete Liste (Muster UI_UMGEHUNGEN). Heute leer:
 * Der bekannte Weg über Belege hinweg ist der Teilprozess, nicht die
 * Fremdaktion.
 */
const FREMDMODELL_AUSNAHMEN = new Set<string>([])

export async function prozessEntwerfen(
  p: {
    code: string
    name: string
    beschreibung?: string
    bereich: string
    modell?: string
    schritte: EntwurfSchritt[]
    uebergaenge: { von: string; nach: string; bedingung?: unknown; beschriftung?: string }[]
    felder?: EntwurfFeld[]
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  // Struktur früh und verständlich prüfen — MIT den Regeln, an denen die
  // Aktivierung später scheitern würde (BUG/00015: die KI baute einen
  // XOR-Schritt mit zwei bedingungslosen Kanten; der Entwurf entstand
  // klaglos und ließ sich danach nie aktivieren). Ein Entwurf, der nicht
  // aktivierbar ist, ist kein Entwurf — er ist eine Falle. Dieselben Regeln
  // stehen hart in prozess_version_aktivieren; hier sagen sie es dem
  // Entwerfenden (auch der KI, die daraufhin nachbessern kann).
  const starts = p.schritte.filter((s) => s.art === 'start').length
  if (starts !== 1) {
    throw new Error(`Ein Prozess braucht genau einen Startschritt (der Entwurf hat ${starts}).`)
  }
  if (!p.schritte.some((s) => s.art === 'ende')) {
    throw new Error('Ein Prozess braucht mindestens einen Endschritt.')
  }
  const codes = new Set(p.schritte.map((s) => s.code))
  if (codes.size !== p.schritte.length) {
    throw new Error('Schritt-Codes müssen eindeutig sein.')
  }
  // Effektives Modell: bei bestehenden Prozessen zählt der Bestand — das
  // Feld modell wird beim Umbau meist weggelassen (und darf ohnehin nicht
  // wechseln, siehe unten).
  const [bestand] = await sql<{ modell: string | null }[]>`
    select modell from prozesse where code = ${p.code}`
  const effektivesModell = bestand ? bestand.modell : (p.modell ?? null)
  for (const s of p.schritte) {
    if (s.art === 'aktion' && !s.aktion) {
      throw new Error(`Schritt „${s.code}": art=aktion braucht eine registrierte Aktion.`)
    }
    if (s.aktion && !(s.aktion in REGISTRY)) {
      throw new Error(
        `Schritt „${s.code}": unbekannte Aktion „${s.aktion}" — der Katalog steht auf /prozesse.`,
      )
    }
    if (s.art === 'dienst' && !s.job_kind) {
      throw new Error(`Schritt „${s.code}": art=dienst braucht einen job_kind aus dem Katalog.`)
    }
    if (s.job_kind && !(s.job_kind in JOB_KATALOG)) {
      throw new Error(
        `Schritt „${s.code}": unbekannter Job „${s.job_kind}" — der Katalog steht auf /prozesse (Dienste).`,
      )
    }
    if (s.art === 'ereignis' && !s.ereignis) {
      throw new Error(`Schritt „${s.code}": art=ereignis braucht ein Topic aus dem Katalog.`)
    }
    if (s.ereignis && !(s.ereignis in EREIGNISSE)) {
      throw new Error(
        `Schritt „${s.code}": unbekanntes Ereignis „${s.ereignis}" — der Katalog steht auf /prozesse (Ereignisse).`,
      )
    }
    // Zustandsführende Vorgangs-Aktionen brauchen einen zustand. Ohne ihn
    // landet der Beleg außerhalb des Diagramms (Notnagel 'neu' beim Anlegen,
    // ein unbekannter state beim Weiterschalten) — das Panel kann den
    // Vorgang dann nicht verorten, und die Traversierung läuft nie über
    // Aktionsknoten hinweg: der Schritt wäre eine Sackgasse. Genau so ist
    // der erste Kundenprozess entstanden. kopf_aendern ist bewusst außen
    // vor: es pflegt Daten und bewegt nichts.
    const ZUSTANDSFUEHREND = ['vorgang.anlegen', 'vorgang.status_setzen', 'vorgang.auftrag_anlegen']
    if (s.aktion && ZUSTANDSFUEHREND.includes(s.aktion) && !s.zustand) {
      throw new Error(
        `Schritt „${s.code}": ${s.aktion} braucht einen zustand — er verortet den ` +
          'Vorgang auf dem Diagramm (und muss zu params.state passen, falls gesetzt).',
      )
    }
    const paramsState = (s.params as { state?: unknown } | undefined)?.state
    if (s.zustand && typeof paramsState === 'string' && paramsState !== s.zustand) {
      throw new Error(
        `Schritt „${s.code}": zustand „${s.zustand}" und params.state „${paramsState}" ` +
          'widersprechen sich — beide müssen denselben Wert tragen.',
      )
    }
    // Fremde Beleg-Aktionen gehören in einen Teilprozess, nicht in einen
    // Schritt: die Oberfläche sendet auf einer Belegseite IMMER die ID des
    // eigenen Belegs — eine Aktion mit anderem Modell bekäme die falsche ID
    // und scheiterte erst zur Laufzeit am Torwächter (Modellprüfung 0072).
    if (s.art === 'aktion' && s.aktion) {
      const eintrag = REGISTRY[s.aktion as keyof typeof REGISTRY] as
        | { bindung?: string; modell?: string }
        | undefined
      if (
        eintrag?.bindung === 'beleg' &&
        eintrag.modell &&
        eintrag.modell !== effektivesModell &&
        !FREMDMODELL_AUSNAHMEN.has(s.aktion)
      ) {
        throw new Error(
          `Schritt „${s.code}": „${s.aktion}" arbeitet auf ${eintrag.modell}, der Prozess ` +
            `auf ${effektivesModell ?? 'keinem Beleg (beleglos)'} — fremde Belegaktionen ` +
            "gehören in einen Teilprozess (art 'prozess'), nicht in einen Aktionsschritt.",
        )
      }
    }
    if (s.art === 'prozess') {
      if (!s.teilprozess) {
        throw new Error(`Schritt „${s.code}": art=prozess braucht einen teilprozess (Kindprozess-Code).`)
      }
      if (s.teilprozess === p.code) {
        throw new Error(`Schritt „${s.code}": ein Prozess kann nicht sein eigener Teilprozess sein.`)
      }
    }
  }
  // Teilprozess-Verweise gegen die Datenbank prüfen — verständlich hier,
  // hart noch einmal in prozess_version_aktivieren (0072). Der TS-Spiegel
  // existiert, damit die KI den Fehler schon in der Entwurfsrunde bekommt
  // und nachbessern kann, statt dass die Aktivierung Tage später scheitert.
  for (const s of p.schritte) {
    if (s.art !== 'prozess' || !s.teilprozess) continue
    const [kind] = await sql<{ code: string; modell: string | null }[]>`
      select code, modell from prozesse where code = ${s.teilprozess}`
    if (!kind) {
      throw new Error(
        `Schritt „${s.code}": Teilprozess „${s.teilprozess}" existiert nicht — die Liste steht auf /prozesse.`,
      )
    }
    // Verkettbarkeit: teilprozess_stand findet Kindbelege über origin-Spalten
    // oder die teilprozess_link-Spalte — fehlt beides, wartet der Schritt für
    // immer. Die Fehlermeldung benennt, was einem Beleg zur Verkettbarkeit
    // fehlt: so erklärt das System die Regel selbst.
    if (!effektivesModell) {
      throw new Error(
        `Schritt „${s.code}": der Prozess ist beleglos — ohne Elternbeleg kann kein ` +
          'Kindbeleg an ihm hängen (Teilprozesse brauchen ein modell).',
      )
    }
    if (!kind.modell) {
      throw new Error(
        `Schritt „${s.code}": „${s.teilprozess}" ist beleglos — ein Teilprozess braucht ` +
          'einen Beleg, der am Elternbeleg hängen kann.',
      )
    }
    const linkSpalte = (s.teilprozess_link as { spalte?: unknown } | undefined)?.spalte
    const [verkettbar] = await sql<{ ok: boolean }[]>`
      select case
        when ${typeof linkSpalte === 'string' ? linkSpalte : null}::text is not null then exists (
          select 1 from pg_attribute
          where attrelid = to_regclass((select tabelle from prozess_modelle where modell = ${kind.modell}))
            and attname = ${typeof linkSpalte === 'string' ? linkSpalte : null} and not attisdropped)
        else exists (
          select 1 from pg_attribute
          where attrelid = to_regclass((select tabelle from prozess_modelle where modell = ${kind.modell}))
            and attname = 'origin_model' and not attisdropped)
      end as ok`
    if (!verkettbar?.ok) {
      throw new Error(
        typeof linkSpalte === 'string'
          ? `Schritt „${s.code}": die Tabelle des Belegs „${kind.modell}" hat keine Spalte „${linkSpalte}" (teilprozess_link).`
          : `Schritt „${s.code}": Belege „${s.teilprozess}" (${kind.modell}) können nicht am ` +
              'Elternbeleg hängen — der Tabelle fehlen origin_model/origin_id, und ein ' +
              'teilprozess_link {"spalte": …} ist nicht gesetzt.',
      )
    }
  }
  for (const u of p.uebergaenge) {
    if (!codes.has(u.von) || !codes.has(u.nach)) {
      throw new Error(`Übergang ${u.von} → ${u.nach}: beide Enden müssen Schritt-Codes sein.`)
    }
  }

  // Felder gegen die Schritte prüfen — ein Feld, das auf einen Schritt zeigt,
  // den es nicht gibt, wäre in keiner Maske sichtbar und würde stumm fehlen.
  const feldNamen = new Set<string>()
  for (const f of p.felder ?? []) {
    if (feldNamen.has(f.name)) {
      throw new Error(`Feld „${f.name}" ist doppelt — Feldnamen müssen eindeutig sein.`)
    }
    feldNamen.add(f.name)
    if (f.typ === 'auswahl' && !f.auswahl?.length) {
      throw new Error(`Feld „${f.name}": typ=auswahl braucht die Werte in auswahl[].`)
    }
    for (const s of f.schritte ?? []) {
      if (!codes.has(s)) {
        throw new Error(
          `Feld „${f.name}": Schritt „${s}" gibt es nicht — schritte[] nennt Schritt-Codes ` +
            'dieses Entwurfs (leer lassen = in jedem Schritt sichtbar).',
        )
      }
    }
  }

  // Dieselben Strukturregeln, die prozess_version_aktivieren hart prüft —
  // hier schon beim Entwurf (entwurf-pruefen.ts, pur und einzeln getestet).
  const strukturfehler = entwurfPruefen(
    p.schritte.map((s) => ({ code: s.code, art: s.art })),
    p.uebergaenge.map((u) => ({ von: u.von, nach: u.nach, bedingung: u.bedingung })),
  )
  if (strukturfehler) throw new Error(strukturfehler)

  const version = await tx(async (t) => {
    const [vorhanden] = await t<{ id: string; modell: string | null }[]>`
      select id, modell from prozesse where code = ${p.code}`
    let prozessId: string
    let modell: string | null = p.modell ?? null
    if (vorhanden) {
      // Umbau eines bestehenden Prozesses (beliebiges Modell): die neue
      // Version erbt den Beleg — ein angegebenes modell muss dazu passen.
      if (p.modell !== undefined && (vorhanden.modell ?? null) !== p.modell) {
        throw new Error(
          `Prozess „${p.code}" existiert mit anderem Beleg (${vorhanden.modell ?? 'beleglos'}) — ` +
            'ein Entwurf kann das Modell nicht wechseln (Feld modell weglassen).',
        )
      }
      prozessId = vorhanden.id
      modell = vorhanden.modell
    } else {
      // Neue Prozesse: nur Laufzeit-Belege (vorgang) oder beleglos — an
      // Fachtabellen gebundene Prozesse entstehen nicht per Entwurf.
      if (p.modell && p.modell !== 'vorgang') {
        throw new Error(
          `Neue Prozesse entstehen nur mit modell 'vorgang' oder ohne Modell — ` +
            `„${p.modell}" ist eine Fachtabelle.`,
        )
      }
      // Neue Prozesse entstehen INAKTIV — sichtbar werden sie erst, wenn ein
      // Mensch eine Version aktiviert (das setzt auch prozesse.aktiv).
      const [neu] = await t<{ id: string }[]>`
        insert into prozesse (code, name, beschreibung, bereich, modell, aktiv)
        values (${p.code}, ${p.name}, ${p.beschreibung ?? null}, ${p.bereich},
                ${p.modell ?? null}, false)
        returning id`
      prozessId = neu.id
    }

    const [{ nr }] = await t<{ nr: number }[]>`
      select coalesce(max(version), 0) + 1 as nr
      from prozess_versionen where prozess_id = ${prozessId}`
    const [v] = await t<{ id: string }[]>`
      insert into prozess_versionen (prozess_id, version, status, created_by)
      values (${prozessId}, ${nr}, 'entwurf', ${ctx.actor})
      returning id`

    // jsonb-Werte gehen über t.json(), NICHT über JSON.stringify(…)::jsonb.
    // Der Treiber verpackt einen String noch einmal als JSON — gespeichert
    // wird dann ein JSON-STRING statt eines Objekts ("{\"a\":1}" statt
    // {"a":1}). Das ist unsichtbar, bis jemand das Feld benutzt: die
    // Vorgangsmaske prüfte `'partner_id' in params` und bekam einen
    // TypeError (die Detailseite lief auf einen Fehler), und
    // bedingung_pruefen sah einen String statt einer Bedingung — die
    // XOR-Zweige aller KI-entworfenen Prozesse griffen also nie.
    for (const [i, s] of p.schritte.entries()) {
      await t`
        insert into prozess_schritte (version_id, code, name, art, sequence, aktion,
                                      job_kind, ereignis, teilprozess, teilprozess_link,
                                      zustand, rollen, befugnis, params, optional)
        values (${v.id}, ${s.code}, ${s.name}, ${s.art}, ${i * 10}, ${s.aktion ?? null},
                ${s.job_kind ?? null}, ${s.ereignis ?? null},
                ${s.teilprozess ?? null},
                ${s.teilprozess_link ? t.json(s.teilprozess_link as never) : null},
                ${s.zustand ?? null}, ${s.rollen ?? null}, ${s.befugnis ?? null},
                ${t.json((s.params ?? {}) as never)}, ${s.optional})`
    }
    for (const [i, u] of p.uebergaenge.entries()) {
      await t`
        insert into prozess_uebergaenge (version_id, von_code, nach_code, sequence,
                                         bedingung, beschriftung)
        values (${v.id}, ${u.von}, ${u.nach}, ${(i + 1) * 10},
                ${u.bedingung == null ? null : t.json(u.bedingung as never)},
                ${u.beschriftung ?? null})`
    }

    // Die Felder des Prozesses (Migration 0071). Sie hängen am PROZESS, nicht
    // an der Version: die erfassten Werte stehen im zusatz-jsonb der Belege
    // und überleben jeden Versionswechsel. Deshalb wird hier auch nur
    // ergänzt/aktualisiert — ein Feld, das die neue Version nicht mehr nennt,
    // bleibt stehen (sonst verlöre die Liste rückwirkend ihre Spalten).
    // Aufräumen ist ein bewusster eigener Schritt: einstellungen.feld_loeschen.
    if (p.felder?.length) {
      if (!modell) {
        throw new Error(
          'Eigene Felder brauchen einen Beleg — ein belegloser Assistent hat nichts, ' +
            "worin sie stehen könnten (modell 'vorgang' setzen oder felder weglassen).",
        )
      }
      for (const [i, f] of p.felder.entries()) {
        await t`
          insert into feld_definitionen
            (modell, prozess_code, name, label, typ, pflicht, auswahl, schritte,
             sichtbar_in, sequence)
          values (${modell}, ${p.code}, ${f.name}, ${f.label}, ${f.typ}, ${f.pflicht},
                  ${f.auswahl?.length ? f.auswahl : null},
                  ${f.schritte?.length ? f.schritte : null},
                  ${f.in_liste ? ['formular', 'liste'] : ['formular']}, ${(i + 1) * 10})
          on conflict (modell, (coalesce(prozess_code, '')), name) do update
            set label = excluded.label, typ = excluded.typ, pflicht = excluded.pflicht,
                auswahl = excluded.auswahl, schritte = excluded.schritte,
                sichtbar_in = excluded.sichtbar_in, sequence = excluded.sequence`
      }
    }
    return nr
  })

  const felderText = p.felder?.length ? `, ${p.felder.length} Felder` : ''
  await sql`select log_event('prozess', gen_random_uuid(), 'state',
    ${`Prozessentwurf ${p.code} v${version} (${p.schritte.length} Schritte${felderText})`}, ${ctx.actor})`
  return {
    text:
      `Entwurf gespeichert: ${p.code} Version ${version}${felderText} — Diagramm prüfen ` +
      'und dann bewusst aktivieren.',
    recordId: p.code,
    link: `/prozesse/${p.code}?version=${version}`,
  }
}

export async function prozessversionAktivieren(
  p: { prozess_code: string; version: number },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [v] = await sql<{ id: string; status: string }[]>`
    select v.id, v.status
    from prozess_versionen v
    join prozesse p on p.id = v.prozess_id
    where p.code = ${p.prozess_code} and v.version = ${p.version}`
  if (!v) throw new Error(`Version ${p.version} von „${p.prozess_code}" existiert nicht.`)
  if (v.status === 'aktiv') throw new Error('Diese Version ist bereits aktiv.')

  // Die DB-Funktion validiert (Start/Ende, erreichbar, azyklisch, XOR,
  // eindeutige Zustände) und archiviert die bisher aktive Version.
  await sql`select prozess_version_aktivieren(${v.id})`
  await sql`update prozesse set aktiv = true where code = ${p.prozess_code}`
  await sql`select log_event('prozess', gen_random_uuid(), 'state',
    ${`Prozessversion aktiviert: ${p.prozess_code} v${p.version}`}, ${ctx.actor})`
  return {
    text: `„${p.prozess_code}" läuft jetzt mit Version ${p.version}.`,
    recordId: p.prozess_code,
  }
}

// --- Eigene Felder (Chamäleon) -----------------------------------------------

export async function feldAnlegen(
  p: {
    modell: string
    name: string
    label: string
    typ: string
    pflicht: boolean
    auswahl?: string[]
    prozess_code?: string
    schritte?: string[]
    in_liste?: boolean
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  // Der Regelweg ist der Prozessentwurf (felder[] in prozess_entwerfen) — das
  // hier ist der Nachtrag von Hand, für ein einzelnes Feld oder für Felder am
  // ganzen Modell (prozess_code leer, z. B. ein Feld an ALLEN Kontakten).
  await sql`
    insert into feld_definitionen
      (modell, prozess_code, name, label, typ, pflicht, auswahl, schritte, sichtbar_in)
    values (${p.modell}, ${p.prozess_code ?? null}, ${p.name}, ${p.label}, ${p.typ},
            ${p.pflicht}, ${p.auswahl?.length ? p.auswahl : null},
            ${p.schritte?.length ? p.schritte : null},
            ${p.in_liste ? ['formular', 'liste'] : ['formular']})
    on conflict (modell, (coalesce(prozess_code, '')), name) do update
      set label = excluded.label, typ = excluded.typ, pflicht = excluded.pflicht,
          auswahl = excluded.auswahl, schritte = excluded.schritte,
          sichtbar_in = excluded.sichtbar_in`
  const wo = p.prozess_code ? `${p.prozess_code}.${p.name}` : `${p.modell}.${p.name}`
  await sql`select log_event('feld_definition', gen_random_uuid(), 'state',
    ${`Eigenes Feld: ${wo} (${p.typ})`}, ${ctx.actor})`
  return { text: `Feld ${wo} angelegt.` }
}

export async function feldLoeschen(p: {
  modell: string
  name: string
  prozess_code?: string
}): Promise<AktionsErgebnis> {
  await sql`
    delete from feld_definitionen
    where modell = ${p.modell} and name = ${p.name}
      and coalesce(prozess_code, '') = ${p.prozess_code ?? ''}`
  const wo = p.prozess_code ? `${p.prozess_code}.${p.name}` : `${p.modell}.${p.name}`
  return { text: `Feld ${wo} entfernt — erfasste Werte bleiben im zusatz stehen.` }
}

// --- Benutzerverwaltung ------------------------------------------------------

/** Wirft, wenn nach der Änderung kein aktiver Administrator übrig bliebe. */
/** Rollen, die ihre Bereiche kraft Rolle haben (Zusatzrollen entfallen). */
const ADMIN_ROLLEN = ['admin', 'verwaltung']

async function guardLetzterAdmin(userId: string): Promise<void> {
  // Nur wer selbst aktiver Administrator ist, kann „der letzte" sein.
  const [ziel] = await sql<{ admin: boolean }[]>`
    select role = 'admin' and active as admin from users where id = ${userId}`
  if (!ziel?.admin) return
  const [row] = await sql<{ count: number }[]>`
    select count(*)::int as count from users
    where role = 'admin' and active and id <> ${userId}`
  if (Number(row.count) === 0) {
    throw new Error('Der letzte aktive Administrator kann nicht entfernt werden')
  }
}

/**
 * Systemadministratoren verwaltet nur ein Systemadministrator (Entscheidungslog
 * 2026-12-01): der Administrator ohne System kann ein solches Konto weder
 * ändern noch die Rolle vergeben — sonst gäbe er sich die Systemrechte selbst.
 */
async function guardSystemadmin(ctx: AktionsKontext, zielUserId: string | null, neueRolle?: string): Promise<void> {
  if (istSystemadmin(ctx.rollen ?? ctx.role)) return
  if (neueRolle === 'admin') {
    throw new RechteFehler('Die Rolle Systemadministrator vergibt nur ein Systemadministrator')
  }
  if (!zielUserId) return
  const [ziel] = await sql<{ admin: boolean }[]>`select role = 'admin' as admin from users where id = ${zielUserId}`
  if (ziel?.admin) throw new RechteFehler('Das Konto eines Systemadministrators ändert nur ein Systemadministrator')
}

/**
 * hashPassword kommt aus dem Auth-Modul, das next/headers zieht — deshalb
 * dynamisch importiert: der Katalog bleibt unter blankem Node ladbar, nur
 * die tatsächliche Ausführung braucht die Next-Umgebung.
 */
async function passwortHashen(password: string): Promise<string> {
  const { hashPassword } = await import('@/modules/auth')
  return hashPassword(password)
}

export async function benutzerAnlegen(
  p: { email?: string; benutzername?: string; name: string; password: string; role: string; zusatz_rollen: string[] },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const kennung = p.email ?? p.benutzername!
  // Beide Kennungen teilen sich einen Namensraum: niemand darf sich mit dem
  // Benutzernamen eines anderen als E-Mail (oder umgekehrt) anmelden können.
  const [belegt] = await sql<{ id: string }[]>`
    select id from users
    where lower(email) in (lower(${p.email ?? ''}), lower(${p.benutzername ?? ''}))
       or lower(benutzername) in (lower(${p.email ?? ''}), lower(${p.benutzername ?? ''}))`
  if (belegt) throw new Error(`${kennung} ist bereits vergeben`)
  await guardSystemadmin(ctx, null, p.role)
  // Beide Administratoren haben ihre Bereiche kraft Rolle — Zusatzrollen wären Deko.
  const zusatz = ADMIN_ROLLEN.includes(p.role) ? [] : [...new Set(p.zusatz_rollen.filter((r) => r !== p.role))]
  const [row] = await sql<{ id: string }[]>`
    insert into users (email, benutzername, name, password_hash, role, zusatz_rollen)
    values (${p.email ?? null}, ${p.benutzername ?? null}, ${p.name}, ${await passwortHashen(p.password)},
            ${p.role}, ${zusatz}::user_role[])
    returning id`

  await sql`select log_event('user', ${row.id}, 'state',
    ${'Benutzer angelegt (' + [p.role, ...zusatz].join(' + ') + ')'}, ${ctx.actor})`
  return { text: `Benutzer ${kennung} angelegt.`, recordId: row.id }
}

export async function benutzerRolle(
  p: { role: string; zusatz_rollen?: string[] },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const userId = ctx.recordId!
  await guardSystemadmin(ctx, userId, p.role)
  if (p.role !== 'admin') await guardLetzterAdmin(userId)

  // Beide Administratoren haben ihre Bereiche kraft Rolle — Zusatzrollen wären Deko.
  const zusatz = ADMIN_ROLLEN.includes(p.role) ? [] : p.zusatz_rollen && [...new Set(p.zusatz_rollen.filter((r) => r !== p.role))]
  await sql`update users set role = ${p.role},
                   zusatz_rollen = coalesce(${zusatz ?? null}::user_role[], array_remove(zusatz_rollen, ${p.role}::user_role))
            where id = ${userId}`
  const [neu] = await sql<{ rollen: string[] }[]>`
    select array_prepend(role::text, zusatz_rollen::text[]) as rollen from users where id = ${userId}`
  await sql`select log_event('user', ${userId}, 'state',
    ${'Rollen: ' + neu.rollen.join(' + ')}, ${ctx.actor})`
  return { text: `Rollen gespeichert: ${neu.rollen.join(' + ')}.`, recordId: userId }
}

export async function benutzerAktiv(
  p: { active: boolean },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const userId = ctx.recordId!
  await guardSystemadmin(ctx, userId)
  if (!p.active) {
    await guardLetzterAdmin(userId)
    // Laufende Sitzungen des deaktivierten Kontos sofort beenden.
    await sql`delete from sessions where user_id = ${userId}`
  }
  await sql`update users set active = ${p.active} where id = ${userId}`
  await sql`select log_event('user', ${userId}, 'state',
    ${p.active ? 'Benutzer aktiviert' : 'Benutzer deaktiviert'}, ${ctx.actor})`
  return { recordId: userId }
}

/**
 * Konto endgültig löschen (2026-10-01): alle Verweise auf users sind
 * „set null" (Zuständigkeiten) oder „cascade" (Sitzungen, 2FA, Geräte,
 * Nutzungszähler, Sprachprotokolle) — Belege bleiben, der Verlauf
 * (audit_log, Name als Text) auch.
 */
export async function benutzerLoeschen(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  const userId = ctx.recordId!
  if (ctx.userId && ctx.userId === userId) throw new Error('Das eigene Konto kann nicht gelöscht werden')
  await guardSystemadmin(ctx, userId)
  await guardLetzterAdmin(userId)
  const [konto] = await sql<{ kennung: string; name: string }[]>`
    select coalesce(email, benutzername) as kennung, name from users where id = ${userId}`
  if (!konto) throw new Error('Konto nicht gefunden')
  await sql`select log_event('user', ${userId}, 'state',
    ${`Benutzer gelöscht: ${konto.name} (${konto.kennung})`}, ${ctx.actor})`
  await sql`delete from users where id = ${userId}`
  return { text: `Konto ${konto.kennung} gelöscht.` }
}

export async function benutzerBefugnisse(
  p: { befugnisse: string[] },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const userId = ctx.recordId!
  await guardSystemadmin(ctx, userId)
  await sql`update users set befugnisse = ${p.befugnisse} where id = ${userId}`
  await sql`select log_event('user', ${userId}, 'state',
    ${p.befugnisse.length > 0
      ? 'Befugnisse gesetzt: ' + p.befugnisse.join(', ')
      : 'Alle Befugnisse entzogen'}, ${ctx.actor})`
  return { recordId: userId }
}

export async function benutzerPasswort(
  p: { password: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const userId = ctx.recordId!
  await guardSystemadmin(ctx, userId)
  await sql`update users set password_hash = ${await passwortHashen(p.password)}
            where id = ${userId}`
  await sql`delete from sessions where user_id = ${userId}`
  await sql`select log_event('user', ${userId}, 'state', 'Passwort zurückgesetzt', ${ctx.actor})`
  return { recordId: userId }
}

export async function benutzerZweifaktorZuruecksetzen(
  _p: Record<string, never>,
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const userId = ctx.recordId!
  await guardSystemadmin(ctx, userId)
  const [row] = await sql<{ name: string; aktiv: boolean }[]>`
    select name, totp_aktiviert_at is not null as aktiv from users where id = ${userId}`
  if (!row) throw new Error('Benutzer nicht gefunden')
  await zweifaktorZuruecksetzen(sql, userId)
  await sql`select log_event('user', ${userId}, 'state',
    ${row.aktiv
      ? 'Zweiter Faktor zurückgesetzt — Geheimnis, Backup-Codes, vertraute Geräte und Sitzungen entfernt'
      : 'Zweiter Faktor zurückgesetzt (war nicht eingerichtet) — Sitzungen und Geräte entfernt'},
    ${ctx.actor})`
  return {
    text: `Zweiter Faktor von ${row.name} zurückgesetzt — der nächste Login richtet neu ein.`,
    recordId: userId,
  }
}

export async function benachrichtigungenSetzen(
  p: { logins: boolean; fehlversuche: boolean; jobs: boolean; dienste: boolean; einkauf: boolean; zulauf: boolean; sicherheit: boolean; ueberverkauf: boolean; aufgaben: boolean },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    insert into settings (key, value) values ('benachrichtigungen', ${sql.json(p)})
    on conflict (key) do update set value = excluded.value`
  const an = (['logins', 'fehlversuche', 'jobs', 'dienste', 'einkauf', 'zulauf', 'sicherheit', 'ueberverkauf', 'aufgaben'] as const).filter((k) => p[k])
  return { text: an.length ? `Telegram meldet: ${an.join(', ')}.` : 'Telegram meldet nichts mehr.' }
}

export async function telegramTest(
  _p: Record<string, never>,
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  if (!telegramConfigured()) {
    throw new Error('Telegram ist nicht konfiguriert — TELEGRAM_BOT_TOKEN und TELEGRAM_CHAT_ID setzen')
  }
  await einreihen(sql, 'test', `test:${Date.now()}`, textTest())
  // Der Versand zieht den Datenbank-Client — dynamisch, damit der Katalog
  // unter blankem Node ladbar bleibt.
  const { benachrichtigungenVersenden } = await import('@/modules/integrationen/benachrichtigungen-versand')
  const bilanz = await benachrichtigungenVersenden(5)
  if (bilanz.gesendet > 0) return { text: 'Testnachricht gesendet — bitte Telegram prüfen.' }
  const [letzte] = await sql<{ fehler: string | null; status: string }[]>`
    select fehler, status from benachrichtigungen where art = 'test' order by erstellt_at desc limit 1`
  throw new Error(`Testnachricht nicht gesendet (${letzte?.status ?? '?'}): ${letzte?.fehler ?? 'unbekannt'}`)
}

export async function dienstePruefen(
  _p: Record<string, never>,
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const { wacheAusfuehren } = await import('@/modules/integrationen/wache-sonden')
  const { DIENST_LABELS } = await import('../../integrationen/wache.ts')
  const lauf = await wacheAusfuehren()
  const geprueft = lauf.ergebnisse.filter((e) => e.status !== 'unbekannt')
  const gestoert = geprueft.filter((e) => e.status === 'gestoert')
  const teile = geprueft.map(
    (e) => `${DIENST_LABELS[e.dienst]}: ${e.status === 'ok' ? `ok (${e.dauerMs} ms)` : `${e.status} — ${e.fehler}`}`,
  )
  return {
    text:
      geprueft.length === 0
        ? 'Kein Dienst konfiguriert — nichts zu prüfen.'
        : `${plural(geprueft.length, 'Dienst', 'Dienste')} geprüft, ${gestoert.length} gestört. ${teile.join(' · ')}`,
  }
}

export async function telegramChats(
  _p: Record<string, never>,
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const chats = await telegramChatsFinden()
  if (chats.length === 0) {
    return {
      text:
        'Der Bot hat noch keine Nachrichten gesehen — bitte dem Bot in Telegram schreiben ' +
        '(oder ihn in die Gruppe holen) und erneut ermitteln.',
    }
  }
  return {
    text:
      'Gesehene Chats — die ID als TELEGRAM_CHAT_ID setzen: ' +
      chats.map((c) => `${c.id} (${c.titel || c.art})`).join(' · '),
  }
}

export async function sicherheitSetzen(
  p: { zwei_faktor: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    insert into settings (key, value) values ('sicherheit', ${sql.json({ zwei_faktor: p.zwei_faktor })})
    on conflict (key) do update
      set value = settings.value || ${sql.json({ zwei_faktor: p.zwei_faktor })}::jsonb`
  const text =
    p.zwei_faktor === 'alle'
      ? 'Zweiter Faktor ist Pflicht für alle — wer ihn nicht hat, richtet ihn beim nächsten Seitenaufruf ein.'
      : p.zwei_faktor === 'admins'
        ? 'Zweiter Faktor ist Pflicht für Administratoren, freiwillig für alle anderen.'
        : 'Zweiter Faktor ist freiwillig — niemand wird zur Einrichtung geschickt.'
  return { text }
}

// --- Registrierungen von der öffentlichen Startseite ------------------------

export async function registrierungStatus(
  p: { status: string; notiz?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const id = ctx.recordId!
  const [zeile] = await sql<{ firma: string }[]>`
    update registrierungen
       set status = ${p.status},
           notiz = coalesce(${p.notiz ?? null}, notiz),
           bearbeitet_am = now(),
           bearbeitet_durch = ${ctx.actor}
     where id = ${id}
    returning firma`
  if (!zeile) throw new Error('Diese Registrierung gibt es nicht (mehr)')

  await sql`select log_event('registrierung', ${id}, 'state',
    ${`Stand: ${p.status}`}, ${ctx.actor})`
  return { text: `${zeile.firma} → ${p.status}.`, recordId: id }
}

// --- Abnahme einer Prozessversion -------------------------------------------

export async function prozessAbnahme(
  p: { prozess_code: string; version: number; notiz?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [zeile] = await sql<{ id: string; prozess_id: string }[]>`
    update prozess_versionen v
       set abnahme_am = now(),
           abnahme_durch = ${ctx.actor},
           abnahme_notiz = ${p.notiz ?? null}
      from prozesse pr
     where v.prozess_id = pr.id
       and pr.code = ${p.prozess_code}
       and v.version = ${p.version}
    returning v.id, v.prozess_id`
  if (!zeile) throw new Error(`Version ${p.version} von „${p.prozess_code}" gibt es nicht`)

  await sql`select log_event('prozess_version', ${zeile.id}, 'state',
    ${`Diagramm abgenommen (Version ${p.version})`}, ${ctx.actor})`
  return {
    text: `Abnahme für „${p.prozess_code}" Version ${p.version} protokolliert.`,
    recordId: p.prozess_code,
  }
}

// --- Gefahrenzone -----------------------------------------------------------

export async function betriebsdatenLoeschen(
  _p: { bestaetigung: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`select demodaten_loeschen()`
  await sql`select log_event('system', gen_random_uuid(), 'state',
    'Betriebsdaten gelöscht (Gefahrenzone Stufe 1)', ${ctx.actor})`
  return {
    text:
      'Betriebsdaten gelöscht: Belege, Produkte, Partner, Bestände und Protokolle sind weg, ' +
      'die Nummernkreise starten wieder bei 1.',
  }
}

export async function werkszustand(
  _p: { bestaetigung: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  // Die Funktion prüft selbst, dass das Konto existiert und Administrator
  // ist — ohne ein bleibendes Konto wäre die Instanz nach dem Reset für
  // niemanden mehr erreichbar.
  await sql`select werkszustand_herstellen(${ctx.userId!}::uuid, ${ctx.actor})`
  return {
    text:
      'Werkszustand hergestellt. Die Ersteinrichtung startet beim nächsten Aufruf neu — ' +
      'alle anderen Konten und die selbst gebauten Prozessversionen sind entfernt.',
  }
}

// --- Arbeitsplätze und Drucker (0087) ----------------------------------------

export async function druckerSpeichern(p: {
  id?: string
  name: string
  work_center_id?: string
  druckername?: string
  typ: 'label' | 'a4'
  breite_mm?: number
  hoehe_mm?: number
  dhl_format?: string
}): Promise<AktionsErgebnis> {
  // Etiketten werden in der Größe des Druckers gerendert — ohne Maße ginge
  // das nicht (die Datenbank prüft es ebenfalls, hier mit Klartext).
  if (p.typ === 'label' && !(p.breite_mm && p.hoehe_mm)) {
    throw new Error('Etikettendrucker brauchen Breite und Höhe des Etiketts in mm.')
  }
  const breite = p.typ === 'label' ? p.breite_mm! : null
  const hoehe = p.typ === 'label' ? p.hoehe_mm! : null
  const [doppelt] = await sql<{ id: string }[]>`
    select id from drucker where lower(name) = lower(${p.name})
      and id is distinct from ${p.id ?? null}::uuid`
  if (doppelt) throw new Error(`Es gibt schon einen Drucker „${p.name}".`)

  if (p.id) {
    const r = await sql`
      update drucker set name = ${p.name}, work_center_id = ${p.work_center_id ?? null},
        druckername = ${p.druckername ?? null}, typ = ${p.typ},
        breite_mm = ${breite}, hoehe_mm = ${hoehe}, dhl_format = ${p.dhl_format ?? null}
      where id = ${p.id}`
    if (r.count === 0) throw new Error('Drucker nicht gefunden.')
    return { text: `Drucker „${p.name}" gespeichert.`, recordId: p.id }
  }
  const [neu] = await sql<{ id: string }[]>`
    insert into drucker (name, work_center_id, druckername, typ, breite_mm, hoehe_mm, dhl_format)
    values (${p.name}, ${p.work_center_id ?? null}, ${p.druckername ?? null}, ${p.typ},
            ${breite}, ${hoehe}, ${p.dhl_format ?? null})
    returning id`
  return {
    text: `Drucker „${p.name}" angelegt — jetzt die Druckwege setzen und das Paket für den PC laden.`,
    recordId: neu.id,
  }
}

export async function druckerSchalten(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  const [d] = await sql<{ name: string; aktiv: boolean }[]>`
    update drucker set aktiv = not aktiv where id = ${ctx.recordId!} returning name, aktiv`
  if (!d) throw new Error('Drucker nicht gefunden.')
  return {
    text: `„${d.name}" ${d.aktiv ? 'ist wieder aktiv' : 'ist abgeschaltet — seine Wege fallen auf den Ersatz zurück'}.`,
    recordId: ctx.recordId,
  }
}

export async function druckerLoeschen(_p: object, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  return tx(async (t) => {
    // Offene Aufträge hätten ohne Drucker keinen Abholer mehr — und dürfen
    // auch nicht an einen Alt-Agenten rutschen (drucker_id null).
    const offen = await t`
      update druckauftraege set status = 'fehler', fehler = 'Drucker gelöscht'
      where drucker_id = ${ctx.recordId!} and status = 'offen'`
    const [d] = await t<{ name: string }[]>`
      delete from drucker where id = ${ctx.recordId!} returning name`
    if (!d) throw new Error('Drucker nicht gefunden.')
    return {
      text:
        `Drucker „${d.name}" gelöscht.` +
        (offen.count > 0 ? ` ${offen.count} offene(r) Auftrag/Aufträge storniert.` : ''),
    }
  })
}

export async function druckwegSetzen(p: {
  work_center_id?: string
  druckart: string
  drucker_id?: string
}): Promise<AktionsErgebnis> {
  const platz = p.work_center_id ?? null
  if (!p.drucker_id) {
    await sql`
      delete from arbeitsplatz_druckwege
      where work_center_id is not distinct from ${platz}::uuid and druckart = ${p.druckart}`
    return { text: 'Druckweg entfernt.' }
  }
  await sql`
    insert into arbeitsplatz_druckwege (work_center_id, druckart, drucker_id)
    values (${platz}, ${p.druckart}, ${p.drucker_id})
    on conflict (work_center_id, druckart) do update set drucker_id = excluded.drucker_id`
  return { text: 'Druckweg gesetzt.' }
}

/** 17TRACK: Zulauf-Sendungen automatisch oder von Hand anmelden (0113). */
export async function track17Setzen(
  p: { automatisch: boolean; reserve: number },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const wert = { automatisch: p.automatisch, reserve: p.reserve }
  await sql`
    insert into settings (key, value) values ('track17', ${sql.json(wert)})
    on conflict (key) do update set value = settings.value || ${sql.json(wert)}::jsonb`
  return {
    text: p.automatisch
      ? `17TRACK: jede Sendungsnummer wird automatisch angemeldet, solange mehr als ${p.reserve} frei sind.`
      : '17TRACK: Sendungen werden nur von Hand angemeldet („Verfolgen" am Beleg).',
  }
}

// --- Peak-Modus (Entscheidungslog 2026-11-29) --------------------------------

/**
 * Einschalten oder planen: erst der Vorab-Check, dann — bei grünem oder
 * gelbem Licht, bei Rot nur mit „trotzdem" — das Fenster speichern.
 */
export async function peakStarten(
  p: { von?: string; bis: string; trotzdem?: boolean },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const { checkAmpel, peakFensterFehler } = await import('../../einstellungen/peak-logik.ts')
  const { peakSpeichern, peakUhrzeit } = await import('../../einstellungen/peak.ts')
  const { peakCheckAusfuehren } = await import('../../einstellungen/peak-check.ts')
  const { checkBefunde, startMeldung } = await import('../../einstellungen/peak-start.ts')

  const jetzt = new Date()
  const gewuenscht = p.von ? new Date(p.von) : jetzt
  // Ein Beginn in der Vergangenheit heißt: ab sofort.
  const von = gewuenscht.getTime() < jetzt.getTime() ? jetzt : gewuenscht
  const bis = new Date(p.bis)
  const grund = peakFensterFehler(von, bis, jetzt)
  if (grund) throw new Error(grund)

  const check = await peakCheckAusfuehren()
  const ampel = checkAmpel(check.punkte)
  if (ampel === 'rot' && !p.trotzdem) {
    return {
      text: `Der Check ist rot (${plural(check.punkte.filter((x) => x.status === 'fehler').length, 'Punkt', 'Punkte')}) — der Peak-Modus ist NICHT eingeschaltet. Die roten Punkte stehen unten: beheben und noch einmal starten.`,
      daten: { eingeschaltet: false, ampel, check },
    }
  }

  const einstellung = {
    von: von.toISOString(),
    bis: bis.toISOString(),
    gesetzt_von: ctx.actor,
    gesetzt_am: jetzt.toISOString(),
    ...(ampel === 'rot' ? { trotzdem: true } : {}),
    check,
  }
  await peakSpeichern(sql, einstellung)

  const sofort = von.getTime() <= jetzt.getTime() + 60_000
  const licht = ampel === 'gruen' ? 'Grünes Licht' : ampel === 'gelb' ? 'Gelbes Licht (es gibt Hinweise)' : 'Achtung, der Check war rot'
  await einreihen(
    sql,
    'ueberverkauf',
    `peak:${einstellung.gesetzt_am}`,
    sofort
      ? `${startMeldung(einstellung, check)}\nEingeschaltet von ${ctx.actor}.`
      : [`🗓 <b>Peak geplant</b> von ${peakUhrzeit(einstellung.von)} bis ${peakUhrzeit(einstellung.bis)} (${ctx.actor}). Vorab-Check: ${licht}.`, ...checkBefunde(check)].join('\n'),
  )
  return {
    text: sofort
      ? `${licht} — der Peak-Modus ist aktiv bis ${peakUhrzeit(einstellung.bis)}.${ampel === 'rot' ? ' Die roten Punkte unten bestehen weiter.' : ''}`
      : `${licht} — der Peak ist geplant von ${peakUhrzeit(einstellung.von)} bis ${peakUhrzeit(einstellung.bis)}. Zum Beginn läuft der Check noch einmal.`,
    daten: { eingeschaltet: true, ampel, check, von: einstellung.von, bis: einstellung.bis },
  }
}

export async function peakPruefen(_p: Record<string, never>, _ctx: AktionsKontext): Promise<AktionsErgebnis> {
  const { checkAmpel } = await import('../../einstellungen/peak-logik.ts')
  const { peakCheckMerken, peakLage } = await import('../../einstellungen/peak.ts')
  const { peakCheckAusfuehren } = await import('../../einstellungen/peak-check.ts')
  const check = await peakCheckAusfuehren()
  const lage = await peakLage(sql)
  if (lage.zustand !== 'aus') await peakCheckMerken(sql, check)
  const ampel = checkAmpel(check.punkte)
  const nichtOk = check.punkte.filter((x) => x.status !== 'ok').length
  return {
    text:
      ampel === 'gruen'
        ? 'Vorab-Check grün: alle Punkte in Ordnung.'
        : `Vorab-Check ${ampel === 'gelb' ? 'gelb' : 'ROT'}: ${plural(nichtOk, 'Punkt', 'Punkte')} nicht in Ordnung.`,
    daten: { ampel, check },
  }
}

export async function peakBeenden(_p: Record<string, never>, ctx: AktionsKontext): Promise<AktionsErgebnis> {
  const { peakLage, peakUhrzeit } = await import('../../einstellungen/peak.ts')
  const lage = await peakLage(sql)
  if (lage.zustand === 'aus' || !lage.einstellung) return { text: 'Es läuft kein Peak und es ist keiner geplant.' }
  const jetzt = new Date().toISOString()
  // Das Fenster wird gekürzt, nicht gelöscht: wann der Peak lief und wer ihn beendet hat, bleibt nachlesbar.
  await sql`
    update settings
    set value = value || ${sql.json({
      bis: lage.zustand === 'aktiv' ? jetzt : lage.einstellung.von,
      beendet_von: ctx.actor,
      beendet_am: jetzt,
    })}::jsonb, updated_at = now()
    where key = 'peak'`
  await einreihen(
    sql,
    'ueberverkauf',
    `peak-ende:${jetzt}`,
    lage.zustand === 'aktiv'
      ? `⚪️ <b>Peak-Modus beendet</b> von ${ctx.actor} — Nebenarbeiten laufen wieder an.`
      : `⚪️ Geplanter Peak (${peakUhrzeit(lage.einstellung.von)}) verworfen von ${ctx.actor}.`,
  )
  return {
    text:
      lage.zustand === 'aktiv'
        ? 'Peak-Modus beendet — Nebenarbeiten laufen mit dem nächsten Minutentakt wieder an.'
        : 'Der geplante Peak ist verworfen.',
  }
}

