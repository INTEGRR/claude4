import { requireArea } from '@/modules/auth'
import { canAccess } from '@/modules/auth/permissions'
import { BereichsLink } from '@/components/bereichs-link'
import Link from 'next/link'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Badge, Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { dateTime, plural } from '@/modules/shared/format'
import { dhlConfigured, productForCountry } from '@/modules/versand/dhl'
import { bekannteLaender, brauchtZoll, istBekanntesLand } from '@/modules/versand/dhl-codes'
import { hatLuecke, hsVorschlag, lueckenText, zollLuecken } from '@/modules/versand/zoll-vorschlag'
import { sammelMarken } from '@/modules/versand/kommissionieren'
import { gelabeltNichtAusgebucht } from '@/modules/versand/gelabelt'
import { angehalteneLieferungen } from '@/modules/versand/angehalten'
import { adressAenderungenNachLabel, adressKlaerfaelle } from '@/modules/versand/adress-eingang'
import { VERSANDBEREIT_DECKEL, type VersandbereitListe, versandbereitGeladen, versandbereitListe } from '@/modules/versand/regeln'
import { produktBaum, versandbereitEintraege } from '@/modules/versand/versandbereit-eintraege'
import { VERSANDBEREIT } from '@/modules/versand/versandbereit-definition'
import { DHL_PRODUKTE } from '@/modules/versand/dhl-produkte'
import { fremdeAus, leseAdresse, mitFilter, schreibeAdresse } from '@/modules/listen/adresse'
import { filtere, sortiere } from '@/modules/listen/auswerten'
import { schemaVon } from '@/modules/listen/typen'
import { istGefiltert } from '@/modules/listen/zustand'
import { einstellung } from '@/modules/einstellungen/lesen'
import { Filterleiste, SortKopf, SortWahl } from '@/components/filterleiste'
import { MASSENDRUCK_LIMIT } from '@/modules/versand/massendruck-logik'
import {
  adresseFreigeben,
  adresseHinweisErledigt,
  artikelgewichtSetzen,
  cancelLabel,
  createLabel,
  zolldokumentDrucken,
  gelabelteAusbuchen,
  gewichteAusShopify,
  massLabels,
  refreshTracking,
  zolldatenSetzen,
} from './actions'
import { AuswahlAlle, AuswahlBereich, PackzettelLeiste } from './packzettel-auswahl'
import { VersandbereitZeileZellen } from './versandbereit-zeile'
import { ZollAbfrage } from '@/components/zoll-abfrage'
import { Auswahl } from '@/components/auswahl'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { Seiten } from '@/components/seiten'
import { Schnellsuche } from '@/components/schnellsuche'
import { suchbegriff, textPasst } from '@/modules/shared/schnellsuche'

export const dynamic = 'force-dynamic'

/**
 * Filterleiste (2026-12-06): gerendert werden höchstens so viele Zeilen —
 * jede trägt ein Label-Formular. Zähler und Filter rechnen über alle
 * geladenen; darüber steht ein Hinweis. Keine eigene Blätterei (`seite`
 * gehört den Sendungen).
 */
const ANZEIGE_GRENZE = 200

/** Erster Wert eines Adressparameters (doppelte Parameter brachen früher die Seite). */
const eins = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? ''

