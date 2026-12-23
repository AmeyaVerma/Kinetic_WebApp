/**
 * Pure rules for the Kinetic NVOCC bookings list (plan part 2, 18 Dec): the list now works like the freight bookings list
 * (views All / Arriving this week / DSR view, Filters, Save this view, Columns). No React and no database here, so the offline
 * tests (tests/nvlist) check every rule.
 */
import { nvInHomeView, nvSailing } from './klHome'

/* ── Status chips ──────────────────────────────────────────────────────────────────────────────────────── */

/** The shared chip colours (ui/Chip): grey booked, blue transit, teal arrived, green delivered, red hold. `muted` = outlined grey. */
export type NvChipLook = { variant: 'booked' | 'transit' | 'arrived' | 'delivered' | 'hold'; muted?: boolean }

/**
 * Status colours in the RKS stage colours, fewer of them (18 Dec): everything before sailing is grey like RKS "Booked", on the
 * water is blue, arrived teal, delivered and empty returned green, on hold red. Closed and Cancelled are an outlined grey, so a
 * finished booking reads as done and never looks like a new Booked one.
 */
export function nvChip(status: string): NvChipLook {
  switch (status) {
    case 'Sailed': case 'BL released': return { variant: 'transit' }
    case 'Arrived': return { variant: 'arrived' }
    case 'Delivered': case 'Empty returned': return { variant: 'delivered' }
    case 'Hold': return { variant: 'hold' }
    case 'Closed': case 'Cancelled': return { variant: 'booked', muted: true }
    default: return { variant: 'booked' }
  }
}
/** The word the chip shows ("Hold" reads "On hold", as on the freight list). */
export const nvStatusLabel = (status: string): string => (status === 'Hold' ? 'On hold' : status || 'Not set')

/** Done with: closed or cancelled. A booking whose empties are all back stays open until it is closed, as at RKS and on Home (24 Dec: the list and Home gave two different counts). */
export const NV_DONE = new Set(['Closed', 'Cancelled'])
export const nvIsDone = (status: string): boolean => NV_DONE.has(status)

/* ── Views and scopes ──────────────────────────────────────────────────────────────────────────────────── */

/** 'bl' is Bookings > BL pending (change 11, 19 Dec) */
export type NvView = 'all' | 'arriving' | 'dsr' | 'bl'
export type NvScope = 'all' | 'open' | 'sailing' | 'cutoff' | 'hold' | 'toclose' | 'noeta' | 'nombl' | 'closed'
export const NV_SCOPES: NvScope[] = ['open', 'sailing', 'cutoff', 'hold', 'toclose', 'noeta', 'nombl', 'closed']
export const NV_SCOPE_LABEL: Record<NvScope, string> = { all: 'All', open: 'Open', sailing: 'Sailing, next 15 days', toclose: 'Empties back, to be closed', noeta: 'No ETA', nombl: 'No MBL no.', cutoff: 'Cut-off in the next 7 days', hold: 'On hold', closed: 'Closed' }
export const isNvScope = (v: unknown): v is NvScope => v === 'all' || NV_SCOPES.includes(v as NvScope)

export interface NvListRow {
  direction: string
  status: string
  cancelled: boolean
  eta: string | null
  /** First planned cut-off (CY, gate close or SI), exports only. */
  cutoff: string | null
  etd?: string | null
  mbl?: string
}

const DAY = 86_400_000

/** Export cut-off between yesterday and 7 days ahead (the old "Cut-off in the next 7 days" tab). */
export function nvCutoffSoon(r: NvListRow, now: number): boolean {
  if (!r.cutoff || r.direction !== 'Export') return false
  const t = Date.parse(r.cutoff)
  return Number.isFinite(t) && t >= now - DAY && t <= now + 7 * DAY
}

/**
 * Arriving: the same bookings Home's Arriving card counts (open, not yet arrived, POD ETA today to 15 days on),
 * so ?show=arriving from Home lands on a tab with the same number.
 */
export const nvArriving = (r: NvListRow, today: string): boolean =>
  nvInHomeView('arriving', { status: r.status, cancelled: r.cancelled, eta: r.eta }, today)

