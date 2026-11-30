import { requireArea } from '@/modules/auth'
import { hatRolle } from '@/modules/auth/permissions'
import { sql } from '@/db/client'
import { PageHeader } from '@/components/ui'
import { FINANZ_FELDER } from '@/modules/einstellungen/finanz-parameter'
import type { Bestand } from '@/modules/finanzen/import-abgleich'
import { importZeileUebernehmen } from '../actions'
import { FinanzImport } from './finanz-import'

export const dynamic = 'force-dynamic'

/**
 * Finanz-Import (Entscheidungslog 2026-11-30): Grunddaten aus einer
 * Importdatei — geprüft und übernommen wird Zeile für Zeile. Die Seite lädt
 * nur, was KRNL schon hat, damit jede Zeile zeigt, ob sie neu ist, etwas
 * überschreibt oder längst erledigt ist; gelesen wird die Datei im Browser.
 */
export default async function FinanzImportSeite() {
  const user = await requireArea('finanzen')

  const [konten, vertraege, darlehen, steuern, plan, einstellung] = await Promise.all([
    sql<Bestand['konten']>`
      select k.name, a.saldo, a.stichtag::text as stichtag
      from bankkonten k
      left join lateral (
        select s.saldo, s.stichtag from kontostaende s
        where s.bankkonto_id = k.id order by s.stichtag desc limit 1
      ) a on true`,
    sql<Bestand['vertraege']>`
      select name, nummer, betrag, intervall from vertraege where status <> 'beendet'`,
    sql<Bestand['darlehen']>`select name, nummer, status from darlehen`,
    sql<Bestand['steuern']>`
      select art, zeitraum_von::text as von, zeitraum_bis::text as bis, bezeichnung, betrag
      from steuerzahlungen`,
    sql<Bestand['plan']>`
      select to_char(monat, 'YYYY-MM') as monat, szenario, umsatz_netto, quelle from umsatzplan`,
    sql<{ value: Record<string, unknown> }[]>`select value from settings where key = 'finanzen'`,
  ])

  const gespeichert = einstellung[0]?.value ?? {}
  const parameter: Record<string, number> = {}
  for (const feld of FINANZ_FELDER) {
    const wert = Number(gespeichert[feld.name])
    if (gespeichert[feld.name] !== undefined && gespeichert[feld.name] !== null && !Number.isNaN(wert)) {
      parameter[feld.name] = wert
    }
  }

  const bestand: Bestand = {
    konten: konten.map((k) => ({ name: k.name, saldo: k.saldo === null ? null : Number(k.saldo), stichtag: k.stichtag })),
    vertraege: vertraege.map((v) => ({ ...v, betrag: Number(v.betrag) })),
    darlehen: [...darlehen],
    steuern: steuern.map((s) => ({ ...s, betrag: Number(s.betrag) })),
    plan: plan.map((p) => ({ ...p, umsatz_netto: Number(p.umsatz_netto) })),
    parameter,
  }

  return (
    <>
      <PageHeader
        title="Finanz-Import"
        subtitle="Konten, Verträge, Darlehen, Steuertermine, Planumsatz und Stellschrauben aus einer Importdatei — Zeile für Zeile geprüft"
      />
      <FinanzImport
        bestand={bestand}
        darfUebernehmen={hatRolle(user.rollen, 'admin')}
        uebernehmen={importZeileUebernehmen}
      />
    </>
  )
}
