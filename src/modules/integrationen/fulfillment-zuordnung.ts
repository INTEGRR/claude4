/**
 * Versandmeldung an Shopify (Entscheidungslog 2026-12-01): welche gelieferte
 * Menge gehört zu welcher offenen Shop-Position?
 *
 * Bis dahin verband nur die Artikelnummer beide Seiten. Eine Shop-Position
 * ohne Artikelnummer (oder mit einer anderen) blieb im Shop unerfüllt,
 * obwohl KRNL sie geliefert hatte — der Kunde bekam keine Versandmail.
 * Jetzt gilt dieselbe Reihenfolge wie beim Import: erst die Verknüpfung
 * (Shop-Variante), dann die Artikelnummer, zuletzt der Titel einer eigenen
 * Shop-Position, die als Klärfall von Hand zugeordnet wurde.
 *
 * Pur — die Abfragen stehen im Job (integrationen/jobs.ts).
 */

/** Ein gelieferter Artikel mit allen Kennungen, unter denen er im Shop läuft. */
export interface Geliefert {
  name: string
  sku: string | null
  /** Shop-Varianten: Verknüpfung des Artikels, Zweitangebote, aufgelöste Klärfälle der Bestellung. */
  shopVarianten: string[]
  /** Artikelnummern im Shop (eigene, Zweitangebote, aufgelöste Klärfälle). */
  skus: string[]
  /** Titel eigener Shop-Positionen ohne Variante und Artikelnummer (aufgelöste Klärfälle). */
  titel: string[]
  menge: number
}

export interface ShopPosition {
  id: string
  /** Noch nicht erfüllte Menge (remainingQuantity). */
  offen: number
  sku: string | null
  variante: string | null
  titel: string | null
}

export interface ShopAuftrag {
  id: string
  positionen: ShopPosition[]
}

export interface Zuordnung {
  auftraege: {
    id: string
    /** Alles Offene dieses Fulfillment-Auftrags ist gedeckt — ohne Positionsliste melden. */
    voll: boolean
    positionen: { id: string; quantity: number }[]
  }[]
  /**
   * Geliefert, aber im Shop zu KEINER Position der Bestellung zuzuordnen.
   * `verknuepft`: der Artikel läuft im Shop (Verknüpfung, Zweitangebot,
   * Klärfall) — dann stimmt etwas nicht (anderer Artikel geliefert als
   * bestellt). Ohne Verknüpfung ist es eine reine KRNL-Position.
   */
  ohneZuordnung: { name: string; sku: string | null; menge: number; verknuepft: boolean }[]
}

