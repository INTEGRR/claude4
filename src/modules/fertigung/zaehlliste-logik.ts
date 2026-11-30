/**
 * Montage-Zählliste (Entscheidungslog 2026-11-30): die druckbare Strichliste
 * zur Montage-Übersicht. Gezählt wird, was an der Werkbank wirklich in die
 * Hand genommen wird — Plate, PCB und Switches sind die Teile aus dem
 * Komponentenverbrauch der offenen Fertigungsaufträge, nicht die Namen der
 * Shop-Optionen („Silent Red" und „Cherry MX2A - Silent Red" sind derselbe
 * Switch; die PC-Plate der 1800 ist ein anderes Teil als die der NATIVE 75).
 * Rein, ohne Datenbank.
 */

export type TeilRolle = 'plate' | 'pcb' | 'switch'

const wort = (muster: string) => new RegExp(`(^|[^a-z0-9äöüß])(${muster})($|[^a-z0-9äöüß])`, 'i')
const PLATE = wort('mounting plate|plate')
const PCB = wort('pcb|platine')
const SWITCH = wort('switch|switches')
/** Trägt „PCB" in der Nummer, ist aber nicht die Platine der Unit. */
const KEIN_PCB = /daughter|tochter/i
/** Heißt „Plate …" oder „Switch …", ist aber Dämmung, Zubehör oder Werkzeug. */
const ZUBEHOER = wort('foam|schaum|pad|pads|film|folie|gasket|puller|tester|opener|öffner|oeffner|zieher')

/** Alt-Artikel tragen ihre Nummer vorn im Namen: „[SW-CH-LSR-001] Cherry Linear Silent Red". */
const NUMMER_VORN = /^\s*\[([^\]]+)\]\s*/

/** Artikelnummer eines Teils — das Feld, sonst die Nummer vorn im Namen. */
export function teilNummer(name: string, sku: string | null | undefined): string | null {
  const feld = (sku ?? '').trim()
  if (feld) return feld
  return NUMMER_VORN.exec(name)?.[1]?.trim() || null
}

/** Name ohne die Nummer vorn. */
export function teilName(name: string): string {
  return name.replace(NUMMER_VORN, '').trim() || name.trim()
}

/**
 * Welche Rolle spielt ein Teil in der Unit? Erst die Artikelnummer (MP-,
 * SW-, PCB-), dann der Name. Alles andere (Case, Schrauben, Keycaps …) ist
 * für die Zählliste ohne Belang.
 */
export function teilRolle(name: string, sku: string | null | undefined): TeilRolle | null {
  const nr = (teilNummer(name, sku) ?? '').toUpperCase()
  if (nr.startsWith('MP-')) return 'plate'
  if (nr.startsWith('SW-')) return 'switch'
  if (nr.startsWith('PCB-')) return KEIN_PCB.test(name) ? null : 'pcb'
  if (ZUBEHOER.test(name)) return null
  if (PCB.test(name) && !KEIN_PCB.test(name)) return 'pcb'
  if (PLATE.test(name)) return 'plate'
  if (SWITCH.test(name)) return 'switch'
  return null
}

/** Split Space steht im Shop als Teil eines Merkmalwerts („Founders Split Space"). */
export function istSplitSpace(werte: Record<string, string>): boolean {
  return Object.values(werte).some((w) => /split\s*-?\s*space/i.test(w))
}

export interface ZaehlTeil {
  name: string
  sku: string | null
}

/** Ein offener Fertigungsauftrag, wie die Abfrage ihn liefert. */
export interface ZaehlAuftrag {
  /** Noch zu bauen (Soll − gebaut). */
  offen: number
  /** Merkmale der Variante: Attributname → Wert. */
  werte: Record<string, string>
  /** Teile aus dem Komponentenverbrauch des Auftrags. */
  teile: ZaehlTeil[]
}

export interface ZaehlZeile {
  schluessel: string
  label: string
  /** Kleine Zeile unter dem Namen (Artikelnummer, „davon 3 mit Split Space"). */
  neben: string[]
  /** Nur in der Unit-Liste: mit oder ohne Split Space. */
  split?: boolean
  soll: number
}

