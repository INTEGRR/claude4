import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentUser, logout } from '@/modules/auth'
import { ShopifyProbeBox } from '@/components/shopify-probe-box'
import { type Area, ROLE_LABELS, canAccess, siehtVorgaenge } from '@/modules/auth/permissions'
import { sql } from '@/db/client'
import { AppShell } from '@/components/app-shell'
import { type NavGroup, SidebarNav } from '@/components/sidebar-nav'
import { ScanBox } from '@/components/scan-box'
import { AbmeldenKnopf } from '@/components/abmelden'
import { ThemeToggle } from '@/components/theme-toggle'
import { TicketOverlay } from '@/components/ticket-overlay'
import { KiOverlay } from '@/components/ki-overlay'
import { BefehlsOverlay } from '@/components/befehls-overlay'
import { Splash } from '@/components/splash'
import { HexcoreMark, Wortmarke } from '@/components/marke'
import { befehlsKatalog } from '@/modules/befehle'
import { pflichtGilt, sicherheitsEinstellung } from '@/modules/auth/zweifaktor'
import { DIENST_LABELS, gestoerteDienste } from '@/modules/integrationen/wache'
import { kiConfigured } from '@/modules/ki/agent'
import { sprechenKonfiguriert } from '@/modules/ki/sprechen'
import { offeneVorgaenge } from '@/modules/prozesse/offene-vorgaenge'
import { meineFaelligenAufgaben } from '@/modules/aufgaben/liste'
import { ArbeitsplatzWaehler } from '@/components/arbeitsplatz-waehler'
import { DruckAnzeige } from '@/components/druck-anzeige'
import { druckKurz, druckerMitLage } from '@/modules/druck/warteschlange'
import { arbeitsplaetzeZurAuswahl, arbeitsplatzIdDesGeraets } from '@/modules/druck/arbeitsplatz'
import { arbeitsplatzWaehlen } from './arbeitsplatz-action'
import { PeakAnzeige, PeakKnopf } from '@/components/peak-knopf'
import { peakLage, peakUhrzeit } from '@/modules/einstellungen/peak'
import { peakBeenden, peakPruefen, peakStarten } from './peak-action'

export const dynamic = 'force-dynamic'

async function signOut() {
  'use server'
  await logout()
  redirect('/login')
}

