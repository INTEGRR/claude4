'use client'

import { type ReactNode, useRef, useState } from 'react'
import { ActionForm } from '@/components/action-button'
import { Auswahl } from '@/components/auswahl'
import type { Kurzanlage } from '@/components/kurzanlage-typen'
import { labelOhneAuftrag } from '../actions'

interface Adresse {
  name: string
  company: string
  street: string
  house_number: string
  addition: string
  zip: string
  city: string
  country_code: string
}

const LEER: Adresse = { name: '', company: '', street: '', house_number: '', addition: '', zip: '', city: '', country_code: 'DE' }

/**
 * Label ohne Auftrag (0165): Kontakt wählen, die Adresse kommt aus dem
 * Kontakt in die Felder und bleibt für dieses eine Label änderbar. Der
 * Kontakt selbst wird dabei nicht geändert.
 */
export function LabelFormular({
  laender,
  kurzanlage,
  bereit,
  children,
}: {
  /** Länder, in die ohne Zolldaten versendet werden kann (Deutschland und EU). */
  laender: string[]
  kurzanlage?: Kurzanlage
  bereit: boolean
  /** Die <option>-Liste der Kontakte. */
  children: ReactNode
}) {
  const [adresse, setAdresse] = useState<Adresse | null>(null)
  const [hinweis, setHinweis] = useState<string | null>(null)
  const anfrage = useRef(0)

  async function kontaktGewaehlt(id: string) {
    const nr = ++anfrage.current
    setHinweis(null)
    if (!id) {
      setAdresse(null)
      return
    }
    try {
      const res = await fetch(`/api/versand/empfaenger?partner_id=${encodeURIComponent(id)}`)
      const json = (await res.json()) as { adresse?: Adresse; error?: string }
      if (nr !== anfrage.current) return
      if (!res.ok || !json.adresse) throw new Error(json.error ?? 'Adresse nicht geladen')
      const a = json.adresse
      setAdresse(a)
      if (!laender.includes(a.country_code)) {
        setHinweis(
          `Der Kontakt sitzt in ${a.country_code}, außerhalb der EU. Dorthin braucht DHL Zolldaten — bitte über einen Verkaufsauftrag versenden.`,
        )
      } else if (!a.street || !a.zip || !a.city) {
        setHinweis('Am Kontakt ist keine vollständige Adresse hinterlegt — bitte hier ergänzen.')
      }
    } catch (err) {
      if (nr !== anfrage.current) return
      setAdresse({ ...LEER })
      setHinweis(`${err instanceof Error ? err.message : 'Adresse nicht geladen'} — bitte die Adresse von Hand eintragen.`)
    }
  }

  const feld = (k: keyof Adresse) => ({
    value: adresse?.[k] ?? '',
    disabled: !adresse,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      setAdresse((alt) => ({ ...(alt ?? LEER), [k]: e.target.value })),
  })

  return (
    // Nach dem Erstellen setzt ActionForm das Formular zurück — die Adresse mit.
    <div
      onReset={() => {
        anfrage.current++
        setAdresse(null)
        setHinweis(null)
      }}
    >
      <ActionForm action={labelOhneAuftrag} linkOeffnen>
        <div className="row">
          <label className="field" style={{ flex: 3 }}>
            <span>Kontakt</span>
            <Auswahl nachladen="partner" kurzanlage={kurzanlage} name="partner_id" required defaultValue="" onAuswahl={kontaktGewaehlt}>
              <option value="" disabled>— auswählen —</option>
              {children}
            </Auswahl>
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>Gewicht (kg)</span>
            <input name="gewicht_kg" inputMode="decimal" required placeholder="z. B. 1,2" title="Gewicht des fertig gepackten Pakets in Kilogramm." />
          </label>
          <label className="field" style={{ flex: 2 }}>
            <span>Vermerk</span>
            <input name="reference" maxLength={35} placeholder="z. B. Muster Presse" title="Steht als Referenz auf dem Label und an der Sendung." />
          </label>
        </div>

        {hinweis && <div className="notice warn" style={{ marginTop: 10 }}>{hinweis}</div>}

        <div className="row" style={{ marginTop: 10 }}>
          <label className="field" style={{ flex: 2 }}>
            <span>Name</span>
            <input name="empfaenger_name" required maxLength={100} {...feld('name')} />
          </label>
          <label className="field" style={{ flex: 2 }}>
            <span>Firma / zweite Zeile</span>
            <input name="empfaenger_firma" maxLength={100} {...feld('company')} />
          </label>
        </div>
        <div className="row">
          <label className="field" style={{ flex: 3 }}>
            <span>Straße</span>
            <input name="empfaenger_strasse" required maxLength={100} {...feld('street')} />
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>Hausnummer</span>
            <input name="empfaenger_hausnummer" maxLength={20} {...feld('house_number')} />
          </label>
          <label className="field" style={{ flex: 2 }}>
            <span>Adresszusatz</span>
            <input name="empfaenger_zusatz" maxLength={100} {...feld('addition')} />
          </label>
        </div>
        <div className="row">
          <label className="field" style={{ flex: 1 }}>
            <span>PLZ</span>
            <input name="empfaenger_plz" required maxLength={12} {...feld('zip')} />
          </label>
          <label className="field" style={{ flex: 3 }}>
            <span>Ort</span>
            <input name="empfaenger_ort" required maxLength={100} {...feld('city')} />
          </label>
          <label className="field" style={{ flex: 1 }}>
            <span>Land</span>
            <Auswahl
              name="empfaenger_land"
              value={adresse?.country_code ?? 'DE'}
              disabled={!adresse}
              onAuswahl={(land) => setAdresse((alt) => ({ ...(alt ?? LEER), country_code: land }))}
            >
              {adresse && !laender.includes(adresse.country_code) && <option value={adresse.country_code}>{adresse.country_code}</option>}
              {laender.map((l) => (
                <option key={l} value={l}>{l}</option>
              ))}
            </Auswahl>
          </label>
          <div className="shrink field">
            <button
              title="Erstellt das DHL-Label für diese Adresse und druckt es am Labeldrucker des Arbeitsplatzes. Kein Warenausgang."
              className="primary"
              type="submit"
              disabled={!bereit || !adresse}
            >
              Label erstellen
            </button>
          </div>
        </div>
        <p className="muted small" style={{ marginTop: 8 }}>
          Die Adresse kommt aus dem Kontakt. Änderungen hier gelten nur für dieses Label, der Kontakt bleibt, wie er ist.
        </p>
      </ActionForm>
    </div>
  )
}
