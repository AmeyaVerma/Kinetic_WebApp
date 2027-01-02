import { inR, tight, type CompanyFigures, type FBooking, type Range } from './companyFigures.ts'
import { dayOf, latestFirst, lineName, perTeuUsd, type RateRow } from './ratesBoard.ts'
/**
 * The Agents page (January change 24), RKS and Kinetic: pure rules over company_figures (bookings), rates_board (rates) and agent_figures (SQL 4088).
 *  Confirmation time  days from the date the booking went to the agent to the line's booking confirmation. A confirmation dated before that is a wrong date: counted nowhere, named on the page.
 *  Rebate credit      rebate x containers of the bookings of the period: the agent's credit to us, set off on the agent SOA.
 *  Average buy        per TEU in USD, weighted by TEUs.
 */
export interface AgentBk { id: string; sent: string | null; conf: string | null; rebate: number | null }
export interface AgentData { usd: number | null; rows: AgentBk[] }
export const akey = (b: { aid: string | null; agent: string | null }) => b.aid || tight(b.agent ?? '') || ''
export const daysOf = (x?: AgentBk) => (x?.sent && x.conf ? Math.round((Date.parse(x.conf) - Date.parse(x.sent)) / 86_400_000) : null)
export interface AgentRow { key: string; name: string; n: number; teu: number; open: number; /** average days; null = no booking with both dates */ days: number | null; daysN: number; lines: string[]; buy: number | null; rebate: number }
const add = <T,>(l: T[], f: (x: T) => number) => l.reduce((a, x) => a + f(x), 0), two = (n: number) => Math.round(n * 100) / 100
/** Average buy per TEU over rate rows that have one. */
export function avgBuy(rows: RateRow[], usd: number | null): number | null {
  const l = rows.flatMap((r) => { const v = perTeuUsd(r.buy, r.buy_cur, r, usd); return v === null || !r.n ? [] : [{ v, w: r.n * r.teu! }] }), w = add(l, (x) => x.w)
  return w ? two(add(l, (x) => x.v * x.w) / w) : null
}
export const rebatesOf = (rows: FBooking[], a: AgentData) => { const ids = new Set(rows.map((b) => b.id)); return two(add(a.rows.filter((x) => ids.has(x.id)), (x) => x.rebate ?? 0)) }
/** Booked in the period, largest first. Bookings without an agent are not in it. */
export function agentsIn(d: CompanyFigures, a: AgentData, rates: RateRow[], span: Range): AgentRow[] {
  const by = new Map(a.rows.map((x) => [x.id, x])), m = new Map<string, FBooking[]>(), rate = new Map<string, RateRow[]>()
  for (const r of rates) rate.set(r.id, [...(rate.get(r.id) ?? []), r])
  for (const b of d.bookings) if (inR(b.booked, span) && akey(b)) m.set(akey(b), [...(m.get(akey(b)) ?? []), b])
  return [...m].map(([key, l]) => {
    const days = l.map((b) => daysOf(by.get(b.id))).filter((n): n is number => n !== null && n >= 0)
    return { key, name: l.find((b) => b.agent)?.agent ?? '', n: l.length, teu: add(l, (b) => b.teu), open: l.filter((b) => !b.closed).length, days: days.length ? add(days, (n) => n) / days.length : null, daysN: days.length,
      lines: [...new Map(l.filter((b) => b.line).map((b) => [tight(b.line!), b.line!])).values()].sort((x, y) => x.localeCompare(y)), buy: avgBuy(l.flatMap((b) => rate.get(b.id) ?? []), d.usd), rebate: rebatesOf(l, a) }
  }).sort((x, y) => y.teu - x.teu || y.n - x.n || x.name.localeCompare(y.name))
}
/** The average over every booking, not over the agents. */
export const avgDays = (rows: AgentRow[]) => { const n = add(rows, (r) => r.daysN); return n ? add(rows, (r) => (r.days ?? 0) * r.daysN) / n : null }
export const slowest = (rows: AgentRow[]) => rows.filter((r) => r.days !== null).sort((a, b) => b.days! - a.days! || b.daysN - a.daysN)[0] ?? null
/** Bookings of the period whose confirmation is dated before the day they went to the agent. */
export function wrongDates(d: CompanyFigures, a: AgentData, span: Range, who?: string): FBooking[] {
  const by = new Map(a.rows.map((x) => [x.id, x]))
  return d.bookings.filter((b) => inR(b.booked, span) && akey(b) && (!who || akey(b) === who) && (daysOf(by.get(b.id)) ?? 0) < 0).sort((x, y) => x.ref.localeCompare(y.ref))
}
/** Ongoing rates: the latest buy of each agent, POL and line on open bookings. */
export function ongoing(rates: RateRow[], who?: string): RateRow[] {
  const m = new Map<string, RateRow>()
  for (const r of rates.filter((x) => !x.closed && x.buy && akey(x) && (!who || akey(x) === who)).sort(latestFirst)) { const k = `${akey(r)}|${tight(r.pol)}|${tight(lineName(r))}`; if (!m.has(k)) m.set(k, r) }
  return [...m.values()].sort((a, b) => (a.agent ?? '').localeCompare(b.agent ?? '') || a.pol.localeCompare(b.pol) || dayOf(b).localeCompare(dayOf(a)))
}
/** Buy, rebate and payable to line of one row, USD per TEU. The rebate of an NVOCC booking is in USD. */
export function agentRate(r: RateRow, usd: number | null) {
  const buy = perTeuUsd(r.buy, r.buy_cur, r, usd), rebate = perTeuUsd(r.rebate, r.nv ? 'USD' : r.cur, r, usd)
  return { buy, rebate, pay: buy === null ? null : two(buy + (rebate ?? 0)) }
}
export const dayWords = (n: number) => `${n.toFixed(1)} ${n.toFixed(1) === '1.0' ? 'day' : 'days'}`
