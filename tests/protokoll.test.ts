/**
 * Protokoll „wer hat wann was gemacht" (Entscheidungslog 2026-12-01): die
 * pure Lesart der Ereignisleiste — Filter, Zerlegen der Aktionszeilen,
 * Automaten gegen Menschen — und zwei Wächter: jede Belegart, die ins
 * Protokoll schreibt, hat einen Namen; der Torwächter schreibt auch die
 * Abweisung mit. Die Datenbankseite prüft tests/prozesse/protokoll.test.ts.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  AUTOMATEN,
  MODELL_LABEL,
  aktionAusNachricht,
  belegHref,
  idsImText,
  istAutomat,
  mitNamen,
  protokollAdresse,
  protokollFilter,
  protokollZeile,
} from '../src/modules/einstellungen/protokoll.ts'

const A = '9aec0ce9-e23a-41eb-8a8f-0908e7d6aed4'
const B = 'ca5f99a7-dfac-4820-b706-27c76203bcf2'

test('Filter: Standard zeigt Aktionen und Anmeldungen von Menschen, Ungültiges fällt weg', () => {
  assert.deepEqual(protokollFilter({}), { wer: null, von: null, bis: null, art: 'aktionen', q: null, automaten: false, seite: 1 })
  assert.deepEqual(
    protokollFilter({ wer: '  Max  ', von: '2026-11-01', bis: '2026-11-30', art: 'fehler', q: ' Rolle ', automaten: '1', seite: '3' }),
    { wer: 'Max', von: '2026-11-01', bis: '2026-11-30', art: 'fehler', q: 'Rolle', automaten: true, seite: 3 },
  )
  const kaputt = protokollFilter({ von: '01.11.2026', bis: '2026-13-45', art: 'drop table', seite: '-2', automaten: 'ja', q: '   ' })
  assert.deepEqual(kaputt, { wer: null, von: null, bis: null, art: 'aktionen', q: null, automaten: false, seite: 1 })
  assert.equal(protokollFilter({ seite: 'abc' }).seite, 1)
  assert.equal(protokollFilter({ q: 'x'.repeat(200) }).q?.length, 80)
})

test('Adresse: trägt genau die gesetzten Filter — Blättern behält sie', () => {
  assert.equal(protokollAdresse(protokollFilter({}), 1), '/einstellungen/protokoll')
  const f = protokollFilter({ wer: 'Max Muster', art: 'belege', von: '2026-11-01', automaten: '1' })
  const adresse = protokollAdresse(f, 2)
  assert.equal(adresse, '/einstellungen/protokoll?wer=Max+Muster&von=2026-11-01&art=belege&automaten=1&seite=2')
  const zurueck = protokollFilter(Object.fromEntries(new URLSearchParams(adresse.split('?')[1])))
  assert.deepEqual(zurueck, { ...f, seite: 2 })
})

test('Aktionszeile zerlegen: Name, Zusammenfassung, Beleg, Abweisung', () => {
  assert.deepEqual(aktionAusNachricht(`fertigung.stueckliste_position_hinzufuegen — 1 × ${A} in die Stückliste [${B}]`), {
    name: 'fertigung.stueckliste_position_hinzufuegen', zusammenfassung: `1 × ${A} in die Stückliste`, recordId: B, verweigert: false,
  })
  assert.deepEqual(aktionAusNachricht(`produkte.produkt_aendern [${B}]`), {
    name: 'produkte.produkt_aendern', zusammenfassung: null, recordId: B, verweigert: false,
  })
  assert.deepEqual(aktionAusNachricht('fertigung.zettel_drucken'), {
    name: 'fertigung.zettel_drucken', zusammenfassung: null, recordId: null, verweigert: false,
  })
  // Der Trenner in der Zusammenfassung selbst gehört zum Text.
  assert.equal(aktionAusNachricht('produkte.produkt_anlegen — USB-C Kabel — ohne Varianten').zusammenfassung, 'USB-C Kabel — ohne Varianten')
  const nein = aktionAusNachricht(`einstellungen.shopify_modus_setzen — verweigert: „Shopify-Modus" ist dem Systemadministrator vorbehalten [${B}]`)
  assert.equal(nein.verweigert, true)
  assert.equal(nein.recordId, B)
  assert.match(nein.zusammenfassung ?? '', /^verweigert: /)
})

test('Automaten gegen Menschen: ein unbekannter Name wird gezeigt, nicht versteckt', () => {
  for (const a of [null, undefined, '', '  ', 'system', 'shopify', 'Shopify', 'Claude', 'claude', 'Claude (KRNL)', 'track17',
    'kundenformular', 'einkaufspreis', 'migration 0024', 'cron']) {
    assert.equal(istAutomat(a), true, String(a))
  }
  for (const m of ['Max Muster', 'Max Muster (über Claude)', 'Claudia', 'Claude Müller', 'Systemhaus GmbH', 'Administrator']) {
    assert.equal(istAutomat(m), false, m)
  }
  assert.equal(new Set(AUTOMATEN).size, AUTOMATEN.length)
})

test('IDs im Text werden zu Namen; Unbekanntes wird gekürzt', () => {
  assert.deepEqual(idsImText(`1 × ${A} in ${B}, nochmal ${A.toUpperCase()}`), [A, B])
  const namen = new Map([[A, { name: 'NATIVE 75 Plate FR4' }]])
  assert.equal(mitNamen(`Zählung: 99 Stück für ${A}`, namen), 'Zählung: 99 Stück für NATIVE 75 Plate FR4')
  assert.equal(mitNamen(`Aufgabe erledigt: ${B}`, namen), 'Aufgabe erledigt: ca5f99a7…')
})

test('Belegwege: Routenmuster aus der Datenbank, Zusatzwege für den Rest', () => {
  const wege = { sales_order: '/verkauf/:id', vendor_bill: '/einkauf/rechnungen', prozess_instanz: null }
  assert.equal(belegHref('sales_order', A, wege), `/verkauf/${A}`)
  assert.equal(belegHref('vendor_bill', A, wege), '/einkauf/rechnungen')
  assert.equal(belegHref('prozess_instanz', A, wege), null)
  assert.equal(belegHref('product_template', A, wege), `/produkte/${A}`)
  assert.equal(belegHref('user', A), '/einstellungen/benutzer')
  assert.equal(belegHref('sales_order', null, wege), null)
  assert.equal(belegHref('gibt_es_nicht', A, wege), null)
  assert.equal(belegHref(null, A, wege), null)
})

test('Zeile lesbar machen: Knopfbeschriftung, Namen statt Kennungen, Beleglink', () => {
  const aktionen = { 'produkte.produkt_aendern': { label: 'Produkt ändern', modell: 'product_template' } }
  const namen = new Map([
    [B, { modell: 'product_template', name: 'NATIVE 1800', ziel: B }],
    [A, { modell: 'product_template', name: 'Plate FR4', ziel: B }],
  ])
  const roh = { id: '7', record_id: '00000000-0000-0000-0000-000000000000', kind: 'state', actor: 'Max Muster', created_at: '2026-12-01T09:00:00Z' }

  const aktion = protokollZeile({ ...roh, model: 'aktion', message: `produkte.produkt_aendern — Gewicht für ${A} [${B}]` }, aktionen, namen)
  assert.deepEqual(aktion, {
    id: '7', zeit: '2026-12-01T09:00:00Z', wer: 'Max Muster', automat: false, was: 'Produkt ändern',
    details: 'Gewicht für Plate FR4', beleg: { name: 'NATIVE 1800', href: `/produkte/${B}` }, fehler: false,
  })

  // Unbekannte Aktion (umbenannt, entfernt): der technische Name bleibt stehen.
  const alt = protokollZeile({ ...roh, model: 'aktion', message: 'alt.entfernt' }, aktionen, namen)
  assert.equal(alt.was, 'alt.entfernt')
  assert.equal(alt.details, null)
  assert.equal(alt.beleg, null)

  // Abgewiesen: Fehler, auch wenn die Art nicht „error" wäre.
  const nein = protokollZeile({ ...roh, model: 'aktion', kind: 'error', message: 'produkte.produkt_aendern — verweigert: Ihrer Rolle fehlt …' }, aktionen, namen)
  assert.equal(nein.fehler, true)

  // Belegverlauf: Belegart als „Was", der Beleg aus record_id; ohne Akteur „system".
  const verlauf = protokollZeile({ ...roh, record_id: B, actor: null, model: 'product_template', message: 'Bestand korrigiert' }, aktionen, namen, {})
  assert.equal(verlauf.was, 'Produkt')
  assert.equal(verlauf.wer, 'system')
  assert.equal(verlauf.automat, true)
  assert.deepEqual(verlauf.beleg, { name: 'NATIVE 1800', href: `/produkte/${B}` })

  // Gelöschter Beleg: die Belegart statt einer Kennung.
  const weg = protokollZeile({ ...roh, record_id: A.replace('9', '8'), model: 'sales_order', message: 'storniert' }, aktionen, namen, { sales_order: '/verkauf/:id' })
  assert.equal(weg.beleg?.name, 'Verkaufsauftrag')
})

/** Alle Dateien unter einem Verzeichnis. */
function dateien(verzeichnis: string, endungen: string[]): string[] {
  const liste: string[] = []
  for (const name of readdirSync(verzeichnis)) {
    const pfad = join(verzeichnis, name)
    if (statSync(pfad).isDirectory()) liste.push(...dateien(pfad, endungen))
    else if (endungen.some((e) => name.endsWith(e))) liste.push(pfad)
  }
  return liste
}

