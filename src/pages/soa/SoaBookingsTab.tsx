import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { money } from '../../lib/invoiceCalc'
import { rateProfit } from '../../components/ff/RateLines'

/**
 * 7 Dec (Phase 19B): the agent's SOA lists every booking with that agent in the month on its own, with Sell, Buy, Rebate and Profit from the
 * booking's rates (Phase 15). A booking belongs to a month by its BOOKING DATE (Siddharth, 7 Dec). The rows are read live, so they follow the
 * booking's rates. Buy and Rebate are Admin-only on the server (ff_rate_costs), and the SOA itself is Admin only.
 * Only USD rate lines count: the SOA is in the agent's currency. INR lines are counted separately so nothing is hidden.
 */
export interface SoaBookingRow {
  id: string; ref: string; bl: string; pol: string; pod: string; vessel: string; sizes: string; containers: number
  sell: number; buy: number; rebate: number; profit: number; inrLines: number
}
export interface SoaBookingTotals { sell: number; buy: number; rebate: number; profit: number; containers: number; bookings: number }

/** IST month boundaries as UTC timestamps: a booking made at 00:30 IST on the 1st belongs to that month. */
const monthBounds = (monthStart: string) => {
  const [y, m] = monthStart.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  return { from: `${monthStart}T00:00:00+05:30`, to: `${next}T00:00:00+05:30` }
}

export function useSoaBookings(agentId: string, monthStart: string): { rows: SoaBookingRow[] | null; totals: SoaBookingTotals; error: string } {
  const [rows, setRows] = useState<SoaBookingRow[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!agentId || !monthStart) return
    let live = true
    void (async () => {
      const { from, to } = monthBounds(monthStart)
      const { data: ss, error: e1 } = await supabase.from('ff_shipments')
        .select('id, ref, hbl_no, mbl_no, port_of_loading, origin, destination, vessel_name, voyage_no')
        .eq('agent_ref', agentId).gte('created_at', from).lt('created_at', to).is('deleted_at', null).order('created_at')
      if (!live) return
      if (e1) { setError(e1.message); setRows([]); return }
      const ships = (ss as { id: string; ref: string; hbl_no: string | null; mbl_no: string | null; port_of_loading: string | null; origin: string | null; destination: string | null; vessel_name: string | null; voyage_no: string | null }[]) ?? []
      const ids = ships.map((s) => s.id)
      const [{ data: cn }, { data: rl }] = ids.length
        ? await Promise.all([
          supabase.from('ff_containers').select('ff_shipment_id, size_type').in('ff_shipment_id', ids),
          supabase.from('ff_rate_lines').select('id, ff_shipment_id, quantity, currency, sell_rate').in('ff_shipment_id', ids),
        ])
        : [{ data: [] }, { data: [] }]
      const rls = (rl as { id: string; ff_shipment_id: string; quantity: number; currency: string; sell_rate: number }[]) ?? []
      const { data: cs } = rls.length ? await supabase.from('ff_rate_costs').select('rate_line_id, buy_rate, rebate_rate').in('rate_line_id', rls.map((r) => r.id)) : { data: [] }
      if (!live) return
      const cost = new Map(((cs as { rate_line_id: string; buy_rate: number; rebate_rate: number }[]) ?? []).map((c) => [c.rate_line_id, c]))
      const out: SoaBookingRow[] = ships.map((s) => {
        const sizes = new Map<string, number>()
        for (const c of (cn as { ff_shipment_id: string; size_type: string | null }[]) ?? []) if (c.ff_shipment_id === s.id) sizes.set(c.size_type || '?', (sizes.get(c.size_type || '?') ?? 0) + 1)
        let sell = 0, buy = 0, rebate = 0, inrLines = 0
        for (const r of rls.filter((x) => x.ff_shipment_id === s.id)) {
          if (r.currency !== 'USD') { inrLines++; continue }
          const q = Number(r.quantity)
          sell += q * Number(r.sell_rate); buy += q * Number(cost.get(r.id)?.buy_rate ?? 0); rebate += q * Number(cost.get(r.id)?.rebate_rate ?? 0)
        }
        return {
          id: s.id, ref: s.ref, bl: [s.hbl_no, s.mbl_no].filter(Boolean).join(' / '), pol: s.port_of_loading || s.origin || '', pod: s.destination || '',
          vessel: [s.vessel_name, s.voyage_no].filter(Boolean).join(' / '), sizes: [...sizes].map(([k, n]) => `${n}×${k}`).join(', '),
          containers: [...sizes.values()].reduce((a, n) => a + n, 0), sell, buy, rebate, profit: rateProfit(sell, buy, rebate), inrLines,
        }
      })
      setRows(out)
    })()
    return () => { live = false }
  }, [agentId, monthStart])
  const r = rows ?? []
  const totals: SoaBookingTotals = {
    sell: r.reduce((a, x) => a + x.sell, 0), buy: r.reduce((a, x) => a + x.buy, 0), rebate: r.reduce((a, x) => a + x.rebate, 0),
    profit: r.reduce((a, x) => a + x.profit, 0), containers: r.reduce((a, x) => a + x.containers, 0), bookings: r.length,
  }
  return { rows, totals, error }
}

