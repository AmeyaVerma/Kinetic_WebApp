import type { OpsBooking } from '../components/ops/data'

/** The simple bookings list (Siddharth, 22 Dec): its pure parts, kept free of screens so the tests can load them. */

const norm = (v: string | null | undefined): string => (v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Everything a person may type to find a booking: its number, a container, HBL, MBL, the line's booking no., the names, the ports, the vessel. */
export type Findable = Pick<OpsBooking, 'ref' | 'containerNos' | 'hbl' | 'mbl' | 'lineBookingNo' | 'theirRef' | 'customer' | 'partyName' | 'shipper' | 'consignee' | 'line' | 'agent' | 'pol' | 'pod' | 'fpod' | 'vessel' | 'voyage'> & { customerRef?: string }

/**
 * Every word typed must be found somewhere on the booking, in any order ("maersk istanbul", "TGHU 1234567").
 * Case, spaces and dashes are ignored, so a number typed with spaces matches too.
 */
export function findsBooking(b: Findable, query: string): boolean {
  const words = query.split(/\s+/).map(norm).filter(Boolean)
  if (!words.length) return true
  const fields = [b.ref, ...b.containerNos, b.hbl, b.mbl, b.lineBookingNo, b.theirRef, b.customerRef, b.customer, b.partyName, b.shipper, b.consignee, b.line, b.agent, b.pol, b.pod, b.fpod, b.vessel, b.voyage].map(norm)
  const whole = words.join('')
  return fields.some((f) => f.includes(whole)) || words.every((w) => fields.some((f) => f.includes(w)))
}

/** The booking date: the day the booking request came in (Lifecycle step 1), else the day the booking was added. */
export const bookingDate = (requestDate: string | null | undefined, created: string): string => (requestDate || created || '')

export interface CustomerTeu { key: string; name: string; teu: number; bookings: number }
/**
 * TEUs per customer (Siddharth, 22 Dec: "add an option for monthly and overall wherever tues per customer is overall"), most first. `month` is
 * '' for overall or YYYY-MM for the bookings of one month, by booking date. Open and closed bookings both count, so the months add up to
 * overall and a past month does not shrink when its bookings close. A cancelled booking does not count.
 */
export type TeuRow = Pick<OpsBooking, 'customer' | 'customerKey' | 'teu' | 'unsized' | 'cancelled'> & { month: string }
export const countsForTeu = (b: Pick<TeuRow, 'cancelled' | 'month'>, month: string): boolean => !b.cancelled && (!month || b.month === month)
export function teuByCustomer(rows: TeuRow[], month = ''): { customers: CustomerTeu[]; teu: number; unsized: number } {
  const by = new Map<string, CustomerTeu>()
  let unsized = 0
  for (const b of rows) {
    if (!countsForTeu(b, month)) continue
    const g = by.get(b.customerKey) ?? { key: b.customerKey, name: b.customer || 'No customer', teu: 0, bookings: 0 }
    g.teu += b.teu; g.bookings++; unsized += b.unsized
    by.set(b.customerKey, g)
  }
  const customers = [...by.values()].sort((a, b) => b.teu - a.teu || b.bookings - a.bookings || a.name.localeCompare(b.name))
  return { customers, teu: customers.reduce((n, c) => n + c.teu, 0), unsized }
}
/** The months that hold a booking, newest first. */
export const monthsOf = (rows: { month: string }[]): string[] => [...new Set(rows.map((r) => r.month).filter(Boolean))].sort().reverse()
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthName = (ym: string): string => (/^\d{4}-(0[1-9]|1[0-2])$/.test(ym) ? `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}` : ym)

/**
 * Filters on the simple list (Siddharth, 22 Dec: "add these filters in capt khuranas bookings"): the full list's Import/Export, Customer, Shipper,
 * POL and POD, with its rules: several choices each, every filter and the search together, and the choices are the names on the bookings shown.
 */
export type SimplePick = 'party' | 'shipper' | 'pol' | 'pod'
export const SIMPLE_PICKS: SimplePick[] = ['party', 'shipper', 'pol', 'pod']
export type SimpleFilters = { type: '' | 'Import' | 'Export' } & Record<SimplePick, string[]>
export const NO_FILTERS: SimpleFilters = { type: '', party: [], shipper: [], pol: [], pod: [] }
export type Pickable = Pick<OpsBooking, 'type' | 'partyId' | 'partyName' | 'customer' | 'customerKey' | 'shipper' | 'pol' | 'pod'>

const tidy = (v: string): string => v.trim().replace(/\s+/g, ' ')
const labelOf = (b: Pickable, k: SimplePick): string => (k === 'party' ? b.partyName || b.customer : tidy(b[k] ?? ''))
/** Names compare without case or extra spaces; a customer goes by its Parties entry when the booking has one. */
const keyOf = (b: Pickable, k: SimplePick): string => (k === 'party' ? (b.partyId ? `id:${b.partyId}` : b.customerKey) : labelOf(b, k).toLowerCase())
const passes = (b: Pickable, f: SimpleFilters, skip?: SimplePick): boolean =>
  (!f.type || b.type === f.type) && SIMPLE_PICKS.every((k) => k === skip || !f[k].length || f[k].includes(keyOf(b, k)))

export const filterBookings = <T extends Pickable>(rows: T[], f: SimpleFilters): T[] => rows.filter((b) => passes(b, f))
export const countFilters = (f: SimpleFilters): number => (f.type ? 1 : 0) + SIMPLE_PICKS.reduce((n, k) => n + f[k].length, 0)

/** The choices of each filter with how many bookings each, following the other filters already chosen. A ticked choice always stays listed. */
export function filterOptions(rows: Pickable[], f: SimpleFilters): Record<SimplePick, { value: string; label: string; n: number }[]> {
  const out = {} as Record<SimplePick, { value: string; label: string; n: number }[]>
  for (const k of SIMPLE_PICKS) {
    const m = new Map<string, { value: string; label: string; n: number }>()
    for (const b of rows) {
      const value = keyOf(b, k), hit = passes(b, f, k)
      if (!value || (!hit && !f[k].includes(value))) continue
      const e = m.get(value) ?? { value, label: labelOf(b, k), n: 0 }
      if (hit) e.n++
      m.set(value, e)
    }
    out[k] = [...m.values()].sort((a, b) => a.label.localeCompare(b.label))
  }
  return out
}

export type SimpleSort = 'newest' | 'oldest' | 'eta'
export const SIMPLE_SORTS: [SimpleSort, string][] = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['eta', 'POD ETA, soonest first']]
/** The rows arrive newest first (by booking date). A booking with no ETA goes last. */
export function sortBookings<T extends { eta: string | null }>(rows: T[], sort: SimpleSort): T[] {
  if (sort === 'oldest') return [...rows].reverse()
  if (sort === 'eta') return [...rows].sort((a, b) => (a.eta?.slice(0, 10) ?? '9999').localeCompare(b.eta?.slice(0, 10) ?? '9999'))
  return rows
}
