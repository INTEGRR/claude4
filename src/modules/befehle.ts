import type { Area, Rollen } from './auth/permissions'
import { canAccess, istSystemadmin, siehtVorgaenge } from './auth/permissions'
import { EINSTELLUNGS_BEREICHE } from './einstellungen/bereiche'
import { REGISTRY } from './prozesse/registry'
import { aktionErlaubt } from './prozesse/torwaechter'

/**
 * Katalog fürs Befehlsfeld — EINE Quelle für Übersicht und das globale
 * Strg/Cmd+K-Overlay: welche Aktionen (frei gebunden, rollenerlaubt) und
 * welche Seiten (Spiegel der Navigation, prozessgefiltert) sich tippen
 * lassen. Belege kommen zur Laufzeit über /api/suche dazu.
 */

export interface BefehlsAktion {
  name: string
  label: string
  bereich: string
}

export interface BefehlsSeite {
  href: string
  label: string
}

/**
 * Seitenkatalog — Spiegel der Navigation (layout.tsx). Der Abgleich beider
 * Kataloge ist wächter-geprüft (tests/navigation.test.ts); vorher stand die
 * Spiegel-Regel nur als Kommentar hier und driftete unbemerkt.
 */
const SEITEN: { href: string; label: string; area: Area; prozess?: string[] }[] = [
  { href: '/verkauf', label: 'Verkaufsaufträge', area: 'verkauf' },
  { href: '/verkauf/neu', label: 'Neuer Verkaufsauftrag', area: 'verkauf' },
  { href: '/vorgaenge', label: 'Vorgänge', area: 'verkauf' },
  { href: '/verkauf/shop-verfuegbarkeit', label: 'Shop-Verfügbarkeit (was Shopify bekommt, Regeln je Teil)', area: 'verkauf' },
  { href: '/verkauf/abverkauf', label: 'Abverkauf (live: was verkauft sich, welches Teil geht als Nächstes aus)', area: 'verkauf' },
  { href: '/verkauf/auflagen', label: 'Nummerierte Auflagen (z. B. Founders Edition: welche Nummer zu welcher Bestellung)', area: 'verkauf' },
  { href: '/verkauf/rechnungen', label: 'Kundenrechnungen (Rechnungen, Gutschriften, Mahnungen, DATEV)', area: 'verkauf' },
  { href: '/versand', label: 'Versand', area: 'versand', prozess: ['versand'] },
  { href: '/kommissionieren', label: 'Kommissionieren (Ware sammeln)', area: 'versand', prozess: ['versand'] },
  { href: '/versand/retouren', label: 'Retouren (Rücksendungen prüfen, Retourenlabel)', area: 'versand', prozess: ['versand'] },
  { href: '/fertigung', label: 'Fertigungsaufträge', area: 'fertigung', prozess: ['fertigung'] },
  { href: '/fertigung/montage', label: 'Montage-Übersicht (live: was noch zu bauen ist, gruppiert)', area: 'fertigung', prozess: ['fertigung'] },
  { href: '/fertigung/montage/zaehlliste', label: 'Montage-Zählliste drucken (Plates mit Switches, Units — Strichliste)', area: 'fertigung', prozess: ['fertigung'] },
  { href: '/fertigung/stuecklisten', label: 'Stücklisten', area: 'stuecklisten', prozess: ['fertigung'] },
  { href: '/fertigung/arbeitsplaetze', label: 'Arbeitsplätze', area: 'stuecklisten', prozess: ['fertigung'] },
  { href: '/einkauf/cockpit', label: 'Einkaufs-Cockpit (was heute ansteht, je Einkäufer)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf', label: 'Bestellungen', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/projekte', label: 'Einkaufsprojekte (Anfragen, Angebotsvergleich)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/muster', label: 'Muster (Bemusterung, Golden Sample)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/sendungen', label: 'Eingangssendungen & Zoll (Sammelfracht, Landed Costs)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/posteingang', label: 'Posteingang Einkauf (Lieferanten-Mails)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/entwuerfe', label: 'Mail-Entwürfe an Lieferanten', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/wiedervorlagen', label: 'Wiedervorlagen Einkauf', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/lieferanten', label: 'Lieferanten (Lieferantenakten)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/vertraege', label: 'Lieferantenverträge (NDA, QSV, Rahmenvertrag, Preisliste)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/werkzeuge', label: 'Werkzeuge & Formen (Molds, Schuss-Zähler)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/rechnungen', label: 'Lieferantenrechnungen', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/datev', label: 'DATEV-Vorbereitung (Rechnungsbelege)', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/kurse', label: 'Wechselkurse', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/einkauf/einstand', label: 'Einstand: Frachtsätze und Zollsätze', area: 'einkauf', prozess: ['einkauf'] },
  { href: '/lager', label: 'Transfers', area: 'lager' },
  { href: '/lager/zulauf', label: 'Zulauf (Wareneingangskalender)', area: 'lager' },
  { href: '/lager/bestand', label: 'Bestand', area: 'bestand' },
  { href: '/lager/bewertung', label: 'Bewertung', area: 'bestand' },
  { href: '/lager/beschaffung', label: 'Beschaffung', area: 'bestand', prozess: ['einkauf', 'fertigung'] },
  { href: '/lager/lose', label: 'Lose & Serien', area: 'bestand' },
  { href: '/lager/inventur', label: 'Inventur', area: 'bestand' },
  { href: '/reparatur', label: 'Reparaturen', area: 'reparatur', prozess: ['reparatur'] },
  { href: '/support', label: 'Support (Kundentickets aus Help Scout, Trockenlauf)', area: 'support' },
  { href: '/zeiterfassung', label: 'Zeiterfassung', area: 'zeiterfassung' },
  { href: '/personal', label: 'Mitarbeiter', area: 'personal' },
  { href: '/personal/schichtplan', label: 'Schichtplan', area: 'personal' },
  { href: '/personal/abwesenheiten', label: 'Abwesenheiten', area: 'personal' },
  { href: '/auswertungen', label: 'Auswertungen: Mengen & Abverkauf', area: 'auswertungen' },
  { href: '/auswertungen/kennzahlen', label: 'Kennzahlen', area: 'auswertungen' },
  { href: '/finanzen', label: 'Finanzen (Cashflow)', area: 'finanzen', prozess: ['finanzen'] },
  { href: '/finanzen/plan', label: 'Umsatz (Ist aus dem Verkauf und Plan)', area: 'finanzen', prozess: ['finanzen'] },
  { href: '/finanzen/vertraege', label: 'Verträge (Fixkosten)', area: 'finanzen', prozess: ['finanzen'] },
  { href: '/finanzen/darlehen', label: 'Darlehen', area: 'finanzen', prozess: ['finanzen'] },
  { href: '/finanzen/steuern', label: 'Steuern', area: 'finanzen', prozess: ['finanzen'] },
  { href: '/finanzen/import', label: 'Finanz-Import (Grunddaten übernehmen)', area: 'finanzen', prozess: ['finanzen'] },
  { href: '/ki', label: 'KI-Analyse', area: 'ki' },
  { href: '/sprechen', label: 'Sprechen (Sprachmodus)', area: 'ki' },
  { href: '/produkte', label: 'Produkte', area: 'produkte' },
  { href: '/produkte/zuordnung', label: 'Zuordnungen (Artikel ↔ Shopify ↔ Odoo: was ist verknüpft, was fehlt)', area: 'produkte' },
  { href: '/kontakte', label: 'Kontakte', area: 'kontakte' },
  { href: '/scanner', label: 'Scannen (Packzettel, Wareneingang, Fertigung)', area: 'scanner' },
  { href: '/aufgaben', label: 'Aufgaben (für Mitarbeiter anlegen, abhaken)', area: 'aufgaben' },
  { href: '/integrationen', label: 'Integrationen', area: 'integrationen' },
  { href: '/prozesse', label: 'Prozesse', area: 'einstellungen' },
  { href: '/prozesse/werkstatt', label: 'Prozess-Werkstatt', area: 'einstellungen' },
  // Einstellungen: je Bereich ein Eintrag (Landkarte modules/einstellungen/bereiche.ts,
  // Abgleich wächter-geprüft in tests/einstellungen.test.ts).
  { href: '/einstellungen', label: 'Einstellungen · Firma', area: 'einstellungen' },
  { href: '/einstellungen/benutzer', label: 'Einstellungen · Benutzer verwalten', area: 'einstellungen' },
  { href: '/einstellungen/sicherheit', label: 'Einstellungen · Sicherheit (zweiter Faktor)', area: 'einstellungen' },
  { href: '/einstellungen/stammdaten', label: 'Einstellungen · Stammdaten (Kategorien, Steuern, Zahlungsbedingungen)', area: 'einstellungen' },
  { href: '/einstellungen/belege', label: 'Einstellungen · Belege & Freigaben', area: 'einstellungen' },
  { href: '/einstellungen/versand', label: 'Einstellungen · Versand & Druck', area: 'einstellungen' },
  { href: '/einstellungen/arbeitsplaetze', label: 'Einstellungen · Arbeitsplätze & Drucker', area: 'einstellungen' },
  { href: '/einstellungen/versandregeln', label: 'Einstellungen · Versandregeln', area: 'einstellungen' },
  { href: '/einstellungen/kartonagen', label: 'Einstellungen · Kartonagen', area: 'einstellungen' },
  { href: '/einstellungen/finanzen', label: 'Einstellungen · Finanz-Stellschrauben', area: 'einstellungen' },
  { href: '/einstellungen/anbindungen', label: 'Einstellungen · Schnittstellen (Shopify, DHL, …)', area: 'einstellungen' },
  { href: '/einstellungen/odoo', label: 'Einstellungen · Odoo-Übernahme (Stücklisten)', area: 'einstellungen' },
  { href: '/einstellungen/benachrichtigungen', label: 'Einstellungen · Benachrichtigungen (Telegram)', area: 'einstellungen' },
  { href: '/einstellungen/ki', label: 'Einstellungen · KI-Modelle', area: 'einstellungen' },
  { href: '/einstellungen/nutzung', label: 'Einstellungen · Nutzungsbericht', area: 'einstellungen' },
  { href: '/einstellungen/registrierungen', label: 'Einstellungen · Registrierungen (Startseite)', area: 'einstellungen' },
  { href: '/einstellungen/produktivgang', label: 'Einstellungen · Produktivgang (Go-live-Checkliste)', area: 'einstellungen' },
  { href: '/einstellungen/protokoll', label: 'Einstellungen · Protokoll (wer hat wann was gemacht)', area: 'einstellungen' },
  { href: '/einstellungen/gefahrenzone', label: 'Einstellungen · Gefahrenzone', area: 'einstellungen' },
  { href: '/tickets', label: 'Tickets', area: 'tickets' },
  // Jede Rolle: 'fehler' ist der eine Bereich, den alle erreichen (Seite prüft nur requireUser).
  { href: '/konto', label: 'Konto & Sicherheit (zweiter Faktor)', area: 'fehler' },
]

