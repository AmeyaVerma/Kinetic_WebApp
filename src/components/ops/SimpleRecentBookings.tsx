import { useMemo } from 'react'
import { Skel } from './ui'
import type { OpsBooking } from './data'
import { fmtDay } from './format'

/**
 * The last five bookings, side by side over the simple bookings list (Siddharth, 22 Dec: "recent 5 bookings card so he can open"). On a phone the
 * row scrolls sideways. It is all that stands over the list: he took Open bookings off and moved TEUs per customer to MNR (CustomerTeuCard).
 */
type Row = OpsBooking & { bookedOn: string }

export function SimpleRecentBookings({ rows, onBooking }: { rows: Row[] | undefined; onBooking: (b: Row) => void }) {
  const recent = useMemo(() => rows?.filter((b) => !b.cancelled).slice(0, 5), [rows])
  if (recent && !recent.length) return null
  return (
    <section data-testid="simple-recent">
      <h2 className="px-1 text-[14px] font-semibold text-text">Recent bookings</h2>
      <ul className="mt-1.5 flex snap-x gap-2 overflow-x-auto pb-1 lg:gap-3 lg:overflow-visible lg:pb-0">
        {!recent ? [0, 1, 2, 3, 4].map((i) => <li key={i} className="w-[13.5rem] shrink-0 rounded-card border border-border bg-surface px-3 py-2 lg:w-0 lg:flex-1"><Skel h={14} /><Skel h={14} className="mt-2" /></li>)
          : recent.map((b) => (
            <li key={b.id} className="w-[13.5rem] shrink-0 snap-start lg:w-0 lg:min-w-0 lg:flex-1">
              <button type="button" onClick={() => onBooking(b)} aria-label={`Open ${b.ref}`}
                className="block w-full rounded-card border border-border bg-surface px-3 py-2 text-left hover:bg-accent-tint lg:px-4 lg:py-3">
                <span className="flex items-baseline gap-2"><span className="mono truncate text-[12px] font-semibold text-text">{b.ref}</span><span className="ml-auto whitespace-nowrap text-[11.5px] tabular-nums text-text-muted">{fmtDay(b.bookedOn)}</span></span>
                <span className="mt-0.5 block truncate text-[13px] font-semibold text-text">{b.customer || '—'}</span>
                <span className="block truncate text-[12px] tabular-nums text-text-muted">ETA {fmtDay(b.eta)} · {b.pod || '—'}</span>
              </button>
            </li>
          ))}
      </ul>
    </section>
  )
}
