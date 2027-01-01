import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Loading } from '../ui/Loading'
import { RatesPanel, type RateLine } from '../ff/RateLines'
import { LaneMemory } from '../ff/LaneMemory'
import { amountIn, AdminTag, inr, LockPage, thCls, useIsAdmin } from './shared'
import { useAccess } from '../../lib/access'
import { agentProfit, bookingRebate, loadAgentRateRows, loadBookingPrepaid, loadPartyNames, rebateHead, savedAgentRate } from '../../lib/agentRates'
import { profitTone } from '../../lib/profitTone'

/**
 * Screen 14, Rates: sell, buy, rebate (from or to its party, SQL 1975), incentive (SQL 2270) and profit per charge. 15 Dec: profit = sell − buy; 20 Dec (Ameya): profit = sell − buy − incentive; rebate = payable to line − buy, collect only. Admin only; the database returns nothing to staff, and staff get the lock page here.
 * Top: one table (charge, basis, qty, currency, sell, buy, rebate, profit) with totals in INR at the booking-date rate.
 * Below: the existing editors, opened by Add charge, and Use lane rates (the last bookings for this customer and lane).
 * Drop-in for the Rates tab of the booking (T3 passes the same values it gives <RatesPanel>).
 */
interface Ctx { fx_rate: number | null; fx_date: string | null }
interface AgentRow { container_type: string; currency: 'USD' | 'INR'; sell_rate: number; buy_rate: number; rebate_rate: number; line_paid_rate: number | null; rebate_direction: 'from' | 'to'; rebate_party_id: string | null; incentive_rate: number }
interface Charge { item_name: string; unit: string; quantity: number; currency: string; sell_rate: number }

