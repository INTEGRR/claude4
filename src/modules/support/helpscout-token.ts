import 'server-only'
import { logTransaction } from '@/modules/integrationen/transaktionen'

/**
 * Anmeldung bei Help Scout (Inbox API 2.0, OAuth Client Credentials).
 *
 * Diese Datei enthält den EINZIGEN schreibenden HTTP-Aufruf des Support-
 * Moduls: den Tausch von App-ID und Secret gegen ein Zugriffstoken — an eine
 * feste Adresse, ohne Kundendaten. Alles andere ist GET (helpscout.ts). Der
 * Wächter tests/support.test.ts hält beides fest.
 *
 * Env: HELPSCOUT_APP_ID, HELPSCOUT_APP_SECRET; HELPSCOUT_FAKE=1 = Attrappe.
 */

export const HELPSCOUT_BASIS = 'https://api.helpscout.net/v2'
const TOKEN_ADRESSE = `${HELPSCOUT_BASIS}/oauth2/token`

type Env = Record<string, string | undefined>

export function helpscoutFake(env: Env = process.env): boolean {
  return env.HELPSCOUT_FAKE === '1'
}

export function helpscoutKonfiguriert(env: Env = process.env): boolean {
  if (helpscoutFake(env)) return true
  return Boolean(env.HELPSCOUT_APP_ID?.trim() && env.HELPSCOUT_APP_SECRET?.trim())
}

let tokenCache: { token: string; gueltigBis: number } | null = null

export function tokenVergessen() {
  tokenCache = null
}

export async function zugriffstoken(): Promise<string> {
  if (tokenCache && Date.now() < tokenCache.gueltigBis) return tokenCache.token
  const start = Date.now()
  let res: Response
  try {
    res = await fetch(TOKEN_ADRESSE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: process.env.HELPSCOUT_APP_ID ?? '',
        client_secret: process.env.HELPSCOUT_APP_SECRET ?? '',
      }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err)
    await protokoll(false, null, `Netzwerkfehler: ${text}`, start)
    throw new Error(`Help Scout nicht erreichbar: ${text}`)
  }
  if (!res.ok) {
    await protokoll(false, res.status, `Anmeldung abgelehnt (${res.status})`, start)
    throw new Error(
      `Help Scout lehnt die Anmeldung ab (${res.status}) — stimmen HELPSCOUT_APP_ID und HELPSCOUT_APP_SECRET?`,
    )
  }
  const body = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!body.access_token) {
    await protokoll(false, res.status, 'Antwort ohne access_token', start)
    throw new Error('Help Scout: Anmeldung ohne Zugriffstoken beantwortet')
  }
  // Fünf Minuten Sicherheitsabstand; das Token gilt laut Help Scout zwei Tage.
  const sekunden = Number(body.expires_in) > 600 ? Number(body.expires_in) : 3600
  tokenCache = { token: body.access_token, gueltigBis: Date.now() + (sekunden - 300) * 1000 }
  await protokoll(true, res.status, undefined, start)
  return body.access_token
}

/** Ohne Request-Body: dort stünde das Secret. */
async function protokoll(ok: boolean, statusCode: number | null, error: string | undefined, start: number) {
  await logTransaction({
    system: 'helpscout',
    kind: 'oauth_token',
    request: null,
    ok,
    statusCode,
    error,
    durationMs: Date.now() - start,
  })
}
