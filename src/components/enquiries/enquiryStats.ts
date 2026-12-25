import type { OpsRow } from '../reports/ops/opsReportData'
import { boxesOf, laneOf, lossLabel, LOSS_REASONS, type Enquiry } from '../../lib/enquiries'

/**
 * RKS change 6 (19 Dec): the numbers behind the party page's Enquiries tab and the Reports Enquiries tab. Pure functions over
 * the enquiries (Admin-only table) and the booking rows the Reports page already reads (no money).
 */

export interface WinRow {
  key: string
  enquiries: number
  open: number
  won: number
  lost: number
  /** Won out of decided (Won + Lost), as a whole percent; null when nothing is decided yet. */
  winRate: number | null
  boxes: number
  topLoss: string
}

const rate = (won: number, decided: number) => (decided > 0 ? Math.round((won / decided) * 100) : null)

/** Enquiries grouped by a key (lane, customer, agent...), with Open/Won/Lost, win rate and the most common loss reason. */
export function winBy(list: Enquiry[], key: (e: Enquiry) => string): WinRow[] {
  const m = new Map<string, Enquiry[]>()
  for (const e of list) { const k = key(e) || '—'; m.set(k, [...(m.get(k) ?? []), e]) }
  return [...m.entries()].map(([k, es]) => {
    const won = es.filter((e) => e.status === 'Won').length
    const lost = es.filter((e) => e.status === 'Lost').length
    const reasons = lossCounts(es)
    return {
      key: k, enquiries: es.length, open: es.length - won - lost, won, lost, winRate: rate(won, won + lost),
      boxes: es.reduce((a, e) => a + boxesOf(e).boxes, 0), topLoss: reasons[0]?.n ? reasons[0].label : '',
    }
  }).sort((a, b) => b.enquiries - a.enquiries || a.key.localeCompare(b.key))
}

export function totalsOf(list: Enquiry[]) {
  const won = list.filter((e) => e.status === 'Won').length
  const lost = list.filter((e) => e.status === 'Lost').length
  return { enquiries: list.length, open: list.length - won - lost, won, lost, winRate: rate(won, won + lost) }
}

/** Lost enquiries per reason, most first (every reason listed, zeros last). */
export function lossCounts(list: Enquiry[]): { key: string; label: string; n: number; boxes: number }[] {
  const lost = list.filter((e) => e.status === 'Lost')
  return LOSS_REASONS.map((r) => {
    const es = lost.filter((e) => e.loss_reason === r.key)
    return { key: r.key, label: r.label, n: es.length, boxes: es.reduce((a, e) => a + boxesOf(e).boxes, 0) }
  }).sort((a, b) => b.n - a.n)
}

export const enquiryLane = (e: Enquiry) => laneOf(e)
export const enquiryReason = (e: Enquiry) => lossLabel(e.loss_reason)

/** Agent lag per agent, from the bookings: average, fastest and slowest days, and how many bookings carry both dates. */
export function agentLag(rows: OpsRow[]): { agent: string; bookings: number; withDates: number; avg: number | null; min: number | null; max: number | null }[] {
  const m = new Map<string, OpsRow[]>()
  for (const r of rows) { const k = r.agent || '—'; m.set(k, [...(m.get(k) ?? []), r]) }
  return [...m.entries()].map(([agent, rs]) => {
    const lags = rs.map((r) => r.agentLagDays).filter((n): n is number => typeof n === 'number')
    return {
      agent, bookings: rs.length, withDates: lags.length,
      avg: lags.length ? Math.round((lags.reduce((a, n) => a + n, 0) / lags.length) * 10) / 10 : null,
      min: lags.length ? Math.min(...lags) : null, max: lags.length ? Math.max(...lags) : null,
    }
  }).sort((a, b) => (a.avg ?? 1e9) - (b.avg ?? 1e9) || b.bookings - a.bookings)
}

