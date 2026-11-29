import { z } from 'zod'
import { parseQtyMap } from '../../shared/form.ts'
import { geld, type RegistrierteAktion } from './typen.ts'
import { ARBEITSPLATZ_ARTEN } from '../../druck/routing.ts'
import { listeAusText } from '../../fertigung/montage-logik.ts'

/**
 * Aktionen der Fertigung: Fertigungsaufträge, Demontage, Stücklisten,
 * Arbeitsplätze und Arbeitsgänge. Die Auftrags-Statusübergänge stehen auf
 * der Restliste, bis der Fertigungsprozess (P5) gesät ist; Stammdaten-
 * pflege (Stücklisten, Arbeitsplätze) ist prozessfreies Werkzeug.
 */
export const FERTIGUNG = {
  'fertigung.auftrag_anlegen': {
    label: 'Fertigungsauftrag anlegen',
    bereich: 'fertigung',
    ki: true,
    beschreibung:
      'Legt einen Fertigungsauftrag im Entwurf an — die Stückliste wird aufgelöst, der Komponentenbedarf eingefroren.',
    bindung: 'frei',
    modell: 'manufacturing_order',
    uebergang: { von: [], nach: ['draft'] },
    schema: z.object({
      variant_id: z
        .string()
        .min(1, 'Bitte ein Produkt auswählen')
        .describe('Produkt: ID, SKU, Barcode oder Name'),
      qty: z.number().positive('Die Menge muss größer als 0 sein'),
    }),
    zusammenfassung: (p) => `${p.qty} × ${p.variant_id} fertigen`,
    formdata: (fd) => ({
      variant_id: String(fd.get('variant_id') ?? ''),
      qty: Number(fd.get('qty') ?? 0),
    }),
    revalidate: ['/fertigung'],
  },

  'fertigung.bestaetigen': {
    label: 'Auftrag bestätigen',
    bereich: 'fertigung',
    ki: true,
    beschreibung: 'Bestätigt den Fertigungsauftrag — die Komponentenbewegungen entstehen.',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    uebergang: { von: ['draft'], nach: ['confirmed'] },
    schema: z.object({}),
    revalidate: ['/fertigung/:id'],
  },

  'fertigung.beginnen': {
    label: 'Fertigung starten',
    bereich: 'fertigung',
    ki: true,
    beschreibung: 'Setzt den Auftrag auf „in Arbeit".',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    uebergang: { von: ['confirmed'], nach: ['progress'] },
    schema: z.object({}),
    revalidate: ['/fertigung/:id'],
  },

  'fertigung.zettel_drucken': {
    label: 'Fertigungszettel drucken',
    bereich: 'fertigung',
    beschreibung:
      'Druckt die Fertigungszettel der Aufträge über die Druckbrücke — auf dem A4-Drucker ' +
      'des Arbeitsplatzes, sonst auf dem Ersatzdrucker. Ohne Drucker öffnet stattdessen ' +
      'der Sammeldruck im Browser.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      ids: z.array(z.string().guid()).min(1).describe('Fertigungsauftrags-IDs'),
    }),
    formdata: (fd) => ({ ids: fd.getAll('ids').map(String).filter(Boolean) }),
    revalidate: ['/fertigung', '/integrationen'],
  },

  // Prozessfrei wie der Zettel: Drucken ändert keinen Belegstatus. Bewusst
  // NICHT automatisch beim Bestätigen (Entscheidungslog 2026-10-01).
  'fertigung.etikett_drucken': {
    label: 'Fertigungsetikett drucken',
    bereich: 'fertigung',
    beschreibung:
      'Druckt je Auftrag ein Fertigungsetikett (MO-Nummer als Code 128, Produkt, Menge, ' +
      'Termin, Auftrag/Kunde) über die Druckbrücke — auf dem Etikettendrucker des ' +
      'Arbeitsplatzes im Format dieses Druckers, sonst auf dem Ersatzdrucker. Ohne Drucker ' +
      'öffnet das PDF im Browser.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      ids: z.array(z.string().guid()).min(1).max(100).describe('Fertigungsauftrags-IDs'),
    }),
    formdata: (fd) => ({ ids: fd.getAll('ids').map(String).filter(Boolean) }),
    revalidate: ['/integrationen'],
  },

  'fertigung.massenstart': {
    label: 'Produktion starten (Auswahl)',
    bereich: 'fertigung',
    beschreibung:
      'Startet die ausgewählten bestätigten Fertigungsaufträge in einem Zug. Aufträge, ' +
      'die inzwischen nicht mehr startbar sind (Material nicht vollständig reserviert, ' +
      'Status verändert), werden übersprungen und namentlich gemeldet.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      ids: z.array(z.string().guid()).min(1).describe('Fertigungsauftrags-IDs'),
    }),
    formdata: (fd) => ({ ids: fd.getAll('ids').map(String).filter(Boolean) }),
    revalidate: ['/fertigung'],
  },

  'fertigung.verfuegbarkeit_pruefen': {
    label: 'Verfügbarkeit prüfen',
    bereich: 'fertigung',
    ki: true,
    beschreibung: 'Reserviert Komponenten erneut — holt inzwischen eingetroffenen Bestand in den Auftrag.',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    uebergang: { von: ['confirmed', 'progress'], nach: ['confirmed', 'progress'] },
    schema: z.object({}),
    revalidate: ['/fertigung/:id'],
  },

  'fertigung.fertig_melden': {
    label: 'Fertig melden',
    bereich: 'fertigung',
    ki: true,
    beschreibung:
      'Meldet die Produktion fertig: Komponenten werden verbraucht (Backflush oder Ist-Mengen), das Erzeugnis geht ins Lager.',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    uebergang: { von: ['confirmed', 'progress'], nach: ['done', 'progress'] },
    schema: z.object({
      qty: z.number().positive().optional().describe('Ist-Menge; leer = offene Sollmenge'),
      mengen: z.record(z.string(), z.number()).default({}).describe('Ist-Verbrauch je Bewegung'),
      backorder: z.boolean().default(true),
      lot: z.string().max(60).optional().describe('Los/Serie des Erzeugnisses'),
    }),
    formdata: (fd) => ({
      qty: fd.get('qty') ? Number(fd.get('qty')) : undefined,
      mengen: parseQtyMap(fd, 'consumed_'),
      backorder: fd.get('backorder') !== 'no',
      lot: String(fd.get('lot') ?? '').trim() || undefined,
    }),
    revalidate: ['/fertigung/:id', '/fertigung', '/versand'],
  },

  'fertigung.stornieren': {
    label: 'Auftrag stornieren',
    bereich: 'fertigung',
    ki: true,
    beschreibung: 'Storniert den Fertigungsauftrag und gibt Reservierungen frei.',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    uebergang: { von: ['draft', 'confirmed', 'progress'], nach: ['cancel'] },
    schema: z.object({}),
    revalidate: ['/fertigung/:id'],
  },

  // --- Arbeitsgänge am Auftrag ---------------------------------------------

  'fertigung.arbeitsgang_starten': {
    label: 'Arbeitsgang starten',
    bereich: 'fertigung',
    beschreibung:
      'Startet einen Arbeitsgang (setzt den Auftrag auf „in Arbeit"); mit Mitarbeiter läuft die Zeiterfassung mit.',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    schema: z.object({
      operation_id: z.string().min(1),
      employee_id: z.string().optional(),
    }),
    formdata: (fd) => ({
      operation_id: String(fd.get('operation_id') ?? ''),
      employee_id: String(fd.get('employee_id') ?? '').trim() || undefined,
    }),
    revalidate: ['/fertigung/:id', '/zeiterfassung'],
  },

  'fertigung.arbeitsgang_beenden': {
    label: 'Arbeitsgang beenden',
    bereich: 'fertigung',
    beschreibung: 'Beendet einen Arbeitsgang — ohne Minutenangabe zählt die Zeit seit dem Start.',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    schema: z.object({
      operation_id: z.string().min(1),
      minutes: z.number().nonnegative('Bitte eine gültige Dauer in Minuten erfassen').optional(),
    }),
    formdata: (fd) => ({
      operation_id: String(fd.get('operation_id') ?? ''),
      minutes:
        String(fd.get('minutes') ?? '').trim() === ''
          ? undefined
          : Number(fd.get('minutes')),
    }),
    revalidate: ['/fertigung/:id', '/zeiterfassung'],
  },

  // --- Demontage -------------------------------------------------------------

  'fertigung.demontage_anlegen': {
    label: 'Demontageauftrag anlegen',
    bereich: 'fertigung',
    beschreibung: 'Legt einen Demontageauftrag an (Stückliste rückwärts).',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      variant_id: z.string().min(1, 'Bitte ein Produkt auswählen'),
      qty: z.number().positive('Die Menge muss größer als 0 sein'),
    }),
    formdata: (fd) => ({
      variant_id: String(fd.get('variant_id') ?? ''),
      qty: Number(fd.get('qty') ?? 0),
    }),
    revalidate: ['/fertigung/demontage'],
  },

  'fertigung.demontage_buchen': {
    label: 'Demontage buchen',
    bereich: 'fertigung',
    beschreibung: 'Bucht die Demontage: Erzeugnis raus, Komponenten zurück ins Lager.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({ force: z.boolean().default(false) }),
    revalidate: ['/fertigung/demontage'],
  },

  // --- Stücklisten -----------------------------------------------------------

  'fertigung.stueckliste_anlegen': {
    label: 'Stückliste anlegen',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    beschreibung: 'Legt eine Stückliste für ein Produkt an.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      template_id: z.string().min(1, 'Bitte ein Produkt auswählen'),
      qty: z.number().positive().default(1),
    }),
    formdata: (fd) => ({
      template_id: String(fd.get('template_id') ?? ''),
      qty: Number(fd.get('qty') ?? 1) || 1,
    }),
    revalidate: ['/fertigung/stuecklisten'],
  },

  'fertigung.stueckliste_erfassen': {
    label: 'Stückliste mit Positionen anlegen',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    ki: true,
    beschreibung:
      'Legt für ein Produkt eine komplette Stückliste in EINEM Schritt an: Referenzmenge und alle Positionen. ' +
      'Komponenten per SKU, Barcode, ID oder genauem Namen. gilt_fuer je Position: leer = alle Varianten, sonst ' +
      'Attribut und Wert des Produkts (z. B. Switches = „Gateron - Jade Max") — die Position gilt dann nur für ' +
      'Varianten mit diesem Wert; mehrere Werte desselben Attributs = eine davon. Das Produkt darf noch keine ' +
      'aktive Stückliste haben (dann Positionen einzeln ergänzen/ändern). Alles oder nichts: ein Fehler nennt ' +
      'die Position. Für weitere Produkte mit gleichem Aufbau danach fertigung.stueckliste_kopieren.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      produkt: z
        .string()
        .min(1, 'Bitte das Produkt angeben')
        .describe('Produkt der Stückliste: genauer Produktname, product_templates.id oder SKU/ID einer Variante'),
      menge: z.number().positive().default(1).describe('Referenzmenge der Stückliste, meist 1'),
      positionen: z
        .array(
          z.object({
            komponente: z.string().min(1).describe('SKU, Barcode, ID oder genauer Name der Komponente'),
            menge: z.number().positive('Die Menge muss größer als 0 sein'),
            verbrauch: z.enum(['backflush', 'manual']).default('backflush').describe('backflush = automatisch bei Fertigmeldung'),
            gilt_fuer: z
              .array(z.object({ attribut: z.string().min(1), wert: z.string().min(1) }))
              .default([])
              .describe('leer = alle Varianten; sonst Attribut + Wert des Produkts'),
          }),
        )
        .min(1, 'Mindestens eine Position')
        .max(200),
    }),
    zusammenfassung: (p) =>
      `Stückliste für ${p.produkt}: ${p.positionen.length} ${p.positionen.length === 1 ? 'Position' : 'Positionen'}`,
    revalidate: ['/fertigung/stuecklisten', '/fertigung/stuecklisten/:ergebnis'],
  },

  'fertigung.montage_ebenen_setzen': {
    label: 'Montage-Übersicht: Gruppierung festlegen',
    bereich: 'fertigung',
    beschreibung:
      'Legt fest, wonach die Montage-Übersicht die offenen Fertigungsmengen gruppiert: zuerst nach ' +
      'Stichwörtern im Produktnamen (z. B. HE, MX), dann nach Attributen in dieser Reihenfolge ' +
      '(z. B. Mounting Plate, Switches). Ändert keine Aufträge.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      name_teile: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
      attribute: z.array(z.string().trim().min(1).max(60)).max(6).default([]),
    }),
    formdata: (fd) => ({
      name_teile: listeAusText(String(fd.get('name_teile') ?? '')),
      attribute: listeAusText(String(fd.get('attribute') ?? '')),
    }),
    revalidate: ['/fertigung/montage'],
  },

  'fertigung.stueckliste_kopieren': {
    label: 'Stückliste kopieren',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    ki: true,
    beschreibung:
      'record_id = ID der Quell-Stückliste (boms.id), template_id = Zielprodukt (product_templates.id). ' +
      'Kopiert eine Stückliste auf ein anderes Produkt: alle Positionen mit Menge und Verbrauchsart, ' +
      'Arbeitsgänge und Kuppelprodukte. „Gilt nur für …"-Zuordnungen werden über Attribut und Wert auf ' +
      'das Zielprodukt umgehängt; fehlt dort ein Wert, entfällt er, und eine Position, deren Zuordnung ' +
      'ganz fehlt, wird nicht übernommen (steht in der Meldung). Das Zielprodukt darf noch keine aktive ' +
      'Stückliste haben.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      template_id: z.string().guid('Bitte das Zielprodukt auswählen').describe('Zielprodukt: product_templates.id'),
    }),
    zusammenfassung: (p) => `Stückliste auf Produkt ${p.template_id} kopieren`,
    formdata: (fd) => ({ template_id: String(fd.get('template_id') ?? '') }),
    revalidate: ['/fertigung/stuecklisten'],
  },

  'fertigung.stueckliste_position_hinzufuegen': {
    label: 'Komponente hinzufügen',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    ki: true,
    beschreibung:
      'Nimmt eine Komponente in eine bestehende Stückliste auf (record_id = boms.id), wahlweise nur für ' +
      'bestimmte Varianten: ptav_ids = IDs aus product_template_attribute_values des Stücklisten-Produkts ' +
      '(leer = alle Varianten).',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      component_variant_id: z.string().min(1, 'Bitte eine Komponente auswählen').describe('Komponente: ID, SKU, Barcode oder genauer Name'),
      qty: z.number().positive('Die Menge muss größer als 0 sein'),
      issue_method: z.enum(['backflush', 'manual']).default('backflush'),
      ptav_ids: z.array(z.string()).default([]),
    }),
    zusammenfassung: (p) => `${p.qty} × ${p.component_variant_id} in die Stückliste`,
    formdata: (fd) => ({
      component_variant_id: String(fd.get('component_variant_id') ?? ''),
      qty: Number(fd.get('qty') ?? 0),
      issue_method: fd.get('issue_method') === 'manual' ? 'manual' : 'backflush',
      ptav_ids: fd.getAll('ptav_ids').map(String).filter(Boolean),
    }),
    revalidate: ['/fertigung/stuecklisten/:id'],
  },

  'fertigung.stueckliste_position_aendern': {
    label: 'Komponente ändern',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    ki: true,
    beschreibung:
      'record_id = boms.id, line_id = bom_lines.id. ' +
      'Ändert eine Position der Stückliste: Menge und „gilt nur für …"-Zuordnung (leer = alle Varianten), ' +
      'wahlweise auch die Komponente selbst. Laufende Fertigungsaufträge behalten ihren Stand.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      line_id: z.string().guid(),
      qty: z.number().positive('Die Menge muss größer als 0 sein'),
      ptav_ids: z.array(z.string()).default([]),
      component_variant_id: z.string().guid().optional().describe('andere Komponente; leer = bleibt'),
    }),
    zusammenfassung: (p) => `Position ${p.line_id}: Menge ${p.qty}`,
    formdata: (fd) => ({
      line_id: String(fd.get('line_id') ?? ''),
      qty: Number(String(fd.get('qty') ?? '0').replace(',', '.')),
      ptav_ids: fd.getAll('ptav_ids').map(String).filter(Boolean),
      component_variant_id: String(fd.get('component_variant_id') ?? '') || undefined,
    }),
    revalidate: ['/fertigung/stuecklisten/:id'],
  },

  'fertigung.stueckliste_position_entfernen': {
    label: 'Komponente entfernen',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    ki: true,
    beschreibung: 'Entfernt eine Komponente aus der Stückliste (record_id = boms.id, line_id = bom_lines.id).',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({ line_id: z.string().min(1).describe('bom_lines.id') }),
    zusammenfassung: (p) => `Position ${p.line_id} entfernen`,
    revalidate: ['/fertigung/stuecklisten/:id'],
  },

  'fertigung.stueckliste_verbrauch': {
    label: 'Verbrauchsregel setzen',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    beschreibung: 'Wie streng werden Abweichungen vom Sollverbrauch behandelt (frei/warnen/sperren).',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({ consumption: z.string().default('warning') }),
    formdata: (fd) => ({ consumption: String(fd.get('consumption') ?? 'warning') }),
    revalidate: ['/fertigung/stuecklisten/:id'],
  },

  'fertigung.stueckliste_verbrauchsart': {
    label: 'Verbrauchsart umstellen',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    beschreibung: 'Backflush ⇄ manuelle Erfassung je Stücklistenposition.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      line_id: z.string().min(1),
      method: z.enum(['backflush', 'manual']),
    }),
    revalidate: ['/fertigung/stuecklisten/:id'],
  },

  'fertigung.auftrag_details': {
    label: 'Verantwortlich/Priorität',
    bereich: 'fertigung',
    beschreibung: 'Setzt Verantwortlichen und Priorität des Fertigungsauftrags.',
    bindung: 'beleg',
    modell: 'manufacturing_order',
    prozessfrei: true,
    schema: z.object({
      user_id: z.string().optional(),
      priority: z.boolean().default(false),
    }),
    formdata: (fd) => ({
      user_id: String(fd.get('user_id') ?? '') || undefined,
      priority: fd.get('priority') === 'on',
    }),
    revalidate: ['/fertigung/:id'],
  },

  // --- Arbeitsplätze + Arbeitsgänge an der Stückliste ------------------------

  'fertigung.arbeitsplatz_anlegen': {
    label: 'Arbeitsplatz anlegen',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    ki: true,
    beschreibung:
      'Legt einen Arbeitsplatz an — Montagetisch, Packtisch, Lagerplatz … (Art) mit ' +
      'Kostensatz, Kapazität und Effizienz. Drucker und Druckwege hängen daran.',
    bindung: 'frei',
    prozessfrei: true,
    schema: z.object({
      code: z.string().min(1, 'Bitte ein Kürzel vergeben').max(20),
      name: z.string().min(1, 'Bitte einen Namen vergeben').max(100),
      art: z.enum(ARBEITSPLATZ_ARTEN).default('fertigung'),
      cost_per_hour: z.number().nonnegative().default(0),
      capacity: z.number().positive().default(1),
      time_efficiency: z.number().positive().default(100).describe('in Prozent, Standard 100'),
      note: z.string().max(500).optional(),
    }),
    zusammenfassung: (p) =>
      `${p.code.toUpperCase()} — ${p.name}, ${geld(p.cost_per_hour)} je Stunde`,
    formdata: (fd) => ({
      code: String(fd.get('code') ?? '').trim().toUpperCase(),
      name: String(fd.get('name') ?? '').trim(),
      art: String(fd.get('art') ?? '') || undefined,
      cost_per_hour: Number(fd.get('cost_per_hour') ?? 0) || 0,
      capacity: Number(fd.get('capacity') ?? 1) || 1,
      time_efficiency: Number(fd.get('time_efficiency') ?? 100) || 100,
      note: String(fd.get('note') ?? '').trim() || undefined,
    }),
    revalidate: ['/fertigung/arbeitsplaetze', '/einstellungen/arbeitsplaetze'],
  },

  'fertigung.arbeitsplatz_aendern': {
    label: 'Arbeitsplatz ändern',
    bereich: 'fertigung',
    verlangt: 'stuecklisten',
    beschreibung:
      'Ändert Name, Art, Kostensatz, Kapazität, Effizienz und Aktiv-Status eines Arbeitsplatzes.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      name: z.string().min(1).max(100),
      art: z.enum(ARBEITSPLATZ_ARTEN).optional().describe('leer = unverändert'),
      cost_per_hour: z.number().nonnegative().default(0),
      capacity: z.number().positive().default(1),
      time_efficiency: z.number().positive().default(100),
      active: z.boolean().default(true),
      note: z.string().max(500).optional(),
    }),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim(),
      art: String(fd.get('art') ?? '') || undefined,
      cost_per_hour: Number(fd.get('cost_per_hour') ?? 0) || 0,
      capacity: Number(fd.get('capacity') ?? 1) || 1,
      time_efficiency: Number(fd.get('time_efficiency') ?? 100) || 100,
      active: fd.get('active') === 'on',
      note: String(fd.get('note') ?? '').trim() || undefined,
    }),
    revalidate: ['/fertigung/arbeitsplaetze', '/einstellungen/arbeitsplaetze'],
  },

  'fertigung.arbeitsgang_hinzufuegen': {
    label: 'Arbeitsgang hinzufügen',
    bereich: 'fertigung',
    beschreibung: 'Nimmt einen Arbeitsgang (Arbeitsplatz, Dauer, Rüstzeit) in die Stückliste auf.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({
      name: z.string().min(1, 'Bitte den Arbeitsgang benennen').max(100),
      work_center_id: z.string().min(1, 'Bitte einen Arbeitsplatz auswählen'),
      duration_minutes: z.number().nonnegative().default(0),
      setup_minutes: z.number().nonnegative().default(0),
    }),
    formdata: (fd) => ({
      name: String(fd.get('name') ?? '').trim(),
      work_center_id: String(fd.get('work_center_id') ?? ''),
      duration_minutes: Number(fd.get('duration_minutes') ?? 0) || 0,
      setup_minutes: Number(fd.get('setup_minutes') ?? 0) || 0,
    }),
    revalidate: ['/fertigung/stuecklisten/:id'],
  },

  'fertigung.arbeitsgang_entfernen': {
    label: 'Arbeitsgang entfernen',
    bereich: 'fertigung',
    beschreibung: 'Entfernt einen Arbeitsgang aus der Stückliste.',
    bindung: 'beleg',
    prozessfrei: true,
    schema: z.object({ operation_id: z.string().min(1) }),
    revalidate: ['/fertigung/stuecklisten/:id'],
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} satisfies Record<string, RegistrierteAktion<any>>
