import { NextResponse } from 'next/server'
import { sql } from '@/db/client'
import { currentUser } from '@/modules/auth'
import { canAccess, schrittRollenErfuellt } from '@/modules/auth/permissions'
import { registrierteAktion } from '@/modules/prozesse/registry'
import { aktionErlaubt } from '@/modules/prozesse/torwaechter'
import { formularFelder } from '@/modules/prozesse/schema-felder'
import { artikelPasst } from '@/modules/shared/artikel-suche'
import { type SpurTreffer, spurenSuchen } from '@/modules/kontakte/cockpit'
import { SPUR_LABEL } from '@/modules/kontakte/cockpit-logik'

interface SuchTreffer {
  label: string
  hinweis: string
  link: string
  /** „P01670 freigeben": ausführbarer Prozessschritt am gefundenen Beleg. */
  aktion?: { name: string; record_id: string; felder_noetig: boolean }
}

/**
 * Kontakt über jede Spur (0161): Name, Mail, Telefon, Bestell-, Rechnungs-,
 * Sendungs-, Retouren-, Reparatur- oder Losnummer. Der Treffer nennt die
 * Spur und springt ins Kunden-Cockpit, wo der Beleg markiert ist.
 */
function kontaktTreffer(r: SpurTreffer): SuchTreffer {
  const rolle = r.is_vendor && r.is_customer ? 'Kunde + Lieferant' : r.is_vendor ? 'Lieferant' : 'Kunde'
  const ueber = r.art === 'name' ? '' : ` · ${SPUR_LABEL[r.art] ?? r.art} ${r.wert}`
  const spur = r.ziel_modell === 'partner' ? '' : `?spur=${r.ziel_id}#spur`
  return { label: r.name, hinweis: `${rolle}${ueber}`, link: `/kontakte/${r.partner_id}${spur}` }
}

/** Beleg + Aktion in einem Zug: „<nummer> <schritt>" matcht die JETZT
 *  möglichen Prozessschritte des Belegs. */
async function belegAktionen(
  q: string,
  role: Parameters<typeof canAccess>[0],
  befugnisse: readonly string[] = [],
): Promise<SuchTreffer[]> {
  const teile = q.split(/\s+/)
  if (teile.length < 2) return []
  const belegQ = `%${teile[0]}%`
  const rest = teile.slice(1).join(' ').toLowerCase()

  // Nur beleggebundene Modelle mit Prozess; je Art höchstens ein Treffer,
  // damit die Liste eine Antwort bleibt und kein zweites Suchergebnis.
  const belege = await sql<{ id: string; nummer: string; modell: string; link: string }[]>`
    (select id, number as nummer, 'sales_order' as modell, '/verkauf/' || id as link
       from sales_orders where number ilike ${belegQ} or shopify_order_name ilike ${belegQ}
       order by created_at desc limit 1)
    union all
    (select id, number, 'purchase_order', '/einkauf/' || id
       from purchase_orders where number ilike ${belegQ} order by created_at desc limit 1)
    union all
    (select id, number, 'manufacturing_order', '/fertigung/' || id
       from manufacturing_orders where number ilike ${belegQ} order by created_at desc limit 1)
    union all
    (select id, number, 'stock_picking', '/lager/' || id
       from stock_pickings where number ilike ${belegQ} order by created_at desc limit 1)`

  const ergebnis: SuchTreffer[] = []
  for (const beleg of belege) {
    const [wahl] = await sql<{ code: string | null }[]>`
      select prozess_fuer_beleg(${beleg.modell}, ${beleg.id}) as code`
    if (!wahl?.code) continue
    const schritte = await sql<
      { code: string; name: string; art: string; aktion: string | null;
        rollen: string[] | null; params: Record<string, unknown> | null }[]
    >`
      select code, name, art::text as art, aktion, rollen, params
      from prozess_naechste_schritte(${wahl.code}, ${beleg.id})`
    for (const s of schritte) {
      if (s.art !== 'aktion' || !s.aktion) continue
      if (!`${s.name}`.toLowerCase().includes(rest)) continue
      const eintrag = registrierteAktion(s.aktion)
      if (!eintrag || !aktionErlaubt(eintrag, role, befugnisse)) continue
      if (!schrittRollenErfuellt(role, s.rollen)) continue
      const vorbelegt = s.params ?? {}
      const offeneFelder = formularFelder(eintrag).filter((f) => !(f.name in vorbelegt))
      ergebnis.push({
        label: `${beleg.nummer} — ${s.name}`,
        hinweis: offeneFelder.length > 0 ? 'Aktion am Beleg (mit Angaben)' : 'Aktion am Beleg',
        link: beleg.link,
        aktion: {
          name: s.aktion,
          record_id: beleg.id,
          felder_noetig: offeneFelder.length > 0,
        },
      })
    }
  }
  return ergebnis.slice(0, 5)
}

