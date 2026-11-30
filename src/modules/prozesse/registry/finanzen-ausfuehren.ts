import type { Sql, TransactionSql } from 'postgres'
import { sql, tx } from '@/db/client'
import type { AktionsErgebnis, AktionsKontext } from './typen.ts'
import { date, money, qty } from '@/modules/shared/format'

/**
 * Die Anlage-Funktionen nehmen wahlweise eine Transaktion entgegen: der
 * Finanz-Import (finanzen-import-ausfuehren.ts) übernimmt eine Zeile in
 * EINEM Zug und ruft dafür genau diese Funktionen — eine zweite Schreibweise
 * derselben Anlage gäbe es sonst.
 */
type Db = Sql | TransactionSql

/**
 * Ausführung der Finanz-Aktionen — dünne Wrapper um die SQL-Funktionen aus
 * Migration 0058 (zahlung_erfassen, zahlung_stornieren, zahlplan_*): die
 * Fachlogik (Kurs einfrieren, Deckung prüfen, paid-Flip, Anrechnung) lebt in
 * der Datenbank, hier wird nur aufgerufen und verlinkt.
 */

export async function bankkontoAnlegen(
  p: { name: string; iban?: string; waehrung: string },
  _ctx: AktionsKontext,
  db: Db = sql,
): Promise<AktionsErgebnis> {
  const [row] = await db<{ id: string }[]>`
    insert into bankkonten (name, iban, waehrung)
    values (${p.name}, ${p.iban ?? null}, ${p.waehrung})
    returning id`
  return { recordId: row.id, text: `Bankkonto „${p.name}" angelegt.`, link: '/finanzen' }
}

export async function kontostandErfassen(
  p: { bankkonto_id: string; stichtag: string; saldo: number; notiz?: string },
  ctx: AktionsKontext,
  db: Db = sql,
): Promise<AktionsErgebnis> {
  await db`
    insert into kontostaende (bankkonto_id, stichtag, saldo, notiz, erfasst_von)
    values (${p.bankkonto_id}, ${p.stichtag}, ${p.saldo}, ${p.notiz ?? null}, ${ctx.actor})
    on conflict (bankkonto_id, stichtag)
    do update set saldo = excluded.saldo, notiz = excluded.notiz, erfasst_von = excluded.erfasst_von`
  return { text: 'Kontostand erfasst.', link: '/finanzen' }
}

