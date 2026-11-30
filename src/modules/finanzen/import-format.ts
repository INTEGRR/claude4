import { z } from 'zod'
import { FINANZ_FELDER } from '../einstellungen/finanz-parameter.ts'

/**
 * Finanz-Import (Entscheidungslog 2026-11-30): das Dateiformat, mit dem
 * Finanz-Grunddaten in KRNL kommen — Konten mit Kontostand, Fixkosten-
 * Verträge, Darlehen, Steuertermine, Planumsatz und die Stellschrauben der
 * Prognose. Übernommen wird ZEILE FÜR ZEILE nach Prüfung, nie im Stapel.
 *
 * Zwei Ebenen, bewusst getrennt:
 *  - die DATEI ist nachsichtig (Werte dürfen fehlen — eine Zeile mit der
 *    Herkunft „offen" ist die Frage an den Menschen, der sie ausfüllt);
 *  - die ZEILE, die übernommen wird, ist streng (dieselben Regeln wie die
 *    einzelnen Aktionen: Vertrag anlegen, Darlehen anlegen, …).
 *
 * Pur (nur zod): Katalog, Oberfläche und Tests teilen dieses Modul.
 */

export const IMPORT_FORMAT = 'krnl-finanzimport'
export const IMPORT_VERSION = 1

export const IMPORT_ARTEN = ['konto', 'vertrag', 'darlehen', 'steuer', 'plan', 'parameter'] as const
export type ImportArt = (typeof IMPORT_ARTEN)[number]

export const ART_LABELS: Record<ImportArt, string> = {
  konto: 'Konten und Kontostände',
  vertrag: 'Verträge (Fixkosten)',
  darlehen: 'Darlehen',
  steuer: 'Steuertermine',
  plan: 'Planumsatz',
  parameter: 'Stellschrauben der Prognose',
}

/** Woher ein Wert stammt — entscheidet, wie genau die Zeile geprüft werden will. */
export const HERKUNFT = ['angabe', 'rechnung', 'schaetzung', 'offen'] as const
export type Herkunft = (typeof HERKUNFT)[number]

export const HERKUNFT_LABELS: Record<Herkunft, string> = {
  angabe: 'Angabe',
  rechnung: 'gerechnet',
  schaetzung: 'Schätzung',
  offen: 'offen',
}

const DATUM = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum als JJJJ-MM-TT')
const MONAT = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Monat als JJJJ-MM')
const PARAMETER_NAMEN = FINANZ_FELDER.map((f) => f.name)

// --- Die strenge Zeile (das, was übernommen wird) ---------------------------

const KONTO = z.object({
  art: z.literal('konto'),
  name: z.string().min(1, 'Bitte einen Namen angeben').max(120),
  iban: z.string().max(42).optional(),
  /** Leer = nur das Konto anlegen, den Stand später erfassen. */
  saldo: z.number().optional(),
  stichtag: DATUM.optional(),
})

const VERTRAG = z.object({
  art: z.literal('vertrag'),
  name: z.string().min(1, 'Bitte einen Namen angeben').max(160),
  kategorie: z.string().min(1).max(60).default('sonstiges'),
  betrag: z.number({ error: 'Bitte den Betrag angeben' }).positive('Der Betrag muss größer als null sein'),
  intervall: z.enum(['monatlich', 'quartalsweise', 'jaehrlich']).default('monatlich'),
  zahltag: z.number().int().min(1, 'Zahltag 1–28').max(28, 'Zahltag 1–28').default(1),
  beginn: DATUM,
  ende: DATUM.optional(),
  laufzeit_monate: z.number().int().positive().optional(),
  kuendigungsfrist_monate: z.number().int().min(0).max(24).default(0),
  notiz: z.string().max(500).optional(),
})

