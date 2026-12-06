import Form from 'next/form'

/**
 * Suchfeld über einer Liste (Schritt 5, Entscheidungslog 2026-12-06): ein
 * GET-Formular im Stil der bestehenden Suchen. Alle übrigen Parameter der
 * Adresse (Schilder, Seitengröße) reisen als versteckte Felder mit; eine
 * neue Suche beginnt auf Seite 1. Ausgewertet wird mit `textPasst`
 * (src/modules/shared/schnellsuche.ts) — jedes Wort muss vorkommen.
 */
export function Schnellsuche({
  pfad,
  params,
  name = 'q',
  platzhalter,
  beschriftung = 'Suche',
}: {
  pfad: string
  params: Record<string, string | string[] | undefined>
  /** Parameter in der Adresse — `q`, auf /versand für die Sendungen `sq`. */
  name?: string
  platzhalter: string
  beschriftung?: string
}) {
  const wert = Array.isArray(params[name]) ? (params[name] as string[])[0] : ((params[name] as string | undefined) ?? '')
  const behalten = Object.entries(params).flatMap(([k, v]) =>
    k === name || k === 'seite' || v === undefined ? [] : (Array.isArray(v) ? v : [v]).filter((x) => x !== '').map((x) => [k, x] as const),
  )
  return (
    <Form action={pfad} className="actions schnellsuche" style={{ gap: 6 }} scroll={false}>
      <span className="mono-label">{beschriftung}</span>
      {behalten.map(([k, v]) => (
        <input key={`${k}=${v}`} type="hidden" name={k} value={v} />
      ))}
      <input type="search" name={name} defaultValue={wert} placeholder={platzhalter} aria-label={`${beschriftung}: ${platzhalter}`} maxLength={200} style={{ width: 220 }} />
      <button className="small" type="submit" title="Sucht in den Textspalten der Liste — jedes Wort muss vorkommen.">
        Suchen
      </button>
    </Form>
  )
}