export function nvInScope(r: NvListRow, s: NvScope, now: number): boolean {
  switch (s) {
    case 'all': return true
    case 'open': return !nvIsDone(r.status) && !r.cancelled
    case 'cutoff': return nvCutoffSoon(r, now)
    case 'hold': return r.status === 'Hold'
    case 'sailing': return nvSailing({ status: r.status, cancelled: r.cancelled, etd: r.etd ?? null }, new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now))
    case 'toclose': return r.status === 'Empty returned' && !r.cancelled
    // the same bookings Home's "Missing" card counts: open, cargo not finished
    case 'noeta': return !nvIsDone(r.status) && !r.cancelled && r.status !== 'Empty returned' && !r.eta
    case 'nombl': return !nvIsDone(r.status) && !r.cancelled && r.status !== 'Empty returned' && !(r.mbl ?? '').trim()
    case 'closed': return nvIsDone(r.status) || r.cancelled
  }
}

/** A Home card link: ?show=arriving opens the Arriving tab, ?show=open the All open scope; ?show=water stays a Home filter. */
export function nvFromHome(show: string | null): { view?: NvView; scope?: NvScope; water?: boolean } {
  if (show === 'arriving') return { view: 'arriving' }
  if (show === 'bl') return { view: 'bl' }
  if (show === 'open' || show === 'sailing' || show === 'toclose' || show === 'noeta' || show === 'nombl') return { view: 'all', scope: show }
  if (show === 'water') return { view: 'all', water: true }
  return {}
}

/* ── Filters (OR within one filter, AND across) ────────────────────────────────────────────────────────── */

export type NvKey = 'party' | 'shipper' | 'pol' | 'pod' | 'line' | 'agent' | 'boxType' | 'depot' | 'status'
export const NV_KEYS: NvKey[] = ['party', 'shipper', 'pol', 'pod', 'line', 'agent', 'boxType', 'depot', 'status']
export const NV_KEY_LABEL: Record<NvKey, string> = { party: 'Customer', shipper: 'Shipper', pol: 'POL', pod: 'POD', line: 'Line', agent: 'Agent', boxType: 'Container type', depot: 'Depot', status: 'Status' }
export interface NvListFilters { type: '' | 'Import' | 'Export'; keys: Record<NvKey, string[]>; etdFrom: string; etdTo: string }
export const emptyNvListFilters = (): NvListFilters => ({ type: '', keys: { party: [], shipper: [], pol: [], pod: [], line: [], agent: [], boxType: [], depot: [], status: [] }, etdFrom: '', etdTo: '' })

/** What one booking holds for each filter: several values where a booking has several (two agents, two box types). */
export interface NvFacts { type: 'Import' | 'Export'; etd: string | null; values: Record<NvKey, string[]> }

const low = (s: string) => s.trim().toLowerCase()
const dayOf = (v: string | null | undefined) => (v ?? '').slice(0, 10)

export function nvFilterCount(f: NvListFilters): number {
  return NV_KEYS.reduce((n, k) => n + f.keys[k].length, 0) + (f.type ? 1 : 0) + (f.etdFrom || f.etdTo ? 1 : 0)
}

export function nvPasses(x: NvFacts, f: NvListFilters, skip?: NvKey): boolean {
  if (f.type && x.type !== f.type) return false
  for (const k of NV_KEYS) {
    if (k === skip || !f.keys[k].length) continue
    const have = x.values[k].map(low)
    if (!f.keys[k].some((v) => have.includes(low(v)))) return false
  }
  const etd = dayOf(x.etd)
  if ((f.etdFrom || f.etdTo) && !etd) return false
  if (f.etdFrom && etd < f.etdFrom) return false
  if (f.etdTo && etd > f.etdTo) return false
  return true
}