const DARLEHEN = z.object({
  art: z.literal('darlehen'),
  name: z.string().min(1, 'Bitte einen Namen angeben').max(160),
  betrag: z.number({ error: 'Bitte den Betrag angeben' }).positive('Der Betrag muss größer als null sein'),
  zinssatz_pct: z.number({ error: 'Bitte den Zinssatz angeben' }).min(0).max(30),
  tilgung: z.enum(['annuitaet', 'rate', 'endfaellig']).default('annuitaet'),
  auszahlung_am: DATUM,
  laufzeit_monate: z.number({ error: 'Bitte die Laufzeit angeben' }).int().positive().max(360),
  tilgungsfrei_monate: z.number().int().min(0).default(0),
  zahltag: z.number().int().min(1, 'Zahltag 1–28').max(28, 'Zahltag 1–28').default(1),
  /** Name des Bankkontos — leer = ohne Konto. */
  konto: z.string().max(120).optional(),
  /**
   * geplant = noch nicht ausgezahlt (die Auszahlung zählt in der Prognose als
   * Zufluss). laufend = ein Darlehen, das es schon gibt: Auszahlung und die
   * bisherigen Raten liegen vor der Übernahme und kommen NICHT ins Register.
   */
  stand: z.enum(['geplant', 'laufend']).default('geplant'),
  /** Nur bei „laufend": Raten bis zu diesem Tag gelten als bezahlt. */
  raten_bezahlt_bis: DATUM.optional(),
  notiz: z.string().max(500).optional(),
})

const STEUER = z
  .object({
    art: z.literal('steuer'),
    steuerart: z.enum(['ust', 'gewst', 'kst', 'sonstige']),
    bezeichnung: z.string().min(1, 'Bitte eine Bezeichnung angeben').max(160),
    /** > 0 Zahlung, < 0 Erstattung. */
    betrag: z.number({ error: 'Bitte den Betrag angeben' }),
    faellig_am: DATUM,
    zeitraum_von: DATUM,
    zeitraum_bis: DATUM,
    notiz: z.string().max(300).optional(),
  })
  .refine((s) => s.zeitraum_bis >= s.zeitraum_von, {
    message: 'Der Zeitraum endet vor seinem Anfang',
    path: ['zeitraum_bis'],
  })

const PLAN = z
  .object({
    art: z.literal('plan'),
    szenario: z.enum(['best', 'base', 'worst']).default('base'),
    von: MONAT,
    bis: MONAT,
    /** Netto je Monat, für jeden Monat des Zeitraums gleich. */
    umsatz_netto: z.number({ error: 'Bitte den Planumsatz angeben' }).min(0, 'Der Planumsatz darf nicht negativ sein'),
  })
  .refine((p) => p.bis >= p.von, { message: 'Der Zeitraum endet vor seinem Anfang', path: ['bis'] })
  .refine((p) => planMonate(p.von, p.bis).length <= 36, {
    message: 'Höchstens 36 Monate je Zeile',
    path: ['bis'],
  })

const PARAMETER = z
  .object({
    art: z.literal('parameter'),
    name: z.string().refine((n) => PARAMETER_NAMEN.includes(n), 'Unbekannte Stellschraube'),
    wert: z.number({ error: 'Bitte einen Wert angeben' }),
  })
  .superRefine((p, ctx) => {
    const feld = FINANZ_FELDER.find((f) => f.name === p.name)
    if (!feld) return
    if (feld.min !== undefined && p.wert < feld.min) {
      ctx.addIssue({ code: 'custom', path: ['wert'], message: `„${feld.label}" muss mindestens ${feld.min} sein` })
    }
    if (feld.max !== undefined && p.wert > feld.max) {
      ctx.addIssue({ code: 'custom', path: ['wert'], message: `„${feld.label}" darf höchstens ${feld.max} sein` })
    }
  })

/** Eine geprüfte Zeile — die Eingabe der Aktion finanzen.import_zeile_uebernehmen. */
export const IMPORT_ZEILE = z.discriminatedUnion('art', [KONTO, VERTRAG, DARLEHEN, STEUER, PLAN, PARAMETER])
export type ImportZeile = z.infer<typeof IMPORT_ZEILE>
export type KontoZeile = z.infer<typeof KONTO>
export type VertragZeile = z.infer<typeof VERTRAG>
export type DarlehenZeile = z.infer<typeof DARLEHEN>
export type SteuerZeile = z.infer<typeof STEUER>
export type PlanZeile = z.infer<typeof PLAN>
export type ParameterZeile = z.infer<typeof PARAMETER>

