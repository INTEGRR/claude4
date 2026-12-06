/**
 * Marke „angehalten · Grund" (Entscheidungslog 2026-12-06): Listenzeilen,
 * deren Bestellung in Shopify angehalten ist, zeigen EINE gemeinsame rote
 * Marke (`HaltMarke` in src/components/ui.tsx) bei der Statusmarke, und die
 * Statusmarke derselben Zeile wird neutral (`<Badge neutral>`), damit nichts
 * „grün" aussieht. Der Wächter hält fest:
 *  - /verkauf und /lager zeigen Marke und neutrale Statusmarke in BEIDEN
 *    Listenpfaden (alt und mit Filterleiste), die Fertigung über die
 *    gemeinsame Zeilen-Komponente;
 *  - die Abfragen beider Pfade liefern den Halt (Spalte `halt`);
 *  - niemand baut die Marke von Hand nach (eine Quelle für Text und Tooltip).
 * Die Abfragen selbst prüft tests/prozesse/filterleiste-listen.test.ts gegen
 * eine echte Datenbank.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = new URL('../src', import.meta.url).pathname
const lies = (pfad: string) => readFileSync(join(SRC, pfad), 'utf8')
const anzahl = (text: string, muster: RegExp) => (text.match(new RegExp(muster, 'g')) ?? []).length

test('/verkauf und /lager: Marke und neutrale Statusmarke im alten und im neuen Pfad', () => {
  for (const [pfad, art] of [
    ['app/(erp)/verkauf/page.tsx', 'sale'],
    ['app/(erp)/lager/page.tsx', 'picking'],
  ] as const) {
    const text = lies(pfad)
    assert.equal(anzahl(text, /<HaltMarke grund=\{r\.halt\} \/>/), 2, `${pfad}: HaltMarke in beiden Pfaden`)
    assert.equal(
      anzahl(text, new RegExp(`<Badge state=\\{r\\.state\\} kind="${art}"[^>]*neutral=\\{!!r\\.halt\\}`)),
      2,
      `${pfad}: Statusmarke neutral in beiden Pfaden`,
    )
    assert.match(text, /as halt/, `${pfad}: die alte Abfrage liefert den Halt`)
  }
})

test('Fertigung: gemeinsame Zeilen-Komponente zeigt die Marke bei der Statusmarke', () => {
  const text = lies('app/(erp)/fertigung/bulk.tsx')
  assert.match(text, /<HaltMarke grund=\{haltVon\(r\)\} \/>/)
  assert.match(text, /kind="mo"[^>]*neutral=\{!!haltVon\(r\)\}/)
})

test('die Abfragen der Filterleiste liefern den Halt', () => {
  for (const pfad of ['modules/verkauf/auftragsliste.ts', 'modules/lager/transferliste.ts', 'modules/fertigung/auftragsliste.ts']) {
    const text = lies(pfad)
    assert.match(text, /shopify_halt and/, `${pfad}: Bedingung des Halts`)
    assert.match(text, /as halt/, `${pfad}: Spalte halt`)
    assert.match(text, /halt: string \| null/, `${pfad}: Feld halt der Zeile`)
  }
})

test('keine handgebaute Halt-Marke außerhalb von src/components/ui.tsx', () => {
  const funde: string[] = []
  const gehe = (verzeichnis: string) => {
    for (const name of readdirSync(verzeichnis)) {
      const pfad = join(verzeichnis, name)
      if (statSync(pfad).isDirectory()) gehe(pfad)
      else if (name.endsWith('.tsx') && !pfad.endsWith(join('components', 'ui.tsx'))) {
        if (/angehalten · \{/.test(readFileSync(pfad, 'utf8'))) funde.push(relative(SRC, pfad))
      }
    }
  }
  gehe(SRC)
  assert.deepEqual(funde, [], 'die Marke kommt aus <HaltMarke>')
})
