import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useFeature } from '../../lib/features'
import { Card } from '../ui/Card'
import { CsvButton } from '../ui/CsvButton'
import { Pill } from '../ui/Pill'
import { profitTone } from '../../lib/profitTone'

/**
 * F6 (J7): profit per booking in USD and INR side by side, Admin only (the server function returns nothing to anyone else).
 * INR uses the exchange rate struck on each invoice line; a dollar line with no rate is left out of the INR figure and the row says "no rate".
 * The toggle picks the main figure and is remembered per user on this device.
 */
interface Row { ff_shipment_id: string; ref: string; customer: string | null; sell_usd: number | string; sell_inr_total: number | string; sell_usd_no_rate: number; cost_usd: number | string; cost_inr_total: number | string; cost_usd_no_rate: number }
const n = (v: unknown) => Number(v ?? 0)
const fmt = (v: number, c: 'USD' | 'INR') => (c === 'USD' ? '$' : '₹') + v.toLocaleString(c === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 2 })

export function ProfitUsdInr({ userId }: { userId: string }) {
  const key = `profit-ccy:${userId}`
  const [main, setMain] = useState<'USD' | 'INR'>(() => (localStorage.getItem(key) === 'USD' ? 'USD' : 'INR'))
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const rks = useFeature('freight_profit')
  useEffect(() => {
    void Promise.resolve(supabase.rpc('profit_by_shipment')).then(({ data, error }) => { if (error) setErr(error.message); setRows((data as Row[] | null) ?? []) })
  }, [])
  const pick = (c: 'USD' | 'INR') => { setMain(c); localStorage.setItem(key, c) }
  const calc = useMemo(() => (rows ?? []).map((r) => ({
    ref: r.ref, customer: r.customer ?? '—',
    usd: n(r.sell_usd) - n(r.cost_usd), inr: n(r.sell_inr_total) - n(r.cost_inr_total),
    noRate: r.sell_usd_no_rate > 0,
  })), [rows])
  const tot = calc.reduce((a, r) => ({ usd: a.usd + r.usd, inr: a.inr + r.inr, nr: a.nr + (r.noRate ? 1 : 0) }), { usd: 0, inr: 0, nr: 0 })
  const csv = calc.map((r) => ({ Booking: r.ref, Customer: r.customer, 'Profit (USD)': r.usd, 'Profit (INR)': r.inr, 'Rate note': r.noRate ? 'no rate on a dollar line' : '' }))
  const big = (c: 'USD' | 'INR', v: number) => <div className={`rounded-lg border p-4 ${main === c ? 'border-primary bg-primary/5' : 'border-line'}`}><p className="text-xs text-muted">Profit ({c})</p><p className={`font-bold ${main === c ? 'text-2xl' : 'text-lg'} ${profitTone(v)}`}>{fmt(v, c)}</p></div>
  if (rows === null) return null
  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="text-sm font-semibold text-heading">{rks ? 'Profit per booking' : 'Profit from invoices and vendor bills'}</p><p className="text-xs text-muted">{rks ? 'Admin only. Bookings with every invoice in, by the same rule as Company report, Profit. Dollars at the exchange rate of the day the booking was made.' : 'Admin only. Sell is the invoice lines less credit notes; cost is vendor bills not rejected. INR uses the rate on each invoice line. Test bookings are left out.'}</p></div>
        <div className="flex items-center gap-2">
          <div className="inline-flex overflow-hidden rounded-btn border border-line text-xs">{(['INR', 'USD'] as const).map((c) => <button key={c} type="button" onClick={() => pick(c)} className={`px-3 py-1.5 font-semibold ${main === c ? 'bg-primary text-white' : 'text-body hover:bg-hov'}`}>{c}</button>)}</div>
          <CsvButton filename="profit-usd-inr" label="Download profit in USD and INR (CSV)" rows={csv} />
        </div>
      </div>
      {err && <p className="text-xs text-er">{err}</p>}
      <div className="grid grid-cols-2 gap-3">{main === 'INR' ? <>{big('INR', tot.inr)}{big('USD', tot.usd)}</> : <>{big('USD', tot.usd)}{big('INR', tot.inr)}</>}</div>
      {tot.nr > 0 && <p className="text-xs text-muted">{tot.nr} booking{tot.nr === 1 ? ' has' : 's have'} a dollar line with no rate. Those lines are in USD only, not in INR.</p>}
      {calc.length > 0 && (
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-2">Booking</th><th>Customer</th><th className="text-right">USD</th><th className="text-right">INR</th><th /></tr></thead>
          <tbody>{calc.map((r) => <tr key={r.ref} className="border-b border-line last:border-0"><td className="py-2 font-mono text-xs">{r.ref}</td><td>{r.customer}</td><td className={`text-right ${profitTone(r.usd)} ${main === 'USD' ? 'font-semibold' : ''}`}>{fmt(r.usd, 'USD')}</td><td className={`text-right ${profitTone(r.inr)} ${main === 'INR' ? 'font-semibold' : ''}`}>{fmt(r.inr, 'INR')}</td><td className="pl-3">{r.noRate && <Pill tone="wa">no rate</Pill>}</td></tr>)}</tbody>
        </table></div>
      )}
    </Card>
  )
}