const JE_ART: Record<ImportArt, z.ZodType<ImportZeile>> = {
  konto: KONTO,
  vertrag: VERTRAG,
  darlehen: DARLEHEN,
  steuer: STEUER,
  plan: PLAN,
  parameter: PARAMETER,
}

/** Alle Monate (JJJJ-MM) von … bis einschließlich. */
export function planMonate(von: string, bis: string): string[] {
  const monate: string[] = []
  let [jahr, monat] = von.split('-').map(Number)
  const [bisJahr, bisMonat] = bis.split('-').map(Number)
  while (jahr < bisJahr || (jahr === bisJahr && monat <= bisMonat)) {
    monate.push(`${jahr}-${String(monat).padStart(2, '0')}`)
    monat += 1
    if (monat > 12) {
      monat = 1
      jahr += 1
    }
    if (monate.length > 600) break // Schutz vor Unsinn; die Zeile selbst deckelt auf 36
  }
  return monate
}

// --- Die Felder für die Prüfmaske -------------------------------------------

export type FeldTyp = 'text' | 'zahl' | 'ganzzahl' | 'datum' | 'monat' | 'auswahl'

export interface ImportFeld {
  name: string
  label: string
  typ: FeldTyp
  pflicht?: boolean
  auswahl?: readonly { wert: string; label: string }[]
  /** Schmal (Zahl, Datum) oder breit (Name, Notiz). */
  breit?: boolean
  /** Nur zeigen, wenn dieses andere Feld diesen Wert hat. */
  nurWenn?: { feld: string; wert: string }
}

