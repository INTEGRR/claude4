/**
 * Katalog der Outbox-Jobs — die asynchronen Prozessschritte („dienst").
 *
 * Die Handler selbst leben unverändert in src/modules/integrationen/jobs.ts;
 * hier stehen ihre Metadaten, damit Prozesse, Repository-Seite und Tests sie
 * adressieren können. `faehigkeit` benennt, WAS der Schritt leistet, nicht
 * WER es tut — Prozesse referenzieren die Fähigkeit, damit ein späterer
 * Anbieterwechsel (anderer Shop, anderer Paketdienst) die Prozessdefinitionen
 * nicht anfasst.
 */

export interface JobEintrag {
  label: string
  beschreibung: string
  /** Anbieterneutraler Zweck, z. B. 'shop:fulfillment_melden'. */
  faehigkeit: string
  /**
   * Eigene Spur (0109): Jobs der Spur „ki" laufen nur im Cron
   * `/api/cron?task=ki`, nie im allgemeinen Lauf — ein Agentenlauf von 30 s
   * hält weder Shopify-Meldungen noch Mail-Versand auf.
   */
  spur?: 'ki'
  /**
   * Verhalten im Peak-Modus (Entscheidungslog 2026-11-29) — Pflichtangabe,
   * damit jeder neue Job sich entscheiden muss:
   *  - 'vorrang': der Shop-Weg; läuft IMMER zuerst (auch ohne Peak) und im Peak weiter.
   *  - 'weiter':  läuft im Peak normal weiter (kurz und für Kunden oder Lieferanten sichtbar).
   *  - 'pause':   ruht im Peak und wird danach von selbst nachgeholt.
   */
  peak: 'vorrang' | 'weiter' | 'pause'
}

