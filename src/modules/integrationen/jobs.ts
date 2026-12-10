import 'server-only'
import { sql } from '@/db/client'
import {
  type FulfillmentOrderInfo,
  ShopifyError,
  ShopifyNurLesen,
  ShopifyProbelauf,
  addOrderTags,
  createFulfillment,
  fetchFulfillmentOrders,
  fetchFulfillments,
  updateTrackingInfo,
} from './shopify'
import { type Gemeldet, fulfillmentZuordnen, gemeldetesAbziehen, nichtsGemeldetBefund } from './fulfillment-zuordnung'
import { htmlSicher, sendMail } from './mail'
import { type JobKind, KI_SPUR_JOBS, PEAK_PAUSE_JOBS, VORRANG_JOBS } from '@/modules/prozesse/jobs-katalog'
import { plural } from '@/modules/shared/format'

/** Nachschlag über den (aus der DB stammenden) Job-Typ als String. */
function handlerFuer(kind: string): Handler | undefined {
  return (handlers as Record<string, Handler>)[kind]
}

/**
 * Outbox-Runner: alle ausgehenden Aufrufe (Shopify, E-Mail) laufen als Job mit
 * Retry, damit ein fremder Dienst nie eine Datenbanktransaktion blockiert.
 */

type Handler = (payload: Record<string, unknown>) => Promise<string>

const BACKOFF_MINUTES = [1, 5, 15, 60, 180]

/**
 * `satisfies Record<JobKind, …>`: jeder Job aus dem Katalog
 * (prozesse/jobs-katalog.ts) muss einen Handler haben und umgekehrt —
 * ein neuer Job ohne Katalogeintrag bricht den Typecheck, nicht erst
 * die Outbox um drei Uhr nachts.
 */
