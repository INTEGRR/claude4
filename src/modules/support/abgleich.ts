import 'server-only'
import { sql, tx } from '@/db/client'
import { logTransaction } from '@/modules/integrationen/transaktionen'
import { beitraege, postfaecher, unterhaltungenSeite } from './helpscout.ts'
import { type HsUnterhaltung, type SupportStand, nachrichtAus, ticketAus } from './logik.ts'

/**
 * Abgleich der Support-Tickets mit Help Scout (0162) — NUR LESEND.
 *
 * Laufend: alle fünf Minuten über /api/cron?task=support. Der Stand
 * (settings['support_helpscout'].stand) ist der Zeitpunkt, bis zu dem alles
 * Geänderte übernommen ist; gelesen wird ab zwei Minuten davor, älteste
 * Änderung zuerst. Reicht das Zeitbudget nicht, merkt sich der Lauf seine
 * Seite und der nächste macht dort weiter — der Stand rückt erst vor, wenn
 * ein Durchgang ganz durch ist. Doppelt einlesen schadet nie: Tickets sind
 * über die Unterhaltungs-ID, Nachrichten über die Beitrags-ID eindeutig.
 *
 * Historie: einmalig als Job-Kette `support_historie` (Muster
 * shopify_order_backfill), Seite für Seite in der Reihenfolge der
 * Entstehung. Der erste Lauf stößt sie selbst an.
 *
 * Muster vom Einkaufspostfach (einkauf/postfach-abgleich.ts) übernommen,
 * nicht dessen Tabellen.
 */

export const SUPPORT_SCHLUESSEL = 'support_helpscout'
export const ABGLEICH_BUDGET_MS = 40_000
export const HISTORIE_BUDGET_MS = 20_000
const UEBERLAPPUNG_MS = 120_000
const MAX_SEITEN_JE_LAUF = 20

export async function supportStand(): Promise<SupportStand> {
  const [r] = await sql<{ value: SupportStand }[]>`select value from settings where key = ${SUPPORT_SCHLUESSEL}`
  return r?.value ?? {}
}

async function standSchreiben(teil: Partial<Record<keyof SupportStand, unknown>>) {
  await sql`insert into settings (key, value) values (${SUPPORT_SCHLUESSEL}, ${sql.json(teil as never)})
            on conflict (key) do update set value = jsonb_strip_nulls(settings.value || excluded.value)`
}

export interface PostfachWahl {
  id: string | null
  name: string | null
  /** Mehrere Postfächer und keins gewählt — ein Mensch muss wählen. */
  auswahl: { id: string; name: string }[]
}

/**
 * Welches Help-Scout-Postfach gelesen wird: HELPSCOUT_POSTFACH_ID, sonst die
 * Wahl aus den Einstellungen, sonst — wenn das Konto genau eines hat —
 * dieses. Bei mehreren ohne Wahl ruht der Abgleich.
 */
export async function postfachErmitteln(stand: SupportStand): Promise<PostfachWahl> {
  const ausUmgebung = process.env.HELPSCOUT_POSTFACH_ID?.trim()
  if (ausUmgebung) return { id: ausUmgebung, name: stand.postfach_name ?? null, auswahl: [] }
  if (stand.postfach_id) return { id: stand.postfach_id, name: stand.postfach_name ?? null, auswahl: [] }
  const alle = (await postfaecher()).map((p) => ({ id: String(p.id), name: p.name }))
  if (alle.length === 1) {
    await standSchreiben({ postfach_id: alle[0].id, postfach_name: alle[0].name })
    return { id: alle[0].id, name: alle[0].name, auswahl: [] }
  }
  return { id: null, name: null, auswahl: alle }
}

export async function postfachWaehlen(id: string): Promise<{ id: string; name: string }> {
  const treffer = (await postfaecher()).find((p) => String(p.id) === id)
  if (!treffer) throw new Error('Dieses Postfach gibt es in Help Scout nicht (oder der Zugang sieht es nicht).')
  await standSchreiben({ postfach_id: String(treffer.id), postfach_name: treffer.name })
  return { id: String(treffer.id), name: treffer.name }
}

export interface Uebernahme {
  ticketId: string
  neu: boolean
  neueNachrichten: number
  zugeordnet: boolean
}

/**
 * Eine Unterhaltung übernehmen: Ticket anlegen oder fortschreiben (Status,
 * Betreff, Bearbeiter kommen aus Help Scout), Beiträge als Nachrichten
 * ablegen, Kennzahlen am Ticket nachziehen und die Zuordnungsregel laufen
 * lassen — in einer Transaktion. Hat die Liste die Beiträge nicht
 * mitgeliefert, werden sie vorher einzeln geholt.
 */
