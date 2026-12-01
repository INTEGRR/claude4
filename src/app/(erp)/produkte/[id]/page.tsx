import { requireArea } from '@/modules/auth'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { sql } from '@/db/client'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { ArtikelBild } from '@/components/artikel-bild'
import { money, plural, qty } from '@/modules/shared/format'
import {
  addAttribute,
  alleVariantenHerausloesen,
  artikelBestandSetzen,
  artikelFertigen,
  artikelNachbestellen,
  addVendorPrice,
  deleteProduct,
  deleteVendorPrice,
  produktZuShopify,
  restoreProduct,
  setShopRegeln,
  setVariantenCodes,
  updateProduct,
} from '../actions'
import { ShopRegelKarte } from '@/components/shop-regel-karte'
import { canAccess, canWrite, hatRolle, istAdmin } from '@/modules/auth/permissions'
import { ArtikelAktionen, ArtikelBestand, BewegungenKarte, EtikettKarte, VerwendungKarte } from '@/components/artikel-karten'
import { artikeletikettenDrucken } from '../../lager/actions'
import { anlageLuecken } from '@/modules/shared/anlage-luecken'
import { shopifyConfigured } from '@/modules/integrationen/shopify'
import { KLEINPAKET } from '@/modules/versand/regeln-logik'
import { RecordComments } from '@/components/record-comments'
import { DokumenteKarte } from '@/components/dokumente'
import { TagEditor } from '@/components/tag-editor'
import { Auswahl } from '@/components/auswahl'
import { Schublade } from '@/components/schublade'
import { AlleVorschlaege, VorschlagKnopf } from '@/components/artikelnummer-vorschlag'
import { artikelnummerVorschlaege } from '@/modules/shared/artikelnummer'
import { kurzKategorie, kurzLieferant } from '@/app/(erp)/kurzanlage'