/** Zahlen an der Navigation: was liegt gerade an? */
async function badges() {
  const [row] = await sql<
    {
      offene_auftraege: number
      offene_mos: number
      offene_eingaenge: number
      versandbereit: number
      offene_reparaturen: number
      support_wartet: number
      retouren_offen: number
      beschaffung: number
      anwesend: number
      abwesenheiten: number
      fehler: number
      offene_bugs: number
      faellige_zahlungen: number
      kuendigungen: number
      posteingang: number
      wiedervorlagen: number
      entwuerfe: number
      einkaufsprojekte: number
      muster: number
      sendungen: number
      rechnungen_ueberfaellig: number
    }[]
  >`
    select
      (select count(*) from sales_orders
        where state = 'sale' and delivery_status <> 'full')::int as offene_auftraege,
      -- Entwürfe zählen nicht (wie auf der Übersicht, UX-Audit 010#2).
      (select count(*) from manufacturing_orders
        where state not in ('draft','done','cancel'))::int as offene_mos,
      (select count(*) from stock_pickings p
         join operation_types ot on ot.id = p.operation_type_id
        where ot.kind = 'receipt' and p.state not in ('done','cancel'))::int as offene_eingaenge,
      -- Ohne Aufträge, deren Adresse zu klären ist (0158) — wie die Liste im Versand.
      (select count(*) from shipping_ready r
        where not exists (select 1 from sales_orders so where so.id = r.sales_order_id
                            and so.adresse_mangel is not null and so.adresse_freigabe_at is null))::int as versandbereit,
      (select count(*) from kundenrechnungen
        where art = 'rechnung' and status = 'offen' and faellig_am < current_date and not probe)::int as rechnungen_ueberfaellig,
      (select count(*) from repair_orders
        where state not in ('shipped','cancel'))::int as offene_reparaturen,
      -- Support (0162): offene Tickets, deren letzte Nachricht vom Kunden kommt.
      (select count(*) from support_tickets
        where status = 'offen' and letzte_kundenmail_am is not null
          and letzte_kundenmail_am > coalesce(letzte_teamantwort_am, '-infinity'))::int as support_wartet,
      -- Retouren, an denen jemand etwas tun muss: entscheiden oder prüfen (0119).
      (select count(*) from retouren where status in ('angefragt','eingegangen'))::int as retouren_offen,
      (select count(*) from orderpoint_suggestions())::int as beschaffung,
      (select count(*) from employees_present)::int as anwesend,
      (select count(*) from absences where state = 'requested')::int as abwesenheiten,
      ((select count(*) from integration_jobs where status = 'failed')
       + (select count(*) from shopify_unmatched_lines where resolved_at is null))::int as fehler,
      (select count(*) from bug_reports
        where status in ('offen', 'in_arbeit'))::int as offene_bugs,
      (select count(*) from finanz_faellig(current_date + 7))::int as faellige_zahlungen,
      (select count(*) from vertraege v
        where vertrag_kuendigung_ansteht(v.id))::int as kuendigungen,
      (select count(*) from mail_threads
        where status = 'offen' and letzte_richtung = 'eingang')::int as posteingang,
      ((select count(*) from wiedervorlagen
         where erledigt_am is null and faellig_am <= current_date)
       + (select count(*) from einkauf_regel_wiedervorlagen
          where faellig_am <= current_date))::int as wiedervorlagen,
      (select count(*) from mail_entwuerfe where status = 'entwurf')::int as entwuerfe,
      (select count(*) from einkaufsprojekte where status in ('bedarf', 'angefragt', 'entschieden'))::int as einkaufsprojekte,
      -- Muster, die da sind und auf unsere Bewertung warten (0107).
      (select count(*) from bemusterungen where status = 'offen' and erhalten_am is not null)::int as muster,
      -- Angekommene Sendungen, die auf Wareneingang und Abrechnung warten (0108).
      (select count(*) from eingangs_sendungen where status = 'angekommen')::int as sendungen`
  return row
}

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser()
  if (!user) redirect('/login')

  // Zweiter Faktor: wer unter die Pflicht fällt und ihn noch nicht hat, richtet
  // ihn JETZT ein — auch mit Altsitzung aus der Zeit vor der Pflicht. Die
  // Einrichtung liegt außerhalb dieser Layout-Gruppe (kein Redirect-Kreis)
  // und kommt VOR der Erststart-Weiche: ein frischer Admin sichert erst sein
  // Konto, dann richtet er die Firma ein.
  if (!user.totpAktiv) {
    const { zwei_faktor } = await sicherheitsEinstellung(sql)
    if (pflichtGilt(user.role, zwei_faktor)) redirect('/login/einrichten')
  }

  // Erststart-Weiche: solange die Einrichtung offen ist (kein
  // settings-Schlüssel, Firmenname noch der Migrations-Default, nur ein
  // Benutzer), führt jeder Aufruf in den Assistenten. /einrichtung liegt
  // außerhalb dieser Layout-Gruppe — kein Redirect-Kreis; der Schlüssel
  // überlebt die Gefahrenzone, die Weiche kommt also nie wieder.
  const [einrichtung] = await sql<{ offen: boolean }[]>`
    select not exists (select 1 from settings where key = 'einrichtung')
       and (select value ->> 'name' from settings where key = 'company') = 'Meine Firma GmbH'
       and (select count(*) from users) = 1 as offen`
  if (einrichtung?.offen) redirect('/einrichtung')

  const counts = await badges()
  const aufgabenFaellig = await meineFaelligenAufgaben(user)
  // Offene Vorgänge je Prozess (Reparaturanfragen, Anfragen …) — Zähler an
  // den Prozess-Menüpunkten und an „Vorgänge".
  const offen = await offeneVorgaenge()
  const offenGesamt = [...offen.values()].reduce((a, b) => a + b, 0)
  // Shopify-Probelauf (0102): Debug-Box für Admins — was KRNL senden würde.
  const [shopifyEinstellung] = await sql<{ modus: string | null }[]>`
    select value ->> 'modus' as modus from settings where key = 'shopify'`
  const probeBox = shopifyEinstellung?.modus === 'probe' && user.rollen.includes('admin')
  // Geöffnete Navigationsgruppen des Benutzers (0095) — Standard: alles zu.
  const [navZustand] = await sql<{ nav_offen: string[] }[]>`select nav_offen from users where id = ${user.id}`
  const sees = (area: Area) => canAccess(user.rollen, area, user.befugnisse)

  const [company] = await sql<{ name: string }[]>`
    select value ->> 'name' as name from settings where key = 'company'`
  const firma = company?.name ?? 'ERP'

  // Chamäleon: die Navigation ist eine PROJEKTION der aktiven Prozesse.
  // Klar prozessgebundene Gruppen (Fertigung, Einkauf, Service, Versand)
  // verschwinden, wenn ihr Bereich keinen aktiven Prozess hat — Belege
  // bleiben über Links/URLs erreichbar, nur das Menü passt sich dem
  // Geschäftsmodell an. Grundfunktionen (Lager, Personal, Stammdaten,
  // Auswertungen) bleiben immer.
  const prozessBereiche = new Set(
    (await sql<{ bereich: string }[]>`
      select distinct bereich from prozesse where aktiv`).map((b) => b.bereich),
  )
  const prozessAktiv = (bereich: string) => prozessBereiche.has(bereich)
  const [{ kommissionierenAktiv }] = await sql<{ kommissionierenAktiv: boolean }[]>`
    select prozessschritt_aktiv('shopify_bestellung_versand', 'kommissionieren') as "kommissionierenAktiv"`

  // …und die Projektion geht weiter: ein LAUFZEIT-Prozess (modell 'vorgang')
  // bekommt einen eigenen Menüpunkt in SEINEM Bereich, mit eigener Liste.
  // Vorher landete jeder neu aufgenommene Ablauf im Sammelbecken „Vorgänge"
  // — die Maske entstand aus dem Prozess, die Navigation aber nicht.
  // Bewusst OHNE Zähler: ein Vorgang hat (noch) keinen Erledigt-Zustand,
  // eine Gesamtzahl würde nur wachsen und wäre kein Signal.
  const laufzeitProzesse = await sql<{ code: string; name: string; bereich: string }[]>`
    select code, name, bereich from prozesse
    where aktiv and modell = 'vorgang'
    order by name`

  // Dienste-Wächter (0085): eine Störung schlägt jede Zählerei — sie steht
  // zuerst, mit Namen, damit niemand erst den Monitor öffnen muss.
  const stoerungen = await gestoerteDienste(sql)

  // Arbeitsplatz dieses PCs (0087): erscheint, sobald Arbeitsplätze angelegt
  // sind — ohne Wahl in Warnfarbe, denn dann druckt der Ersatzdrucker.
  const [plaetze, arbeitsplatzId] = await Promise.all([
    arbeitsplaetzeZurAuswahl(),
    arbeitsplatzIdDesGeraets(),
  ])
  // Druck-Warteschlange (0164): Leuchte im Kopf, sobald die Druckbrücke
  // Drucker kennt — der Platz sieht, ob sein Drucker bereit ist oder steht.
  const druckStand = await druckerMitLage(arbeitsplatzId)
    .then((alle) => druckKurz(alle))
    .catch(() => null)
  const systemzustand =
    stoerungen.length > 0
      ? `Störung: ${stoerungen.map((d) => DIENST_LABELS[d]).join(', ')}`
      : counts.fehler > 0
        ? `${counts.fehler} Vorgang/Vorgänge brauchen Aufmerksamkeit`
        : 'Alle Systeme im Normalbetrieb'
  const systemLed = stoerungen.length > 0 ? 'warn' : counts.fehler > 0 ? 'on' : 'ok'
  // Peak-Modus (2026-11-29): Zustand für Knopf und Anzeige in der Kopfzeile.
  const peak = await peakLage(sql).catch(() => ({ zustand: 'aus' as const, einstellung: null, satz: 'Kein Peak geplant' }))
  const peakKnopfText =
    peak.zustand === 'aktiv' && peak.einstellung
      ? `Peak bis ${peakUhrzeit(peak.einstellung.bis)}`
      : peak.zustand === 'geplant' && peak.einstellung
        ? `Peak ab ${peakUhrzeit(peak.einstellung.von)}`
        : 'Peak'

  // Befehlsfeld überall (Strg/Cmd+K): derselbe Katalog wie auf der Übersicht,
  // plus das Lern-Gedächtnis dieses Benutzers fürs Ranking.
  const befehle = befehlsKatalog(user.rollen, prozessAktiv, user.befugnisse, laufzeitProzesse)
  const nutzung = await sql<{ schluessel: string; anzahl: number }[]>`
    select schluessel, anzahl from nutzungs_zaehler
    where user_id = ${user.id} order by anzahl desc limit 40`
  const gewichte = Object.fromEntries(nutzung.map((n) => [n.schluessel, Number(n.anzahl)]))

  // Navigation als Datenstruktur: rollengefiltert hier, Aufklapp-Logik im Client.
  const rohGruppen: NavGroup[] = [
    {
      label: null,
      items: [
        { href: '/', label: 'Übersicht' },
        // Die Kernfunktionen ganz oben (2026-10-01): Sprechen orange markiert;
        // Scannen seit 2026-10-18 ohne Violett — Violett bleibt Entscheidungen
        // vorbehalten (UX-Audit A00#1, M15). EIN Scanfeld für Packzettel,
        // Wareneingang und Fertigung (der Packtisch ist darin aufgegangen).
        ...(sees('ki') && sprechenKonfiguriert()
          ? [{ href: '/sprechen', label: 'Sprechen', kern: 'orange' as const }]
          : []),
        ...(sees('scanner') ? [{ href: '/scanner', label: 'Scannen' }] : []),
        // Aufgaben (0104): Zähler = meine offenen, heute oder früher fälligen.
        ...(sees('aufgaben') ? [{ href: '/aufgaben', label: 'Aufgaben', count: aufgabenFaellig }] : []),
      ],
    },
    {
      label: 'Verkauf',
      items: [
        ...(sees('verkauf')
          ? [
              { href: '/verkauf', label: 'Verkaufsaufträge', count: counts.offene_auftraege },
              { href: '/verkauf/rechnungen', label: 'Rechnungen', count: counts.rechnungen_ueberfaellig },
              { href: '/vorgaenge', label: 'Vorgänge', count: offenGesamt },
              { href: '/verkauf/shop-verfuegbarkeit', label: 'Shop-Verfügbarkeit' },
              { href: '/verkauf/abverkauf', label: 'Abverkauf (live)' },
            ]
          : []),
        ...(sees('versand') && prozessAktiv('versand')
          ? [
              { href: '/versand', label: 'Versand', count: counts.versandbereit },
              // Optionaler Prozessschritt (0091): abgeschaltet → kein Menüpunkt.
              ...(kommissionierenAktiv ? [{ href: '/kommissionieren', label: 'Kommissionieren' }] : []),
              { href: '/versand/retouren', label: 'Retouren', count: counts.retouren_offen },
            ]
          : []),
      ],
    },
    {
      label: 'Fertigung',
      items: sees('fertigung') && prozessAktiv('fertigung')
        ? [
            { href: '/fertigung', label: 'Fertigungsaufträge', count: counts.offene_mos },
            { href: '/fertigung/montage', label: 'Montage-Übersicht' },
            // Werker-Sicht (2026-11-29): Stammdaten der Fertigung nur fürs Büro.
            ...(sees('stuecklisten')
              ? [
                  { href: '/fertigung/stuecklisten', label: 'Stücklisten' },
                  { href: '/fertigung/arbeitsplaetze', label: 'Arbeitsplätze' },
                ]
              : []),
          ]
        : [],
    },
    {
      label: 'Einkauf',
      items: sees('einkauf') && prozessAktiv('einkauf')
        ? [
            { href: '/einkauf/cockpit', label: 'Einkaufs-Cockpit' },
            { href: '/einkauf', label: 'Bestellungen' },
            { href: '/einkauf/projekte', label: 'Einkaufsprojekte', count: counts.einkaufsprojekte },
            { href: '/einkauf/sendungen', label: 'Sendungen & Zoll', count: counts.sendungen },
            { href: '/einkauf/muster', label: 'Muster', count: counts.muster },
            { href: '/einkauf/posteingang', label: 'Posteingang', count: counts.posteingang },
            { href: '/einkauf/entwuerfe', label: 'Mail-Entwürfe', count: counts.entwuerfe },
            { href: '/einkauf/wiedervorlagen', label: 'Wiedervorlagen', count: counts.wiedervorlagen },
            { href: '/einkauf/lieferanten', label: 'Lieferanten' },
            { href: '/einkauf/vertraege', label: 'Lieferantenverträge' },
            { href: '/einkauf/werkzeuge', label: 'Werkzeuge & Formen' },
            { href: '/einkauf/rechnungen', label: 'Rechnungen' },
            { href: '/einkauf/kurse', label: 'Wechselkurse' },
            { href: '/einkauf/einstand', label: 'Einstand (Fracht & Zoll)' },
          ]
        : [],
    },
    {
      label: 'Lager',
      items: sees('lager')
        ? [
            { href: '/lager', label: 'Transfers', count: counts.offene_eingaenge },
            { href: '/lager/zulauf', label: 'Zulauf' },
            // Werker-Sicht (2026-11-29): Bestandsübersichten nur fürs Büro —
            // Lager- und Fertigungsmitarbeiter arbeiten Belege ab.
            ...(sees('bestand')
              ? [
                  { href: '/lager/bestand', label: 'Bestand' },
                  { href: '/lager/bewertung', label: 'Bewertung' },
                  // Beschaffungsvorschläge münden in Bestellungen oder Fertigungs-
                  // aufträge — ohne aktiven Einkaufs- oder Fertigungsprozess wäre
                  // der Zähler ein Signal ins Leere (Meldebestände bleiben Daten).
                  ...(prozessAktiv('einkauf') || prozessAktiv('fertigung')
                    ? [{ href: '/lager/beschaffung', label: 'Beschaffung', count: counts.beschaffung }]
                    : []),
                  { href: '/lager/lose', label: 'Lose & Serien' },
                  { href: '/lager/inventur', label: 'Inventur' },
                ]
              : []),
          ]
        : [],
    },
    {
      label: 'Service',
      items: [
        ...(sees('reparatur') && prozessAktiv('reparatur')
          ? [{ href: '/reparatur', label: 'Reparaturen', count: counts.offene_reparaturen }]
          : []),
        // Kundentickets (0162) — nur mit der Befugnis support:zugriff.
        ...(sees('support') ? [{ href: '/support', label: 'Support', count: counts.support_wartet }] : []),
      ],
    },
    {
      label: 'Personal',
      items: [
        ...(sees('zeiterfassung')
          ? [{ href: '/zeiterfassung', label: 'Zeiterfassung', count: counts.anwesend }]
          : []),
        ...(sees('personal')
          ? [
              { href: '/personal', label: 'Mitarbeiter' },
              { href: '/personal/schichtplan', label: 'Schichtplan' },
              { href: '/personal/abwesenheiten', label: 'Abwesenheiten', count: counts.abwesenheiten },
            ]
          : []),
      ],
    },
    {
      label: 'Auswertungen',
      items: [
        ...(sees('auswertungen')
          ? [
              { href: '/auswertungen', label: 'Mengen & Abverkauf' },
              { href: '/auswertungen/kennzahlen', label: 'Kennzahlen' },
            ]
          : []),
        ...(sees('ki') ? [{ href: '/ki', label: 'KI-Analyse' }] : []),
      ],
    },
    {
      // Chamäleon: erscheint erst mit einem aktiven Finanz-Prozess (0059);
      // in Ausbaustufe 1 zieht der fällige-Zahlungen-Badge die Gruppe hoch,
      // sobald der Bereich freigeschaltet ist.
      label: 'Finanzen',
      items: [
        ...(sees('finanzen')
          ? [
              { href: '/finanzen', label: 'Cashflow', count: counts.faellige_zahlungen },
              { href: '/finanzen/plan', label: 'Umsatz' },
              { href: '/finanzen/vertraege', label: 'Verträge', count: counts.kuendigungen },
              { href: '/finanzen/darlehen', label: 'Darlehen' },
              { href: '/finanzen/steuern', label: 'Steuern' },
              { href: '/finanzen/import', label: 'Import' },
            ]
          : []),
      ],
    },
    {
      label: 'Stammdaten',
      items: [
        ...(sees('produkte') ? [{ href: '/produkte', label: 'Produkte' }] : []),
        ...(sees('kontakte') ? [{ href: '/kontakte', label: 'Kontakte' }] : []),
      ],
    },
    {
      label: 'System',
      items: [
        ...(sees('integrationen')
          ? [{ href: '/integrationen', label: 'Integrationen', count: counts.fehler }]
          : []),
        ...(sees('einstellungen') ? [{ href: '/prozesse', label: 'Prozesse' }] : []),
        ...(sees('einstellungen') ? [{ href: '/einstellungen', label: 'Einstellungen' }] : []),
        // Die Ticketliste ist Büroarbeit ('tickets'); melden darf jeder ('fehler').
        ...(sees('tickets')
          ? [{ href: '/tickets', label: 'Tickets', count: counts.offene_bugs }]
          : []),
      ],
    },
  ]

  // Laufzeit-Prozesse hängen in der Gruppe ihres Bereichs — dort sucht ein
  // Kaufmann seinen eigenen Ablauf, nicht in einer Sonderschublade. Bereiche
  // ohne eigene Gruppe (Kontakte, Versand, …) sammeln sich unter „Abläufe";
  // ganz ohne Zuhause wäre der Prozess unsichtbar.
  const GRUPPE_JE_BEREICH: Partial<Record<Area, string>> = {
    verkauf: 'Verkauf',
    versand: 'Verkauf',
    fertigung: 'Fertigung',
    einkauf: 'Einkauf',
    lager: 'Lager',
    reparatur: 'Service',
    personal: 'Personal',
    zeiterfassung: 'Personal',
    finanzen: 'Finanzen',
    produkte: 'Stammdaten',
    kontakte: 'Stammdaten',
    auswertungen: 'Auswertungen',
    fehler: 'System',
    einstellungen: 'System',
  }
  for (const lp of laufzeitProzesse) {
    const bereich = lp.bereich as Area
    // Vorgänge (Anfragen) sind Büroarbeit — Werker sehen sie nicht (2026-11-29).
    if (!siehtVorgaenge(user.rollen, bereich, user.befugnisse)) continue
    const punkt = { href: `/vorgaenge/prozess/${lp.code}`, label: lp.name, count: offen.get(lp.code) ?? 0 }
    const ziel = GRUPPE_JE_BEREICH[bereich]
    const gruppe = ziel ? rohGruppen.find((g) => g.label === ziel) : undefined
    if (gruppe) {
      gruppe.items.push(punkt)
    } else {
      const abläufe = rohGruppen.find((g) => g.label === 'Abläufe')
      if (abläufe) abläufe.items.push(punkt)
      else rohGruppen.push({ label: 'Abläufe', items: [punkt] })
    }
  }

  const groups: NavGroup[] = rohGruppen.filter((g) => g.items.length > 0)

  return (
    <>
    {/* Boot-Splash: einmal je Sitzung, entfernt sich selbst (splash.tsx). */}
    <Splash />
    <AppShell
      sidebar={
        <>
          <div className="brand">
            <HexcoreMark groesse={22} variante="einfach" />
            <Wortmarke groesse={17} />
          </div>
          <div className="brand-sub">{firma}</div>
          <SidebarNav groups={groups} offen={navZustand?.nav_offen ?? []} />

          <div className="spacer" />
          {/* Kein <form action={…}>: dessen Server-Fallback-Attribute lösten
              je nach Hydrations-Timing React-Fehler #418 auf jeder Seite aus
              (Baumvergleich Server-HTML vs. Client, siehe AbmeldenKnopf). */}
          <div style={{ padding: '10px 8px 4px' }}>
            <div className="small muted" style={{ marginBottom: 8, lineHeight: 1.4 }}>
              {user.name}
              <br />
              <span className="mono-label">{user.rollen.map((r) => ROLE_LABELS[r]).join(' + ')}</span>
              <br />
              <Link className="small" href="/konto">Konto &amp; Sicherheit</Link>
            </div>
            <AbmeldenKnopf action={signOut} />
          </div>
        </>
      }
      topbar={
        <>
          {/* Zustandszeile wie auf einem Typenschild: was gerade anliegt.
              Auf dem Telefon bleibt nur die Leuchte stehen — der Satz steht
              dann im title und wird von Vorlesehilfen weiterhin gelesen. */}
          <div className="mono-label systemzeile" title={systemzustand}>
            <span className={`led ${systemLed}`} />
            <span className="systemtext">{systemzustand}</span>
          </div>
          <div className="actions">
            {plaetze.length > 0 && (
              <ArbeitsplatzWaehler plaetze={plaetze} aktuell={arbeitsplatzId} action={arbeitsplatzWaehlen} />
            )}
            {druckStand && <DruckAnzeige start={druckStand} />}
            {user.rollen.includes('admin') ? (
              <PeakKnopf
                zustand={peak.zustand}
                satz={peak.satz}
                knopfText={peakKnopfText}
                check={peak.einstellung?.check ?? null}
                checkZeit={peak.einstellung?.check ? peakUhrzeit(peak.einstellung.check.am) : null}
                starten={peakStarten}
                pruefen={peakPruefen}
                beenden={peakBeenden}
              />
            ) : (
              <PeakAnzeige zustand={peak.zustand} satz={peak.satz} knopfText={peakKnopfText} />
            )}
            <BefehlsOverlay
              aktionen={befehle.aktionen}
              seiten={befehle.seiten}
              gewichte={gewichte}
            />
            <ScanBox />
            {/* Fehler melden und KI-Chat als Knöpfe in der Kopfleiste (2026-10-18,
                UX-Audit M18) statt als Reiter, die rechts Inhalt verdeckten. */}
            {sees('fehler') && <TicketOverlay ticketsSichtbar={sees('tickets')} />}
            {/* Im Peak ruht der KI-Chat (Peak-Modus, 2026-11-29). */}
            {sees('ki') && kiConfigured() && peak.zustand !== 'aktiv' && <KiOverlay sprechen={sprechenKonfiguriert()} />}
            <ThemeToggle />
          </div>
        </>
      }
    >
      {children}
      {probeBox && <ShopifyProbeBox />}
    </AppShell>
    </>
  )
}