/** The choices of one filter, from the bookings in view, counted with the other filters already chosen; a ticked choice stays listed. */
export function nvPickOptions(rows: NvFacts[], f: NvListFilters, k: NvKey, label: (v: string) => string = (v) => v): { value: string; label: string; n: number }[] {
  const m = new Map<string, { value: string; label: string; n: number }>()
  for (const x of rows) {
    if (!nvPasses(x, f, k)) continue
    for (const v of new Set(x.values[k].filter((s) => s.trim()))) {
      const e = m.get(low(v)) ?? { value: v, label: label(v), n: 0 }
      e.n++
      m.set(low(v), e)
    }
  }
  for (const v of f.keys[k]) if (!m.has(low(v))) m.set(low(v), { value: v, label: label(v), n: 0 })
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label))
}

/** A saved or remembered view read back safely (a view saved before a filter existed gets it empty). */
export function normNvFilters(x: unknown): NvListFilters {
  const e = emptyNvListFilters()
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const keys = (o.keys && typeof o.keys === 'object' ? o.keys : {}) as Record<string, unknown>
  for (const k of NV_KEYS) e.keys[k] = Array.isArray(keys[k]) ? (keys[k] as unknown[]).map(String).filter(Boolean) : []
  return {
    ...e,
    type: o.type === 'Import' || o.type === 'Export' ? o.type : '',
    etdFrom: typeof o.etdFrom === 'string' ? o.etdFrom : '', etdTo: typeof o.etdTo === 'string' ? o.etdTo : '',
  }
}

/* ── Search ────────────────────────────────────────────────────────────────────────────────────────────── */

/** Search finds a booking by any of these texts; spaces and dashes are ignored (TGHU-1234567 finds TGHU1234567). */
export function nvSearchHit(texts: (string | null | undefined)[], q: string): boolean {
  const n = (s: string) => s.toLowerCase().replace(/[\s-]+/g, '')
  const needle = n(q.trim())
  if (!needle) return true
  return texts.some((t) => !!t && n(t).includes(needle))
}

/* ── Arrival sheet (customer sheet for NVOCC imports) ─────────────────────────────────────────────────── */

export const addDays = (iso: string, n: number): string => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** One box's clock from kl_box_clock (the same clock Free days and D&D uses); lifecycle dates stand in where it has not started. */
export interface NvBoxClock {
  containerNo: string
  clockStart: string | null
  clockEnd: string | null
  firstChargeDate: string | null
  /** Lifecycle box dates (container_activity_marks), used when the server clock has no start yet. */
  dischargeMark?: string | null
  emptyReturnMark?: string | null
}

/**
 * Free days till of a booking: the last free day of the box whose free days end first, among boxes still out (not returned).
 * Server clock first (first charge date minus one day). A box the server has not started but the lifecycle shows discharged
 * counts from its discharge date with the booking's destination free days, start day counted (as the MNR page does).
 */
export function nvFreeTill(boxes: NvBoxClock[], freeDaysDest: number | null | undefined): string | null {
  let best: string | null = null
  for (const b of boxes) {
    if (b.clockEnd || b.emptyReturnMark) continue
    let till: string | null = null
    if (b.clockStart && b.firstChargeDate) till = addDays(b.firstChargeDate, -1)
    else if (b.dischargeMark) till = addDays(b.dischargeMark, Math.max(0, Number(freeDaysDest ?? 0)) - 1)
    if (till && (!best || till < best)) best = till
  }
  return best
}

/**
 * The arrival sheet keeps an import until its boxes are back: it drops once the status is Empty returned, Closed or Cancelled, or
 * every box on it is returned empty. Bookings on hold never go to a customer (as on RKS's sheet).
 */
export function nvSheetKeeps(status: string, cancelled: boolean, boxes: NvBoxClock[]): boolean {
  if (cancelled || nvIsDone(status) || status === 'Empty returned' || status === 'Hold') return false
  if (boxes.length && boxes.every((b) => !!b.clockEnd || !!b.emptyReturnMark)) return false
  return true
}

/** The customer's four status words, as on RKS's sheet. */
export function nvSheetStatus(status: string): string {
  if (status === 'Sailed' || status === 'BL released') return 'Sailed'
  if (status === 'Arrived') return 'Arrived'
  if (status === 'Delivered') return 'Delivered'
  return 'Booked'
}
