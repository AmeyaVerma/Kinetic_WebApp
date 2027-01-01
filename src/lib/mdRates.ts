import type { Ship } from './companyReport'
import { agentProfit, isPrepaidTerms, savedAgentRate, type AgentRateRow } from './agentRates'

/** The booking's rates as totals for the MD view's list (Siddharth, 30 Dec: "the bookings to be seen as a list with the purchase rates and everything"): the same sums as the Rates card. */
export type RateKey = 'sell' | 'buy' | 'paid' | 'rebate' | 'incentive' | 'profit'
export interface RateTotals { /** what each figure comes to, per currency */ t: Record<RateKey, { cur: string; n: number }[]>; /** no profit while a sell or a buy is missing */ whole: boolean }
export const RATE_COLUMNS: { key: RateKey; label: string }[] = [{ key: 'sell', label: 'Final sell' }, { key: 'buy', label: 'Buy' }, { key: 'profit', label: 'Profit' }, { key: 'incentive', label: 'Incentive' }, { key: 'paid', label: 'Payable to line' }, { key: 'rebate', label: 'Rebate' }]

export function rateTotals(s: Pick<Ship, 'boxes' | 'n' | 'mbl_t'>, rows: AgentRateRow[]): RateTotals {
  const by = new Map<string, Record<RateKey, number>>(), prepaid = isPrepaidTerms(s.mbl_t, null)
  let boxes = 0, whole = rows.length > 0
  const seen: Record<RateKey, boolean> = { sell: false, buy: false, paid: false, rebate: false, incentive: false, profit: false }
  for (const r of rows) {
    const qty = s.boxes.filter((b) => b.s === r.container_type).length || (s.boxes.length ? 0 : rows.length === 1 ? s.n : r.saved_qty ?? 0)
    if (!qty) continue
    boxes += qty
    const u = savedAgentRate(r, prepaid), a = by.get(r.currency) ?? { sell: 0, buy: 0, paid: 0, rebate: 0, incentive: 0, profit: 0 }
    if (!u.sell || !u.buy) whole = false
    for (const [k, v] of [['sell', u.sell], ['buy', u.buy], ['paid', u.paid], ['rebate', Math.max(Number(r.rebate_rate ?? 0), 0)], ['incentive', u.incentive]] as const) if (v) { a[k] += qty * v; seen[k] = true }
    a.profit += qty * agentProfit(u.sell, u.buy, u.incentive)
    by.set(r.currency, a)
  }
  whole = whole && boxes === s.n && boxes > 0
  seen.profit = whole
  const of = (k: RateKey) => (seen[k] ? [...by].map(([cur, a]) => ({ cur, n: Math.round(a[k] * 100) / 100 })).filter((x) => x.n !== 0 || k === 'profit') : [])
  return { t: { sell: of('sell'), buy: of('buy'), paid: of('paid'), rebate: of('rebate'), incentive: of('incentive'), profit: of('profit') }, whole }
}
export const rateText = (l: { cur: string; n: number }[]): string => l.map((x) => `${x.n < 0 ? '−' : ''}${x.cur === 'INR' ? '₹' : '$'}${Math.abs(x.n).toLocaleString(x.cur === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 2 })}`).join(' + ')
