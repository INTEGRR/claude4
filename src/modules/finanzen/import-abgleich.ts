import { FINANZ_FELDER } from '../einstellungen/finanz-parameter.ts'
import { type Entwurf, type ImportArt, ersteRate, planMonate, zahlAusText } from './import-format.ts'

/**
 * Finanz-Import: der Abgleich einer Zeile mit dem, was KRNL schon hat —
 * damit beim Prüfen sichtbar ist, ob etwas neu entsteht, etwas überschrieben
 * wird oder die Zeile längst erledigt ist. Pur: die Seite lädt den Bestand,
 * hier wird nur verglichen. Die Sperre gegen doppelte Übernahme sitzt
 * unabhängig davon in der Aktion selbst.
 */

export interface Bestand {
  konten: { name: string; saldo: number | null; stichtag: string | null }[]
  vertraege: { name: string; nummer: string; betrag: number; intervall: string }[]
  darlehen: { name: string; nummer: string; status: string }[]
  steuern: { art: string; von: string; bis: string; bezeichnung: string; betrag: number }[]
  /** monat als JJJJ-MM. */
  plan: { monat: string; szenario: string; umsatz_netto: number; quelle: string }[]
  parameter: Record<string, number>
}

export interface Abgleich {
  /** Die Zeile ist in KRNL schon so vorhanden — nichts zu tun. */
  erledigt: boolean
  /** Was dazu in der Prüfliste steht. */
  text: string
}

const gleich = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const geld = (v: number) =>
  `${v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const tag = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`
const zahl = (v: number) => String(v).replace('.', ',')

export function abgleich(art: ImportArt, entwurf: Entwurf, bestand: Bestand): Abgleich | null {
  switch (art) {
    case 'konto': {
      const konto = bestand.konten.find((k) => gleich(k.name, entwurf.name ?? ''))
      if (!konto) return null
      const neu = zahlAusText(entwurf.saldo ?? '')
      if (konto.saldo === null || konto.stichtag === null) {
        return { erledigt: Number.isNaN(neu), text: 'Das Konto gibt es schon — ein Kontostand fehlt noch.' }
      }
      const stand = `Stand in KRNL: ${geld(konto.saldo)} vom ${tag(konto.stichtag)}`
      if (Number.isNaN(neu)) return { erledigt: true, text: `Das Konto gibt es schon. ${stand}.` }
      const selberStand = Math.abs(neu - konto.saldo) < 0.005 && (entwurf.stichtag ?? '') === konto.stichtag
      return {
        erledigt: selberStand,
        text: selberStand ? `Schon so in KRNL. ${stand}.` : `Das Konto gibt es schon. ${stand} — wird neu gesetzt.`,
      }
    }
    case 'vertrag': {
      const v = bestand.vertraege.find((x) => gleich(x.name, entwurf.name ?? ''))
      return v
        ? { erledigt: true, text: `Schon in KRNL: ${v.nummer} (${geld(v.betrag)} ${v.intervall}).` }
        : null
    }
    case 'darlehen': {
      const d = bestand.darlehen.find((x) => gleich(x.name, entwurf.name ?? ''))
      return d ? { erledigt: true, text: `Schon in KRNL: ${d.nummer} (${d.status}).` } : null
    }
    case 'steuer': {
      const s = bestand.steuern.find(
        (x) => x.art === entwurf.steuerart && x.von === entwurf.zeitraum_von && x.bis === entwurf.zeitraum_bis,
      )
      return s
        ? { erledigt: true, text: `Für Art und Zeitraum gibt es schon einen Termin: „${s.bezeichnung}" über ${geld(s.betrag)}.` }
        : null
    }
    case 'plan': {
      const von = entwurf.von ?? ''
      const bis = entwurf.bis ?? ''
      if (!/^\d{4}-\d{2}$/.test(von) || !/^\d{4}-\d{2}$/.test(bis) || bis < von) return null
      const szenario = entwurf.szenario ?? 'base'
      const monate = planMonate(von, bis).slice(0, 36)
      const neu = zahlAusText(entwurf.umsatz_netto ?? '')
      const zeilen = monate.map((m) => bestand.plan.find((p) => p.monat === m && p.szenario === szenario))
      const alleGleich =
        !Number.isNaN(neu) &&
        zeilen.every((z) => z && z.quelle === 'manuell' && Math.abs(z.umsatz_netto - neu) < 0.005)
      if (alleGleich) return { erledigt: true, text: 'Steht schon so im Umsatzplan.' }
      const erste = zeilen[0]
      if (!erste) return { erledigt: false, text: 'Bisher kein Planwert für diese Monate.' }
      return {
        erledigt: false,
        text: `Bisher im ersten Monat: ${geld(erste.umsatz_netto)} (${erste.quelle === 'manuell' ? 'von Hand gesetzt' : 'Vorschlag aus dem Vorjahr'}) — wird überschrieben.`,
      }
    }
    case 'parameter': {
      const name = entwurf.name ?? ''
      if (!FINANZ_FELDER.some((f) => f.name === name)) return null
      const bisher = bestand.parameter[name]
      const neu = zahlAusText(entwurf.wert ?? '')
      if (bisher === undefined) return { erledigt: false, text: 'Bisher gilt der Standardwert.' }
      if (!Number.isNaN(neu) && Math.abs(bisher - neu) < 1e-9) {
        return { erledigt: true, text: `Steht schon auf ${zahl(bisher)}.` }
      }
      return { erledigt: false, text: `Bisher: ${zahl(bisher)}.` }
    }
  }
}

/** Was aus den Werten der Zeile folgt — die Rechenprobe beim Prüfen. */
export function vorschau(art: ImportArt, entwurf: Entwurf): string | null {
  if (art === 'darlehen') {
    const tilgung = (entwurf.tilgung ?? 'annuitaet') as 'annuitaet' | 'rate' | 'endfaellig'
    const rate = ersteRate(
      zahlAusText(entwurf.betrag ?? ''),
      zahlAusText(entwurf.zinssatz_pct ?? ''),
      zahlAusText(entwurf.laufzeit_monate ?? ''),
      tilgung,
      Number.isNaN(zahlAusText(entwurf.tilgungsfrei_monate ?? '')) ? 0 : zahlAusText(entwurf.tilgungsfrei_monate ?? ''),
    )
    if (rate === null || Number.isNaN(rate)) return null
    const wort =
      tilgung === 'annuitaet' ? 'Rate' : tilgung === 'rate' ? 'Erste Rate (danach fallend)' : 'Zins im Monat (Tilgung am Ende)'
    return `${wort}: ${geld(rate)}`
  }
  if (art === 'vertrag') {
    const betrag = zahlAusText(entwurf.betrag ?? '')
    const teiler = { monatlich: 1, quartalsweise: 3, jaehrlich: 12 }[entwurf.intervall ?? 'monatlich'] ?? 1
    if (Number.isNaN(betrag) || teiler === 1) return null
    return `Entspricht ${geld(betrag / teiler)} im Monat`
  }
  if (art === 'plan') {
    const netto = zahlAusText(entwurf.umsatz_netto ?? '')
    const von = entwurf.von ?? ''
    const bis = entwurf.bis ?? ''
    if (Number.isNaN(netto) || !/^\d{4}-\d{2}$/.test(von) || !/^\d{4}-\d{2}$/.test(bis) || bis < von) return null
    return `${planMonate(von, bis).length} Monate · je Monat ${geld(netto * 1.19)} brutto bei 19 % Umsatzsteuer`
  }
  return null
}
