import Link from 'next/link'
import { ActionForm } from '@/components/action-button'
import { Card, Empty, Money, TableWrap } from '@/components/ui'
import type {
  CockpitKopf,
  CockpitWarnung,
  Geraet,
  KundenAdresse,
  OffenerPunkt,
  ZeitleistenZeile,
} from '@/modules/kontakte/cockpit'
import {
  ZEITLEISTE_ARTEN,
  type ZeitleistenArt,
  gewaehrleistungBis,
  zielHref,
} from '@/modules/kontakte/cockpit-logik'
import { type LabelArt, date, label, money } from '@/modules/shared/format'
import { adresseEntfernen, adresseHinzufuegen } from '../actions'

/**
 * Kunden-Cockpit (0161): oben die Zahlen und Warnungen, darunter was gerade
 * offen ist, dann die Zeitleiste aller Belege mit Filter und Suche, rechts
 * Geräte und Adressen. Alles serverseitig, Filter und Suche sind Links bzw.
 * ein GET-Formular — keine Client-Logik.
 */

const BELEGART_JE_ZEILE: Partial<Record<ZeitleistenArt, LabelArt>> = {
  ticket: 'support_ticket',
  bestellung: 'sale',
  sendung: 'shipment',
  rechnung: 'kundenrechnung',
  retoure: 'retoure',
  reparatur: 'repair',
}

const ART_KURZ: Record<string, string> = {
  ticket: 'Ticket',
  bestellung: 'Bestellung',
  sendung: 'Versand',
  rechnung: 'Rechnung',
  retoure: 'Retoure',
  reparatur: 'Reparatur',
  vorgang: 'Vorgang',
  notiz: 'Notiz',
  hinweis: 'Hinweis',
}

function statusText(art: string, status: string | null): string | null {
  if (!status) return null
  const kind = BELEGART_JE_ZEILE[art as ZeitleistenArt]
  return kind ? label(kind, status) : status
}

function offenerStatus(p: OffenerPunkt): string {
  if (p.art !== 'bestellung') return statusText(p.art, p.status) ?? p.status
  const alsSendung = label('shipment', p.status)
  return alsSendung !== p.status ? alsSendung : label('delivery', p.status)
}

function passtZurSpur(z: ZeitleistenZeile, spur: string | undefined): boolean {
  return Boolean(spur) && z.ziel_id === spur
}

export function CockpitKopfzeile({
  kopf,
  warnungen,
  adressen,
  telefon,
}: {
  kopf: CockpitKopf
  warnungen: CockpitWarnung[]
  adressen: KundenAdresse[]
  telefon: string | null
}) {
  return (
    <div className="cockpit-kopf">
      <div className="cockpit-zahlen">
        <div>
          <span className="mono-label">Kunde seit</span>
          <strong>{kopf.kunde_seit ? date(kopf.kunde_seit) : '—'}</strong>
        </div>
        <div>
          <span className="mono-label">Bestellungen</span>
          <strong>{kopf.bestellungen}</strong>
        </div>
        <div>
          <span className="mono-label">Umsatz (berechnet)</span>
          <strong>{money(kopf.umsatz)}</strong>
        </div>
        <div>
          <span className="mono-label">Offen</span>
          <strong className={kopf.offen > 0 ? 'text-warn' : undefined}>{money(kopf.offen)}</strong>
        </div>
        <div>
          <span className="mono-label">Kontakt</span>
          <span className="small">
            {adressen[0]?.email ?? 'keine E-Mail'}
            {adressen.length > 1 && <span className="muted"> (+{adressen.length - 1})</span>}
            {telefon && <> · {telefon}</>}
          </span>
        </div>
      </div>
      {warnungen.map((w) => (
        <div key={`${w.ziel_modell}-${w.ziel_id}-${w.text}`} className="notice warn small">
          {zielHref(w.ziel_modell, w.ziel_id) ? (
            <Link href={zielHref(w.ziel_modell, w.ziel_id)!}>{w.text}</Link>
          ) : (
            w.text
          )}
        </div>
      ))}
    </div>
  )
}