export async function unterhaltungUebernehmen(u: HsUnterhaltung): Promise<Uebernahme> {
  const t = ticketAus(u)
  let roh = u._embedded?.threads
  if ((!roh || roh.length === 0) && (u.threads ?? 0) > 0) roh = await beitraege(t.extern_id)
  const nachrichten = (roh ?? []).map(nachrichtAus).filter((n) => n !== null)

  return tx(async (db) => {
    const [ticket] = await db<{ id: string; neu: boolean }[]>`
      insert into support_tickets (quelle, extern_id, extern_nummer, extern_link, status, betreff, kunde_email,
                                   kunde_name, bearbeiter, schlagworte, eroeffnet_am, geschlossen_am)
      values ('helpscout', ${t.extern_id}, ${t.extern_nummer}, ${t.extern_link}, ${t.status}::support_status,
              ${t.betreff}, ${t.kunde_email}, ${t.kunde_name}, ${t.bearbeiter}, ${t.schlagworte}::text[],
              ${t.eroeffnet_am}, ${t.geschlossen_am})
      on conflict (quelle, extern_id) do update set
        extern_nummer = excluded.extern_nummer,
        extern_link = excluded.extern_link,
        status = excluded.status,
        betreff = excluded.betreff,
        kunde_email = excluded.kunde_email,
        kunde_name = excluded.kunde_name,
        bearbeiter = excluded.bearbeiter,
        schlagworte = excluded.schlagworte,
        eroeffnet_am = excluded.eroeffnet_am,
        geschlossen_am = excluded.geschlossen_am
      returning id, (xmax = 0) as neu`

    let neueNachrichten = 0
    for (const n of nachrichten) {
      const [zeile] = await db<{ neu: boolean }[]>`
        insert into support_nachrichten (ticket_id, extern_id, richtung, von, von_name, an, cc, text, html, datum,
                                         anhaenge, bewertung, bewertung_text)
        values (${ticket.id}, ${n.extern_id}, ${n.richtung}, ${n.von}, ${n.von_name}, ${n.an}::text[],
                ${n.cc}::text[], ${n.text}, ${n.html}, ${n.datum}, ${db.json(n.anhaenge as never)},
                ${n.bewertung}, ${n.bewertung_text})
        on conflict (ticket_id, extern_id) do update set
          bewertung = excluded.bewertung,
          bewertung_text = excluded.bewertung_text
        returning (xmax = 0) as neu`
      if (zeile.neu) neueNachrichten++
    }

    await db`
      update support_tickets t set
        anzahl = k.anzahl,
        letzte_kundenmail_am = k.kunde,
        letzte_teamantwort_am = k.team
      from (
        select count(*)::int as anzahl,
               max(datum) filter (where richtung = 'kunde') as kunde,
               max(datum) filter (where richtung = 'team') as team
        from support_nachrichten where ticket_id = ${ticket.id}
      ) k
      where t.id = ${ticket.id}`

    const [z] = await db<{ zugeordnet: boolean }[]>`select support_ticket_zuordnen(${ticket.id}) as zugeordnet`
    return { ticketId: ticket.id, neu: ticket.neu, neueNachrichten, zugeordnet: z.zugeordnet }
  })
}

export interface AbgleichErgebnis {
  tickets: number
  neu: number
  nachrichten: number
  zugeordnet: number
  fehler: string[]
  /** Budget erschöpft — der nächste Lauf macht auf dieser Seite weiter. */
  weiter: boolean
  /** Erster Lauf: Stand gesetzt und die Übernahme der Historie angestoßen. */
  erstlauf: boolean
  /** Kein Postfach gewählt — der Abgleich ruht. */
  postfachFehlt: boolean
}

function leeresErgebnis(): AbgleichErgebnis {
  return { tickets: 0, neu: 0, nachrichten: 0, zugeordnet: 0, fehler: [], weiter: false, erstlauf: false, postfachFehlt: false }
}

