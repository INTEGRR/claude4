import Link from 'next/link'
import type { ReactNode } from 'react'

/**
 * Ein Link, wenn die Rolle das Ziel sehen darf — sonst derselbe Text ohne
 * Link (Werker-Sicht, Entscheidungslog 2026-11-29). Lager- und
 * Fertigungsmitarbeiter sehen auf ihren Belegen weiter, WELCHER Artikel
 * gemeint ist; der Klick auf eine Seite, die ihnen gesperrt ist, endete nur
 * auf „dafür fehlt die Berechtigung".
 */
export function BereichsLink({
  darf,
  href,
  className,
  children,
}: {
  darf: boolean
  href: string
  className?: string
  children: ReactNode
}) {
  if (!darf) return className ? <span className={className}>{children}</span> : children
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  )
}
