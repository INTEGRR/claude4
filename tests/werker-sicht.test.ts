import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { AREA_LABELS, canAccess, canWrite, siehtVorgaenge } from '../src/modules/auth/permissions.ts'
import { REGISTRY } from '../src/modules/prozesse/registry/index.ts'
import { aktionErlaubt } from '../src/modules/prozesse/torwaechter.ts'
import { partnerMitEmail } from '../src/modules/kontakte/partner-auswahl.ts'

/**
 * Werker-Sicht (Entscheidungslog 2026-11-29): Lager- und
 * Fertigungsmitarbeiter arbeiten Belege ab — Fertigungsaufträge, Montage,
 * Versand, Kommissionieren, Retouren, Reparaturen, Transfers. Stammdaten,
 * Bestandsübersichten, Tickets, Anfragen und alles mit Geld sehen sie nicht.
 *
 * Der Wächter hält drei Dinge zusammen, die sonst auseinanderlaufen: die
 * Rollenmatrix, die Schranke der gesperrten Seiten und die Aktionen dieser
 * Seiten. Eine neue Seite im gesperrten Block ohne den feinen Bereich wäre
 * für Werker per Adresse offen, ohne dass es jemand merkt. Das Befehlsfeld
 * prüft tests/prozesse/werker-sicht.test.ts (braucht den Pfad-Loader).
 */

const WURZEL = new URL('..', import.meta.url).pathname
const lies = (rel: string) => readFileSync(WURZEL + rel, 'utf8')

const WERKER = ['lager', 'fertigung', ['lager', 'fertigung']] as const
const FEIN = ['stuecklisten', 'bestand', 'tickets', 'vorgaenge', 'kosten'] as const

describe('Werker-Sicht: Rollenmatrix', () => {
  test('Lager und Fertigung haben keinen der feinen Bereiche und keine Produkte', () => {
    for (const rolle of WERKER) {
      for (const bereich of [...FEIN, 'produkte', 'auswertungen', 'verkauf', 'finanzen', 'kontakte'] as const) {
        assert.equal(canAccess(rolle, bereich), false, `${String(rolle)} / ${bereich}`)
        assert.equal(canWrite(rolle, bereich), false, `${String(rolle)} / ${bereich} (schreiben)`)
      }
    }
  })

  test('die Arbeit bleibt: Belege, Scannen, Aufgaben, Zeiterfassung, Fehler melden', () => {
    for (const bereich of ['lager', 'versand', 'reparatur', 'scanner', 'zeiterfassung', 'fehler', 'aufgaben'] as const) {
      assert.equal(canWrite('lager', bereich), true, `lager / ${bereich}`)
    }
    for (const bereich of ['fertigung', 'reparatur', 'scanner', 'zeiterfassung', 'fehler', 'aufgaben'] as const) {
      assert.equal(canWrite('fertigung', bereich), true, `fertigung / ${bereich}`)
    }
  })

  test('Büro und Admin behalten alles', () => {
    for (const rolle of ['admin', 'mitarbeiter'] as const) {
      for (const bereich of [...FEIN, 'produkte'] as const) {
        assert.equal(canWrite(rolle, bereich), true, `${rolle} / ${bereich}`)
      }
    }
  })

  test('Anfragen (Vorgänge) brauchen den Bereich UND den feinen Bereich', () => {
    assert.equal(siehtVorgaenge('lager', 'reparatur'), false)
    assert.equal(siehtVorgaenge(['lager', 'fertigung'], 'reparatur'), false)
    assert.equal(siehtVorgaenge('mitarbeiter', 'reparatur'), true)
    assert.equal(siehtVorgaenge('admin', 'verkauf'), true)
  })

  test('jeder Bereich hat einen Klartext für die Meldung „fehlt die Berechtigung"', () => {
    for (const bereich of FEIN) assert.ok(AREA_LABELS[bereich].length > 3, bereich)
  })
})