const handlers = {
  /** Meldet die Sendung an Shopify: Fulfillment mit Tracking + Kundenmail. */
  async shopify_fulfillment_create(payload) {
    const shipmentId = String(payload.shipment_id)
    const [shipment] = await sql<
      {
        id: string
        shipment_number: string
        tracking_url: string
        carrier: string
        shopify_order_id: string | null
        shopify_fulfillment_id: string | null
        picking_id: string
        bestellung: string | null
      }[]
    >`
      select s.id, s.shipment_number, s.tracking_url, s.carrier,
             so.shopify_order_id, s.shopify_fulfillment_id, s.picking_id,
             coalesce(so.shopify_order_name, so.number) as bestellung
      from shipments s
      left join sales_orders so on so.id = s.sales_order_id
      where s.id = ${shipmentId}`

    if (!shipment) return 'Sendung nicht mehr vorhanden'
    if (!shipment.shopify_order_id) return 'Kein Shopify-Auftrag - keine Rückmeldung nötig'
    if (!shipment.shipment_number) return 'Sendung hat keine Trackingnummer'

    const tracking = {
      company: shipment.carrier === 'dhl' ? 'DHL' : shipment.carrier,
      number: shipment.shipment_number,
      url: shipment.tracking_url,
    }

    // Bereits gemeldet (Ersatz-Label oder wiederholte Meldung): die neue
    // Sendungsnummer nachreichen — und merken, was der Shop zu dieser Sendung
    // schon kennt, damit unten nur ein fehlender Rest nachgemeldet wird.
    const nachmeldung = Boolean(shipment.shopify_fulfillment_id)
    let gemeldet: Gemeldet[] = []
    let trackingNachgereicht = false
    if (shipment.shopify_fulfillment_id) {
      const bestehende = (await fetchFulfillments(shipment.shopify_order_id)).filter((f) => f.status !== 'CANCELLED')
      const stamm = bestehende.find((f) => f.id === shipment.shopify_fulfillment_id)
      // Unveränderte Nummer nicht noch einmal senden — der Kunde bekäme eine zweite Versandmail.
      if (!stamm?.trackingInfo.some((t) => t.number === shipment.shipment_number)) {
        await updateTrackingInfo(shipment.shopify_fulfillment_id, tracking)
        trackingNachgereicht = true
      }
      gemeldet = bestehende
        .filter((f) => f.id === shipment.shopify_fulfillment_id || f.trackingInfo.some((t) => t.number === shipment.shipment_number))
        .flatMap((f) => f.fulfillmentLineItems.nodes)
        .map((n) => ({ sku: n.lineItem.sku, variante: n.lineItem.variant?.id ?? null, titel: n.lineItem.title ?? null, menge: n.quantity }))
    }

    const fulfillmentOrders = await fetchFulfillmentOrders(shipment.shopify_order_id)
    const open = fulfillmentOrders.filter((fo) =>
      fo.supportedActions.some((a) => a.action === 'CREATE_FULFILLMENT'),
    )
    if (open.length === 0) {
      if (nachmeldung) {
        return trackingNachgereicht ? 'Trackingdaten in Shopify aktualisiert' : 'Im Shop schon vollständig gemeldet — nichts nachzureichen'
      }
      // Angehalten (0134): das Paket ist raus, der Shop hält das Fulfillment
      // noch. Nicht still überspringen — melden und wiederholen; sobald der
      // Halt im Shop aufgehoben ist, geht die Versandmeldung durch.
      if (fulfillmentOrders.some((fo) => fo.status === 'ON_HOLD')) {
        const { einreihen } = await import('./benachrichtigungen')
        await einreihen(sql, 'job', `halt-versand:${shipmentId}`,
          `📦 Sendung ${shipment.shipment_number} ist versendet, aber die Bestellung ist in Shopify noch angehalten — ` +
          'der Kunde bekommt keine Versandmail. Bitte den Halt in Shopify aufheben; KRNL meldet den Versand dann nach.')
        throw new Error('In Shopify angehalten — Versandmeldung folgt, sobald der Halt aufgehoben ist')
      }
      return 'Shopify hat keine offenen Fulfillments - übersprungen'
    }

    // Was wurde geliefert — mit allen Kennungen, unter denen der Artikel im
    // Shop läuft: die Verknüpfung (Shop-Variante), Zweitangebote, von Hand
    // aufgelöste Klärfälle dieser Bestellung, zuletzt die Artikelnummer.
    // Vorher verband nur die Artikelnummer; eine Shop-Position ohne sie blieb
    // unerfüllt (2026-12-01, Bestellung #45270).
    const lieferung = await sql<
      { name: string; sku: string | null; shop_varianten: string[]; skus: string[]; titel: string[]; qty: number }[]
    >`
      select coalesce(nullif(pv.display_name, ''), pv.sku, 'Artikel') as name, pv.sku,
             array_remove(array[pv.shopify_variant_id]::text[] || coalesce(z.gids, '{}'::text[]) || coalesce(k.gids, '{}'::text[]), null) as shop_varianten,
             array_remove(array[pv.sku]::text[] || coalesce(z.skus, '{}'::text[]) || coalesce(k.skus, '{}'::text[]), null) as skus,
             coalesce(k.titel, '{}'::text[]) as titel,
             g.qty
      from (
        select m.variant_id, sum(m.qty_done) as qty
        from stock_moves m
        where m.picking_id = ${shipment.picking_id} and m.state = 'done' and m.qty_done > 0
        group by m.variant_id
      ) g
      join product_variants pv on pv.id = g.variant_id
      left join lateral (
        select array_agg(z.shopify_variant_id) as gids, array_agg(z.sku) filter (where z.sku is not null) as skus
        from shopify_zweitangebote z where z.variant_id = pv.id
      ) z on true
      left join lateral (
        select array_agg(u.variant_gid) filter (where u.variant_gid is not null) as gids,
               array_agg(u.sku) filter (where u.sku is not null) as skus,
               array_agg(u.title) filter (where u.variant_gid is null and u.sku is null and u.title is not null) as titel
        from shopify_unmatched_lines u
        where u.shopify_order_id = ${shipment.shopify_order_id} and u.resolved_variant = pv.id
      ) k on true
      order by pv.sku nulls last, pv.id`
    const geliefert = gemeldetesAbziehen(
      lieferung.map((l) => ({
        name: l.name, sku: l.sku, shopVarianten: l.shop_varianten, skus: l.skus, titel: l.titel, menge: Number(l.qty),
      })),
      gemeldet,
    )

    const alsAuftrag = (fo: FulfillmentOrderInfo) => ({
      id: fo.id,
      positionen: fo.lineItems.nodes.map((li) => ({
        id: li.id,
        offen: li.remainingQuantity,
        sku: li.lineItem.sku,
        variante: li.lineItem.variant?.id ?? null,
        titel: li.lineItem.title ?? null,
      })),
    })
    const zuordnung = fulfillmentZuordnen(geliefert, open.map(alsAuftrag), fulfillmentOrders.map(alsAuftrag))
    const mitPositionen = new Set(open.filter((fo) => fo.lineItems.nodes.length > 0).map((fo) => fo.id))

    const ids: string[] = []
    for (const a of zuordnung.auftraege) {
      // Ohne zugeordnete Position gibt es nichts zu melden — außer der Shop
      // nennt gar keine Positionen und es ist die erste Meldung (dann alles).
      if (a.positionen.length === 0 && (nachmeldung || !a.voll || mitPositionen.has(a.id))) continue
      // Deckt die Lieferung alles Offene, ohne Positionsangabe melden; eine
      // Nachmeldung nennt ihre Positionen immer ausdrücklich.
      ids.push(await createFulfillment(a.id, tracking, a.voll && !nachmeldung ? undefined : a.positionen))
    }

    if (ids.length > 0) {
      await sql`update shipments set shopify_fulfillment_id = ${ids[0]} where id = ${shipmentId} and shopify_fulfillment_id is null`
    }

    // Geliefert, aber im Shop keiner Position zuzuordnen, obwohl der Artikel
    // dort läuft: laut melden und den Job scheitern lassen statt still zu
    // überspringen — sonst bleibt die Position im Shop offen und der Kunde
    // ohne Versandmail. Der Job versucht es von selbst erneut; nach
    // berichtigter Verknüpfung meldet er nur den fehlenden Rest nach.
    const liste = (verknuepft: boolean) =>
      zuordnung.ohneZuordnung.filter((o) => o.verknuepft === verknuepft).map((o) => `${o.menge} × ${o.sku ?? o.name}`).join(', ')
    const fehlend = liste(true)
    const nurKrnl = liste(false)
    if (fehlend) {
      const { einreihen } = await import('./benachrichtigungen')
      await einreihen(sql, 'job', `versand-ohne-zuordnung:${shipmentId}`,
        `📦 Sendung ${shipment.shipment_number} (${shipment.bestellung ?? 'Bestellung'}): im Shop nicht zuzuordnen — ${fehlend}. ` +
        'Die Position bleibt in Shopify unerfüllt. Bitte die Verknüpfung unter Produkte › Zuordnung prüfen; KRNL meldet den Rest dann nach.')
      throw new Error(
        `${ids.length > 0 ? 'Nur teilweise gemeldet — im' : 'Im'} Shop nicht zuzuordnen: ${fehlend}. Verknüpfung prüfen, dann erneut einreihen`,
      )
    }

    const zusatz = nurKrnl ? ` — ohne Shop-Verknüpfung, nicht gemeldet: ${nurKrnl}` : ''
    if (ids.length === 0) {
      if (nachmeldung) {
        return (trackingNachgereicht ? 'Trackingdaten in Shopify aktualisiert' : 'Im Shop schon vollständig gemeldet — nichts nachzureichen') + zusatz
      }
      // Erste Meldung, im Shop ist etwas offen, gemeldet wurde nichts: das ist
      // nur bei reinen KRNL-Artikeln in Ordnung. Sonst die Fehlerklasse vom
      // 2026-12-01 (das Paket ist raus, der Shop erfährt nichts) — laut
      // melden und scheitern statt „erledigt" (Entscheidungslog 2026-12-03).
      const befund = nichtsGemeldetBefund(geliefert, fulfillmentOrders.map(alsAuftrag))
      if (befund) {
        const { einreihen } = await import('./benachrichtigungen')
        await einreihen(sql, 'job', `versand-nichts-gemeldet:${shipmentId}`,
          `📦 Sendung ${shipment.shipment_number} (${shipment.bestellung ?? 'Bestellung'}): nichts im Shop gemeldet, obwohl dort Positionen offen sind — ${befund}. ` +
          'Der Kunde bekommt keine Versandmail. Bitte die Bestellung in Shopify prüfen und dort erfüllen oder die Verknüpfung unter Produkte › Zuordnung berichtigen; KRNL versucht es erneut.')
        throw new Error(`Nichts im Shop gemeldet, obwohl dort Positionen offen sind — ${befund}. Bestellung in Shopify prüfen`)
      }
      return `Nichts zu melden${zusatz}`
    }
    return nachmeldung
      ? `Rest in Shopify nachgemeldet (${ids.length}), Kunde wurde benachrichtigt${zusatz}`
      : `Fulfillment in Shopify angelegt (${ids.length}), Kunde wurde benachrichtigt${zusatz}`
  },

  /** Optionaler Status-Tag an der Shopify-Order (Feature standardmäßig aus). */
  async shopify_tag_add(payload) {
    const orderId = String(payload.sales_order_id)
    const [order] = await sql<{ shopify_order_id: string | null }[]>`
      select shopify_order_id from sales_orders where id = ${orderId}`
    if (!order?.shopify_order_id) return 'Kein Shopify-Auftrag'

    const tags = (payload.tags as string[]) ?? []
    if (tags.length === 0) return 'Keine Tags angegeben'

    await addOrderTags(order.shopify_order_id, tags)
    await sql`
      update sales_orders
      set shopify_tags_pushed = array(select distinct unnest(shopify_tags_pushed || ${tags}))
      where id = ${orderId}`
    return `Tags gesetzt: ${tags.join(', ')}`
  },

  /** Bestellung als PDF-Anhang an den Lieferanten. */
  async send_po_email(payload) {
    const orderId = String(payload.purchase_order_id)
    const [order] = await sql<
      { number: string; email: string | null; vendor: string }[]
    >`
      select po.number, p.email, p.name as vendor
      from purchase_orders po join partners p on p.id = po.vendor_id
      where po.id = ${orderId}`
    if (!order) return 'Bestellung nicht gefunden'
    if (!order.email) throw new Error(`Lieferant ${order.vendor} hat keine E-Mail-Adresse`)

    const [company] = await sql<{ name: string }[]>`
      select value ->> 'name' as name from settings where key = 'company'`

    await sendMail({
      to: order.email,
      subject: `Bestellung ${order.number} — ${company?.name ?? 'Bestellung'}`,
      html: String(payload.html ?? ''),
      attachments: payload.pdf_base64
        ? [{ filename: `${order.number}.pdf`, content: String(payload.pdf_base64) }]
        : undefined,
      bezug: { anlass: 'bestellung_lieferant', modell: 'purchase_order', recordId: orderId },
    })

    await sql`update purchase_orders set state = 'sent' where id = ${orderId} and state = 'draft'`
    await sql`select log_event('purchase_order', ${orderId}, 'email',
      ${`Bestellung an ${order.email} gesendet`}, 'system')`
    return `An ${order.email} gesendet`
  },

  /**
   * Verfügbare Mengen an Shopify melden. Der Handler überträgt immer alle
   * gekoppelten Varianten — der Dedupe-Schlüssel „inventar-abgleich" bündelt
   * beliebig viele Auslöser (Cron, Webhook-Abweichung, Handklick) zu einem
   * einzigen Durchlauf.
   */
  async shopify_inventory_push() {
    const { inventarAbgleichen } = await import('./inventar')
    const r = await inventarAbgleichen()
    if (r.gesperrt) return 'Abgleich läuft bereits — der laufende rechnet eine weitere Runde'
    const zusatz = r.ohneZuordnung > 0 ? `, ${r.ohneZuordnung} ohne InventoryItem` : ''
    const runden = r.runden > 1 ? ` in ${r.runden} Runden` : ''
    // Zweitangebote (0106): eigene Mutation, Ablehnungen blockieren die Artikel nicht.
    const zweit =
      r.angebote > 0
        ? `; Zweitangebote: ${r.angeboteUebertragen} von ${r.angebote} gemeldet` +
          `${r.angeboteAbgelehnt ? `, ${r.angeboteAbgelehnt} von Shopify abgelehnt (Grund in der Shop-Verfügbarkeit)` : ''}`
        : ''
    return `Bestand gemeldet: ${plural(r.uebertragen, 'Änderung', 'Änderungen')} bei ${plural(r.geprueft, 'Variante', 'Varianten')}${runden}${zusatz}${zweit}`
  },

  /**
   * Nächtlicher Daten-TÜV: Invarianten der Kern-Ledger prüfen (Bestand =
   * Moves, Bewertung schlüssig, Reservierungen im Rahmen). Befunde lassen den
   * Job absichtlich FEHLSCHLAGEN — roter Badge und Integrationen-Monitor sind
   * genau der Alarmweg, den das ERP für „braucht Aufmerksamkeit" schon hat.
   */
  async daten_tuev() {
    const { datenTuev } = await import('../lager/daten-tuev')
    const r = await datenTuev(sql)
    if (r.befunde.length > 0) {
      const kopf = r.befunde.slice(0, 5).join(' | ')
      const rest = r.befunde.length > 5 ? ` … +${r.befunde.length - 5} weitere` : ''
      throw new Error(`${plural(r.befunde.length, 'Integritätsbefund', 'Integritätsbefunde')}: ${kopf}${rest}`)
    }
    const warnung =
      r.warnungen.length > 0
        ? ` — ${plural(r.warnungen.length, 'Warnung', 'Warnungen')}: ${r.warnungen.slice(0, 3).join(' | ')}` +
          (r.warnungen.length > 3 ? ` … +${r.warnungen.length - 3} weitere` : '')
        : ''
    return `${r.pruefungen} Invarianten geprüft, keine Befunde${warnung}`
  },

  /**
   * Erstübernahme der Kunden, ein Häppchen je Lauf (100 Stück). Solange es
   * weitere Seiten gibt, reiht sich der Job mit dem nächsten Cursor selbst
   * wieder ein — der Schlüssel trägt den Cursor, damit der noch laufende
   * Job den Nachfolger nicht wegdedupliziert.
   */
  async shopify_customer_import(payload) {
    const { importCustomersChunk } = await import('./import')
    const cursor = payload.cursor ? String(payload.cursor) : null
    const r = await importCustomersChunk(cursor)
    if (r.nextCursor) {
      await sql`select enqueue_job('shopify_customer_import',
        ${sql.json({ cursor: r.nextCursor })}, ${`kunden-import:${r.nextCursor}`})`
      return `${plural(r.imported, 'Kunde', 'Kunden')} neu übernommen — nächste Seite eingereiht`
    }
    return `${plural(r.imported, 'Kunde', 'Kunden')} neu übernommen — Übernahme abgeschlossen`
  },

  /**
   * Abgeschaltet (Entscheidungslog 2026-12-01): Produktdaten gehen nicht mehr
   * an den Shop. Die Art bleibt, damit alte Jobs — auch über „erneut
   * versuchen" — sauber enden statt zu senden.
   */
  async shopify_product_push() {
    return 'Abgeschaltet: KRNL überträgt keine Produktdaten (Titel, Preise, Artikelnummer) mehr an den Shop.'
  },

  /**
   * Produkte aus Shopify verknüpfen/übernehmen, ein Häppchen je Lauf. Zwei
   * Durchgänge über alle Seiten: erst eigenständige Produkte, dann Bundle-
   * Bestandteile (produkt-import.ts, Kopfkommentar).
   */
  async shopify_product_import(payload) {
    const { importProdukteChunk } = await import('./produkt-import')
    const cursor = payload.cursor ? String(payload.cursor) : null
    const durchgang = payload.durchgang === 2 ? 2 : 1
    const r = await importProdukteChunk(cursor, durchgang)
    if (r.nextCursor) {
      await sql`select enqueue_job('shopify_product_import',
        ${sql.json({ cursor: r.nextCursor, durchgang })}, ${`produkt-import:${durchgang}:${r.nextCursor}`})`
    } else if (durchgang === 1) {
      await sql`select enqueue_job('shopify_product_import',
        ${sql.json({ durchgang: 2 })}, 'produkt-import:2:start')`
    }
    const zusatz = [
      r.zweitangebote ? `${plural(r.zweitangebote, 'Zweitangebot', 'Zweitangebote')} per SKU verknüpft` : '',
      r.bundles ? `${plural(r.bundles, 'Bundle', 'Bundles')} ohne eigenen Artikel` : '',
    ].filter(Boolean).join(', ')
    const problem = r.probleme.length ? ` — Probleme: ${r.probleme.join(' | ')}` : ''
    const weiter = r.nextCursor
      ? ' — nächste Seite eingereiht'
      : durchgang === 1 ? ' — weiter mit den Bundle-Bestandteilen' : ' — Übernahme abgeschlossen'
    return (
      `Durchgang ${durchgang}: ${r.verknuepft} verknüpft, ${r.angelegt} im ERP angelegt, ${r.uebersprungen} unverändert` +
      (zusatz ? `, ${zusatz}` : '') + weiter + problem
    )
  },

  /** Erstübernahme der Bestellungen (Suchanfrage), ein Häppchen je Lauf. */
  async shopify_order_backfill(payload) {
    const { backfillOrdersChunk } = await import('./import')
    // Alte Jobs tragen noch ein Startdatum (seit); neue eine fertige Anfrage.
    // Eine leere Anfrage ('') heißt „alle" — nicht auf das Startdatum
    // zurückfallen (bis 0089 wurde daraus created_at:>'undefined').
    const q =
      typeof payload.q === 'string' ? payload.q : `created_at:>'${String(payload.seit)}'`
    const cursor = payload.cursor ? String(payload.cursor) : null
    const r = await backfillOrdersChunk(q, cursor)
    if (r.nextCursor) {
      await sql`select enqueue_job('shopify_order_backfill',
        ${sql.json({ q, cursor: r.nextCursor })}, ${`bestell-import:${r.nextCursor}`})`
      return `${plural(r.imported, 'Bestellung', 'Bestellungen')} übernommen — nächste Seite eingereiht`
    }
    return `${plural(r.imported, 'Bestellung', 'Bestellungen')} übernommen — Übernahme abgeschlossen`
  },

  /**
   * Eine Bestellung frisch aus dem Shop holen und den Import erneut laufen
   * lassen — zieht gesammelt aufgelöste Klärfälle in den Auftrag und
   * bestätigt bei Bezahlung (integrationen.klaerfaelle_aufloesen).
   */
  async shopify_bestellung_nachziehen(payload) {
    const { fetchOrder } = await import('./shopify')
    const { importShopifyOrder } = await import('./import')
    const id = String(payload.shopify_order_id ?? '')
    if (!id) throw new Error('shopify_order_id fehlt')
    const order = await fetchOrder(id)
    if (!order) return `Bestellung ${id} gibt es im Shop nicht mehr — nichts nachgezogen`
    const r = await importShopifyOrder(order)
    return r.message
  },

  /** Freigegebenen Mail-Entwurf über das Einkaufspostfach senden (einkauf/mail-senden.ts). */
  async gmail_senden(payload) {
    const { entwurfSenden } = await import('@/modules/einkauf/mail-senden')
    return entwurfSenden(String(payload.entwurf_id))
  },

  /** Eingegangene Nachricht ins Deutsche übersetzen (einkauf/nachricht-uebersetzen.ts). */
  async mail_uebersetzen(payload) {
    const { nachrichtUebersetzen } = await import('@/modules/einkauf/nachricht-uebersetzen')
    return nachrichtUebersetzen(String(payload.nachricht_id))
  },

  /** EZB-Referenzkurse holen und als EUR je Fremdeinheit speichern (einkauf/ezb-abruf.ts, 0097). */
  async ezb_kurse_abrufen() {
    const { ezbKurseAbrufen } = await import('@/modules/einkauf/ezb-abruf')
    return ezbKurseAbrufen()
  },

  /** Zulauf-Sendung bei 17TRACK anmelden und ersten Stand holen (versand/zulauf-verfolgung.ts, 0112). */
  async track17_registrieren(payload) {
    const { verfolgungRegistrieren } = await import('@/modules/versand/zulauf-verfolgung')
    return verfolgungRegistrieren(String(payload.verfolgung_id))
  },

  /** Ersten Stand holen, solange 17TRACK noch sammelt (5/15/45 Minuten nach der Anmeldung). */
  async track17_nachfassen(payload) {
    const { verfolgungNachfassen } = await import('@/modules/versand/zulauf-verfolgung')
    return verfolgungNachfassen(String(payload.verfolgung_id), Number(payload.versuch ?? 0))
  },

  /** Tägliche Einkaufs-Zusammenfassung in den Telegram-Kanal (einkauf/digest.ts, 0108). */
  async einkauf_digest(payload) {
    const { einkaufDigestEinreihen } = await import('@/modules/einkauf/digest')
    return einkaufDigestEinreihen(typeof payload.datum === 'string' ? payload.datum : undefined)
  },

  /** Täglicher Sicherheits-Check: bei Befunden Telegram (einstellungen/sicherheits-lauf.ts, 0132). */
  async sicherheits_check(payload) {
    const { sicherheitsCheckEinreihen } = await import('@/modules/einstellungen/sicherheits-lauf')
    return sicherheitsCheckEinreihen(typeof payload.datum === 'string' ? payload.datum : undefined)
  },

  /**
   * Historie der Support-Tickets aus Help Scout, ein Häppchen je Lauf (nur
   * lesend, support/abgleich.ts, 0162). Der Schlüssel trägt den Start des
   * Laufs, damit ein späterer Neustart nicht an alten Schlüsseln hängen bleibt.
   */
  async support_historie(payload) {
    const { historieHaeppchen } = await import('@/modules/support/abgleich')
    const seite = Number(payload.seite) > 0 ? Number(payload.seite) : 1
    const lauf = typeof payload.lauf === 'string' ? payload.lauf : 'ohne'
    const r = await historieHaeppchen(seite)
    if (r.naechste) {
      await sql`select enqueue_job('support_historie', ${sql.json({ seite: r.naechste, lauf })},
                                   ${`support-historie:${lauf}:${r.naechste}`})`
      return `${plural(r.tickets, 'Ticket', 'Tickets')} übernommen (bis Seite ${r.naechste - 1} von ${r.seiten}) — nächste Seite eingereiht`
    }
    return `${plural(r.tickets, 'Ticket', 'Tickets')} übernommen — Historie vollständig`
  },

  /** Einkaufs-Agent sichtet eine eingehende Nachricht (ki/einkauf-agent.ts, 0109, Spur „ki"). */
  async ki_mail_triage(payload) {
    const { mailTriage } = await import('@/modules/ki/einkauf-agent')
    return mailTriage(String(payload.nachricht_id))
  },

  /** PDF/Bild an die KI, Text ans Dokument (ki/dokument-lesen.ts, 0109, Spur „ki"). */
  async ki_dokument_lesen(payload) {
    const { dokumentKiLesen } = await import('@/modules/ki/dokument-lesen')
    return dokumentKiLesen(String(payload.dokument_id))
  },

  /** Mail-Anhang aus dem Einkaufspostfach in die Drive-Ablage (einkauf/anhang-ablage.ts). */
  async gmail_anhang_ablegen(payload) {
    const { anhangAblegen } = await import('@/modules/einkauf/anhang-ablage')
    return anhangAblegen(String(payload.anhang_id))
  },

  /**
   * Retourenlabel an den Kunden. Hängt das Label an einer Reparatur, nennt
   * die Mail die RMA-Nummer — der Zettel im Paket ist am Wareneingang die
   * zweite Kennung neben dem Barcode.
   */
  async send_return_label_email(payload) {
    const labelId = String(payload.return_label_id)
    const [label] = await sql<
      {
        shipment_number: string
        qr_link: string | null
        email: string | null
        name: string
        rma: string | null
        retoure: string | null
        bestellung: string | null
        repair_order_id: string | null
        retoure_id: string | null
        sales_order_id: string | null
      }[]
    >`
      select rl.shipment_number, rl.qr_link, rl.repair_order_id, rl.retoure_id, rl.sales_order_id,
             coalesce(rt.email, so.ship_email, p.email) as email,
             coalesce(so.ship_name, p.name) as name, r.number as rma,
             rt.nummer as retoure, so.shopify_order_name as bestellung
      from return_labels rl
      join partners p on p.id = rl.partner_id
      left join repair_orders r on r.id = rl.repair_order_id
      left join retouren rt on rt.id = rl.retoure_id
      left join sales_orders so on so.id = rt.sales_order_id
      where rl.id = ${labelId}`
    if (!label) return 'Retourenlabel nicht gefunden'
    if (!label.email) throw new Error(`${label.name} hat keine E-Mail-Adresse`)

    // Kunden werden geduzt wie im Shop (Betreiber 2026-10-01).
    const betreff = label.rma
      ? `Dein Retourenlabel für die Reparatur ${label.rma}`
      : label.retoure
        ? `Dein Retourenlabel für die Rücksendung ${label.retoure}`
        : `Dein Retourenlabel (${label.shipment_number})`
    const einleitung = label.rma
      ? `<p>anbei das Retourenlabel für deine Reparatur <strong>${htmlSicher(label.rma)}</strong>. ` +
        `Bitte kleb das Label auf das Paket und leg einen Zettel mit der Nummer ` +
        `<strong>${htmlSicher(label.rma)}</strong> und einer kurzen Fehlerbeschreibung bei.</p>`
      : label.retoure
        ? `<p>deine Rücksendung <strong>${htmlSicher(label.retoure)}</strong>` +
          `${label.bestellung ? ` zur Bestellung ${htmlSicher(label.bestellung)}` : ''} ist genehmigt — anbei das ` +
          `Retourenlabel. Bitte pack die Ware gut ein (am besten in der Originalverpackung), kleb das Label ` +
          `auf das Paket und leg einen Zettel mit der Nummer <strong>${htmlSicher(label.retoure)}</strong> bei. ` +
          `Sobald das Paket bei uns eingegangen und geprüft ist, erstatten wir den Betrag.</p>`
        : '<p>anbei dein Retourenlabel.</p>'

    await sendMail({
      to: label.email,
      subject: betreff,
      html:
        `<p>Hallo ${htmlSicher(label.name)},</p>` +
        einleitung +
        `<p>Sendungsnummer: <strong>${htmlSicher(label.shipment_number)}</strong>.</p>` +
        (label.qr_link
          ? `<p>Alternativ ohne Ausdruck per QR-Code: <a href="${htmlSicher(label.qr_link)}">QR-Code öffnen</a></p>`
          : ''),
      attachments: payload.pdf_base64
        ? [{ filename: `Retourenlabel-${label.shipment_number}.pdf`, content: String(payload.pdf_base64) }]
        : undefined,
      bezug: label.repair_order_id
        ? { anlass: 'retourenlabel', modell: 'repair_order', recordId: label.repair_order_id }
        : label.retoure_id
          ? { anlass: 'retourenlabel', modell: 'retoure', recordId: label.retoure_id }
          : { anlass: 'retourenlabel', modell: 'sales_order', recordId: label.sales_order_id },
    })

    await sql`update return_labels set emailed_at = now() where id = ${labelId}`
    return `Retourenlabel an ${label.email} gesendet${label.rma ? ` (${label.rma})` : label.retoure ? ` (${label.retoure})` : ''}`
  },

  /** Eingangsbestätigung einer Rücksendeanfrage aus dem Portal (0119). */
  async send_return_request_email(payload) {
    const r = await retoureMailDaten(String(payload.retoure_id))
    if (!r) return 'Retoure nicht mehr vorhanden'
    if (!r.email) return 'Keine E-Mail-Adresse — nichts zu senden'
    await sendMail({
      to: r.email,
      subject: `Deine Rücksendeanfrage ${r.nummer} ist eingegangen`,
      html:
        `<p>Hallo ${htmlSicher(r.name)},</p>` +
        `<p>danke! Deine Rücksendeanfrage${r.bestellung ? ` zur Bestellung ${htmlSicher(r.bestellung)}` : ''} hat die ` +
        `Nummer <strong>${htmlSicher(r.nummer)}</strong>:</p>` +
        `<ul>${r.positionen.map((p) => `<li>${htmlSicher(`${p.menge} × ${p.bezeichnung}`)}</li>`).join('')}</ul>` +
        `<p>Wir prüfen die Anfrage und schicken dir das Retourenlabel per Mail. Bitte schick die Ware erst los, ` +
        `wenn du das Label hast.</p>`,
      bezug: { anlass: 'retoure_eingang', modell: 'retoure', recordId: String(payload.retoure_id) },
    })
    return `Eingangsbestätigung an ${r.email} gesendet (${r.nummer})`
  },

  /** Ablehnung einer Rücksendeanfrage mit Begründung (0119). */
  async send_return_rejected_email(payload) {
    const r = await retoureMailDaten(String(payload.retoure_id))
    if (!r) return 'Retoure nicht mehr vorhanden'
    if (!r.email) return 'Keine E-Mail-Adresse — nichts zu senden'
    await sendMail({
      to: r.email,
      subject: `Deine Rücksendeanfrage ${r.nummer}`,
      html:
        `<p>Hallo ${htmlSicher(r.name)},</p>` +
        `<p>leider können wir deine Rücksendeanfrage <strong>${htmlSicher(r.nummer)}</strong>` +
        `${r.bestellung ? ` zur Bestellung ${htmlSicher(r.bestellung)}` : ''} nicht annehmen.</p>` +
        (r.ablehnungsgrund ? `<p>${htmlSicher(r.ablehnungsgrund)}</p>` : '') +
        `<p>Bei Fragen antworte einfach auf diese Mail.</p>`,
      bezug: { anlass: 'retoure_ablehnung', modell: 'retoure', recordId: String(payload.retoure_id) },
    })
    return `Ablehnung an ${r.email} gesendet (${r.nummer})`
  },

  /**
   * Eingangsbestätigung einer Reparaturanfrage aus dem Kundenformular. Über
   * die Outbox, damit ein Mail-Ausfall die Anfrage nie verliert. Ohne
   * E-Mail (telefonisch erfasst) gibt es nichts zu senden — kein Fehler.
   */
  async send_repair_request_email(payload) {
    const vorgangId = String(payload.vorgang_id)
    const [v] = await sql<
      { number: string; zusatz: { email?: string; kontakt_name?: string } }[]
    >`select number, zusatz from vorgaenge where id = ${vorgangId}`
    if (!v) return 'Anfrage nicht mehr vorhanden'
    const email = String(v.zusatz?.email ?? '').trim()
    if (!email) return 'Keine E-Mail-Adresse — nichts zu senden'
    const name = String(v.zusatz?.kontakt_name ?? '').trim() || 'Kundin/Kunde'

    await sendMail({
      to: email,
      subject: `Deine Reparaturanfrage ${v.number} ist eingegangen`,
      html:
        `<p>Hallo ${htmlSicher(name)},</p>` +
        `<p>danke! Deine Reparaturanfrage ist bei uns eingegangen und hat die Nummer ` +
        `<strong>${htmlSicher(v.number)}</strong>.</p>` +
        `<p>Wir prüfen die Anfrage und melden uns mit einem Retourenlabel für den Versand ` +
        `oder mit einer Rückfrage. Bitte schick dein Board erst los, wenn du das Label hast.</p>`,
      bezug: { anlass: 'anfrage_bestaetigung', modell: 'vorgang', recordId: vorgangId },
    })
    return `Eingangsbestätigung an ${email} gesendet`
  },
} satisfies Record<JobKind, Handler>

