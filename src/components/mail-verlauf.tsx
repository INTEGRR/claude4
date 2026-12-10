import Link from 'next/link'
import { Badge, Card } from '@/components/ui'
import {
  mailsZuBeleg,
  mailsZuKunde,
  type SystemMail,
} from '@/modules/integrationen/mail-verlauf'
import { dateTime } from '@/modules/shared/format'
import {
  type MailBelegModell,
  anlassLabel,
  belegPfad,
  mailText,
} from '@/modules/shared/mail-verlauf'

const EMPFAENGER_HINWEIS: Record<string, string> = {
  intern: 'intern',
  lieferant: 'Lieferant',
}

/**
 * „E-Mails vom System": was KRNL von sich aus zu diesem Beleg (oder an diesen
 * Kunden) verschickt hat — wann, an wen, mit welchem Inhalt. Nur Anzeige;
 * geschrieben wird der Verlauf von sendMail (system_mails, 0163).
 *
 * Mit `modell`/`recordId` die Mails des Belegs samt der fachlich zugehörigen
 * Belege, mit `partnerId` alle Mails an den Kunden (Kunden-Cockpit).
 */
export async function MailVerlauf(
  props: { modell: MailBelegModell; recordId: string } | { partnerId: string },
) {
  const amKunden = 'partnerId' in props
  const mails = amKunden
    ? await mailsZuKunde(props.partnerId)
    : await mailsZuBeleg(props.modell, props.recordId)
  const eigenerBeleg = amKunden ? null : props.recordId

  return (
    <Card
      title="E-Mails vom System"
      actions={<span className="mono-label">{mails.length === 1 ? '1 E-Mail' : `${mails.length} E-Mails`}</span>}
    >
      {mails.length === 0 ? (
        <span className="muted small">
          {amKunden
            ? 'KRNL hat diesem Kunden noch keine E-Mail geschickt.'
            : 'Zu diesem Beleg hat KRNL noch keine E-Mail verschickt.'}
        </span>
      ) : (
        <ul className="mailverlauf">
          {mails.map((m) => (
            <MailZeile key={m.id} mail={m} belegZeigen={m.record_id !== eigenerBeleg} />
          ))}
        </ul>
      )}
    </Card>
  )
}

function MailZeile({ mail, belegZeigen }: { mail: SystemMail; belegZeigen: boolean }) {
  const pfad = belegPfad(mail.modell, mail.record_id)
  return (
    <li>
      <details>
        <summary title="Klappt den Inhalt der E-Mail auf.">
          <span className="mailverlauf-kopf">
            <Badge state={mail.status} kind="system_mail" />
            <strong>{mail.betreff}</strong>
            {EMPFAENGER_HINWEIS[mail.empfaenger] && (
              <span className="badge neutral">{EMPFAENGER_HINWEIS[mail.empfaenger]}</span>
            )}
          </span>
          <span className="meta">
            {dateTime(mail.created_at)} · an {mail.an} · {anlassLabel(mail.anlass)}
            {belegZeigen && mail.beleg_nummer && <> · {mail.beleg_nummer}</>}
          </span>
        </summary>
        <div className="mailverlauf-inhalt">
          {mail.status === 'nicht_versendet' && (
            <p className="small" style={{ color: 'var(--warn)' }}>
              Diese E-Mail ist nicht beim Empfänger angekommen: {mail.fehler ?? 'der Mailversand war nicht eingerichtet'}.
            </p>
          )}
          {mail.status === 'fehler' && (
            <p className="small" style={{ color: 'var(--danger)' }}>
              Der Maildienst hat die E-Mail abgelehnt: {mail.fehler ?? 'unbekannter Fehler'}
            </p>
          )}
          {mail.html === null ? (
            <p className="muted small">
              Der Inhalt wurde damals noch nicht gespeichert (E-Mail von vor dem Mailverlauf).
            </p>
          ) : (
            <div className="mailverlauf-text">{mailText(mail.html)}</div>
          )}
          {mail.anhaenge.length > 0 && (
            <p className="muted small">Anhang: {mail.anhaenge.join(', ')}</p>
          )}
          {belegZeigen && pfad && (
            <p className="small">
              <Link href={pfad}>Zum Beleg {mail.beleg_nummer ?? ''}</Link>
            </p>
          )}
        </div>
      </details>
    </li>
  )
}
