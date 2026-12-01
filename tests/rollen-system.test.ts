/**
 * Zwei Administratoren (Entscheidungslog 2026-12-01): der Systemadministrator
 * ('admin') und der Administrator ohne System ('verwaltung'). Dieser Wächter
 * hält fest, was dem Systemadministrator vorbehalten ist — als geschlossene
 * Liste. Eine neue Verwaltungsaktion ist damit bewusst eingeordnet: entweder
 * nurAdmin (beide) oder nurSystem (nur System), und die Liste hier sagt es.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { REGISTRY as REGISTRY_ROH } from '../src/modules/prozesse/registry/index.ts'
import type { RegistrierteAktion } from '../src/modules/prozesse/registry/typen.ts'
import { aktionErlaubt } from '../src/modules/prozesse/torwaechter.ts'
import { ALL_ROLES, ROLE_LABELS, type Area, canAccess, canWrite, istAdmin, istSystemadmin, schrittRollenErfuellt } from '../src/modules/auth/permissions.ts'
import { pflichtGilt } from '../src/modules/auth/zweifaktor.ts'
import { istBuero } from '../src/modules/aufgaben/rechte.ts'
import { EINSTELLUNGS_BEREICHE } from '../src/modules/einstellungen/bereiche.ts'

/** Was nur der Systemadministrator darf — und warum. */
const NUR_SYSTEM: Record<string, string> = {
  'einstellungen.shopify_modus_setzen': 'Integration: Shopify lesen/schreiben',
  'einstellungen.shopify_mto_setzen': 'Integration: was an Shopify gemeldet wird',
  'einstellungen.sendungsverfolgung_setzen': 'Schnittstelle: 17TRACK',
  'einstellungen.telegram_chats': 'Schnittstelle: Telegram',
  'einstellungen.telegram_test': 'Schnittstelle: Telegram',
  'einstellungen.benachrichtigungen_setzen': 'Schnittstelle: was an Telegram geht',
  'einstellungen.ki_modelle_setzen': 'Schnittstelle: KI-Anbindung',
  'einstellungen.ki_region_setzen': 'Schnittstelle: KI-Anbindung',
  'einstellungen.ki_einkauf_setzen': 'Automat: Einkaufs-Agent',
  'einstellungen.druckbruecke_setzen': 'Schnittstelle: Druckbrücke',
  'einstellungen.druckweg_setzen': 'Schnittstelle: Druckweg',
  'einstellungen.dienste_pruefen': 'Systemzustand: Dienste',
  'einstellungen.peak_starten': 'Systemzustand: pausiert Abgleiche',
  'einstellungen.peak_beenden': 'Systemzustand: pausiert Abgleiche',
  'einstellungen.peak_pruefen': 'Systemzustand: pausiert Abgleiche',
  'einstellungen.betriebsdaten_loeschen': 'Systemzustand: löscht Daten',
  'einstellungen.demodaten_einspielen': 'Systemzustand: spielt Daten ein',
  'einstellungen.werkszustand': 'Systemzustand: setzt alles zurück',
  'einstellungen.einrichtung_abschliessen': 'Systemzustand: Einrichtung',
  'einstellungen.paket_aktivieren': 'Systemzustand: Geschäftsmodell-Paket',
  'einstellungen.sicherheit_setzen': 'Sicherheit: Pflicht für den zweiten Faktor',
  'einstellungen.registrierung_status': 'System: Registrierungen',
  'einstellungen.prozess_abnahme': 'Prozess-Design',
  'einstellungen.prozess_entwerfen': 'Prozess-Design',
  'einstellungen.prozess_schalten': 'Prozess-Design',
  'einstellungen.prozessschritt_schalten': 'Prozess-Design',
  'einstellungen.prozessversion_aktivieren': 'Prozess-Design',
  'einkauf.ablage_einrichten': 'Schnittstelle: Einkaufsablage',
  'produkte.variante_herausloesen': 'Integration: Zuordnung zum Shop-Produkt',
  'produkte.varianten_herausloesen': 'Integration: Zuordnung zum Shop-Produkt',
}

/** Die Registry als einheitlicher Typ — die Einträge selbst sind wörtlich getypt. */
const REGISTRY = REGISTRY_ROH as unknown as Record<string, RegistrierteAktion>
const aktionen = Object.entries(REGISTRY)

test('Systemaktionen sind eine geschlossene Liste', () => {
  const markiert = aktionen.filter(([, a]) => a.nurSystem).map(([n]) => n).sort()
  assert.deepEqual(markiert, Object.keys(NUR_SYSTEM).sort(), 'nurSystem in der Registry und die Liste hier müssen übereinstimmen')
  for (const [name, a] of aktionen) assert.ok(!(a.nurAdmin && a.nurSystem), `${name}: entweder nurAdmin oder nurSystem`)
})

test('der Systemadministrator darf alles', () => {
  for (const [name, a] of aktionen) assert.equal(aktionErlaubt(a, 'admin', []), true, name)
  assert.ok(istSystemadmin('admin') && istAdmin('admin'))
})