export function befehlsKatalog(
  role: Rollen,
  prozessAktiv: (bereich: string) => boolean,
  befugnisse: readonly string[] = [],
  /**
   * Laufzeit-Prozesse (modell 'vorgang') aus der Datenbank — sie haben eine
   * eigene Seite, stehen aber naturgemäß in keinem statischen Katalog. Ohne
   * sie wäre der frisch aufgenommene Ablauf das Einzige, was sich nicht
   * tippen lässt.
   */
  laufzeitProzesse: readonly { code: string; name: string; bereich: string }[] = [],
): { aktionen: BefehlsAktion[]; seiten: BefehlsSeite[] } {
  const aktionen = Object.entries(REGISTRY)
    .filter(([, a]) => a.bindung === 'frei' && aktionErlaubt(a, role, befugnisse))
    .map(([name, a]) => ({ name, label: a.label, bereich: a.bereich }))
  // Systemseiten der Einstellungen (Entscheidungslog 2026-12-01) lassen sich
  // nur vom Systemadministrator tippen — wie sie auch nur er öffnen kann.
  const systemSeiten = new Set(EINSTELLUNGS_BEREICHE.filter((b) => b.system).map((b) => b.href))
  const system = istSystemadmin(role)
  const seiten = SEITEN.filter(
    (p) =>
      canAccess(role, p.area, befugnisse) &&
      (system || !systemSeiten.has(p.href)) &&
      (!p.prozess || p.prozess.some((b) => prozessAktiv(b))),
  ).map(({ href, label }) => ({ href, label }))

  for (const lp of laufzeitProzesse) {
    if (siehtVorgaenge(role, lp.bereich as Area, befugnisse)) {
      seiten.push({ href: `/vorgaenge/prozess/${lp.code}`, label: lp.name })
    }
  }
  return { aktionen, seiten }
}