export function JetztOffen({ punkte }: { punkte: OffenerPunkt[] }) {
  return (
    <Card title={`Jetzt offen (${punkte.length})`} tight>
      {punkte.length === 0 ? (
        <Empty>Nichts offen — alles erledigt.</Empty>
      ) : (
        <TableWrap>
          <table>
            <tbody>
              {punkte.map((p) => {
                const href = zielHref(p.ziel_modell, p.ziel_id)
                return (
                  <tr key={`${p.art}-${p.ziel_id}`}>
                    <td className="mono nowrap">{href ? <Link href={href}>{p.nummer}</Link> : p.nummer}</td>
                    <td style={{ minWidth: 200 }}>
                      {p.text}
                      {p.betrag !== null && (
                        <>
                          {' · '}
                          <Money value={p.betrag} currency={p.waehrung ?? 'EUR'} />
                        </>
                      )}
                      {p.extern_link && (
                        <>
                          {' '}
                          <a className="small" href={p.extern_link} target="_blank" rel="noreferrer">
                            Sendungsverfolgung
                          </a>
                        </>
                      )}
                    </td>
                    <td><span className="badge neutral">{offenerStatus(p)}</span></td>
                    <td className="mono nowrap small muted">{p.datum ? date(p.datum) : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Card>
  )
}

export function Zeitleiste({
  partnerId,
  zeilen,
  art,
  suche,
  spur,
  mitSupport,
}: {
  partnerId: string
  zeilen: ZeitleistenZeile[]
  art?: ZeitleistenArt
  suche?: string
  spur?: string
  /** Support-Tickets zeigen (Befugnis support:zugriff) — sonst fehlt auch der Filterknopf. */
  mitSupport?: boolean
}) {
  const basis = `/kontakte/${partnerId}`
  const mit = (neu: { art?: string }) => {
    const p = new URLSearchParams()
    if (neu.art) {
      p.set('art', neu.art)
    }
    if (suche) {
      p.set('zq', suche)
    }
    const qs = p.toString()
    return `${basis}${qs ? `?${qs}` : ''}#zeitleiste`
  }
  return (
    <div id="zeitleiste">
      <Card
        title={`Zeitleiste (${zeilen.length}${zeilen.length === 200 ? '+' : ''})`}
        actions={
          <form method="get" action={`${basis}#zeitleiste`} className="row" style={{ gap: 6 }}>
            {art && <input type="hidden" name="art" value={art} />}
            <input
              type="search"
              name="zq"
              defaultValue={suche ?? ''}
              placeholder="Suche im Kunden …"
              aria-label="Suche in der Zeitleiste des Kunden"
              maxLength={100}
              style={{ width: 200 }}
            />
          </form>
        }
        tight
      >
        <div className="cockpit-filter">
          <Link className="btn" href={mit({})} aria-current={art ? undefined : 'true'} title="Zeigt alle Belege des Kunden.">
            Alle
          </Link>
          {ZEITLEISTE_ARTEN.filter((a) => a.key !== 'ticket' || mitSupport).map((a) => (
            <Link
              key={a.key}
              className="btn"
              href={mit({ art: a.key })}
              aria-current={art === a.key ? 'true' : undefined}
              title={`Zeigt nur ${a.label} des Kunden.`}
            >
              {a.label}
            </Link>
          ))}
        </div>
        {zeilen.length === 0 ? (
          <Empty>{suche || art ? 'Nichts gefunden.' : 'Noch keine Belege.'}</Empty>
        ) : (
          <TableWrap>
            <table>
              <tbody>
                {zeilen.map((z, i) => {
                  const ersteMarke = passtZurSpur(z, spur) && zeilen.findIndex((x) => passtZurSpur(x, spur)) === i
                  const href = zielHref(z.ziel_modell, z.ziel_id)
                  const markiert = passtZurSpur(z, spur)
                  const status =
                    z.art === 'notiz' || (z.art === 'bestellung' && z.status === 'sale') ? null : statusText(z.art, z.status)
                  return (
                    <tr key={`${z.art}-${z.ziel_id}-${i}`} className={markiert ? 'markiert' : undefined} id={ersteMarke ? 'spur' : undefined}>
                      <td className="mono nowrap small muted">{z.datum ? date(z.datum) : ''}</td>
                      <td className="small nowrap"><span className="badge neutral">{ART_KURZ[z.art] ?? z.art}</span></td>
                      <td className="mono nowrap">
                        {z.nummer ? (href ? <Link href={href}>{z.nummer}</Link> : z.nummer) : ''}
                      </td>
                      <td style={{ minWidth: 160 }}>
                        {z.titel}
                        {z.art === 'notiz' && z.status && <span className="small muted"> · {z.status}</span>}
                        {z.extern_link && (
                          <>
                            {' '}
                            <a className="small" href={z.extern_link} target="_blank" rel="noreferrer">
                              verfolgen
                            </a>
                          </>
                        )}
                      </td>
                      <td className="nowrap">{z.betrag !== null && <Money value={z.betrag} currency={z.waehrung ?? 'EUR'} />}</td>
                      <td className="nowrap">{status && <span className="badge neutral">{status}</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </div>
  )
}

export function GeraeteKarte({ geraete }: { geraete: Geraet[] }) {
  return (
    <Card title={`Geräte (${geraete.length})`} tight>
      {geraete.length === 0 ? (
        <Empty>Keine Geräte mit Los zugeordnet.</Empty>
      ) : (
        <TableWrap>
          <table>
            <tbody>
              {geraete.map((g) => (
                <tr key={`${g.lot_id}-${g.sales_order_id}`}>
                  <td>
                    {g.produkt}
                    <div className="small muted mono">Los {g.los}</div>
                  </td>
                  <td className="small">
                    <Link href={`/verkauf/${g.sales_order_id}`}>{g.auftrag}</Link>
                    {g.geliefert_am && (
                      <div className="muted">
                        Gewährleistung bis {date(gewaehrleistungBis(new Date(g.geliefert_am)))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Card>
  )
}

const HERKUNFT: Record<KundenAdresse['herkunft'], string> = {
  stammdaten: 'Stammdaten',
  zweitadresse: 'zugeordnet',
  bestellung: 'aus Bestellung',
  retoure: 'aus Retoure',
}

export function AdressenKarte({ partnerId, adressen }: { partnerId: string; adressen: KundenAdresse[] }) {
  return (
    <Card title={`E-Mail-Adressen (${adressen.length})`} tight>
      {adressen.length > 0 && (
        <TableWrap>
          <table>
            <tbody>
              {adressen.map((a) => (
                <tr key={a.email}>
                  <td className="small">{a.email}</td>
                  <td className="small muted nowrap">{HERKUNFT[a.herkunft]}</td>
                  <td className="nowrap">
                    {a.herkunft === 'zweitadresse' && a.id && (
                      <ActionForm action={adresseEntfernen.bind(null, partnerId)}>
                        <input type="hidden" name="adresse_id" value={a.id} />
                        <button type="submit" className="small" title="Nimmt die Adresse wieder vom Kontakt.">
                          entfernen
                        </button>
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <div style={{ padding: 12 }}>
        <ActionForm action={adresseHinzufuegen.bind(null, partnerId)}>
          <div className="row">
            <label className="field">
              <span>Weitere Adresse</span>
              <input type="email" name="email" required placeholder="name@beispiel.de" />
            </label>
            <div className="shrink field">
              <button type="submit" title="Ordnet die Adresse diesem Kontakt zu; die Suche findet ihn dann auch darüber.">
                Zuordnen
              </button>
            </div>
          </div>
        </ActionForm>
      </div>
    </Card>
  )
}
