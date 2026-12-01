import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireArea } from '@/modules/auth'
import { canWrite } from '@/modules/auth/permissions'
import { sql } from '@/db/client'
import { Card, PageHeader, Stat } from '@/components/ui'
import { money } from '@/modules/shared/format'
import { UUID_MUSTER } from '@/modules/prozesse/registry/typen'
import { ekPreiseSetzen } from '../../../../produkte/actions'
import { EkPreise, type EkTeil } from './ek-preise'

export const dynamic = 'force-dynamic'

/**
 * EK-Preise je Stückliste (Entscheidungslog 2026-11-30): alle Teile einer
 * Stückliste in EINER Liste, der Einkaufspreis je Teil daneben — statt
 * Artikel für Artikel zu öffnen. Gespeichert wird der „Einkaufspreis
 * (Standard)" des Artikels; vorhandener Bestand wird dabei zum neuen Preis
 * bewertet (0088), Mengen bleiben unberührt.
 */
export default async function StuecklistenPreise({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireArea('stuecklisten')
  const { id } = await params
  if (!UUID_MUSTER.test(id)) notFound()

  const [bom] = await sql<{ id: string; template_id: string; product: string; variant_id: string | null }[]>`
    select b.id, b.template_id, pt.name as product, b.variant_id
    from boms b join product_templates pt on pt.id = b.template_id
    where b.id = ${id}`
  if (!bom) notFound()

  // Je Artikel eine Zeile: der Einkaufspreis gehört zum Artikel, nicht zur
  // einzelnen Variante oder Position.
  const teile = await sql<EkTeil[]>`
    select ct.id as template_id, ct.name,
           string_agg(distinct cv.sku, ', ') filter (where cv.sku is not null) as skus,
           (select count(*)::int from product_variants x where x.template_id = ct.id and x.active) as varianten,
           min(l.qty) as menge_min, max(l.qty) as menge_max,
           ct.standard_cost as ek,
           coalesce((select sum(x.valued_qty) from product_variants x where x.template_id = ct.id), 0) as bestand,
           coalesce((select sum(x.valuation_total) from product_variants x where x.template_id = ct.id), 0) as wert,
           ct.type::text = 'goods' as lagerartikel,
           exists (select 1 from boms sb
                   where sb.template_id = ct.id and sb.active and sb.bom_type = 'manufacture') as baugruppe
    from bom_lines l
    join product_variants cv on cv.id = l.component_variant_id
    join product_templates ct on ct.id = cv.template_id
    where l.bom_id = ${id}
    group by ct.id
    order by ct.name`

  // Materialkosten je gefertigtem Stück — je Ausführung anders (Plate,
  // Switches …), deshalb die Spanne über alle Varianten.
  const [material] = await sql<{ von: number | null; bis: number | null }[]>`
    select min(x.summe) as von, max(x.summe) as bis
    from (
      select pv.id, coalesce(sum(c.qty * ct.standard_cost), 0) as summe
      from product_variants pv
      cross join lateral bom_components_for_variant(${id}, pv.id) c
      join product_variants cv on cv.id = c.component_variant_id
      join product_templates ct on ct.id = cv.template_id
      where pv.template_id = ${bom.template_id} and pv.active
        and (${bom.variant_id}::uuid is null or pv.id = ${bom.variant_id}::uuid)
      group by pv.id
    ) x`

  const ohnePreis = teile.filter((t) => Number(t.ek) <= 0).length
  const von = Number(material?.von ?? 0)
  const bis = Number(material?.bis ?? 0)

  return (
    <>
      <PageHeader
        title={`EK-Preise: ${bom.product}`}
        subtitle="Einkaufspreis je Teil dieser Stückliste — alle in einer Liste, ein Klick zum Speichern"
        actions={
          <>
            <Link title="Öffnet wieder die Stückliste mit ihren Positionen." className="btn" href={`/fertigung/stuecklisten/${id}`}>
              Zur Stückliste
            </Link>
            <Link title="Öffnet die Einkaufsplanung im Cashflow mit dieser Stückliste." className="btn" href={`/finanzen?stueckliste=${id}`}>
              Im Cashflow einplanen
            </Link>
          </>
        }
      />

      <div className="grid-3" style={{ marginBottom: 16 }}>
        <Stat label="Teile in der Stückliste" value={teile.length} hint={ohnePreis > 0 ? `${ohnePreis} ohne Preis` : 'alle mit Preis'} />
        <Stat
          label="Material je Stück"
          value={Math.abs(bis - von) < 0.005 ? money(von) : `${money(von)} – ${money(bis)}`}
          hint={ohnePreis > 0 ? 'unvollständig, solange Preise fehlen' : 'je nach Ausführung'}
        />
        <Stat
          label="Bestandswert dieser Teile"
          value={money(teile.reduce((s, t) => s + Number(t.wert), 0))}
          hint="steigt mit jedem eingetragenen Preis"
        />
      </div>

      <Card title="Einkaufspreise">
        <EkPreise
          teile={teile.map((t) => ({
            ...t,
            menge_min: Number(t.menge_min),
            menge_max: Number(t.menge_max),
            ek: Number(t.ek),
            bestand: Number(t.bestand),
            wert: Number(t.wert),
          }))}
          darfSpeichern={canWrite(user.rollen, 'produkte', user.befugnisse)}
          speichern={ekPreiseSetzen}
        />
      </Card>
    </>
  )
}
