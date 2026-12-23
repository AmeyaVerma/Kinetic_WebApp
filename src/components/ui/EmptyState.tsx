import type { ReactNode } from 'react'
import { EmptyArt, type EmptyArtKind } from './Moments'

/** An empty list that says what to do next, e.g. "No bookings yet. Create booking" (Launch kit E2). Put it in a table as <tr><td colSpan><EmptyState/></td></tr>, or alone in a card. */
export function EmptyState({ title, hint, action, art }: { title: string; hint?: string; action?: ReactNode; /** a calm picture above the words */ art?: EmptyArtKind }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-5 py-10 text-center">
      {art && <EmptyArt kind={art} />}
      {/* motion 20 (RKS): title, hint and button rise in one after another */}
      <p className="m-rise text-sm font-semibold text-heading">{title}</p>
      {hint && <p className="m-rise max-w-sm text-xs text-muted" style={{ animationDelay: '60ms' }}>{hint}</p>}
      {action && <div className="m-rise mt-2" style={{ animationDelay: '100ms' }}>{action}</div>}
    </div>
  )
}
