/**
 * Montage-Übersicht (0141, Entscheidungslog 2026-11-27): offene
 * Fertigungsmengen als Baum — erst nach einem Stichwort im Produktnamen
 * (HE / MX), dann je Attribut in der eingestellten Reihenfolge (Mounting
 * Plate, Switches). Rein, ohne Datenbank: die Seite und die Live-Abfrage
 * rechnen mit denselben Funktionen.
 */
export interface MontageEinstellung {
  /** Stichwörter im Produktnamen als oberste Ebene; leer = keine Namens-Ebene. */
  nameTeile: string[]
  /** Attributnamen als weitere Ebenen, in dieser Reihenfolge. */
  attribute: string[]
}

export const MONTAGE_STANDARD: MontageEinstellung = { nameTeile: [], attribute: [] }

export interface MontageZeile {
  /** Produktname (Vorlage), z. B. „NATIVE 1800 HE (QWERTZ) Plague Black". */
  produkt: string
  /** Attributwerte der Variante: Attributname → Wert. */
  werte: Record<string, string>
  /** Noch zu bauen (Soll − gebaut) über alle offenen Fertigungsaufträge der Variante. */
  offen: number
  /** Offene Fertigungsaufträge dieser Variante — für „in N Aufträgen" unter einem Filter. */
  auftraege?: number
}

export interface MontageKnoten {
  /** Pfad von oben, eindeutig — Schlüssel für Animation und Vergleich. */
  schluessel: string
  label: string
  offen: number
  kinder: MontageKnoten[]
}

export const OHNE = '—'
export const SONSTIGE = 'Sonstige'

const klein = (s: string) => s.toLowerCase()

/** Welches Stichwort steht als eigenes Wort im Produktnamen? Das erste der Liste gewinnt; keins → „Sonstige". */
export function nameTeil(produkt: string, teile: string[]): string {
  const woerter = klein(produkt).split(/[^a-z0-9äöüß]+/i).filter(Boolean)
  for (const t of teile) {
    const gesucht = klein(t).split(/\s+/).filter(Boolean)
    if (gesucht.length === 0) continue
    for (let i = 0; i + gesucht.length <= woerter.length; i++) {
      if (gesucht.every((w, j) => woerter[i + j] === w)) return t
    }
  }
  return SONSTIGE
}

/**
 * Wert einer Ebene. Attribute heißen nicht bei jedem Produkt gleich
 * („Switches" bei der NATIVE 75, „Gateron Switches" bei den Black Week
 * Editions — Befund am ersten Tag): erst der genaue Name, dann die mit „|"
 * genannten Alternativen, zuletzt ein Attribut, dessen Name den gesuchten
 * als eigenes Wort enthält.
 */
export function ebenenWert(werte: Record<string, string>, ebene: string): string | null {
  const schluessel = ebenenSchluessel(werte, ebene)
  return schluessel === null ? null : werte[schluessel]
}

/** Unter welchem Attributnamen steht der Wert dieser Ebene? Dieselbe Suche wie ebenenWert. */
export function ebenenSchluessel(werte: Record<string, string>, ebene: string): string | null {
  const namen = ebene.split('|').map((n) => n.trim()).filter(Boolean)
  const schluessel = Object.keys(werte)
  for (const n of namen) {
    const genau = schluessel.find((k) => klein(k) === klein(n))
    if (genau) return genau
  }
  for (const n of namen) {
    const wort = new RegExp(`(^|[^a-z0-9äöüß])${klein(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9äöüß])`, 'i')
    const aehnlich = schluessel.find((k) => wort.test(klein(k)))
    if (aehnlich) return aehnlich
  }
  return null
}

/** „PC (+20€)" und „PC" sind dieselbe Plate — der Aufpreis aus dem Shop gehört nicht zur Gruppe. */
export function ohneAufpreis(wert: string): string {
  return wert.replace(/\s*\(\s*\+[^)]*\)\s*$/, '').trim() || wert
}

/** Der Pfad einer Zeile durch die Ebenen, z. B. ['HE', 'FR4', 'Gateron - Jade Max']. */
export function montagePfad(z: MontageZeile, e: MontageEinstellung): string[] {
  const pfad: string[] = []
  if (e.nameTeile.length > 0) pfad.push(nameTeil(z.produkt, e.nameTeile))
  for (const a of e.attribute) {
    const wert = ebenenWert(z.werte, a)
    pfad.push(wert === null ? OHNE : ohneAufpreis(wert))
  }
  // Ohne jede Ebene bleibt das Produkt selbst die Gruppe.
  return pfad.length > 0 ? pfad : [z.produkt]
}