describe('Werker-Sicht: Seiten hinter der Schranke', () => {
  /** Seite → der Bereich, den sie verlangen muss. Geschlossene Liste. */
  const SEITEN: Record<string, string> = {
    'fertigung/stuecklisten/page.tsx': 'stuecklisten',
    'fertigung/stuecklisten/[id]/page.tsx': 'stuecklisten',
    'fertigung/arbeitsplaetze/page.tsx': 'stuecklisten',
    'lager/bestand/page.tsx': 'bestand',
    'lager/bewertung/page.tsx': 'bestand',
    'lager/beschaffung/page.tsx': 'bestand',
    'lager/lose/page.tsx': 'bestand',
    'lager/lose/[id]/page.tsx': 'bestand',
    'lager/inventur/page.tsx': 'bestand',
    'tickets/page.tsx': 'tickets',
    'tickets/[id]/page.tsx': 'tickets',
    'vorgaenge/prozess/[code]/page.tsx': 'vorgaenge',
    'vorgaenge/[id]/page.tsx': 'vorgaenge',
    'produkte/page.tsx': 'produkte',
    'produkte/[id]/page.tsx': 'produkte',
    'produkte/variante/[id]/page.tsx': 'produkte',
    'produkte/attribute/page.tsx': 'produkte',
    'produkte/zuordnung/page.tsx': 'produkte',
    'auswertungen/page.tsx': 'auswertungen',
    'auswertungen/kennzahlen/page.tsx': 'auswertungen',
  }

  for (const [seite, bereich] of Object.entries(SEITEN)) {
    test(`${seite} verlangt „${bereich}"`, () => {
      assert.ok(
        lies(`src/app/(erp)/${seite}`).includes(`requireArea('${bereich}')`),
        `${seite} prüft requireArea('${bereich}') nicht — für Werker wäre die Seite per Adresse offen`,
      )
    })
  }
})

describe('Werker-Sicht: Aktionen der gesperrten Seiten', () => {
  /** Geschlossene Liste: jede Aktion mit feinem Bereich. Wächst sie, ist das eine Entscheidung. */
  const ERWARTET: Record<string, string> = {
    'fertigung.stueckliste_anlegen': 'stuecklisten',
    'fertigung.stueckliste_erfassen': 'stuecklisten',
    'fertigung.stueckliste_kopieren': 'stuecklisten',
    'fertigung.stueckliste_position_hinzufuegen': 'stuecklisten',
    'fertigung.stueckliste_position_aendern': 'stuecklisten',
    'fertigung.stueckliste_position_entfernen': 'stuecklisten',
    'fertigung.stueckliste_verbrauch': 'stuecklisten',
    'fertigung.stueckliste_verbrauchsart': 'stuecklisten',
    'fertigung.arbeitsplatz_anlegen': 'stuecklisten',
    'fertigung.arbeitsplatz_aendern': 'stuecklisten',
    'lager.zaehlung_erfassen': 'bestand',
    'lager.zaehlung_buchen': 'bestand',
    'lager.zaehlung_loeschen': 'bestand',
    'lager.meldebestand_anlegen': 'bestand',
    'lager.meldebestand_loeschen': 'bestand',
    'lager.meldebestand_schlummern': 'bestand',
    'lager.meldebestand_wecken': 'bestand',
    'lager.beschaffung_ausfuehren': 'bestand',
    'lager.eroeffnungsbewertung': 'bestand',
    'fehler.ticket_status': 'tickets',
    'reparatur.anfrage_annehmen': 'vorgaenge',
  }

  test('genau diese Aktionen verlangen einen feinen Bereich', () => {
    const ist = Object.fromEntries(
      Object.entries(REGISTRY as Record<string, { verlangt?: string }>)
        .filter(([, a]) => a.verlangt)
        .map(([name, a]) => [name, a.verlangt]),
    )
    assert.deepEqual(ist, ERWARTET)
  })

  test('Werker führen sie nicht aus, Büro und Admin schon', () => {
    for (const name of Object.keys(ERWARTET)) {
      const a = (REGISTRY as Record<string, Parameters<typeof aktionErlaubt>[0]>)[name]
      for (const rolle of WERKER) assert.equal(aktionErlaubt(a, rolle), false, `${name} / ${String(rolle)}`)
      assert.equal(aktionErlaubt(a, 'mitarbeiter'), true, `${name} / mitarbeiter`)
      assert.equal(aktionErlaubt(a, 'admin'), true, `${name} / admin`)
    }
  })

  test('die Arbeit am Beleg bleibt erlaubt — nichts Falsches abgestellt', () => {
    const lager = [
      'lager.transfer_bestaetigen', 'lager.transfer_buchen', 'lager.kommissionieren', 'lager.kommissionierung_starten',
      'lager.verfuegbarkeit_pruefen', 'lager.artikeletikett_drucken', 'versand.label_erstellen',
      'versand.packtisch_abschliessen', 'versand.packzettel_drucken', 'versand.massendruck', 'versand.gelabelte_ausbuchen',
      'versand.retoure_eingang', 'versand.retoure_pruefen', 'reparatur.geraet_eingegangen', 'reparatur.beginnen',
      'reparatur.teil_hinzufuegen', 'reparatur.abschliessen', 'fehler.ticket_melden', 'aufgaben.erledigen',
      'zeiterfassung.stempeln',
    ]
    const fertigung = [
      'fertigung.bestaetigen', 'fertigung.beginnen', 'fertigung.fertig_melden', 'fertigung.massenstart',
      'fertigung.arbeitsgang_starten', 'fertigung.arbeitsgang_beenden', 'fertigung.verfuegbarkeit_pruefen',
      'fertigung.etikett_drucken', 'fertigung.zettel_drucken', 'fertigung.auftrag_anlegen',
      'reparatur.beginnen', 'fehler.ticket_melden', 'aufgaben.erledigen', 'zeiterfassung.stempeln',
    ]
    const r = REGISTRY as Record<string, Parameters<typeof aktionErlaubt>[0]>
    for (const name of lager) {
      assert.ok(r[name], `Aktion ${name} gibt es nicht mehr`)
      assert.equal(aktionErlaubt(r[name], 'lager'), true, `lager darf ${name} nicht mehr`)
    }
    for (const name of fertigung) {
      assert.ok(r[name], `Aktion ${name} gibt es nicht mehr`)
      assert.equal(aktionErlaubt(r[name], 'fertigung'), true, `fertigung darf ${name} nicht mehr`)
    }
  })
})

