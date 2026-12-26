import { useBackState } from '../../lib/backState'
import { useEffect, useMemo, useState } from 'react'
import { sortNewestFirst } from '../../lib/bookingOrder'
import { Link } from 'react-router-dom'
import { useDataStore } from '../../store/useDataStore'
import * as R from '../reports/reportData'
import { CsvButton } from '../ui/CsvButton'
import { fmtDate, istDay } from '../../lib/dates'
import { decidedStatus } from '../../lib/bookingFilters'
import { reportableShipments } from '../../lib/kpi'
import { supabase } from '../../lib/supabaseClient'
import { money } from '../../lib/invoiceCalc'
import { useAccess } from '../../lib/access'
import { containersLabel } from '../../lib/rksBookingStatus'
import { DateBox } from '../ui/DateInput'
import { profitTone } from '../../lib/profitTone'

/**
 * R4: an agent's Reports tab. It uses the SAME base and the SAME grouping functions as Reports > By customer / By lane / By month
 * (rksReportableBookings and bookingsBy...), only narrowed to this agent, so the numbers here and there cannot differ.
 * Period control narrows by the booking request date (creation date when empty). Money totals are not shown on this tab.
 */
// 181: a day picked on this screen is the India day (toISOString gave the UTC day, so the 1st of the month read as the day before)
const ymd = (d: Date) => istDay(d)
const bookedOn = (f: { dsrBookingRequestSent?: string | null; createdAt?: string | null }) => istDay(f.dsrBookingRequestSent || f.createdAt || '')
export function AgentReportsTab({ agentId }: { agentId: string }) {
  const { ffShipments, fetchFfShipments } = useDataStore()
  useEffect(() => { fetchFfShipments() }, [fetchFfShipments])
  const [from, setFrom] = useBackState('agent-reports-tab.from', '')
  const [to, setTo] = useBackState('agent-reports-tab.to', '')
  const mine = useMemo(() => sortNewestFirst(ffShipments.filter((f) => f.agentRef === agentId)), [ffShipments, agentId])
  const inPeriod = useMemo(() => mine.filter((f) => {
    const d = bookedOn(f)
    return (!from || d >= from) && (!to || d <= to)
  }), [mine, from, to])
  // the same reportable set as Reports > Shipments by customer / agent / POL / POD (kpi.reportableShipments), then the shared grouping functions
  const reportable = useMemo(() => reportableShipments(inPeriod), [inPeriod])
  const base = useMemo(() => R.rksReportableBookings(reportable).rows, [reportable])
  // Admin only: money per booking from the server (refused for anyone else; the section simply does not show)
  const mayMoney = useAccess().can('agents.money_totals.view')
  const [fin, setFin] = useState<Map<string, { sell: number; buy: number; rebate: number; profit: number }> | null>(null)
  useEffect(() => {
    if (!mayMoney) { setFin(null); return }
    let live = true
    void Promise.resolve(supabase.rpc('agent_report_money', { p_agent: agentId, p_from: from || null, p_to: to || null })).then(({ data, error }) => {
      if (!live) return
      if (error) { setFin(null); return }
      setFin(new Map(((data as { ship: string; sell_usd: number; buy_usd: number; rebate_usd: number; profit_usd: number }[]) ?? []).map((r) => [r.ship, { sell: Number(r.sell_usd), buy: Number(r.buy_usd), rebate: Number(r.rebate_usd), profit: Number(r.profit_usd) }])))
    }, () => setFin(null))
    return () => { live = false }
  }, [agentId, from, to, mayMoney])
  const sum = (k: 'sell' | 'buy' | 'rebate' | 'profit') => reportable.reduce((a, f) => a + (fin?.get(f.dbId ?? '')?.[k] ?? 0), 0)
  const byLane = useMemo(() => R.bookingsByLane(base), [base])
  const byPol = useMemo(() => {
    const m = new Map<string, { pol: string; bookings: number; containers: number }>()
    for (const l of byLane) { const e = m.get(l.pol) ?? { pol: l.pol, bookings: 0, containers: 0 }; e.bookings += l.bookings; e.containers += l.containers; m.set(l.pol, e) }
    return [...m.values()].sort((a, b) => b.bookings - a.bookings)
  }, [byLane])
  const byCustomer = useMemo(() => R.bookingsByCustomer(base), [base])
  const byMonth = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of base) { const k = String(b.bookingDate ?? b.createdAt ?? '').slice(0, 7); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [base])
  const imp = base.filter((b) => b.direction === 'Import').length
  const exp = base.filter((b) => b.direction === 'Export').length
  const maxPol = Math.max(1, ...byPol.map((p) => p.bookings))
  const listed = reportable
  const csv = listed.map((f) => ({ Booking: f.ref, Type: f.bookingType ?? '', Customer: f.customerName, POL: f.portOfLoading || f.origin || '', POD: f.destination ?? '', Containers: containersLabel(f) || '', Status: decidedStatus(f), 'Booking date': fmtDate(bookedOn(f)) }))
  const preset = (months: number) => { const t = ymd(new Date()); const [y, m] = t.split('-').map(Number); const s = new Date(Date.UTC(y, m - months, 1)); setFrom(`${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, '0')}-01`); setTo(t) }
  const th = 'px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-muted'
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2 text-xs">
        <label className="text-muted">From<DateBox className="mt-1 block rounded-input border border-line bg-surface px-2.5 py-1.5" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-muted">To<DateBox className="mt-1 block rounded-input border border-line bg-surface px-2.5 py-1.5" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        {[['3 months', 3], ['6 months', 6], ['12 months', 12]].map(([l, n]) => <button key={String(l)} type="button" className="rounded-input border border-line px-2.5 py-1.5 hover:bg-surface-2" onClick={() => preset(Number(n))}>{l}</button>)}
        <button type="button" className="rounded-input border border-line px-2.5 py-1.5 hover:bg-surface-2" onClick={() => { setFrom(''); setTo('') }}>All time</button>
        <span className="text-muted">{base.length} booking{base.length === 1 ? '' : 's'} (test and child bookings are left out, as in Reports)</span>
        <span className="ml-auto"><CsvButton filename="agent-bookings" rows={csv} /></span>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {[['Bookings', base.length], ['Import', imp], ['Export', exp]].map(([l, n]) => <div key={String(l)} className="rounded-card border border-line p-3"><p className="text-[11px] text-muted">{l}</p><p className="text-xl font-bold">{n}</p></div>)}
      </div>
      {fin && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[['Sell (USD)', sum('sell')], ['Buy (USD)', sum('buy')], ['Rebate from agent (USD)', sum('rebate')], ['Profit after incentive (USD)', sum('profit')]].map(([l, n]) => <div key={String(l)} className="rounded-card border border-line p-3"><p className="text-[11px] text-muted">{l} · Admin only</p><p className={`text-xl font-bold ${l === 'Profit (USD)' ? profitTone(Number(n)) : l === 'Sell (USD)' ? 'amt-sell' : l === 'Buy (USD)' ? 'amt-buy' : 'amt-rebate'}`}>{money(Number(n))}</p></div>)}
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-card border border-line p-3">
          <p className="mb-2 text-sm font-semibold">By POL</p>
          {byPol.length === 0 ? <p className="text-xs text-muted">No bookings in this period.</p> : byPol.map((p) => (
            <div key={p.pol} className="mb-1.5 text-xs"><div className="flex justify-between"><span>{p.pol}</span><span className="font-mono">{p.bookings} · {p.containers} cont.</span></div><div className="mt-0.5 h-1.5 rounded bg-surface-2"><div className="h-1.5 rounded bg-primary" style={{ width: `${(p.bookings / maxPol) * 100}%` }} /></div></div>
          ))}
        </div>
        <div className="rounded-card border border-line p-3">
          <p className="mb-2 text-sm font-semibold">By month</p>
          {byMonth.length === 0 ? <p className="text-xs text-muted">—</p> : byMonth.map(([k, n]) => <p key={k} className="flex justify-between text-xs"><span>{k}</span><span className="font-mono">{n}</span></p>)}
        </div>
      </div>
      <div className="overflow-x-auto rounded-card border border-line">
        <p className="border-b border-line px-3 py-2 text-sm font-semibold">By customer</p>
        <table className="w-full text-left text-sm"><thead><tr className="border-b border-line"><th className={th}>Customer</th><th className={`${th} text-right`}>Bookings</th><th className={`${th} text-right`}>Containers</th><th className={th}>Last booking</th></tr></thead>
          <tbody>{byCustomer.map((c) => <tr key={c.customer} className="border-b border-line last:border-0"><td className="px-3 py-2 text-xs">{c.customer}</td><td className="px-3 py-2 text-right font-mono text-xs">{c.bookings}</td><td className="px-3 py-2 text-right font-mono text-xs">{c.containers}</td><td className="px-3 py-2 text-xs">{c.lastBooking ? fmtDate(c.lastBooking) : '—'}</td></tr>)}
            {byCustomer.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-xs text-muted">No bookings in this period.</td></tr>}</tbody></table>
      </div>
      <div className="overflow-x-auto rounded-card border border-line">
        <p className="border-b border-line px-3 py-2 text-sm font-semibold">Bookings</p>
        <table className="w-full min-w-[40rem] text-left text-sm"><thead><tr className="border-b border-line"><th className={th}>Booking</th><th className={th}>Customer</th><th className={th}>POL → POD</th><th className={th}>Containers</th><th className={th}>Status</th><th className={th}>Booking date</th>{fin && <th className={`${th} text-right`}>Profit (USD)</th>}</tr></thead>
          <tbody>{listed.map((f) => <tr key={f.id} className="border-b border-line last:border-0"><td className="px-3 py-2 font-mono text-xs"><Link className="text-link hover:underline" to={`/freight/${f.id}`}>{f.ref}</Link> <span className="text-[10px] text-muted">{f.bookingType}</span></td><td className="px-3 py-2 text-xs">{f.customerName}</td><td className="px-3 py-2 text-xs">{f.portOfLoading || f.origin || '—'} → {f.destination || '—'}</td><td className="px-3 py-2 text-xs">{containersLabel(f) || '—'}</td><td className="px-3 py-2 text-xs">{decidedStatus(f)}</td><td className="px-3 py-2 text-xs">{fmtDate(f.dsrBookingRequestSent || f.createdAt)}</td>{fin && <td className={`px-3 py-2 text-right font-mono text-xs ${profitTone(fin.get(f.dbId ?? '')?.profit ?? 0)}`}>{money(fin.get(f.dbId ?? '')?.profit ?? 0)}</td>}</tr>)}</tbody></table>
      </div>
    </div>
  )
}
