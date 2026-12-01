/**
 * Protokoll „wer hat wann was gemacht" (0154, Entscheidungslog 2026-12-01)
 * gegen die echte Datenbank: der Torwächter schreibt Ausführung UND
 * Abweisung mit; die Seite liest gefiltert — Menschen als Standard,
 * Automaten auf Wunsch, Fehler, Zeitraum, Suche — und macht aus Kennungen
 * Namen. Die SQL-Regel für Automaten und istAutomat() müssen dasselbe sagen.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { REGISTRY } from '../../src/modules/prozesse/registry/index.ts'
import type { RegistrierteAktion } from '../../src/modules/prozesse/registry/typen.ts'
import { RechteFehler, aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { befehlsKatalog } from '../../src/modules/befehle.ts'
import { JE_SEITE, istAutomat, protokollFilter, protokollZeile } from '../../src/modules/einstellungen/protokoll.ts'
import {
  belegNamen,
  belegWege,
  idsDerSeite,
  protokollAkteure,
  protokollLesen,
} from '../../src/modules/einstellungen/protokoll-daten.ts'

const DATENBANK = 'erp_protokoll_check'
const SYSTEM = { name: 'Sina System', role: 'admin' as const }
const VERWALTUNG = { name: 'Vera Verwaltung', role: 'verwaltung' as const }
const LAGER = { name: 'Lars Lager', role: 'lager' as const }

const AKTIONEN = Object.fromEntries(
  Object.entries(REGISTRY as unknown as Record<string, RegistrierteAktion>).map(([n, a]) => [n, { label: a.label, modell: a.modell }]),
)

let h: Harness
const ids: Record<string, string> = {}

before(async () => {
  h = await harnessStart(DATENBANK)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

const lesen = (p: Record<string, string> = {}) => protokollLesen(protokollFilter(p))
const aktionsZeilen = async (wo: string) =>
  h.sql<{ kind: string; message: string; actor: string }[]>`
    select kind, message, actor from audit_log where model = 'aktion' and message like ${wo} order by id`

describe('Der Torwächter schreibt mit', () => {
  test('eine ausgeführte Aktion steht mit Akteur und Zusammenfassung im Protokoll', async () => {
    const r = await aktionAusfuehrenGeprueft(
      'einstellungen.benutzer_anlegen',
      { parameter: { benutzername: 'neu.eins', name: 'Neu Eins', password: 'geheim-eins-1', role: 'lager', zusatz_rollen: [] } },
      SYSTEM,
    )
    ids.neu = r.recordId!
    const zeilen = await aktionsZeilen('einstellungen.benutzer_anlegen%')
    assert.equal(zeilen.length, 1)
    assert.equal(zeilen[0].kind, 'state')
    assert.equal(zeilen[0].actor, 'Sina System')
  })

  test('die Abweisung durch die Rolle steht als Fehler im Protokoll — und nichts wurde geändert', async () => {
    await assert.rejects(
      aktionAusfuehrenGeprueft('einstellungen.shopify_modus_setzen', { parameter: { modus: 'schreiben' } }, VERWALTUNG),
      (err: unknown) => err instanceof RechteFehler && /Systemadministrator vorbehalten/.test(err.message),
    )
    await assert.rejects(
      aktionAusfuehrenGeprueft('einstellungen.benutzer_aktiv', { recordId: ids.neu, parameter: { active: false } }, LAGER),
      RechteFehler,
    )
    const system = await aktionsZeilen('einstellungen.shopify_modus_setzen — verweigert:%')
    assert.equal(system.length, 1)
    assert.deepEqual([system[0].kind, system[0].actor], ['error', 'Vera Verwaltung'])
    assert.match(system[0].message, /ist dem Systemadministrator vorbehalten$/)
    // Mit Beleg: die Kennung hängt an — das Protokoll zeigt, WESSEN Konto gemeint war.
    const lager = await aktionsZeilen('einstellungen.benutzer_aktiv — verweigert:%')
    assert.equal(lager.length, 1)
    assert.equal(lager[0].actor, 'Lars Lager')
    assert.ok(lager[0].message.endsWith(` [${ids.neu}]`))
    const [u] = await h.sql<{ active: boolean }[]>`select active from users where id = ${ids.neu}`
    assert.equal(u.active, true)
  })

  test('auch die Abweisung aus der Ausführung selbst bleibt eine Abweisung', async () => {
    await assert.rejects(
      aktionAusfuehrenGeprueft(
        'einstellungen.benutzer_anlegen',
        { parameter: { benutzername: 'hinter.tuer', name: 'Hintertür', password: 'hintertuer-1', role: 'admin', zusatz_rollen: [] } },
        VERWALTUNG,
      ),
      (err: unknown) => err instanceof RechteFehler && /vergibt nur ein Systemadministrator/.test(err.message),
    )
    const zeilen = await aktionsZeilen('einstellungen.benutzer_anlegen — verweigert:%')
    assert.equal(zeilen.length, 1)
    assert.deepEqual([zeilen[0].kind, zeilen[0].actor], ['error', 'Vera Verwaltung'])
  })

  test('ein fachlicher Fehler ist keine Abweisung — er steht nicht im Protokoll', async () => {
    const vorher = (await aktionsZeilen('%')).length
    await assert.rejects(
      aktionAusfuehrenGeprueft(
        'einstellungen.benutzer_anlegen',
        { parameter: { benutzername: 'NEU.EINS', name: 'Doppel', password: 'geheim-123', role: 'lager', zusatz_rollen: [] } },
        SYSTEM,
      ),
      /bereits vergeben/,
    )
    assert.equal((await aktionsZeilen('%')).length, vorher)
  })
})

describe('Das Protokoll lesen', () => {
  before(async () => {
    // Automaten, ein Mensch über die KI, ein Belegverlauf — mit festen Zeiten.
    const [so] = await h.sql<{ id: string }[]>`select id from product_templates limit 1`
    ids.produkt = so?.id ?? ids.neu
    await h.sql`
      insert into audit_log (model, record_id, kind, message, actor, created_at) values
        ('sales_order', gen_random_uuid(), 'state', 'Bestellung aus dem Shop übernommen', 'shopify', '2026-10-05 10:00+02'),
        ('ki', gen_random_uuid(), 'state', 'Frage beantwortet', 'Claude (KRNL)', '2026-10-05 11:00+02'),
        ('aktion', gen_random_uuid(), 'state', ${`lager.zaehlung_erfassen — Zählung: 99 Stück für ${ids.neu}`}, 'Max Muster (über Claude)', '2026-10-05 12:00+02'),
        ('user', ${ids.neu}, 'state', 'Anmeldung (TOTP)', 'Neu Eins', '2026-10-05 23:30+02'),
        ('user', ${ids.neu}, 'state', 'Anmeldung (Passwort)', 'Neu Eins', '2026-10-06 00:30+02'),
        ('product_template', gen_random_uuid(), 'note', '100% geprüft', 'Neu Eins', '2026-10-07 09:00+02'),
        ('system', gen_random_uuid(), 'error', 'Job fehlgeschlagen', null, '2026-10-07 10:00+02'),
        ('aktion', gen_random_uuid(), 'state', 'alt.aktion_entfernt', 'migration 0024', '2026-10-07 11:00+02')`
  })

  test('Standard: Aktionen und Anmeldungen von Menschen — Automaten und Belegverlauf bleiben draußen', async () => {
    const { zeilen, gesamt } = await lesen()
    assert.equal(gesamt, zeilen.length)
    assert.ok(gesamt >= 7)
    assert.ok(zeilen.every((z) => z.model === 'aktion' || z.model === 'user'))
    assert.ok(zeilen.every((z) => !istAutomat(z.actor)), 'kein Automat in der Standardsicht')
    // Wer über die KI handelt, bleibt ein Mensch.
    assert.ok(zeilen.some((z) => z.actor === 'Max Muster (über Claude)'))
    // Das Neueste zuerst.
    const zeiten = zeilen.map((z) => Date.parse(z.created_at))
    assert.deepEqual(zeiten, [...zeiten].sort((a, b) => b - a))
  })

  test('auch Automaten / ein gewählter Automat / Belegverlauf / alles', async () => {
    const mit = await lesen({ automaten: '1' })
    assert.ok(mit.zeilen.some((z) => z.actor === 'migration 0024'))
    // Wer einen Automaten ausdrücklich wählt, sieht ihn — ohne den Haken.
    const shop = await lesen({ wer: 'shopify', art: 'alles' })
    assert.deepEqual(shop.zeilen.map((z) => z.message), ['Bestellung aus dem Shop übernommen'])
    const belege = await lesen({ art: 'belege' })
    assert.deepEqual(belege.zeilen.map((z) => z.message), ['100% geprüft'])
    const alles = await lesen({ art: 'alles', automaten: '1' })
    const [{ n }] = await h.sql<{ n: number }[]>`select count(*)::int as n from audit_log`
    assert.equal(alles.gesamt, n)
  })

  test('Fehler und Verweigertes: die drei Abweisungen, mit Automaten auch der Systemfehler', async () => {
    const fehler = await lesen({ art: 'fehler' })
    assert.equal(fehler.gesamt, 3)
    assert.ok(fehler.zeilen.every((z) => z.kind === 'error' && z.message.includes(' — verweigert: ')))
    assert.deepEqual([...new Set(fehler.zeilen.map((z) => z.actor))].sort(), ['Lars Lager', 'Vera Verwaltung'])
    const mit = await lesen({ art: 'fehler', automaten: '1' })
    assert.equal(mit.gesamt, 4)
    assert.ok(mit.zeilen.some((z) => z.message === 'Job fehlgeschlagen'))
  })

  test('Zeitraum zählt nach Berliner Tagen; die Suche nimmt % wörtlich', async () => {
    // 23:30 und 00:30 Berliner Zeit liegen auf zwei Tagen — in UTC wäre es derselbe.
    const fuenfter = await lesen({ von: '2026-10-05', bis: '2026-10-05', wer: 'Neu Eins' })
    assert.deepEqual(fuenfter.zeilen.map((z) => z.message), ['Anmeldung (TOTP)'])
    const sechster = await lesen({ von: '2026-10-06', bis: '2026-10-06', wer: 'Neu Eins' })
    assert.deepEqual(sechster.zeilen.map((z) => z.message), ['Anmeldung (Passwort)'])
    const prozent = await lesen({ art: 'alles', q: '100%' })
    assert.deepEqual(prozent.zeilen.map((z) => z.message), ['100% geprüft'])
    // Ohne wörtliches % träfe „%" jede Zeile.
    assert.equal((await lesen({ art: 'alles', automaten: '1', q: '%' })).gesamt, 1)
    assert.equal((await lesen({ q: 'totp' })).gesamt, 1, 'Suche ohne Groß/Klein')
  })

  test('Blättern: je Seite 100, die Summe stimmt, nichts doppelt', async () => {
    await h.sql`
      insert into audit_log (model, record_id, kind, message, actor, created_at)
      select 'aktion', gen_random_uuid(), 'state', 'versand.packzettel_drucken — ' || g || ' Packzettel', 'Blätter Test',
             timestamptz '2026-09-01 08:00+02' + g * interval '1 minute'
      from generate_series(1, 230) g`
    const eins = await lesen({ wer: 'Blätter Test' })
    const drei = await lesen({ wer: 'Blätter Test', seite: '3' })
    const vier = await lesen({ wer: 'Blätter Test', seite: '4' })
    assert.deepEqual([eins.gesamt, eins.zeilen.length, drei.zeilen.length, vier.zeilen.length], [230, JE_SEITE, 30, 0])
    assert.equal(eins.zeilen[0].message, 'versand.packzettel_drucken — 230 Packzettel')
    assert.equal(drei.zeilen.at(-1)?.message, 'versand.packzettel_drucken — 1 Packzettel')
    const zwei = await lesen({ wer: 'Blätter Test', seite: '2' })
    const alle = [...eins.zeilen, ...zwei.zeilen, ...drei.zeilen].map((z) => z.id)
    assert.equal(new Set(alle).size, 230)
  })

  test('die Auswahl „Wer": SQL-Regel und istAutomat() sagen dasselbe', async () => {
    await h.sql`
      insert into audit_log (model, record_id, kind, message, actor)
      select 'system', gen_random_uuid(), 'note', 'Probe', a
      from unnest(array['system', 'Shopify', 'cron', 'claude', 'Claude', 'Claude (KRNL)', 'track17', 'kundenformular', 'einkaufspreis',
                        'migration 0031', 'Claudia', 'Claude Müller', 'Systemhaus GmbH', '  ', 'seed', 'demo']) a`
    const akteure = await protokollAkteure()
    assert.ok(akteure.length >= 15)
    for (const a of akteure) assert.equal(a.automat, istAutomat(a.name), `„${a.name}"`)
    // Personen zuerst, dann die Automaten.
    const reihenfolge = akteure.map((a) => a.automat)
    assert.deepEqual(reihenfolge, [...reihenfolge].sort((x, y) => Number(x) - Number(y)))
  })

  test('Kennungen werden zu Namen, die Zeile nennt den Knopf und verlinkt den Beleg', async () => {
    const { zeilen } = await lesen({ wer: 'Max Muster (über Claude)' })
    const namen = await belegNamen(idsDerSeite(zeilen))
    assert.equal(namen.get(ids.neu)?.name, 'Neu Eins')
    const wege = await belegWege()
    assert.equal(wege.sales_order, '/verkauf/:id')
    const zeile = protokollZeile(zeilen[0], AKTIONEN, namen, wege)
    assert.equal(zeile.details, 'Zählung: 99 Stück für Neu Eins')
    assert.equal(zeile.was, AKTIONEN['lager.zaehlung_erfassen']?.label)

    // Die Abweisung mit Beleg: der Name des Kontos, auf das sie zielte.
    const fehler = await lesen({ art: 'fehler', wer: 'Lars Lager' })
    const z = protokollZeile(fehler.zeilen[0], AKTIONEN, await belegNamen(idsDerSeite(fehler.zeilen)), wege)
    assert.equal(z.fehler, true)
    assert.deepEqual(z.beleg, { name: 'Neu Eins', href: '/einstellungen/benutzer' })
    assert.match(z.details ?? '', /^verweigert: /)

    // Anmeldung: Belegart „Benutzerkonto", Beleg das Konto.
    const login = await lesen({ wer: 'Neu Eins', von: '2026-10-05', bis: '2026-10-05' })
    const l = protokollZeile(login.zeilen[0], AKTIONEN, await belegNamen(idsDerSeite(login.zeilen)), wege)
    assert.deepEqual([l.was, l.details, l.beleg?.name], ['Benutzerkonto', 'Anmeldung (TOTP)', 'Neu Eins'])
    assert.deepEqual([...(await belegNamen([])).keys()], [])
  })
})

describe('Systemseiten im Befehlsfeld', () => {
  test('das Protokoll und die übrigen Systemseiten lassen sich nur vom Systemadministrator tippen', () => {
    const pfade = (rolle: 'admin' | 'verwaltung') => new Set(befehlsKatalog(rolle, () => true).seiten.map((s) => s.href))
    const system = pfade('admin')
    const verwaltung = pfade('verwaltung')
    for (const seite of ['/einstellungen/protokoll', '/einstellungen/anbindungen', '/einstellungen/gefahrenzone', '/einstellungen/sicherheit']) {
      assert.equal(system.has(seite), true, `Systemadministrator: ${seite}`)
      assert.equal(verwaltung.has(seite), false, `Administrator ohne System: ${seite}`)
    }
    for (const seite of ['/einstellungen', '/einstellungen/benutzer', '/einstellungen/stammdaten', '/einstellungen/finanzen']) {
      assert.equal(verwaltung.has(seite), true, seite)
    }
  })
})
