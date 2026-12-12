/**
 * P11 K01 Home: the pure parts (no database import), so the domain tests can run them.
 * The data comes from 1012 (kl_home_steps, kl_home_fleet, kl_home_money), 1002 (kl_fleet_summary) and 1005 (kl_dnd_board).
 */
export interface HomeStep {
  bookingId: string
  bookingRef: string
  direction: string
  customer: string | null
  status: string
  step: string
  stepLabel: string
  dueOn: string | null
  detail: string | null
}
export interface FleetPortRow { port: string; available: number; outOrLoaded: number; mnr: number; need: number }
export interface MoneyRow { section: 'month' | 'dnd'; line: string; currency: string | null; amount: number | null; note: string | null }
export interface PastFreeRow { containerNo: string; customer: string | null; direction: string; over: number }

/** "Bookings by step", in the order the work runs. */
export const STEP_COUNT_LABEL: Record<string, string> = {
  cro: 'Waiting for CRO',
  vgm: 'Empty out, waiting VGM or SI',
  hbl: 'HBL draft with customer',
  sail: 'BL approved, waiting to sail',
  prealert: 'Sailed, BL not released',
  arrival: 'Import arriving this week',
  return: 'Empty return due',
  hold: 'On hold',
}
const ORDER = Object.keys(STEP_COUNT_LABEL)

export function stepCounts(steps: HomeStep[]): { key: string; label: string; n: number }[] {
  const n = new Map<string, number>()
  for (const s of steps) n.set(s.step, (n.get(s.step) ?? 0) + 1)
  return ORDER.filter((k) => k !== 'hold' || (n.get(k) ?? 0) > 0).map((k) => ({ key: k, label: STEP_COUNT_LABEL[k], n: n.get(k) ?? 0 }))
}

const dayNo = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / 86_400_000)

/** The badge beside a step: how far its date is from today. */
export function dueBadge(due: string | null, today: string): { text: string; tone: 'bad' | 'warn' | 'muted' } {
  if (!due) return { text: 'Open', tone: 'muted' }
  const d = dayNo(due) - dayNo(today)
  if (d < 0) return { text: `${-d} day${d === -1 ? '' : 's'} late`, tone: 'bad' }
  if (d === 0) return { text: 'Due today', tone: 'warn' }
  if (d === 1) return { text: 'Tomorrow', tone: 'muted' }
  return { text: `In ${d} days`, tone: 'muted' }
}

/** "Your list today": the steps whose date has come or comes in the next two days first, then the rest, at most `max`. */
export function todayList(steps: HomeStep[], today: string, max = 6): HomeStep[] {
  const t = dayNo(today)
  const key = (s: HomeStep) => (s.dueOn ? dayNo(s.dueOn) : t + 10_000)
  return steps.filter((s) => s.step !== 'hold').sort((a, b) => key(a) - key(b) || a.bookingRef.localeCompare(b.bookingRef)).slice(0, max)
}

/** Boxes still running past their free days, most days over first. Days only; amounts never pass through here. */
export function pastFreeDays(rows: { containerNo: string; customer: string | null; direction: string; daysUsed: number; freeDays: number; clockEnd: string | null }[]): PastFreeRow[] {
  return rows
    .filter((r) => !r.clockEnd && r.daysUsed > r.freeDays)
    .map((r) => ({ containerNo: r.containerNo, customer: r.customer, direction: r.direction, over: r.daysUsed - r.freeDays }))
    .sort((a, b) => b.over - a.over || a.containerNo.localeCompare(b.containerNo))
}

/** Ports where export bookings in the next 14 days need more boxes than the port has available. */
export function shortPorts(rows: FleetPortRow[]): { port: string; short: number }[] {
  return rows.filter((r) => r.need > r.available).map((r) => ({ port: r.port, short: r.need - r.available })).sort((a, b) => b.short - a.short)
}

/** Money in its own currency, Indian grouping for rupees. */
export function fmtMoney(cur: string | null, v: number | null | undefined): string {
  if (v == null) return ''
  const c = (cur ?? '').toUpperCase()
  const sym = c === 'INR' ? '₹' : c === 'USD' ? '$' : c === 'EUR' ? '€' : c
  const n = Math.round(Number(v)).toLocaleString(c === 'INR' ? 'en-IN' : 'en-US')
  return `${sym} ${n}`.trim()
}

export function greeting(hour: number): string {
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'
}