/** Baum der offenen Mengen; je Ebene die größte Gruppe zuerst. */
export function montageBaum(zeilen: MontageZeile[], e: MontageEinstellung): { gesamt: number; knoten: MontageKnoten[] } {
  const wurzel: MontageKnoten = { schluessel: '', label: '', offen: 0, kinder: [] }
  for (const z of zeilen) {
    if (!(z.offen > 0)) continue
    wurzel.offen += z.offen
    let k = wurzel
    for (const label of montagePfad(z, e)) {
      const schluessel = k.schluessel ? `${k.schluessel} › ${label}` : label
      let kind = k.kinder.find((x) => x.label === label)
      if (!kind) {
        kind = { schluessel, label, offen: 0, kinder: [] }
        k.kinder.push(kind)
      }
      kind.offen += z.offen
      k = kind
    }
  }
  const sortieren = (k: MontageKnoten) => {
    k.kinder.sort((a, b) => b.offen - a.offen || a.label.localeCompare(b.label, 'de'))
    k.kinder.forEach(sortieren)
  }
  sortieren(wurzel)
  // Die Namens-Ebene behält die eingestellte Reihenfolge (HE vor MX), „Sonstige" hinten.
  if (e.nameTeile.length > 0) {
    const rang = (label: string) => {
      const i = e.nameTeile.indexOf(label)
      return i < 0 ? e.nameTeile.length : i
    }
    wurzel.kinder.sort((a, b) => rang(a.label) - rang(b.label))
  }
  return { gesamt: wurzel.offen, knoten: wurzel.kinder }
}

/** Die größten Bündel ganz unten im Baum — „12 × HE · FR4 · Jade Max". */
export function montageBuendel(knoten: MontageKnoten[], hoechstens = 6): { schluessel: string; pfad: string[]; offen: number }[] {
  const blaetter: { schluessel: string; pfad: string[]; offen: number }[] = []
  const lauf = (k: MontageKnoten, pfad: string[]) => {
    const hier = [...pfad, k.label]
    if (k.kinder.length === 0) blaetter.push({ schluessel: k.schluessel, pfad: hier, offen: k.offen })
    else for (const c of k.kinder) lauf(c, hier)
  }
  for (const k of knoten) lauf(k, [])
  return blaetter.sort((a, b) => b.offen - a.offen || a.schluessel.localeCompare(b.schluessel, 'de')).slice(0, hoechstens)
}

/** „HE, MX" → ['HE', 'MX'] — Eingabe der Einstellung, ohne Leeres und Doppeltes. */
export function listeAusText(text: string): string[] {
  return [...new Set(text.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))].slice(0, 12)
}

// --- Case-Farbe und Filter (Entscheidungslog 2026-11-29) --------------------

/** Name des abgeleiteten Merkmals: das Gehäuse-Teil aus der Stückliste. */
export const CASE_MERKMAL = 'Case'
/** Name der Filtergruppe für das Stichwort im Produktnamen (HE / MX). */
export const TYP_GRUPPE = 'Typ'

/**
 * „Native 1800 Case Black" → „Black": der Name des Gehäuse-Teils ohne Marke,
 * Modell und das Wort „Case" — an der Werkbank zählt die Farbe. Bleibt
 * nichts übrig (das Teil heißt nur „Case"), steht der ganze Name.
 */
export function gehaeuseKurz(name: string): string {
  const rest = name
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/(^|[^a-z0-9äöüß])(anvil|native|case|gehäuse|gehaeuse|n75|1800|75\s?%?|für|fuer)(?=$|[^a-z0-9äöüß])/gi, '$1 ')
    .replace(/[\s–—-]+/g, ' ')
    .trim()
  return rest || name.trim()
}

/** Die Zeile mit dem Gehäuse als Merkmal „Case" — ein gleichnamiges echtes Attribut hat Vorrang. */
export function mitGehaeuse(z: MontageZeile, gehaeuse: string | null | undefined): MontageZeile {
  if (!gehaeuse || Object.keys(z.werte).some((k) => klein(k) === klein(CASE_MERKMAL))) return z
  return { ...z, werte: { ...z.werte, [CASE_MERKMAL]: gehaeuseKurz(gehaeuse) } }
}

export interface MontageFilterGruppe {
  name: string
  /** Werte dieser Gruppe mit der offenen Menge unter den Filtern der ANDEREN Gruppen. */
  werte: { wert: string; offen: number }[]
}

