import Link from 'next/link'
import { sql } from '@/db/client'
import { requireArea } from '@/modules/auth'
import { einstellung } from '@/modules/einstellungen/lesen'
import { Card, Empty, PageHeader, Zustand } from '@/components/ui'
import { dateTime, qty } from '@/modules/shared/format'
import {
  VORRAT_GRENZE,
  naechsteFuer,
  naechsteImFilter,
  sammelVorrat,
  sammelVorratGefiltert,
  type VorratZeile,
} from '@/modules/versand/kommissionieren'
import { KOMMISSIONIEREN } from '@/modules/versand/kommissionieren-definition'
import { Filterleiste, SortWahl } from '@/components/filterleiste'
import { leseAdresse } from '@/modules/listen/adresse'
import { istGefiltert } from '@/modules/listen/zustand'
import { sqlZaehlung } from '@/modules/listen/sql-laden'
import { StartenKnopf } from './starten-knopf'

export const dynamic = 'force-dynamic'

/**
 * Arbeitsvorrat des Kommissionierens (0091), fürs Handy zuerst gebaut:
 * versandbereite Lieferungen, Priorität und ältestes Datum zuerst. „Nächste
 * Bestellung" beansprucht die nächste freie (oder die eigene angefangene)
 * und öffnet den Sammel-Screen. Wer lieber mit Papier sammelt, druckt die
 * Packzettel im Versand und geht damit direkt zum Packtisch.
 */
