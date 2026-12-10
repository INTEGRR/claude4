import 'server-only'
import type { MailBezug } from './mail-verlauf'

/**
 * E-Mail-Versand über Resend. Ohne API-Key wird die Mail nur protokolliert -
 * das hält Entwicklung und Tests ohne externen Dienst lauffähig.
 */

export interface MailAttachment {
  filename: string
  /** Base64-kodierter Inhalt. */
  content: string
}

export interface MailInput {
  to: string
  subject: string
  html: string
  attachments?: MailAttachment[]
  /** Anlass und Beleg — steht im Mailverlauf (system_mails, 0163). */
  bezug: MailBezug
}

/** Nutzertext für HTML-Mails maskieren — Namen und Freitexte kommen von außen. */
export function htmlSicher(wert: unknown): string {
  return String(wert ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY)
}

export async function sendMail(mail: MailInput): Promise<void> {
  const key = process.env.RESEND_API_KEY
  const from = process.env.MAIL_FROM ?? 'ERP <noreply@example.com>'
  const { logTransaction } = await import('./transaktionen')
  const { mailProtokollieren } = await import('./mail-verlauf')

  if (!key) {
    console.info(`[mail] Kein RESEND_API_KEY gesetzt — E-Mail an ${mail.to} nicht versendet: ${mail.subject}`)
    await logTransaction({
      system: 'mail', kind: 'send', reference: mail.to, ok: true,
      request: { subject: mail.subject },
      error: 'nicht versendet (RESEND_API_KEY fehlt)',
    })
    await mailProtokollieren(mail, 'nicht_versendet', 'Mailversand ist nicht eingerichtet (RESEND_API_KEY fehlt)')
    return
  }

  const start = Date.now()
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [mail.to],
      subject: mail.subject,
      html: mail.html,
      attachments: mail.attachments,
    }),
  })

  if (!res.ok) {
    const text = await res.text()
    await logTransaction({
      system: 'mail', kind: 'send', reference: mail.to, ok: false,
      statusCode: res.status, request: { subject: mail.subject },
      error: text.slice(0, 500), durationMs: Date.now() - start,
    })
    await mailProtokollieren(mail, 'fehler', `${res.status}: ${text.slice(0, 500)}`)
    throw new Error(`E-Mail-Versand fehlgeschlagen (${res.status}): ${text}`)
  }
  await logTransaction({
    system: 'mail', kind: 'send', reference: mail.to, ok: true,
    statusCode: res.status, request: { subject: mail.subject },
    durationMs: Date.now() - start,
  })
  await mailProtokollieren(mail, 'gesendet')
}
