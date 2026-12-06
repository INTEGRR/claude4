import { requireArea } from '@/modules/auth'
import { canAccess, canWrite, istAdmin } from '@/modules/auth/permissions'
import Link from 'next/link'
import { sql } from '@/db/client'
import { ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { Schublade } from '@/components/schublade'
import { money, qty } from '@/modules/shared/format'
import { createProduct, restoreProduct, setShopProjekt } from './actions'
import { ActionButton } from '@/components/action-button'
import { Auswahl } from '@/components/auswahl'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { GroesseBehalten, Seiten } from '@/components/seiten'
import { produktPasst } from '@/modules/shared/artikel-suche'
import { VorschlagZumNamen } from '@/components/artikelnummer-vorschlag'
import { einstellung } from '@/modules/einstellungen/lesen'
import { Filterleiste, SortKopf, SortWahl } from '@/components/filterleiste'
import { hrefFuer } from '@/modules/listen/adresse'
import { schemaVon } from '@/modules/listen/typen'
import { istGefiltert } from '@/modules/listen/zustand'
import { fuerRechte } from '@/modules/listen/rechte'
import { leisteLaden } from '@/modules/listen/seite-laden'
import { PRODUKTE } from '@/modules/produkte/produkte-definition'
import { produktListe } from '@/modules/produkte/produktliste'

export const dynamic = 'force-dynamic'

export default async function ProduktePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await requireArea('produkte')
  const params = await searchParams
  const { q } = params as { q?: string }
  const seite = seitenParameter(params)
  const darf = canWrite(user.rollen, 'produkte', user.befugnisse)
  // Archiv-Ansicht (2026-11-27): archivierte Produkte ansehen und wiederherstellen.
  const archiv = params.archiv === '1'
  const admin = istAdmin(user.rollen)
  const [{ archiviert }] = await sql<{ archiviert: number }[]>`
    select count(*)::int as archiviert from product_templates where not active`

  // Filterleiste (Entscheidungslog 2026-12-06): per Einstellung, Standard aus.
  // Die Schilder „Aktive / Archivierte" bleiben ein Umschalter (archiv=1).
  const leisteAn = (await einstellung<{ produkte?: boolean }>('filterleiste')).produkte === true
  const def = fuerRechte(PRODUKTE, { kosten: canAccess(user.rollen, 'kosten', user.befugnisse) })
  const kontext = { umschalter: { archiv: archiv ? '1' : '' } }
  const leiste = leisteAn ? await leisteLaden(def, params, seite, (db, zustand) => produktListe(db, zustand, seite, kontext, def), kontext) : null
  const archivHref = (ziel: boolean) =>
    leiste
      ? hrefFuer('/produkte', schemaVon(def), leiste.zustand, [
          ...leiste.fremde.filter(([k]) => k !== 'archiv'),
          ...(ziel ? ([['archiv', '1']] as [string, string][]) : []),
        ])
      : ziel
        ? '/produkte?archiv=1'
        : '/produkte'
  const kopf = (k: string, text: string) =>
    leiste && def.sortierungen.some((x) => x.schluessel === k) ? (
      <SortKopf definition={def} pfad="/produkte" zustand={leiste.zustand} fremde={leiste.fremde} schluessel={k}>
        {text}
      </SortKopf>
    ) : (
      text
    )

  const rows = leiste ? leiste.rows : await sql<
    {
      id: string
      name: string
      uom: string
      list_price: number
      variants: number
      on_hand: number
      has_bom: boolean
      route_manufacture: boolean
      route_buy: boolean
      projekt: string | null
      auflage: string | null
    }[]
  >`
    select count(*) over () as gesamt, pt.id, pt.name, u.name as uom, pt.list_price,
           (select count(*) from product_variants pv where pv.template_id = pt.id and (pv.active or ${archiv}))::int as variants,
           coalesce((select sum(on_hand_qty(pv.id)) from product_variants pv
                      where pv.template_id = pt.id and (pv.active or ${archiv})), 0) as on_hand,
           exists (select 1 from boms b where b.template_id = pt.id and b.active) as has_bom,
           pt.route_manufacture, pt.route_buy, pt.projekt,
           (select a.name || ' ' || a.von || '–' || a.bis from auflagen a where a.id = pt.auflage_id) as auflage
    from product_templates pt
    join uoms u on u.id = pt.uom_id
    where pt.active = ${!archiv}
      and ${produktPasst(q)}
    order by pt.name limit ${seite.limit} offset ${seite.offset}`
  const gesamt = leiste ? leiste.treffer : gesamtAus(rows)

  const uoms = await sql<{ id: string; name: string; category: string }[]>`
    select u.id, u.name, c.name as category from uoms u
    join uom_categories c on c.id = u.category_id
    where u.active order by c.name, u.ratio`

  return (
    <>
      <PageHeader
        title="Produkte"
        subtitle="Produktvorlagen mit Attributen und Varianten"
        actions={<>
            <Link title="Öffnet den Assistenten zum Anlegen eines Produkts mit Varianten." className="btn" href="/p/artikel_anlegen">Anlage-Assistent</Link>
            <Link title="Öffnet die Verknüpfungen der Artikel mit Shopify und Odoo." className="btn" href="/produkte/zuordnung">Zuordnungen</Link>
            <Link title="Öffnet die Attribute und ihre Werte für Produktvarianten." className="btn" href="/produkte/attribute">Attribute</Link>
            {/* Kategorien, Steuern, Zahlungsbedingungen: Einstellungen → Stammdaten (nur Admin). */}
            {canAccess(user.rollen, 'einstellungen', user.befugnisse) && (
              <Link title="Öffnet die Stammdaten für Kategorien und Steuern in den Einstellungen." className="btn" href="/einstellungen/stammdaten">Kategorien &amp; Steuern</Link>
            )}
            <Schublade id="neu-produkt" knopf="+ Neues Produkt" titel="Neues Produkt">
              <ActionForm action={createProduct}>
                <div className="row">
                  <label className="field" style={{ flex: 3 }}>
                    <span>Name</span>
                    <input name="name" required placeholder="z. B. Tastatur" />
                  </label>
                  <label className="field">
                    <span>Artikelnummer</span>
                    <input name="sku" className="mono" placeholder="optional" />
                    <VorschlagZumNamen />
                  </label>
                  <label className="field">
                    <span>Einheit</span>
                    <Auswahl name="uom_id" required defaultValue={uoms.find((u) => u.name === 'Stück')?.id}>
                      {uoms.map((u) => (
                        <option key={u.id} value={u.id}>{u.name} ({u.category})</option>
                      ))}
                    </Auswahl>
                  </label>
                  <label className="field">
                    <span>Verkaufspreis</span>
                    <input type="number" name="list_price" step="0.01" defaultValue={0} />
                  </label>
                  <label className="field">
                    <span>Gewicht (g)</span>
                    <input type="number" name="weight_g" step="1" defaultValue={0} />
                  </label>
                </div>
                <div className="row" style={{ alignItems: 'center', marginBottom: 12 }}>
                  <label title="Macht das Produkt in Verkaufsaufträgen auswählbar." className="shrink"><input type="checkbox" name="can_be_sold" defaultChecked /> Verkaufbar</label>
                  <label title="Macht das Produkt in Bestellungen auswählbar." className="shrink"><input type="checkbox" name="can_be_purchased" /> Einkaufbar</label>
                  <label title="Deckt Bedarf über den Einkauf: Vorschläge werden zu Bestellungen." className="shrink"><input type="checkbox" name="route_buy" /> Route: Einkaufen</label>
                  <label title="Deckt Bedarf über Fertigungsaufträge; braucht eine Stückliste." className="shrink"><input type="checkbox" name="route_manufacture" /> Route: Fertigen</label>
                  <label title="Legt mit Route Fertigen je Auftragsposition einen Fertigungsauftrag an." className="shrink"><input type="checkbox" name="route_mto" /> Route: Auf Bestellung (MTO)</label>
                </div>
                <button title="Legt das Produkt an und öffnet es." className="primary" type="submit">Produkt anlegen</button>
              </ActionForm>
  
            </Schublade>
          </>}
      />

      <Card tight>
        {leiste && (
          <Filterleiste
            definition={def}
            pfad="/produkte"
            zaehlung={leiste.zaehlung}
            treffer={leiste.treffer}
            zustand={leiste.zustand}
            fremde={leiste.fremde}
            ignoriert={leiste.ignoriert}
            produktBaum={leiste.zaehlung.baum}
            einheit={['Produkt', 'Produkte']}
          />
        )}
        <div className="actions" style={{ padding: 12, alignItems: 'flex-end' }}>
          {!leiste && <form className="row" style={{ maxWidth: 420, flex: 1, marginBottom: 0 }}>
            <label className="field" style={{ marginBottom: 0 }}>
              <span>Suche</span>
              <GroesseBehalten params={params} />
              {archiv && <input type="hidden" name="archiv" value="1" />}
              <input type="search" name="q" placeholder="Produkt oder Shop-Projekt" defaultValue={q ?? ''} />
            </label>
            <div className="shrink field">
              <button title="Durchsucht die Liste nach dem eingegebenen Begriff." type="submit">Suchen</button>
            </div>
          </form>}
          {(archiviert > 0 || archiv) && (
            <span className="actions" style={{ marginLeft: 'auto' }}>
              <Link title="Zeigt die aktiven Produkte." className="btn small" href={archivHref(false)} aria-current={archiv ? undefined : 'true'}>Aktive</Link>
              <Link title="Zeigt die archivierten Produkte." className="btn small" href={archivHref(true)} aria-current={archiv ? 'true' : undefined}>
                Archivierte <span className="filter-zahl">{archiviert}</span>
              </Link>
            </span>
          )}
        </div>

        {rows.length === 0 ? (
          <Empty>
            {leiste?.zeitlimit
              ? 'Die Liste wurde nach 5 Sekunden abgebrochen — bitte enger filtern.'
              : leiste && istGefiltert(leiste.zustand)
                ? 'Kein Produkt passt zu diesen Filtern.'
                : archiv
                  ? 'Keine archivierten Produkte.'
                  : 'Keine Produkte gefunden.'}
          </Empty>
        ) : (
          // Eine Form um die Tabelle: Produkte anhaken und allen auf einmal
          // dasselbe Shop-Projekt geben (2026-11-27) — statt einzeln in der Shop-Verfügbarkeit.
          <ActionForm action={setShopProjekt}>
            {darf && !archiv && (
              <div className="actions" style={{ padding: '0 12px 12px' }}>
                <span className="mono-label">Für angehakte</span>
                <input name="projekt" placeholder="Shop-Projekt, z. B. NATIVE 1800" aria-label="Shop-Projekt" style={{ width: 260 }} />
                <button title="Gibt den angehakten Produkten dieses Shop-Projekt; leer entfernt es." type="submit" name="was" value="projekt" className="small">Shop-Projekt setzen</button>
                <span className="small muted">Leer lassen entfernt das Projekt.</span>
                <details className="sammel-mehr">
                  <summary className="small">Nummerierte Auflage</summary>
                  <span className="actions" style={{ marginTop: 8 }}>
                    <input name="auflage" placeholder="Name, z. B. Founders Edition" aria-label="Name der Auflage" style={{ width: 230 }} />
                    <label className="small">Nr.{' '}
                      <input name="von" inputMode="numeric" defaultValue="1" aria-label="erste Nummer" style={{ width: 64 }} />
                    </label>
                    <label className="small">bis{' '}
                      <input name="bis" inputMode="numeric" placeholder="96" aria-label="letzte Nummer" style={{ width: 72 }} />
                    </label>
                    <button title="Hängt die angehakten Produkte an die nummerierte Auflage." type="submit" name="was" value="auflage" className="small">Auflage setzen</button>
                    <span className="small muted">
                      Jedes verkaufte Stück der angehakten Produkte bekommt die nächste Nummer, in Bestellreihenfolge. Name leer = Auflage entfernen.
                    </span>
                  </span>
                </details>
              </div>
            )}
            {leiste && <SortWahl definition={def} pfad="/produkte" zustand={leiste.zustand} fremde={leiste.fremde} />}
            <TableWrap karten>
              <table>
                <thead>
                  <tr>
                    {darf && !archiv && <th style={{ width: 32 }} aria-label="Auswahl" />}
                    <th>{kopf('name', 'Name')}</th>
                    <th>{kopf('shop_projekt', 'Shop-Projekt')}</th>
                    <th className="num">{kopf('varianten', 'Varianten')}</th>
                    <th className="num">Bestand</th>
                    <th>Einheit</th>
                    <th className="num">{kopf('preis', 'Preis')}</th>
                    <th>Beschaffung</th>
                    {archiv && admin && <th />}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      {darf && !archiv && (
                        <td>
                          <input title="Wählt das Produkt für Shop-Projekt oder Auflage aus." type="checkbox" name="template_id" value={r.id} aria-label={`${r.name} auswählen`} />
                        </td>
                      )}
                      <td><Link href={`/produkte/${r.id}`}>{r.name}</Link></td>
                      <td className="small">
                        {r.projekt ?? <span className="muted">—</span>}
                        {r.auflage && <span className="badge info" style={{ marginLeft: 6 }}>{r.auflage}</span>}
                      </td>
                      <td className="num">{r.variants}</td>
                      <td className="num">{qty(r.on_hand)}</td>
                      <td className="mono small">{r.uom}</td>
                      <td className="num">{money(r.list_price)}</td>
                      <td>
                        <span className="actions">
                          {r.route_manufacture && (
                            <span className={`badge ${r.has_bom ? 'info' : 'warn'}`}>
                              {r.has_bom ? 'Fertigung' : 'Fertigung ohne Stückliste'}
                            </span>
                          )}
                          {r.route_buy && <span className="badge neutral">Einkauf</span>}
                        </span>
                      </td>
                      {archiv && admin && (
                        <td className="num">
                          <ActionButton title="Macht das archivierte Produkt mit seinen Varianten wieder aktiv." action={restoreProduct.bind(null, r.id)} className="small">Wiederherstellen</ActionButton>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </ActionForm>
        )}
        <Seiten pfad="/produkte" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
