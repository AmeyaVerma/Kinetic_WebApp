import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'

interface Row { ff_id: string; ref: string; created_on: string; sell_usd: number | null; buy_usd: number | null }
const usd = (n: number | null) => (n ? Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 }) : 'not entered')

/** A12 (Admin only): the last five bookings for the same customer and the same POL to POD, read only. The database returns nothing to anyone but Admin. */
export function LaneMemory({ shipmentDbId }: { shipmentDbId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.rpc('rks_lane_memory', { p_ff: shipmentDbId })).then(({ data }) => { if (live) setRows((data as Row[]) ?? []) })
    return () => { live = false }
  }, [shipmentDbId])
  if (rows === null) return null
  return (
    <div className="mt-6 rounded-card border border-line p-4" data-testid="lane-memory">
      <p className="text-sm font-semibold text-heading">Lane memory <span className="ml-1 text-[11px] font-normal text-muted">Admin only · same customer, same POL to POD · read only</span></p>
      {rows.length === 0 ? <p className="mt-2 text-sm text-muted">No earlier booking for this customer on this lane.</p> : (
        <table className="mt-2 w-full text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-1.5">Booking</th><th>Date</th><th className="text-right">Sell (USD)</th><th className="text-right">Buy (USD)</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.ff_id} className="border-b border-line last:border-0"><td className="py-1.5 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${r.ff_id}?tab=rates`}>{r.ref}</Link></td>
              <td className="text-xs">{fmtDate(r.created_on)}</td><td className="text-right font-mono text-xs amt-sell">{usd(r.sell_usd)}</td><td className="text-right font-mono text-xs amt-buy">{usd(r.buy_usd)}</td></tr>))}</tbody>
        </table>
      )}
      {rows.length > 0 && rows.length < 5 && <p className="mt-1 text-[11px] text-muted">Only {rows.length} earlier booking{rows.length === 1 ? '' : 's'} match.</p>}
    </div>
  )
}