test('Wächter: jede Belegart, die ins Protokoll schreibt, hat einen Namen', () => {
  const wurzel = new URL('../src', import.meta.url).pathname
  const arten = new Set<string>()
  for (const datei of dateien(wurzel, ['.ts', '.tsx', '.sql'])) {
    for (const treffer of readFileSync(datei, 'utf8').matchAll(/log_event\(\s*'([a-z_]+)'/g)) arten.add(treffer[1])
  }
  assert.ok(arten.size >= 30, `nur ${arten.size} Belegarten gefunden — der Scanner greift nicht mehr`)
  const ohne = [...arten].filter((a) => !MODELL_LABEL[a]).sort()
  assert.deepEqual(ohne, [], `Diese Belegarten fehlen in MODELL_LABEL (src/modules/einstellungen/protokoll.ts): ${ohne.join(', ')}`)
})

test('Wächter: der Torwächter schreibt Ausführung und Abweisung ins Protokoll', () => {
  const text = readFileSync(new URL('../src/modules/prozesse/torwaechter.ts', import.meta.url), 'utf8')
  assert.match(text, /log_event\('aktion', gen_random_uuid\(\), 'state'/, 'ausgeführte Aktionen')
  assert.match(text, /log_event\('aktion', gen_random_uuid\(\), 'error'/, 'abgewiesene Versuche')
  // Bereichsmatrix, Schritt-Rechte und die Abweisung aus der Ausführung selbst melden sich.
  assert.equal((text.match(/await verweigertProtokollieren\(/g) ?? []).length, 3)
})