const gleich = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a) && Boolean(b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase()

/** Die drei Stufen der Zuordnung, die genaueste zuerst. */
const STUFEN: ((g: Geliefert, p: ShopPosition) => boolean)[] = [
  (g, p) => p.variante !== null && g.shopVarianten.includes(p.variante),
  (g, p) => g.skus.some((s) => gleich(s, p.sku)),
  (g, p) => p.variante === null && !p.sku && g.titel.some((t) => gleich(t, p.titel)),
]

const passtIrgendwie = (g: Geliefert, p: ShopPosition) => STUFEN.some((stufe) => stufe(g, p))

/**
 * Verteilt die gelieferten Mengen auf die offenen Shop-Positionen. Jede
 * gelieferte Einheit wird höchstens einmal gemeldet (zwei Shop-Positionen
 * desselben Artikels teilen sich die Menge). `alle` sind sämtliche
 * Fulfillment-Aufträge der Bestellung, auch die schon erfüllten — nur damit
 * unterscheidbar ist, ob ein Artikel im Shop unbekannt oder bloß schon
 * erfüllt ist.
 */
export function fulfillmentZuordnen(geliefert: Geliefert[], offene: ShopAuftrag[], alle: ShopAuftrag[] = offene): Zuordnung {
  const rest = geliefert.map((g) => Math.max(0, Math.floor(g.menge)))
  const zugeteilt = new Map<string, number>()

  for (const stufe of STUFEN) {
    for (const auftrag of offene) {
      for (const p of auftrag.positionen) {
        let bedarf = p.offen - (zugeteilt.get(p.id) ?? 0)
        for (let i = 0; i < geliefert.length && bedarf > 0; i++) {
          if (rest[i] <= 0 || !stufe(geliefert[i], p)) continue
          const n = Math.min(bedarf, rest[i])
          rest[i] -= n
          bedarf -= n
          zugeteilt.set(p.id, (zugeteilt.get(p.id) ?? 0) + n)
        }
      }
    }
  }

  const positionenAller = alle.flatMap((a) => a.positionen)
  // Nennt ein offener Fulfillment-Auftrag gar keine Positionen, wird er als
  // Ganzes gemeldet — dann lässt sich nicht sagen, was fehlt, und es wird
  // auch nichts als „nicht zuzuordnen" beanstandet.
  const pauschal = offene.some((a) => a.positionen.length === 0)
  return {
    auftraege: offene.map((auftrag) => ({
      id: auftrag.id,
      voll: auftrag.positionen.every((p) => (zugeteilt.get(p.id) ?? 0) >= p.offen),
      positionen: auftrag.positionen
        .map((p) => ({ id: p.id, quantity: zugeteilt.get(p.id) ?? 0 }))
        .filter((p) => p.quantity > 0),
    })),
    ohneZuordnung: geliefert
      .map((g, i) => ({ g, rest: rest[i] }))
      .filter(({ g, rest: r }) => !pauschal && r > 0 && !positionenAller.some((p) => passtIrgendwie(g, p)))
      .map(({ g, rest: r }) => ({ name: g.name, sku: g.sku, menge: r, verknuepft: g.shopVarianten.length > 0 })),
  }
}

/**
 * Erste Meldung, der Shop hat offene Fulfillment-Aufträge — und trotzdem
 * wurde nichts gemeldet und nichts als „nicht zuzuordnen" beanstandet. Ist
 * das in Ordnung (Entscheidungslog 2026-12-03)?
 *
 * Nur dann, wenn die Lieferung ausschließlich reine KRNL-Artikel enthält:
 * ohne Shop-Verknüpfung und zu keiner Position der Bestellung passend (eine
 * Beigabe, die der Shop gar nicht kennt). Sonst ist es die Fehlerklasse vom
 * 2026-12-01 — das Paket ist raus, der Shop erfährt nichts:
 * - die Lieferung enthält keinen gebuchten Artikel (nichts zuzuordnen,
 *   obwohl im Shop Positionen offen sind);
 * - ein gelieferter Artikel ist im Shop bekannt (verknüpft oder zu einer
 *   Position passend), seine Position aber ohne offene Menge.
 *
 * Gibt den Befund für die Meldung zurück, oder `null`, wenn „nichts
 * gemeldet" richtig ist. `alle` sind sämtliche Fulfillment-Aufträge der
 * Bestellung, auch die schon erfüllten.
 */
export function nichtsGemeldetBefund(geliefert: Geliefert[], alle: ShopAuftrag[]): string | null {
  const imLieferumfang = geliefert.filter((g) => g.menge > 0)
  if (imLieferumfang.length === 0) return 'die Lieferung enthält keinen gebuchten Artikel'
  const positionen = alle.flatMap((a) => a.positionen)
  const imShop = imLieferumfang.filter((g) => g.shopVarianten.length > 0 || positionen.some((p) => passtIrgendwie(g, p)))
  if (imShop.length === 0) return null
  return `im Shop ohne offene Menge: ${imShop.map((g) => `${Math.floor(g.menge)} × ${g.sku ?? g.name}`).join(', ')}`
}

/** Eine im Shop bereits gemeldete Menge (Position eines bestehenden Fulfillments dieser Sendung). */
export interface Gemeldet {
  sku: string | null
  variante: string | null
  titel: string | null
  menge: number
}

/**
 * Zieht ab, was der Shop zu DIESER Sendung schon kennt — damit eine
 * wiederholte Meldung nur den Rest nachreicht und nichts doppelt meldet.
 * Dieselben drei Stufen wie bei der Zuordnung.
 */
export function gemeldetesAbziehen(geliefert: Geliefert[], gemeldet: Gemeldet[]): Geliefert[] {
  const rest = geliefert.map((g) => Math.max(0, Math.floor(g.menge)))
  const offen = gemeldet.map((m) => Math.max(0, Math.floor(m.menge)))
  for (const stufe of STUFEN) {
    gemeldet.forEach((m, j) => {
      const p: ShopPosition = { id: String(j), offen: offen[j], sku: m.sku, variante: m.variante, titel: m.titel }
      for (let i = 0; i < geliefert.length && offen[j] > 0; i++) {
        if (rest[i] <= 0 || !stufe(geliefert[i], p)) continue
        const n = Math.min(offen[j], rest[i])
        rest[i] -= n
        offen[j] -= n
      }
    })
  }
  return geliefert.map((g, i) => ({ ...g, menge: rest[i] })).filter((g) => g.menge > 0)
}
