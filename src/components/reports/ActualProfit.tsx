import { useBackState } from '../../lib/backState'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useFeature } from '../../lib/features'
import { Card } from '../ui/Card'
import { CsvButton } from '../ui/CsvButton'
import { Button } from '../ui/Button'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { downloadPdf, downloadXlsx, sheetBrand, type SheetSpec } from '../../lib/dsrDownload'
import { profitTone } from '../../lib/profitTone'

interface Row { ff_shipment_id: string; ref: string; booking_type: string | null; customer: string | null; agent: string | null; origin: string; destination: string; month: string; sell_inr: number | string; cost_zoho_inr: number | string; cost_pending_inr: number | string; no_rate: number }
interface Pack { month: string; bookings: Record<string, number>; receivables: { open_invoices: number; outstanding_inr: number; overdue_inr: number; foreign_currency_open: number }; payables: { open_bills: number; outstanding_inr: number }; profit: { bookings: number; sell_inr: number; cost_zoho_inr: number; cost_pending_inr: number; actual_profit_inr: number; if_all_bills_inr: number; no_rate: number }; soa: Record<string, number> }
const n = (v: unknown) => Number(v ?? 0)
const inr = (v: number) => (Math.round(v) < 0 ? '-' : '') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN')
type By = 'customer' | 'agent' | 'lane' | 'month'
const BY: { k: By; label: string }[] = [{ k: 'customer', label: 'Customer' }, { k: 'agent', label: 'Agent' }, { k: 'lane', label: 'Lane' }, { k: 'month', label: 'Month' }]
const monthLabel = (m: string) => new Date(m + 'T00:00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
const currentMonth = () => new Date().toISOString().slice(0, 7)

/**
 * Z6: ACTUAL profit = sell (invoice lines less credit notes, INR) minus the vendor bills that are already in Zoho. Bills not yet in Zoho are shown on their own
 * line, never mixed in, with what the profit would be if they were all counted. Every grouping adds up to the same total. Read-only. Plus the monthly pack.
 */
export function ActualProfit() {
  const brand = useCompanyBrand()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState('')
  const [by, setBy] = useBackState<By>('actual-profit.by', 'customer')
  const [month, setMonth] = useBackState('actual-profit.month', currentMonth())
  const [msg, setMsg] = useState('')
  // F57, F170: at RKS, and at a company with this switch (SQL 3642), these are the Company report's figures, for the bookings with every invoice in
  const rks = useFeature('freight_profit')
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => { if (rks) void Promise.resolve(supabase.rpc('rks_booking_profit')).then(({ data, error }) => { if (!error) setOpen(((data as { complete: boolean }[] | null) ?? []).filter((r) => !r.complete).length) }) }, [rks])
  useEffect(() => { void Promise.resolve(supabase.rpc('profit_actual', { p_from: null, p_to: null })).then(({ data, error }) => { if (error) setErr(error.message); else setRows((data as Row[]) ?? []) }) }, [])

  const groups = useMemo(() => {
    const m = new Map<string, { sell: number; z: number; p: number; count: number }>()
    for (const r of rows ?? []) {
      const key = by === 'customer' ? (r.customer ?? '—') : by === 'agent' ? (r.agent ?? '(no agent)') : by === 'lane' ? `${r.origin || '?'} → ${r.destination || '?'}` : r.month
      const g = m.get(key) ?? { sell: 0, z: 0, p: 0, count: 0 }
      g.sell += n(r.sell_inr); g.z += n(r.cost_zoho_inr); g.p += n(r.cost_pending_inr); g.count++
      m.set(key, g)
    }
    return [...m.entries()].map(([k, g]) => ({ k, ...g, actual: g.sell - g.z })).sort((a, b) => (by === 'month' ? b.k.localeCompare(a.k) : b.actual - a.actual))
  }, [rows, by])
  const tot = groups.reduce((a, g) => ({ sell: a.sell + g.sell, z: a.z + g.z, p: a.p + g.p, count: a.count + g.count }), { sell: 0, z: 0, p: 0, count: 0 })
  const noRate = (rows ?? []).filter((r) => r.no_rate > 0).length
  const label = (k: string) => (by === 'month' ? monthLabel(k) : k)
  const csv = groups.map((g) => ({ [BY.find((b) => b.k === by)!.label]: label(g.k), Bookings: g.count, 'Sell (INR)': Math.round(g.sell), [rks ? 'Cost (INR)' : 'Cost in Zoho (INR)']: Math.round(g.z), [rks ? 'Profit (INR)' : 'Actual profit (INR)']: Math.round(g.actual), ...(rks ? {} : { 'Bills not yet in Zoho (INR)': Math.round(g.p) }) }))

  const pack = async (kind: 'xlsx' | 'pdf') => {
    setMsg('')
    const { data, error } = await supabase.rpc('monthly_pack', { p_month: `${month}-01` })
    if (error) { setMsg(error.message); return }
    const p = data as Pack
    const rowsOut: string[][] = []; const kinds: ('row' | 'band' | 'total')[] = []
    const band = (t: string) => { rowsOut.push([t, '', '']); kinds.push('band') }
    const add = (a: string, b: string | number, c = '') => { rowsOut.push([a, String(b), c]); kinds.push('row') }
    band('Bookings created this month')
    const bk = Object.entries(p.bookings); bk.forEach(([k, v]) => add(k, v)); add('Total', bk.reduce((a, [, v]) => a + v, 0))
    band(rks ? 'What customers owe (proformas and older invoices in Zoho included)' : 'Receivables (open invoices in INR, as the ERP shows them)')
    add('Open invoices', p.receivables.open_invoices); add('Outstanding', inr(n(p.receivables.outstanding_inr))); add('Overdue', inr(n(p.receivables.overdue_inr)))
    if (p.receivables.foreign_currency_open) add('Foreign-currency invoices not counted', p.receivables.foreign_currency_open)
    band(rks ? 'What we owe lines and vendors' : 'Payables (vendor bills not yet paid)')
    add('Open bills', p.payables.open_bills); add('Outstanding', inr(n(p.payables.outstanding_inr)))
    band(rks ? 'Profit (bookings closed in this month)' : 'Profit (bookings whose first invoice is in this month)')
    add('Bookings', p.profit.bookings, rks ? 'closed, with sell and buy in' : ''); add('Sell', inr(n(p.profit.sell_inr))); add(rks ? 'Cost' : 'Cost: bills already in Zoho', inr(n(p.profit.cost_zoho_inr)))
    add(rks ? 'Profit' : 'Actual profit', inr(n(p.profit.actual_profit_inr)), rks ? 'the same rule as Company report, Profit' : 'sell less the bills already in Zoho')
    if (!rks) { add('Bills not yet in Zoho', inr(n(p.profit.cost_pending_inr))); add('Profit if all bills were counted', inr(n(p.profit.if_all_bills_inr))) }
    if (p.profit.no_rate) add('Dollar lines with no rate (left out of INR)', p.profit.no_rate)
    band('SOA status for the month')
    const so = Object.entries(p.soa); if (!so.length) add('No SOA opened', '—'); so.forEach(([k, v]) => add(k, v))
    const spec: SheetSpec = { title: 'Monthly pack', ...sheetBrand(brand.shortName, brand.logoUrl), heading: [`Month: ${monthLabel(p.month)}`, rks ? 'Figures in INR, profit without GST.' : 'Figures in INR. Read from the ERP; actual profit counts only vendor bills already linked to Zoho.'],
      cols: [{ label: 'Item', group: 'Pack' }, { label: 'Value', group: 'Pack' }, { label: 'Note', group: 'Pack' }], rows: rowsOut, rowKinds: kinds, noGroups: true }
    const name = `monthly-pack-${month}`
    setMsg((kind === 'xlsx' ? await downloadXlsx(spec, name) : await downloadPdf(spec, name)) || 'File made.')
  }

  if (rows === null) return err ? <p className="rounded-btn bg-red-50 px-3 py-2 text-xs text-red-700">{err}</p> : null
  return (
    <Card className="space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-heading">{rks ? 'Actual profit' : 'Actual profit (bills in Zoho)'}</p>
          <p className="text-xs text-muted">{rks ? <>Closed bookings only, in the month they were closed, without GST{open ? `; ${open} more are open or not complete and not counted` : ''}. <Link className="text-link hover:underline" to="/company?tab=profit">Company report, Profit</Link> shows each booking and what is missing.</> : 'Sell less the vendor bills already linked to Zoho, in INR. Bills not yet in Zoho are listed separately, not mixed in. Test bookings are left out.'}</p>
        </div>
        <CsvButton filename={`actual-profit-by-${by}`} rows={csv} />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-sm">
        <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">Sell</p><p className="amt-sell">{inr(tot.sell)}</p></div>
        <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{rks ? 'Cost' : 'Cost in Zoho'}</p><p className="amt-buy">{inr(tot.z)}</p></div>
        <div className="rounded-lg border border-primary bg-primary/5 p-3"><p className="text-xs text-muted">{rks ? 'Profit' : 'Actual profit'}</p><p className={`text-lg font-bold ${profitTone(tot.sell - tot.z)}`}>{inr(tot.sell - tot.z)}</p></div>
        <div className="rounded-lg border border-line p-3"><p className="text-xs text-muted">{rks ? 'Bookings counted' : 'Bills not yet in Zoho'}</p><p className={rks ? 'font-semibold text-heading' : 'amt-buy'}>{rks ? `${tot.count} of ${open === null ? '…' : tot.count + open}` : inr(tot.p)}</p></div>
      </div>
      {noRate > 0 && <p className="text-xs text-muted">{noRate} booking{noRate === 1 ? ' has' : 's have'} a dollar line with no rate. Those lines are not in the INR figures.</p>}
      <div className="inline-flex overflow-hidden rounded-btn border border-line text-xs">{BY.map((b) => <button key={b.k} type="button" onClick={() => setBy(b.k)} className={`px-3 py-1.5 font-semibold ${by === b.k ? 'bg-primary text-white' : 'text-body hover:bg-hov'}`}>{b.label}</button>)}</div>
      <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
        <thead><tr className="border-b border-line text-[11px] uppercase text-muted"><th className="py-2">{BY.find((b) => b.k === by)!.label}</th><th className="text-right">Bookings</th><th className="text-right">Sell</th><th className="text-right">{rks ? 'Cost' : 'Cost in Zoho'}</th><th className="text-right">{rks ? 'Profit' : 'Actual profit'}</th>{!rks && <th className="text-right">Not yet in Zoho</th>}</tr></thead>
        <tbody>{groups.map((g) => <tr key={g.k} className="border-b border-line last:border-0"><td className="py-2">{label(g.k)}</td><td className="text-right">{g.count}</td><td className="text-right amt-sell">{inr(g.sell)}</td><td className="text-right amt-buy">{inr(g.z)}</td><td className={`text-right font-semibold ${profitTone(g.actual)}`}>{inr(g.actual)}</td>{!rks && <td className="text-right amt-buy">{inr(g.p)}</td>}</tr>)}</tbody>
      </table></div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
        <span className="font-semibold text-heading">Monthly pack</span>
        <input type="month" value={month} max={currentMonth()} onChange={(e) => setMonth(e.target.value)} className="rounded-input border border-line bg-surface px-2 py-1" />
        <Button size="sm" variant="secondary" onClick={() => void pack('xlsx')}>Excel</Button>
        <Button size="sm" variant="secondary" onClick={() => void pack('pdf')}>PDF</Button>
        {msg && <span className="text-muted">{msg}</span>}
      </div>
    </Card>
  )
}