/**
 * Belegsuche fürs Befehlsfeld: Nummern, Kunden, Lieferanten, Produkte —
 * je Bereich nur, was die Rolle sehen darf. Bewusst klein gehalten
 * (max. 4 Treffer je Gruppe), die Vollansichten haben eigene Listen.
 * Mit zweitem Wort („P01670 freigeben") kommen die passenden
 * Prozessschritte des Belegs als ausführbare Treffer dazu.
 */
export async function GET(request: Request) {
  const user = await currentUser()
  if (!user) return NextResponse.json({ error: 'Nicht angemeldet' }, { status: 401 })

  const q = new URL(request.url).searchParams.get('q')?.trim() ?? ''
  if (q.length < 2) return NextResponse.json({ treffer: [] })
  const muster = `%${q}%`

  const treffer: SuchTreffer[] = []
  const sieht = (bereich: Parameters<typeof canAccess>[1]) =>
    canAccess(user.rollen, bereich, user.befugnisse)

  // Beleg + Aktion zuerst — der spezifischste Treffer gehört nach oben.
  treffer.push(...(await belegAktionen(q, user.rollen, user.befugnisse)))

  if (sieht('verkauf')) {
    for (const r of await sql<{ id: string; number: string; name: string | null; kunde: string }[]>`
      select so.id, so.number, so.shopify_order_name as name, p.name as kunde
      from sales_orders so join partners p on p.id = so.partner_id
      where so.number ilike ${muster} or so.shopify_order_name ilike ${muster}
         or p.name ilike ${muster}
      order by so.created_at desc limit 4`) {
      treffer.push({
        label: `${r.name ?? r.number} · ${r.kunde}`,
        hinweis: 'Verkaufsauftrag',
        link: `/verkauf/${r.id}`,
      })
    }
  }
  if (sieht('einkauf')) {
    for (const r of await sql<{ id: string; number: string; vendor: string }[]>`
      select po.id, po.number, p.name as vendor
      from purchase_orders po join partners p on p.id = po.vendor_id
      where po.number ilike ${muster} or p.name ilike ${muster}
      order by po.created_at desc limit 4`) {
      treffer.push({ label: `${r.number} · ${r.vendor}`, hinweis: 'Bestellung', link: `/einkauf/${r.id}` })
    }
  }
  if (sieht('fertigung')) {
    for (const r of await sql<{ id: string; number: string; produkt: string }[]>`
      select mo.id, mo.number, variant_display_name(mo.variant_id) as produkt
      from manufacturing_orders mo
      where mo.number ilike ${muster}
      order by mo.created_at desc limit 4`) {
      treffer.push({ label: `${r.number} · ${r.produkt}`, hinweis: 'Fertigungsauftrag', link: `/fertigung/${r.id}` })
    }
  }
  if (sieht('lager')) {
    for (const r of await sql<{ id: string; number: string }[]>`
      select id, number from stock_pickings
      where number ilike ${muster}
      order by created_at desc limit 4`) {
      treffer.push({ label: r.number, hinweis: 'Transfer', link: `/lager/${r.id}` })
    }
  }
  if (sieht('produkte')) {
    for (const r of await sql<{ id: string; label: string; sku: string | null }[]>`
      select pv.id, variant_display_name(pv.id) as label, pv.sku
      from product_variants pv join product_templates pt on pt.id = pv.template_id
      where pv.active and pt.active and ${artikelPasst(q)}
      order by 2 limit 8`) {
      treffer.push({
        label: r.sku ? `${r.label} · ${r.sku}` : r.label,
        hinweis: 'Produkt',
        link: `/produkte/variante/${r.id}`,
      })
    }
  }
  if (sieht('support')) {
    // Support-Tickets (0162): KRNL-Nummer, Help-Scout-Nummer, Absenderadresse, Betreff.
    for (const r of await sql<{ id: string; nummer: string; betreff: string | null; kunde: string | null }[]>`
      select t.id, t.nummer, t.betreff, coalesce(p.name, t.kunde_name, t.kunde_email) as kunde
      from support_tickets t left join partners p on p.id = t.partner_id
      where t.status <> 'spam'
        and (t.nummer ilike ${muster} or t.extern_nummer = ${q.replace(/^#/, '')}
             or t.kunde_email ilike ${muster} or t.betreff ilike ${muster})
      order by coalesce(t.letzte_kundenmail_am, t.eroeffnet_am) desc nulls last limit 4`) {
      treffer.push({
        label: `${r.nummer} · ${r.betreff ?? '(ohne Betreff)'}`,
        hinweis: `Support-Ticket${r.kunde ? ` · ${r.kunde}` : ''}`,
        link: `/support/${r.id}`,
      })
    }
  }
  if (sieht('kontakte')) {
    for (const r of await spurenSuchen(q, 5)) {
      treffer.push(kontaktTreffer(r))
    }
  }

  return NextResponse.json({ treffer: treffer.slice(0, 14) })
}
