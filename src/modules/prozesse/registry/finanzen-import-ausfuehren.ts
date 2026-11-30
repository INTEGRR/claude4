import type { TransactionSql } from 'postgres'
import { tx } from '@/db/client'
import { date, money } from '@/modules/shared/format'
import { FINANZ_FELDER } from '../../einstellungen/finanz-parameter.ts'
import {
  type DarlehenZeile,
  type ImportZeile,
  type KontoZeile,
  type ParameterZeile,
  type PlanZeile,
  type SteuerZeile,
  type VertragZeile,
  planMonate,
} from '../../finanzen/import-format.ts'
import {
  bankkontoAnlegen,
  darlehenAnlegen,
  kontostandErfassen,
  planSetzen,
  steuerErfassen,
  vertragAnlegen,
} from './finanzen-ausfuehren.ts'
import type { AktionsErgebnis, AktionsKontext } from './typen.ts'

/**
 * Finanz-Import (Entscheidungslog 2026-11-30): EINE geprüfte Zeile wird in
 * einem Zug übernommen. Angelegt wird über dieselben Funktionen wie auf den
 * Einzelseiten (Vertrag anlegen, Darlehen anlegen, Steuertermin erfassen …)
 * — der Import ist ein zweiter Eingang, keine zweite Logik.
 *
 * Doppelte Übernahme ist ausgeschlossen: Verträge und Darlehen gibt es je
 * Name nur einmal, Steuertermine je Art und Zeitraum; Konto, Planumsatz und
 * Stellschrauben überschreiben sich selbst.
 */
export async function importZeileUebernehmen(
  p: { zeile: ImportZeile },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const zeile = p.zeile
  return tx(async (t) => {
    switch (zeile.art) {
      case 'konto':
        return konto(zeile, ctx, t)
      case 'vertrag':
        return vertrag(zeile, ctx, t)
      case 'darlehen':
        return darlehen(zeile, ctx, t)
      case 'steuer':
        return steuer(zeile, ctx, t)
      case 'plan':
        return plan(zeile, ctx, t)
      case 'parameter':
        return parameter(zeile, t)
    }
  })
}

async function heute(t: TransactionSql): Promise<string> {
  const [row] = await t<{ heute: string }[]>`select current_date::text as heute`
  return row.heute
}

async function konto(z: KontoZeile, ctx: AktionsKontext, t: TransactionSql): Promise<AktionsErgebnis> {
  const name = z.name.trim()
  const [vorhanden] = await t<{ id: string; aktiv: boolean }[]>`
    select id, aktiv from bankkonten where lower(name) = lower(${name})`
  if (vorhanden && z.saldo === undefined) {
    throw new Error(`Das Konto „${name}" gibt es schon — für den Kontostand bitte Betrag und Stichtag eintragen.`)
  }
  if (vorhanden && !vorhanden.aktiv) {
    throw new Error(`Das Konto „${name}" ist stillgelegt — bitte einen anderen Namen wählen.`)
  }
  let id = vorhanden?.id
  if (!id) {
    const neu = await bankkontoAnlegen({ name, iban: z.iban?.trim() || undefined, waehrung: 'EUR' }, ctx, t)
    id = neu.recordId!
  }
  if (z.saldo === undefined) {
    return { recordId: id, text: `Konto „${name}" angelegt — der Kontostand fehlt noch.`, link: '/finanzen' }
  }
  const tag = await heute(t)
  const stichtag = z.stichtag ?? tag
  if (stichtag > tag) throw new Error('Der Stichtag des Kontostands liegt in der Zukunft.')
  await kontostandErfassen(
    { bankkonto_id: id, stichtag, saldo: z.saldo, notiz: 'aus dem Finanz-Import' },
    ctx,
    t,
  )
  return {
    recordId: id,
    text: `${vorhanden ? 'Kontostand' : `Konto „${name}" angelegt, Kontostand`} ${money(z.saldo)} zum ${date(stichtag)} erfasst.`,
    link: '/finanzen',
  }
}