describe('Werker-Sicht: Kundensuche ohne E-Mail (2026-12-06)', () => {
  test('E-Mail von Partnern nur mit dem Recht Kontakte', () => {
    for (const rolle of WERKER) assert.equal(partnerMitEmail(rolle), false, String(rolle))
    assert.equal(partnerMitEmail('admin'), true)
    // Gleiche Antwort wie die Rollenmatrix — eine Wahrheit, kein zweiter Schalter.
    for (const rolle of ['admin', 'verwaltung', 'mitarbeiter', 'lager', 'fertigung'] as const) {
      assert.equal(partnerMitEmail(rolle), canAccess(rolle, 'kontakte'), rolle)
    }
    assert.equal(partnerMitEmail('lager', ['kontakte']), canAccess('lager', 'kontakte', ['kontakte']))
  })

  test('der Endpunkt sucht Partner nur über partnerSuche, mit dem Recht des Benutzers', () => {
    const route = lies('src/app/api/auswahl/route.ts')
    assert.match(route, /partnerSuche\(sql, [^)]*partnerMitEmail\(user\.rollen, user\.befugnisse\)\)/)
    assert.doesNotMatch(route, /\.email\b/, 'keine eigene E-Mail-Abfrage im Endpunkt — nur über partnerSuche')
  })

  test('jede E-Mail-Stelle der Partnersuche hängt am Recht', () => {
    const quelle = lies('src/modules/kontakte/partner-auswahl.ts')
    const sqlTeil = quelle.slice(quelle.indexOf('return db<'))
    const stellen = sqlTeil.split('\n').filter((z) => z.includes('p.email'))
    assert.ok(stellen.length >= 2, 'Ausgabe und Suche')
    for (const z of stellen) assert.match(z, /when \$\{mitEmail\}::boolean then/, z.trim())
  })
})
