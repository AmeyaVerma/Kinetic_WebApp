import { useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Card, Skel } from './ui'
import { isLive, type OpsBooking } from './data'
import { fmtDay, plural } from './format'
import { containersByCustomer } from '../../lib/simpleBookings'

/**
 * The three cards over the simple bookings list (Siddharth, 22 Dec: "let his cards show, open bookings, total no of containers per customer, and
 * recent 5 bookings card so he can open"). Open means not closed and not cancelled; containers are counted on those bookings.
 * On a phone they stay short so the list is near: open bookings on one line, the top three customers, and the five bookings side by side.
 */
type Row = OpsBooking & { bookedOn: string }

export function SimpleBookingCards({ rows, onOpenBookings, onCustomer, onBooking }: {
  rows: Row[] | undefined; onOpenBookings: () => void; onCustomer: (key: string) => void; onBooking: (b: Row) => void
}) {
  const [all, setAll] = useState(false)
  const live = useMemo(() => rows?.filter(isLive), [rows])
  const customers = useMemo(() => (live ? containersByCustomer(live) : undefined), [live])
  const recent = useMemo(() => rows?.filter((b) => !b.cancelled).slice(0, 5), [rows])
  const boxes = customers?.reduce((t, c) => t + c.containers, 0) ?? 0
  const top = customers?.[0]?.containers || 1
  const n = (type: string) => live?.filter((b) => b.type === type).length ?? 0
  return (
    <div className="grid gap-2.5 md:gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1.9fr)]" data-testid="simple-cards">
      <Card className="min-w-0">
        <button type="button" onClick={onOpenBookings} disabled={!live} data-testid="simple-open"
          className="flex h-full w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-accent-tint lg:flex-col lg:items-start lg:gap-1 lg:py-4">
          <span className="text-[14px] font-semibold text-text">Open bookings</span>
          <span className="text-[26px] font-bold leading-none tabular-nums text-text lg:mt-2 lg:text-[40px]">{live ? live.length : '–'}</span>
          <span className="ml-auto flex items-center gap-1 text-[12.5px] text-text-muted lg:ml-0 lg:mt-1">{live ? `${n('Import')} import · ${n('Export')} export` : ''}<ChevronRight size={14} aria-hidden="true" /></span>
        </button>
      </Card>

      <Card className="min-w-0">
        <div className="px-4 py-2.5 lg:py-3.5" data-testid="simple-containers">
          <p className="flex items-baseline justify-between gap-2"><span className="text-[14px] font-semibold text-text">Containers per customer</span>
            {customers && <span className="whitespace-nowrap text-[12.5px] text-text-muted"><b className="tabular-nums text-text">{boxes}</b> on open bookings</span>}</p>
          {!customers ? <div className="mt-2 space-y-2"><Skel h={16} /><Skel h={16} /><Skel h={16} /></div>
            : !customers.length ? <p className="mt-2 text-[13px] text-text-muted">No open booking.</p> : (
              <>
                <ul className={`mt-1 ${all ? 'max-h-[18rem] overflow-y-auto' : ''}`}>
                  {(all ? customers : customers.slice(0, 5)).map((c, i) => (
                    <li key={c.key || '-'} className={!all && i > 2 ? 'max-lg:hidden' : ''}>
                      <button type="button" onClick={() => onCustomer(c.key)} title={`${c.name}: ${plural(c.bookings, 'open booking')}`}
                        className="relative flex max-md:!min-h-[32px] w-full items-center gap-2 rounded-chip px-2 py-1 text-left text-[13px] hover:bg-accent-tint">
                        <span aria-hidden="true" className="absolute inset-y-0.5 left-0 rounded-chip bg-accent-tint" style={{ width: `${Math.max(2, (c.containers / top) * 100)}%` }} />
                        <span className="relative min-w-0 flex-1 truncate text-text">{c.name}</span>
                        <span className="relative font-semibold tabular-nums text-text">{c.containers}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {customers.length > 3 && <button type="button" className={`mt-0.5 px-2 max-md:!min-h-[32px] text-[12.5px] font-semibold text-accent hover:underline ${customers.length <= 5 ? 'lg:hidden' : ''}`} onClick={() => setAll(!all)}>
                  {all ? 'Show fewer' : `All ${customers.length} customers`}</button>}
              </>
            )}
        </div>
      </Card>

      <Card className="min-w-0 max-lg:!rounded-none max-lg:!border-0 max-lg:!bg-transparent max-lg:!shadow-none max-lg:before:hidden max-lg:after:hidden max-lg:![backdrop-filter:none]">
        <div className="lg:px-4 lg:py-3.5" data-testid="simple-recent">
          <p className="text-[14px] font-semibold text-text max-lg:px-1">Recent bookings</p>
          {!recent ? <div className="mt-2 space-y-2"><Skel h={16} /><Skel h={16} /><Skel h={16} /></div> : (
            <ul className="mt-1.5 flex snap-x gap-2 overflow-x-auto pb-1 lg:block lg:overflow-visible lg:pb-0">
              {recent.map((b) => (
                <li key={b.id} className="w-[13.5rem] shrink-0 snap-start lg:w-auto">
                  <button type="button" onClick={() => onBooking(b)} aria-label={`Open ${b.ref}`}
                    className="block w-full rounded-card border border-border bg-surface px-3 py-2 text-left hover:bg-accent-tint lg:flex lg:items-center lg:gap-3 lg:rounded-chip lg:!border-0 lg:!bg-transparent lg:!shadow-none lg:px-2 lg:py-[5px] lg:hover:!bg-accent-tint">
                    <span className="flex items-baseline gap-2 lg:w-[9.5rem] lg:shrink-0"><span className="mono text-[12px] font-semibold text-text">{b.ref}</span><span className="ml-auto whitespace-nowrap text-[11.5px] tabular-nums text-text-muted lg:hidden">{fmtDay(b.bookedOn)}</span></span>
                    <span className="block min-w-0 truncate text-[13px] text-text max-lg:mt-0.5 max-lg:font-semibold lg:flex-1">{b.customer || '—'}</span>
                    <span className="block truncate whitespace-nowrap text-[12px] tabular-nums text-text-muted">ETA {fmtDay(b.eta)}<span className="lg:hidden"> · {b.pod || '—'}</span></span>
                    <span className="hidden text-[12.5px] font-semibold text-accent lg:block">Open</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </div>
  )
}