/** Auswahl je Gruppe; leer oder fehlend = alle. Innerhalb einer Gruppe ODER, zwischen Gruppen UND. */
export type MontageAuswahl = Record<string, string[]>

/**
 * Die Filtergruppen einer Einstellung: Typ (wenn Stichwörter eingestellt
 * sind), Case, dann die eingestellten Ebenen und alle übrigen Merkmale der
 * offenen Aufträge. Jede Gruppe liefert je Zeile genau einen Wert.
 */
export function montageGruppen(zeilen: MontageZeile[], e: MontageEinstellung): { name: string; wert: (z: MontageZeile) => string }[] {
  const gruppen: { name: string; wert: (z: MontageZeile) => string }[] = []
  if (e.nameTeile.length > 0) gruppen.push({ name: TYP_GRUPPE, wert: (z) => nameTeil(z.produkt, e.nameTeile) })
  const ebenen = e.attribute.map((a) => ({ ebene: a, name: a.split('|')[0].trim() || a }))
  const vergeben = new Set<string>()
  for (const z of zeilen) {
    for (const eb of ebenen) {
      const k = ebenenSchluessel(z.werte, eb.ebene)
      if (k !== null) vergeben.add(k)
    }
  }
  const uebrige = [...new Set(zeilen.flatMap((z) => Object.keys(z.werte)))]
    .filter((k) => !vergeben.has(k))
    .sort((a, b) => (klein(a) === klein(CASE_MERKMAL) ? -1 : klein(b) === klein(CASE_MERKMAL) ? 1 : a.localeCompare(b, 'de')))
  const attribut = (ebene: string) => (z: MontageZeile) => {
    const w = ebenenWert(z.werte, ebene)
    return w === null ? OHNE : ohneAufpreis(w)
  }
  const caseZuerst = uebrige.filter((k) => klein(k) === klein(CASE_MERKMAL))
  const rest = uebrige.filter((k) => klein(k) !== klein(CASE_MERKMAL))
  for (const k of caseZuerst) gruppen.push({ name: k, wert: attribut(k) })
  for (const eb of ebenen) gruppen.push({ name: eb.name, wert: attribut(eb.ebene) })
  for (const k of rest) gruppen.push({ name: k, wert: attribut(k) })
  return gruppen
}

const passt = (auswahl: MontageAuswahl, gruppe: string, wert: string) => {
  const gewaehlt = auswahl[gruppe]
  return !gewaehlt || gewaehlt.length === 0 || gewaehlt.includes(wert)
}

/** Die Zeilen, die zur Auswahl passen. */
export function montageGefiltert(zeilen: MontageZeile[], e: MontageEinstellung, auswahl: MontageAuswahl): MontageZeile[] {
  const gruppen = montageGruppen(zeilen, e)
  return zeilen.filter((z) => gruppen.every((g) => passt(auswahl, g.name, g.wert(z))))
}

/**
 * Das Filter-Angebot: je Gruppe die Werte mit der Menge, die übrig bliebe —
 * gerechnet unter den Filtern der anderen Gruppen. Gruppen mit nur einem
 * Wert entfallen (nichts zu wählen), außer dort ist etwas ausgewählt.
 */
export function montageFilterAngebot(zeilen: MontageZeile[], e: MontageEinstellung, auswahl: MontageAuswahl = {}): MontageFilterGruppe[] {
  const gruppen = montageGruppen(zeilen, e)
  const angebot: MontageFilterGruppe[] = []
  for (const g of gruppen) {
    const andere = gruppen.filter((x) => x.name !== g.name)
    const summe = new Map<string, number>()
    for (const z of zeilen) {
      if (!(z.offen > 0)) continue
      const w = g.wert(z)
      if (!summe.has(w)) summe.set(w, 0)
      if (andere.every((x) => passt(auswahl, x.name, x.wert(z)))) summe.set(w, (summe.get(w) ?? 0) + z.offen)
    }
    // Ausgewählte Werte, die es nicht mehr gibt (alles gebaut), bleiben sichtbar — sonst ließe sich der Filter nicht lösen.
    for (const w of auswahl[g.name] ?? []) if (!summe.has(w)) summe.set(w, 0)
    if (summe.size < 2 && (auswahl[g.name]?.length ?? 0) === 0) continue
    angebot.push({
      name: g.name,
      werte: [...summe].map(([wert, offen]) => ({ wert, offen })).sort((a, b) => a.wert.localeCompare(b.wert, 'de')),
    })
  }
  return angebot
}

