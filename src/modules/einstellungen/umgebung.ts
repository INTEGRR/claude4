/**
 * Welche Umgebungsvariablen jede Anbindung braucht — die Grundlage der
 * Seite Einstellungen → Schnittstellen. Regel (Entscheidungslog 2026-09-26):
 * Zugangsdaten sind Umgebungsvariablen, die Oberfläche zeigt nur, OB sie
 * gesetzt sind — nie ihren Wert.
 *
 * Pur (Umgebung als Parameter), damit unter blankem Node testbar.
 */

type Env = Record<string, string | undefined>

export interface Variable {
  name: string
  /** Pflicht für den Betrieb der Anbindung (sonst optional). */
  pflicht: boolean
  zweck: string
}

export interface Anbindung {
  schluessel: 'shopify' | 'dhl' | 'track17' | 'mail' | 'ki' | 'sprache' | 'telegram' | 'odoo' | 'google' | 'helpscout' | 'system'
  titel: string
  /** Umgebungsvariable, die die Anbindung durch eine Attrappe ersetzt (Tests, Staging). */
  fake?: string
  variablen: readonly Variable[]
}

export const ANBINDUNGEN: readonly Anbindung[] = [
  {
    schluessel: 'shopify',
    titel: 'Shopify',
    fake: 'SHOPIFY_FAKE',
    variablen: [
      { name: 'SHOPIFY_SHOP_DOMAIN', pflicht: true, zweck: 'die .myshopify.com-Adresse des Shops' },
      { name: 'SHOPIFY_CLIENT_ID', pflicht: true, zweck: 'App im Dev Dashboard → Settings → Credentials' },
      { name: 'SHOPIFY_CLIENT_SECRET', pflicht: true, zweck: 'dazu; das ERP holt und erneuert das Access Token selbst' },
      { name: 'SHOPIFY_WEBHOOK_SECRET', pflicht: false, zweck: 'nur für Webhooks, die über die Shopify-Admin-Seite angelegt wurden' },
      { name: 'SHOPIFY_ADMIN_TOKEN', pflicht: false, zweck: 'nur Alt-Apps mit statischem Token (statt Client ID/Secret)' },
      {
        name: 'SHOPIFY_PROXY_SECRET',
        pflicht: false,
        zweck: 'Client Secret der eigenen App „reparatur" (App Proxy) — leer = Proxy hängt an der KRNL-App (SHOPIFY_CLIENT_SECRET)',
      },
      {
        name: 'REPARATUR_SHOP_URL',
        pflicht: false,
        zweck: 'Reparaturformular im Shop (App Proxy), z. B. https://anvil.gg/apps/reparatur — /service/reparatur leitet dann dorthin um',
      },
    ],
  },
  {
    schluessel: 'dhl',
    titel: 'DHL Parcel DE',
    fake: 'DHL_FAKE',
    variablen: [
      { name: 'DHL_API_BASE', pflicht: false, zweck: 'Produktion https://api-eu.dhl.com (Standard: Sandbox)' },
      { name: 'DHL_API_KEY', pflicht: true, zweck: 'Key der App im DHL Developer Portal' },
      { name: 'DHL_API_SECRET', pflicht: true, zweck: 'Secret der App' },
      { name: 'DHL_GKP_USER', pflicht: true, zweck: 'Systembenutzer im Geschäftskundenportal (Passwort läuft nach 365 Tagen ab)' },
      { name: 'DHL_GKP_PASSWORD', pflicht: true, zweck: 'dessen Passwort' },
      { name: 'DHL_BILLING_NUMBER', pflicht: true, zweck: '14-stellige Abrechnungsnummer (Paket national)' },
      { name: 'DHL_RETURN_RECEIVER_ID', pflicht: false, zweck: 'Empfänger-ID für Retourenlabels (Standard deu)' },
      { name: 'DHL_TRACKING_USER', pflicht: false, zweck: 'nur für die Tracking-Sandbox' },
    ],
  },
  {
    schluessel: 'track17',
    titel: '17TRACK (Zulauf-Sendungsverfolgung)',
    fake: 'TRACK17_FAKE',
    variablen: [
      {
        name: 'TRACK17_API_KEY',
        pflicht: true,
        zweck: 'Security Key aus dem 17TRACK-API-Dashboard (Settings) — zugleich das Salz der Webhook-Signatur',
      },
      {
        name: 'TRACK17_API_BASE',
        pflicht: false,
        zweck: 'anderer Endpunkt nur zum Testen (Standard https://api.17track.net/track/v2.2)',
      },
    ],
  },
  {
    schluessel: 'mail',
    titel: 'E-Mail (Resend)',
    variablen: [
      { name: 'RESEND_API_KEY', pflicht: true, zweck: 'ohne Schlüssel werden Mails nur protokolliert' },
      { name: 'MAIL_FROM', pflicht: false, zweck: 'Absender, z. B. „Einkauf <einkauf@firma.de>"' },
      { name: 'REPARATUR_MAIL', pflicht: false, zweck: 'Hinweise zu Reparaturanfragen (sonst Firmen-E-Mail)' },
      { name: 'REGISTRIERUNG_MAIL', pflicht: false, zweck: 'Hinweise zu Registrierungen der Startseite' },
    ],
  },
  {
    schluessel: 'ki',
    titel: 'KI (Anthropic / Bedrock)',
    variablen: [
      { name: 'ANTHROPIC_API_KEY', pflicht: false, zweck: 'Region „Standard": KI-Analyse, Prozess-Aufnahme, Interview über die Anthropic-API' },
      { name: 'AWS_BEARER_TOKEN_BEDROCK', pflicht: false, zweck: 'Region „EU": Bedrock-API-Key (alternativ AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY)' },
      { name: 'AWS_ACCESS_KEY_ID', pflicht: false, zweck: 'Region „EU": AWS-Schlüsselpaar für Bedrock' },
      { name: 'AWS_SECRET_ACCESS_KEY', pflicht: false, zweck: 'Region „EU": AWS-Schlüsselpaar für Bedrock' },
      { name: 'BEDROCK_REGION', pflicht: false, zweck: 'Region „EU": AWS-Region der Bedrock-Laufzeit (Vorgabe eu-west-1, Irland)' },
    ],
  },
  {
    schluessel: 'sprache',
    titel: 'Sprache (OpenAI)',
    variablen: [{ name: 'OPENAI_API_KEY', pflicht: true, zweck: 'Spracheingabe (Whisper) und Sprachmodus (Realtime) — in Region „EU" über eu.api.openai.com' }],
  },
  {
    schluessel: 'telegram',
    titel: 'Telegram',
    fake: 'TELEGRAM_FAKE',
    variablen: [
      { name: 'TELEGRAM_BOT_TOKEN', pflicht: true, zweck: 'Token vom @BotFather' },
      { name: 'TELEGRAM_CHAT_ID', pflicht: true, zweck: 'Ziel-Chat — über Benachrichtigungen → „Chat-IDs ermitteln"' },
    ],
  },
  {
    schluessel: 'odoo',
    titel: 'Odoo (nur lesend)',
    fake: 'ODOO_FAKE',
    variablen: [
      { name: 'ODOO_URL', pflicht: true, zweck: 'Adresse des Odoo, z. B. https://firma.odoo.com' },
      { name: 'ODOO_DB', pflicht: true, zweck: 'Name der Odoo-Datenbank' },
      { name: 'ODOO_USER', pflicht: true, zweck: 'Login (E-Mail) des Odoo-Benutzers' },
      { name: 'ODOO_API_KEY', pflicht: true, zweck: 'API-Schlüssel: Odoo → Einstellungen → Benutzer → Kontosicherheit' },
    ],
  },
  {
    schluessel: 'google',
    titel: 'Google Workspace (Einkauf)',
    fake: 'GOOGLE_FAKE',
    variablen: [
      { name: 'GOOGLE_DIENSTKONTO_JSON', pflicht: true, zweck: 'Schlüsseldatei des Dienstkontos (JSON oder Base64) — Google Cloud → IAM → Dienstkonten' },
      { name: 'GOOGLE_EINKAUF_ABLAGE_ID', pflicht: true, zweck: 'ID der geteilten Ablage „Einkauf" (Dienstkonto als Inhaltsmanager eintragen)' },
      { name: 'EINKAUF_POSTFACH', pflicht: false, zweck: 'Einkaufspostfach (z. B. einkauf@…) — ab Stufe 2, domänenweite Delegation nur gmail.modify' },
    ],
  },
  {
    schluessel: 'helpscout',
    titel: 'Help Scout (Support, nur lesend)',
    fake: 'HELPSCOUT_FAKE',
    variablen: [
      { name: 'HELPSCOUT_APP_ID', pflicht: true, zweck: 'App ID der Help-Scout-App (Profil → My Apps) — KRNL liest damit nur mit' },
      { name: 'HELPSCOUT_APP_SECRET', pflicht: true, zweck: 'App Secret dazu; KRNL holt und erneuert das Zugriffstoken selbst' },
      { name: 'HELPSCOUT_POSTFACH_ID', pflicht: false, zweck: 'Nummer des Support-Postfachs — leer = KRNL liest die Postfächer aus (bei mehreren unter Support wählen)' },
    ],
  },
  {
    schluessel: 'system',
    titel: 'Betrieb',
    variablen: [
      { name: 'CRON_SECRET', pflicht: true, zweck: 'ohne Wert läuft auf Vercel kein einziger Cron' },
      { name: 'SESSION_SECRET', pflicht: true, zweck: 'Salz für Drossel und Backup-Codes' },
      { name: 'ZWEIFAKTOR_SCHLUESSEL', pflicht: false, zweck: 'Schlüssel der TOTP-Geheimnisse (sonst SESSION_SECRET) — nachträglich setzen ist gefahrlos' },
      { name: 'ZWEIFAKTOR_SCHLUESSEL_ALT', pflicht: false, zweck: 'nur nach einer Rotation: der vorige Schlüssel, bis alle sich einmal angemeldet haben' },
      { name: 'ERP_PUBLIC_URL', pflicht: false, zweck: 'öffentliche Adresse, vorbelegt für die Webhook-Registrierung' },
    ],
  },
]