async function vertrag(z: VertragZeile, ctx: AktionsKontext, t: TransactionSql): Promise<AktionsErgebnis> {
  const name = z.name.trim()
  const [doppelt] = await t<{ nummer: string }[]>`
    select nummer from vertraege where lower(name) = lower(${name}) and status <> 'beendet' limit 1`
  if (doppelt) {
    throw new Error(`Den Vertrag „${name}" gibt es schon (${doppelt.nummer}) — Zeile auslassen oder umbenennen.`)
  }
  if (z.ende && z.ende < z.beginn) throw new Error('Das Ende liegt vor dem Beginn.')
  return vertragAnlegen(
    {
      name,
      kategorie: z.kategorie.trim() || 'sonstiges',
      betrag: z.betrag,
      waehrung: 'EUR',
      intervall: z.intervall,
      zahltag: z.zahltag,
      beginn: z.beginn,
      ende: z.ende,
      laufzeit_monate: z.laufzeit_monate,
      kuendigungsfrist_monate: z.kuendigungsfrist_monate,
      notiz: z.notiz?.trim() || undefined,
    },
    ctx,
    t,
  )
}

async function darlehen(z: DarlehenZeile, ctx: AktionsKontext, t: TransactionSql): Promise<AktionsErgebnis> {
  const name = z.name.trim()
  const [doppelt] = await t<{ nummer: string }[]>`
    select nummer from darlehen where lower(name) = lower(${name}) limit 1`
  if (doppelt) {
    throw new Error(`Das Darlehen „${name}" gibt es schon (${doppelt.nummer}) — Zeile auslassen oder umbenennen.`)
  }
  let kontoId: string | undefined
  if (z.konto?.trim()) {
    const [k] = await t<{ id: string }[]>`
      select id from bankkonten where lower(name) = lower(${z.konto.trim()})`
    if (!k) {
      throw new Error(
        `Das Bankkonto „${z.konto.trim()}" gibt es nicht — erst die Konto-Zeile übernehmen oder das Feld leeren.`,
      )
    }
    kontoId = k.id
  }
  const tag = await heute(t)
  if (z.stand === 'geplant' && z.auszahlung_am < tag) {
    throw new Error(
      'Ein geplantes Darlehen braucht ein Auszahlungsdatum ab heute — läuft es schon, bitte „läuft bereits" wählen.',
    )
  }
  if (z.stand === 'laufend' && z.auszahlung_am > tag) {
    throw new Error('Ein laufendes Darlehen kann nicht erst in der Zukunft ausgezahlt werden — bitte „geplant" wählen.')
  }
  if (z.stand === 'laufend' && z.raten_bezahlt_bis && z.raten_bezahlt_bis > tag) {
    throw new Error('„Raten bezahlt bis" liegt in der Zukunft.')
  }

  const angelegt = await darlehenAnlegen(
    {
      name,
      betrag: z.betrag,
      zinssatz_pct: z.zinssatz_pct,
      art: z.tilgung,
      auszahlung_am: z.auszahlung_am,
      laufzeit_monate: z.laufzeit_monate,
      tilgungsfrei_monate: z.tilgungsfrei_monate,
      zahltag: z.zahltag,
      bankkonto_id: kontoId,
      notiz: z.notiz?.trim() || undefined,
    },
    ctx,
    t,
  )
  const id = angelegt.recordId!
  if (z.stand === 'geplant') {
    return {
      ...angelegt,
      text: `${angelegt.text} Die Auszahlung am ${date(z.auszahlung_am)} zählt in der Prognose als Zufluss.`,
    }
  }

  // Laufendes Darlehen: Auszahlung und bisherige Raten liegen VOR der
  // Übernahme. Sie kämen als Zahlungen ohne Kontostands-Anker in den
  // Kassenstand (finanz_saldo) und würden ihn verfälschen — deshalb gelten
  // die alten Raten nur als bezahlt, ohne Eintrag im Zahlungsregister.
  const bezahlt = z.raten_bezahlt_bis
    ? await t<{ nr: number }[]>`
        update darlehen_raten set bezahlt_am = faellig_am
        where darlehen_id = ${id} and faellig_am <= ${z.raten_bezahlt_bis}
        returning nr`
    : []
  const [stand] = await t<{ offen: number; naechste: string | null; rest: number }[]>`
    select count(*) filter (where r.bezahlt_am is null)::int as offen,
           min(r.faellig_am) filter (where r.bezahlt_am is null)::text as naechste,
           coalesce((select x.restschuld from darlehen_raten x
                     where x.darlehen_id = ${id} and x.bezahlt_am is not null
                     order by x.nr desc limit 1),
                    (select d.betrag from darlehen d where d.id = ${id}))::float as rest
    from darlehen_raten r where r.darlehen_id = ${id}`
  if (stand.offen === 0) {
    throw new Error('Damit wären alle Raten bezahlt — ein getilgtes Darlehen gehört nicht in die Prognose.')
  }
  await t`update darlehen set status = 'laufend' where id = ${id}`
  await t`select log_event('darlehen', ${id}, 'state',
    ${`Als laufendes Darlehen übernommen — die Auszahlung und ${bezahlt.length} Raten liegen vor der Übernahme und stehen nicht im Zahlungsregister`},
    ${ctx.actor})`
  return {
    recordId: id,
    link: angelegt.link,
    text:
      `Darlehen „${name}" läuft: ${bezahlt.length} Raten gelten als bezahlt, Restschuld ${money(stand.rest)}, ` +
      `nächste Rate am ${stand.naechste ? date(stand.naechste) : '—'}.`,
  }
}

