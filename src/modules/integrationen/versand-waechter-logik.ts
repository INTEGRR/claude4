/**
 * Versand-Wächter (0155) — der pure Teil: wie der Shop-Status zu lesen ist
 * und was in der Benachrichtigung steht.
 */

export interface WaechterSendung {
  sendung: string
  bestellung: string
  lieferung: string
  /** Minuten seit dem Ausbuchen. */
  minuten: number
  /** KRNL hat ein Fulfillment zu dieser Sendung angelegt. */
  gemeldet: boolean
  /** Letztes Ergebnis bzw. letzter Fehler des Meldejobs. */
  letzter_stand: string | null
}

/**
 * `ok` = der Shop zeigt die Bestellung als versendet; `fehlt` = der Shop
 * zeigt sie (teilweise) offen oder kennt sie nicht; `unklar` = kein
 * auswertbarer Status — später noch einmal fragen.
 */
export function pruefErgebnis(status: string | null | undefined): 'ok' | 'fehlt' | 'unklar' {
  if (!status) return 'unklar'
  return status === 'FULFILLED' ? 'ok' : 'fehlt'
}

const STATUS_WORT: Record<string, string> = {
  UNFULFILLED: 'nicht versendet',
  PARTIALLY_FULFILLED: 'nur teilweise versendet',
  ON_HOLD: 'angehalten',
  IN_PROGRESS: 'in Arbeit',
  OPEN: 'offen',
  SCHEDULED: 'geplant',
  RESTOCKED: 'zurückgebucht',
  FEHLT: 'Bestellung im Shop nicht gefunden',
}

export function dauerText(minuten: number): string {
  if (minuten < 90) return `${Math.max(1, Math.round(minuten))} Minuten`
  const stunden = Math.round(minuten / 60)
  return stunden < 48 ? `${stunden} Stunden` : `${Math.round(stunden / 24)} Tagen`
}

/** Die Benachrichtigung — sagt, was los ist, was es für den Kunden heißt und was zu tun ist. */
export function waechterText(s: WaechterSendung, status: string | null): string {
  const wort = STATUS_WORT[status ?? ''] ?? status ?? 'unbekannt'
  const kopf = s.gemeldet
    ? `🚨 Versand im Shop unvollständig: ${s.bestellung} ist in KRNL komplett versendet`
    : `🚨 Versendet, aber nicht im Shop gemeldet: ${s.bestellung}`
  const folge = s.gemeldet
    ? 'Ein Teil der Bestellung steht im Shop noch offen.'
    : 'Der Kunde hat keine Versandmail bekommen.'
  const stand = s.letzter_stand ? ` Stand der Meldung: ${s.letzter_stand.slice(0, 160)}.` : ''
  return (
    `${kopf} (Sendung ${s.sendung}, Lieferung ${s.lieferung}, seit ${dauerText(s.minuten)} ausgebucht) — ` +
    `Shopify zeigt „${wort}". ${folge}${stand} ` +
    'Bitte in Shopify prüfen und die Bestellung dort erfüllen oder unter Integrationen die Meldung neu einreihen.'
  )
}

/** Wie lange der Wächter eine Sendung nachprüft (ab dem Ausbuchen). */
export const WAECHTER_FENSTER_TAGE = 3

/**
 * Was das Fenster ungeprüft verlässt (der Shop hat in den drei Tagen nie
 * auswertbar geantwortet), wird einmal gemeldet statt still fallen gelassen
 * (Entscheidungslog 2026-12-03) — aber nur bis zu diesem Alter und nur für
 * Sendungen ab Einführung des Wächters, damit Altbestand von davor nicht
 * plötzlich gemeldet wird.
 */
export const UNGEPRUEFT_MELDEN_BIS_TAGE = 14
export const WAECHTER_SEIT = '2026-12-01'

export interface UngeprueftSendung {
  sendung: string
  bestellung: string
  lieferung: string
  /** Letztes Ergebnis bzw. letzter Fehler des Meldejobs. */
  letzter_stand: string | null
}

/** Die Benachrichtigung für eine Sendung, die der Wächter nie gegenprüfen konnte. */
export function ungeprueftText(s: UngeprueftSendung): string {
  const stand = s.letzter_stand ? ` Stand der Meldung: ${s.letzter_stand.slice(0, 160)}.` : ''
  return (
    `⚠️ Sendung ${s.sendung} (Bestellung ${s.bestellung}, Lieferung ${s.lieferung}) ` +
    `konnte ${WAECHTER_FENSTER_TAGE} Tage lang nicht im Shop gegengeprüft werden — bitte in Shopify nachsehen, ` +
    `ob die Bestellung dort als versendet steht.${stand}`
  )
}
