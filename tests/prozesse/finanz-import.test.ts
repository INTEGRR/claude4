/**
 * Finanz-Import (Entscheidungslog 2026-11-30): eine geprüfte Zeile wird über
 * den Torwächter übernommen — je Zeilenart, mit der Sperre gegen doppelte
 * Übernahme, dem laufenden Darlehen ohne Registereinträge und der Wirkung in
 * der Prognose.
 */
import './spur.ts'
import test, { after, before, describe } from 'node:test'
import assert from 'node:assert/strict'
import { type Harness, harnessEnde, harnessStart } from './harness.ts'
import { AktionsFehler, RechteFehler, aktionAusfuehrenGeprueft } from '../../src/modules/prozesse/torwaechter.ts'
import { ersteRate } from '../../src/modules/finanzen/import-format.ts'

const DATENBANK = 'erp_finanz_import_check'
const ADMIN = { name: 'import-test', role: 'admin' as const }
let h: Harness

const uebernehmen = (zeile: Record<string, unknown>, nutzer: Parameters<typeof aktionAusfuehrenGeprueft>[2] = ADMIN) =>
  aktionAusfuehrenGeprueft('finanzen.import_zeile_uebernehmen', { parameter: { zeile } }, nutzer)

/** Datum relativ zu heute als JJJJ-MM-TT (die Datenbank ist die Uhr). */
async function tag(versatz: string): Promise<string> {
  const [r] = await h.sql<{ d: string }[]>`select (current_date + ${versatz}::interval)::date::text as d`
  return r.d
}

async function kasse(): Promise<number> {
  const [r] = await h.sql<{ s: number }[]>`select coalesce(sum(saldo), 0)::float as s from finanz_saldo()`
  return Number(r.s)
}