export const JOB_KATALOG = {
  shopify_fulfillment_create: {
    label: 'Fulfillment an den Shop melden',
    beschreibung: 'Meldet die Sendung mit Trackingnummer; der Shop verschickt die Kundenmail.',
    faehigkeit: 'shop:fulfillment_melden',
    peak: 'vorrang',
  },
  shopify_tag_add: {
    label: 'Shop-Tag setzen',
    beschreibung: 'Hängt einen Status-Tag an die Shop-Bestellung (optional, Default aus).',
    faehigkeit: 'shop:tag_setzen',
    peak: 'weiter',
  },
  shopify_inventory_push: {
    label: 'Bestand an den Shop melden',
    beschreibung: 'Überträgt geänderte verfügbare Mengen (Dedupe „inventar-abgleich").',
    faehigkeit: 'shop:bestand_melden',
    peak: 'vorrang',
  },
  shopify_customer_import: {
    label: 'Kunden aus dem Shop übernehmen',
    beschreibung: 'Erstübernahme aller Shop-Kunden in Häppchen (Cursor im Dedupe-Schlüssel).',
    faehigkeit: 'shop:kunden_import',
    peak: 'pause',
  },
  shopify_product_push: {
    label: 'Produkt in den Shop übertragen (abgeschaltet)',
    beschreibung: 'Abgeschaltet seit 2026-12-01: KRNL überträgt keine Produktdaten mehr an den Shop. Alte Jobs enden ohne zu senden.',
    faehigkeit: 'shop:produkt_uebertragen',
    peak: 'pause',
  },
  shopify_product_import: {
    label: 'Produkte aus dem Shop übernehmen',
    beschreibung: 'Erstübernahme des Shop-Katalogs (verknüpfen per SKU/Barcode, sonst anlegen).',
    faehigkeit: 'shop:produkt_import',
    peak: 'pause',
  },
  shopify_order_backfill: {
    label: 'Bestellungen aus dem Shop übernehmen',
    beschreibung: 'Holt historische Bestellungen zur Abfrage q in Häppchen.',
    faehigkeit: 'shop:bestellungen_import',
    peak: 'pause',
  },
  shopify_bestellung_nachziehen: {
    label: 'Bestellung aus dem Shop nachziehen',
    beschreibung:
      'Holt eine Bestellung frisch aus dem Shop und lässt den Import erneut laufen — zieht aufgelöste ' +
      'Klärfälle in den Auftrag und bestätigt bei Bezahlung.',
    faehigkeit: 'shop:bestellung_nachziehen',
    peak: 'vorrang',
  },
  daten_tuev: {
    label: 'Daten-TÜV (Invarianten-Check)',
    beschreibung:
      'Prüft nachts die Kern-Ledger (Bestand = Moves, Bewertung schlüssig, Reservierungen); ' +
      'Befunde schlagen absichtlich als Fehler auf.',
    faehigkeit: 'daten:integritaet_pruefen',
    peak: 'pause',
  },
  send_po_email: {
    label: 'Bestellung mailen',
    beschreibung: 'Schickt die Einkaufsbestellung als PDF an den Lieferanten.',
    faehigkeit: 'mail:bestellung',
    peak: 'weiter',
  },
  send_return_label_email: {
    label: 'Retourenlabel mailen',
    beschreibung: 'Schickt das DHL-Retourenlabel samt QR-Code an den Kunden.',
    faehigkeit: 'mail:retourenlabel',
    peak: 'weiter',
  },
  send_return_request_email: {
    label: 'Rücksendeanfrage bestätigen (Kunde)',
    beschreibung: 'Eingangsbestätigung mit Retourennummer und Positionen an den Kunden, der im Portal eine Rücksendung angefragt hat.',
    faehigkeit: 'mail:retoure_bestaetigung',
    peak: 'weiter',
  },
  send_return_rejected_email: {
    label: 'Rücksendung ablehnen (Kunde)',
    beschreibung: 'Teilt dem Kunden die Ablehnung seiner Rücksendeanfrage mit Begründung mit.',
    faehigkeit: 'mail:retoure_ablehnung',
    peak: 'weiter',
  },
  send_repair_request_email: {
    label: 'Reparaturanfrage bestätigen (Kunde)',
    beschreibung:
      'Eingangsbestätigung mit Vorgangsnummer an den Kunden, der über das öffentliche Formular ' +
      'eine Reparatur angefragt hat.',
    faehigkeit: 'mail:anfrage_bestaetigung',
    peak: 'weiter',
  },
  gmail_anhang_ablegen: {
    label: 'Mail-Anhang ablegen',
    beschreibung:
      'Legt einen Anhang aus dem Einkaufspostfach in der Drive-Ablage ab (Ordner von Bestellung ' +
      'bzw. Lieferant, sonst Eingang) und verknüpft ihn mit Thread, Lieferant und Bestellung; ' +
      'gleicher Inhalt beim selben Lieferanten wird verknüpft statt kopiert.',
    faehigkeit: 'ablage:mailanhang_ablegen',
    peak: 'pause',
  },
  gmail_senden: {
    label: 'Mail an Lieferanten senden',
    beschreibung:
      'Sendet einen freigegebenen Entwurf über das Einkaufspostfach im bestehenden Thread ' +
      '(In-Reply-To/References), Anhänge aus der Ablage; legt die Nachricht im Thread ab und ' +
      'bei „Antwort erwartet bis" die Wiedervorlage.',
    faehigkeit: 'mail:lieferant_senden',
    peak: 'weiter',
  },
  mail_uebersetzen: {
    label: 'Lieferanten-Mail übersetzen',
    beschreibung: 'Übersetzt eine eingegangene (z. B. chinesische) Nachricht per KI ins Deutsche.',
    faehigkeit: 'ki:uebersetzen',
    peak: 'pause',
  },
  ezb_kurse_abrufen: {
    label: 'EZB-Kurse abrufen',
    beschreibung:
      'Holt werktags die Referenzkurse der EZB und speichert sie als EUR je Fremdeinheit (Quelle „ezb"); ' +
      'von Hand erfasste Kurse bleiben stehen. Grundlage des Angebotsvergleichs in EUR.',
    faehigkeit: 'finanzen:wechselkurse',
    peak: 'pause',
  },
  sicherheits_check: {
    label: 'Sicherheits-Check',
    beschreibung:
      'Prüft morgens die ausgelieferten Abhängigkeiten gegen die Advisory-Datenbank (ab „hoch"), Konten ohne zweiten ' +
      'Faktor, das Startkonto und auffällige Fehlversuche; nur bei Befunden geht eine Nachricht in den Telegram-Kanal.',
    faehigkeit: 'sicherheit:tagescheck',
    peak: 'pause',
  },
  einkauf_digest: {
    label: 'Einkaufs-Zusammenfassung',
    beschreibung:
      'Reiht morgens die Zusammenfassung des Einkaufs-Cockpits je Einkäufer in den Telegram-Kanal ein (Überfälliges, ' +
      'heute Fälliges, fehlende Dokumente und Rechnungen, fällige Raten, überfällige ETA); nichts offen → keine Nachricht.',
    faehigkeit: 'einkauf:zusammenfassung',
    peak: 'pause',
  },
  track17_registrieren: {
    label: 'Zulauf-Sendung bei 17TRACK anmelden',
    beschreibung:
      'Meldet die Sendungsnummer einer Bestellung bzw. Eingangssendung bei 17TRACK an (kostet einmalig Kontingent) ' +
      'und holt den ersten Stand; danach kommen Statuswechsel per Webhook und stündlichem Abruf (0112).',
    faehigkeit: 'tracking:anmelden',
    peak: 'pause',
  },
  track17_nachfassen: {
    label: 'Zulauf-Sendung nachfassen',
    beschreibung:
      'Holt den ersten Stand, solange 17TRACK nach der Anmeldung noch sammelt — nach 5, 15 und 45 Minuten; ' +
      'danach fragt der stündliche Abruf weiter (0112).',
    faehigkeit: 'tracking:nachfassen',
    peak: 'pause',
  },
  ki_mail_triage: {
    label: 'Eingehende Mail sichten (KI)',
    beschreibung:
      'Der Einkaufs-Agent sichtet eine eingehende Lieferanten-Nachricht und legt NUR Vorschläge (Zuordnung, Angebot, ' +
      'Wiedervorlage, Entscheidungsvorlage) und einen Antwort-Entwurf an — gesendet und entschieden wird von Menschen. ' +
      'Ohne eingeschaltete KI-Ebene „Einkauf" oder ohne Schlüssel übersprungen.',
    faehigkeit: 'ki:mail_sichten',
    peak: 'pause',
    spur: 'ki',
  },
  ki_dokument_lesen: {
    label: 'Dokument lesen (KI)',
    beschreibung:
      'Gibt ein PDF oder Bild aus der Ablage an die KI, speichert den Text am Dokument (durchsuchbar) und schlägt bei ' +
      'einem Angebot „Angebot erfassen" vor. Excel ist ohne Parser nicht lesbar.',
    faehigkeit: 'ki:dokument_lesen',
    peak: 'pause',
    spur: 'ki',
  },
  support_historie: {
    label: 'Alte Support-Tickets übernehmen',
    beschreibung:
      'Liest die Historie der Kundentickets Seite für Seite aus Help Scout (nur lesend, 0162) und reiht die nächste ' +
      'Seite ein, bis alle übernommen sind. Sendet nichts.',
    faehigkeit: 'support:historie_lesen',
    peak: 'pause',
  },
} satisfies Record<string, JobEintrag>

export type JobKind = keyof typeof JOB_KATALOG

/** Die Jobs der KI-Spur (eigener Cron, eigenes Zeitbudget). */
const jobsMitPeak = (wert: JobEintrag['peak']): string[] =>
  Object.entries(JOB_KATALOG as Record<string, JobEintrag>)
    .filter(([, j]) => j.peak === wert)
    .map(([kind]) => kind)

/** Jobs des Shop-Wegs — der Lauf greift sie vor allen anderen (Peak-Modus, 2026-11-29). */
export const VORRANG_JOBS: string[] = jobsMitPeak('vorrang')
/** Jobs, die im Peak ruhen und danach nachgeholt werden. */
export const PEAK_PAUSE_JOBS: string[] = jobsMitPeak('pause')

export const KI_SPUR_JOBS: string[] = Object.entries(JOB_KATALOG as Record<string, JobEintrag>)
  .filter(([, j]) => j.spur === 'ki')
  .map(([kind]) => kind)