export interface VariablenStand extends Variable {
  gesetzt: boolean
}

export interface AnbindungsStand {
  anbindung: Anbindung
  variablen: VariablenStand[]
  fake: boolean
  /** Alle Pflichtvariablen gesetzt (oder Attrappe aktiv). */
  vollstaendig: boolean
  fehlend: string[]
}

export function anbindungsStand(a: Anbindung, env: Env = process.env): AnbindungsStand {
  const variablen = a.variablen.map((v) => ({ ...v, gesetzt: Boolean(env[v.name]?.trim()) }))
  const fake = a.fake ? env[a.fake] === '1' : false
  // Shopify-Sonderfall: statisches Admin-Token ersetzt Client ID/Secret.
  const ersetzt = (name: string) =>
    a.schluessel === 'shopify' &&
    (name === 'SHOPIFY_CLIENT_ID' || name === 'SHOPIFY_CLIENT_SECRET') &&
    Boolean(env.SHOPIFY_ADMIN_TOKEN?.trim())
  const fehlend = variablen.filter((v) => v.pflicht && !v.gesetzt && !ersetzt(v.name)).map((v) => v.name)
  return { anbindung: a, variablen, fake, vollstaendig: fake || fehlend.length === 0, fehlend }
}

export function anbindungZu(schluessel: Anbindung['schluessel']): Anbindung {
  const a = ANBINDUNGEN.find((x) => x.schluessel === schluessel)
  if (!a) throw new Error(`Unbekannte Anbindung ${schluessel}`)
  return a
}