export interface RunResult {
  ran: number
  succeeded: number
  /** Schreibjobs, die wegen „Shopify nur lesen“ bewusst nicht liefen. */
  uebersprungen: number
  failed: number
}

/**
 * Beleg, an dessen Verlauf ein Job-Fehler gehört. So sieht man am
 * Verkaufsauftrag bzw. an der Lieferung, dass die Rückmeldung hakt.
 */
async function originForJob(
  kind: string,
  payload: Record<string, unknown>,
): Promise<{ model: string; id: string } | null> {
  if (kind === 'shopify_tag_add' && payload.sales_order_id) {
    return { model: 'sales_order', id: String(payload.sales_order_id) }
  }
  if (kind === 'send_po_email' && payload.purchase_order_id) {
    return { model: 'purchase_order', id: String(payload.purchase_order_id) }
  }
  if (kind === 'shopify_fulfillment_create' && payload.shipment_id) {
    const [row] = await sql<{ picking_id: string | null }[]>`
      select picking_id from shipments where id = ${String(payload.shipment_id)}`
    if (row?.picking_id) return { model: 'stock_picking', id: row.picking_id }
  }
  if (kind === 'send_return_label_email' && payload.return_label_id) {
    const [row] = await sql<{ repair_order_id: string | null }[]>`
      select repair_order_id from return_labels where id = ${String(payload.return_label_id)}`
    if (row?.repair_order_id) return { model: 'repair_order', id: row.repair_order_id }
    const [rt] = await sql<{ retoure_id: string | null }[]>`
      select retoure_id from return_labels where id = ${String(payload.return_label_id)}`
    if (rt?.retoure_id) return { model: 'retoure', id: rt.retoure_id }
  }
  if (kind === 'send_repair_request_email' && payload.vorgang_id) {
    return { model: 'vorgang', id: String(payload.vorgang_id) }
  }
  if ((kind === 'send_return_request_email' || kind === 'send_return_rejected_email') && payload.retoure_id) {
    return { model: 'retoure', id: String(payload.retoure_id) }
  }
  if (kind === 'gmail_anhang_ablegen' && payload.anhang_id) {
    const [row] = await sql<{ thread_id: string }[]>`
      select n.thread_id from mail_anhaenge a join mail_nachrichten n on n.id = a.nachricht_id
      where a.id = ${String(payload.anhang_id)}`
    if (row) return { model: 'mail_thread', id: row.thread_id }
  }
  if (kind === 'gmail_senden' && payload.entwurf_id) {
    return { model: 'mail_entwurf', id: String(payload.entwurf_id) }
  }
  if ((kind === 'mail_uebersetzen' || kind === 'ki_mail_triage') && payload.nachricht_id) {
    const [row] = await sql<{ thread_id: string }[]>`
      select thread_id from mail_nachrichten where id = ${String(payload.nachricht_id)}`
    if (row) return { model: 'mail_thread', id: row.thread_id }
  }
  return null
}

