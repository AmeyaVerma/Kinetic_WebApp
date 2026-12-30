import { useShowAll } from '../../lib/exportAll'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ops/ui'
import { fmtDay, plural } from '../ops/format'

/**
 * Invoices where the customer cut TDS and their declaration is not in (Siddharth, 30 Dec: "a small card on the invoicing page ... number of TDS
 * declarations pending", for staff and the MD view). The declaration is due 3 days after the Tax Invoice; from then on the customer's next
 * Tax Invoice waits (SQL 4056). Same rows as the report "TDS declaration not received".
 */
export interface TdsPending { id: string; no: string; party: string; ff: string | null; booking: string | null; ref: string | null; currency: string; tds: number; /** null: still a proforma, so the 3 days have not begun */ due: string | null; days: number }
interface Gap { invoice_id: string; invoice_ref: string | null; party_name: string | null; currency: string; tds: number; missing: string[] | null; ff_shipment_id: string | null; booking_ref: string | null }
const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** undefined while loading, null when this person may not see it. */
export function useTdsPending(enabled = true): TdsPending[] | null | undefined {
  const [rows, setRows] = useState<TdsPending[] | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setRows(null); return }
    let live = true
    void (async () => {
      const { data, error } = await supabase.rpc('rks_pay_gaps', { p_include_test: false })
      if (error) { if (live) setRows(null); return }
      const gaps = ((data as Gap[] | null) ?? []).filter((g) => g.missing?.includes('TDS declaration pending'))
      const { data: inv } = gaps.length ? await supabase.from('invoices').select('id, doc_kind, invoice_date, tax_invoice_at, booking_id, bookings(booking_ref)').in('id', gaps.map((g) => g.invoice_id)) : { data: [] }
      const by = new Map(((inv as unknown as { id: string; doc_kind: string | null; invoice_date: string; tax_invoice_at: string | null; booking_id: string | null; bookings: { booking_ref: string } | null }[] | null) ?? []).map((i) => [i.id, i]))
      const today = Date.parse(day(new Date()))
      const out = gaps.map((g): TdsPending => {
        const i = by.get(g.invoice_id), made = i?.doc_kind === 'Tax Invoice' ? (i.tax_invoice_at ? day(new Date(i.tax_invoice_at)) : i.invoice_date) : null
        const due = made ? new Date(Date.parse(made) + 3 * 86_400_000).toISOString().slice(0, 10) : null
        return { id: g.invoice_id, no: g.invoice_ref ?? '', party: g.party_name ?? '', ff: g.ff_shipment_id, booking: i?.booking_id ?? null, ref: g.booking_ref ?? i?.bookings?.booking_ref ?? null, currency: g.currency, tds: Number(g.tds), due, days: due ? Math.round((today - Date.parse(due)) / 86_400_000) : -99 }
      }).sort((a, b) => b.days - a.days)
      if (live) setRows(out)
    })()
    return () => { live = false }
  }, [enabled])
  return enabled ? rows : null
}

export function TdsPendingCard({ rows, max = 6 }: { rows: TdsPending[] | null | undefined; max?: number }) {
  const [all, setAll] = useShowAll()
  if (!rows?.length) return null
  return (
    <Card title={<span className="inline-flex items-center gap-2">TDS declarations pending<span className={`rkc-pill rkc-pill-${rows.some((r) => r.days > 0) ? 'danger' : 'warn'}`}>{rows.length}</span></span>}
      right={<span className="text-xs text-text-muted">Late ones hold the customer&apos;s next Tax Invoice</span>}>
      <div className="rkc-pad" data-testid="tds-pending">
        <ul className="rkc-week-list !mt-0">
          {(all ? rows : rows.slice(0, max)).map((r) => (
            <li key={r.id}><Link to={r.ff ? `/freight/${r.ff}?tab=invoicing` : r.booking ? `/nvocc/${encodeURIComponent(r.ref ?? r.booking)}?tab=invoicing` : '/accounts?tab=reports&iview=tds'} className="rkc-week-row" style={{ gridTemplateColumns: '76px minmax(0, 1fr) auto' }}>
              <span className="rkc-week-when">{r.due ? <>Due<br />{fmtDay(r.due, true)}</> : 'Proforma'}</span>
              <span className="min-w-0"><span className="rkc-week-title">{[r.no, r.party].filter(Boolean).join(' · ')}</span><span className="rkc-action-sub">{[r.ref, `TDS ${r.currency} ${r.tds.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`].filter(Boolean).join(' · ')}</span></span>
              <span className={`rkc-pill rkc-pill-${r.days > 0 ? 'danger' : 'warn'}`}>{!r.due ? 'After the Tax Invoice' : r.days > 0 ? `${plural(r.days, 'day')} late` : r.days === 0 ? 'Due today' : `${plural(-r.days, 'day')} left`}</span>
            </Link></li>
          ))}
        </ul>
        {rows.length > max && <button type="button" className="rkc-link mt-2 text-[13px]" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${rows.length - max} more`}</button>}
      </div>
    </Card>
  )
}
