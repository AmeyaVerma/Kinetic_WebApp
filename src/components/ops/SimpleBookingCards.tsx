import { useMemo, useState } from 'react'
import { Card, Skel } from './ui'
import type { OpsBooking } from './data'
import { fmtDay, isoDay, plural } from './format'
import { monthName, monthsOf, teuByCustomer } from '../../lib/simpleBookings'
import { useBackState } from '../../lib/backState'
import { PeriodPick } from './PeriodPick'

/**
 * The two cards over the simple bookings list: TEUs per customer, by month or overall, and the last five bookings (Siddharth, 22 Dec: "remove the
 * open bookings, move teus per customer to bookings, add an option for monthly and overall"; before that "recent 5 bookings card so he can open").
 * What counts is in lib/simpleBookings.ts. On a phone they stay short so the list is near: the top three customers, and the five bookings side by side.
 */
type Row = OpsBooking & { bookedOn: string }

export function SimpleBookingCards({ rows, onCustomer, onBooking }: {
  rows: Row[] | undefined; onCustomer: (key: string, month: string) => void; onBooking: (b: Row) => void
}) {
  const [all, setAll] = useState(false)
  const [picked, setPicked] = useBackState('simple-bookings.teuMonth', '')
  const dated = useMemo(() => rows?.map((b) => ({ ...b, month: isoDay(b.bookedOn)?.slice(0, 7) ?? '' })), [rows])
  const months = useMemo(() => monthsOf((dated ?? []).filter((b) => !b.cancelled)), [dated])
  const month = dated && !months.includes(picked) ? '' : picked
  const t = useMemo(() => (dated ? teuByCustomer(dated, month) : undefined), [dated, month])
  const customers = t?.customers
  const recent = useMemo(() => rows?.filter((b) => !b.cancelled).slice(0, 5), [rows])
  const top = customers?.[0]?.teu || 1
  return (
    <div className="grid gap-2.5 md:gap-3 lg:grid-cols-2" data-testid="simple-cards">
      <Card className="min-w-0">
        <div className="px-4 py-2.5 lg:py-3.5" data-testid="simple-teu">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <p className="text-[14px] font-semibold text-text">TEUs per customer</p>
            {t && <p className="whitespace-nowrap text-[12.5px] text-text-muted max-md:ml-auto"><b className="tabular-nums text-text">{t.teu}</b> TEU {month ? `in ${monthName(month)}` : 'overall'}</p>}
            <div className="max-md:w-full md:ml-auto"><PeriodPick value={month} months={months} onChange={setPicked} /></div>
          </div>
          {!customers ? <div className="mt-2 space-y-2"><Skel h={16} /><Skel h={16} /><Skel h={16} /></div>
            : !customers.length ? <p className="mt-2 text-[13px] text-text-muted">No booking yet.</p> : (
              <>
                <ul className={`mt-1.5 ${all ? 'max-h-[18rem] overflow-y-auto' : ''}`}>
                  {(all ? customers : customers.slice(0, 5)).map((c, i) => (
                    <li key={c.key || '-'} className={!all && i > 2 ? 'max-lg:hidden' : ''}>
                      <button type="button" onClick={() => onCustomer(c.key, month)} title={`${c.name}: ${plural(c.bookings, 'booking')}`}
                        className="relative flex max-md:!min-h-[32px] w-full items-center gap-2 rounded-chip px-2 py-1 text-left text-[13px] hover:bg-accent-tint">
                        <span aria-hidden="true" className="absolute inset-y-0.5 left-0 rounded-chip bg-accent-tint" style={{ width: `${Math.max(2, (c.teu / top) * 100)}%` }} />
                        <span className="relative min-w-0 flex-1 truncate text-text">{c.name}</span>
                        <span className="relative font-semibold tabular-nums text-text">{c.teu}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {customers.length > 3 && <button type="button" className={`mt-0.5 px-2 max-md:!min-h-[32px] text-[12.5px] font-semibold text-accent hover:underline ${customers.length <= 5 ? 'lg:hidden' : ''}`} onClick={() => setAll(!all)}>
                  {all ? 'Show fewer' : `All ${customers.length} customers`}</button>}
                {t.unsized > 0 && <p className="mt-0.5 px-2 text-[12px] text-text-muted">{plural(t.unsized, 'container')} with no size on the booking, not in the TEU.</p>}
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
