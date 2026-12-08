import 'server-only'
import { logTransaction } from '@/modules/integrationen/transaktionen'
import { fakeAntwort } from './helpscout-fake.ts'
import { HELPSCOUT_BASIS, helpscoutFake, tokenVergessen, zugriffstoken } from './helpscout-token.ts'
import { type HsBeitrag, type HsUnterhaltung, hsZeit, wartezeitMs } from './logik.ts'

/**
 * Help Scout lesen (Inbox API 2.0) — NUR GET.
 *
 * `hsLesen` nimmt keinen HTTP-Verb entgegen: KRNL kann in Help Scout nichts
 * anlegen, ändern oder senden, auch nicht versehentlich. Das ist Schicht 2
 * der Versandsperre (docs/module/support.md); der Wächter-Test prüft, dass
 * in dieser Datei kein schreibender Aufruf steht.
 *
 * Grenzwerte: das Limit gilt für das ganze Help-Scout-Konto. Bei 429 wartet
 * KRNL die genannte Zeit (höchstens 15 s) und versucht es noch einmal; reicht
 * das nicht, bricht der Lauf ab und der nächste macht weiter. Protokolliert
 * wird jeder Aufruf OHNE Inhalt der Antwort (Kundenpost gehört nicht ins
 * Transaktionsprotokoll).
 */

type Parameter = Record<string, string | number | undefined>

export class HelpScoutFehler extends Error {
  status: number | null
  constructor(text: string, status: number | null = null) {
    super(text)
    this.status = status
  }
}

async function hsLesen<T>(pfad: string, parameter: Parameter = {}): Promise<T> {
  const suche = new URLSearchParams()
  for (const [k, v] of Object.entries(parameter)) if (v !== undefined && v !== '') suche.set(k, String(v))
  const ziel = `${pfad}${suche.size ? `?${suche}` : ''}`
  if (helpscoutFake()) return fakeAntwort(pfad, parameter) as T

  const start = Date.now()
  let letzter: HelpScoutFehler | null = null
  for (let versuch = 0; versuch < 3; versuch++) {
    let res: Response
    try {
      res = await fetch(`${HELPSCOUT_BASIS}${ziel}`, {
        headers: { Authorization: `Bearer ${await zugriffstoken()}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      })
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err)
      await logTransaction({ system: 'helpscout', kind: 'lesen', reference: ziel, ok: false, error: text, durationMs: Date.now() - start })
      throw new HelpScoutFehler(`Help Scout nicht erreichbar: ${text}`)
    }
    if (res.status === 401 && versuch === 0) {
      // Token abgelaufen oder widerrufen: einmal neu anmelden.
      tokenVergessen()
      continue
    }
    if (res.status === 429) {
      letzter = new HelpScoutFehler('Help Scout drosselt gerade (429) — der nächste Lauf macht weiter', 429)
      await new Promise((r) => setTimeout(r, wartezeitMs(res.headers.get('X-RateLimit-Retry-After'))))
      continue
    }
    if (!res.ok) {
      await logTransaction({
        system: 'helpscout', kind: 'lesen', reference: ziel, ok: false, statusCode: res.status,
        error: `Antwort ${res.status}`, durationMs: Date.now() - start,
      })
      throw new HelpScoutFehler(`Help Scout antwortet ${res.status} auf ${pfad}`, res.status)
    }
    const daten = (await res.json()) as T
    await logTransaction({ system: 'helpscout', kind: 'lesen', reference: ziel, ok: true, statusCode: res.status, durationMs: Date.now() - start })
    return daten
  }
  const fehler = letzter ?? new HelpScoutFehler('Help Scout: Anmeldung wiederholt abgelehnt (401)', 401)
  await logTransaction({
    system: 'helpscout', kind: 'lesen', reference: ziel, ok: false, statusCode: fehler.status,
    error: fehler.message, durationMs: Date.now() - start,
  })
  throw fehler
}

interface Seite {
  number?: number
  size?: number
  totalElements?: number
  totalPages?: number
}

export interface HsPostfach {
  id: number
  name: string
  email?: string
}

export async function postfaecher(): Promise<HsPostfach[]> {
  const r = await hsLesen<{ _embedded?: { mailboxes?: HsPostfach[] } }>('/mailboxes')
  return r._embedded?.mailboxes ?? []
}

export interface UnterhaltungenSeite {
  unterhaltungen: HsUnterhaltung[]
  seiten: number
  gesamt: number
}

/**
 * Eine Seite Unterhaltungen (25 Stück) samt Beiträgen. `seit` = nur seitdem
 * Geändertes (laufender Abgleich, älteste Änderung zuerst); ohne `seit` die
 * ganze Historie in der Reihenfolge der Entstehung (neue hängen hinten an,
 * die Seiten bleiben also stabil).
 */
export async function unterhaltungenSeite(o: { postfach: string; seite: number; seit?: Date }): Promise<UnterhaltungenSeite> {
  const r = await hsLesen<{ _embedded?: { conversations?: HsUnterhaltung[] }; page?: Seite }>('/conversations', {
    mailbox: o.postfach,
    status: 'all',
    embed: 'threads',
    sortField: o.seit ? 'modifiedAt' : 'createdAt',
    sortOrder: 'asc',
    modifiedSince: o.seit ? hsZeit(o.seit) : undefined,
    page: o.seite,
  })
  return {
    unterhaltungen: r._embedded?.conversations ?? [],
    seiten: r.page?.totalPages ?? 1,
    gesamt: r.page?.totalElements ?? 0,
  }
}

/** Alle Beiträge einer Unterhaltung — nur nötig, wenn die Liste sie nicht mitgeliefert hat. */
export async function beitraege(unterhaltungId: string): Promise<HsBeitrag[]> {
  const alle: HsBeitrag[] = []
  for (let seite = 1; seite <= 20; seite++) {
    const r = await hsLesen<{ _embedded?: { threads?: HsBeitrag[] }; page?: Seite }>(
      `/conversations/${encodeURIComponent(unterhaltungId)}/threads`,
      { page: seite },
    )
    alle.push(...(r._embedded?.threads ?? []))
    if (seite >= (r.page?.totalPages ?? 1)) break
  }
  return alle
}