/** Arbeitet fällige Jobs ab. Wird vom Cron-Endpunkt aufgerufen. */
/**
 * Zeitbudget je Lauf (0093): Vercel beendet die Funktion nach 60 s. Jobs,
 * die nach Ablauf des Budgets noch nicht begonnen haben, gehen zurück in die
 * Warteschlange statt mitten im Handler abgeschossen zu werden (Drive-
 * Ablagen und Mail-Anhänge dauern länger als ein Shopify-Aufruf).
 */
export const JOB_BUDGET_MS = 40_000

/**
 * Spuren (0109): „standard" arbeitet alles außer den KI-Jobs ab, „ki" nur
 * diese (Cron `?task=ki`). So hält ein Agentenlauf von einer halben Minute
 * weder Shopify-Meldungen noch den Mail-Versand auf — und umgekehrt.
 */
export type JobSpur = 'standard' | 'ki'

/**
 * Die KI-Spur beginnt Jobs nur in den ersten 15 s eines Laufs: ein
 * Agentenlauf darf danach noch bis zu ~45 s brauchen (ki/einkauf-agent.ts),
 * bevor Vercel die Funktion nach 60 s beendet.
 */
export const KI_SPUR_BUDGET_MS = 15_000

export async function runDueJobs(limit = 20, budgetMs = JOB_BUDGET_MS, spur: JobSpur = 'standard'): Promise<RunResult> {
  const beginn = Date.now()
  // Hängengebliebene Läufe (Prozessabbruch mitten im Handler) zurückholen.
  await sql`select reap_stuck_jobs()`

  // Peak-Modus (2026-11-29): läuft gerade ein Peak? Scheitert die Frage, gilt „nein" —
  // die Warteschlange darf an dieser Einstellung nie hängen bleiben.
  const { peakAktiv } = await import('@/modules/einstellungen/peak')
  const imPeak = Boolean(await peakAktiv().catch(() => null))

  // Jobs einzeln sperren, damit parallele Runner sich nicht in die Quere kommen.
  const jobs = await sql<
    { id: string; kind: string; payload: Record<string, unknown>; attempts: number; max_attempts: number }[]
  >`
    update integration_jobs
    set status = 'running', attempts = attempts + 1, started_at = now()
    where id in (
      select id from integration_jobs
      where status = 'pending' and next_run_at <= now()
        and (kind = any(${KI_SPUR_JOBS}::text[])) = ${spur === 'ki'}
        -- Peak-Modus (2026-11-29): Nebenarbeiten ruhen im Fenster und kommen danach von selbst dran.
        and not (${imPeak} and kind = any(${PEAK_PAUSE_JOBS}::text[]))
      -- Der Shop-Weg zuerst (Bestand, Bestellung nachziehen, Fulfillment), dann nach Alter.
      order by (kind = any(${VORRANG_JOBS}::text[])) desc, next_run_at
      limit ${limit}
      for update skip locked
    )
    returning id, kind, payload, attempts, max_attempts`

  let succeeded = 0
  let failed = 0
  let uebersprungen = 0

  for (const [i, job] of jobs.entries()) {
    if (Date.now() - beginn > budgetMs) {
      const rest = jobs.slice(i).map((j) => j.id)
      await sql`update integration_jobs
                set status = 'pending', attempts = greatest(attempts - 1, 0), started_at = null
                where id = any(${rest}::uuid[]) and status = 'running'`
      break
    }
    const handler = handlerFuer(job.kind)
    if (!handler) {
      await sql`update integration_jobs
                set status = 'failed', last_error = ${`Unbekannter Job-Typ: ${job.kind}`}
                where id = ${job.id}`
      failed++
      continue
    }

    try {
      const message = await handler(job.payload)
      // Schlüssel freigeben: „dedupe" heißt kein zweiter OFFENER Job — ein
      // erledigter darf einen wiederkehrenden Schlüssel nicht ewig blockieren.
      await sql`update integration_jobs
                set status = 'done', last_result = ${message}, last_error = null,
                    dedupe_key = null
                where id = ${job.id}`
      succeeded++
    } catch (err) {
      if (err instanceof ShopifyProbelauf) {
        // Probelauf: was gesendet worden wäre, steht im Protokoll (Debug-Box).
        // Wie „nur lesen" erledigt, nicht gescheitert — läuft nach dem
        // Scharfschalten nicht nach.
        uebersprungen++
        await sql`update integration_jobs
                  set status = 'done', last_result = ${err.message}, last_error = null, dedupe_key = null
                  where id = ${job.id}`
        continue
      }
      if (err instanceof ShopifyNurLesen) {
        // Staging: der Shop soll nicht beschrieben werden. Der Job ist damit
        // erledigt, nicht gescheitert — er darf nach dem Umschalten NICHT
        // nachlaufen (die Bestellung ist bis dahin im Altsystem erledigt).
        // Sichtbar bleibt es am Beleg und im Job-Monitor.
        uebersprungen++
        await sql`update integration_jobs
                  set status = 'done', last_result = ${`Übersprungen: ${err.message}`},
                      last_error = null, dedupe_key = null
                  where id = ${job.id}`
        const origin = await originForJob(job.kind, job.payload)
        if (origin) {
          await sql`select log_event(${origin.model}, ${origin.id}, 'info',
            ${`${job.kind} übersprungen — Shopify steht auf „nur lesen"`})`
        }
        continue
      }

      // Drosselung beim Bestandsabgleich (Entscheidungslog 2026-11-28): kein
      // Fehlschlag — in fünf Sekunden noch einmal, ohne einen Versuch zu
      // verbrauchen. Mit der Staffel unten wartete ein gedrosselter Stopp
      // eine Minute, beim zweiten Mal fünf; im Modus „feste Menge" verkauft
      // der Shop so lange weiter.
      if (
        job.kind === 'shopify_inventory_push' && err instanceof ShopifyError && err.retryable &&
        /thrott|429/i.test(err.message)
      ) {
        uebersprungen++
        await sql`
          update integration_jobs set
            status = 'pending', attempts = greatest(attempts - 1, 0), started_at = null,
            last_error = 'Shop drosselt — neuer Anlauf in fünf Sekunden',
            next_run_at = now() + interval '5 seconds'
          where id = ${job.id}`
        continue
      }

      failed++
      const message = err instanceof Error ? err.message : String(err)
      const permanent =
        (err instanceof ShopifyError && !err.retryable) || job.attempts >= job.max_attempts
      const delay = BACKOFF_MINUTES[Math.min(job.attempts - 1, BACKOFF_MINUTES.length - 1)]

      await sql`
        update integration_jobs set
          status = ${permanent ? 'failed' : 'pending'},
          last_error = ${message},
          next_run_at = now() + make_interval(mins => ${delay}),
          dedupe_key = case when ${permanent} then null else dedupe_key end
        where id = ${job.id}`

      // Fehler auch am betroffenen Beleg sichtbar machen.
      const origin = await originForJob(job.kind, job.payload)
      if (origin) {
        await sql`select log_event(${origin.model}, ${origin.id}, 'error',
          ${`${job.kind} fehlgeschlagen (Versuch ${job.attempts}/${job.max_attempts}): ${message.slice(0, 300)}`})`
      }
    }
  }

  return { ran: jobs.length, succeeded, failed, uebersprungen }
}

