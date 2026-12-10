/**
 * Mailverlauf — die reinen Teile (ohne Datenbank): der Katalog der Anlässe,
 * zu denen KRNL von sich aus E-Mails verschickt, und die Umwandlung des
 * HTML-Inhalts in lesbaren Text für die Anzeige.
 *
 * Jeder Aufruf von sendMail nennt seinen Anlass; ein Wächter-Test
 * (tests/mail-verlauf.test.ts) hält Katalog und Aufrufer beieinander.
 */

export type MailEmpfaenger = 'kunde' | 'lieferant' | 'intern'

export const MAIL_ANLAESSE = {
  anfrage_bestaetigung: { label: 'Eingangsbestätigung Reparaturanfrage', empfaenger: 'kunde' },
  retourenlabel: { label: 'Retourenlabel', empfaenger: 'kunde' },
  retoure_eingang: { label: 'Eingangsbestätigung Rücksendeanfrage', empfaenger: 'kunde' },
  retoure_ablehnung: { label: 'Ablehnung Rücksendeanfrage', empfaenger: 'kunde' },
  bestellung_lieferant: { label: 'Bestellung an Lieferant', empfaenger: 'lieferant' },
  service_hinweis: { label: 'Hinweis an den Service', empfaenger: 'intern' },
  registrierung_hinweis: { label: 'Hinweis neue Registrierung', empfaenger: 'intern' },
  sonstige: { label: 'Sonstige', empfaenger: 'kunde' },
} as const satisfies Record<string, { label: string; empfaenger: MailEmpfaenger }>

export type MailAnlass = keyof typeof MAIL_ANLAESSE

export function anlassLabel(anlass: string): string {
  return (MAIL_ANLAESSE as Record<string, { label: string }>)[anlass]?.label ?? anlass
}

/** Belege, an denen eine Mail hängen kann — mit der Route ihrer Detailseite. */
export const MAIL_BELEG_ROUTE = {
  vorgang: '/vorgaenge',
  repair_order: '/reparatur',
  sales_order: '/verkauf',
  stock_picking: '/lager',
  retoure: '/versand/retouren',
  purchase_order: '/einkauf',
} as const

export type MailBelegModell = keyof typeof MAIL_BELEG_ROUTE

export function belegPfad(modell: string | null, recordId: string | null): string | null {
  if (!modell || !recordId) return null
  const route = (MAIL_BELEG_ROUTE as Record<string, string>)[modell]
  return route ? `${route}/${recordId}` : null
}

const ENTITAETEN: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
}

/**
 * HTML einer System-Mail als lesbarer Text. Die Mails sind schlicht (Absätze,
 * Listen, Links) — angezeigt wird Text, nie das HTML selbst: so kann nichts
 * aus einem Kundennamen oder Freitext in die Seite gelangen.
 */
export function mailText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|ul|ol|table)>/gi, '\n\n')
    .replace(/<\/(li|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITAETEN[e] ?? e)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
