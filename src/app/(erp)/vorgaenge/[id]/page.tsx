import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireArea } from '@/modules/auth'
import type { Area } from '@/modules/auth/permissions'
import { sql } from '@/db/client'
import { ActionForm } from '@/components/action-button'
import { FeldEingabe } from '@/components/feld-eingabe'
import { ProzessAktionen } from '@/components/prozess-aktionen'
import { ProzessPanel } from '@/components/prozess-panel'
import { MailVerlauf } from '@/components/mail-verlauf'
import { RecordComments } from '@/components/record-comments'
import { Card, PageHeader } from '@/components/ui'
import { naechsteAngebote } from '@/modules/prozesse/angebote'
import type { FormularFeld } from '@/modules/prozesse/schema-felder'
import { LABELS, dateTime } from '@/modules/shared/format'
import { vorgangKopfAendern } from '../actions'
import { Auswahl } from '@/components/auswahl'
import { kurzKunde } from '@/app/(erp)/kurzanlage'

export const dynamic = 'force-dynamic'

/**
 * Ein generischer Vorgang als ECHTE MASKE (Kanon der Fachbeleg-Seiten):
 * Kopf mit übersetztem Zustand, editierbare Details-Karte (Titel, Kunde,
 * alle eigenen Felder mit Ist-Werten), „Als Nächstes möglich" als eigene
 * Arbeitskarte — und der Ablaufplan als einklappbarer Kontext am Seitenende
 * statt als dominierender erster Block. Die Seite kennt keinen Prozess beim
 * Namen; alles kommt aus der Definition.
 */
