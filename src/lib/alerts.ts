import { dayAdd, freightUsd, perTeu, tight, type CompanyFigures, type FBooking } from './companyFigures.ts'
import { ckey, creditOf, type CreditRow, type CustomerData } from './customerFigures.ts'
/**
 * Alerts, exceptions only (January change 34), RKS and Kinetic: pure rules over figures other pages already read.
 *  Below the floor   an open booking whose freight profit per TEU (ocean freight less buy, the incentive left out) is under the floor an Admin sets. A closed one can no longer be put right.
 *  No booking        a customer who booked in the last 12 months, but not in the last 30 days.
 *  Over the limit    Outstanding above the credit limit typed for the customer.
 *  Line above        the USD total of the line's invoices is more than buy + rebate (line_over_payable, SQL 4082).
 */
export const IDLE_DAYS = 30
export interface LineOver { id: string; nv: boolean; ref: string; line: string | null; n: number; billed: number; payable: number; excess: number }
export interface Below { b: FBooking; per: number }
export interface Idle { key: string; name: string; last: string; days: number; teu90: number }
export interface Alerts { below: Below[]; idle: Idle[]; credit: CreditRow[]; over: LineOver[]; n: number }

const cents = (n: number) => Math.round(n * 100) / 100
export function belowFloor(rows: FBooking[], floor: number | null): Below[] {
  if (floor === null) return []
  return rows.flatMap((b) => { const per = !b.closed && b.w ? perTeu(freightUsd(b), b.teu) : null; return per !== null && cents(per) < floor ? [{ b, per: cents(per) }] : [] })
    .sort((x, y) => x.per - y.per || y.b.teu - x.b.teu || x.b.ref.localeCompare(y.b.ref))
}
export function idleIn(rows: FBooking[], today: string): Idle[] {
  const m = new Map<string, Idle>(), since = dayAdd(today, -89)
  for (const b of rows) {
    if (!b.customer || b.customer === '—' || b.booked > today) continue
    // by name: one customer can stand under two records, and a booking on either is a booking
    const k = tight(b.customer) || ckey(b.cid, b.customer), g = m.get(k) ?? { key: '', name: b.customer, last: '', days: 0, teu90: 0 }
    if (b.booked > g.last) { g.last = b.booked; g.key = ckey(b.cid, b.customer) }
    if (b.booked >= since) g.teu90 += b.teu
    m.set(k, g)
  }
  return [...m.values()].map((g) => ({ ...g, days: Math.round((Date.parse(today) - Date.parse(g.last.slice(0, 10))) / 86_400_000) })).filter((g) => g.days > IDLE_DAYS && g.days <= 365)
    .sort((a, b) => b.teu90 - a.teu90 || b.last.localeCompare(a.last) || a.name.localeCompare(b.name))
}
export function alertsOf(d: CompanyFigures, c: CustomerData, floor: number | null, over: LineOver[]): Alerts {
  const below = belowFloor(d.bookings, floor), idle = idleIn(d.bookings, d.today), credit = creditOf(c).filter((r) => r.over).sort((a, b) => b.owed - b.limit! - (a.owed - a.limit!))
  return { below, idle, credit, over, n: below.length + idle.length + credit.length + over.length }
}
