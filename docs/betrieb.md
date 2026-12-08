# Betrieb & Deployment

## Ausgangslage

KRNL enthält Auftrags-, Kunden- und Lieferantendaten. Die Oberfläche soll
nicht öffentlich erreichbar sein. Gleichzeitig braucht das System Kontakt nach
außen: Shopify (Bestellungen), DHL (Labels, Tracking) und den Mailversand.

Wichtig für die Architekturentscheidung: **alle Aufrufe zu Shopify, DHL und
Resend gehen ausgehend** — nur der Shopify-Webhook wäre ein eingehender Aufruf.
Und genau den braucht das System nicht zwingend, weil der Abgleich-Job
(`/api/cron?task=reconcile`) Bestellungen aktiv bei Shopify abholt.

Daraus ergeben sich zwei tragfähige Varianten.

---

## Variante A: vollständig hinter VPN (empfohlen)

Kein einziger öffentlich erreichbarer Endpunkt. Bestellungen kommen über
aktives Abholen statt über Webhooks herein.

```
   Team ──[WireGuard/Tailscale]──▶ ERP (privates Netz)
                                     │  ausgehend über NAT-Gateway
                                     ├──▶ Shopify Admin API   (Orders abholen, Fulfillment melden)
                                     ├──▶ DHL Parcel DE API   (Label, Tracking, Retouren)
                                     └──▶ Resend              (E-Mail)
```

**Umsetzung**
- Server: eigener Host (z. B. Hetzner Cloud) oder VPC-interner Dienst; nur
  über das VPN erreichbar, keine öffentliche Eingangsregel außer SSH über VPN.
- Datenbank: verwaltetes Postgres im selben privaten Netz. Bei Supabase: die
  Verbindung geht ausgehend, das ist unkritisch — alternativ Postgres selbst
  betreiben, dann bleibt alles im eigenen Netz.
- VPN: **Tailscale** ist hier der geringste Aufwand (kein eigener VPN-Server,
  Geräte-Autorisierung, MFA über den bestehenden Identity-Provider).
- Zeitsteuerung: systemd-Timer oder Cron auf dem Host rufen die
  `/api/cron?task=…`-Endpunkte lokal auf (`127.0.0.1`) — kein Vercel Cron nötig.
- **Shopify-Webhooks werden nicht eingerichtet.** Stattdessen läuft
  `task=reconcile` häufiger, z. B. jede Minute statt alle 15 Minuten.

**Konsequenz:** Bestellungen erscheinen mit bis zu einer Minute Verzögerung
statt in Sekunden. Für den Ablauf (Fertigung, Versand) ist das ohne Bedeutung.
Mehr API-Aufrufe bei Shopify, aber weit innerhalb der Grenzen.

**Was dafür anzupassen ist:** nichts am Code. Nur die Cron-Frequenz erhöhen;
Webhooks werden schlicht nicht registriert. Der Webhook-Endpunkt weist alles
ab, was nicht von Shopify signiert ist — und hinter dem VPN erreicht ihn
ohnehin niemand.

---

## Variante B: gehostet mit geschützter Oberfläche

Wenn der Komfort einer verwalteten Plattform (Vercel) gewünscht ist:

- **Oberfläche** hinter Zugangsschutz: Vercel Deployment Protection (SSO) oder
  Cloudflare Access davor. Ohne gültige Sitzung kommt niemand an die App.
- **Nur zwei Pfade öffentlich freigeben:**
  - `/api/webhooks/shopify` — durch HMAC-Signaturprüfung geschützt, ohne
    gültige Signatur gibt es 401. Kein Datenabfluss möglich, der Endpunkt
    speichert nur.
  - `/api/cron/*` — abgesichert über `CRON_SECRET` im Authorization-Header.
    Auf Vercel ist das Secret **Pflicht**: fehlt es, antwortet der Endpunkt
    mit 401 statt offen zu stehen (im Docker-Betrieb hinter VPN optional).
- Datenbank bleibt privat (Supabase mit eingeschränkten Netzwerkregeln).

**Konsequenz:** Bestellungen kommen in Sekunden an. Dafür existieren zwei
öffentlich erreichbare Endpunkte, die man im Blick behalten muss.

Schritt für Schritt durchgespielt: [vercel-supabase.md](vercel-supabase.md).

---

## Empfehlung

**Variante A**, wenn „nicht öffentlich erreichbar" das Ziel ist — sie erfüllt
das ohne Ausnahmen, und die eine Minute Verzögerung beim Bestellimport fällt im
Tagesgeschäft nicht auf. Der Reconciliation-Job war ohnehin als Sicherheitsnetz
gegen verlorene Webhooks gebaut; hier wird er einfach zum Hauptweg.

**Variante B**, wenn Bestellungen möglichst sofort sichtbar sein sollen oder
kein eigener Server betrieben werden soll.

Beide Varianten laufen mit derselben Codebasis — die Entscheidung lässt sich
später ohne Umbau ändern.

Seit 0083 hat KRNL einen eigenen **zweiten Faktor** (Authenticator-App,
Pflicht für alle per Standard, Details in
[module/rollen-auswertungen-scanner-ki.md](module/rollen-auswertungen-scanner-ki.md)).
Ein Zugangsschutz vor der App (Cloudflare Access, VPN) bleibt sinnvoll gegen
Angriffsfläche, ist aber für den Schutz der Konten nicht mehr Voraussetzung.

---

## Lokal ausprobieren

Ausführlich in [lokal-starten.md](lokal-starten.md). Kurzfassung:

```bash
docker compose up --build     # → http://localhost:3000
```

