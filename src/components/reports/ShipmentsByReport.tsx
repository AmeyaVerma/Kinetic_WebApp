import { useBackState } from '../../lib/backState'
import { useEffect, useMemo, useState } from 'react'
import { Card } from '../ui/Card'
import { CsvButton } from '../ui/CsvButton'
import { supabase } from '../../lib/supabaseClient'
import { reportableShipments, shipmentsBy, type ShipmentGroupKey, type ShipmentGroupRow } from '../../lib/kpi'
import type { FfShipment } from '../../lib/types'
import { money } from '../../lib/invoiceCalc'
import { useAccess } from '../../lib/access'
import { profitTone } from '../../lib/profitTone'

/**
 * 7 Dec (Phase 28), RKS: shipments and containers by Customer, Agent, POL and POD, each as a table with a total row and as horizontal
 * bars (bar length = containers, shipments labelled). Most containers first (Siddharth), or A to Z. The period counts by booking date.
 * Containers are the booking's container rows when it has them, else its "number of containers". Counts come from kpi.ts.
 */
const TABLES: [ShipmentGroupKey, string, string][] = [['customer', 'By customer', 'Customer'], ['agent', 'By agent', 'Agent'], ['pol', 'By POL', 'POL'], ['pod', 'By POD', 'POD']]

