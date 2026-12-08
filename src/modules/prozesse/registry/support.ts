import { z } from 'zod'
import type { RegistrierteAktion } from './typen.ts'

/**
 * Support (0162): Kundentickets, im Trockenlauf aus Help Scout mitgelesen.
 * Gelesen wird per Cron (support/abgleich.ts), zugeordnet zuerst per
 * SQL-Regel (`support_ticket_zuordnen`) — diese Aktionen sind die
 * menschliche Seite: Kunden zuordnen (gewinnt immer gegen die Regel) und
 * die Zuordnung lösen. Dazu drei Systemhandgriffe am Abgleich.
 *
 * VERSANDSPERRE (Entscheidungslog 2026-12-08): hier steht bewusst KEINE
 * Aktion, die etwas an Kunden sendet, einen Entwurf freigibt oder den
 * Trockenlauf abschaltet. Der Wächter tests/support.test.ts hält das fest.
 * Alle prozessfrei: der Status ist ein Spiegel von Help Scout, ein eigener
 * Ablauf folgt erst mit menschlichen Schritten (Entwurf prüfen).
 */

export const SUPPORT = {
  'support.kunde_zuordnen': {
    label: 'Kunden zuordnen',
    bereich: 'support',
    prozessfrei: true,
    beschreibung:
      'Ordnet ein Support-Ticket einem Kunden zu. Gewinnt immer gegen die automatische Regel. Auf Wunsch merkt ' +
      'sich der Kontakt die Absenderadresse als weitere E-Mail-Adresse, damit künftige Tickets von dieser ' +
      'Adresse von selbst zugeordnet werden.',
    bindung: 'beleg',
    modell: 'support_ticket',
    schema: z.object({
      partner_id: z.guid(),
      adresse_merken: z.boolean().default(false),
    }),
    zusammenfassung: (p) => (p.adresse_merken ? 'Kunden zuordnen · Adresse merken' : 'Kunden zuordnen'),
    formdata: (fd) => ({
      partner_id: String(fd.get('partner_id') ?? '').trim(),
      adresse_merken: fd.get('adresse_merken') === 'on' || fd.get('adresse_merken') === 'true',
    }),
    revalidate: ['/support/:id', '/support'],
  },

  'support.zuordnung_loesen': {
    label: 'Zuordnung lösen',
    bereich: 'support',
    prozessfrei: true,
    beschreibung:
      'Nimmt den Kunden wieder vom Support-Ticket. Die automatische Regel ordnet dieses Ticket danach nicht ' +
      'erneut zu — ein Mensch hat entschieden.',
    bindung: 'beleg',
    modell: 'support_ticket',
    schema: z.object({}),
    revalidate: ['/support/:id', '/support'],
  },

  'integrationen.support_abgleichen': {
    imPeak: 'gesperrt',
    label: 'Support-Tickets jetzt abgleichen',
    bereich: 'integrationen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Liest geänderte Tickets sofort aus Help Scout statt beim nächsten Fünf-Minuten-Lauf — nur lesend, ' +
      'z. B. nach der Einrichtung oder um den Abgleich zu prüfen.',
    bindung: 'frei',
    schema: z.object({}),
    revalidate: ['/support', '/einstellungen/anbindungen'],
  },

  'integrationen.support_historie_starten': {
    imPeak: 'gesperrt',
    label: 'Alte Support-Tickets übernehmen',
    bereich: 'integrationen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Startet die Übernahme aller alten Tickets aus Help Scout von vorn (nur lesend, Seite für Seite im ' +
      'Hintergrund). Schon übernommene Tickets werden nicht doppelt angelegt.',
    bindung: 'frei',
    schema: z.object({}),
    revalidate: ['/support'],
  },

  'integrationen.support_postfach_waehlen': {
    label: 'Help-Scout-Postfach wählen',
    bereich: 'integrationen',
    nurAdmin: true,
    prozessfrei: true,
    beschreibung:
      'Legt fest, welches Help-Scout-Postfach KRNL mitliest, wenn das Konto mehrere hat und ' +
      'HELPSCOUT_POSTFACH_ID nicht gesetzt ist.',
    bindung: 'frei',
    schema: z.object({ postfach_id: z.string().regex(/^\d{1,12}$/, 'Bitte ein Postfach wählen.') }),
    formdata: (fd) => ({ postfach_id: String(fd.get('postfach_id') ?? '').trim() }),
    revalidate: ['/support'],
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<string, RegistrierteAktion<any>>
