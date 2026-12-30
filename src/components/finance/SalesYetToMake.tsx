import { useShowAll } from '../../lib/exportAll'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ops/ui'
import { fmtDay, plural } from '../ops/format'
import { connectTo, salesNeed, toMakeNow, type ToMake } from '../../lib/myWork'

/** Bookings with a line or vendor invoice that no sales invoice covers yet (Siddharth, 23 Dec, SQL 2920), counted from the day it was uploaded. */
export interface SalesToMake extends ToMake { line: string | null; since: string; days: number }
/** Only the bookings that still need a sales invoice; the others are billed and their purchases only have to be connected (SQL 4037). */
export const stillToBill = <T extends SalesToMake>(rows: T[] | null | undefined): T[] => (rows ?? []).filter((r) => salesNeed(r).make)

/** undefined while loading, null when this person may not see purchases (the card then hides). */
export function useSalesYetToMake(enabled = true): SalesToMake[] | null | undefined {
  const [rows, setRows] = useState<SalesToMake[] | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setRows(null); return }
    let live = true
    const read = () => void Promise.resolve(supabase.rpc('sales_yet_to_make')).then(({ data, error }) => { if (live) setRows(error || !data ? null : toMakeNow(data as SalesToMake[])) }, () => { if (live) setRows(null) })
    read()
    window.addEventListener('purchase-docs-changed', read)
    return () => { live = false; window.removeEventListener('purchase-docs-changed', read) }
  }, [enabled])
  return enabled ? rows : null
}

const what = (r: SalesToMake) => { const { make, connect, on } = salesNeed(r); return make ? [make.freight && '1 line freight', make.local && plural(make.local, 'line local'), make.other && plural(make.other, r.ff_id ? 'other purchase' : 'vendor invoice')].filter(Boolean).join(', ') : `Billed already: connect ${plural(connect, r.other ? 'purchase invoice' : 'line invoice')} to ${connectTo(on)}` }

export function SalesYetToMakeCard({ rows, className = '', max = 5 }: { rows: SalesToMake[] | null | undefined; className?: string; max?: number }) {
  const [all, setAll] = useShowAll()
  if (rows === null) return null
  const open = stillToBill(rows).length, sorted = rows && [...rows].sort((a, b) => Number(!salesNeed(a).make) - Number(!salesNeed(b).make)), shown = all ? sorted : sorted?.slice(0, max)
  return (
    <Card className={className} title={<span className="inline-flex items-center gap-2">{rows && rows.length > 0 && !open ? 'Line invoices to connect' : 'Sales invoices yet to be made'}{rows && rows.length > 0 && <span className="rkc-pill rkc-pill-warn">{open || rows.length}</span>}</span>}
      right={<span className="text-xs text-text-muted">From the day the purchase came in</span>}>
      <div className="rkc-pad" data-testid="sales-yet-to-make">
        {!shown ? <span className="shimmer block h-10 rounded-chip" aria-busy="true" /> : !shown.length ? <p className="rkc-muted">Every purchase invoice has its sales invoice.</p> : (
          <ul className="rkc-week-list !mt-0">
            {shown.map((r) => { const make = !!salesNeed(r).make, then = make ? 'new=sales' : 'connect=1'; return (
              <li key={r.ref}><Link to={r.ff_id ? `/freight/${r.ff_id}?tab=invoicing&${then}` : `/nvocc/${encodeURIComponent(r.booking_ref ?? r.ref)}?tab=invoicing&${then}`} className="rkc-week-row" style={{ gridTemplateColumns: '76px minmax(0, 1fr) auto' }} title={make ? 'Make the sales invoice on this booking' : 'Connect the line invoices to the sales invoice on this booking'}>
                <span className="rkc-week-when">Since<br />{fmtDay(r.since, true)}</span>
                <span className="min-w-0"><span className="rkc-week-title">{r.ref}{r.customer ? ` · ${r.customer}` : ''}</span><span className="rkc-action-sub sm:truncate">{[what(r), r.line].filter(Boolean).join(' · ')}</span></span>
                <span className={`rkc-pill rkc-pill-${make && r.days > 0 ? 'danger' : 'warn'}`}>{!make ? 'To connect' : r.days <= 0 ? 'Due today' : `${plural(r.days, 'day')} overdue`}</span>
              </Link></li>
            ) })}
          </ul>
        )}
        {rows && rows.length > max && <button type="button" className="rkc-link mt-2 text-[13px]" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${rows.length - max} more`}</button>}
      </div>
    </Card>
  )
}
