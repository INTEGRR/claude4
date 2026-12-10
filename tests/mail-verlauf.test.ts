import test, { after, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { closeDb, expectError, withRollback } from './helpers.ts'
import { MAIL_ANLAESSE, anlassLabel, belegPfad, mailText } from '../src/modules/shared/mail-verlauf.ts'

after(closeDb)

const SRC = new URL('../src', import.meta.url).pathname

function quelltexte(ordner: string): { pfad: string; text: string }[] {
  return readdirSync(ordner, { withFileTypes: true }).flatMap((e) => {
    const pfad = join(ordner, e.name)
    if (e.isDirectory()) return quelltexte(pfad)
    return /\.tsx?$/.test(e.name) ? [{ pfad, text: readFileSync(pfad, 'utf8') }] : []
  })
}

describe('Mailverlauf: Text und Katalog', () => {
  test('mailText macht aus dem HTML einer System-Mail lesbaren Text', () => {
    const text = mailText(
      '<p>Hallo Erika &amp; Max,</p><p>deine Nummer ist <strong>VG/00005</strong>.<br>Danke!</p>' +
        '<ul><li>1 × Board</li><li>2 × Kabel</li></ul><p><a href="https://example.com/qr">QR-Code öffnen</a></p>',
    )
    assert.equal(
      text,
      'Hallo Erika & Max,\n\ndeine Nummer ist VG/00005.\nDanke!\n\n• 1 × Board\n• 2 × Kabel\n\nQR-Code öffnen (https://example.com/qr)',
    )
  })

  test('mailText lässt kein Markup übrig — maskierter Nutzertext bleibt Text', () => {
    const text = mailText('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p><script>boese()</script>')
    assert.equal(text, '<script>alert(1)</script>')
    assert.doesNotMatch(text, /boese/)
  })

  test('Anlässe und Belegpfade', () => {
    assert.equal(anlassLabel('anfrage_bestaetigung'), 'Eingangsbestätigung Reparaturanfrage')
    assert.equal(anlassLabel('unbekannt'), 'unbekannt')
    assert.equal(belegPfad('vorgang', 'abc'), '/vorgaenge/abc')
    assert.equal(belegPfad('unbekannt', 'abc'), null)
    assert.equal(belegPfad('vorgang', null), null)
  })

  test('jeder sendMail-Aufruf nennt einen Anlass aus dem Katalog', () => {
    const aufrufer = quelltexte(SRC).filter(
      (q) => /\bsendMail\(\{/.test(q.text) && !q.pfad.endsWith('integrationen/mail.ts'),
    )
    assert.ok(aufrufer.length >= 3, 'die bekannten Aufrufer werden gefunden')
    for (const q of aufrufer) {
      const aufrufe = q.text.match(/\bsendMail\(\{/g)?.length ?? 0
      const anlaesse = [...q.text.matchAll(/anlass: '([a-z_]+)'/g)].map((m) => m[1])
      assert.ok(anlaesse.length >= aufrufe, `${q.pfad}: sendMail ohne bezug/anlass`)
      for (const a of anlaesse) {
        assert.ok(a in MAIL_ANLAESSE, `${q.pfad}: Anlass ${a} fehlt in MAIL_ANLAESSE`)
      }
    }
  })

  test('geschrieben wird der Verlauf nur an der einen Versandstelle', () => {
    const schreiber = quelltexte(SRC)
      .filter((q) => /insert into system_mails/.test(q.text))
      .map((q) => q.pfad.slice(SRC.length + 1))
    assert.deepEqual(schreiber, ['modules/integrationen/mail-verlauf.ts'])
  })
})

describe('Mailverlauf: Tabelle (0163)', () => {
  test('system_mails nimmt nur bekannte Status und Empfänger', async () => {
    await withRollback(async (t) => {
      await t`insert into system_mails (an, betreff, html, anlass, status)
              values ('kunde@example.com', 'Probe', '<p>Hallo</p>', 'anfrage_bestaetigung', 'gesendet')`
      const [m] = await t<{ empfaenger: string; anhaenge: string[] }[]>`
        select empfaenger, anhaenge from system_mails where an = 'kunde@example.com'`
      assert.equal(m.empfaenger, 'kunde')
      assert.deepEqual(m.anhaenge, [])
      await expectError(
        t,
        (sp) => sp`insert into system_mails (an, betreff, status) values ('a@example.com', 'x', 'unterwegs')`,
        /system_mails_status_check/,
      )
      await expectError(
        t,
        (sp) => sp`insert into system_mails (an, betreff, status, empfaenger)
                   values ('a@example.com', 'x', 'gesendet', 'jemand')`,
        /system_mails_empfaenger_check/,
      )
    })
  })

  test('Reparaturanfrage: Fehlerbeschreibung mehrzeilig, Felder in drei Gruppen', async () => {
    await withRollback(async (t) => {
      const felder = await t<{ name: string; typ: string; gruppe: string | null }[]>`
        select name, typ, gruppe from feld_definitionen
        where modell = 'vorgang' and prozess_code = 'reparatur_anfrage'
        order by sequence, name`
      const jeGruppe = (g: string) => felder.filter((f) => f.gruppe === g).map((f) => f.name)
      assert.deepEqual(jeGruppe('Kontakt'), ['kontakt_name', 'email', 'telefon'])
      assert.deepEqual(jeGruppe('Adresse'), ['strasse', 'hausnummer', 'plz', 'ort', 'land'])
      assert.deepEqual(jeGruppe('Anliegen'), ['bestellnummer', 'fehlerbeschreibung'])
      assert.equal(felder.find((f) => f.name === 'fehlerbeschreibung')?.typ, 'mehrzeilig')
      assert.equal(felder.filter((f) => f.gruppe === null).length, 0)
    })
  })
})
