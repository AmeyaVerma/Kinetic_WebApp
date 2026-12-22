import { Link } from 'react-router-dom'
import { Card } from './ui'
import { fmtDay } from './format'
import type { Fx } from './OpsHome'

/** home_fx_rate also answers the previous rate and who entered the latest one; only these extra fields are read here. */
type FxItem = Fx['items'][number] & { prev_rate?: number | string | null; prev_date?: string | null; entered_by?: string | null }

const rupees = (n: number | string) => `₹${Number(n).toFixed(2)}`

/**
 * Home (Ameya 21 Dec): the exchange rate as a card beside "Not booked in Zoho yet". The whole card opens Accounts > Exchange rates.
 * USD first, with the change from the rate before it; any other currency the company keeps sits under it in one short line each.
 * While the rate loads the card keeps its final height (no jump); if the rate cannot be read it says so instead of hiding.
 */
export function FxRateCard({ fx, className = '', readOnly = false }: { fx: Fx | null | undefined; className?: string; /** The figure only, with no way to the entry page (simple view, 22 Dec). */ readOnly?: boolean }) {
  const to = '/accounts?tab=fx'
  const items = (fx?.items ?? []) as FxItem[]
  const u = items.find((i) => i.currency === 'USD')
  const others = items.filter((i) => i.currency !== 'USD').slice(0, 3)
  const fresh = !!fx && !!u && u.rate_date === fx.today
  const diff = u && u.prev_rate != null && Number(u.prev_rate) > 0 ? Number(u.rate) - Number(u.prev_rate) : null

  let body
  if (fx === undefined) {
    body = (
      <div className="rkc-pad" aria-busy="true">
        <span className="shimmer block h-4 w-24 rounded-chip" />
        <span className="shimmer mt-2 block h-8 w-32 rounded-chip" />
        <span className="shimmer mt-2 block h-4 w-40 rounded-chip" />
      </div>
    )
  } else if (fx === null) {
    body = <p className="rkc-pad rkc-muted">The rate could not be read just now.{readOnly ? '' : ' Open Exchange rates to see it.'}</p>
  } else if (!u) {
    body = (
      <div className="rkc-pad">
        <p className="text-[12.5px] text-text-muted">USD to INR</p>
        <p className="text-[28px] font-bold leading-tight text-warning">Not entered</p>
        <p className="text-[12.5px] text-text-muted">No USD rate is saved yet.</p>
      </div>
    )
  } else {
    body = (
      <div className="rkc-pad">
        <p className="text-[12.5px] text-text-muted">USD to INR</p>
        <p className={`text-[28px] font-bold leading-tight tabular-nums ${fresh ? 'text-text' : 'text-warning'}`}>{rupees(u.rate)}</p>
        <p className="text-[12.5px] text-text-muted">
          {fresh ? `Today, ${fmtDay(u.rate_date)}` : `Last rate, ${fmtDay(u.rate_date)}`}
          {diff !== null && Math.abs(diff) >= 0.005 && u.prev_date ? ` · ${diff > 0 ? 'up' : 'down'} ₹${Math.abs(diff).toFixed(2)} from ${fmtDay(u.prev_date)}` : ''}
          {diff !== null && Math.abs(diff) < 0.005 && u.prev_date ? ` · same as ${fmtDay(u.prev_date)}` : ''}
        </p>
        {!fresh && <p className="mt-2"><span className="rkc-pill rkc-pill-warn">Today's rate not entered</span></p>}
        {others.length > 0 && (
          <ul className="mt-3 space-y-1 border-t border-border pt-2 text-[12.5px]">
            {others.map((o) => (
              <li key={o.currency} className="flex justify-between gap-2"><span className="text-text-muted">{o.currency}</span><span className="tabular-nums text-text">{rupees(o.rate)}</span></li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  if (readOnly) return <Card title="Exchange rate" className={className}><div data-testid="home-fx-card">{body}</div></Card>
  return (
    <Card title="Exchange rate" right={<Link className="ops-link" to={to}>Exchange rates</Link>} className={className}>
      <Link to={to} className="block rounded-b-card text-inherit no-underline transition-colors hover:bg-accent-tint focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2"
        aria-label="Open exchange rates" data-testid="home-fx-card">
        {body}
      </Link>
    </Card>
  )
}