export function SoaBookingsTab({ rows, totals, error, open }: { rows: SoaBookingRow[] | null; totals: SoaBookingTotals; error: string; open: (id: string) => string }) {
  if (!rows) return <p className="text-sm text-muted">Loading the month's bookings…</p>
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Every booking with this agent made in this month (by booking date), with Sell, Buy and Rebate from its rates. Profit = (Sell + Rebate) − Buy. USD lines only.</p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto rounded-[18px] border border-line bg-surface">
        <table className="w-full min-w-[60rem] text-left text-sm">
          <thead><tr className="border-b border-line text-[12px] uppercase tracking-wide text-muted">
            <th className="px-4 py-3">Booking no.</th><th className="px-3 py-3">B/L no.</th><th className="px-3 py-3">POL → POD</th><th className="px-3 py-3">Vessel / voyage</th><th className="px-3 py-3">Containers</th>
            <th className="px-3 py-3 text-right">Sell</th><th className="px-3 py-3 text-right">Buy</th><th className="px-3 py-3 text-right">Rebate</th><th className="px-3 py-3 text-right">Profit</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-line last:border-0">
                <td className="px-4 py-2.5 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${open(r.id)}`}>{r.ref}</Link></td>
                <td className="px-3 py-2.5 font-mono text-xs">{r.bl || '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.pol || '—'} → {r.pod || '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.vessel || '—'}</td>
                <td className="px-3 py-2.5 text-xs">{r.sizes || '—'}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{money(r.sell)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{money(r.buy)}</td>
                <td className="px-3 py-2.5 text-right font-mono text-xs">{money(r.rebate)}</td>
                <td className={`px-3 py-2.5 text-right font-mono text-xs font-semibold ${r.profit < 0 ? 'text-er' : 'text-ok'}`}>{money(r.profit)}{r.inrLines ? <span className="ml-1 font-normal text-muted" title="INR rate lines are not counted on the USD SOA">+{r.inrLines} INR</span> : null}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={9} className="px-4 py-8 text-center text-muted">No bookings with this agent in this month.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot><tr className="border-t-2 border-line font-semibold">
              <td className="px-4 py-3" colSpan={4}>Total: {totals.bookings} booking{totals.bookings === 1 ? '' : 's'}</td><td className="px-3 py-3 text-xs">{totals.containers} containers</td>
              <td className="px-3 py-3 text-right font-mono">{money(totals.sell)}</td><td className="px-3 py-3 text-right font-mono">{money(totals.buy)}</td><td className="px-3 py-3 text-right font-mono">{money(totals.rebate)}</td><td className="px-3 py-3 text-right font-mono">{money(totals.profit)}</td>
            </tr></tfoot>
          )}
        </table>
      </div>
      <p className="text-xs text-muted">Other charges with their details (collections and disbursements with a name) go in "Other charges". The rebate debit note is raised from the booking's Rates tab.</p>
    </div>
  )
}