export interface ZaehlGruppe {
  schluessel: string
  titel: string
  soll: number
  zeilen: ZaehlZeile[]
}

export interface Zaehlliste {
  /** Je Plate: welche Switches hinein kommen. */
  plates: ZaehlGruppe[]
  /** Je PCB und Plate: welche Switches, mit oder ohne Split Space. */
  units: ZaehlGruppe[]
  /** Stück in beiden Listen. */
  gesamt: number
  /** Stück ohne Plate, PCB und Switches (keine Tastatur-Unit) — stehen in keiner Liste. */
  ohne: number
  /** Größtes Soll einer Zeile — danach richtet sich die Zahl der Strichfelder. */
  maxSoll: number
}

/** Fehlt einem Auftrag ein Teil der Unit, steht das so in der Liste. */
export const OHNE_TEIL: Record<TeilRolle, string> = { plate: 'ohne Plate', pcb: 'ohne PCB', switch: 'ohne Switches' }

/** Mehrere Teile derselben Rolle (selten) stehen zusammen: „A + B". */
function rolle(teile: ZaehlTeil[], r: TeilRolle): { name: string; sku: string | null; fehlt: boolean } {
  const treffer = new Map<string, { name: string; sku: string | null }>()
  for (const t of teile) {
    if (teilRolle(t.name, t.sku) !== r) continue
    const teil = { name: teilName(t.name), sku: teilNummer(t.name, t.sku) }
    treffer.set(`${teil.name}|${teil.sku ?? ''}`, teil)
  }
  const liste = [...treffer.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))
  if (liste.length === 0) return { name: OHNE_TEIL[r], sku: null, fehlt: true }
  return {
    fehlt: false,
    name: liste.map((t) => t.name).join(' + '),
    sku: liste.map((t) => t.sku).filter(Boolean).join(' + ') || null,
  }
}

const stueck = (n: number) => n.toLocaleString('de-DE')

/**
 * Die beiden Listen aus den offenen Aufträgen. Reihenfolge: die größte
 * Gruppe zuerst (Gruppen mit fehlendem Teil zuletzt), darin der häufigste
 * Switch zuerst; in der Unit-Liste stehen „ohne" und „mit Split Space"
 * desselben Switches untereinander.
 */
