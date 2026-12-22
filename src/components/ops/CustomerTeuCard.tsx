import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Skel } from './ui'
import { loadBookings } from './data'
import { isoDay, plural } from './format'
import { bookingDate, monthName, monthsOf, teuByCustomer, type TeuRow } from '../../lib/simpleBookings'
import { loadRequestDates } from '../../lib/bookingOrder'
import { useBackState } from '../../lib/backState'
import { PeriodPick } from './PeriodPick'

/**
 * TEUs per customer on the simple MNR page, by month or overall (Siddharth, 22 Dec: "add an option for monthly and overall wherever tues per
 * customer is overall", then "actually move teus per customer to mnr"). What counts is in lib/simpleBookings.ts: every booking, import and export,
 * open and closed, not cancelled. The two totals beside it count import containers on open bookings only, so the card says what it counts.
 * A customer opens the bookings counted on Bookings; Back returns here with the same choice.
 */
export function CustomerTeuCard({ className = '' }: { className?: string }) {
  const nav = useNavigate()
  const [rows, setRows] = useState<TeuRow[] | null | undefined>(undefined)
  const [all, setAll] = useBackState('mnr.teuAll', false)
  const [picked, setPicked] = useBackState('mnr.teuMonth', '')
  useEffect(() => {
    let live = true
    Promise.all([loadBookings(), loadRequestDates()]).then(([b, dates]) => {
      if (live) setRows(b.map((x) => ({ ...x, month: isoDay(bookingDate(dates.get(x.id), x.created))?.slice(0, 7) ?? '' })))
    }, () => { if (live) setRows(null) })
    return () => { live = false }
  }, [])
  const months = useMemo(() => monthsOf((rows ?? []).filter((b) => !b.cancelled)), [rows])
  const month = rows && !months.includes(picked) ? '' : picked
  const t = useMemo(() => (rows ? teuByCustomer(rows, month) : undefined), [rows, month])
  const customers = t?.customers
  const top = customers?.[0]?.teu || 1
  const open = (key: string) => nav(`/freight?${new URLSearchParams({ customer: key, ...(month ? { month } : {}) })}`)
  return (
    <section className={`overflow-hidden rounded-card border border-border bg-surface px-5 py-4 shadow-card max-sm:px-4 ${className}`} data-testid="simple-teu">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="text-[14px] font-semibold text-text">TEUs per customer</h2>
        <PeriodPick value={month} months={months} onChange={setPicked} />
      </div>
      <p className="pt-1 text-[32px] font-bold leading-tight tabular-nums text-text">{t ? t.teu : '–'} <span className="text-[14px] font-medium text-text-muted">TEU {month ? `in ${monthName(month)}` : 'overall'}</span></p>
      <p className="pt-1 text-[12.5px] text-text-muted">{month ? `Booked in ${monthName(month)}` : 'All bookings'}, import and export, open and closed</p>
      {rows === null ? <p className="mt-2 text-[13px] text-danger">The bookings could not be read. Reload to try again.</p>
        : !customers ? <div className="mt-3 space-y-2"><Skel h={16} /><Skel h={16} /><Skel h={16} /></div>
        : !customers.length ? <p className="mt-2 text-[13px] text-text-muted">No booking yet.</p> : (
          <>
            <ul className={`mt-2 ${all ? 'max-h-[18rem] overflow-y-auto' : ''}`}>
              {(all ? customers : customers.slice(0, 5)).map((c) => (
                <li key={c.key || '-'}>
                  <button type="button" onClick={() => open(c.key)} title={`${c.name}: ${plural(c.bookings, 'booking')}`}
                    className="relative flex max-md:!min-h-[36px] w-full items-center gap-2 rounded-chip px-2 py-1 text-left text-[13px] hover:bg-accent-tint">
                    <span aria-hidden="true" className="absolute inset-y-0.5 left-0 rounded-chip bg-accent-tint" style={{ width: `${Math.max(2, (c.teu / top) * 100)}%` }} />
                    <span className="relative min-w-0 flex-1 truncate text-text">{c.name}</span>
                    <span className="relative font-semibold tabular-nums text-text">{c.teu}</span>
                  </button>
                </li>
              ))}
            </ul>
            {customers.length > 5 && <button type="button" className="mt-0.5 px-2 text-[12.5px] font-semibold text-accent hover:underline max-md:!min-h-[32px]" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `All ${customers.length} customers`}</button>}
            {t.unsized > 0 && <p className="mt-0.5 px-2 text-[12px] text-text-muted">{plural(t.unsized, 'container')} with no size on the booking, not in the TEU.</p>}
          </>
        )}
    </section>
  )
}