export default async function VersandPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await requireArea('versand')
  // Werker-Sicht (2026-11-29): Links und Beträge nur, wo die Rolle das Ziel sehen darf.
  const siehtKontakte = canAccess(user.rollen, 'kontakte', user.befugnisse)
  const siehtKosten = canAccess(user.rollen, 'kosten', user.befugnisse)
  const siehtProdukte = canAccess(user.rollen, 'produkte', user.befugnisse)
  const params = await searchParams
  // Filterleiste (Entscheidungslog 2026-12-06): per Einstellung, Standard aus.
  // Aus = die Seite wie bisher (GET-Formular mit vier Feldern).
  const leisteAn = (await einstellung<{ versand?: boolean }>('filterleiste')).versand === true
  const filter = {
    nurEinzelposition: eins(params.einzel) === 'on',
    sku: eins(params.sku),
    land: eins(params.land),
    produkt: eins(params.produkt),
  }
  let gefiltert = Object.values(filter).some(Boolean)
  // Alle versandbereiten Lieferungen bis zum Deckel (2026-12-06) — früher
  // still die 200 frühesten, gefiltert erst danach.
  let liste: VersandbereitListe
  let leiste: Awaited<ReturnType<typeof filterleisteLaden>> | null = null
  if (leisteAn) {
    leiste = await filterleisteLaden(params)
    liste = leiste.geladen
    gefiltert = istGefiltert(leiste.zustand)
  } else {
    liste = await versandbereitListe(filter)
  }
  const ready = liste.zeilen
  const eintragJe = new Map((leiste?.angezeigt ?? []).map((e) => [e.id, e]))
  // Massendruck (2026-12-06): genau die angezeigten ohne Label, in
  // Anzeige-Reihenfolge — die IDs gehen mit, der Server prüft jede neu.
  const ohneLabel = ready.filter((r) => Number(r.shipment_count) === 0)
  const fuerMassendruck = ohneLabel.slice(0, MASSENDRUCK_LIMIT)
  // Kommissionier-Marken (0091): Zettel gedruckt, wird gesammelt, kommissioniert.
  const marken = await sammelMarken(ready.map((r) => r.picking_id))
  // Kunde als Weg zum Kontakt (Betreiber 2026-10-01): die Sicht
  // shipping_ready trägt nur den Namen — die Partner-IDs kommen in EINER
  // Abfrage über alle Zeilen dazu, nicht je Zeile.
  const partnerJeLieferung = new Map(
    (ready.length === 0
      ? []
      : await sql<{ id: string; partner_id: string | null }[]>`
          select id, partner_id from stock_pickings
          where id = any(${ready.map((r) => r.picking_id)}::uuid[])`
    ).map((p) => [p.id, p.partner_id]),
  )
  // Live gezählt: was noch auf Ware wartet, erscheint von selbst, sobald
  // Bestand gebucht ist (Live-Reservierung, Migration 0086).
  const [{ wartend }] = await sql<{ wartend: number }[]>`
    select count(*)::int as wartend
    from stock_pickings p join operation_types ot on ot.id = p.operation_type_id
    where ot.kind = 'delivery' and p.state in ('waiting', 'confirmed')`
  // Label da, Ware nicht ausgebucht (Entscheidungslog 2026-10-01): aus der
  // Zeit, als Ausbuchen ein Haken war, oder bewusst „nur Label".
  // Im Shop angehalten (0134): fehlen in „Versandbereit", stehen hier mit Grund.
  const angehalten = await angehalteneLieferungen()
  const adresseKlaeren = await adressKlaerfaelle()
  const nachLabel = await adressAenderungenNachLabel()
  const gelabelt = await gelabeltNichtAusgebucht()
  const gelabeltIds = new Set(gelabelt.map((g) => g.picking_id))
  // Artikel ohne Gewicht in versandbereiten Lieferungen (2026-10-01): aus
  // Shopify nicht übernommen — ohne Gewicht stimmen Paketgewicht und
  // DHL-Produkt nicht. Hier direkt setzen oder aus Shopify holen.
  const ohneGewicht = await sql<{ variant_id: string; artikel: string; sku: string | null; lieferungen: number }[]>`
    select pv.id as variant_id, variant_display_name(pv.id) as artikel, pv.sku,
           count(distinct p.id)::int as lieferungen
    from stock_pickings p
    join operation_types ot on ot.id = p.operation_type_id and ot.kind = 'delivery'
    join stock_moves m on m.picking_id = p.id and m.state <> 'cancel'
    join product_variants pv on pv.id = m.variant_id
    join product_templates pt on pt.id = pv.template_id
    where p.state in ('assigned', 'confirmed', 'waiting') and coalesce(pt.weight_g, 0) <= 0
    group by pv.id, pv.sku
    order by count(distinct p.id) desc, 2
    limit 30`

  // Zolldaten fehlen (2026-12-02): Artikel in offenen Drittland-Lieferungen
  // (Schweiz, UK …) ohne Zolltarifnummer, Herkunftsland oder Gewicht — das
  // Zolldokument (CN23) braucht sie. Hier direkt nachtragen, mit Vorschlag.
  const drittlandZeilen = await sql<
    { template_id: string; artikel: string; land: string; picking_id: string; hs_code: string | null; country_of_origin: string | null; weight_g: number | null }[]
  >`
    select distinct pt.id as template_id, pt.name as artikel, coalesce(so.ship_country_code, part.country_code, 'DE') as land,
           p.id as picking_id, pt.hs_code, pt.country_of_origin, pt.weight_g
    from stock_pickings p
    join operation_types ot on ot.id = p.operation_type_id and ot.kind = 'delivery'
    left join sales_orders so on so.id = p.origin_id and p.origin_model = 'sales_order'
    left join partners part on part.id = p.partner_id
    join stock_moves m on m.picking_id = p.id and m.state <> 'cancel'
    join product_variants pv on pv.id = m.variant_id
    join product_templates pt on pt.id = pv.template_id
    where p.state in ('assigned', 'confirmed', 'waiting')
      and coalesce(so.ship_country_code, part.country_code, 'DE') not in ('DE', 'DEU')`
  const zollJeArtikel = new Map<string, { template_id: string; artikel: string; laender: Set<string>; lieferungen: Set<string>; luecke: ReturnType<typeof zollLuecken>; hs_code: string | null; country_of_origin: string | null }>()
  for (const z of drittlandZeilen) {
    if (!brauchtZoll(z.land)) continue
    const luecke = zollLuecken(z, istBekanntesLand)
    if (!hatLuecke(luecke)) continue
    const e = zollJeArtikel.get(z.template_id) ?? { template_id: z.template_id, artikel: z.artikel, laender: new Set<string>(), lieferungen: new Set<string>(), luecke, hs_code: z.hs_code, country_of_origin: z.country_of_origin }
    e.laender.add(z.land.toUpperCase())
    e.lieferungen.add(z.picking_id)
    zollJeArtikel.set(z.template_id, e)
  }
  const ohneZolldaten = [...zollJeArtikel.values()].sort((a, b) => b.lieferungen.size - a.lieferungen.size || a.artikel.localeCompare(b.artikel))
  const laender = bekannteLaender()

  // Seitenaufteilung (F3, 2026-10-18: 10/25/100 wählbar) — nur die
  // Sendungshistorie; Versandbereit und „Gewichte fehlen" sind Arbeitslisten.
  const seite = seitenParameter(params)
  const shipments = await sql<
    {
      id: string
      shipment_number: string
      state: string
      tracking_url: string
      hat_label: boolean
      hat_zoll: boolean
      dhl_product: string
      created_at: string
      picking_number: string | null
      picking_id: string | null
      repair_id: string | null
      repair_number: string | null
      ohne_auftrag: boolean
      referenz: string | null
      customer: string | null
      customer_id: string | null
      shopify_fulfillment_id: string | null
      last_event: { description?: string } | null
      last_tracking_check: string | null
      ersatz_moeglich: boolean
      gesamt: number
    }[]
  >`
    select count(*) over ()::int as gesamt, s.id, s.shipment_number, s.state, s.tracking_url, s.dhl_product,
           (s.label_pdf is not null or s.label_path is not null) as hat_label,
           s.zoll_pdf is not null as hat_zoll,
           s.created_at, p.number as picking_number, p.id as picking_id,
           r.id as repair_id, r.number as repair_number,
           coalesce(part.name, rpart.name, mpart.name) as customer, coalesce(part.id, rpart.id, mpart.id) as customer_id,
           s.partner_id is not null as ohne_auftrag, s.referenz,
           s.shopify_fulfillment_id,
           s.last_tracking_event as last_event,
           s.last_tracking_check,
           -- Ersatz-Label (2026-10-01): jüngste stornierte Sendung einer
           -- ausgebuchten Lieferung, die keine gültige Sendung mehr hat.
           (s.state = 'cancelled' and p.state = 'done'
            and not exists (select 1 from shipments x
                            where x.picking_id = s.picking_id
                              and (x.state not in ('cancelled', 'failure') or x.created_at > s.created_at))
           ) as ersatz_moeglich
    from shipments s
    -- Eine Sendung gehört zu einer Lieferung ODER zu einer Reparatur (0081).
    left join stock_pickings p on p.id = s.picking_id
    left join partners part on part.id = p.partner_id
    left join repair_orders r on r.id = s.repair_order_id
    left join partners rpart on rpart.id = r.partner_id
    -- … oder direkt zu einem Kontakt: Label ohne Auftrag (0165).
    left join partners mpart on mpart.id = s.partner_id
    left join sales_orders sso on sso.id = s.sales_order_id
    -- Schnellsuche der Karte (Schritt 5): eigener Parameter sq — q gehört Versandbereit.
    where ${textPasst(suchbegriff(params.sq), [
      sql`s.shipment_number`, sql`p.number`, sql`r.number`, sql`part.name`, sql`rpart.name`,
      sql`mpart.name`, sql`s.referenz`,
      sql`sso.number`, sql`sso.shopify_order_name`,
    ])}
    order by s.created_at desc
    limit ${seite.limit} offset ${seite.offset}`
  const gesamt = gesamtAus(shipments)

  const configured = dhlConfigured()

  return (
    <>
      <PageHeader
        title="Versand"
        subtitle="Fertige Aufträge etikettieren, Sendungen verfolgen"
        actions={
          <>
            {/* Verbindungszustand des Geräts: Leuchte plus Wort, in beiden Richtungen sichtbar. */}
            <span className="actions nowrap" style={{ gap: 6, flexWrap: 'nowrap' }}>
              <span className={configured ? 'led ok' : 'led warn'} />
              <span className="mono-label">
                {configured ? 'DHL verbunden' : 'DHL nicht konfiguriert'}
              </span>
            </span>
            <Link title="Öffnet den Arbeitsvorrat zum Kommissionieren." className="btn" href="/kommissionieren">Kommissionieren</Link>
            <Link title="Erstellt ein DHL-Label an einen Kontakt, ohne Lieferung und ohne Auftrag." className="btn" href="/versand/label">Label ohne Auftrag</Link>
            <Link title="Öffnet die Retouren und Retourenlabels." className="btn" href="/versand/retouren">Retourenlabels</Link>
            <ActionButton title="Fragt bei DHL den Status der offenen Sendungen ab." action={refreshTracking}>Tracking aktualisieren</ActionButton>
          </>
        }
      />

      {!configured && (
        <div className="notice warn">
          DHL ist noch nicht konfiguriert. Hinterlege API-Key, GKP-Zugangsdaten und Abrechnungsnummer
          als Umgebungsvariablen (siehe <code className="mono">.env.example</code>), dann lassen sich hier Labels erzeugen.
        </div>
      )}

      {gelabelt.length > 0 && (
        <div className="notice warn">
          <ActionForm action={gelabelteAusbuchen}>
            <div className="row" style={{ alignItems: 'center', gap: 12 }}>
              <div>
                {plural(gelabelt.length, 'Lieferung hat', 'Lieferungen haben')} ein Label, {gelabelt.length === 1 ? 'ist' : 'sind'} aber noch nicht ausgebucht — Lager
                und Shopify wissen nichts vom Versand (
                {gelabelt.slice(0, 5).map((g, i) => (
                  <span key={g.picking_id}>
                    {i > 0 && ', '}
                    <Link className="mono" href={`/lager/${g.picking_id}`}>{g.picking_number}</Link>
                  </span>
                ))}
                {gelabelt.length > 5 ? ' …' : ''}).
              </div>
              <div className="shrink">
                <button title="Bucht alle gelabelten Lieferungen aus und meldet die Sendungen an Shopify." className="primary small" type="submit">Alle ausbuchen</button>
              </div>
            </div>
          </ActionForm>
        </div>
      )}

      {adresseKlaeren.length > 0 && (
        <Card title={`Adresse klären (${adresseKlaeren.length})`} tight>
          <p className="muted small" style={{ margin: '8px 12px' }}>
            Die Eingangsprüfung beanstandet diese Lieferadressen — die Aufträge sind angehalten und fehlen unter
            „Versandbereit". Bitte den Kunden kontaktieren. Hat er die Adresse bestätigt oder ist die Beanstandung
            unkritisch, gibt „Trotzdem freigeben" den Auftrag mit der Adresse, wie sie ist, zum Versand frei.
          </p>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Auftrag</th>
                  <th>Empfänger</th>
                  <th>Was fehlt</th>
                  <th>Geprüft</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {adresseKlaeren.map((a) => (
                  <tr key={a.id}>
                    <td><Link href={`/verkauf/${a.id}`} className="mono">{a.name}</Link></td>
                    <td>
                      {a.kunde}
                      <div className="muted small">{a.adresse}</div>
                    </td>
                    <td className="small">{a.mangel}</td>
                    <td className="nowrap">{dateTime(a.seit)}</td>
                    <td>
                      <ActionButton
                        className="small"
                        action={adresseFreigeben.bind(null, a.id)}
                        title="Gibt den Auftrag trotz Beanstandung zum Versand frei — das Label entsteht mit der Adresse, wie sie ist."
                      >
                        Trotzdem freigeben
                      </ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {nachLabel.length > 0 && (
        <Card title={`Adresse nach dem Label geändert (${nachLabel.length})`} tight>
          <p className="muted small" style={{ margin: '8px 12px' }}>
            Die Adresse wurde in Shopify geändert, nachdem das Label erstellt war — KRNL hat sie nicht übernommen.
            Paket prüfen; bei Bedarf Label stornieren und neu erstellen.
          </p>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Auftrag</th>
                  <th>Änderung</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {nachLabel.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link href={`/verkauf/${a.id}`} className="mono">{a.name}</Link>
                      <div className="muted small">{a.kunde}</div>
                    </td>
                    <td className="small">{a.aenderung}</td>
                    <td>
                      <ActionButton
                        className="small"
                        action={adresseHinweisErledigt.bind(null, a.id)}
                        title="Hakt den Hinweis ab — Adresse und Label bleiben, wie sie sind."
                      >
                        Erledigt
                      </ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {ohneGewicht.length > 0 && (
        <Card title={`Gewichte fehlen (${ohneGewicht.length}${ohneGewicht.length === 30 ? '+' : ''})`} tight>
          <div style={{ padding: '10px 12px' }}>
            <p className="muted small" style={{ marginTop: 0 }}>
              Diese Artikel in offenen Lieferungen haben kein Gewicht — Paketgewicht und DHL-Produkt
              stimmen sonst nicht. Gewicht je Stück in Gramm setzen (gilt für den Artikel) oder aus
              Shopify übernehmen (nur wo KRNL noch keines hat).
            </p>
            <ActionForm action={gewichteAusShopify}>
              <button title="Übernimmt fehlende Artikelgewichte aus Shopify (dort nur lesend)." className="small" type="submit">Gewichte aus Shopify übernehmen</button>
            </ActionForm>
          </div>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Artikel</th>
                  <th>SKU</th>
                  <th className="num">Lieferungen</th>
                  <th style={{ width: 240 }}>Gewicht je Stück</th>
                </tr>
              </thead>
              <tbody>
                {ohneGewicht.map((a) => (
                  <tr key={a.variant_id}>
                    <td><BereichsLink darf={siehtProdukte} href={`/produkte/variante/${a.variant_id}`}>{a.artikel}</BereichsLink></td>
                    <td className="mono small">{a.sku ?? '—'}</td>
                    <td className="num">{a.lieferungen}</td>
                    <td>
                      <ActionForm action={artikelgewichtSetzen}>
                        <input type="hidden" name="variant_id" value={a.variant_id} />
                        <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                          <div className="shrink" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            <input
                              name="weight_g"
                              inputMode="numeric"
                              required
                              aria-label={`Gewicht von ${a.artikel} in Gramm`}
                              style={{ width: 84 }}
                            />
                            <span className="mono-label">g</span>
                          </div>
                          <div className="shrink">
                            <button title="Speichert das Gewicht je Stück am Artikel; gilt für alle Varianten." className="small" type="submit">Speichern</button>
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

      {ohneZolldaten.length > 0 && (
        <Card title={`Zolldaten fehlen (${ohneZolldaten.length})`} tight>
          <p className="muted small" style={{ margin: '10px 12px' }}>
            Diese Artikel stecken in offenen Paketen in Drittländer (Schweiz, UK …). Das Zolldokument (CN23) braucht
            je Artikel die Zolltarifnummer (HS-Code) und das Herkunftsland — ohne sie geht das Label zwar raus, der
            Zoll kann das Paket aber aufhalten. Vorgeschlagene Werte sind ein Ausgangspunkt: bitte prüfen, für die
            Angaben haftet der Absender. Gilt für alle Varianten des Artikels.
          </p>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Artikel</th>
                  <th>Fehlt</th>
                  <th className="num">Pakete</th>
                  <th style={{ width: 420 }}>Zolltarifnummer · Herkunftsland</th>
                </tr>
              </thead>
              <tbody>
                {ohneZolldaten.map((a) => {
                  const vorschlag = a.luecke.hs ? hsVorschlag(a.artikel) : null
                  return (
                    <tr key={a.template_id}>
                      <td>
                        <BereichsLink darf={siehtProdukte} href={`/produkte/${a.template_id}`}>{a.artikel}</BereichsLink>
                        <div className="muted small">nach {[...a.laender].sort().join(', ')}</div>
                      </td>
                      <td className="small">{lueckenText(a.luecke)}</td>
                      <td className="num">{a.lieferungen.size}</td>
                      <td>
                        {a.luecke.hs || a.luecke.herkunft ? (
                          <ActionForm action={zolldatenSetzen}>
                            <input type="hidden" name="template_id" value={a.template_id} />
                            <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                              <div className="shrink">
                                <input
                                  name="hs_code"
                                  inputMode="numeric"
                                  required
                                  defaultValue={a.hs_code ?? vorschlag?.code ?? ''}
                                  placeholder="z. B. 847160"
                                  aria-label={`Zolltarifnummer von ${a.artikel}`}
                                  title="Zolltarifnummer (HS-Code), 6 bis 11 Ziffern."
                                  className="mono"
                                  style={{ width: 110 }}
                                />
                              </div>
                              <div className="shrink">
                                <Auswahl
                                  name="country_of_origin"
                                  defaultValue={a.country_of_origin && istBekanntesLand(a.country_of_origin) ? a.country_of_origin : ''}
                                  required
                                  style={{ width: 96 }}
                                >
                                  <option value="">Land …</option>
                                  {laender.map((l) => (
                                    <option key={l} value={l}>{l}</option>
                                  ))}
                                </Auswahl>
                              </div>
                              <div className="shrink">
                                <button title="Speichert Zolltarifnummer und Herkunftsland am Artikel; gilt für alle Varianten." className="small" type="submit">Speichern</button>
                              </div>
                            </div>
                            {vorschlag && (
                              <div className="muted small" style={{ marginTop: 4 }}>
                                Vorschlag: {vorschlag.code} — {vorschlag.text}. Bitte prüfen.
                              </div>
                            )}
                          </ActionForm>
                        ) : (
                          <span className="muted small">Gewicht oben unter „Gewichte fehlen" setzen.</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {angehalten.length > 0 && (
        <Card title={`Angehalten oder unbezahlt (${angehalten.length})`} tight>
          <p className="muted small" style={{ margin: '8px 12px' }}>
            Diese Bestellungen sind im Shop angehalten oder noch nicht bezahlt und deshalb nicht versandbereit. Die
            Ware bleibt reserviert. Nach Freigabe in Shopify bzw. Zahlungseingang erscheinen sie von selbst unter
            „Versandbereit".
          </p>
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Lieferung</th>
                  <th>Auftrag</th>
                  <th>Kunde</th>
                  <th>Grund</th>
                  <th>Seit</th>
                </tr>
              </thead>
              <tbody>
                {angehalten.map((a) => (
                  <tr key={a.picking_id}>
                    <td><Link href={`/lager/${a.picking_id}`} className="mono">{a.picking_number}</Link></td>
                    <td>
                      <Link href={`/verkauf/${a.sales_order_id}`} className="mono">{a.auftrag}</Link>
                      {a.shopify ? <span className="muted small"> {a.shopify}</span> : null}
                    </td>
                    <td>{a.partner_id ? <BereichsLink darf={siehtKontakte} href={`/kontakte/${a.partner_id}`}>{a.kunde ?? '—'}</BereichsLink> : '—'}</td>
                    <td>{[a.grund, a.notiz].filter(Boolean).join(': ') || 'ohne Angabe'}</td>
                    <td className="nowrap">{a.seit ? dateTime(a.seit) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {wartend > 0 && (
        <div className="notice">
          {plural(wartend, 'Lieferung wartet', 'Lieferungen warten')} auf Ware. Sie erscheinen hier von selbst, sobald Bestand
          gebucht ist (Wareneingang, Inventur, Fertigmeldung, Storno) —{' '}
          <Link href="/lager?art=delivery">Warenausgänge ansehen</Link>.
        </div>
      )}

      {/* Der Schlüssel leert die Packzettel-Auswahl bei jeder Filteränderung —
          sonst blieben Haken an Zeilen, die nicht mehr angezeigt werden. */}
      <AuswahlBereich schluessel={leiste ? `leiste?${leiste.abfrage}` : ''} ids={ready.map((r) => r.picking_id)}>
      <Card
        title={
          gefiltert
            ? `Versandbereit (${leiste ? leiste.treffer : ready.length} von ${liste.gesamt})`
            : `Versandbereit (${liste.gesamt})`
        }
        tight
      >
        {liste.gekappt && (
          <div className="notice warn" role="status" style={{ margin: '10px 12px 0' }}>
            Es sind {liste.gesamt.toLocaleString('de-DE')} Lieferungen versandbereit — angezeigt und gefiltert werden nur
            die {VERSANDBEREIT_DECKEL.toLocaleString('de-DE')} mit dem frühesten Termin. Spätere fehlen in dieser Liste
            und im Massendruck, bis die vorderen versandt sind.
          </div>
        )}
        {leiste ? (
          <Filterleiste
            definition={VERSANDBEREIT}
            pfad="/versand"
            zeilen={leiste.eintraege}
            treffer={leiste.treffer}
            zustand={leiste.zustand}
            fremde={leiste.fremde}
            ignoriert={leiste.ignoriert}
            produktBaum={leiste.baum}
            einheit={['Lieferung', 'Lieferungen']}
          />
        ) : (
          // Filter als GET-Formular: die Adresszeile IST der Filterzustand,
          // und der Massendruck druckt exakt diese Liste.
          <form method="get" className="row" style={{ padding: '10px 12px 0', alignItems: 'flex-end' }}>
            <label title="Zeigt nur Lieferungen mit genau einer Position." className="field shrink" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" name="einzel" defaultChecked={filter.nurEinzelposition} />
              <span>nur Einzelposition</span>
            </label>
            <label className="field shrink">
              <span>SKU enthält</span>
              <input className="mono" name="sku" defaultValue={filter.sku} placeholder="z. B. KC-" style={{ width: 120 }} />
            </label>
            <label className="field shrink">
              <span>Land</span>
              <input className="mono" name="land" defaultValue={filter.land} placeholder="DE" maxLength={2} style={{ width: 60 }} />
            </label>
            <label className="field shrink">
              <span>Produkt (laut Regel)</span>
              <Auswahl name="produkt" className="mono" defaultValue={filter.produkt} style={{ width: 130 }}>
                <option value="">alle</option>
                {DHL_PRODUKTE.map((p) => (
                  <option key={p.code} value={p.code}>{p.code}</option>
                ))}
              </Auswahl>
            </label>
            <div className="shrink field">
              <button title="Filtert die Liste nach diesen Angaben." className="small" type="submit">Filtern</button>
            </div>
            {gefiltert && (
              <div className="shrink field">
                <Link title="Hebt alle Filter auf und zeigt wieder die ganze Liste." className="btn small" href="/versand">Zurücksetzen</Link>
              </div>
            )}
          </form>
        )}
        {leiste && leiste.treffer > ANZEIGE_GRENZE && (
          <div className="notice warn" role="status" style={{ margin: '10px 12px 0' }}>
            {ANZEIGE_GRENZE} von {leiste.treffer.toLocaleString('de-DE')} angezeigt — Filter eingrenzen. Massendruck und
            Packzettel nehmen nur die angezeigten.
          </div>
        )}
        {ready.length === 0 ? (
          <Empty>
            {leiste && gefiltert
              ? 'Keine Lieferung passt. Filter lockern oder „Filter zurücksetzen".'
              : gefiltert
                ? 'Kein Treffer für diese Filter.'
                : 'Nichts versandbereit. Lieferungen erscheinen hier, sobald sie reserviert sind und keine Fertigungsaufträge mehr offen sind.'}
          </Empty>
        ) : (
          <>
          <PackzettelLeiste />
          {leiste && <SortWahl definition={VERSANDBEREIT} pfad="/versand" zustand={leiste.zustand} fremde={leiste.fremde} />}
          <TableWrap karten={!!leiste}>
            <table>
              <thead>
                {leiste ? (
                  <tr>
                    <th style={{ width: 28 }}>
                      <AuswahlAlle />
                    </th>
                    {(
                      [
                        ['lieferung', 'Lieferung', ''],
                        ['auftrag', 'Auftrag', ''],
                        ['kunde', 'Kunde', ''],
                        ['positionen', 'Positionen', ''],
                        ['ziel', 'Ziel', ''],
                        ['gewicht', 'Versandgewicht', 'num'],
                        ['methode', 'Versandmethode', ''],
                      ] as const
                    ).map(([k, label, klasse]) => (
                      <th key={k} className={klasse || undefined}>
                        <SortKopf definition={VERSANDBEREIT} pfad="/versand" zustand={leiste.zustand} fremde={leiste.fremde} schluessel={k}>
                          {label}
                        </SortKopf>
                      </th>
                    ))}
                    <th style={{ width: 360 }}>Label</th>
                  </tr>
                ) : (
                  <tr>
                    <th style={{ width: 28 }}>
                      <AuswahlAlle />
                    </th>
                    <th>Lieferung</th>
                    <th>Auftrag</th>
                    <th>Kunde</th>
                    <th>Ziel</th>
                    <th className="num">Gewicht</th>
                    <th style={{ width: 360 }}>Label</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {ready.map((r) => {
                  const eintrag = eintragJe.get(r.picking_id)
                  return (
                    <VersandbereitZeileZellen
                      key={r.picking_id}
                      r={r}
                      eintrag={eintrag}
                      // Ohne Regel die Rückfallebene — mit der Filterleiste nach
                      // derselben Länderformel wie das Label.
                      produktVorschlag={eintrag ? eintrag.methode : (r.vorschlag?.product ?? productForCountry(r.ship_country_code))}
                      marke={marken.get(r.picking_id)}
                      partnerId={partnerJeLieferung.get(r.picking_id)}
                      configured={configured}
                      ausbuchbar={gelabeltIds.has(r.picking_id)}
                      siehtKosten={siehtKosten}
                    />
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
          </>
        )}
        {fuerMassendruck.length > 0 && (
          <div style={{ padding: '0 12px 12px' }}>
            {/* Der Massendruck schickt die IDs der angezeigten Lieferungen ohne
                Label mit (2026-12-06) — gedruckt wird nur, was hier steht; was
                inzwischen nicht mehr passt, überspringt der Server und nennt es. */}
            <ActionForm action={massLabels}>
              {fuerMassendruck.map((r) => (
                <input key={r.picking_id} type="hidden" name="ids" value={r.picking_id} />
              ))}
              <div className="row" style={{ alignItems: 'center', gap: 12 }}>
                <div className="shrink">
                  <button
                    title={`Erstellt DHL-Labels für die angezeigten Lieferungen ohne Label (von oben, höchstens ${MASSENDRUCK_LIMIT}), bucht aus und meldet an Shopify.`}
                    className="primary"
                    type="submit"
                    disabled={!configured}
                  >
                    Massendruck: {fuerMassendruck.length} Labels nach Regeln
                  </button>
                </div>
                {ohneLabel.length > fuerMassendruck.length && (
                  <div className="shrink small muted">
                    die ersten {MASSENDRUCK_LIMIT} von {ohneLabel.length} — der Rest im nächsten Lauf.
                  </div>
                )}
                {liste.gekappt && (
                  <div className="shrink small muted">
                    Liste bei {VERSANDBEREIT_DECKEL.toLocaleString('de-DE')} gekappt — der Massendruck sieht nur diese.
                  </div>
                )}
                {/* Jedes Label bucht aus (2026-10-01) — der Haken ist die Ausnahme. */}
                <label title="Erstellt nur die Labels — ohne Warenausgang und Shopify-Meldung." className="shrink" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="checkbox" name="nicht_ausbuchen" />
                  <span>nicht ausbuchen — nur Labels drucken (sonst: Warenausgang + Shopify-Meldung)</span>
                </label>
              </div>
            </ActionForm>
          </div>
        )}
      </Card>
      </AuswahlBereich>

      <Card title={`Sendungen (${gesamt})`} tight>
        <div className="actions" style={{ padding: '10px 12px 0' }}>
          <Schnellsuche pfad="/versand" params={params} name="sq" platzhalter="Sendung, Lieferung, Auftrag, Kunde" />
        </div>
        {shipments.length === 0 ? (
          <Empty>{suchbegriff(params.sq) ? 'Keine Sendung passt zu dieser Suche.' : 'Noch keine Sendungen.'}</Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Sendungsnummer</th>
                  <th>Lieferung</th>
                  <th>Kunde</th>
                  <th>Status</th>
                  <th>Shopify</th>
                  <th>Erstellt</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shipments.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">
                      <a href={s.tracking_url} target="_blank" rel="noreferrer">{s.shipment_number}</a>
                      {s.last_event?.description && (
                        <div className="muted small">{s.last_event.description}</div>
                      )}
                    </td>
                    <td className="mono small">
                      {s.picking_id ? (
                        <Link href={`/lager/${s.picking_id}`}>{s.picking_number}</Link>
                      ) : s.repair_id ? (
                        <Link href={`/reparatur/${s.repair_id}`} title="Rückversand einer Reparatur">
                          {s.repair_number}
                        </Link>
                      ) : s.ohne_auftrag ? (
                        <Link href="/versand/label" title="Label ohne Auftrag — Sendung direkt an einen Kontakt">
                          ohne Auftrag{s.referenz ? ` · ${s.referenz}` : ''}
                        </Link>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      {s.customer && s.customer_id ? (
                        <BereichsLink darf={siehtKontakte} href={`/kontakte/${s.customer_id}`}>{s.customer}</BereichsLink>
                      ) : (
                        (s.customer ?? '—')
                      )}
                    </td>
                    <td>
                      <Badge state={s.state} kind="shipment" />
                      {/* Wann DHL zuletzt gefragt wurde — sonst sieht niemand, ob der Sync läuft. */}
                      {s.state !== 'cancelled' && (
                        <div className="muted small nowrap">
                          {s.last_tracking_check ? `geprüft ${dateTime(s.last_tracking_check)}` : 'noch nicht geprüft'}
                        </div>
                      )}
                    </td>
                    <td>
                      {/* Beide Zustände sind beschriftet — „nicht gemeldet" ist auch ein Zustand. */}
                      <span className="actions nowrap" style={{ gap: 6, flexWrap: 'nowrap' }}>
                        <span className={s.shopify_fulfillment_id ? 'led ok' : 'led off'} />
                        <span className="mono small">
                          {s.shopify_fulfillment_id ? 'gemeldet' : 'offen'}
                        </span>
                      </span>
                    </td>
                    <td className="mono nowrap small">{dateTime(s.created_at)}</td>
                    <td className="num">
                      <div className="actions" style={{ justifyContent: 'flex-end' }}>
                        {s.hat_label && (
                          <a title="Öffnet das Versandlabel als PDF in einem neuen Tab." className="btn small" href={`/api/label/${s.id}`} target="_blank" rel="noopener">
                            Label
                          </a>
                        )}
                        {s.hat_zoll && (
                          <a title="Öffnet das Zolldokument (CN23) als PDF — gehört ausgedruckt ins Paket." className="btn small" href={`/api/label/${s.id}?dok=zoll`} target="_blank" rel="noopener">
                            Zoll
                          </a>
                        )}
                        {s.ersatz_moeglich && s.picking_id && (
                          <ActionForm action={createLabel.bind(null, s.picking_id)}>
                            <button
                              className="small"
                              type="submit"
                              disabled={!configured}
                              title="Die Lieferung ist schon ausgebucht — neues Label nach Regel, die neue Sendungsnummer geht an Shopify"
                            >
                              Ersatz-Label
                            </button>
                          </ActionForm>
                        )}
                        {s.state === 'created' && (
                          <ActionButton title="Storniert die Sendung bei DHL; nur vor dem Tagesabschluss möglich."
                            className="small danger"
                            action={cancelLabel.bind(null, s.id)}
                            confirm="Sendung bei DHL stornieren? Das geht nur vor dem Tagesabschluss."
                          >
                            Stornieren
                          </ActionButton>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Seiten pfad="/versand" params={params} seite={seite} gesamt={gesamt} />
      </Card>
      {/* Drittland: nach „Label erstellen" abfragen, ob das CN23 gedruckt wurde (2026-12-11). */}
      <ZollAbfrage drucken={zolldokumentDrucken} />
    </>
  )
}

/**
 * Filterleiste „Versandbereit" (Entscheidungslog 2026-12-06): alle geladenen
 * Lieferungen anreichern, Adresse lesen, im Speicher filtern und sortieren.
 * Gerendert werden höchstens {@link ANZEIGE_GRENZE}; `geladen.zeilen` sind
 * genau die angezeigten (Massendruck und Packzettel nehmen diese).
 */
async function filterleisteLaden(params: Record<string, string | string[] | undefined>) {
  const alle = await versandbereitGeladen()
  const eintraege = await versandbereitEintraege(alle.zeilen)
  const gelesen = leseAdresse(VERSANDBEREIT, params)
  let zustand = gelesen.zustand
  const ignoriert = [...gelesen.ignoriert]

  // Produktbaum: Artikel der geladenen Lieferungen und alles Gewählte.
  const gewaehlt = zustand.filter.produkt?.typ === 'produkt' ? zustand.filter.produkt : null
  const inLieferungen = new Set(eintraege.flatMap((e) => e.positionen.map((p) => p.variante)))
  const artikelDa = [...new Set(eintraege.flatMap((e) => e.positionen.map((p) => p.artikel)))]
  const baum = await produktBaum(
    [...new Set([...artikelDa, ...(gewaehlt?.artikel ?? [])])],
    gewaehlt?.varianten ?? [],
    inLieferungen,
  )
  // Unbekannte Artikel/Varianten in der Adresse: sichtbar ignorieren, nie 500.
  if (gewaehlt) {
    const artikelIds = new Set(baum.map((a) => a.id))
    const variantenIds = new Set(baum.flatMap((a) => a.varianten.map((v) => v.id)))
    const artikel = gewaehlt.artikel.filter((a) => artikelIds.has(a))
    const varianten = gewaehlt.varianten.filter((v) => variantenIds.has(v))
    const fehlen = gewaehlt.artikel.length - artikel.length + gewaehlt.varianten.length - varianten.length
    if (fehlen > 0) {
      ignoriert.push(`Filter Produkt: ${fehlen === 1 ? 'ein unbekannter Artikel' : `${fehlen} unbekannte Artikel`} ignoriert.`)
      zustand = mitFilter(zustand, 'produkt', { ...gewaehlt, artikel, varianten })
    }
  }

  const treffer = sortiere(VERSANDBEREIT, filtere(VERSANDBEREIT, eintraege, zustand), zustand)
  const angezeigt = treffer.slice(0, ANZEIGE_GRENZE)
  const fremde = fremdeAus(schemaVon(VERSANDBEREIT), params)
  return {
    zustand,
    ignoriert,
    eintraege,
    treffer: treffer.length,
    angezeigt,
    baum,
    fremde,
    abfrage: schreibeAdresse(schemaVon(VERSANDBEREIT), zustand),
    geladen: { zeilen: angezeigt.map((e) => e.zeile), gesamt: alle.gesamt, gekappt: alle.gekappt } satisfies VersandbereitListe,
  }
}
