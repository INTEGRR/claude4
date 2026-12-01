/**
 * Mehrere Rollen je Benutzer und Anmeldung ohne E-Mail (Migration 0096)
 * gegen die echte Datenbank: Konto mit Benutzername statt E-Mail anlegen,
 * Kennungen eindeutig über beide Felder (ohne Groß/Klein), Hauptrolle plus
 * Zusatzrollen setzen, und der Torwächter rechnet mit der Vereinigung der
 * Rollen — Lager allein darf keinen Fertigungsauftrag anlegen, Lager +
 * Fertigung schon.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { RechteFehler, aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'

const DATENBANK = 'erp_rollen_benutzer_check'
const ADMIN = { name: 'rollen-admin', role: 'admin' as const }

let h: Harness
const ids: Record<string, string> = {}

before(async () => {
  h = await harnessStart(DATENBANK)
})

after(async () => {
  await harnessEnde(h, DATENBANK)
})

describe('Mehrere Rollen, Benutzername statt E-Mail', () => {
  test('Konto ohne E-Mail mit Benutzername und Zusatzrolle anlegen', async () => {
    const r = await aktionAusfuehrenGeprueft(
      'einstellungen.benutzer_anlegen',
      {
        parameter: {
          benutzername: 'Max.M',
          name: 'Max Muster',
          password: 'lager-geheim-1',
          role: 'lager',
          zusatz_rollen: ['fertigung', 'lager'],
        },
      },
      ADMIN,
    )
    ids.max = r.recordId!
    const [u] = await h.sql<{ email: string | null; benutzername: string; role: string; zusatz_rollen: string[] }[]>`
      select email, benutzername, role::text, zusatz_rollen::text[] as zusatz_rollen from users where id = ${ids.max}`
    assert.deepEqual(u, { email: null, benutzername: 'max.m', role: 'lager', zusatz_rollen: ['fertigung'] })
  })

  test('Kennungen sind über E-Mail und Benutzername eindeutig; ohne beides geht es nicht', async () => {
    await assert.rejects(
      aktionAusfuehrenGeprueft(
        'einstellungen.benutzer_anlegen',
        { parameter: { benutzername: 'MAX.M', name: 'Doppel', password: 'geheim-123', role: 'lager' } },
        ADMIN,
      ),
      /bereits vergeben/,
    )
    await assert.rejects(
      aktionAusfuehrenGeprueft(
        'einstellungen.benutzer_anlegen',
        { parameter: { name: 'Niemand', password: 'geheim-123', role: 'lager' } },
        ADMIN,
      ),
      /E-Mail oder Benutzername/,
    )
    await assert.rejects(
      aktionAusfuehrenGeprueft(
        'einstellungen.benutzer_anlegen',
        { parameter: { benutzername: 'max m', name: 'Leer', password: 'geheim-123', role: 'lager' } },
        ADMIN,
      ),
      /Benutzername: 2–40 Zeichen/,
    )
  })

  test('Rollen ändern: Zusatzrollen setzen und entfernen; Administrator ohne Zusatzrollen', async () => {
    await aktionAusfuehrenGeprueft(
      'einstellungen.benutzer_rolle',
      { recordId: ids.max, parameter: { role: 'fertigung', zusatz_rollen: ['lager', 'mitarbeiter'] } },
      ADMIN,
    )
    let [u] = await h.sql<{ role: string; zusatz_rollen: string[] }[]>`
      select role::text, zusatz_rollen::text[] as zusatz_rollen from users where id = ${ids.max}`
    assert.deepEqual(u, { role: 'fertigung', zusatz_rollen: ['lager', 'mitarbeiter'] })

    // Nur die Hauptrolle ändern: Zusatzrollen bleiben, die neue Hauptrolle fällt aus ihnen heraus.
    await aktionAusfuehrenGeprueft('einstellungen.benutzer_rolle', { recordId: ids.max, parameter: { role: 'lager' } }, ADMIN)
    ;[u] = await h.sql<{ role: string; zusatz_rollen: string[] }[]>`
      select role::text, zusatz_rollen::text[] as zusatz_rollen from users where id = ${ids.max}`
    assert.deepEqual(u, { role: 'lager', zusatz_rollen: ['mitarbeiter'] })

    await aktionAusfuehrenGeprueft(
      'einstellungen.benutzer_rolle',
      { recordId: ids.max, parameter: { role: 'lager', zusatz_rollen: ['fertigung'] } },
      ADMIN,
    )
  })

  test('Torwächter: Lager allein darf nicht fertigen, Lager + Fertigung schon', async () => {
    const [v] = await h.sql<{ id: string }[]>`select id from product_variants limit 1`
    const aufruf = { parameter: { variant_id: v?.id ?? 'gibt-es-nicht', qty: 1 } }
    await assert.rejects(
      aktionAusfuehrenGeprueft('fertigung.auftrag_anlegen', aufruf, { name: 'max.m', role: 'lager' }),
      (err: unknown) => err instanceof RechteFehler,
    )
    // Mit beiden Rollen besteht die Rechteprüfung; was danach fachlich passiert
    // (Stückliste vorhanden oder nicht), ist kein Rechtefehler mehr.
    try {
      await aktionAusfuehrenGeprueft('fertigung.auftrag_anlegen', aufruf, {
        name: 'max.m',
        role: 'lager',
        rollen: ['lager', 'fertigung'],
      })
    } catch (err) {
      assert.ok(!(err instanceof RechteFehler), `unerwarteter Rechtefehler: ${String(err)}`)
    }
  })
  test('Konto löschen: Zuständigkeiten leer, Verlauf bleibt; nie sich selbst, nie den letzten Admin', async () => {
    const angelegt = await aktionAusfuehrenGeprueft(
      'einstellungen.benutzer_anlegen',
      { parameter: { email: 'seed@example.com', name: 'Seed', password: 'geheim-1234', role: 'mitarbeiter' } },
      ADMIN,
    )
    const id = angelegt.recordId!
    const [kunde] = await h.sql<{ id: string }[]>`
      insert into partners (name, is_customer, user_id) values ('Löschtest Kunde', true, ${id}) returning id`
    await h.sql`insert into sessions (token, user_id, expires_at) values (${'loeschtest-' + id}, ${id}, now() + interval '1 day')`

    await assert.rejects(
      aktionAusfuehrenGeprueft('einstellungen.benutzer_loeschen', { recordId: id }, { ...ADMIN, id }),
      /eigene Konto/,
    )
    const r = await aktionAusfuehrenGeprueft('einstellungen.benutzer_loeschen', { recordId: id }, ADMIN)
    assert.match(r.text ?? '', /seed@example\.com gelöscht/)
    const [{ n }] = await h.sql<{ n: number }[]>`select count(*)::int as n from users where id = ${id}`
    assert.equal(n, 0)
    const [{ s: sitzungen }] = await h.sql<{ s: number }[]>`select count(*)::int as s from sessions where user_id = ${id}`
    assert.equal(sitzungen, 0, 'Sitzungen sind weg')
    const [partner] = await h.sql<{ user_id: string | null }[]>`select user_id from partners where id = ${kunde.id}`
    assert.equal(partner.user_id, null, 'Zuständigkeit geleert, der Kunde bleibt')
    const [spur] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from audit_log where record_id = ${id} and message like 'Benutzer gelöscht%'`
    assert.equal(spur.n, 1, 'der Verlauf behält den Namen')

    // Der letzte aktive Administrator bleibt.
    const admins = await h.sql<{ id: string }[]>`select id from users where role = 'admin' and active`
    if (admins.length === 1) {
      await assert.rejects(
        aktionAusfuehrenGeprueft('einstellungen.benutzer_loeschen', { recordId: admins[0].id }, ADMIN),
        /letzte aktive Administrator/,
      )
    }
  })
})

/**
 * Zwei Administratoren (Migration 0153, Entscheidungslog 2026-12-01): der
 * Administrator ohne System verwaltet Benutzer — aber keine
 * Systemadministratoren, und er vergibt deren Rolle nicht.
 */