export function averageLag(rows: OpsRow[]): { avg: number | null; n: number } {
  const lags = rows.map((r) => r.agentLagDays).filter((n): n is number => typeof n === 'number')
  return { avg: lags.length ? Math.round((lags.reduce((a, n) => a + n, 0) / lags.length) * 10) / 10 : null, n: lags.length }
}

/**
 * Strongest agent and customer on each lane: the one with the most TEU booked on that lane (containers when no size is known),
 * with their share of the lane. The agent also carries its average lag on that lane, and each lane its enquiry win rate.
 */
export function strongestPerLane(rows: OpsRow[], enquiries: Enquiry[]) {
  const lanes = new Map<string, OpsRow[]>()
  for (const r of rows) lanes.set(r.lane, [...(lanes.get(r.lane) ?? []), r])
  const weight = (r: OpsRow) => r.teu || r.containers
  const top = (rs: OpsRow[], key: (r: OpsRow) => string) => {
    const m = new Map<string, number>()
    for (const r of rs) { const k = key(r); if (k) m.set(k, (m.get(k) ?? 0) + weight(r)) }
    const best = [...m.entries()].sort((a, b) => b[1] - a[1])[0]
    return best ? { name: best[0], amount: best[1] } : null
  }
  const enqByLane = new Map<string, Enquiry[]>()
  for (const e of enquiries) { const k = laneOf(e); enqByLane.set(k, [...(enqByLane.get(k) ?? []), e]) }
  return [...lanes.entries()].map(([lane, rs]) => {
    const amount = rs.reduce((a, r) => a + weight(r), 0)
    const agent = top(rs, (r) => r.agent)
    const customer = top(rs, (r) => r.customer)
    const agentLags = rs.filter((r) => agent && r.agent === agent.name).map((r) => r.agentLagDays).filter((n): n is number => typeof n === 'number')
    const enq = totalsOf(enqByLane.get(lane) ?? [])
    return {
      lane, bookings: rs.length, teu: rs.reduce((a, r) => a + r.teu, 0), containers: rs.reduce((a, r) => a + r.containers, 0),
      agent: agent?.name ?? '', agentShare: agent && amount ? Math.round((agent.amount / amount) * 100) : 0,
      agentLag: agentLags.length ? Math.round((agentLags.reduce((a, n) => a + n, 0) / agentLags.length) * 10) / 10 : null,
      customer: customer?.name ?? '', customerShare: customer && amount ? Math.round((customer.amount / amount) * 100) : 0,
      enquiries: enq.enquiries, winRate: enq.winRate,
    }
  }).sort((a, b) => b.teu - a.teu || b.bookings - a.bookings)
}

const ymOf = (d: string) => d.slice(0, 7)
const addMonths = (ym: string, n: number) => { const y = Number(ym.slice(0, 4)); const m = Number(ym.slice(5, 7)) - 1 + n; return `${y + Math.floor(m / 12)}-${String(((m % 12) + 12) % 12 + 1).padStart(2, '0')}` }
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) + 1

/**
 * What a customer gives us a month: their boxes booked with us over the last 12 months (this month included), divided by the
 * months since their first booking in that window (at most 12), so a new customer is not diluted by months before they came.
 */
export function givenPerMonth(rows: OpsRow[], todayYm: string): { boxesPerMonth: number; months: number; boxes: number } {
  const from = addMonths(todayYm, -11)
  const inWindow = rows.filter((r) => r.date && ymOf(r.date) >= from && ymOf(r.date) <= todayYm)
  if (!inWindow.length) return { boxesPerMonth: 0, months: 0, boxes: 0 }
  const first = inWindow.map((r) => ymOf(r.date)).sort()[0]
  const months = Math.max(1, monthsBetween(first, todayYm))
  const boxes = inWindow.reduce((a, r) => a + r.containers, 0)
  return { boxesPerMonth: Math.round((boxes / months) * 10) / 10, months, boxes }
}

/** Count of names, most first (blank names left out). */
export function tallyNames(names: string[]): [string, number][] {
  const m = new Map<string, number>()
  for (const n of names.map((x) => x.trim()).filter(Boolean)) m.set(n, (m.get(n) ?? 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
}