describe('Finanz-Import: Zeile übernehmen', () => {
  before(async () => {
    h = await harnessStart(DATENBANK)
  })
  after(async () => {
    await harnessEnde(h, DATENBANK)
  })

  test('nur Administratoren übernehmen — auch mit Finanz-Befugnis nicht', async () => {
    await assert.rejects(
      uebernehmen(
        { art: 'vertrag', name: 'Miete', betrag: 1380, beginn: '2026-12-01' },
        { name: 'buero', role: 'mitarbeiter', befugnisse: ['finanzen:zugriff'] },
      ),
      RechteFehler,
    )
  })

  test('Vertrag: entsteht wie auf der Einzelseite, ein zweites Mal wird abgewiesen', async () => {
    const r = await uebernehmen({
      art: 'vertrag',
      name: 'Miete Halle',
      kategorie: 'miete',
      betrag: 1380,
      beginn: '2026-12-01',
      kuendigungsfrist_monate: 3,
      notiz: 'Partner: Vermieter',
    })
    assert.match(r.text ?? '', /Vertrag VT\/\d+ angelegt/)
    const [v] = await h.sql<{ nummer: string; betrag: number; intervall: string; zahltag: number; status: string; notiz: string }[]>`
      select nummer, betrag, intervall, zahltag, status, notiz from vertraege where id = ${r.recordId!}`
    assert.equal(Number(v.betrag), 1380)
    assert.equal(v.intervall, 'monatlich')
    assert.equal(v.zahltag, 1)
    assert.equal(v.status, 'aktiv')
    assert.equal(v.notiz, 'Partner: Vermieter')
    const [log] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from audit_log where model = 'vertrag' and record_id = ${r.recordId!}`
    assert.ok(log.n >= 1, 'der Verlauf des Vertrags beginnt mit der Anlage')

    await assert.rejects(
      uebernehmen({ art: 'vertrag', name: 'miete halle', betrag: 1400, beginn: '2026-12-01' }),
      /gibt es schon \(VT\//,
    )
    const [n] = await h.sql<{ n: number }[]>`select count(*)::int as n from vertraege`
    assert.equal(n.n, 1)
  })

  test('Konto: anlegen mit Kontostand, später nur den Stand neu setzen', async () => {
    const heute = await tag('0 days')
    const r = await uebernehmen({ art: 'konto', name: 'Geschäftskonto', saldo: 12500.5, stichtag: heute })
    assert.match(r.text ?? '', /angelegt, Kontostand/)
    assert.equal(await kasse(), 12500.5)

    // Ohne Betrag gibt es nichts zu tun — das fällt auf statt still zu enden.
    await assert.rejects(uebernehmen({ art: 'konto', name: 'geschäftskonto' }), /gibt es schon/)

    await uebernehmen({ art: 'konto', name: 'Geschäftskonto', saldo: 9000, stichtag: heute })
    assert.equal(await kasse(), 9000)
    const [n] = await h.sql<{ n: number }[]>`select count(*)::int as n from bankkonten`
    assert.equal(n.n, 1, 'kein zweites Konto')

    await assert.rejects(
      uebernehmen({ art: 'konto', name: 'Geschäftskonto', saldo: 1, stichtag: await tag('2 days') }),
      /Zukunft/,
    )
    const ohneStand = await uebernehmen({ art: 'konto', name: 'PayPal' })
    assert.match(ohneStand.text ?? '', /Kontostand fehlt noch/)
  })

  test('laufendes Darlehen: alte Raten gelten als bezahlt, das Register bleibt unberührt', async () => {
    const vorher = await kasse()
    const [zVorher] = await h.sql<{ n: number }[]>`select count(*)::int as n from zahlungen`
    const r = await uebernehmen({
      art: 'darlehen',
      name: 'Warendarlehen',
      betrag: 70000,
      zinssatz_pct: 6,
      laufzeit_monate: 28,
      tilgung: 'annuitaet',
      auszahlung_am: await tag('-75 days'),
      zahltag: 1,
      konto: 'Geschäftskonto',
      stand: 'laufend',
      raten_bezahlt_bis: await tag('0 days'),
    })
    assert.match(r.text ?? '', /läuft: \d+ Raten gelten als bezahlt, Restschuld/)

    const [d] = await h.sql<{ status: string; bankkonto: string | null }[]>`
      select d.status, k.name as bankkonto from darlehen d left join bankkonten k on k.id = d.bankkonto_id
      where d.id = ${r.recordId!}`
    assert.equal(d.status, 'laufend')
    assert.equal(d.bankkonto, 'Geschäftskonto')

    const raten = await h.sql<{ nr: number; faellig: string; summe: number; bezahlt: boolean }[]>`
      select nr, faellig_am::text as faellig, (zins + tilgung)::float as summe, bezahlt_am is not null as bezahlt
      from darlehen_raten where darlehen_id = ${r.recordId!} order by nr`
    assert.equal(raten.length, 28)
    const heute = await tag('0 days')
    for (const rate of raten) {
      assert.equal(rate.bezahlt, rate.faellig <= heute, `Rate ${rate.nr} (${rate.faellig})`)
    }
    assert.ok(raten.some((x) => x.bezahlt), 'mindestens eine alte Rate')
    // Die Rechenprobe der Maske ist die Rate des Tilgungsplans.
    assert.equal(Number(raten[0].summe), ersteRate(70000, 6, 28))

    // Weder Auszahlung noch alte Raten stehen im Register — der Kassenstand bleibt.
    const [zNachher] = await h.sql<{ n: number }[]>`select count(*)::int as n from zahlungen`
    assert.equal(zNachher.n, zVorher.n)
    assert.equal(await kasse(), vorher)

    // In der Prognose stehen nur die künftigen Raten, keine Auszahlung als Zufluss.
    const prognose = await h.sql<{ aus_darlehen: number; einzahlungen: number }[]>`
      select aus_darlehen, einzahlungen from finanz_prognose('base', 'monat', 3) order by periode_start`
    assert.equal(Number(prognose[1].aus_darlehen), Number(raten[0].summe))

    await assert.rejects(
      uebernehmen({
        art: 'darlehen', name: 'warendarlehen', betrag: 1, zinssatz_pct: 0, laufzeit_monate: 2,
        auszahlung_am: heute, stand: 'laufend',
      }),
      /gibt es schon \(DA\//,
    )
  })

  test('Darlehen: unstimmige Angaben werden abgewiesen und hinterlassen nichts', async () => {
    const basis = { art: 'darlehen', betrag: 10000, zinssatz_pct: 5, laufzeit_monate: 12 }
    const [vorher] = await h.sql<{ n: number }[]>`select count(*)::int as n from darlehen`

    await assert.rejects(
      uebernehmen({ ...basis, name: 'Geplant, aber alt', auszahlung_am: await tag('-10 days'), stand: 'geplant' }),
      /läuft bereits/,
    )
    await assert.rejects(
      uebernehmen({ ...basis, name: 'Läuft, aber künftig', auszahlung_am: await tag('10 days'), stand: 'laufend' }),
      /geplant/,
    )
    await assert.rejects(
      uebernehmen({ ...basis, name: 'Ohne Konto', auszahlung_am: await tag('10 days'), konto: 'Gibt es nicht' }),
      /Bankkonto „Gibt es nicht" gibt es nicht/,
    )
    // Alle Raten in der Vergangenheit = getilgt: erst NACH der Anlage erkennbar —
    // die Transaktion nimmt die Anlage zurück.
    await assert.rejects(
      uebernehmen({
        ...basis, name: 'Längst getilgt', auszahlung_am: await tag('-500 days'), stand: 'laufend',
        raten_bezahlt_bis: await tag('0 days'),
      }),
      /getilgtes Darlehen/,
    )
    const [nachher] = await h.sql<{ n: number }[]>`select count(*)::int as n from darlehen`
    assert.equal(nachher.n, vorher.n, 'kein halb angelegtes Darlehen')
  })

  test('geplantes Darlehen: die Auszahlung zählt als Zufluss der Prognose', async () => {
    const auszahlung = await tag('40 days')
    const r = await uebernehmen({
      art: 'darlehen', name: 'Zweites Warendarlehen', betrag: 38380, zinssatz_pct: 6, laufzeit_monate: 28,
      tilgung: 'rate', auszahlung_am: auszahlung, stand: 'geplant',
    })
    assert.match(r.text ?? '', /zählt in der Prognose als Zufluss/)
    const [d] = await h.sql<{ status: string }[]>`select status from darlehen where id = ${r.recordId!}`
    assert.equal(d.status, 'geplant')
    const [zufluss] = await h.sql<{ ein: number }[]>`
      select einzahlungen::float as ein from finanz_prognose('base', 'monat', 4)
      where ${auszahlung}::date between periode_start and periode_ende`
    assert.ok(Number(zufluss.ein) >= 38380, `Zufluss im Auszahlungsmonat: ${zufluss.ein}`)
  })

  test('Steuertermin: einmal je Art und Zeitraum', async () => {
    const zeile = {
      art: 'steuer', steuerart: 'gewst', bezeichnung: 'Gewerbesteuer Nachzahlung 2025', betrag: 11000,
      faellig_am: await tag('160 days'), zeitraum_von: '2025-01-01', zeitraum_bis: '2025-12-31',
    }
    const r = await uebernehmen(zeile)
    assert.match(r.text ?? '', /Steuertermin erfasst/)
    await assert.rejects(uebernehmen({ ...zeile, betrag: 12000 }), /gibt es schon einen Termin/)
    await assert.rejects(uebernehmen({ ...zeile, zeitraum_von: '2024-01-01', zeitraum_bis: '2024-12-31', betrag: 0 }), /0 €/)
    const [n] = await h.sql<{ n: number }[]>`select count(*)::int as n from steuerzahlungen where art = 'gewst'`
    assert.equal(n.n, 1)
  })

  test('Planumsatz: jeder Monat des Zeitraums steht von Hand, andere Szenarien bleiben', async () => {
    const [m] = await h.sql<{ von: string; bis: string }[]>`
      select to_char(current_date + interval '1 month', 'YYYY-MM') as von,
             to_char(current_date + interval '12 months', 'YYYY-MM') as bis`
    const r = await uebernehmen({ art: 'plan', szenario: 'base', von: m.von, bis: m.bis, umsatz_netto: 25210.08 })
    assert.match(r.text ?? '', /Planumsatz Basis: 12 Monate/)
    const zeilen = await h.sql<{ szenario: string; n: number; wert: number; quelle: string }[]>`
      select szenario, count(*)::int as n, max(umsatz_netto)::float as wert, min(quelle) as quelle
      from umsatzplan where to_char(monat, 'YYYY-MM') between ${m.von} and ${m.bis}
      group by szenario`
    const base = zeilen.find((z) => z.szenario === 'base')
    assert.deepEqual([base?.n, base?.wert, base?.quelle], [12, 25210.08, 'manuell'])
    assert.equal(zeilen.find((z) => z.szenario === 'worst'), undefined, 'Worst hat seine eigene Zeile')

    // Die Vorschlags-Automatik fasst Handeingaben nicht mehr an.
    await h.sql`select umsatzplan_fuellen('test')`
    const [danach] = await h.sql<{ wert: number }[]>`
      select umsatz_netto::float as wert from umsatzplan where szenario = 'base' and to_char(monat, 'YYYY-MM') = ${m.von}`
    assert.equal(Number(danach.wert), 25210.08)
  })

  test('Stellschraube: eine einzelne wird gesetzt, alles andere bleibt', async () => {
    await h.sql`
      insert into settings (key, value) values ('finanzen', ${h.sql.json({ fees_pct: 3, vertrag_kategorien: ['miete'] })})
      on conflict (key) do update set value = excluded.value`
    const r = await uebernehmen({ art: 'parameter', name: 'wareneinsatz_pct', wert: 56 })
    assert.match(r.text ?? '', /steht jetzt auf 56/)
    const [s] = await h.sql<{ value: Record<string, unknown> }[]>`select value from settings where key = 'finanzen'`
    assert.deepEqual(s.value, { fees_pct: 3, vertrag_kategorien: ['miete'], wareneinsatz_pct: 56 })
    const [wirkt] = await h.sql<{ w: number }[]>`select finanz_einstellung('wareneinsatz_pct', 30)::float as w`
    assert.equal(Number(wirkt.w), 56)

    await assert.rejects(uebernehmen({ art: 'parameter', name: 'wareneinsatz_pct', wert: 156 }), AktionsFehler)
    await assert.rejects(uebernehmen({ art: 'parameter', name: 'vertrag_kategorien', wert: 1 }), AktionsFehler)
  })

  test('jede Übernahme steht im Aktionsprotokoll', async () => {
    const [p] = await h.sql<{ n: number }[]>`
      select count(*)::int as n from audit_log
      where model = 'aktion' and message like 'finanzen.import_zeile_uebernehmen — Import-Zeile übernehmen (%'`
    assert.ok(p.n >= 8, `protokollierte Übernahmen: ${p.n}`)
  })
})
