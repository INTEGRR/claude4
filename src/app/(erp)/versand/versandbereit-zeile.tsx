import Link from 'next/link'
import { ActionButton, ActionForm } from '@/components/action-button'
import { Zustand } from '@/components/ui'
import { Auswahl } from '@/components/auswahl'
import { money, qty } from '@/modules/shared/format'
import type { VersandbereitZeile } from '@/modules/versand/regeln'
import type { SammelMarke } from '@/modules/versand/kommissionieren'
import { DHL_PRODUKTE, dhlProduktKurz } from '@/modules/versand/dhl-produkte'
import { type VersandbereitEintrag, positionText } from '@/modules/versand/versandbereit-definition'
import { adressePruefen, createLabel, gelabelteAusbuchen } from './actions'
import { AuswahlBox } from './packzettel-auswahl'

/**
 * Eine Zeile der Karte „Versandbereit" — dieselbe für die alte Liste und die
 * Filterleiste (Entscheidungslog 2026-12-06). Mit `eintrag` kommen die
 * Spalten „Positionen" und „Versandmethode" dazu, damit jeder Filter in der
 * Liste nachprüfbar ist, und die Beschriftungen für die Karten am Handy.
 */
export function VersandbereitZeileZellen({
  r,
  eintrag,
  produktVorschlag,
  marke,
  partnerId,
  configured,
  ausbuchbar,
  siehtKosten,
}: {
  r: VersandbereitZeile
  eintrag?: VersandbereitEintrag
  /** Vorbelegung „Regel: …" im Label-Formular. */
  produktVorschlag: string
  marke: SammelMarke | undefined
  partnerId: string | null | undefined
  configured: boolean
  /** Gelabelt, nicht ausgebucht — „Ausbuchen" in der Zeile. */
  ausbuchbar: boolean
  siehtKosten: boolean
}) {
  const vorschlag = r.vorschlag
  const neu = !!eintrag
  // Beschriftung für die Karten-Ansicht am Handy — nur in der neuen Liste.
  const l = (label: string) => (neu ? { 'data-label': label } : {})
  // Am Handy steht der Zelleninhalt als ein Block rechts neben der Beschriftung.
  const Block = ({ children }: { children: React.ReactNode }) => (neu ? <span>{children}</span> : children)
  return (
    <tr>
      <td {...l('')}>
        <AuswahlBox id={r.picking_id} label={r.picking_number} />
      </td>
      <td className="mono" {...l('Lieferung')}>
        <Block>
          <Link href={`/lager/${r.picking_id}`}>{r.picking_number}</Link>{' '}
          <a
            className="small"
            href={`/lager/${r.picking_id}/druck`}
            target="_blank"
            rel="noopener"
            title="Packzettel drucken (Versand-Barcode + Positionen)"
          >
            🖨
          </a>
          {eintrag?.dringend && (
            <>
              {' '}
              <Zustand ton="warn">dringend</Zustand>
            </>
          )}
          {((marke && (marke.packzettelGedrucktAm || marke.sammler || marke.kommissioniertAm)) ||
            eintrag?.kommissionierung === 'teilweise') && (
            <div className="actions" style={{ gap: 6, marginTop: 2 }}>
              {marke?.kommissioniertAm ? (
                <Zustand ton="ok">kommissioniert</Zustand>
              ) : marke?.sammler ? (
                <Zustand ton="on">sammelt: {marke.sammler}</Zustand>
              ) : eintrag?.kommissionierung === 'teilweise' ? (
                <Zustand ton="on">teilweise gesammelt</Zustand>
              ) : null}
              {marke?.packzettelGedrucktAm && <Zustand ton="off">Zettel gedruckt</Zustand>}
            </div>
          )}
        </Block>
      </td>
      <td className="mono small" {...l('Auftrag')}>
        {r.sales_order_id ? (
          <Link href={`/verkauf/${r.sales_order_id}`}>
            {r.shopify_order_name ?? r.sales_order_number}
          </Link>
        ) : (
          '—'
        )}
      </td>
      <td {...l('Kunde')}>
        {r.customer_name && partnerId ? (
          <Link href={`/kontakte/${partnerId}`}>
            {r.customer_name}
          </Link>
        ) : (
          (r.customer_name ?? '—')
        )}
      </td>
      {eintrag && (
        <td className="small" {...l('Positionen')}>
          <span>
            {eintrag.positionen.length === 0
              ? '—'
              : eintrag.positionen.map((p) => (
                  <div key={p.variante}>{positionText(p)}</div>
                ))}
          </span>
        </td>
      )}
      <td className="small" {...l('Ziel')}>
        <Block>
          {/* PLZ und Ländercode sind Codes, der Ort bleibt Fließtext. */}
          <span className="mono">{r.ship_zip}</span> {r.ship_city}{' '}
          <span className="mono">{eintrag ? eintrag.land : r.ship_country_code}</span>
          {/* Vor dem Label (2026-10-01): DHL prüft denselben Request
              mit validate=true — kein Label, keine Buchung. */}
          {configured && Number(r.shipment_count) === 0 && (
            <div style={{ marginTop: 4 }}>
              <ActionButton
                className="small"
                action={adressePruefen.bind(null, r.picking_id)}
                title="DHL prüft die Sendung samt Adresse, ohne ein Label zu erstellen"
              >
                Adresse prüfen
              </ActionButton>
            </div>
          )}
        </Block>
      </td>
      <td className="num nowrap" {...l('Versandgewicht')}>
        <Block>
          {qty((vorschlag?.versandgewichtG ?? Number(r.weight_g)) / 1000)} kg
          {vorschlag?.kartonage && (
            <div className="muted small">
              inkl. {vorschlag.kartonage.name}
            </div>
          )}
        </Block>
      </td>
      {eintrag && (
        <td className="small" {...l('Versandmethode')}>
          <span>
            <span className="mono">{eintrag.methode}</span>{' '}
            <span className="muted">{dhlProduktKurz(eintrag.methode)}</span>
          </span>
        </td>
      )}
      <td {...l('Label')}>
        {Number(r.shipment_count) > 0 ? (
          <div className="actions" style={{ gap: 6 }}>
            {/* Direkt zum PDF — die Route löst die jüngste Sendung
                dieser Lieferung mit Label auf. */}
            <a
              className="badge success"
              href={`/api/label/lieferung/${r.picking_id}`}
              target="_blank"
              rel="noopener"
              title="Label-PDF öffnen"
            >
              Label öffnen
            </a>
            {ausbuchbar && (
              <ActionForm action={gelabelteAusbuchen}>
                <input type="hidden" name="ids" value={r.picking_id} />
                <button
                  className="small"
                  type="submit"
                  title="Warenausgang buchen, Kartonage verbrauchen, Sendung an Shopify melden"
                >
                  Ausbuchen
                </button>
              </ActionForm>
            )}
          </div>
        ) : (
          <ActionForm action={createLabel.bind(null, r.picking_id)}>
            <div className="row" style={{ gap: 6 }}>
              {/* Einheit sichtbar machen statt nur im title-Attribut. */}
              <div
                className="shrink"
                style={{ display: 'flex', alignItems: 'center', gap: 4 }}
              >
                <input
                  type="number"
                  name="weight_g"
                  aria-label="Gewicht in Gramm"
                  defaultValue={Math.max(
                    vorschlag?.versandgewichtG ?? Number(r.weight_g),
                    1,
                  )}
                  min={1}
                  style={{ width: 84 }}
                />
                <span className="mono-label">g</span>
              </div>
              <div className="shrink">
                <Auswahl
                  name="dhl_product"
                  className="mono"
                  aria-label="DHL-Produkt"
                  defaultValue=""
                  style={{ width: 132 }}
                >
                  <option value="">{`Regel: ${produktVorschlag}`}</option>
                  {DHL_PRODUKTE.map((p) => (
                    <option key={p.code} value={p.code}>{p.code} — {p.label}</option>
                  ))}
                </Auswahl>
              </div>
              <div className="shrink">
                {/* Zeilenaktion bleibt neutral — Orange ist der Kopfzeile vorbehalten. */}
                <button
                  className="small"
                  type="submit"
                  disabled={!configured}
                  title="Label erstellen und ausbuchen: Warenausgang, Kartonage, Shopify-Meldung"
                >
                  Label erstellen
                </button>
              </div>
              {/* Das Label bucht aus (2026-10-01) — der Haken ist die Ausnahme. */}
              <label
                className="shrink small muted"
                style={{ display: 'flex', alignItems: 'center', gap: 4 }}
                title="Nur das Label drucken — Warenausgang und Shopify-Meldung später über „Ausbuchen“"
              >
                <input type="checkbox" name="nicht_ausbuchen" />
                <span>nur Label</span>
              </label>
            </div>
            {(vorschlag?.productRegel || vorschlag?.insuredValue || vorschlag?.kartonage) && (
              <div className="muted small" style={{ marginTop: 4 }}>
                {[
                  vorschlag.productRegel && `Regel: ${vorschlag.productRegel}`,
                  vorschlag.kartonage && `Kartonage: ${vorschlag.kartonage.name}`,
                  // Der Warenwert ist ein Betrag — Werker sehen nur, DASS versichert wird.
                  vorschlag.insuredValue &&
                    (siehtKosten
                      ? `Versicherung ${money(vorschlag.insuredValue)} (${vorschlag.insuranceRegel})`
                      : `Versicherung (${vorschlag.insuranceRegel})`),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
          </ActionForm>
        )}
      </td>
    </tr>
  )
}
