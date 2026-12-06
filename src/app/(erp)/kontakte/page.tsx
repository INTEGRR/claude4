import Link from 'next/link'
import { sql } from '@/db/client'
import { requireArea } from '@/modules/auth'
import { ActionForm } from '@/components/action-button'
import { Card, Empty, PageHeader, TableWrap } from '@/components/ui'
import { Schublade } from '@/components/schublade'
import { createPartner } from './actions'
import { gesamtAus, seitenParameter } from '@/modules/shared/seiten'
import { GroesseBehalten, Seiten } from '@/components/seiten'
import { einstellung } from '@/modules/einstellungen/lesen'
import { Filterleiste, SortKopf, SortWahl } from '@/components/filterleiste'
import { hrefFuer } from '@/modules/listen/adresse'
import { schemaVon } from '@/modules/listen/typen'
import { istGefiltert } from '@/modules/listen/zustand'
import { leisteLaden } from '@/modules/listen/seite-laden'
import { KONTAKTARTEN, KONTAKTE } from '@/modules/kontakte/kontakte-definition'
import { kontaktListe } from '@/modules/kontakte/kontaktliste'

export const dynamic = 'force-dynamic'

export default async function KontaktePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireArea('kontakte')
  const params = await searchParams
  const { q, art } = params as { q?: string; art?: string }
  const seite = seitenParameter(params)
  // Filterleiste (Entscheidungslog 2026-12-06): per Einstellung, Standard aus.
  // Ein: ohne Unterkontakte (Betreiber), „Alle inkl. Adressen" per Umschalter.
  const leisteAn = (await einstellung<{ kontakte?: boolean }>('filterleiste')).kontakte === true
  const mitAdressen = params.adressen === '1'
  const kontext = { umschalter: { adressen: mitAdressen ? '1' : '' } }
  const leiste = leisteAn ? await leisteLaden(KONTAKTE, params, seite, (db, zustand) => kontaktListe(db, zustand, seite, kontext), kontext) : null
  const adressenHref = (ziel: boolean) =>
    leiste
      ? hrefFuer('/kontakte', schemaVon(KONTAKTE), leiste.zustand, [
          ...leiste.fremde.filter(([k]) => k !== 'adressen'),
          ...(ziel ? ([['adressen', '1']] as [string, string][]) : []),
        ])
      : '/kontakte'
  const kopf = (k: string, text: string) =>
    leiste ? (
      <SortKopf definition={KONTAKTE} pfad="/kontakte" zustand={leiste.zustand} fremde={leiste.fremde} schluessel={k}>
        {text}
      </SortKopf>
    ) : (
      text
    )
  const artText = new Map(KONTAKTARTEN.map((a) => [a.wert, a.label]))

  const rows = leiste ? leiste.rows : await sql<
    {
      id: string
      name: string
      is_customer: boolean
      is_vendor: boolean
      email: string | null
      city: string | null
      country_code: string
      orders: number
    }[]
  >`
    select count(*) over () as gesamt, p.id, p.name, p.is_customer, p.is_vendor, p.email, p.city, p.country_code,
           ((select count(*) from sales_orders so where so.partner_id = p.id)
            + (select count(*) from purchase_orders po where po.vendor_id = p.id))::int as orders
    from partners p
    where p.active
      and (${q ?? null}::text is null or p.name ilike ${'%' + (q ?? '') + '%'}
           or coalesce(p.email,'') ilike ${'%' + (q ?? '') + '%'})
      and (${art ?? null}::text is null
           or (${art ?? null} = 'kunden' and p.is_customer)
           or (${art ?? null} = 'lieferanten' and p.is_vendor))
    order by p.name limit ${seite.limit} offset ${seite.offset}`
  const gesamt = leiste ? leiste.treffer : gesamtAus(rows)

  return (
    <>
      <PageHeader title="Kontakte" subtitle="Kunden und Lieferanten" actions={
            <Schublade id="neu-kontakt" knopf="+ Neuer Kontakt" titel="Neuer Kontakt">
            <ActionForm action={createPartner}>
              {/* BUG/00013: Personen brauchen Vor- UND Nachname — daraus entsteht
                  der Anzeigename. Firmen tragen genau einen Namen. Welche Felder
                  zählen, entscheidet der Haken „Firma"; geprüft wird das in der
                  Registry-Aktion, nicht nur hier. */}
              <div className="row">
                <label className="field" style={{ flex: 2 }}>
                  <span>Firmenname</span>
                  <input name="name" placeholder="nur bei Firmen" />
                </label>
                <label className="field">
                  <span>Vorname</span>
                  <input name="vorname" placeholder="bei Personen" />
                </label>
                <label className="field">
                  <span>Nachname</span>
                  <input name="nachname" placeholder="bei Personen" />
                </label>
              </div>
              <div className="row">
                <label className="field">
                  <span>E-Mail</span>
                  <input type="email" name="email" placeholder="für Bestellungen nötig" />
                </label>
                <label className="field">
                  <span>Telefon</span>
                  <input name="phone" />
                </label>
                <label className="field">
                  <span>USt-ID</span>
                  <input className="mono" name="vat" />
                </label>
              </div>
              <div className="row">
                <label className="field" style={{ flex: 2 }}>
                  <span>Straße</span>
                  <input name="street" />
                </label>
                <label className="field">
                  <span>Hausnummer</span>
                  <input name="house_number" placeholder="für DHL nötig" />
                </label>
                <label className="field">
                  <span>PLZ</span>
                  <input className="mono" name="zip" />
                </label>
                <label className="field">
                  <span>Ort</span>
                  <input name="city" />
                </label>
                <label className="field">
                  <span>Land</span>
                  <input className="mono" name="country_code" defaultValue="DE" maxLength={2} />
                </label>
              </div>
              <div className="row" style={{ alignItems: 'center', marginBottom: 12 }}>
                <label title="Kennzeichnet den Kontakt als Firma statt als Person." className="shrink field"><input type="checkbox" name="is_company" defaultChecked /> Firma</label>
                <label title="Führt den Kontakt als Kunden." className="shrink field"><input type="checkbox" name="is_customer" defaultChecked /> Kunde</label>
                <label title="Führt den Kontakt als Lieferanten." className="shrink field"><input type="checkbox" name="is_vendor" /> Lieferant</label>
              </div>
              <button title="Legt den Kontakt mit diesen Angaben an." className="primary" type="submit">Kontakt anlegen</button>
            </ActionForm>

          </Schublade>
        }
      />

      <Card tight>
        {leiste ? (
          <>
            <Filterleiste
              definition={KONTAKTE}
              pfad="/kontakte"
              zaehlung={leiste.zaehlung}
              treffer={leiste.treffer}
              zustand={leiste.zustand}
              fremde={leiste.fremde}
              ignoriert={leiste.ignoriert}
              einheit={['Kontakt', 'Kontakte']}
            />
            <nav className="actions small" style={{ padding: '0 12px 8px' }} aria-label="Unterkontakte">
              <Link title="Zeigt nur Kontakte ohne ihre Liefer- und Rechnungsadressen." className="btn small" href={adressenHref(false)} aria-current={mitAdressen ? undefined : 'true'} scroll={false}>
                Ohne Adressen
              </Link>
              <Link title="Zeigt alle Kontakte samt Liefer- und Rechnungsadressen und Ansprechpartnern — die bisherige Gesamtmenge." className="btn small" href={adressenHref(true)} aria-current={mitAdressen ? 'true' : undefined} scroll={false}>
                Alle inkl. Adressen
              </Link>
            </nav>
          </>
        ) : (
        <div className="actions" style={{ padding: 12, alignItems: 'flex-end' }}>
          {[
            { key: undefined, label: 'Alle' },
            { key: 'kunden', label: 'Kunden' },
            { key: 'lieferanten', label: 'Lieferanten' },
          ].map((f) => {
            // Aktiver Filter: Akzentkante statt oranger Fläche.
            const aktiv = art === f.key
            return (
              <Link title="Filtert die Kontakte nach dieser Art."
                key={f.label}
                href={f.key ? `/kontakte?art=${f.key}` : '/kontakte'}
                className="btn small"
                aria-current={aktiv ? 'page' : undefined}
              >
                {f.label}
              </Link>
            )
          })}
          <form style={{ marginLeft: 'auto' }}>
            <label className="field" style={{ marginBottom: 0 }}>
              <span>Suche</span>
              <GroesseBehalten params={params} />
              <input type="search" name="q" placeholder="Name oder E-Mail" defaultValue={q ?? ''} style={{ width: 220 }} />
            </label>
          </form>
        </div>
        )}

        {rows.length === 0 ? (
          <Empty>
            {leiste?.zeitlimit
              ? 'Die Liste wurde nach 5 Sekunden abgebrochen — bitte enger filtern.'
              : leiste && istGefiltert(leiste.zustand)
                ? 'Kein Kontakt passt zu diesen Filtern.'
                : 'Keine Kontakte gefunden.'}
          </Empty>
        ) : (
          <>
          {leiste && <SortWahl definition={KONTAKTE} pfad="/kontakte" zustand={leiste.zustand} fremde={leiste.fremde} />}
          <TableWrap karten>
            <table>
              <thead>
                <tr>
                  <th>{kopf('name', 'Name')}</th>
                  <th>Rolle</th>
                  <th>{kopf('email', 'E-Mail')}</th>
                  <th>{kopf('ort', 'Ort')}</th>
                  <th className="num">Belege</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/kontakte/${r.id}`}>{r.name}</Link>
                      {'eltern' in r && r.eltern && (
                        <div className="small muted">
                          {artText.get(r.partner_type) ?? 'Kontakt'} von {r.eltern}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className="actions" style={{ gap: 6 }}>
                        {r.is_customer && <span className="badge info">Kunde</span>}
                        {r.is_vendor && <span className="badge neutral">Lieferant</span>}
                      </span>
                    </td>
                    <td className="small">{r.email ?? <span className="muted">—</span>}</td>
                    <td className="small">
                      {r.city ? (
                        <>
                          {r.city} <span className="mono">({r.country_code})</span>
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="num">{r.orders}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          </>
        )}
        <Seiten pfad="/kontakte" params={params} seite={seite} gesamt={gesamt} />
      </Card>
    </>
  )
}
