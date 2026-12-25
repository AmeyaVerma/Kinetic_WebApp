import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, Sun } from 'lucide-react'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'
import { useWeeklyReader } from '../../lib/weeklyCheck'
import { MORNING_PATH, stateLine, useMorning } from '../../lib/morning'

let known: string | null = null // the reader, once the database has said so: the button is there at once the next time the box opens

/**
 * "Morning summary" at the top of the reader's own to-do box and My page (M1). Always there, never ticked off: it opens today's list.
 * The red dot stays until he has opened that day's summary. Nobody else gets the button, and the database gives them nothing.
 */
export function MorningButton({ card = false, onOpen }: { card?: boolean; onOpen?: () => void }) {
  const me = useAuthStore((s) => s.session?.user.id ?? null)
  const rks = useCompanyKind() === 'rks'
  const reader = useWeeklyReader()
  const { report, rows, status, load } = useMorning()
  if (reader && me) known = me
  const show = rks && !!me && (reader || (reader === null && known === me))
  useEffect(() => { if (reader) void load() }, [reader, load])
  if (!show) return null
  const open = rows.filter((r) => r.state === 'open')
  const line = status === 'idle' ? 'Reading…' : status === 'error' && !report ? 'Could not be read. Open it to try again' : stateLine(report, open.length, open.filter((r) => r.is_today).length)
  const fresh = !!report && !report.opened_at
  return (
    <Link to={MORNING_PATH} onClick={onOpen} data-testid="morning-summary-button"
      className={`flex min-h-[52px] w-full items-center gap-3 bg-surface no-underline transition-colors hover:bg-accent-tint focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 ${card ? 'mb-4 rounded-card border border-border px-5 py-3 shadow-card' : 'border-b border-border px-4 py-2.5'}`}>
      <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-tint text-accent"><Sun size={17} aria-hidden="true" />
        {fresh && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface bg-danger" data-testid="morning-dot" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-fs-body font-semibold text-text">Morning summary{fresh && <span className="sr-only">, not opened yet</span>}</span>
        <span className="block text-fs-caption text-text-muted">{line}</span>
      </span>
      <ChevronRight size={16} className="shrink-0 text-text-muted" aria-hidden="true" />
    </Link>
  )
}