export const IMPORT_FELDER: Record<ImportArt, readonly ImportFeld[]> = {
  konto: [
    { name: 'name', label: 'Konto', typ: 'text', pflicht: true, breit: true },
    { name: 'iban', label: 'IBAN', typ: 'text', breit: true },
    { name: 'saldo', label: 'Kontostand (€)', typ: 'zahl' },
    { name: 'stichtag', label: 'Stand vom', typ: 'datum' },
  ],
  vertrag: [
    { name: 'name', label: 'Vertrag', typ: 'text', pflicht: true, breit: true },
    { name: 'kategorie', label: 'Kategorie', typ: 'text' },
    { name: 'betrag', label: 'Betrag brutto (€)', typ: 'zahl', pflicht: true },
    {
      name: 'intervall',
      label: 'Intervall',
      typ: 'auswahl',
      auswahl: [
        { wert: 'monatlich', label: 'monatlich' },
        { wert: 'quartalsweise', label: 'quartalsweise' },
        { wert: 'jaehrlich', label: 'jährlich' },
      ],
    },
    { name: 'zahltag', label: 'Zahltag (1–28)', typ: 'ganzzahl' },
    { name: 'beginn', label: 'Beginn', typ: 'datum', pflicht: true },
    { name: 'ende', label: 'Ende (befristet)', typ: 'datum' },
    { name: 'laufzeit_monate', label: 'Mindestlaufzeit (Monate)', typ: 'ganzzahl' },
    { name: 'kuendigungsfrist_monate', label: 'Kündigungsfrist (Monate)', typ: 'ganzzahl' },
    { name: 'notiz', label: 'Notiz', typ: 'text', breit: true },
  ],
  darlehen: [
    { name: 'name', label: 'Darlehen', typ: 'text', pflicht: true, breit: true },
    {
      name: 'stand',
      label: 'Stand',
      typ: 'auswahl',
      auswahl: [
        { wert: 'laufend', label: 'läuft bereits' },
        { wert: 'geplant', label: 'geplant' },
      ],
    },
    { name: 'betrag', label: 'Betrag (€)', typ: 'zahl', pflicht: true },
    { name: 'zinssatz_pct', label: 'Zins p. a. (%)', typ: 'zahl', pflicht: true },
    { name: 'laufzeit_monate', label: 'Laufzeit (Monate)', typ: 'ganzzahl', pflicht: true },
    {
      name: 'tilgung',
      label: 'Tilgung',
      typ: 'auswahl',
      auswahl: [
        { wert: 'annuitaet', label: 'Annuität' },
        { wert: 'rate', label: 'gleiche Tilgung' },
        { wert: 'endfaellig', label: 'endfällig' },
      ],
    },
    { name: 'auszahlung_am', label: 'Auszahlung am', typ: 'datum', pflicht: true },
    { name: 'zahltag', label: 'Zahltag (1–28)', typ: 'ganzzahl' },
    { name: 'tilgungsfrei_monate', label: 'Tilgungsfrei (Monate)', typ: 'ganzzahl' },
    { name: 'raten_bezahlt_bis', label: 'Raten bezahlt bis', typ: 'datum', nurWenn: { feld: 'stand', wert: 'laufend' } },
    { name: 'konto', label: 'Bankkonto (Name)', typ: 'text', breit: true },
    { name: 'notiz', label: 'Notiz', typ: 'text', breit: true },
  ],
  steuer: [
    { name: 'bezeichnung', label: 'Bezeichnung', typ: 'text', pflicht: true, breit: true },
    {
      name: 'steuerart',
      label: 'Art',
      typ: 'auswahl',
      auswahl: [
        { wert: 'ust', label: 'Umsatzsteuer' },
        { wert: 'gewst', label: 'Gewerbesteuer' },
        { wert: 'kst', label: 'Körperschaftsteuer' },
        { wert: 'sonstige', label: 'sonstige' },
      ],
    },
    { name: 'betrag', label: 'Betrag (€)', typ: 'zahl', pflicht: true },
    { name: 'faellig_am', label: 'Fällig am', typ: 'datum', pflicht: true },
    { name: 'zeitraum_von', label: 'Zeitraum von', typ: 'datum', pflicht: true },
    { name: 'zeitraum_bis', label: 'Zeitraum bis', typ: 'datum', pflicht: true },
    { name: 'notiz', label: 'Notiz', typ: 'text', breit: true },
  ],
  plan: [
    {
      name: 'szenario',
      label: 'Szenario',
      typ: 'auswahl',
      auswahl: [
        { wert: 'base', label: 'Basis' },
        { wert: 'best', label: 'Best' },
        { wert: 'worst', label: 'Worst' },
      ],
    },
    { name: 'von', label: 'Von Monat', typ: 'monat', pflicht: true },
    { name: 'bis', label: 'Bis Monat', typ: 'monat', pflicht: true },
    { name: 'umsatz_netto', label: 'Umsatz netto je Monat (€)', typ: 'zahl', pflicht: true },
  ],
  parameter: [
    {
      name: 'name',
      label: 'Stellschraube',
      typ: 'auswahl',
      pflicht: true,
      auswahl: FINANZ_FELDER.map((f) => ({ wert: f.name, label: f.label })),
      breit: true,
    },
    { name: 'wert', label: 'Neuer Wert', typ: 'zahl', pflicht: true },
  ],
}

/** Die Werte einer Zeile, wie sie in der Prüfmaske stehen: alles Text, leer = nicht angegeben. */
export type Entwurf = Record<string, string>

/**
 * Zahl in deutscher oder technischer Schreibweise: „1.380,50", „1380.5",
 * „1380". Punkte in Dreiergruppen ohne Komma sind Tausendertrenner —
 * „70.000" heißt in einer deutschen Maske siebzigtausend, nicht siebzig.
 */
export function zahlAusText(text: string): number {
  const t = text.trim().replace(/\s|€/g, '')
  if (t === '') return Number.NaN
  let normal = t
  if (t.includes(',')) normal = t.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) normal = t.replace(/\./g, '')
  return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : Number.NaN
}