export function zaehlliste(auftraege: ZaehlAuftrag[]): Zaehlliste {
  const plates = new Map<string, { titel: string; fehlt: boolean; soll: number; zeilen: Map<string, { label: string; sku: string | null; soll: number; split: number }> }>()
  const units = new Map<string, { titel: string; fehlt: boolean; soll: number; zeilen: Map<string, { label: string; sku: string | null; split: boolean; soll: number }> }>()
  let gesamt = 0
  let ohne = 0

  for (const a of auftraege) {
    if (!(a.offen > 0)) continue
    const plate = rolle(a.teile, 'plate')
    const pcb = rolle(a.teile, 'pcb')
    const sw = rolle(a.teile, 'switch')
    if (plate.fehlt && pcb.fehlt && sw.fehlt) {
      ohne += a.offen
      continue
    }
    gesamt += a.offen
    const split = istSplitSpace(a.werte)

    // Schlüssel sind Name UND Nummer: zwei Teile mit gleichem Namen bleiben getrennt.
    const plateKey = `${plate.name}|${plate.sku ?? ''}`
    const swKey = `${sw.name}|${sw.sku ?? ''}`
    let p = plates.get(plateKey)
    if (!p) plates.set(plateKey, (p = { titel: plate.name, fehlt: plate.fehlt, soll: 0, zeilen: new Map() }))
    p.soll += a.offen
    let pz = p.zeilen.get(swKey)
    if (!pz) p.zeilen.set(swKey, (pz = { label: sw.name, sku: sw.sku, soll: 0, split: 0 }))
    pz.soll += a.offen
    if (split) pz.split += a.offen

    const uSchluessel = `${pcb.name}|${pcb.sku ?? ''}|${plateKey}`
    let u = units.get(uSchluessel)
    if (!u) units.set(uSchluessel, (u = { titel: `${pcb.name} · ${plate.name}`, fehlt: pcb.fehlt || plate.fehlt, soll: 0, zeilen: new Map() }))
    u.soll += a.offen
    const zSchluessel = `${swKey}|${split ? 'split' : 'ohne'}`
    let uz = u.zeilen.get(zSchluessel)
    if (!uz) u.zeilen.set(zSchluessel, (uz = { label: sw.name, sku: sw.sku, split, soll: 0 }))
    uz.soll += a.offen
  }

  // Gruppen, denen ein Teil fehlt, sind die Ausnahme — sie stehen hinter den vollständigen.
  const nachGroesse = <T extends { soll: number; titel: string; fehlt: boolean }>(x: T, y: T) =>
    Number(x.fehlt) - Number(y.fehlt) || y.soll - x.soll || x.titel.localeCompare(y.titel, 'de')

  const plateGruppen: ZaehlGruppe[] = [...plates.values()].sort(nachGroesse).map((g) => ({
    schluessel: g.titel,
    titel: g.titel,
    soll: g.soll,
    zeilen: [...g.zeilen.values()]
      .sort((x, y) => y.soll - x.soll || x.label.localeCompare(y.label, 'de'))
      .map((z) => ({
        schluessel: `${g.titel} › ${z.label}`,
        label: z.label,
        neben: [z.sku, z.split > 0 ? `davon ${stueck(z.split)} mit Split Space` : null].filter((x): x is string => Boolean(x)),
        soll: z.soll,
      })),
  }))

  const unitGruppen: ZaehlGruppe[] = [...units.values()].sort(nachGroesse).map((g) => {
    // Summe je Switch über beide Split-Varianten — danach wird sortiert, damit sie zusammenstehen.
    const jeSwitch = new Map<string, number>()
    for (const z of g.zeilen.values()) jeSwitch.set(z.label, (jeSwitch.get(z.label) ?? 0) + z.soll)
    return {
      schluessel: g.titel,
      titel: g.titel,
      soll: g.soll,
      zeilen: [...g.zeilen.values()]
        .sort((x, y) =>
          (jeSwitch.get(y.label) ?? 0) - (jeSwitch.get(x.label) ?? 0)
          || x.label.localeCompare(y.label, 'de')
          || Number(x.split) - Number(y.split))
        .map((z) => ({
          schluessel: `${g.titel} › ${z.label} › ${z.split ? 'split' : 'ohne'}`,
          label: z.label,
          neben: z.sku ? [z.sku] : [],
          split: z.split,
          soll: z.soll,
        })),
    }
  })

  const maxSoll = Math.max(0, ...plateGruppen.flatMap((g) => g.zeilen.map((z) => z.soll)), ...unitGruppen.flatMap((g) => g.zeilen.map((z) => z.soll)))
  return { plates: plateGruppen, units: unitGruppen, gesamt, ohne, maxSoll }
}

/** So viele Striche fasst ein Feld. */
export const JE_FELD = 10

/**
 * Die Strichfelder einer Zeile: je Feld zehn Striche, das letzte nur der
 * Rest. Der Wert ist der Stand am Ende des Feldes — [10, 20, 27] für Soll 27.
 */
export function strichfelder(soll: number): number[] {
  const ganz = Math.max(0, Math.ceil(soll))
  const felder: number[] = []
  for (let bis = JE_FELD; bis < ganz; bis += JE_FELD) felder.push(bis)
  if (ganz > 0) felder.push(ganz)
  return felder
}

/**
 * Felder je Reihe auf dem Querformat: so viele, wie das größte Soll braucht —
 * mindestens fünf (sonst werden die Felder unnötig breit), höchstens acht
 * (schmaler wird es für zehn Striche eng; der Rest bricht in die nächste
 * Reihe um).
 */
export function felderJeReihe(maxSoll: number): number {
  return Math.min(8, Math.max(5, Math.ceil(Math.max(0, maxSoll) / JE_FELD)))
}