export const dynamic = 'force-dynamic'

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireArea('produkte')
  const { id } = await params

  const [tpl] = await sql<
    {
      id: string
      name: string
      uom_id: string
      purchase_uom_id: string | null
      list_price: number
      standard_cost: number
      weight_g: number
      invoice_policy: string
      bill_policy: string
      can_be_sold: boolean
      can_be_purchased: boolean
      active: boolean
      route_buy: boolean
      route_manufacture: boolean
      route_mto: boolean
      uom: string
      category_id: string
      sale_delay: number
      hs_code: string | null
      country_of_origin: string | null
      sale_tax_id: string | null
      purchase_tax_id: string | null
      description_sale: string | null
      description_purchase: string | null
      description_picking: string | null
      responsible_id: string | null
      kleinpaket: boolean
      platzbedarf: number
    }[]
  >`
    select pt.*, u.name as uom from product_templates pt
    join uoms u on u.id = pt.uom_id where pt.id = ${id}`

  if (!tpl) notFound()

  const categories = await sql<{ id: string; full_path: string }[]>`
    select id, full_path from product_categories order by full_path`
  const taxes = await sql<{ id: string; name: string; type_tax_use: string }[]>`
    select id, name, type_tax_use from taxes where active order by type_tax_use, sequence`
  const benutzer = await sql<{ id: string; name: string }[]>`
    select id, name from users where active order by name`

  const variants = await sql<
    {
      id: string
      display_name: string | null
      sku: string | null
      barcode: string | null
      on_hand: number
      shopify_variant_id: string | null
      in_stueckliste: boolean
      werte: string | null
      aktiv: boolean
      bild_url: string | null
    }[]
  >`
    select pv.id, pv.display_name, pv.sku, pv.barcode, on_hand_qty(pv.id) as on_hand, pv.shopify_variant_id, pv.active as aktiv,
           pv.bild_url,
           exists (select 1 from bom_lines bl join boms b on b.id = bl.bom_id and b.active
                   where bl.component_variant_id = pv.id) as in_stueckliste,
           (select string_agg(av.name, ' ' order by al.sequence, a.name)
              from product_variant_attribute_values pvav
              join product_template_attribute_values ptav on ptav.id = pvav.ptav_id
              join product_template_attribute_lines al on al.id = ptav.line_id
              join product_attributes a on a.id = al.attribute_id
              join product_attribute_values av on av.id = ptav.value_id
             where pvav.variant_id = pv.id) as werte
    from product_variants pv where pv.template_id = ${id} and (pv.active or not ${tpl.active}) order by pv.display_name`

  const attributes = await sql<{ attribute: string; values: string[] }[]>`
    select a.name as attribute,
           array_agg(av.name order by av.sequence) as values
    from product_template_attribute_lines al
    join product_attributes a on a.id = al.attribute_id
    join product_template_attribute_values ptav on ptav.line_id = al.id
    join product_attribute_values av on av.id = ptav.value_id
    where al.template_id = ${id}
    group by a.name, al.sequence order by al.sequence`

  const allAttributes = await sql<{ id: string; name: string }[]>`
    select id, name from product_attributes order by name`

  const attributeValues = await sql<{ id: string; attribute_id: string; label: string }[]>`
    select av.id, av.attribute_id, a.name || ': ' || av.name as label
    from product_attribute_values av join product_attributes a on a.id = av.attribute_id
    order by a.name, av.sequence`

  const uoms = await sql<{ id: string; name: string }[]>`
    select u.id, u.name from uoms u
    join uom_categories c on c.id = u.category_id
    where u.active and c.id = (select category_id from uoms where id = ${tpl.uom_id})
    order by u.ratio`

  // Ein Artikel ohne Varianten hat genau eine Seite — diese. `einzige` ist seine eine (technische) Variante.
  const aktiveVarianten = variants.filter((v) => v.aktiv)
  const einzige = aktiveVarianten.length === 1 ? aktiveVarianten[0] : null

  // Artikelnummer-Vorschlag (2026-11-28) für jede Variante ohne Nummer — nach dem Muster, untereinander eindeutig.
  const ohneNummer = tpl.active ? variants.filter((v) => !v.sku?.trim()) : []
  const skuVorschlag =
    ohneNummer.length === 0
      ? new Map<string, string>()
      : artikelnummerVorschlaege(
          ohneNummer.map((v) => ({ id: v.id, produkt: tpl.name, werte: v.werte ? [v.werte] : [] })),
          (await sql<{ sku: string }[]>`select sku from product_variants where coalesce(sku, '') <> ''`).map((x) => x.sku),
        )

  const boms = await sql<{ id: string; lines: number }[]>`
    select b.id, (select count(*) from bom_lines l where l.bom_id = b.id)::int as lines
    from boms b where b.template_id = ${id} and b.active`

  // Lieferanten-Preisliste mit Staffeln: je Zeile eine Mindestmenge (MOQ) —
  // die Beschaffung empfiehlt Mengen ab der MOQ und zieht den Staffelpreis.
  const lieferantenpreise = await sql<
    {
      id: string
      vendor: string
      vendor_id: string
      min_qty: number
      price: number
      discount: number
      netto: number
      lead_time_days: number
      date_start: string | null
      date_end: string | null
    }[]
  >`
    select vp.id, p.name as vendor, vp.vendor_id, vp.min_qty, vp.price, vp.discount,
           vendor_price_net(vp.price, vp.discount) as netto,
           vp.lead_time_days, vp.date_start::text, vp.date_end::text
    from vendor_prices vp
    join partners p on p.id = vp.vendor_id
    where vp.template_id = ${id}
    order by p.name, vp.min_qty`

  const lieferanten = await sql<{ id: string; name: string }[]>`
    select id, name from partners where is_vendor and active order by name limit 500`

  const darfSchreiben = canWrite(user.rollen, 'produkte', user.befugnisse)
  // Anlage-Lücken (A6): nur bei Produkten, die verkauft werden — ein
  // Kaufteil ohne Artikelnummer ist kein Hinweis wert.
  const imShop = variants.some((v) => v.shopify_variant_id)
  const luecken =
    tpl.can_be_sold || imShop
      ? anlageLuecken({
          route_buy: tpl.route_buy,
          route_manufacture: tpl.route_manufacture,
          stuecklisten: boms.length,
          positionen: boms.reduce((n, b) => n + b.lines, 0),
          ohne_sku: variants.filter((v) => !v.sku).length,
          varianten: variants.length,
        })
      : []

  return (
    <>
      <PageHeader
        title={
          // Artikelbild (0149): das erste Bild der Varianten, klein neben dem Namen.
          <span className="mit-bild">
            <ArtikelBild url={variants.find((v) => v.bild_url)?.bild_url} groesse={56} />
            {tpl.name}
          </span>
        }
        subtitle={
          <>
            {plural(variants.length, 'Variante', 'Varianten')} · Einheit <span className="mono">{tpl.uom}</span>
          </>
        }
        actions={
          <>
            {shopifyConfigured() &&
              (variants.some((v) => v.shopify_variant_id) ? (
                <span className="mono-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span className="led ok" />
                  im Shop
                </span>
              ) : tpl.can_be_sold ? (
                <ActionButton title="Legt das Produkt mit allen Varianten in Shopify an, dort sofort aktiv."
                  action={produktZuShopify.bind(null, id)}
                  confirm="Produkt mit allen Varianten in Shopify anlegen? Es erscheint dort sofort als aktives Produkt."
                >
                  In Shopify anlegen
                </ActionButton>
              ) : null)}
            {boms.length > 0 ? (
            <Link title="Öffnet die Stückliste dieses Produkts." className="btn" href={`/fertigung/stuecklisten/${boms[0].id}`}>
              Stückliste ({boms[0].lines} Positionen)
            </Link>
            ) : tpl.route_manufacture ? (
              <Link title="Öffnet die Stücklisten-Übersicht, um eine Stückliste anzulegen." className="btn" href="/fertigung/stuecklisten">Stückliste anlegen</Link>
            ) : null}
            {istAdmin(user.rollen) &&
              (tpl.active ? (
                <ActionButton title="Löscht das Produkt endgültig; kommt es in Belegen vor, wird es archiviert."
                  action={deleteProduct.bind(null, id)}
                  className="danger"
                  confirm={`„${tpl.name}" löschen? Ohne Belege wird das Produkt mit Varianten und Stückliste endgültig gelöscht. Kommt es in Belegen vor, wird es archiviert.`}
                >
                  Löschen
                </ActionButton>
              ) : (
                <ActionButton title="Macht das archivierte Produkt mit seinen Varianten wieder aktiv." action={restoreProduct.bind(null, id)}>Wiederherstellen</ActionButton>
              ))}
          </>
        }
      />

      {!tpl.active && (
        <div className="notice warn">
          <span className="led warn" /> <strong>Archiviert:</strong> dieses Produkt steht in keiner Liste und keinem
          Auswahlfeld mehr; alte Belege zeigen es weiter.
        </div>
      )}
      {luecken.length > 0 && (
        <div className="notice warn">
          <span className="led warn" /> <strong>Anlage unvollständig{imShop ? ' (Produkt ist im Shop)' : ''}:</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 20 }}>
            {luecken.map((l) => (
              <li key={l.art}>
                {l.text}{' '}
                {l.art === 'route' && <a href="#stammdaten">Route setzen</a>}
                {l.art === 'stueckliste' && <Link href="/fertigung/stuecklisten">Stückliste anlegen oder kopieren</Link>}
                {l.art === 'positionen' && <Link href={`/fertigung/stuecklisten/${boms[0]?.id}`}>Positionen ergänzen</Link>}
                {l.art === 'sku' && <a href="#varianten">in der Tabelle unten eintragen</a>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div style={{ marginBottom: 12 }}>
        <TagEditor model="product_template" recordId={id} path={`/produkte/${id}`} />
      </div>

      {/* Artikelseite (2026-11-28): Bestand auf einen Blick und die Schritte, die man am Artikel braucht. */}
      {tpl.active && aktiveVarianten.length > 0 && (
        <>
          <ArtikelAktionen
            varianten={aktiveVarianten.map((v) => ({ id: v.id, name: v.display_name ?? tpl.name }))}
            suche={einzige?.sku?.trim() || tpl.name}
            name={tpl.name}
            kaufbar={tpl.can_be_purchased}
            fertigbar={tpl.route_manufacture && boms.length > 0}
            verkaufbar={tpl.can_be_sold}
            imShop={variants.some((v) => v.shopify_variant_id)}
            darf={{
              lager: canWrite(user.rollen, 'lager', user.befugnisse),
              einkauf: canWrite(user.rollen, 'einkauf', user.befugnisse),
              fertigung: canWrite(user.rollen, 'fertigung', user.befugnisse),
              verkaufSehen: canAccess(user.rollen, 'verkauf', user.befugnisse),
              lagerSehen: canAccess(user.rollen, 'lager', user.befugnisse),
            }}
            bestandSetzen={artikelBestandSetzen}
            nachbestellen={artikelNachbestellen}
            fertigen={artikelFertigen}
          />
          {/* Tastaturen auf Bestellung haben keinen eigenen Bestand — die Zahlen stehen dann nur bei den Teilen. */}
          {!(tpl.route_manufacture && boms.length > 0 && aktiveVarianten.length > 12) && (
            <ArtikelBestand variantIds={aktiveVarianten.map((v) => v.id)} uom={tpl.uom} />
          )}
        </>
      )}

      <div id="stammdaten" />
      <Card title="Eigenschaften">
        <ActionForm action={updateProduct.bind(null, id)}>
          <div className="row">
            <label className="field" style={{ flex: 2 }}>
              <span>Name</span>
              <input name="name" defaultValue={tpl.name} required />
            </label>
            <label className="field">
              <span>Verkaufspreis</span>
              <input type="number" name="list_price" step="0.01" defaultValue={tpl.list_price} />
            </label>
            <label className="field">
              <span>Einkaufspreis (Standard)</span>
              <input type="number" name="standard_cost" step="0.01" defaultValue={tpl.standard_cost} />
            </label>
            <label className="field">
              <span>Gewicht (g)</span>
              <input type="number" name="weight_g" step="1" defaultValue={tpl.weight_g} />
            </label>
            <label className="field">
              <span>Einkaufseinheit</span>
              <Auswahl name="purchase_uom_id" defaultValue={tpl.purchase_uom_id ?? ''}>
                <option value="">wie Lagereinheit</option>
                {uoms.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </Auswahl>
            </label>
          </div>
          <div className="row">
            <label className="field">
              <span>Abrechnung Verkauf</span>
              <Auswahl name="invoice_policy" defaultValue={tpl.invoice_policy}>
                <option value="order">nach bestellter Menge</option>
                <option value="delivery">nach gelieferter Menge</option>
              </Auswahl>
            </label>
            <label className="field">
              <span>Abrechnung Einkauf</span>
              <Auswahl name="bill_policy" defaultValue={tpl.bill_policy}>
                <option value="received">nach erhaltener Menge</option>
                <option value="ordered">nach bestellter Menge</option>
              </Auswahl>
            </label>
          </div>
          <div className="row">
            <label className="field">
              <span>Kategorie</span>
              <Auswahl kurzanlage={kurzKategorie(user)} name="category_id" defaultValue={tpl.category_id}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.full_path}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Steuer Verkauf</span>
              <Auswahl name="sale_tax_id" defaultValue={tpl.sale_tax_id ?? ''}>
                <option value="">keine</option>
                {taxes.filter((t) => t.type_tax_use === 'sale').map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Steuer Einkauf</span>
              <Auswahl name="purchase_tax_id" defaultValue={tpl.purchase_tax_id ?? ''}>
                <option value="">keine</option>
                {taxes.filter((t) => t.type_tax_use === 'purchase').map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Lieferzeit an Kunden (Tage)</span>
              <input type="number" name="sale_delay" step="1" min="0" defaultValue={tpl.sale_delay} />
            </label>
            <label className="field">
              <span>Verantwortlich</span>
              <Auswahl name="responsible_id" defaultValue={tpl.responsible_id ?? ''}>
                <option value="">—</option>
                {benutzer.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field">
              <span>Rückverfolgung</span>
              <Auswahl name="tracking" defaultValue={(tpl as { tracking?: string }).tracking ?? 'none'}>
                <option value="none">keine</option>
                <option value="lot">Losnummern (Chargen)</option>
                <option value="serial">Seriennummern</option>
              </Auswahl>
            </label>
          </div>
          <div className="row">
            <label className="field">
              <span>Zolltarifnummer (HS-Code)</span>
              <input name="hs_code" defaultValue={tpl.hs_code ?? ''} placeholder="für DHL-Auslandsversand" />
            </label>
            <label className="field">
              <span>Ursprungsland</span>
              <input
                name="country_of_origin"
                defaultValue={tpl.country_of_origin ?? ''}
                maxLength={2}
                placeholder="z. B. DE"
              />
            </label>
            <label className="field" style={{ flex: 2 }}>
              <span>Belegtext Verkauf{imShop ? ' (= Beschreibung im Shop)' : ''}</span>
              <textarea name="description_sale" rows={2} defaultValue={tpl.description_sale ?? ''} />
            </label>
          </div>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label title="Erlaubt DHL Kleinpaket, wenn alle Positionen der Lieferung markiert sind." className="field shrink" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" name="kleinpaket" defaultChecked={tpl.kleinpaket} />
              <span>passt ins DHL Kleinpaket (35,5 × 25 × 8 cm, bis 1 kg)</span>
            </label>
            <label className="field shrink">
              <span>Platzbedarf je Stück</span>
              {/* min und step müssen zusammenpassen: der Browser lässt nur
                  min + k·step zu. Mit min 0,01 und step 0,1 waren ausgerechnet
                  1 und 0,5 ungültig ("die zwei nächsten Werte sind 0,91 und
                  1,01") — also genau die beiden Werte, die im Hinweistext
                  danebenstehen. Beides jetzt auf 0,001, wie die Spalte
                  (numeric(8,3), > 0): 1, 0,5 und ein Drittel gehen. */}
              <input
                type="number"
                name="platzbedarf"
                min={0.001}
                step={0.001}
                defaultValue={tpl.platzbedarf}
                style={{ width: 90 }}
              />
            </label>
            <div className="muted small field" style={{ flex: 2 }}>
              <strong>1 = ein volles Kleinpaket</strong> ({KLEINPAKET.maxLengthMm / 10} ×{' '}
              {KLEINPAKET.maxWidthMm / 10} × {KLEINPAKET.maxHeightMm / 10} cm) — zwei Stück je
              Kleinpaket sind also 0,5, eine Tastatur etwa 3. Daraus wählt der Versand die Kartonage.
              Fürs Kleinpaket zählt die ganze Lieferung:{' '}
              <strong>eine einzige nicht markierte Position genügt</strong>, und es wird ein Paket;
              über {KLEINPAKET.maxWeightG} g inklusive Karton ist ohnehin Schluss.
            </div>
          </div>
          <details style={{ marginBottom: 12 }}>
            <summary className="mono-label" style={{ cursor: 'pointer' }}>
              Weitere Belegtexte (Einkauf, Lieferschein)
            </summary>
            <div className="row" style={{ marginTop: 8 }}>
              <label className="field">
                <span>Belegtext Einkauf</span>
                <input name="description_purchase" defaultValue={tpl.description_purchase ?? ''} />
              </label>
              <label className="field">
                <span>Belegtext Lieferschein</span>
                <input name="description_picking" defaultValue={tpl.description_picking ?? ''} />
              </label>
            </div>
          </details>
          <div className="row" style={{ alignItems: 'center', marginBottom: 12 }}>
            <label title="Macht das Produkt in Verkaufsaufträgen auswählbar." className="shrink">
              <input type="checkbox" name="can_be_sold" defaultChecked={tpl.can_be_sold} /> Verkaufbar
            </label>
            <label title="Macht das Produkt in Bestellungen auswählbar." className="shrink">
              <input type="checkbox" name="can_be_purchased" defaultChecked={tpl.can_be_purchased} /> Einkaufbar
            </label>
            <label title="Deckt Bedarf über den Einkauf: Vorschläge werden zu Bestellungen." className="shrink">
              <input type="checkbox" name="route_buy" defaultChecked={tpl.route_buy} /> Route: Einkaufen
            </label>
            <label title="Deckt Bedarf über Fertigungsaufträge; braucht eine Stückliste." className="shrink">
              <input type="checkbox" name="route_manufacture" defaultChecked={tpl.route_manufacture} /> Route: Fertigen
            </label>
            <label title="Legt mit Route Fertigen je Auftragsposition einen Fertigungsauftrag an." className="shrink">
              <input type="checkbox" name="route_mto" defaultChecked={tpl.route_mto} /> Route: Auf Bestellung (MTO)
            </label>
          </div>
          <button title="Speichert die Eigenschaften des Produkts." className="primary" type="submit">Speichern</button>
        </ActionForm>

        {luecken.length === 0 && tpl.route_manufacture && boms.length === 0 && (
          <div className="notice warn" style={{ marginTop: 12, marginBottom: 0 }}>
            <span className="led warn" />{' '}
            Route „Fertigen" ist aktiv, aber es existiert keine Stückliste. Ohne Stückliste entsteht kein
            Fertigungsauftrag.
          </div>
        )}
      </Card>

      {/* Preisliste je Lieferant — sichtbar, sobald das Produkt einkaufbar
          ist oder Zeilen existieren (Daten verschwinden nicht mit dem Haken). */}
      {(tpl.can_be_purchased || lieferantenpreise.length > 0) && (
        <Card title="Lieferantenpreise & Staffeln">
          {lieferantenpreise.length > 0 && (
            <TableWrap>
              <table style={{ marginBottom: 16 }}>
                <thead>
                  <tr>
                    <th>Lieferant</th>
                    <th className="num">ab Menge (MOQ)</th>
                    <th className="num">Preis</th>
                    <th className="num">Rabatt</th>
                    <th className="num">Netto</th>
                    <th className="num">Lieferzeit</th>
                    <th>Gültig</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lieferantenpreise.map((z) => (
                    <tr key={z.id}>
                      <td><Link href={`/kontakte/${z.vendor_id}`}>{z.vendor}</Link></td>
                      <td className="num mono">{qty(z.min_qty)}</td>
                      <td className="num mono">{money(z.price)}</td>
                      <td className="num">{Number(z.discount) > 0 ? `${qty(z.discount)} %` : '—'}</td>
                      <td className="num mono">{money(z.netto)}</td>
                      <td className="num">{z.lead_time_days > 0 ? `${z.lead_time_days} Tage` : '—'}</td>
                      <td className="small muted nowrap">
                        {z.date_start || z.date_end
                          ? `${z.date_start ?? '…'} – ${z.date_end ?? '…'}`
                          : 'unbegrenzt'}
                      </td>
                      <td className="num">
                        <ActionButton title="Löscht diese Preiszeile aus der Preisliste des Lieferanten."
                          className="small danger"
                          action={deleteVendorPrice.bind(null, id, z.id)}
                          confirm="Diese Preiszeile löschen?"
                        >
                          Löschen
                        </ActionButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}

          <ActionForm action={addVendorPrice.bind(null, id)}>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <label className="field" style={{ flex: 2 }}>
                <span>Lieferant</span>
                <Auswahl nachladen="lieferant" kurzanlage={kurzLieferant(user)} name="vendor_id" required defaultValue="">
                  <option value="" disabled>— auswählen —</option>
                  {lieferanten.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </Auswahl>
              </label>
              <label className="field">
                <span>ab Menge (MOQ)</span>
                <input type="number" name="moq" step="0.001" min="0" defaultValue={0} />
              </label>
              <label className="field">
                <span>Preis netto</span>
                <input type="number" name="preis" step="0.01" min="0" required />
              </label>
              <label className="field">
                <span>Rabatt %</span>
                <input type="number" name="rabatt" step="0.1" min="0" max="100" defaultValue={0} />
              </label>
              <label className="field">
                <span>Lieferzeit (Tage)</span>
                <input type="number" name="lieferzeit_tage" step="1" min="0" defaultValue={0} />
              </label>
              <label className="field">
                <span>Gültig von</span>
                <input type="date" name="gueltig_von" />
              </label>
              <label className="field">
                <span>Gültig bis</span>
                <input type="date" name="gueltig_bis" />
              </label>
              <div className="shrink field">
                <button title="Legt eine Preisstaffel des Lieferanten ab der Mindestmenge an." className="primary" type="submit">Staffel anlegen</button>
              </div>
            </div>
          </ActionForm>
          <p className="small muted" style={{ margin: '8px 0 0' }}>
            Mehrere Zeilen je Lieferant bilden Preisstaffeln: die Zeile mit der höchsten
            erreichten Mindestmenge gilt. Die Beschaffung empfiehlt Mengen ab der MOQ
            und rechnet mit dem Staffelpreis der bestellten Menge.
          </p>
        </Card>
      )}

      <Card title="Attribute & Varianten">
        {attributes.length > 0 && (
          <TableWrap>
            <table style={{ marginBottom: 16 }}>
              <thead>
                <tr>
                  <th>Attribut</th>
                  <th>Werte</th>
                </tr>
              </thead>
              <tbody>
                {attributes.map((a) => (
                  <tr key={a.attribute}>
                    <td>{a.attribute}</td>
                    <td>
                      <span className="actions">
                        {a.values.map((v) => (
                          <span key={v} className="badge neutral">{v}</span>
                        ))}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}

        <ActionForm action={addAttribute.bind(null, id)}>
          <div className="row">
            <label className="field">
              <span>Attribut</span>
              <Auswahl name="attribute_id" required defaultValue="">
                <option value="" disabled>— auswählen —</option>
                {allAttributes.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </Auswahl>
            </label>
            <label className="field" style={{ flex: 2 }}>
              <span>Werte (Mehrfachauswahl)</span>
              <Auswahl name="value_ids" multiple required placeholder="Werte wählen …">
                {attributeValues.map((v) => (
                  <option key={v.id} value={v.id}>{v.label}</option>
                ))}
              </Auswahl>
            </label>
            <div className="shrink field">
              <button title="Weist dem Produkt das Attribut zu und erzeugt daraus die Varianten." className="primary" type="submit">Varianten erzeugen</button>
            </div>
          </div>
        </ActionForm>
        {allAttributes.length === 0 && (
          <div className="notice info" style={{ marginBottom: 0 }}>
            {/* Für „info" gibt es keine LED-Klasse — die Farbe kommt als Token
                dazu (wie in ui.tsx). Ohne sie stünde hier ein grauer Punkt
                ohne Bedeutung auf der info-getönten Fläche. */}
            <span className="led" style={{ background: 'var(--info)' }} />{' '}
            Noch keine Attribute definiert. Lege sie unter <Link href="/produkte/attribute">Attribute</Link> an.
          </div>
        )}
      </Card>

      {/* Material mit genau einer Variante: die Shop-Regeln stehen gleich hier (0142). */}
      {variants.length === 1 && (
        <ShopRegelKarte
          variantId={variants[0].id}
          darf={canWrite(user.rollen, 'verkauf', user.befugnisse)}
          action={setShopRegeln}
        />
      )}
      {variants.length > 1 && (
        <p className="small muted" style={{ margin: '0 0 8px' }}>
          Shop-Regeln (einzeln verkaufen, sperren, Notreserve) stehen an der jeweiligen Variante — in der Tabelle
          unten auf den Namen klicken — oder gesammelt unter{' '}
          <Link href="/verkauf/shop-verfuegbarkeit?ansicht=artikel">Shop-Verfügbarkeit → Teile und Artikel</Link>.
        </p>
      )}
      {/* Ein Teil, ein Artikel (2026-11-28): Varianten, die in Stücklisten stecken, als eigene Produkte führen. */}
      {hatRolle(user.rollen, 'admin') && tpl.active && variants.length > 1 && boms.length === 0 && (
        <div className={variants.some((v) => v.in_stueckliste) ? 'notice warn' : undefined} style={{ marginBottom: 12 }}>
          {variants.some((v) => v.in_stueckliste) && (
            <p style={{ margin: '0 0 8px' }}>
              {plural(variants.filter((v) => v.in_stueckliste).length, 'Variante steckt', 'Varianten stecken')} in
              Stücklisten. Teile sollen eigene Artikel sein — als Varianten eines Sammelprodukts sind sie in Suche,
              Inventur und Listen schwer zu greifen.
            </p>
          )}
          <Schublade id="alle-herausloesen" knopf="Alle Varianten als eigene Artikel führen" knopfKlasse="" titel={`„${tpl.name}" in eigene Artikel aufteilen`}>
            <ActionForm action={alleVariantenHerausloesen.bind(null, id)}>
              <p className="small" style={{ marginTop: 0 }}>
                Jede Variante wird ein eigenes Produkt. Bestand, Zählungen, Lagerbewegungen, Stücklisten, Belege und
                Artikelnummern bleiben unverändert an den Artikeln; „{tpl.name}" wird archiviert.
                {variants.some((v) => v.shopify_variant_id) &&
                  ' Im Shop ändert sich nichts: die Artikel bleiben dort Varianten dieses Produkts, Bestand und Bestellungen laufen weiter — Titel und Preise werden nicht mehr abgeglichen.'}
              </p>
              {variants.map((v) => (
                <label key={v.id} className="field">
                  <span>
                    {v.display_name}
                    {v.sku ? ` · ${v.sku}` : ''}
                  </span>
                  <input name={`name:${v.id}`} required maxLength={200} defaultValue={`${tpl.name}${v.werte ? ` ${v.werte}` : ''}`} />
                </label>
              ))}
              <button title="Macht jede Variante zum eigenen Produkt und archiviert dieses Produkt." className="primary" type="submit">In {variants.length} Artikel aufteilen</button>
            </ActionForm>
          </Schublade>
        </div>
      )}
      <div id="varianten" />
      <Card title={einzige ? 'Artikelnummer und Barcode' : `Varianten (${variants.length})`} tight>
        {variants.length === 0 ? (
          <Empty>Keine Varianten.</Empty>
        ) : darfSchreiben ? (
          // Eine Tabelle für alle Artikelnummern und Barcodes (A5) — ein
          // Speichern statt je Variante eine eigene Seite.
          <ActionForm action={setVariantenCodes.bind(null, id)}>
            {skuVorschlag.size > 0 && (
              <div className="actions" style={{ padding: '10px 12px 0' }}>
                <span className="small muted">
                  {plural(skuVorschlag.size, 'Variante', 'Varianten')} ohne Artikelnummer — KRNL schlägt nach dem
                  Nummernmuster vor (Art-Merkmal-Modell-Farbe-Laufnummer).
                </span>
                <AlleVorschlaege anzahl={skuVorschlag.size} />
              </div>
            )}
            <TableWrap>
              <table>
                <thead>
                  <tr>
                    <th>Variante</th>
                    <th>Artikelnummer (SKU)</th>
                    <th>Barcode (EAN)</th>
                    <th className="num">Bestand</th>
                  </tr>
                </thead>
                <tbody>
                  {variants.map((v) => (
                    <tr key={v.id}>
                      <td>
                        <input type="hidden" name="variant_id" value={v.id} />
                        <span className="mit-bild">
                          <ArtikelBild url={v.bild_url} groesse={36} />
                          {einzige ? (
                            v.display_name ?? tpl.name
                          ) : (
                            <Link href={`/produkte/variante/${v.id}`}>{v.display_name ?? tpl.name}</Link>
                          )}
                        </span>
                      </td>
                      <td>
                        <span className="actions" style={{ gap: 6, flexWrap: 'nowrap' }}>
                          <input
                            className="mono small"
                            name={`sku:${v.id}`}
                            defaultValue={v.sku ?? ''}
                            maxLength={60}
                            autoComplete="off"
                            aria-label={`Artikelnummer ${v.display_name ?? tpl.name}`}
                            placeholder={skuVorschlag.get(v.id)}
                            data-vorschlag={skuVorschlag.get(v.id)}
                          />
                          {skuVorschlag.has(v.id) && variants.length <= 12 && (
                            <VorschlagKnopf feld={`sku:${v.id}`} vorschlag={skuVorschlag.get(v.id)!} />
                          )}
                        </span>
                      </td>
                      <td>
                        <input
                          className="mono small"
                          name={`barcode:${v.id}`}
                          defaultValue={v.barcode ?? ''}
                          maxLength={60}
                          inputMode="numeric"
                          autoComplete="off"
                          aria-label={`Barcode ${v.display_name ?? tpl.name}`}
                        />
                      </td>
                      <td className="num">{qty(v.on_hand)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <div className="actions" style={{ padding: '10px 14px' }}>
              <button title="Speichert die geänderten Artikelnummern und Barcodes der Varianten." className="primary" type="submit">Artikelnummern und Barcodes speichern</button>
              <span className="muted small">Leer = kein Code. Gespeichert wird nur, was sich geändert hat.</span>
            </div>
          </ActionForm>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Variante</th>
                  <th>Artikelnummer</th>
                  <th>Barcode</th>
                  <th className="num">Bestand</th>
                </tr>
              </thead>
              <tbody>
                {variants.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <span className="mit-bild">
                        <ArtikelBild url={v.bild_url} groesse={36} />
                        {einzige ? (
                          v.display_name ?? tpl.name
                        ) : (
                          <Link href={`/produkte/variante/${v.id}`}>{v.display_name ?? tpl.name}</Link>
                        )}
                      </span>
                    </td>
                    <td className="mono small">{v.sku ?? <span className="muted">—</span>}</td>
                    <td className="mono small">{v.barcode ?? <span className="muted">—</span>}</td>
                    <td className="num">{qty(v.on_hand)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
      {einzige && (
        <>
          <EtikettKarte
            variantId={einzige.id}
            code={einzige.barcode?.trim() || einzige.sku?.trim() || null}
            darfDrucken={canWrite(user.rollen, 'lager', user.befugnisse)}
            drucken={artikeletikettenDrucken}
          />
          <p className="small muted" style={{ margin: '-6px 0 14px' }}>
            Shop-Verknüpfung von Hand setzen: <Link href={`/produkte/variante/${einzige.id}?direkt=1`}>technische Ansicht des Artikels</Link>.
          </p>
        </>
      )}
      <VerwendungKarte variantIds={aktiveVarianten.map((v) => v.id)} />
      {einzige && <BewegungenKarte variantIds={[einzige.id]} />}
      <DokumenteKarte modell="product_template" recordId={id} />
      <RecordComments model="product_template" recordId={id} path={`/produkte/${id}`} />
    </>
  )
}
