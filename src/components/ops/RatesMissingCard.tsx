import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Card, AdminOnly } from './ui'
import { fmtDay, plural } from './format'
import { focusLink } from './bookingFocus'
import { ratesCounts, ratesHref, type RatesMissing } from '../../lib/ratesMissing'

/** "Sell/buy not put in yet" (Siddharth, 30 Dec: for Admins at Home). F125: bookings where buy, sell or the freight terms are still to be entered, soonest ETA first. Admins only (the database refuses staff). */
export function RatesMissingCard({ rows, to = focusLink('rates') }: { rows: RatesMissing[] | undefined; /** where the whole list opens */ to?: string }) {
  // the bookings list holds freight only, so with NVOCC bookings in it the whole list opens here
  const c = rows && ratesCounts(rows), here = !!c?.nv, [all, setAll] = useState(false)
  return (
    <Card title={<span className="inline-flex items-center gap-2">Sell/buy not put in yet <AdminOnly /></span>} right={rows?.length && !here ? <Link className="ops-link" to={to}>Open list</Link> : undefined}>
      <div className="rkc-pad" data-testid="rates-missing">
        {!c ? <span className="shimmer block h-10 rounded-chip" aria-busy="true" /> : (
          <>
            <p className="text-[28px] font-bold leading-tight text-text">{c.n}</p>
            <p className="text-[12.5px] text-text-muted">{c.n === 1 ? 'Booking' : 'Bookings'}: {[c.buy && `${c.buy} without buy`, c.slot && `${c.slot} without slot cost`, c.sell && `${c.sell} without sell`, c.terms && `${c.terms} without freight terms`].filter(Boolean).join(', ')}. Funds leave their freight out.</p>
            {!!c.nv && <p className="text-[12.5px] text-text-muted">{plural(c.n - c.nv, 'freight booking')}, {plural(c.nv, 'NVOCC booking')}.</p>}
            <ul className="rkc-week-list">{(here && all ? rows! : rows!.slice(0, 3)).map((r) => (
              <li key={r.booking_id}><Link to={ratesHref(r)} className="rkc-week-row" style={{ gridTemplateColumns: '76px minmax(0,1fr)' }}>
                <span className="rkc-week-when">{r.eta ? <>ETA<br />{fmtDay(r.eta, true)}</> : 'No ETA'}</span>
                <span className="min-w-0"><span className="rkc-week-title">{r.ref}{r.customer ? ` · ${r.customer}` : ''}</span><span className="rkc-action-sub">{r.missing.join(', ')}</span></span>
              </Link></li>
            ))}</ul>
            {here && c.n > 3 && <button type="button" className="rkc-link mt-2 inline-block text-[13px]" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : plural(c.n - 3, 'more booking')}</button>}
            {!here && c.n > 3 && <Link to={to} className="rkc-link mt-2 inline-block text-[13px]">{plural(c.n - 3, 'more booking')}</Link>}
          </>
        )}
      </div>
    </Card>
  )
}
