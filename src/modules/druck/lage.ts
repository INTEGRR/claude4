/**
 * Die Lage eines Druckers in einem Satz — der rechnende Teil ohne Datenbank
 * (Migration 0164, Entscheidungslog 2026-12-11). Kopfzeile, Seite „Druck"
 * und die Meldung nach dem Einreihen sagen damit dasselbe.
 *
 * Quellen: der Herzschlag des Agenten (`zuletzt_gesehen`), die Pause und der
 * Zustand, den der Agent von Windows abliest (`zustand`). Alt-Agenten melden
 * keinen Zustand — für sie zählt nur der Herzschlag.
 */

/** Ohne Lebenszeichen so lange gilt der Agent als weg (Alt-Agenten schweigen bis 60 s im Druck). */
export const AGENT_STILL_SEKUNDEN = 90
/** Ein gemeldeter Zustand zählt so lange — danach nur noch der Herzschlag. */
export const ZUSTAND_FRISCH_SEKUNDEN = 90
/** Offene Aufträge verfallen, wenn der Agent länger weg war (statt Stunden später still zu drucken). */
export const VERFALL_MINUTEN = 15
/** So viele Zettel gehen höchstens in EINEN Sammeldruck-Auftrag. */
export const SAMMELDRUCK_GROESSE = 10

/** Was der Agent von Windows abliest und meldet. Alles optional: fremde Hand. */
export interface DruckerZustand {
  /** false = Windows meldet den Drucker als nicht druckbereit (aus, offline, Papier, Fehler). */
  bereit?: boolean
  /** Klartext der Störung bzw. des Zustands, wie ihn der Agent formuliert. */
  text?: string
  /** Aufträge, die gerade in der Windows-Warteschlange des Druckers liegen. */
  in_windows?: number
  /** Der Auftrag, den der Agent gerade druckt. */
  laufend?: string | null
  /** Version des Agenten. */
  agent?: string
  /** Läuft der Agent mit Administratorrechten (kann den Druckdienst neu starten)? */
  admin?: boolean
}

export type Ampel = 'ok' | 'warn' | 'fehler'

export interface DruckerLage {
  ampel: Ampel
  /** Ein Wort für die Marke: bereit, druckt, angehalten, Störung, kein Kontakt, aus. */
  wort: string
  /** Der ganze Satz. */
  text: string
}

export interface LageEingabe {
  aktiv: boolean
  pausiert: boolean
  zuletzt_gesehen: string | Date | null
  zustand: DruckerZustand | null
  zustand_am: string | Date | null
  /** Offene Aufträge am Drucker. */
  offen?: number
}

function sekundenSeit(wann: string | Date | null, jetzt: Date): number | null {
  if (!wann) return null
  const t = wann instanceof Date ? wann.getTime() : new Date(wann).getTime()
  return Number.isFinite(t) ? Math.max(0, (jetzt.getTime() - t) / 1000) : null
}

function dauer(sekunden: number): string {
  if (sekunden < 120) return `${Math.round(sekunden)} Sekunden`
  if (sekunden < 2 * 3600) return `${Math.round(sekunden / 60)} Minuten`
  return `${Math.round(sekunden / 3600)} Stunden`
}

export function druckerLage(d: LageEingabe, jetzt: Date = new Date()): DruckerLage {
  if (!d.aktiv) return { ampel: 'warn', wort: 'aus', text: 'In KRNL abgeschaltet — bekommt keine Aufträge.' }

  const still = sekundenSeit(d.zuletzt_gesehen, jetzt)
  if (still === null) {
    return {
      ampel: 'fehler',
      wort: 'kein Kontakt',
      text: 'Das Druck-Programm am PC hat sich noch nie gemeldet — am PC starten.',
    }
  }
  if (still > AGENT_STILL_SEKUNDEN) {
    return {
      ampel: 'fehler',
      wort: 'kein Kontakt',
      text: `Das Druck-Programm am PC meldet sich seit ${dauer(still)} nicht — PC aus, kein Netz oder Programm beendet.`,
    }
  }

  const alter = sekundenSeit(d.zustand_am, jetzt)
  const frisch = d.zustand && alter !== null && alter <= ZUSTAND_FRISCH_SEKUNDEN ? d.zustand : null
  if (frisch && frisch.bereit === false) {
    return {
      ampel: 'fehler',
      wort: 'Störung',
      text: (frisch.text ?? '').trim().slice(0, 300) || 'Windows meldet den Drucker als nicht bereit.',
    }
  }
  if (d.pausiert) {
    const n = d.offen ?? 0
    return {
      ampel: 'warn',
      wort: 'angehalten',
      text: n > 0 ? `Angehalten — ${n} Auftrag/Aufträge warten, bis „Weiter" gedrückt wird.` : 'Angehalten — gedruckt wird erst nach „Weiter".',
    }
  }
  if (frisch?.laufend) return { ampel: 'ok', wort: 'druckt', text: 'Druckt gerade.' }
  const n = d.offen ?? 0
  if (n > 0) return { ampel: 'ok', wort: 'druckt', text: `${n} Auftrag/Aufträge in Arbeit.` }
  return { ampel: 'ok', wort: 'bereit', text: 'Bereit.' }
}

/** Den gemeldeten Zustand eines Agenten auf die bekannten Felder stutzen (fremde Hand). */
export function zustandAusAnfrage(roh: unknown): DruckerZustand {
  const r = (roh && typeof roh === 'object' ? roh : {}) as Record<string, unknown>
  const z: DruckerZustand = {}
  if (typeof r.bereit === 'boolean') z.bereit = r.bereit
  if (typeof r.text === 'string') z.text = r.text.replace(/\p{Cc}/gu, ' ').trim().slice(0, 300)
  if (typeof r.in_windows === 'number' && Number.isFinite(r.in_windows)) {
    z.in_windows = Math.max(0, Math.min(9999, Math.trunc(r.in_windows)))
  }
  if (typeof r.laufend === 'string' && r.laufend) z.laufend = r.laufend.slice(0, 36)
  if (typeof r.agent === 'string') z.agent = r.agent.replace(/[^\w.\- ]/g, '').slice(0, 40)
  if (typeof r.admin === 'boolean') z.admin = r.admin
  return z
}

/** Eine Liste in Stapel fester Größe teilen (Sammeldruck). */
export function inStapel<T>(liste: readonly T[], groesse: number): T[][] {
  const g = Math.max(1, Math.trunc(groesse))
  const stapel: T[][] = []
  for (let i = 0; i < liste.length; i += g) stapel.push(liste.slice(i, i + g))
  return stapel
}