async function seiteUebernehmen(unterhaltungen: HsUnterhaltung[], ergebnis: AbgleichErgebnis) {
  for (const u of unterhaltungen) {
    try {
      const r = await unterhaltungUebernehmen(u)
      ergebnis.tickets++
      if (r.neu) ergebnis.neu++
      ergebnis.nachrichten += r.neueNachrichten
      if (r.zugeordnet) ergebnis.zugeordnet++
    } catch (err) {
      // Ein kaputtes Ticket darf den Abgleich nicht blockieren.
      ergebnis.fehler.push(`${u.id}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300))
    }
  }
}

async function fehlerProtokollieren(kind: string, fehler: string[]) {
  if (!fehler.length) return
  await logTransaction({ system: 'helpscout', kind, ok: false, statusCode: null, error: fehler.slice(0, 3).join(' | ') })
}

export async function historieAnstossen(): Promise<string> {
  const gestartet = new Date().toISOString()
  await standSchreiben({ historie: { seite: 1, seiten: null, tickets: 0, fertig: false, gestartet } })
  await sql`select enqueue_job('support_historie', ${sql.json({ seite: 1, lauf: gestartet })},
                               ${`support-historie:${gestartet}:1`})`
  return gestartet
}

export async function supportAbgleichen(budgetMs = ABGLEICH_BUDGET_MS): Promise<AbgleichErgebnis> {
  const start = Date.now()
  const ergebnis = leeresErgebnis()
  const stand = await supportStand()
  const postfach = await postfachErmitteln(stand)
  if (!postfach.id) {
    ergebnis.postfachFehlt = true
    return ergebnis
  }

  if (!stand.stand) {
    // Erster Lauf: ab jetzt laufend mitlesen, alles Ältere holt die Historie.
    await standSchreiben({ stand: new Date(start).toISOString(), letzter_lauf: new Date().toISOString(), letzte_neue: 0 })
    if (!stand.historie) await historieAnstossen()
    ergebnis.erstlauf = true
    return ergebnis
  }

  const beginn = stand.lauf_beginn ?? new Date(start).toISOString()
  const seit = new Date(new Date(stand.stand).getTime() - UEBERLAPPUNG_MS)
  let seite = stand.lauf_seite ?? 1
  let fertig = false
  try {
    for (let i = 0; i < MAX_SEITEN_JE_LAUF; i++) {
      const r = await unterhaltungenSeite({ postfach: postfach.id, seite, seit })
      await seiteUebernehmen(r.unterhaltungen, ergebnis)
      if (seite >= r.seiten) {
        fertig = true
        break
      }
      seite++
      if (Date.now() - start > budgetMs) break
    }
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err)
    await standSchreiben({ letzter_lauf: new Date().toISOString(), letzter_fehler: text.slice(0, 300) })
    throw err
  }
  ergebnis.weiter = !fertig

  await standSchreiben({
    ...(fertig ? { stand: beginn, lauf_beginn: null, lauf_seite: null } : { lauf_beginn: beginn, lauf_seite: seite }),
    letzter_lauf: new Date().toISOString(),
    letzte_neue: ergebnis.neu,
    letzter_fehler: ergebnis.fehler[0] ?? null,
  })
  await fehlerProtokollieren('abgleich', ergebnis.fehler)
  return ergebnis
}

export interface HistorieErgebnis extends AbgleichErgebnis {
  /** Nächste Seite — null = Historie vollständig. */
  naechste: number | null
  seiten: number
}

/** Ein Häppchen Historie ab `seite` (so viele Seiten, wie ins Zeitbudget passen). */
export async function historieHaeppchen(seite: number, budgetMs = HISTORIE_BUDGET_MS): Promise<HistorieErgebnis> {
  const start = Date.now()
  const ergebnis: HistorieErgebnis = { ...leeresErgebnis(), naechste: null, seiten: 1 }
  const stand = await supportStand()
  const postfach = await postfachErmitteln(stand)
  if (!postfach.id) throw new Error('Kein Help-Scout-Postfach gewählt — unter Support zuerst das Postfach wählen.')

  let aktuelle = Math.max(1, seite)
  let fertig = false
  for (let i = 0; i < MAX_SEITEN_JE_LAUF; i++) {
    const r = await unterhaltungenSeite({ postfach: postfach.id, seite: aktuelle })
    ergebnis.seiten = r.seiten
    await seiteUebernehmen(r.unterhaltungen, ergebnis)
    if (aktuelle >= r.seiten) {
      fertig = true
      break
    }
    aktuelle++
    if (Date.now() - start > budgetMs) break
  }
  ergebnis.naechste = fertig ? null : aktuelle
  ergebnis.weiter = !fertig

  const bisher = stand.historie
  await standSchreiben({
    historie: {
      seite: fertig ? ergebnis.seiten : aktuelle,
      seiten: ergebnis.seiten,
      tickets: (bisher?.tickets ?? 0) + ergebnis.tickets,
      fertig,
      gestartet: bisher?.gestartet ?? new Date(start).toISOString(),
    },
  })
  await fehlerProtokollieren('historie', ergebnis.fehler)
  return ergebnis
}