export default async function VorgangDetail({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  const [v] = await sql<
    {
      id: string
      number: string
      prozess_code: string
      prozess_name: string
      bereich: string
      titel: string | null
      state: string
      partner: string | null
      partner_id: string | null
      zusatz: Record<string, unknown>
      origin_model: string | null
      origin_id: string | null
      origin_label: string | null
      quelle: string
      created_at: string
    }[]
  >`
    select v.id, v.number, v.prozess_code, p.name as prozess_name, p.bereich,
           v.titel, v.state, pa.name as partner, v.partner_id, v.zusatz,
           v.origin_model, v.origin_id, v.origin_label, v.quelle, v.created_at
    from vorgaenge v
    join prozesse p on p.code = v.prozess_code
    left join partners pa on pa.id = v.partner_id
    where v.id = ${id}`
  if (!v) notFound()

  // Rechte am Bereich des Prozesses — ein Personalablauf gehört hinter die
  // Personalschranke, nicht pauschal hinter den Verkauf (wie die Liste).
  const user = await requireArea(v.bereich as Area)
  // …und Vorgänge sind Büroarbeit (Werker-Sicht, 2026-11-29).
  await requireArea('vorgaenge')

  // Der Zustand in Kundensprache: der Schritt, der ihn gesetzt hat.
  const [zustandsSchritt] = await sql<{ name: string }[]>`
    select name from prozess_schritte
    where version_id = prozess_aktive_version(${v.prozess_code}) and zustand = ${v.state}
    order by sequence, code
    limit 1`

  // Alle eigenen Felder des Ablaufs — mit Typ/Auswahl, denn hier wird
  // EDITIERT, nicht nur angezeigt.
  const defs = await sql<
    { name: string; label: string; typ: string; auswahl: string[] | null; gruppe: string | null }[]
  >`
    select name, label, typ, auswahl, gruppe from feld_definitionen
    where modell = 'vorgang' and (prozess_code is null or prozess_code = ${v.prozess_code})
    order by prozess_code nulls last, sequence, name`
  const zusatz = v.zusatz ?? {}
  const bekannt = new Set(defs.map((f) => f.name))
  // Werte ohne Definition (Feld nachträglich entfernt) gehen nicht verloren.
  const verwaist = Object.entries(zusatz).filter(([name]) => !bekannt.has(name))

  // Felder mit Gruppe (0163) stehen unter ihrer Überschrift, in der
  // Reihenfolge, in der die Gruppen zuerst vorkommen; der Rest davor.
  const gruppen: { titel: string | null; felder: FormularFeld[] }[] = []
  const felder: FormularFeld[] = defs.map((f) => ({
    name: `zusatz.${f.name}`,
    label: f.label,
    typ: f.typ as FormularFeld['typ'],
    // Bewusst ohne Pflicht: das ist die Korrektur-Maske. Pflicht erzwingt
    // die Schrittmaske — hier würde sie das Speichern anderer Felder blockieren.
    pflicht: false,
    ...(f.auswahl?.length ? { auswahl: f.auswahl } : {}),
    ...(zusatz[f.name] != null ? { vorgabe: zusatz[f.name] } : {}),
  }))
  defs.forEach((f, i) => {
    const titel = f.gruppe?.trim() || null
    const gruppe = gruppen.find((g) => g.titel === titel)
    if (gruppe) {
      gruppe.felder.push(felder[i])
    } else {
      gruppen.push({ titel, felder: [felder[i]] })
    }
  })
  gruppen.sort((a, b) => Number(a.titel !== null) - Number(b.titel !== null))

  const partner = await sql<{ id: string; name: string }[]>`
    select id, name from partners order by name limit 500`

  // Die Fuge zum Fachbeleg (0072): hängt ein Auftrag über origin am Vorgang,
  // ist er von hier aus einen Klick entfernt — die eine Wahrheit ist die
  // origin-Spalte am KIND, kein zweiter Verweis am Vorgang.
  const [auftrag] = await sql<{ id: string; number: string }[]>`
    select id, number from sales_orders
    where origin_model = 'vorgang' and origin_id = ${v.id}`
  // Dasselbe für die Reparatur (0081): der Reparaturauftrag aus einer
  // angenommenen Reparaturanfrage hängt über origin am Vorgang.
  const [reparatur] = await sql<{ id: string; number: string; state: string }[]>`
    select id, number, state from repair_orders
    where origin_model = 'vorgang' and origin_id = ${v.id}`

  // Herkunft dieses Vorgangs (falls er selbst Kind eines Belegs ist).
  const HERKUNFT_ROUTE: Record<string, string> = {
    vorgang: '/vorgaenge',
    sales_order: '/verkauf',
    repair_order: '/reparatur',
    purchase_order: '/einkauf',
  }
  const herkunftHref =
    v.origin_model && v.origin_id && HERKUNFT_ROUTE[v.origin_model]
      ? `${HERKUNFT_ROUTE[v.origin_model]}/${v.origin_id}`
      : null

  const { angebote, passiv } = await naechsteAngebote(
    v.prozess_code,
    v.id,
    user.role,
    user.befugnisse,
  )

  return (
    <>
      <PageHeader
        title={<span className="mono">{v.number}</span>}
        subtitle={
          <>
            <Link href={`/vorgaenge/prozess/${v.prozess_code}`}>{v.prozess_name}</Link>
            {v.titel && <> · {v.titel}</>}
            {v.partner && (
              <>
                {' '}·{' '}
                {v.partner_id ? <Link href={`/kontakte/${v.partner_id}`}>{v.partner}</Link> : v.partner}
              </>
            )}
            {v.origin_label && (
              <>
                {' '}· entstanden aus{' '}
                {herkunftHref ? (
                  <Link href={herkunftHref} className="mono">{v.origin_label}</Link>
                ) : (
                  <span className="mono">{v.origin_label}</span>
                )}
              </>
            )}
            {' '}· angelegt <span className="mono">{dateTime(v.created_at)}</span>
          </>
        }
        actions={
          <>
            <Link
              className="badge info"
              href={`/vorgaenge/prozess/${v.prozess_code}?zustand=${encodeURIComponent(v.state)}`}
              title="Alle Vorgänge dieses Ablaufs in diesem Zustand"
            >
              {zustandsSchritt?.name ?? v.state}
            </Link>
            {v.quelle === 'kundenformular' && (
              <span className="badge neutral" title="Über die öffentliche Seite /service/reparatur eingegangen">
                Kundenformular
              </span>
            )}
            {v.quelle === 'shop' && (
              <span className="badge neutral" title="Über das Reparaturformular im Shop eingegangen (App Proxy)">
                Shop-Formular
              </span>
            )}
            {auftrag && (
              <Link title="Öffnet den Verkaufsauftrag zu diesem Vorgang." className="btn" href={`/verkauf/${auftrag.id}`}>
                Auftrag {auftrag.number}
              </Link>
            )}
            {reparatur && (
              <Link title="Öffnet den Reparaturauftrag zu diesem Vorgang." className="btn" href={`/reparatur/${reparatur.id}`}>
                Reparatur <span className="mono">{reparatur.number}</span>
                {/* Der Stand der Reparatur gleich mit — ein Klick führt hin. */}
                {' '}
                <span className="muted small">· {LABELS.repair[reparatur.state as keyof typeof LABELS.repair] ?? reparatur.state}</span>
              </Link>
            )}
            <Link title="Öffnet die Liste aller Vorgänge dieses Ablaufs." className="btn" href={`/vorgaenge/prozess/${v.prozess_code}`}>
              Alle „{v.prozess_name}"
            </Link>
            <Link title="Öffnet die Liste aller Vorgänge." className="btn" href="/vorgaenge">Alle Vorgänge</Link>
          </>
        }
      />

      <Card title="Als Nächstes möglich">
        {angebote.length === 0 && passiv.length === 0 ? (
          <span className="muted small">
            Nichts — der Ablauf ist am Ende oder wartet. Die Felder unten bleiben trotzdem
            korrigierbar.
          </span>
        ) : (
          <>
            {angebote.length > 0 && <ProzessAktionen schritte={angebote} recordId={v.id} />}
            {passiv.length > 0 && (
              <div className="actions" style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
                {passiv.map((s) => (
                  <span key={s.code} className="badge neutral" title={s.art}>
                    {s.name} — wartet
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </Card>

      <Card title="Details">
        <ActionForm action={vorgangKopfAendern.bind(null, v.id)}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <label className="field" style={{ flex: 2, minWidth: 220 }}>
              <span>Titel</span>
              <input name="titel" maxLength={200} defaultValue={v.titel ?? ''} />
            </label>
            <label className="field" style={{ minWidth: 220 }}>
              <span>Kunde/Partner</span>
              <Auswahl kurzanlage={kurzKunde(user)} name="partner_id" defaultValue={v.partner_id ?? ''}>
                <option value="">— auswählen —</option>
                {partner.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Auswahl>
            </label>
          </div>
          {gruppen.map((g) => (
            <fieldset key={g.titel ?? ''} className="feldgruppe">
              {g.titel && <legend>{g.titel}</legend>}
              <div className="row">
                {g.felder.map((f) => (
                  <FeldEingabe key={f.name} feld={f} />
                ))}
              </div>
            </fieldset>
          ))}
          <div className="actions" style={{ marginTop: 10 }}>
            <button title="Speichert Titel, Kunde und Felder; der Ablauf bleibt, wo er ist." className="primary small" type="submit">Speichern</button>
            <span className="muted small">
              Änderungen hier bewegen den Ablauf nicht — sie pflegen seine Daten.
            </span>
          </div>
        </ActionForm>
        {verwaist.length > 0 && (
          <p className="muted small" style={{ marginBottom: 0 }}>
            Ohne Felddefinition (Feld wurde entfernt):{' '}
            {verwaist.map(([name, wert]) => `${name} = ${String(wert)}`).join(' · ')}
          </p>
        )}
      </Card>

      <MailVerlauf modell="vorgang" recordId={v.id} />

      <RecordComments model="vorgang" recordId={v.id} path={`/vorgaenge/${v.id}`} />

      {/* Der Ablaufplan ist Kontext, nicht Inhalt: eingeklappt am Ende statt
          560 px am Anfang (seit 2026-10-18 klappt ProzessPanel nurDiagramm
          selbst ein — derselbe „Ablauf"-Baustein auf allen Belegseiten). */}
      <ProzessPanel
        prozessCode={v.prozess_code}
        recordId={v.id}
        rolle={user.rollen}
        befugnisse={user.befugnisse}
        nurDiagramm
      />
    </>
  )
}
