import { z } from 'zod'
import type { Area } from '../../auth/permissions.ts'
import type { RegistrierteAktion } from './typen.ts'

/**
 * Die Druck-Warteschlange bedienen (Migration 0164, Entscheidungslog
 * 2026-12-11): abbrechen, anhalten, vorziehen, neu drucken, zurücksetzen.
 * Die Warteschlange lebt in KRNL — der Agent gibt immer nur einen Auftrag an
 * Windows —, deshalb greifen diese Knöpfe sofort.
 *
 * Bereich 'fehler', weil das der einzige Bereich mit Schreibrecht ALLER
 * Rollen ist (Muster der Notiz-Aktion): die Warteschlange bedient, wer
 * druckt — Versand, Lager, Fertigung, Reparatur. Die Ausführung prüft, dass
 * die Rolle in mindestens einem dieser Bereiche arbeitet.
 *
 * Alle prozessfrei: der Druckzustand ist kein Belegstatus. Gebucht wird
 * nichts — ein Neudruck schickt das gespeicherte Dokument noch einmal, DHL
 * wird nicht angefasst.
 */

/** Wer in einem dieser Bereiche arbeitet, druckt — und darf die Warteschlange bedienen. */
export const DRUCK_BEREICHE: readonly Area[] = ['versand', 'lager', 'fertigung', 'reparatur']

const leer = z.object({})

export const DRUCK = {
  'druck.auftrag_abbrechen': {
    label: 'Druckauftrag abbrechen',
    bereich: 'fehler',
    prozessfrei: true,
    beschreibung:
      'Bricht einen wartenden Druckauftrag ab — er wird nicht mehr gedruckt. Liegt er schon ' +
      'beim Drucker, entfernt ihn das Druck-Programm am PC aus der Windows-Warteschlange; ' +
      'Seiten, die der Drucker schon hat, stoppt nur die Abbruch-Taste am Gerät.',
    bindung: 'beleg',
    schema: leer,
    zusammenfassung: () => 'Druckauftrag abbrechen',
    formdata: () => ({}),
    revalidate: ['/druck'],
  },

  'druck.alle_abbrechen': {
    label: 'Alle Druckaufträge des Druckers abbrechen',
    bereich: 'fehler',
    prozessfrei: true,
    beschreibung:
      'Bricht alle wartenden Aufträge eines Druckers ab und lässt das Druck-Programm am PC ' +
      'die Windows-Warteschlange des Druckers leeren. Die Dokumente bleiben gespeichert und ' +
      'lassen sich einzeln neu drucken.',
    bindung: 'beleg',
    schema: leer,
    zusammenfassung: () => 'Alle Druckaufträge abbrechen',
    formdata: () => ({}),
    revalidate: ['/druck'],
  },

  'druck.drucker_anhalten': {
    label: 'Drucker anhalten / weiter',
    bereich: 'fehler',
    prozessfrei: true,
    beschreibung:
      'Hält einen Drucker an oder lässt ihn weiterdrucken. Angehalten sammeln sich die ' +
      'Aufträge sichtbar in der Warteschlange; gedruckt wird erst nach „Weiter".',
    bindung: 'beleg',
    schema: leer,
    zusammenfassung: () => 'Drucker anhalten oder fortsetzen',
    formdata: () => ({}),
    revalidate: ['/druck'],
  },

  'druck.auftrag_vorziehen': {
    label: 'Druckauftrag vorziehen',
    bereich: 'fehler',
    prozessfrei: true,
    beschreibung: 'Setzt einen wartenden Druckauftrag an die Spitze der Warteschlange seines Druckers.',
    bindung: 'beleg',
    schema: leer,
    zusammenfassung: () => 'Druckauftrag vorziehen',
    formdata: () => ({}),
    revalidate: ['/druck'],
  },

  'druck.auftrag_neu_drucken': {
    label: 'Noch einmal drucken',
    bereich: 'fehler',
    prozessfrei: true,
    beschreibung:
      'Schickt das Dokument eines früheren Druckauftrags noch einmal an denselben Drucker — ' +
      'Label, Zolldokument, Zettel oder Etikett. Es wird nichts gebucht und kein neues Label ' +
      'bei DHL erstellt.',
    bindung: 'beleg',
    schema: leer,
    zusammenfassung: () => 'Noch einmal drucken',
    formdata: () => ({}),
    revalidate: ['/druck'],
  },

  'druck.drucker_zuruecksetzen': {
    label: 'Drucker zurücksetzen',
    bereich: 'fehler',
    prozessfrei: true,
    beschreibung:
      'Lässt das Druck-Programm am PC die Windows-Warteschlange des Druckers leeren (und, ' +
      'mit Administratorrechten, den Windows-Druckdienst neu starten), wenn ein Auftrag dort ' +
      'festhängt. Der gerade laufende Auftrag gilt danach als fehlgeschlagen; die wartenden ' +
      'bleiben in KRNL und drucken anschließend weiter.',
    bindung: 'beleg',
    schema: leer,
    zusammenfassung: () => 'Drucker zurücksetzen',
    formdata: () => ({}),
    revalidate: ['/druck'],
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<string, RegistrierteAktion<any>>