/** Zahl für die Maske: deutsch, mit Tausenderpunkten — „70.000", „25.210,08" (Gegenstück zu zahlAusText). */
export function zahlAlsText(wert: number): string {
  const [ganz, nach] = String(Math.abs(wert)).split('.')
  const gruppiert = ganz.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${wert < 0 ? '-' : ''}${gruppiert}${nach ? `,${nach}` : ''}`
}

/**
 * Aus den Texten der Prüfmaske die strenge Zeile machen — oder sagen, was
 * fehlt. Dieselbe Prüfung läuft danach noch einmal im Torwächter.
 */
export function zeileAusEntwurf(
  art: ImportArt,
  entwurf: Entwurf,
): { ok: true; zeile: ImportZeile } | { ok: false; fehler: string } {
  const roh: Record<string, unknown> = { art }
  for (const feld of IMPORT_FELDER[art]) {
    const text = (entwurf[feld.name] ?? '').trim()
    if (feld.nurWenn && (entwurf[feld.nurWenn.feld] ?? '') !== feld.nurWenn.wert) continue
    if (text === '') continue
    if (feld.typ === 'zahl' || feld.typ === 'ganzzahl') {
      const zahl = zahlAusText(text)
      if (Number.isNaN(zahl)) return { ok: false, fehler: `„${feld.label}": „${text}" ist keine Zahl` }
      roh[feld.name] = zahl
    } else {
      roh[feld.name] = text
    }
  }
  const ergebnis = JE_ART[art].safeParse(roh)
  if (!ergebnis.success) {
    const texte = ergebnis.error.issues.map((i) => {
      const feld = IMPORT_FELDER[art].find((f) => f.name === i.path[0])
      // Ein fehlendes Pflichtfeld meldet zod technisch — hier steht, WAS fehlt.
      const fehlt = i.code === 'invalid_type' && roh[String(i.path[0])] === undefined
      if (feld && fehlt) return `„${feld.label}" fehlt`
      return feld ? `„${feld.label}": ${i.message}` : i.message
    })
    return { ok: false, fehler: [...new Set(texte)].join(' · ') }
  }
  return { ok: true, zeile: ergebnis.data }
}

// --- Die Datei (nachsichtig) ------------------------------------------------

const WERT = z.union([z.string(), z.number(), z.boolean(), z.null()])

const DATEI_ZEILE = z.object({
  /** Stabiler Name der Zeile in der Datei — daran hängt der Prüfstand. */
  schluessel: z.string().min(1).max(80),
  art: z.enum(IMPORT_ARTEN),
  herkunft: z.enum(HERKUNFT).default('angabe'),
  /** Woher der Wert kommt („Liquiditätstabelle Sep 2026"). */
  quelle: z.string().max(300).optional(),
  /** Was beim Prüfen zu beachten ist. */
  hinweis: z.string().max(600).optional(),
  daten: z.record(z.string(), WERT),
})

const DATEI = z.object({
  format: z.literal(IMPORT_FORMAT),
  version: z.literal(IMPORT_VERSION),
  titel: z.string().min(1).max(160),
  stand: z.string().max(40).optional(),
  zeilen: z.array(DATEI_ZEILE).min(1).max(500),
})

export type ImportDateiZeile = z.infer<typeof DATEI_ZEILE>
export type ImportDatei = z.infer<typeof DATEI>