/** Stellt einen fehlgeschlagenen Job zur erneuten Ausführung ein. */
export async function retryJob(jobId: string): Promise<void> {
  await sql`
    update integration_jobs
    set status = 'pending', attempts = 0, next_run_at = now(), last_error = null
    where id = ${jobId} and status = 'failed'`
}

/** Holt einen hängengebliebenen 'running'-Job von Hand zurück in die Queue. */
export async function resetRunningJob(jobId: string): Promise<void> {
  await sql`
    update integration_jobs
    set status = 'pending', next_run_at = now(), last_error = 'Manuell zurückgesetzt'
    where id = ${jobId} and status = 'running'`
}

/** Daten für die Retouren-Mails: Empfänger aus Anfrage, Bestellung oder Kontakt. */
async function retoureMailDaten(id: string): Promise<
  | {
      nummer: string
      email: string | null
      name: string
      bestellung: string | null
      ablehnungsgrund: string | null
      positionen: { menge: number; bezeichnung: string }[]
    }
  | null
> {
  const [r] = await sql<
    { nummer: string; email: string | null; name: string | null; bestellung: string | null; ablehnungsgrund: string | null }[]
  >`
    select r.nummer, coalesce(r.email, so.ship_email, p.email) as email,
           coalesce(so.ship_name, p.name) as name, so.shopify_order_name as bestellung, r.ablehnungsgrund
    from retouren r
    join sales_orders so on so.id = r.sales_order_id
    join partners p on p.id = r.partner_id
    where r.id = ${id}`
  if (!r) return null
  const positionen = await sql<{ menge: number; bezeichnung: string }[]>`
    select menge::float as menge, bezeichnung from retoure_positionen where retoure_id = ${id} order by sequence`
  return { ...r, name: r.name ?? 'Kundin/Kunde', positionen }
}