export default async function KommissionierenPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const user = await requireArea('versand')
  // Filterleiste (Entscheidungslog 2026-12-06): per Einstellung, Standard aus.
  // Aus = die Seite wie bisher (ganzer Vorrat, keine Parameter).
  const leisteAn = (await einstellung<{ kommissionieren?: boolean }>('filterleiste')).kommissionieren === true
  const leiste = leisteAn ? await filterleisteLaden(await searchParams, user.name) : null
  const vorrat = leiste ? leiste.zeilen : await sammelVorrat()
  const [{ aktiv }] = await sql<{ aktiv: boolean }[]>`
    select prozessschritt_aktiv('shopify_bestellung_versand', 'kommissionieren') as aktiv`
  const { manuell_bestaetigen: manuell } = await einstellung<{ manuell_bestaetigen: boolean }>(
    'kommissionieren',
  )
  // Mit Filterleiste zieht „Nächste Bestellung" aus der gefilterten Menge.
  const naechste = leiste ? leiste.naechste : naechsteFuer(vorrat, user.name)
  const gefiltert = leiste ? istGefiltert(leiste.zustand) : false
  // Auftrag und Kunde als Wege (Betreiber 2026-10-01): der Vorrat trägt nur
  // Nummern und Namen — die IDs kommen in EINER Abfrage über alle Zeilen.
  const verweise = new Map(
    (vorrat.length === 0
      ? []
      : await sql<{ id: string; auftrag_id: string | null; kunde_id: string | null }[]>`
          select p.id, so.id as auftrag_id, coalesce(so.partner_id, p.partner_id) as kunde_id
          from stock_pickings p
          left join sales_orders so on so.id = p.origin_id and p.origin_model = 'sales_order'
          where p.id = any(${vorrat.map((z) => z.pickingId)}::uuid[])`
    ).map((v) => [v.id, v]),
  )
  const offen = vorrat.filter((z) => !z.kommissioniertAm)
  const gesammelt = vorrat.filter((z) => z.kommissioniertAm)

  return (
    <>
      <PageHeader
        title="Kommissionieren"
        subtitle="Bestellung für Bestellung die Ware sammeln — am Handy scannen oder mit dem Packzettel, danach zum Packtisch"
        actions={
          <>
            {/* Die Betriebsart ist ein Zustand — sichtbar, wo gesammelt wird. */}
            <Link href="/einstellungen/versand" title="Einstellungen → Versand & Druck">
              <Zustand ton={manuell ? 'warn' : 'ok'}>
                {manuell ? 'ohne Scan erlaubt' : 'Scan-Pflicht'}
              </Zustand>
            </Link>
            <Link title="Öffnet das Scannen: Packzettel scannen, packen und Label erstellen." className="btn" href="/scanner">
              Packen (Scannen)
            </Link>
          </>
        }
      />

      {!aktiv && (
        <div className="notice">
          Der Schritt „Kommissionieren" ist im Versandprozess abgeschaltet — Lieferungen gehen
          direkt zum Packtisch. Sammeln geht trotzdem; einschalten unter{' '}
          <Link href="/prozesse/shopify_bestellung_versand">Prozesse → Versand</Link>.
        </div>
      )}

      {leiste && (
        <Card tight>
          <div className="kommi-leiste">
            <Filterleiste
              definition={KOMMISSIONIEREN}
              pfad="/kommissionieren"
              zaehlung={leiste.zaehlung}
              treffer={leiste.treffer}
              zustand={leiste.zustand}
              fremde={[]}
              ignoriert={leiste.ignoriert}
              produktBaum={leiste.zaehlung.baum}
              einheit={['Lieferung', 'Lieferungen']}
            />
            <SortWahl definition={KOMMISSIONIEREN} pfad="/kommissionieren" zustand={leiste.zustand} fremde={[]} />
          </div>
        </Card>
      )}

      <div className="kommi-start">
        {naechste ? (
          <StartenKnopf className="primary big" pickingId={naechste.pickingId}>
            {naechste.sammler === user.name ? 'Weiter sammeln' : 'Nächste Bestellung'}:{' '}
            <span className="mono">{naechste.number}</span>
          </StartenKnopf>
        ) : (
          <span className="muted">
            {gefiltert
              ? 'Im Filter ist nichts Freies zu sammeln — Filter ändern oder zurücksetzen.'
              : offen.length > 0
                ? 'Alle offenen Bestellungen werden gerade von anderen gesammelt.'
                : 'Nichts zu sammeln — alles Versandbereite ist kommissioniert.'}
          </span>
        )}
        {naechste && gefiltert && (
          <p className="small muted kommi-im-filter">Aus der gefilterten Menge — die Filter stehen oben als Chips.</p>
        )}
      </div>

      {leiste && leiste.treffer > vorrat.length && (
        <div className="notice warn" role="status">
          {vorrat.length} von {leiste.treffer.toLocaleString('de-DE')} angezeigt — Filter eingrenzen.
        </div>
      )}

      <Card title={`Zu sammeln (${offen.length})`} tight>
        {offen.length === 0 ? (
          <Empty>{gefiltert ? 'Keine offene Lieferung passt zu diesen Filtern.' : 'Keine versandbereite Lieferung offen.'}</Empty>
        ) : (
          <ul className="kommi-liste">
            {offen.map((z) => (
              <VorratEintrag key={z.pickingId} z={z} ich={user.name} verweis={verweise.get(z.pickingId)} />
            ))}
          </ul>
        )}
      </Card>

      {gesammelt.length > 0 && (
        <Card title={`Gesammelt — wartet am Packtisch (${gesammelt.length})`} tight>
          <ul className="kommi-liste">
            {gesammelt.map((z) => (
              <VorratEintrag key={z.pickingId} z={z} ich={user.name} verweis={verweise.get(z.pickingId)} />
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}

/**
 * Filterleiste „Kommissionieren" (Entscheidungslog 2026-12-06): Adresse
 * lesen, Zähler, gefilterter Vorrat (höchstens {@link VORRAT_GRENZE}, nach
 * dem Filter) und die nächste Bestellung aus derselben Menge.
 */
async function filterleisteLaden(params: Record<string, string | string[] | undefined>, wer: string) {
  const gelesen = leseAdresse(KOMMISSIONIEREN, params)
  const kontext = { benutzer: wer }
  const zaehlung = await sqlZaehlung(KOMMISSIONIEREN, gelesen.zustand, kontext)
  const zustand = zaehlung.zustand
  const [{ zeilen, treffer }, naechste] = await Promise.all([
    sammelVorratGefiltert(zustand, kontext),
    naechsteImFilter(zustand, wer),
  ])
  return { zustand, zaehlung, zeilen, treffer, naechste, ignoriert: [...gelesen.ignoriert, ...zaehlung.ignoriert], grenze: VORRAT_GRENZE }
}

function VorratEintrag({
  z,
  ich,
  verweis,
}: {
  z: VorratZeile
  ich: string
  verweis?: { auftrag_id: string | null; kunde_id: string | null }
}) {
  const fremd = z.sammler && z.sammler !== ich
  const auftrag = z.shopify ?? z.auftrag
  return (
    <li className="kommi-eintrag">
      <div className="kommi-eintrag-text">
        <div>
          <Link className="mono" href={`/kommissionieren/${z.pickingId}`}>
            {z.number}
          </Link>{' '}
          {auftrag && verweis?.auftrag_id ? (
            <Link className="mono small" href={`/verkauf/${verweis.auftrag_id}`}>{auftrag}</Link>
          ) : (
            <span className="mono small muted">{auftrag ?? ''}</span>
          )}
        </div>
        <div className="small">
          {z.kunde && verweis?.kunde_id ? (
            <Link href={`/kontakte/${verweis.kunde_id}`}>{z.kunde}</Link>
          ) : (
            (z.kunde ?? '—')
          )}
        </div>
        <div className="actions" style={{ gap: 8, marginTop: 4 }}>
          <span className="mono-label">
            {z.positionen} Artikel · {qty(z.stueck)} Stück
          </span>
          {z.priority && <Zustand ton="warn">Priorität</Zustand>}
          {z.sammler && <Zustand ton="on">sammelt: {z.sammler}</Zustand>}
          {!z.kommissioniertAm && z.gesammeltStueck > 0 && (
            <Zustand ton="warn">
              teilweise {qty(z.gesammeltStueck)}/{qty(z.stueck)}
            </Zustand>
          )}
          {z.kommissioniertAm && (
            <Zustand ton="ok">
              kommissioniert {z.kommissioniertVon ? `von ${z.kommissioniertVon} ` : ''}
              {dateTime(z.kommissioniertAm)}
            </Zustand>
          )}
          {z.packzettelGedrucktAm && <Zustand ton="off">Zettel gedruckt</Zustand>}
        </div>
      </div>
      {!z.kommissioniertAm && !fremd && (
        <div className="kommi-eintrag-knopf">
          <StartenKnopf className="small" pickingId={z.pickingId}>
            {z.sammler === ich ? 'Weiter' : 'Sammeln'}
          </StartenKnopf>
        </div>
      )}
    </li>
  )
}
