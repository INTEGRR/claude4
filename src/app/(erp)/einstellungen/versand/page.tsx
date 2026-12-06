import Link from 'next/link'
import { requireArea } from '@/modules/auth'
import { ActionForm } from '@/components/action-button'
import { Card, Empty, TableWrap, Zustand } from '@/components/ui'
import { EinstellungenKopf } from '@/components/einstellungen-kopf'
import { serverAktion } from '@/modules/prozesse/server-aktion'
import { einstellung } from '@/modules/einstellungen/lesen'
import { DRUCKFORMATE } from '@/modules/einstellungen/finanz-parameter'
import { dateTime } from '@/modules/shared/format'
import { Auswahl } from '@/components/auswahl'

export const dynamic = 'force-dynamic'

/** Ein Agent gilt als lebendig, wenn er in dieser Zeit abgeholt hat (er fragt alle paar Sekunden). */
const AGENT_LEBT_MINUTEN = 15

async function versandVorgabenSpeichern(formData: FormData) {
  'use server'
  return serverAktion('einstellungen.versand_vorgaben_setzen', { formData })
}

async function kommissionierenSpeichern(formData: FormData) {
  'use server'
  return serverAktion('einstellungen.kommissionieren_setzen', { formData })
}

async function filterleisteSpeichern(formData: FormData) {
  'use server'
  return serverAktion('einstellungen.filterleiste_setzen', { formData })
}

async function druckbrueckeSpeichern(formData: FormData) {
  'use server'
  return serverAktion('einstellungen.druckbruecke_setzen', { formData })
}

