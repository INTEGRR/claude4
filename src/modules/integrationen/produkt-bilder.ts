import { sql } from '@/db/client'
import { shopifyGraphQL } from './shopify'

/**
 * Artikelbilder aus dem Shop holen (Entscheidungslog 2026-11-29, Migration
 * 0149): je verknüpfter Variante die Adresse EINES Bildes — das Bild der
 * Variante, sonst das Titelbild ihres Shop-Produkts. Nur lesend.
 *
 * Bewusst ein eigener Abruf und NICHT Teil des laufenden Produktabgleichs:
 * ein Fehler hier (Feld im Shop geändert, Shop gedrosselt) kostet nur Bilder,
 * nie den Abgleich von Produkten, Bestellungen oder Beständen.
 */

const BLOCK = 50

interface BildKnoten {
  id: string
  media?: { nodes: { preview?: { image?: { url?: string | null } | null } | null }[] } | null
  product?: { featuredMedia?: { preview?: { image?: { url?: string | null } | null } | null } | null } | null
}

const BILD_ABFRAGE = `query artikelbilder($ids: [ID!]!) {
  nodes(ids: $ids) {
    ... on ProductVariant {
      id
      media(first: 1) { nodes { preview { image { url } } } }
      product { featuredMedia { preview { image { url } } } }
    }
  }
}`

export interface BilderErgebnis {
  /** Mit dem Shop verknüpfte, aktive Varianten. */
  varianten: number
  mitBild: number
  ohneBild: number
}

export async function bilderAusShopifyHolen(): Promise<BilderErgebnis> {
  const varianten = await sql<{ id: string; gid: string }[]>`
    select id, shopify_variant_id as gid from product_variants
    where shopify_variant_id is not null and active
    order by id`
  let mitBild = 0
  for (let i = 0; i < varianten.length; i += BLOCK) {
    const block = varianten.slice(i, i + BLOCK)
    const daten = await shopifyGraphQL<{ nodes: (BildKnoten | null)[] }>(BILD_ABFRAGE, { ids: block.map((v) => v.gid) })
    const jeGid = new Map(
      (daten.nodes ?? [])
        .filter((n): n is BildKnoten => Boolean(n?.id))
        .map((n) => [n.id, n.media?.nodes?.[0]?.preview?.image?.url ?? n.product?.featuredMedia?.preview?.image?.url ?? null]),
    )
    const ids = block.map((v) => v.id)
    const urls = block.map((v) => jeGid.get(v.gid) ?? null)
    mitBild += urls.filter(Boolean).length
    // Ein Schreibzugriff je Block. Liefert der Shop für eine Variante kein
    // Bild, bleibt ein früher gelesenes stehen — ein Aussetzer löscht nichts.
    await sql`
      update product_variants pv
      set bild_url = coalesce(x.url, pv.bild_url), bild_at = now()
      from unnest(${ids}::uuid[], ${urls}::text[]) as x(id, url)
      where pv.id = x.id`
  }
  return { varianten: varianten.length, mitBild, ohneBild: varianten.length - mitBild }
}