/** Die Importdatei lesen — Klartext, wenn es keine ist. */
export function importDateiLesen(
  text: string,
): { ok: true; datei: ImportDatei } | { ok: false; fehler: string } {
  let roh: unknown
  try {
    roh = JSON.parse(text)
  } catch {
    return { ok: false, fehler: 'Das ist keine KRNL-Importdatei (die Datei lässt sich nicht lesen).' }
  }
  if (typeof roh !== 'object' || roh === null || (roh as { format?: unknown }).format !== IMPORT_FORMAT) {
    return { ok: false, fehler: `Das ist keine KRNL-Importdatei — erwartet wird das Format „${IMPORT_FORMAT}".` }
  }
  const ergebnis = DATEI.safeParse(roh)
  if (!ergebnis.success) {
    const erste = ergebnis.error.issues[0]
    const zeilenNr = erste.path[0] === 'zeilen' && typeof erste.path[1] === 'number' ? erste.path[1] + 1 : null
    return {
      ok: false,
      fehler: zeilenNr
        ? `Zeile ${zeilenNr} der Datei ist nicht lesbar (${erste.path.slice(2).join('.') || 'Aufbau'}: ${erste.message}).`
        : `Die Datei ist nicht lesbar (${erste.path.join('.') || 'Aufbau'}: ${erste.message}).`,
    }
  }
  const schluessel = new Set<string>()
  for (const z of ergebnis.data.zeilen) {
    if (schluessel.has(z.schluessel)) {
      return { ok: false, fehler: `Der Schlüssel „${z.schluessel}" kommt in der Datei doppelt vor.` }
    }
    schluessel.add(z.schluessel)
  }
  return { ok: true, datei: ergebnis.data }
}

/** Die Werte der Datei als Texte für die Prüfmaske (Zahlen deutsch geschrieben). */
export function entwurfAusDatei(zeile: ImportDateiZeile): Entwurf {
  const entwurf: Entwurf = {}
  for (const feld of IMPORT_FELDER[zeile.art]) {
    const wert = zeile.daten[feld.name]
    if (wert === null || wert === undefined || wert === '') continue
    entwurf[feld.name] = typeof wert === 'number' ? zahlAlsText(wert) : String(wert)
  }
  // Vorgaben, damit die Maske nichts Leeres zeigt, wo die Zeile einen Standard hat.
  if (zeile.art === 'vertrag') {
    entwurf.intervall ??= 'monatlich'
    entwurf.zahltag ??= '1'
    entwurf.kategorie ??= 'sonstiges'
  }
  if (zeile.art === 'darlehen') {
    entwurf.stand ??= 'geplant'
    entwurf.tilgung ??= 'annuitaet'
    entwurf.zahltag ??= '1'
  }
  if (zeile.art === 'plan') entwurf.szenario ??= 'base'
  return entwurf
}

/** Die Überschrift einer Zeile in der Prüfliste. */
export function zeilenTitel(art: ImportArt, entwurf: Entwurf): string {
  switch (art) {
    case 'konto':
      return entwurf.name || 'Konto'
    case 'vertrag':
      return entwurf.name || 'Vertrag'
    case 'darlehen':
      return entwurf.name || 'Darlehen'
    case 'steuer':
      return entwurf.bezeichnung || 'Steuertermin'
    case 'plan': {
      const szenario = { base: 'Basis', best: 'Best', worst: 'Worst' }[entwurf.szenario ?? 'base'] ?? 'Basis'
      return `Planumsatz ${szenario} · ${entwurf.von ?? '?'} bis ${entwurf.bis ?? '?'}`
    }
    case 'parameter':
      return FINANZ_FELDER.find((f) => f.name === entwurf.name)?.label ?? 'Stellschraube'
  }
}

/**
 * Monatsrate eines Darlehens — dieselbe Formel wie der Tilgungsplan in der
 * Datenbank (0060), damit die Prüfmaske zeigt, was gleich entsteht.
 * Annuität: gleiche Rate; Rate: erste (höchste) Rate; endfällig: nur Zins.
 */
export function ersteRate(
  betrag: number,
  zinsPct: number,
  laufzeitMonate: number,
  tilgung: 'annuitaet' | 'rate' | 'endfaellig' = 'annuitaet',
  tilgungsfreiMonate = 0,
): number | null {
  const n = laufzeitMonate - tilgungsfreiMonate
  if (!(betrag > 0) || !(n > 0) || zinsPct < 0) return null
  const i = zinsPct / 100 / 12
  const runden = (x: number) => Math.round(x * 100) / 100
  if (tilgung === 'endfaellig') return runden(betrag * i)
  if (tilgung === 'rate') return runden(betrag / n + betrag * i)
  return i > 0 ? runden((betrag * i) / (1 - (1 + i) ** -n)) : runden(betrag / n)
}