export default async function VersandPage() {
  await requireArea('einstellungen')
  const dhl = await einstellung<{ print_format: string }>('dhl')
  const druck = await einstellung<{ modus: string; token: string; agenten: Record<string, string> }>('druckbruecke')
  const kommi = await einstellung<{ manuell_bestaetigen: boolean }>('kommissionieren')
  const leiste = await einstellung<Partial<Record<string, boolean>>>('filterleiste')
  const leisteListen = [
    {
      k: 'versand' as const,
      an: Boolean(leiste.versand),
      titel: 'Versandbereit auf /versand',
      text: 'Ansichten (Einzelpositionen, Kleinpaket, Welt …), Schnellsuche über alle Spalten, Filter je Feld als Chips, Produkt als Baum, Sortieren per Spaltenkopf.',
      tip: 'Zeigt auf /versand die neue Filterleiste statt des Formulars mit vier Feldern.',
    },
    {
      k: 'kommissionieren' as const,
      an: Boolean(leiste.kommissionieren),
      titel: 'Sammelvorrat auf /kommissionieren',
      text: 'Wellen sammeln: Produkt, SKU, Einzelposition, Dringend, Sammler … — „Nächste Bestellung" zieht dann aus der gefilterten Menge.',
      tip: 'Zeigt auf /kommissionieren die Filterleiste über dem Sammelvorrat.',
    },
    {
      k: 'fertigung' as const,
      an: Boolean(leiste.fertigung),
      titel: 'Fertigungsaufträge auf /fertigung',
      text: 'Status, Produkt, Termin, Material, Auftrag, Überfällig, Startbar … — gefiltert in der Datenbank, Blättern behält den Filter.',
      tip: 'Zeigt auf /fertigung die Filterleiste statt der Status-Schilder und des Produktfilters.',
    },
    // Schritt 4 (2026-12-06): lesende Listen.
    {
      k: 'verkauf' as const,
      an: Boolean(leiste.verkauf),
      titel: 'Verkaufsaufträge auf /verkauf',
      text: 'Kunde, Status, Lieferstatus, Bestelldatum, Produkt, Lieferland, Herkunft, Shop-Projekt, Tag … — Summe nur mit dem Recht „Preise, Kosten und Umsätze".',
      tip: 'Zeigt auf /verkauf die Filterleiste statt der Status-Schilder und der Suche.',
    },
    {
      k: 'lager' as const,
      an: Boolean(leiste.lager),
      titel: 'Transfers auf /lager',
      text: 'Art, Status, Termin, Partner, Produkt, Überfällig, Quellbeleg, Auftrag, Lieferland, Dringend … — „nur offene" bleibt die Vorgabe.',
      tip: 'Zeigt auf /lager die Filterleiste statt der Art-Schilder.',
    },
    {
      k: 'bestand' as const,
      an: Boolean(leiste.bestand),
      titel: 'Bestand auf /lager/bestand',
      text: 'Produkt, SKU, Kategorie, Shop-Projekt, Beschaffung, Frei, Bestand, Prognose, Unterdeckung, auf Bestellung gefertigt … — eine Variante je Zeile.',
      tip: 'Zeigt auf /lager/bestand die Filterleiste statt des Suchfelds.',
    },
    {
      k: 'produkte' as const,
      an: Boolean(leiste.produkte),
      titel: 'Produkte auf /produkte',
      text: 'Produkt, SKU (hat Variante mit …), Kategorie, Shop-Projekt, Beschaffung, verkaufbar/einkaufbar, Artikelgewicht, Tag … — Preis nur mit dem Recht „Preise, Kosten und Umsätze".',
      tip: 'Zeigt auf /produkte die Filterleiste statt des Suchfelds; „Aktive / Archivierte" bleibt.',
    },
    {
      k: 'kontakte' as const,
      an: Boolean(leiste.kontakte),
      titel: 'Kontakte auf /kontakte',
      text: 'Rolle, Land, Ort, Tag, Firma, Kontaktart, Shopify-Kunde, E-Mail … — zeigt dann standardmäßig KEINE Liefer-/Rechnungsadressen; „Alle inkl. Adressen" zeigt die bisherige Gesamtmenge.',
      tip: 'Zeigt auf /kontakte die Filterleiste statt der Schilder und des Suchfelds.',
    },
  ]
  const leisteZahl = leisteListen.filter((l) => l.an).length
  const druckModus = druck.modus === 'bruecke' ? 'bruecke' : 'pdf'
  const agenten = Object.entries(druck.agenten ?? {}).sort((a, b) => (a[1] < b[1] ? 1 : -1))
  const jetzt = Date.now()

  return (
    <>
      <EinstellungenKopf href="/einstellungen/versand" />

      <Card title="Labelformat (DHL)">
        <ActionForm action={versandVorgabenSpeichern}>
          <div className="row">
            <label className="field" style={{ maxWidth: 320 }}>
              <span>Druckformat der Labels</span>
              <Auswahl name="print_format" defaultValue={dhl.print_format ?? '910-300-700'}>
                {DRUCKFORMATE.map((f) => (
                  <option key={f.wert} value={f.wert}>{f.label}</option>
                ))}
              </Auswahl>
            </label>
            <div className="shrink field">
              <button title="Speichert das Druckformat der DHL-Labels — gilt ab dem nächsten Label." className="primary" type="submit">Speichern</button>
            </div>
          </div>
        </ActionForm>
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          Gilt ab dem nächsten Label. Welches DHL-Produkt eine Sendung bekommt, entscheiden die{' '}
          <Link href="/einstellungen/versandregeln">Versandregeln</Link> (ohne Treffer: nach Zielzone).
          Zugangsdaten sind Umgebungsvariablen — ihren Stand zeigt{' '}
          <Link href="/einstellungen/anbindungen">Schnittstellen</Link>.
        </p>
      </Card>

      <Card
        title="Kommissionieren"
        actions={
          <Zustand ton={kommi.manuell_bestaetigen ? 'warn' : 'ok'}>
            {kommi.manuell_bestaetigen ? 'ohne Scan erlaubt' : 'Scan-Pflicht'}
          </Zustand>
        }
      >
        <ActionForm action={kommissionierenSpeichern}>
          <label title="Erlaubt beim Kommissionieren das Bestätigen per Knopf statt per Scan." style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12 }}>
            <input
              type="checkbox"
              name="manuell_bestaetigen"
              defaultChecked={Boolean(kommi.manuell_bestaetigen)}
            />
            <span>
              <strong>Artikel ohne Scan bestätigen</strong> — beim Sammeln hat jede Karte die Knöpfe
              „+1" und „alle", Scannen geht weiterhin. Für den Start, solange die Artikel noch keine
              Barcodes tragen.
            </span>
          </label>
          <button title="Speichert, ob Artikel ohne Scan bestätigt werden dürfen." className="primary" type="submit">Speichern</button>
        </ActionForm>
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          Aus: ohne Scan nur Artikel ohne SKU und Barcode (wird an der Lieferung vermerkt). Der{' '}
          <Link href="/scanner">Scannen</Link> (Packzettel) hakt Artikel unabhängig davon auch per +/− ab.
        </p>
      </Card>

      <Card
        title="Filterleiste (Listen)"
        actions={<Zustand ton={leisteZahl > 0 ? 'ok' : 'off'}>{leisteZahl > 0 ? `${leisteZahl} von ${leisteListen.length} eingeschaltet` : 'aus'}</Zustand>}
      >
        <ActionForm action={filterleisteSpeichern}>
          {leisteListen.map((l) => (
            <label key={l.k} title={l.tip} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 12 }}>
              <input type="hidden" name="listen" value={l.k} />
              <input type="checkbox" name={l.k} defaultChecked={l.an} />
              <span>
                <strong>{l.titel}</strong> — {l.text}
              </span>
            </label>
          ))}
          <button title="Speichert, welche Listen die neue Filterleiste zeigen — gilt sofort." className="primary" type="submit">Speichern</button>
        </ActionForm>
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          Aus: die Seite wie bisher. Alles steht in der Adresse und lässt sich teilen; alte Links wie{' '}
          <code className="mono">/versand?einzel=on&amp;sku=KC-</code> oder{' '}
          <code className="mono">/fertigung?status=ueberfaellig</code> wirken in beiden Stellungen gleich.
        </p>
      </Card>

      <Card title="Druckweg">
        <ActionForm action={druckbrueckeSpeichern}>
          <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 8 }}>
              <input type="radio" name="modus" value="pdf" defaultChecked={druckModus === 'pdf'} />
              <span>
                <strong>PDF im Browser</strong> — Labels und Zettel öffnen als Tab, gedruckt wird über
                den Browser-Dialog (zum Testen, ohne Einrichtung).
              </span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <input type="radio" name="modus" value="bruecke" defaultChecked={druckModus === 'bruecke'} />
              <span>
                <strong>Druckbrücke</strong> — stiller Direktdruck über Agenten an den Arbeitsplatz-PCs,
                auf dem Drucker des Arbeitsplatzes, an dem der PC steht.
              </span>
            </label>
          </fieldset>
          <div className="row">
            <label className="field" style={{ flex: 2 }}>
              <span>Agent-Token (leer = behalten bzw. beim Umstellen erzeugen)</span>
              <input
                type="text"
                name="token"
                className="mono"
                defaultValue={druck.token ?? ''}
                placeholder="wird beim Aktivieren der Brücke erzeugt"
                autoComplete="off"
              />
            </label>
            <div className="shrink field">
              <button title="Speichert Druckweg und Agent-Token — gilt sofort." className="primary" type="submit">Speichern</button>
            </div>
          </div>
        </ActionForm>
        <p className="small muted" style={{ margin: '10px 0 0' }}>
          Gilt sofort. Für die Brücke an jedem Drucker einen Agenten einrichten — das fertige Paket je
          Drucker gibt es unter <Link href="/einstellungen/arbeitsplaetze">Arbeitsplätze &amp; Drucker</Link>.
        </p>
      </Card>

      <Card title="Drucker und Arbeitsplätze">
        <p className="small" style={{ margin: 0 }}>
          Welcher Platz auf welchem Drucker druckt, welches Format ein Etikett hat und das Paket für
          jeden Drucker-PC: <Link href="/einstellungen/arbeitsplaetze">Arbeitsplätze &amp; Drucker</Link>.
        </p>
        <p className="small muted" style={{ margin: '8px 0 0' }}>
          Sobald dort ein Drucker angelegt ist, bekommen nur noch Agenten mit Drucker-Paket Aufträge —
          ältere Pakete je PC (unten als Alt-Agenten gelistet) dann durch die Pakete je Drucker ersetzen.
        </p>
      </Card>

      <Card title={`Alt-Agenten ohne Drucker (${agenten.length})`} tight>
        {agenten.length === 0 ? (
          <Empty>
            {druckModus === 'bruecke'
              ? 'Noch kein Agent hat sich gemeldet.'
              : 'PDF-Modus — Agenten werden erst mit der Druckbrücke gebraucht.'}
          </Empty>
        ) : (
          <TableWrap>
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Zustand</th>
                  <th>Zuletzt gemeldet</th>
                </tr>
              </thead>
              <tbody>
                {agenten.map(([name, zeit]) => {
                  const lebt = jetzt - new Date(zeit).getTime() < AGENT_LEBT_MINUTEN * 60_000
                  return (
                    <tr key={name}>
                      <td className="mono">{name}</td>
                      <td>
                        <Zustand ton={lebt ? 'ok' : 'warn'}>{lebt ? 'aktiv' : 'still'}</Zustand>
                      </td>
                      <td className="small muted mono">{dateTime(zeit)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </>
  )
}