test('der Administrator ohne System: alles außer Integrationen und Systemaktionen', () => {
  assert.ok(istAdmin('verwaltung') && !istSystemadmin('verwaltung'))
  const gesperrt: string[] = []
  for (const [name, a] of aktionen) {
    const soll = !a.nurSystem && a.bereich !== 'integrationen'
    assert.equal(aktionErlaubt(a, 'verwaltung', []), soll, name)
    if (!soll) gesperrt.push(name)
  }
  // Gesperrt ist genau: der Bereich Integrationen plus die Systemliste.
  const integration = aktionen.filter(([, a]) => a.bereich === 'integrationen').map(([n]) => n)
  assert.ok(integration.length >= 10, 'der Bereich Integrationen hat seine Aktionen')
  assert.deepEqual(gesperrt.sort(), [...new Set([...integration, ...Object.keys(NUR_SYSTEM)])].sort())
  // Verwaltungsaktionen des Tagesgeschäfts hat er — ohne eigene Befugnis, auch Finanzen.
  for (const name of ['einstellungen.benutzer_anlegen', 'einstellungen.firma_speichern', 'einstellungen.nummernkreis_setzen',
    'finanzen.darlehen_anlegen', 'finanzen.planprodukt_anlegen', 'produkte.produkt_loeschen', 'versand.versandregel_speichern']) {
    assert.equal(aktionErlaubt(REGISTRY[name], 'verwaltung', []), true, name)
  }
})

test('Bereiche: alles außer Integrationen; Mitarbeiter bleiben, wie sie waren', () => {
  const bereiche = Object.keys(ROLE_LABELS).length > 0
    ? (['verkauf', 'einkauf', 'fertigung', 'lager', 'versand', 'produkte', 'finanzen', 'einstellungen', 'personal', 'kosten', 'bestand'] as Area[])
    : []
  for (const b of bereiche) assert.ok(canAccess('verwaltung', b) && canWrite('verwaltung', b), b)
  assert.equal(canAccess('verwaltung', 'integrationen'), false)
  assert.equal(canWrite('verwaltung', 'integrationen'), false)
  assert.equal(canAccess('admin', 'integrationen'), true)
  // Die Büro-Rolle hat weiter weder Einstellungen noch Finanzen (ohne Befugnis) noch Verwaltungsaktionen.
  assert.equal(canAccess('mitarbeiter', 'einstellungen'), false)
  assert.equal(canAccess('mitarbeiter', 'finanzen'), false)
  assert.equal(aktionErlaubt(REGISTRY['einstellungen.benutzer_anlegen'], 'mitarbeiter', []), false)
  assert.equal(aktionErlaubt(REGISTRY['einstellungen.benutzer_anlegen'], ['lager', 'fertigung'], []), false)
})

test('beide Administratoren bestehen Schritt-Rollen, gelten als Büro und fallen unter die 2FA-Pflicht für Administratoren', () => {
  assert.equal(schrittRollenErfuellt('verwaltung', ['lager']), true)
  assert.equal(schrittRollenErfuellt('mitarbeiter', ['lager']), false)
  assert.equal(istBuero({ rollen: ['verwaltung'] }), true)
  assert.deepEqual(['admin', 'verwaltung', 'mitarbeiter'].map((r) => pflichtGilt(r, 'admins')), [true, true, false])
  assert.deepEqual(ALL_ROLES, ['admin', 'verwaltung', 'mitarbeiter', 'lager', 'fertigung'])
  assert.deepEqual([ROLE_LABELS.admin, ROLE_LABELS.verwaltung], ['Systemadministrator', 'Administrator (ohne System)'])
})

test('Systemseiten der Einstellungen prüfen den Systemadministrator selbst', () => {
  const system = EINSTELLUNGS_BEREICHE.filter((b) => b.system).map((b) => b.href)
  assert.deepEqual(system.sort(), [
    '/einstellungen/anbindungen', '/einstellungen/benachrichtigungen', '/einstellungen/gefahrenzone', '/einstellungen/ki',
    '/einstellungen/nutzung', '/einstellungen/odoo', '/einstellungen/produktivgang', '/einstellungen/protokoll', '/einstellungen/registrierungen',
    '/einstellungen/sicherheit',
  ])
  for (const b of EINSTELLUNGS_BEREICHE) {
    const seite = readFileSync(new URL(`../src/app/(erp)${b.href}/page.tsx`, import.meta.url), 'utf8')
    assert.equal(/requireSystemadmin\(\)/.test(seite), b.system === true, `${b.href}: requireSystemadmin() genau auf Systemseiten`)
  }
  // Der ganze Bereich Integrationen verlangt den Bereich, den nur der Systemadministrator hat.
  for (const seite of ['page.tsx', 'import/page.tsx', 'historie/page.tsx', 'transaktionen/page.tsx', 'bestandsabgleich/page.tsx']) {
    const text = readFileSync(new URL(`../src/app/(erp)/integrationen/${seite}`, import.meta.url), 'utf8')
    assert.match(text, /requireArea\('integrationen'\)|requireSystemadmin\(\)/, seite)
  }
})
