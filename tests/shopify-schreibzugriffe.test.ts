/**
 * Wächter (Entscheidungslog 2026-12-01): was KRNL an Shopify SCHREIBT, ist
 * eine geschlossene, begründete Liste. Regel: Shopify bekommt Bestand
 * (baubare Menge), Fulfillment/Tracking und die Webhook-Anmeldung — keine
 * Titel, Texte, Preise, Artikelnummern. Ein neuer Schreibzugriff macht die
 * Suite rot, bis er hier mit Begründung eingetragen ist.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const WURZEL = new URL('../src', import.meta.url).pathname

/** Datei → Mutation → warum sie sein darf. */
const ERLAUBT: Record<string, Record<string, string>> = {
  'modules/integrationen/inventar-logik.ts': {
    inventorySetQuantities: 'Bestand: baubare Menge je Variante setzen',
    inventoryAdjustQuantities: 'Bestand: Menge je Variante um ein Delta ändern',
  },
  'modules/integrationen/inventar.ts': {
    productVariantsBulkUpdate:
      'Gehört zur Bestandsmeldung: Variante auf „bei 0 nicht weiterverkaufen" und „Bestand verfolgen" — sonst wirkt die gemeldete Menge nicht. Setzt nichts anderes.',
  },
  'modules/integrationen/shopify.ts': {
    fulfillmentCreate: 'Versand: Fulfillment mit Sendungsnummer anlegen',
    fulfillmentTrackingInfoUpdate: 'Versand: Sendungsnummer nachtragen',
    tagsAdd: 'Status-Tag an der Bestellung — Einstellung push_status_tag, im Auslieferungszustand aus',
    webhookSubscriptionCreate: 'Technik: Webhooks anmelden, damit Bestellungen ankommen',
    webhookSubscriptionUpdate: 'Technik: Webhook-Adresse aktualisieren',
  },
  'modules/integrationen/produkt-push.ts': {
    productCreate: 'Nur der ausdrückliche Knopf „In Shopify anlegen" — kein Automatismus',
    productVariantsBulkCreate: 'Teil von „In Shopify anlegen"',
    productVariantsBulkUpdate: 'Teil von „In Shopify anlegen" (die Standardvariante bekommt SKU und Preis)',
  },
}

/** Der Probelauf-Fake und die Anzeige-Texte senden nichts. */
const OHNE_NETZ = new Set(['modules/integrationen/shopify-fake.ts', 'modules/integrationen/probe-anzeige.ts'])

function dateien(ordner: string): string[] {
  return readdirSync(ordner).flatMap((name) => {
    const pfad = join(ordner, name)
    if (statSync(pfad).isDirectory()) return dateien(pfad)
    return /\.tsx?$/.test(name) ? [pfad] : []
  })
}

/** Das erste Feld jeder GraphQL-Mutation im Quelltext. */
function mutationen(quelltext: string): string[] {
  return [...quelltext.matchAll(/\bmutation\b[^`{]*\{\s*([A-Za-z]+)\s*\(/g)].map((m) => m[1])
}

test('Schreibzugriffe auf Shopify: nur die begründete Liste', () => {
  const gefunden: Record<string, string[]> = {}
  for (const pfad of dateien(WURZEL)) {
    const rel = relative(WURZEL, pfad)
    if (OHNE_NETZ.has(rel)) continue
    const felder = [...new Set(mutationen(readFileSync(pfad, 'utf8')))].sort()
    if (felder.length > 0) gefunden[rel] = felder
  }
  const erwartet = Object.fromEntries(Object.entries(ERLAUBT).map(([datei, m]) => [datei, Object.keys(m).sort()]))
  assert.deepEqual(gefunden, erwartet, 'Ein neuer oder entfernter Schreibzugriff auf Shopify — Liste ERLAUBT mit Begründung anpassen')
  for (const m of Object.values(ERLAUBT)) for (const grund of Object.values(m)) assert.ok(grund.length > 20, 'jede Mutation braucht eine Begründung')
})

test('Speichern am Produkt schreibt nichts an den Shop', () => {
  const ausfuehren = readFileSync(join(WURZEL, 'modules/prozesse/registry/produkte-ausfuehren.ts'), 'utf8')
  assert.doesNotMatch(ausfuehren, /enqueue_job\('shopify_product_push'/, 'kein Einreihen der Produkt-Übertragung')
  const push = readFileSync(join(WURZEL, 'modules/integrationen/produkt-push.ts'), 'utf8')
  assert.doesNotMatch(push, /productUpdate\s*\(/, 'productUpdate (Titel, Beschreibung) gibt es nicht mehr')
  const jobs = readFileSync(join(WURZEL, 'modules/integrationen/jobs.ts'), 'utf8')
  assert.doesNotMatch(jobs, /aktualisiereProduktInShopify/)
})

test('Shopify wird nur über GraphQL und die Anmeldung angesprochen — kein REST-Schreibweg daneben', () => {
  for (const pfad of dateien(join(WURZEL, 'modules/integrationen'))) {
    const text = readFileSync(pfad, 'utf8')
    for (const m of text.matchAll(/\/admin\/api\/[^`'"\s]*/g)) {
      assert.match(m[0], /graphql\.json/, `${relative(WURZEL, pfad)}: ${m[0]}`)
    }
  }
})
