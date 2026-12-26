import type { KlBoxRow } from './klBoxes'

/**
 * The NVOCC figures of the Kinetic Home and the lists they open (E3, with C5 of the bookings package): /nvocc?show=<word> lists exactly the bookings the same function
 * here counts, so a figure and its list can never disagree. Pure; `today` is the date in India. Test bookings never reach these functions.
 */
export interface NvFig { status: string; cancelled: boolean; etd: string | null; eta: string | null; created: string | null; hbl?: string | null }

const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '')
const plus = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
/** Monday of the week `today` is in: the freight lists count from there too (components/ops/data.ts, weekOf). */
const monday = (iso: string) => plus(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7))
export const AHEAD = 15

const CLOSED = ['Closed', 'Cancelled', 'Void', 'Voided'], ARRIVED = ['Arrived', 'Delivered', 'Empty returned']
export const nvLive = (b: NvFig) => !b.cancelled && !CLOSED.includes(b.status)
const before = (b: NvFig) => nvLive(b) && !ARRIVED.includes(b.status)
const inWindow = (d: string, today: string) => !!d && d >= monday(today) && d <= plus(today, AHEAD)

export const nvArriving15 = (b: NvFig, today: string) => before(b) && inWindow(day(b.eta), today)
export const nvSailing15 = (b: NvFig, today: string) => before(b) && inWindow(day(b.etd), today)
export const nvNoEta = (b: NvFig) => before(b) && !day(b.eta)
export const nvNoHbl = (b: NvFig) => nvLive(b) && !(b.hbl ?? '').trim()
export const nvThisMonth = (b: NvFig, today: string) => !b.cancelled && day(b.created).startsWith(today.slice(0, 7))

/* ── our containers past their free days (E8): one count for Home, Fleet, Everything and Free days & M&R ── */
/** Container number → days over, from MNR's own rows (kl_mnr_boxes, whose days come from the container clock), never from the old free days typed on the container. */
export const lateBoxes = (rows: Pick<KlBoxRow, 'no' | 'back' | 'left'>[]): Map<string, number> => {
  const m = new Map<string, number>()
  for (const r of rows) if (r.no && !r.back && r.left !== null && r.left < 0) m.set(r.no, Math.max(m.get(r.no) ?? 0, -r.left))
  return m
}
