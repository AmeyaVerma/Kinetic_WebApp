import { Link } from 'react-router-dom'
import { Card, AdminOnly } from './ui'
import { fmtDay, plural } from './format'
import { focusLink } from './bookingFocus'
import { ratesCounts, type RatesMissing } from '../../lib/ratesMissing'

/** F125: bookings where buy, sell or the freight terms are still to be entered, soonest ETA first. Admins only (the database refuses staff). */
export function RatesMissingCard({ rows, to = focusLink('rates') }: { rows: RatesMissing[] | undefined; /** where the whole list opens */ to?: string }) {
  const c = rows && ratesCounts(rows)
  return (
    <Card title={<span className="inline-flex items-center gap-2">Buy, sell or freight terms missing <AdminOnly /></span>} right={rows?.length ? <Link className="ops-link" to={to}>Open list</Link> : undefined}>
      <div className="rkc-pad" data-testid="rates-missing">
        {!c ? <span className="shimmer block h-10 rounded-chip" aria-busy="true" /> : (
          <>
            <p className="text-[28px] font-bold leading-tight text-text">{c.n}</p>
            <p className="text-[12.5px] text-text-muted">{c.n === 1 ? 'Booking' : 'Bookings'}: {[c.buy && `${c.buy} without buy`, c.sell && `${c.sell} without sell`, c.terms && `${c.terms} without freight terms`].filter(Boolean).join(', ')}. Funds and profit leave them out.</p>
            <ul className="rkc-week-list">{rows!.slice(0, 3).map((r) => (
              <li key={r.booking_id}><Link to={`/freight/${r.booking_id}?tab=rates`} className="rkc-week-row" style={{ gridTemplateColumns: '76px minmax(0,1fr)' }}>
                <span className="rkc-week-when">{r.eta ? <>ETA<br />{fmtDay(r.eta, true)}</> : 'No ETA'}</span>
                <span className="min-w-0"><span className="rkc-week-title">{r.ref}{r.customer ? ` · ${r.customer}` : ''}</span><span className="rkc-action-sub">{r.missing.join(', ')}</span></span>
              </Link></li>
            ))}</ul>
            {c.n > 3 && <Link to={to} className="rkc-link mt-2 inline-block text-[13px]">{plural(c.n - 3, 'more booking')}</Link>}
          </>
        )}
      </div>
    </Card>
  )
}