Startet Postgres und das ERP, spielt Migrationen ein und legt Administrator
und Beispieldaten an. Shopify und DHL bleiben ohne Zugangsdaten deaktiviert —
alle übrigen Module laufen vollständig. `docker compose down -v` verwirft alles
wieder.

Der Datenbank-Port wird bewusst **nicht** nach außen veröffentlicht (die App
erreicht die Datenbank über das Compose-Netz). Wer mit `psql` hineinschauen
möchte, entfernt in `docker-compose.yml` die Kommentarzeichen beim `ports`-Block
des `db`-Dienstes.

## Betriebsaufgaben (unabhängig von der Variante)

| Aufgabe | Frequenz | Aufruf |
|---|---|---|
| Shopify-Webhooks verarbeiten | minütlich (nur Variante B) | `/api/cron?task=webhooks` |
| Outbox abarbeiten (Fulfillment, E-Mail, Mail-Anhänge) | minütlich | `/api/cron?task=jobs` |
| Einkaufspostfach abgleichen (Gmail, nur wenn angebunden) | minütlich | `/api/cron?task=mail` |
| KI-Spur: eingehende Mails sichten, Dokumente lesen (Einkaufs-Agent, nur Entwürfe; ohne eingeschaltete Ebene „Einkauf" übersprungen) | minütlich | `/api/cron?task=ki` |
| Bestellabgleich mit Shopify | Variante A: minütlich · B: alle 15 Min | `/api/cron?task=reconcile` |
| Sendungsverfolgung: DHL (Ausgang) und Zulauf über 17TRACK | stündlich | `/api/cron?task=tracking` |
| Support: geänderte Kundentickets aus Help Scout lesen (nur wenn angebunden, sendet nichts) | alle 5 Min | `/api/cron?task=support` |
| Dienste-Wächter (Störungen → Telegram) | alle 5 Min | `/api/cron?task=wache` |
| Aufräumen (Sitzungen, Geräte, Trackingdaten, Benachrichtigungen) | täglich | `/api/cron?task=housekeeping` |
| Finanz-Tageslauf (Verträge, USt-Vorschlag) | täglich | `/api/cron?task=finanzen` |
| Einkaufs-Zusammenfassung (Cockpit je Einkäufer → Telegram) | täglich | `/api/cron?task=einkauf` |
| Sicherheits-Check (Abhängigkeiten, zweiter Faktor, Fehlversuche → Telegram nur bei Befunden) | täglich | `/api/cron?task=sicherheit` |

Weitere Punkte:
- **Bekannte Lücken in Abhängigkeiten:** die CI prüft `npm audit` bei
  jedem Push und jeden Montag; Dependabot öffnet Update-PRs. Rot in der
  Prüfung oder ein roter Punkt „Abhängigkeiten" auf
  `/einstellungen/produktivgang` heißt: PR mergen, Deployment abwarten
  (Entscheidungslog 2026-10-18).
- **Täglicher Sicherheits-Check** (5:40 UTC, seit 2026-11-13): KRNL prüft
  die ausgelieferte Lockfile gegen die Advisory-Datenbank der npm-Registry
  und ein paar Betriebszustände (zweiter Faktor, Startkonto, Fehlversuche,
  Betriebs-Geheimnisse). Nur bei Befunden kommt eine Telegram-Nachricht,
  dann jeden Morgen einmal, bis der Punkt erledigt ist. Abschaltbar unter
  Einstellungen → Benachrichtigungen. Braucht ausgehend
  `registry.npmjs.org`; ist die Registry nicht erreichbar, versucht der Job
  es erneut und meldet sich erst nach dem letzten Fehlversuch als
  fehlgeschlagener Job.
- **Label-Dateien** liegen unter `STORAGE_DIR` (Standard: `./storage`). Bei
  mehreren Instanzen ein gemeinsames Volume mounten oder auf Objektspeicher
  umstellen — DHL hält Labels nur rund drei Tage vor.
- **Datenbank-Backups** einschalten (Supabase: PITR).
- **DHL-Systembenutzer:** Passwort läuft nach 365 Tagen ab — Erinnerung setzen.
- **DHL-Tracking:** läuft über die Parcel DE Tracking API (im Developer-
  Portal für die Produktions-App freischalten lassen — Status „pending"
  heißt: DHL prüft noch). Limit 1.000 Aufrufe à 20 Sendungen pro Tag;
  bei stündlichem Sync reicht das für rund 2.000 offene Sendungen.
  Nur der Rückfall `DHL_TRACKING_API=unified` hat die enge Grenze von
  250 Abfragen pro Tag.
- **17TRACK (Zulauf):** `TRACK17_API_KEY` setzen und im 17TRACK-Dashboard
  die Webhook-Adresse `<ERP_PUBLIC_URL>/api/webhooks/17track` eintragen —
  ohne Webhook kommen Stände nur über den stündlichen Abruf. Jede
  angemeldete Sendung kostet einmalig Kontingent (es zählt die Sendung,
  nicht die Abfrage; Stand auf der Schnittstellen-Seite); ein erschöpftes
  Kontingent meldet der Dienste-Wächter. **Achtung:** auf `*.vercel.app`
  kommt der Push nicht an (17TRACK sendet aus China, die Domain wird dort
  per DNS gefälscht) — Webhook erst mit eigener Domain; die Schnittstellen-
  Seite zeigt „Letzter Webhook-Eingang".
- **Shopify-Zugriff:** Per Schnittstelle kommen nur Orders der letzten 60 Tage
  (`read_all_orders` ist ein geschützter Scope, den Shopify erst nach Antrag
  freigibt). Die ältere Historie kommt aus dem CSV-Export: Integrationen →
  Historie aus Shopify.