export async function zahlungErfassen(
  p: {
    richtung: 'ein' | 'aus'
    betrag: number
    waehrung: string
    gezahlt_am?: string
    bankkonto_id?: string
    verwendungszweck?: string
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [row] = await sql<{ id: string }[]>`
    select zahlung_erfassen(
      ${p.richtung}, ${p.betrag}, ${p.waehrung},
      ${p.gezahlt_am ?? sql`current_date`}, ${p.bankkonto_id ?? null},
      'manuell', null, ${p.verwendungszweck ?? null}, ${ctx.actor}) as id`
  return { recordId: row.id, text: 'Zahlung erfasst.', link: '/finanzen' }
}

export async function zahlungStornieren(
  p: { zahlung_id: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`select zahlung_stornieren(${p.zahlung_id}, ${ctx.actor})`
  return { text: 'Zahlung storniert.' }
}

export async function rechnungTeilzahlung(
  p: { betrag: number; gezahlt_am?: string; bankkonto_id?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    select zahlung_erfassen(
      'aus', ${p.betrag}, 'EUR',
      ${p.gezahlt_am ?? sql`current_date`}, ${p.bankkonto_id ?? null},
      'vendor_bill', ${ctx.recordId!}, null, ${ctx.actor})`
  const [offen] = await sql<{ offen: number }[]>`
    select vendor_bill_offen(${ctx.recordId!}) as offen`
  return {
    recordId: ctx.recordId,
    text:
      Number(offen.offen) <= 0
        ? 'Zahlung erfasst — die Rechnung ist vollständig bezahlt.'
        : `Zahlung erfasst — noch offen: ${money(offen.offen)}.`,
  }
}

export async function poZahlplanSetzen(
  p: {
    anzahlung_pct: number
    rest_ausloeser: 'verschiffung' | 'ankunft' | 'termin'
    rest_termin?: string
    rest_versatz_tage: number
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  if (p.rest_ausloeser === 'termin' && !p.rest_termin) {
    throw new Error('Für den Auslöser „Termin" bitte ein Datum angeben')
  }
  const bezahlt = await sql<{ n: number }[]>`
    select count(*)::int as n from zahlplan_raten
    where purchase_order_id = ${ctx.recordId!} and bezahlt_am is not null`
  if (bezahlt[0].n > 0) {
    throw new Error(
      'Der Zahlplan enthält bereits bezahlte Raten — bitte einzelne Raten ergänzen statt neu aufzusetzen',
    )
  }
  await sql`delete from zahlplan_raten where purchase_order_id = ${ctx.recordId!}`
  if (p.anzahlung_pct > 0 && p.anzahlung_pct < 100) {
    await sql`
      insert into zahlplan_raten (purchase_order_id, sequence, bezeichnung, anteil_pct, ausloeser)
      values (${ctx.recordId!}, 10, ${`Anzahlung ${p.anzahlung_pct} %`}, ${p.anzahlung_pct}, 'bestellung')`
  }
  const restPct = 100 - Math.min(p.anzahlung_pct, 100)
  const restAnteil = p.anzahlung_pct >= 100 ? 100 : restPct
  await sql`
    insert into zahlplan_raten (purchase_order_id, sequence, bezeichnung, anteil_pct,
                                ausloeser, versatz_tage, termin)
    values (${ctx.recordId!}, 20,
            ${restAnteil >= 100 ? 'Gesamtbetrag' : `Rest ${restAnteil} %`},
            ${restAnteil},
            ${p.anzahlung_pct >= 100 ? 'bestellung' : p.rest_ausloeser},
            ${p.rest_versatz_tage}, ${p.rest_termin ?? null})`
  const [warnung] = await sql<{ w: string | null }[]>`
    select zahlplan_pruefen(${ctx.recordId!}) as w`
  return {
    recordId: ctx.recordId,
    text: warnung.w ?? 'Zahlplan gesetzt.',
  }
}

export async function zahlplanRateHinzufuegen(
  p: {
    bezeichnung: string
    anteil_pct?: number
    betrag?: number
    ausloeser: 'bestellung' | 'verschiffung' | 'ankunft' | 'termin'
    versatz_tage: number
    termin?: string
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  if ((p.anteil_pct == null) === (p.betrag == null)) {
    throw new Error('Bitte entweder einen Anteil in Prozent ODER einen festen Betrag angeben')
  }
  if (p.ausloeser === 'termin' && !p.termin) {
    throw new Error('Für den Auslöser „Termin" bitte ein Datum angeben')
  }
  await sql`
    insert into zahlplan_raten (purchase_order_id, sequence, bezeichnung, anteil_pct, betrag,
                                ausloeser, versatz_tage, termin)
    values (${ctx.recordId!},
            coalesce((select max(sequence) from zahlplan_raten where purchase_order_id = ${ctx.recordId!}), 0) + 10,
            ${p.bezeichnung}, ${p.anteil_pct ?? null}, ${p.betrag ?? null},
            ${p.ausloeser}, ${p.versatz_tage}, ${p.termin ?? null})`
  const [warnung] = await sql<{ w: string | null }[]>`
    select zahlplan_pruefen(${ctx.recordId!}) as w`
  return { recordId: ctx.recordId, text: warnung.w ?? 'Rate ergänzt.' }
}

export async function zahlplanRateEntfernen(
  p: { rate_id: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const rows = await sql`
    delete from zahlplan_raten where id = ${p.rate_id} and bezahlt_am is null returning id`
  if (rows.length === 0) {
    throw new Error('Die Rate existiert nicht oder ist bereits bezahlt')
  }
  return { text: 'Rate entfernt.' }
}

export async function rateZahlen(
  p: { rate_id: string; gezahlt_am?: string; bankkonto_id?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [rate] = await sql<
    { betrag_eur: number; waehrung: string; betrag_roh: number; po: string }[]
  >`
    select zahlplan_betrag(r) as betrag_eur,
           po.currency as waehrung,
           round(coalesce(r.betrag, t.gross * r.anteil_pct / 100), 2) as betrag_roh,
           po.id as po
    from zahlplan_raten r
    join purchase_orders po on po.id = r.purchase_order_id
    cross join lateral purchase_order_total(po.id) t
    where r.id = ${p.rate_id}`
  if (!rate) throw new Error('Unbekannte Zahlplan-Rate')
  await sql`
    select zahlung_erfassen(
      'aus', ${rate.betrag_roh}, ${rate.waehrung},
      ${p.gezahlt_am ?? sql`current_date`}, ${p.bankkonto_id ?? null},
      'po_rate', ${p.rate_id}, null, ${ctx.actor})`
  return { recordId: rate.po, text: 'Rate bezahlt.', link: `/einkauf/${rate.po}` }
}

export async function verschiffungErfassen(
  p: { verschifft_am: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    update purchase_orders set verschifft_am = ${p.verschifft_am} where id = ${ctx.recordId!}`
  return { recordId: ctx.recordId, text: 'Verschiffungstag erfasst.' }
}

// --- Fixkosten-Verträge (0059) ----------------------------------------------

interface VertragsFelder {
  name: string
  kategorie: string
  partner_id?: string
  betrag: number
  waehrung: string
  intervall: 'monatlich' | 'quartalsweise' | 'jaehrlich'
  zahltag: number
  beginn: string
  ende?: string
  laufzeit_monate?: number
  kuendigungsfrist_monate: number
  notiz?: string
}

export async function vertragAnlegen(
  p: VertragsFelder,
  ctx: AktionsKontext,
  db: Db = sql,
): Promise<AktionsErgebnis> {
  const [row] = await db<{ id: string; nummer: string }[]>`
    insert into vertraege (nummer, name, kategorie, partner_id, betrag, waehrung,
                           intervall, zahltag, beginn, ende, laufzeit_monate,
                           kuendigungsfrist_monate, notiz)
    values (next_sequence('vertrag'), ${p.name}, ${p.kategorie}, ${p.partner_id ?? null},
            ${p.betrag}, ${p.waehrung}, ${p.intervall}, ${p.zahltag}, ${p.beginn},
            ${p.ende ?? null}, ${p.laufzeit_monate ?? null},
            ${p.kuendigungsfrist_monate}, ${p.notiz ?? null})
    returning id, nummer`
  await db`select log_event('vertrag', ${row.id}, 'state', 'Vertrag angelegt', ${ctx.actor})`
  return {
    recordId: row.id,
    text: `Vertrag ${row.nummer} angelegt.`,
    link: `/finanzen/vertraege/${row.id}`,
  }
}

export async function vertragAendern(
  p: VertragsFelder,
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    update vertraege set
      name = ${p.name}, kategorie = ${p.kategorie}, partner_id = ${p.partner_id ?? null},
      betrag = ${p.betrag}, waehrung = ${p.waehrung}, intervall = ${p.intervall},
      zahltag = ${p.zahltag}, beginn = ${p.beginn}, ende = ${p.ende ?? null},
      laufzeit_monate = ${p.laufzeit_monate ?? null},
      kuendigungsfrist_monate = ${p.kuendigungsfrist_monate}, notiz = ${p.notiz ?? null}
    where id = ${ctx.recordId!}`
  return { recordId: ctx.recordId, text: 'Vertrag geändert.' }
}

export async function vertragKuendigen(
  p: { zum?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [row] = await sql<{ zum: string }[]>`
    select vertrag_kuendigen(${ctx.recordId!}, ${p.zum ?? null}, ${ctx.actor})::text as zum`
  return { recordId: ctx.recordId, text: `Gekündigt zum ${row.zum.slice(0, 10)}.` }
}

// --- Darlehen + Steuern (0060) ----------------------------------------------

export async function darlehenAnlegen(
  p: {
    name: string
    partner_id?: string
    betrag: number
    zinssatz_pct: number
    art: 'annuitaet' | 'rate' | 'endfaellig'
    auszahlung_am: string
    laufzeit_monate: number
    tilgungsfrei_monate: number
    zahltag: number
    bankkonto_id?: string
    notiz?: string
  },
  ctx: AktionsKontext,
  db: Db = sql,
): Promise<AktionsErgebnis> {
  const [row] = await db<{ id: string; nummer: string }[]>`
    insert into darlehen (nummer, name, partner_id, betrag, zinssatz_pct, art,
                          auszahlung_am, laufzeit_monate, tilgungsfrei_monate,
                          zahltag, bankkonto_id, notiz)
    values (next_sequence('darlehen'), ${p.name}, ${p.partner_id ?? null}, ${p.betrag},
            ${p.zinssatz_pct}, ${p.art}, ${p.auszahlung_am}, ${p.laufzeit_monate},
            ${p.tilgungsfrei_monate}, ${p.zahltag}, ${p.bankkonto_id ?? null}, ${p.notiz ?? null})
    returning id, nummer`
  await db`select darlehen_raten_generieren(${row.id}, ${ctx.actor})`
  return {
    recordId: row.id,
    text: `Darlehen ${row.nummer} angelegt, Tilgungsplan erzeugt.`,
    link: `/finanzen/darlehen/${row.id}`,
  }
}

export async function darlehenAuszahlen(
  p: { darlehen_id: string; datum?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    select darlehen_auszahlen(${p.darlehen_id}, ${p.datum ?? sql`current_date`}, ${ctx.actor})`
  return { recordId: p.darlehen_id, text: 'Darlehen ausgezahlt — läuft.' }
}

export async function darlehenRateZahlen(
  p: { rate_id: string; datum?: string; bankkonto_id?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    select darlehen_rate_zahlen(${p.rate_id}, ${p.datum ?? sql`current_date`},
                                ${p.bankkonto_id ?? null}, ${ctx.actor})`
  return { text: 'Rate bezahlt.' }
}

export async function steuerErfassen(
  p: {
    art: 'ust' | 'gewst' | 'kst' | 'sonstige'
    zeitraum_von: string
    zeitraum_bis: string
    bezeichnung: string
    betrag: number
    faellig_am: string
    notiz?: string
  },
  _ctx: AktionsKontext,
  db: Db = sql,
): Promise<AktionsErgebnis> {
  const [row] = await db<{ id: string }[]>`
    insert into steuerzahlungen (art, zeitraum_von, zeitraum_bis, bezeichnung,
                                 betrag, faellig_am, notiz)
    values (${p.art}, ${p.zeitraum_von}, ${p.zeitraum_bis}, ${p.bezeichnung},
            ${p.betrag}, ${p.faellig_am}, ${p.notiz ?? null})
    returning id`
  return { recordId: row.id, text: 'Steuertermin erfasst.', link: '/finanzen/steuern' }
}

export async function steuerZahlen(
  p: { steuer_id: string; datum?: string; bankkonto_id?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await sql`
    select steuer_zahlen(${p.steuer_id}, ${p.datum ?? sql`current_date`},
                         ${p.bankkonto_id ?? null}, ${ctx.actor})`
  return { text: 'Steuertermin beglichen.' }
}

export async function ustVorschlagUebernehmen(
  p: { monat: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [row] = await sql<{ id: string }[]>`
    select ust_vorschlag_uebernehmen(${p.monat}, ${ctx.actor}) as id`
  return { recordId: row.id, text: 'USt-Vorschlag als Termin übernommen.', link: '/finanzen/steuern' }
}

export async function vertragZahlen(
  p: { gezahlt_am?: string; bankkonto_id?: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [vertrag] = await sql<{ betrag: number; waehrung: string }[]>`
    select betrag, waehrung from vertraege where id = ${ctx.recordId!}`
  if (!vertrag) throw new Error('Unbekannter Vertrag')
  await sql`
    select zahlung_erfassen(
      'aus', ${vertrag.betrag}, ${vertrag.waehrung},
      ${p.gezahlt_am ?? sql`current_date`}, ${p.bankkonto_id ?? null},
      'vertrag', ${ctx.recordId!}, null, ${ctx.actor})`
  return { recordId: ctx.recordId, text: 'Vertragszahlung erfasst.' }
}

export async function planSetzen(
  p: { monat: string; szenario: 'best' | 'base' | 'worst'; umsatz_netto: number },
  ctx: AktionsKontext,
  db: Db = sql,
): Promise<AktionsErgebnis> {
  await db`select plan_setzen(${p.monat}, ${p.szenario}, ${p.umsatz_netto}, ${ctx.actor})`
  return {
    text: `Planumsatz ${p.monat.slice(0, 7)} (${p.szenario}) gesetzt.`,
    link: '/finanzen/plan',
  }
}

export async function planVorschlagUebernehmen(
  _p: Record<string, never>,
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const [row] = await sql<{ n: number }[]>`select umsatzplan_fuellen(${ctx.actor}) as n`
  return {
    text: `Umsatzplan-Vorschläge für ${row.n} Monate aktualisiert.`,
    link: '/finanzen/plan',
  }
}

// --- Einkaufsplanung im Cashflow (0150) -------------------------------------

/** Heute laut Datenbank — Planbestellungen in der Vergangenheit ergeben keinen Sinn. */
async function zahltagPruefen(zahlungAm: string): Promise<void> {
  const [r] = await sql<{ vergangen: boolean }[]>`select ${zahlungAm}::date < current_date as vergangen`
  if (r.vergangen) throw new Error('Der Zahltag liegt in der Vergangenheit — bitte einen Tag ab heute wählen.')
}

export async function planbestellungAnlegen(
  p: {
    bezeichnung?: string
    variant_id?: string
    menge?: number
    preis?: number
    betrag?: number
    zahlung_am: string
    notiz?: string
  },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await zahltagPruefen(p.zahlung_am)
  let bezeichnung = p.bezeichnung?.trim() ?? ''
  let preis = p.preis
  let artikel = ''
  if (p.variant_id) {
    const [a] = await sql<{ name: string; ek: number }[]>`
      select coalesce(pv.sku || ' · ', '') || coalesce(pv.display_name, pt.name) as name,
             pt.standard_cost as ek
      from product_variants pv
      join product_templates pt on pt.id = pv.template_id
      where pv.id = ${p.variant_id}`
    if (!a) throw new Error('Unbekannter Artikel.')
    artikel = a.name
    // Ohne Preisangabe gilt der Einkaufspreis (Standard) des Artikels.
    if (preis === undefined && p.menge !== undefined) preis = Number(a.ek)
    if (!bezeichnung) bezeichnung = p.menge !== undefined ? `${a.name} × ${qty(p.menge)}` : a.name
  }
  const betrag =
    p.betrag ?? (p.menge !== undefined && preis !== undefined ? Math.round(p.menge * preis * 100) / 100 : 0)
  if (!(betrag > 0)) {
    throw new Error(
      `Für „${artikel || bezeichnung}" ist kein Einkaufspreis hinterlegt — den Preis an der Stückliste eintragen ` +
        '(EK-Preise) oder einen Betrag angeben.',
    )
  }
  const [row] = await sql<{ id: string }[]>`
    insert into planbestellungen (bezeichnung, variant_id, menge, preis, betrag, zahlung_am, notiz, erstellt_von)
    values (${bezeichnung}, ${p.variant_id ?? null}, ${p.menge ?? null}, ${preis ?? null}, ${betrag},
            ${p.zahlung_am}, ${p.notiz?.trim() || null}, ${ctx.actor})
    returning id`
  return {
    recordId: row.id,
    text: `Planbestellung „${bezeichnung}" über ${money(betrag)} zum ${date(p.zahlung_am)} eingeplant.`,
    link: '/finanzen',
  }
}

export async function planbestellungVerschieben(
  p: { planbestellung_id: string; zahlung_am: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  await zahltagPruefen(p.zahlung_am)
  const rows = await sql<{ bezeichnung: string }[]>`
    update planbestellungen set zahlung_am = ${p.zahlung_am}
    where id = ${p.planbestellung_id} returning bezeichnung`
  if (rows.length === 0) throw new Error('Die Planbestellung gibt es nicht mehr.')
  return {
    recordId: p.planbestellung_id,
    text: `„${rows[0].bezeichnung}" auf den ${date(p.zahlung_am)} verschoben.`,
  }
}

export async function planbestellungEntfernen(
  p: { planbestellung_id: string },
  _ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const rows = await sql<{ bezeichnung: string }[]>`
    delete from planbestellungen where id = ${p.planbestellung_id} returning bezeichnung`
  if (rows.length === 0) throw new Error('Die Planbestellung gibt es nicht mehr.')
  return { text: `Planbestellung „${rows[0].bezeichnung}" entfernt.` }
}

// --- Umsatzplan je Produkt (0151) -------------------------------------------

/** Artikel, die schon in einem ANDEREN Planprodukt zählen — sonst zählte ihr Ist doppelt. */
async function belegteArtikel(t: TransactionSql, templateIds: string[], ausser: string | null): Promise<void> {
  if (templateIds.length === 0) return
  const fremd = await t<{ artikel: string; planprodukt: string }[]>`
    select pt.name as artikel, p.name as planprodukt
    from planprodukt_artikel pa
    join planprodukte p on p.id = pa.planprodukt_id
    join product_templates pt on pt.id = pa.template_id
    where pa.template_id = any(${templateIds}::uuid[])
      and (${ausser}::uuid is null or pa.planprodukt_id <> ${ausser}::uuid)`
  if (fremd.length > 0) {
    throw new Error(
      `Schon in einem anderen Planprodukt: ${fremd.map((f) => `„${f.artikel}" (${f.planprodukt})`).join(', ')} — ` +
        'ein Artikel zählt nur in einem.',
    )
  }
  const [vorhanden] = await t<{ n: number }[]>`
    select count(*)::int as n from product_templates where id = any(${templateIds}::uuid[])`
  if (vorhanden.n !== new Set(templateIds).size) throw new Error('Ein gewählter Artikel existiert nicht mehr.')
}

async function nameFrei(t: TransactionSql, name: string, ausser: string | null): Promise<void> {
  const [doppelt] = await t<{ id: string }[]>`
    select id from planprodukte
    where lower(name) = lower(${name}) and (${ausser}::uuid is null or id <> ${ausser}::uuid)`
  if (doppelt) throw new Error(`Ein Planprodukt „${name}" gibt es schon.`)
}

export async function planproduktAnlegen(
  p: { name: string; art: 'stueck' | 'pauschal'; preis_netto?: number; template_ids: string[] },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  const templates = [...new Set(p.template_ids)]
  return tx(async (t) => {
    await nameFrei(t, p.name, null)
    await belegteArtikel(t, templates, null)
    const [row] = await t<{ id: string }[]>`
      insert into planprodukte (name, art, preis_netto, sequence)
      values (${p.name}, ${p.art}, ${p.preis_netto ?? 0},
              coalesce((select max(sequence) from planprodukte), 0) + 10)
      returning id`
    for (const id of templates) {
      await t`insert into planprodukt_artikel (planprodukt_id, template_id) values (${row.id}, ${id})`
    }
    // Ohne Preisangabe: der Durchschnitt aus dem Ist der zugehörigen Artikel.
    let preis = p.preis_netto
    if (preis === undefined && p.art === 'stueck') {
      const [ist] = await t<{ preis: number | null }[]>`
        select round(sum(netto) / nullif(sum(stueck), 0), 2) as preis
        from planprodukt_ist(3) where planprodukt_id = ${row.id}`
      if (ist?.preis != null && Number(ist.preis) > 0) {
        preis = Number(ist.preis)
        await t`update planprodukte set preis_netto = ${preis} where id = ${row.id}`
      }
    }
    await t`select log_event('planprodukt', ${row.id}, 'state', 'Planprodukt angelegt', ${ctx.actor})`
    return {
      recordId: row.id,
      text:
        p.art === 'pauschal'
          ? `Planprodukt „${p.name}" angelegt — die Menge ist der Nettobetrag je Monat.`
          : preis !== undefined && preis > 0
            ? `Planprodukt „${p.name}" angelegt, Nettopreis ${money(preis)}${p.preis_netto === undefined ? ' (Schnitt aus dem Ist)' : ''}.`
            : `Planprodukt „${p.name}" angelegt — bitte noch den Nettopreis eintragen.`,
      link: '/finanzen/plan',
    }
  })
}

export async function planproduktAendern(
  p: { planprodukt_id: string; name?: string; preis_netto?: number; template_ids?: string[] },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  return tx(async (t) => {
    const [alt] = await t<{ name: string }[]>`
      select name from planprodukte where id = ${p.planprodukt_id} for update`
    if (!alt) throw new Error('Das Planprodukt gibt es nicht mehr.')
    if (p.name !== undefined) {
      await nameFrei(t, p.name, p.planprodukt_id)
      await t`update planprodukte set name = ${p.name} where id = ${p.planprodukt_id}`
    }
    if (p.preis_netto !== undefined) {
      await t`update planprodukte set preis_netto = ${p.preis_netto} where id = ${p.planprodukt_id}`
    }
    if (p.template_ids !== undefined) {
      const templates = [...new Set(p.template_ids)]
      await belegteArtikel(t, templates, p.planprodukt_id)
      await t`delete from planprodukt_artikel where planprodukt_id = ${p.planprodukt_id}`
      for (const id of templates) {
        await t`insert into planprodukt_artikel (planprodukt_id, template_id) values (${p.planprodukt_id}, ${id})`
      }
    }
    // Ein neuer Preis ändert den Planumsatz aller Monate dieses Produkts.
    await t`select umsatzplan_aus_produkten(${ctx.actor})`
    return { recordId: p.planprodukt_id, text: `Planprodukt „${p.name ?? alt.name}" geändert.` }
  })
}

export async function planproduktEntfernen(
  p: { planprodukt_id: string },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  return tx(async (t) => {
    const rows = await t<{ name: string }[]>`
      delete from planprodukte where id = ${p.planprodukt_id} returning name`
    if (rows.length === 0) throw new Error('Das Planprodukt gibt es nicht mehr.')
    await t`select umsatzplan_aus_produkten(${ctx.actor})`
    return { text: `Planprodukt „${rows[0].name}" entfernt — der Umsatzplan rechnet mit den übrigen.` }
  })
}

export async function planproduktMengenSetzen(
  p: { planprodukt_id: string; von: string; bis: string; worst?: number; base?: number; best?: number },
  ctx: AktionsKontext,
): Promise<AktionsErgebnis> {
  return tx(async (t) => {
    const [produkt] = await t<{ name: string; art: string }[]>`
      select name, art from planprodukte where id = ${p.planprodukt_id}`
    if (!produkt) throw new Error('Das Planprodukt gibt es nicht mehr.')
    const [grenze] = await t<{ vergangen: boolean; monate: number }[]>`
      select ${`${p.von}-01`}::date < date_trunc('month', current_date)::date as vergangen,
             (extract(year from age(${`${p.bis}-01`}::date, ${`${p.von}-01`}::date)) * 12
              + extract(month from age(${`${p.bis}-01`}::date, ${`${p.von}-01`}::date)))::int + 1 as monate`
    if (grenze.vergangen) throw new Error('Geplant wird ab dem laufenden Monat — vergangene Monate sind Ist.')
    if (grenze.monate > 36) throw new Error('Höchstens 36 Monate auf einmal.')
    for (const szenario of ['worst', 'base', 'best'] as const) {
      const menge = p[szenario]
      if (menge === undefined) continue
      await t`
        insert into planprodukt_mengen (planprodukt_id, monat, szenario, menge)
        select ${p.planprodukt_id}, gs::date, ${szenario}, ${menge}
        from generate_series(${`${p.von}-01`}::date, ${`${p.bis}-01`}::date, interval '1 month') gs
        on conflict (planprodukt_id, monat, szenario) do update set menge = excluded.menge`
    }
    await t`select umsatzplan_aus_produkten(${ctx.actor})`
    return {
      recordId: p.planprodukt_id,
      text: `„${produkt.name}": Planmengen für ${grenze.monate === 1 ? 'einen Monat' : `${grenze.monate} Monate`} gesetzt.`,
    }
  })
}