export function RatesTab(p: { shipmentDbId: string | undefined; canEdit: boolean; agentId?: string | null; agentName?: string | null; direction?: 'Import' | 'Export' | null; onPrefill?: (lines: RateLine[]) => void }) {
  const admin = useIsAdmin()
  const access = useAccess()
  const mayView = admin || access.can('rb.rates.view')
  // 1240: rebate from agent and profit columns are Admin only (staff with the rates tick see sell and buy)
  const [qty, setQty] = useState<Map<string, number>>(new Map())
  const [agent, setAgent] = useState<AgentRow[]>([])
  const [charges, setCharges] = useState<Charge[]>([])
  const [ctx, setCtx] = useState<Ctx | null>(null)
  const [prepaid, setPrepaid] = useState(false)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [lanes, setLanes] = useState(false)
  const [tick, setTick] = useState(0)
  // 1975: the rebate column says who it is from or to
  const [rebHead, setRebHead] = useState('Rebate to agent')

  const load = useCallback(async () => {
    if (!p.shipmentDbId || !mayView) { setLoading(false); return }
    const [c, a, r, cn, pp] = await Promise.all([
      supabase.rpc('agent_rates_context', { p_ship: p.shipmentDbId }),
      loadAgentRateRows([p.shipmentDbId]),
      supabase.from('ff_rate_lines').select('item_name, unit, quantity, currency, sell_rate').eq('ff_shipment_id', p.shipmentDbId).order('created_at'),
      supabase.from('ff_containers').select('size_type').eq('ff_shipment_id', p.shipmentDbId),
      loadBookingPrepaid(p.shipmentDbId),
    ])
    const m = new Map<string, number>()
    for (const x of (cn.data as { size_type: string | null }[]) ?? []) if (x.size_type) m.set(x.size_type, (m.get(x.size_type) ?? 0) + 1)
    const br = bookingRebate(a)
    const names = await loadPartyNames([br.partyId])
    setRebHead(rebateHead(br.dir, br.partyId, br.partyId ? names.get(br.partyId) : p.agentName))
    setQty(m); setCtx((c.data as Ctx) ?? null); setAgent(a as AgentRow[]); setPrepaid(pp); setCharges((r.data as Charge[]) ?? [])
    setLoading(false)
  }, [p.shipmentDbId, mayView, p.agentName])
  useEffect(() => { void load() }, [load, tick])

  const fx = ctx?.fx_rate ? Number(ctx.fx_rate) : null
  const toInr = (n: number, cur: string) => (cur === 'INR' ? n : fx ? n * fx : null)

  const rows = useMemo(() => {
    const out: { charge: string; basis: string; qty: number; cur: string; sell: number; buy: number | null; rebate: number | null; inc: number | null }[] = []
    for (const a of agent) {
      const q = qty.get(a.container_type) ?? 0
      const u = savedAgentRate(a, prepaid)   // 16 Dec: every figure as typed; rebate 0 on prepaid
      out.push({ charge: `Ocean freight (${a.container_type})`, basis: 'per container', qty: q, cur: a.currency, sell: q * u.sell, buy: q * u.buy, rebate: q * u.rebate, inc: q * u.incentive })
    }
    for (const c of charges) out.push({ charge: c.item_name, basis: c.unit, qty: Number(c.quantity), cur: c.currency, sell: Number(c.quantity) * Number(c.sell_rate), buy: null, rebate: null, inc: null })
    return out
  }, [agent, charges, qty, prepaid])

  const totals = useMemo(() => {
    let sell = 0, buy = 0, reb = 0, inc = 0, ok = true
    for (const r of rows) {
      const s = toInr(r.sell, r.cur), b = toInr(r.buy ?? 0, r.cur), x = toInr(r.rebate ?? 0, r.cur), i = toInr(r.inc ?? 0, r.cur)
      if (s === null || b === null || x === null || i === null) { ok = false; continue }
      sell += s; buy += b; reb += x; inc += i
    }
    return { sell, buy, reb, inc, profit: agentProfit(sell, buy, inc), ok }
  }, [rows, fx]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!mayView) return <LockPage title="Rates" what="Rates" />
  if (loading) return <Loading />

  return (
    <div className="space-y-4" data-testid="rates-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2"><h3 className="text-[14px] font-semibold text-text">Rates</h3><AdminTag /></div>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => setLanes((v) => !v)}>{lanes ? 'Hide lane rates' : 'Use lane rates'}</Button>
          <Button size="sm" onClick={() => setEditing((v) => !v)}>{editing ? 'Close editor' : 'Add charge'}</Button>
        </div>
      </div>

      {lanes && p.shipmentDbId && <LaneMemory shipmentDbId={p.shipmentDbId} />}

      <div className="overflow-x-auto rounded-card border border-border bg-surface">
        <table className="w-full text-[12px]">
          <thead><tr className="bg-surface-head"><th className={thCls}>Charge</th><th className={thCls}>Basis</th><th className={`${thCls} text-right`}>Qty</th><th className={thCls}>Currency</th>{admin && <><th className={`${thCls} text-right`}>Ocean freight</th><th className={`${thCls} text-right`}>Incentive</th></>}<th className={`${thCls} text-right`}>{admin ? 'Final sell' : 'Sell'}</th><th className={`${thCls} text-right`}>Buy</th>{admin && <><th className={`${thCls} text-right`}>{rebHead}</th><th className={`${thCls} text-right`}>Profit</th></>}</tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const profit = r.buy === null ? null : agentProfit(r.sell, r.buy, r.inc)
              return (
                <tr key={i} className="h-11 border-t border-border">
                  <td className="px-3 text-text">{r.charge}</td>
                  <td className="px-3 text-text-2">{r.basis}</td>
                  <td className="px-3 text-right font-mono text-text-2">{r.qty}</td>
                  <td className="px-3 text-text-2">{r.cur}</td>
                  {admin && <><td className="px-3 text-right font-mono amt-sell">{r.inc === null ? '—' : amountIn(r.cur, r.sell - r.inc)}</td><td className="px-3 text-right font-mono amt-incentive">{r.inc === null ? '—' : amountIn(r.cur, r.inc)}</td></>}
                  <td className="px-3 text-right font-mono amt-sell">{amountIn(r.cur, r.sell)}</td>
                  <td className="px-3 text-right font-mono amt-buy">{r.buy === null ? '—' : amountIn(r.cur, r.buy)}</td>
                  {admin && <td className="px-3 text-right font-mono amt-rebate">{r.rebate === null ? '—' : amountIn(r.cur, r.rebate)}</td>}
                  {admin && <td className={`px-3 text-right font-mono ${profitTone(profit)}`}>{profit === null ? '—' : amountIn(r.cur, profit)}</td>}
                </tr>
              )
            })}
            {rows.length === 0 && <tr><td colSpan={admin ? 10 : 6} className="px-4 py-8 text-center text-text-muted">No rates yet. Press Add charge, or Use lane rates to see what this lane cost before.</td></tr>}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-border bg-surface-head text-[12px] font-semibold">
                <td className="px-3 py-2.5 text-text" colSpan={4}>Total in INR{fx ? <span className="ml-2 font-normal text-text-muted">at ₹{fx} per USD{ctx?.fx_date ? `, ${ctx.fx_date}` : ''}</span> : <span className="ml-2 font-normal text-danger">no USD rate saved: totals incomplete</span>}</td>
                {admin && <><td /><td className="px-3 py-2.5 text-right font-mono amt-incentive">{inr(totals.inc)}</td></>}
                <td className="px-3 py-2.5 text-right font-mono amt-sell">{inr(totals.sell)}</td>
                <td className="px-3 py-2.5 text-right font-mono amt-buy">{inr(totals.buy)}</td>
                {admin && <td className="px-3 py-2.5 text-right font-mono amt-rebate">{inr(totals.reb)}</td>}
                {admin && <td className={`px-3 py-2.5 text-right font-mono ${profitTone(totals.profit)}`}>{inr(totals.profit)}</td>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {editing && (
        <div className="rounded-card border border-border bg-surface p-4">
          <RatesPanel shipmentDbId={p.shipmentDbId} canEdit={p.canEdit} admin={admin} agentId={p.agentId} agentName={p.agentName} direction={p.direction} onPrefill={p.onPrefill} onNoteCreated={() => setTick((t) => t + 1)} />
          <div className="mt-3 text-right"><Button size="sm" variant="secondary" onClick={() => { setEditing(false); setTick((t) => t + 1) }}>Done, refresh table</Button></div>
        </div>
      )}
    </div>
  )
}