describe('Administrator ohne System', () => {
  const VERWALTUNG = { name: 'rollen-verwaltung', role: 'verwaltung' as const }
  const als = (nutzer: Parameters<typeof aktionAusfuehrenGeprueft>[2]) =>
    (name: string, recordId: string | undefined, parameter: Record<string, unknown> = {}) =>
      aktionAusfuehrenGeprueft(name, { recordId, parameter }, nutzer)
  const system = als(ADMIN)
  const verwaltung = als(VERWALTUNG)
  const rolle = async (id: string) =>
    (await h.sql<{ r: string }[]>`select role::text as r from users where id = ${id}`)[0].r

  test('die Rolle lässt sich vergeben; Zusatzrollen entfallen wie beim Systemadministrator', async () => {
    const r = await system('einstellungen.benutzer_anlegen', undefined, {
      benutzername: 'vera.v', name: 'Vera Verwaltung', password: 'verwaltung-geheim-1', role: 'verwaltung', zusatz_rollen: ['lager'],
    })
    ids.vera = r.recordId!
    const [u] = await h.sql<{ role: string; zusatz_rollen: string[] }[]>`
      select role::text, zusatz_rollen::text[] as zusatz_rollen from users where id = ${ids.vera}`
    assert.deepEqual({ ...u }, { role: 'verwaltung', zusatz_rollen: [] })
    // Als Zusatzrolle gibt es sie nicht — weder über die Aktion noch an der Datenbank vorbei.
    await assert.rejects(system('einstellungen.benutzer_rolle', ids.max, { role: 'lager', zusatz_rollen: ['verwaltung'] }))
    await assert.rejects(
      h.sql`update users set zusatz_rollen = array['verwaltung']::user_role[] where id = ${ids.max}`,
      /users_zusatz_rollen_ohne_verwaltung/,
    )
    const sys = await system('einstellungen.benutzer_anlegen', undefined, {
      benutzername: 'sys.zwei', name: 'Zweiter Systemadmin', password: 'system-geheim-1', role: 'admin', zusatz_rollen: [],
    })
    ids.sys = sys.recordId!
  })

  test('er verwaltet Benutzer — legt an, ändert Rollen, auch zum Administrator ohne System', async () => {
    const r = await verwaltung('einstellungen.benutzer_anlegen', undefined, {
      benutzername: 'neu.buero', name: 'Neu im Büro', password: 'buero-geheim-1', role: 'mitarbeiter', zusatz_rollen: [],
    })
    ids.neu = r.recordId!
    await verwaltung('einstellungen.benutzer_rolle', ids.neu, { role: 'verwaltung' })
    assert.equal(await rolle(ids.neu), 'verwaltung')
    await verwaltung('einstellungen.benutzer_rolle', ids.neu, { role: 'lager', zusatz_rollen: ['fertigung'] })
    await verwaltung('einstellungen.benutzer_befugnisse', ids.neu, { befugnisse: ['einkauf:freigabe'] })
    await verwaltung('einstellungen.benutzer_passwort', ids.neu, { password: 'buero-geheim-2' })
    await verwaltung('einstellungen.benutzer_aktiv', ids.neu, { active: false })
    const [u] = await h.sql<{ role: string; active: boolean }[]>`select role::text, active from users where id = ${ids.neu}`
    assert.deepEqual({ ...u }, { role: 'lager', active: false })
  })

  test('die Rolle Systemadministrator vergibt er nicht — auch nicht an sich selbst', async () => {
    await assert.rejects(
      verwaltung('einstellungen.benutzer_anlegen', undefined, {
        benutzername: 'hinter.tuer', name: 'Hintertür', password: 'hintertuer-1', role: 'admin', zusatz_rollen: [],
      }),
      /Systemadministrator vergibt nur ein Systemadministrator/,
    )
    await assert.rejects(verwaltung('einstellungen.benutzer_rolle', ids.neu, { role: 'admin' }), /vergibt nur ein Systemadministrator/)
    await assert.rejects(
      aktionAusfuehrenGeprueft('einstellungen.benutzer_rolle', { recordId: ids.vera, parameter: { role: 'admin' } }, { ...VERWALTUNG, id: ids.vera }),
      /vergibt nur ein Systemadministrator/,
    )
    assert.equal(await rolle(ids.vera), 'verwaltung')
    const [n] = await h.sql<{ n: number }[]>`select count(*)::int as n from users where benutzername = 'hinter.tuer'`
    assert.equal(n.n, 0)
  })

  test('das Konto eines Systemadministrators ändert er nicht', async () => {
    const muster = /Konto eines Systemadministrators ändert nur ein Systemadministrator/
    await assert.rejects(verwaltung('einstellungen.benutzer_rolle', ids.sys, { role: 'lager' }), muster)
    await assert.rejects(verwaltung('einstellungen.benutzer_passwort', ids.sys, { password: 'uebernahme-1' }), muster)
    await assert.rejects(verwaltung('einstellungen.benutzer_zweifaktor_zuruecksetzen', ids.sys), muster)
    await assert.rejects(verwaltung('einstellungen.benutzer_aktiv', ids.sys, { active: false }), muster)
    await assert.rejects(verwaltung('einstellungen.benutzer_befugnisse', ids.sys, { befugnisse: [] }), muster)
    await assert.rejects(verwaltung('einstellungen.benutzer_loeschen', ids.sys), muster)
    const [u] = await h.sql<{ role: string; active: boolean }[]>`select role::text, active from users where id = ${ids.sys}`
    assert.deepEqual({ ...u }, { role: 'admin', active: true })
    // Der Systemadministrator selbst kann es — nur den letzten Systemadministrator stuft auch er nicht herab.
    await system('einstellungen.benutzer_passwort', ids.sys, { password: 'system-geheim-2' })
    await assert.rejects(system('einstellungen.benutzer_rolle', ids.sys, { role: 'verwaltung' }), /letzte aktive Administrator/)
    assert.equal(await rolle(ids.sys), 'admin')
  })

  test('Integrationen und Systemaktionen sind zu, Finanzen sind offen', async () => {
    for (const name of ['einstellungen.dienste_pruefen', 'einstellungen.telegram_test', 'integrationen.versand_abgleichen']) {
      await assert.rejects(verwaltung(name, undefined, {}), RechteFehler, name)
    }
    await assert.rejects(
      verwaltung('integrationen.webhooks_registrieren', undefined, { url: 'https://erp.example.com' }),
      (e: unknown) => e instanceof RechteFehler && /dem Systemadministrator vorbehalten/.test(e.message),
    )
    const r = await verwaltung('finanzen.planprodukt_anlegen', undefined, { name: 'Rollentest pauschal', art: 'pauschal' })
    assert.ok(r.recordId, 'Finanzen ohne eigene Befugnis')
  })
})
