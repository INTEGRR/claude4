/**
 * Peak-Probe (Entscheidungslog 2026-11-29): lässt die Prozess-Tests in einem
 * AKTIVEN Peak-Fenster laufen (`PEAK_IM_TEST=1`, siehe tests/prozesse/harness.ts).
 * Belegt, dass der Peak-Modus am Tagesgeschäft nichts abstellt: Bestellimport,
 * Reservierung, Sperre, Storno, Versand, Etiketten und Fertigung müssen im
 * Peak genauso grün sein wie ohne.
 *
 * Ausgenommen sind nur Dateien, die prüfen, was im Peak BEWUSST ruht oder
 * gesperrt ist — jede mit Grund. Eine neue Testdatei läuft automatisch mit.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'

const VERZEICHNIS = 'tests/prozesse'

const IM_PEAK_AUSGENOMMEN = {
  'einkauf-agent.test.ts': 'KI-Spur ruht im Peak',
  'einkauf-mailversand.test.ts': 'Übersetzung eingehender Lieferantenmails ruht (Job mail_uebersetzen)',
  'einkauf-postfach.test.ts': 'Postfach-Abgleich und Anhang-Ablage ruhen bzw. sind gesperrt',
  'einkauf-sendungen.test.ts': 'tägliche Einkaufs-Zusammenfassung ruht (Job einkauf_digest)',
  'odoo-stuecklisten.test.ts': 'Odoo-Übernahmen sind im Peak gesperrt',
  'peak-modus.test.ts': 'prüft den Peak-Modus selbst und beginnt ohne Peak',
  'produkt-import.test.ts': 'Erstübernahme der Shop-Produkte ruht (Job shopify_product_import)',
  'shopify-historie.test.ts': 'Historien-Import und Preise nachziehen sind im Peak gesperrt',
  'support-abgleich.test.ts': 'Support-Abgleich mit Help Scout ruht bzw. ist gesperrt (Cron support, Job support_historie)',
  'zulauf-verfolgung.test.ts': 'Zulauf-Sendungsverfolgung ruht (Jobs track17_*)',
}

for (const datei of Object.keys(IM_PEAK_AUSGENOMMEN)) {
  if (!existsSync(`${VERZEICHNIS}/${datei}`)) {
    console.error(`Peak-Probe: ausgenommene Datei ${datei} gibt es nicht mehr — Liste in scripts/peak-probe.mjs bereinigen.`)
    process.exit(1)
  }
}

const dateien = readdirSync(VERZEICHNIS)
  .filter((f) => f.endsWith('.test.ts') && !(f in IM_PEAK_AUSGENOMMEN))
  .sort()
  .map((f) => `${VERZEICHNIS}/${f}`)

console.log(`Peak-Probe: ${dateien.length} Testdateien im aktiven Peak-Fenster, ${Object.keys(IM_PEAK_AUSGENOMMEN).length} bewusst ausgenommen.`)

const lauf = spawnSync(
  process.execPath,
  ['--experimental-strip-types', '--import', './scripts/prozess-loader.mjs', '--test', '--test-concurrency=1', ...dateien],
  { stdio: 'inherit', env: { ...process.env, PEAK_IM_TEST: '1' } },
)
process.exit(lauf.status ?? 1)
