'use client'

export function PrintButton({
  label = 'Drucken',
  title = 'Öffnet den Druckdialog des Browsers für diese Seite.',
}: {
  label?: string
  /** Hinweis beim Überfahren — der Standard stimmt für jede Druckseite. */
  title?: string
}) {
  return (
    <button title={title} className="primary" type="button" onClick={() => window.print()}>
      {label}
    </button>
  )
}