async function steuer(z: SteuerZeile, ctx: AktionsKontext, t: TransactionSql): Promise<AktionsErgebnis> {
  if (z.betrag === 0) throw new Error('Ein Steuertermin über 0 € ändert nichts — bitte den Betrag eintragen.')
  const [doppelt] = await t<{ bezeichnung: string }[]>`
    select bezeichnung from steuerzahlungen
    where art = ${z.steuerart} and zeitraum_von = ${z.zeitraum_von} and zeitraum_bis = ${z.zeitraum_bis}`
  if (doppelt) {
    throw new Error(
      `Für diese Steuerart und diesen Zeitraum gibt es schon einen Termin („${doppelt.bezeichnung}") — ` +
        'unter Steuern ändern oder die Zeile auslassen.',
    )
  }
  return steuerErfassen(
    {
      art: z.steuerart,
      zeitraum_von: z.zeitraum_von,
      zeitraum_bis: z.zeitraum_bis,
      bezeichnung: z.bezeichnung.trim(),
      betrag: z.betrag,
      faellig_am: z.faellig_am,
      notiz: z.notiz?.trim() || undefined,
    },
    ctx,
    t,
  )
}

const SZENARIO: Record<PlanZeile['szenario'], string> = { base: 'Basis', best: 'Best', worst: 'Worst' }

async function plan(z: PlanZeile, ctx: AktionsKontext, t: TransactionSql): Promise<AktionsErgebnis> {
  const monate = planMonate(z.von, z.bis)
  for (const monat of monate) {
    await planSetzen({ monat: `${monat}-01`, szenario: z.szenario, umsatz_netto: z.umsatz_netto }, ctx, t)
  }
  return {
    text: `Planumsatz ${SZENARIO[z.szenario]}: ${monate.length} Monate auf ${money(z.umsatz_netto)} netto gesetzt.`,
    link: '/finanzen/plan',
  }
}

async function parameter(z: ParameterZeile, t: TransactionSql): Promise<AktionsErgebnis> {
  const feld = FINANZ_FELDER.find((f) => f.name === z.name)
  if (!feld) throw new Error('Unbekannte Stellschraube')
  await t`
    insert into settings (key, value) values ('finanzen', ${t.json({ [z.name]: z.wert } as never)})
    on conflict (key) do update set value = settings.value || excluded.value`
  return {
    text: `„${feld.label}" steht jetzt auf ${String(z.wert).replace('.', ',')} — die Prognose rechnet ab sofort damit.`,
    link: '/einstellungen/finanzen',
  }
}