export function ShipmentsByReport({ shipments }: { shipments: FfShipment[] }) {
  const [months, setMonths] = useState(12)
  const [order, setOrder] = useState<'containers' | 'name'>('containers')
  const [view, setView] = useBackState<'table' | 'bars'>('shipments-by-report.view', 'table')
  const [rows, setRows] = useState<Map<string, number>>(new Map())

  // container rows per booking (one query; RLS limits it to what this person may see)
  useEffect(() => {
    let live = true
    void (async () => {
      const out = new Map<string, number>()
      for (let from = 0; ; from += 1000) {
        const { data } = await supabase.from('ff_containers').select('ff_shipment_id').range(from, from + 999)
        const chunk = (data as { ff_shipment_id: string }[] | null) ?? []
        for (const r of chunk) out.set(r.ff_shipment_id, (out.get(r.ff_shipment_id) ?? 0) + 1)
        if (chunk.length < 1000) break
      }
      if (live) setRows(out)
    })()
    return () => { live = false }
  }, [shipments.length])

  const inPeriod = useMemo(() => {
    const since = new Date()
    since.setMonth(since.getMonth() - months)
    return reportableShipments(shipments).filter((f) => months === 0 || new Date(f.createdAt) >= since)
  }, [shipments, months])
  const containersOf = (f: FfShipment) => (f.dbId && rows.get(f.dbId)) || Math.max(0, parseInt(f.numberOfContainers ?? '', 10) || 0)
  const total = { shipments: inPeriod.length, containers: inPeriod.reduce((a, f) => a + containersOf(f), 0) }
  // Admin only: profit in USD per agent, from the same server figures as the agent statements (refused for anyone else, so the card never shows)
  const access = useAccess()
  const mayMoney = access.can('agents.money_totals.view')
  const [fin, setFin] = useState<{ agent: string; n: number; profit: number }[] | null>(null)
  useEffect(() => {
    if (!mayMoney) { setFin(null); return }
    const since = new Date(); since.setMonth(since.getMonth() - months)
    let live = true
    void Promise.resolve(supabase.rpc('agent_report_money', { p_agent: null, p_from: months === 0 ? null : since.toISOString().slice(0, 10), p_to: null })).then(({ data, error }) => {
      if (!live) return
      if (error) { setFin(null); return }
      const m = new Map<string, { agent: string; n: number; profit: number }>()
      for (const r of (data as { agent: string; profit_usd: number }[]) ?? []) { const e = m.get(r.agent) ?? { agent: r.agent, n: 0, profit: 0 }; e.n++; e.profit += Number(r.profit_usd); m.set(r.agent, e) }
      setFin([...m.values()].sort((a, b) => b.profit - a.profit))
    }, () => setFin(null))
    return () => { live = false }
  }, [months, mayMoney])
  const sel = 'rounded-btn border border-line bg-surface px-2.5 py-1.5 text-sm'

  return (
    <div className="space-y-5" data-testid="shipments-by">
      <div className="flex flex-wrap items-center gap-3">
        <label className="text-xs text-muted">Booked in</label>
        <select className={sel} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
          <option value={1}>Last month</option><option value={3}>Last 3 months</option><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option><option value={0}>All time</option>
        </select>
        <select className={sel} value={order} onChange={(e) => setOrder(e.target.value as 'containers' | 'name')} aria-label="Sort">
          <option value="containers">Most containers first</option><option value="name">A to Z</option>
        </select>
        <div className="inline-flex rounded-btn border border-line p-0.5 text-xs font-semibold">
          {(['table', 'bars'] as const).map((v) => <button key={v} className={`rounded-[6px] px-3 py-1 ${view === v ? 'bg-primary text-white' : 'text-body'}`} onClick={() => setView(v)}>{v === 'table' ? 'Tables' : 'Bars'}</button>)}
        </div>
        <p className="text-xs text-muted">{total.shipments} shipments · {total.containers} containers. Test, cancelled and legacy-imported bookings are not counted.</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        {TABLES.map(([k, title, col]) => {
          let list: ShipmentGroupRow[] = shipmentsBy(inPeriod, k, containersOf)
          if (order === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name))
          const max = Math.max(1, ...list.map((r) => r.containers))
          return (
            <Card key={k} className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line px-5 py-2.5">
                <h2 className="text-sm font-semibold">{title}</h2>
                <CsvButton filename={`shipments-${k}`} rows={[...list.map((r) => ({ [col]: r.name, Shipments: r.shipments, Containers: r.containers })), { [col]: 'Total', Shipments: total.shipments, Containers: total.containers }]} />
              </div>
              {view === 'table' ? (
                <table className="w-full text-left text-sm">
                  <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-2 font-medium">{col}</th><th className="px-3 py-2 text-right font-medium">Shipments</th><th className="px-5 py-2 text-right font-medium">Containers</th></tr></thead>
                  <tbody>
                    {list.map((r) => <tr key={r.name} className="border-b border-line"><td className="px-5 py-1.5 text-[13px]">{r.name}</td><td className="px-3 py-1.5 text-right font-mono text-xs">{r.shipments}</td><td className="px-5 py-1.5 text-right font-mono text-xs">{r.containers}</td></tr>)}
                    {list.length === 0 && <tr><td colSpan={3} className="px-5 py-6 text-center text-sm text-muted">No shipments in this period.</td></tr>}
                    <tr className="bg-surface-2 font-semibold"><td className="px-5 py-2 text-[13px]">Total</td><td className="px-3 py-2 text-right font-mono text-xs">{total.shipments}</td><td className="px-5 py-2 text-right font-mono text-xs">{total.containers}</td></tr>
                  </tbody>
                </table>
              ) : (
                <ul className="space-y-1.5 px-5 py-3">
                  {list.map((r, ri) => (
                    <li key={r.name} className="grid grid-cols-[minmax(6rem,10rem)_1fr] items-center gap-3 text-xs">
                      <span className="truncate text-heading" title={r.name}>{r.name}</span>
                      <span className="flex items-center gap-2">
                        <span className={`h-4 rounded-r-[4px] bg-primary/80 ${ri < 15 ? 'm-scale-x' : ''}`} style={{ width: `${Math.max(2, (r.containers / max) * 100)}%` }} />
                        <span className="whitespace-nowrap font-mono text-[11px] text-muted">{r.containers} cont · {r.shipments} shp</span>
                      </span>
                    </li>
                  ))}
                  {list.length === 0 && <li className="py-4 text-center text-sm text-muted">No shipments in this period.</li>}
                </ul>
              )}
            </Card>
          )
        })}
      </div>
      {fin && (
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-5 py-2.5">
            <h2 className="text-sm font-semibold">Profit by agent (USD) · Admin only</h2>
            <CsvButton filename="profit-by-agent" rows={fin.map((r) => ({ Agent: r.agent, Bookings: r.n, 'Profit (USD)': r.profit.toFixed(2) }))} />
          </div>
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted"><th className="px-5 py-2 font-medium">Agent</th><th className="px-3 py-2 text-right font-medium">Bookings</th><th className="px-5 py-2 text-right font-medium">Profit (USD)</th></tr></thead>
            <tbody>{fin.map((r) => <tr key={r.agent} className="border-b border-line"><td className="px-5 py-1.5 text-[13px]">{r.agent}</td><td className="px-3 py-1.5 text-right font-mono text-xs">{r.n}</td><td className={`px-5 py-1.5 text-right font-mono text-xs ${profitTone(r.profit)}`}>{money(r.profit)}</td></tr>)}
              {fin.length === 0 && <tr><td colSpan={3} className="px-5 py-6 text-center text-sm text-muted">No agent bookings in this period.</td></tr>}</tbody>
          </table>
          <p className="px-5 py-2 text-[11px] text-muted">Counted by booking request date (creation date when empty), the same as agent statements.</p>
        </Card>
      )}
    </div>
  )
}
