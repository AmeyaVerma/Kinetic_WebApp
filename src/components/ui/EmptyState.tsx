import type { ReactNode } from 'react'

/** An empty list that says what to do next, e.g. "No bookings yet. Create booking" (Launch kit E2). Put it in a table as <tr><td colSpan><EmptyState/></td></tr>, or alone in a card. */
export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-5 py-10 text-center">
      <p className="text-sm font-semibold text-heading">{title}</p>
      {hint && <p className="max-w-sm text-xs text-muted">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
