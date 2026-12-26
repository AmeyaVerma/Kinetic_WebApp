import type { KlBoxRow } from './klBoxes'

/**
 * The NVOCC figures of the Kinetic Home and the lists they open (E3, with C5 of the bookings package). With the switch booking_lists the database says which bookings a word
 * holds (kl_list_ids, SQL 3688; lib/nvLists.ts), and /nvocc?show=<word> lists the same ones. The rules here say the same in plain code, for while that switch is off.
 * Pure; `today` is the date in India. Test bookings never reach these functions.
 */
export interface NvFig { status: string; cancelled: boolean; etd: string | null; eta: string | null; hbl?: string | null }

const day = (v: string | null | undefined) => (v ? String(v).slice(0, 10) : '')
const plus = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
export const AHEAD = 15

const CLOSED = ['Closed', 'Cancelled', 'Void', 'Voided'], ARRIVED = ['Arrived', 'Delivered', 'Empty returned']
export const nvLive = (b: NvFig) => !b.cancelled && !CLOSED.includes(b.status)
const before = (b: NvFig) => nvLive(b) && !ARRIVED.includes(b.status)
const inWindow = (d: string, today: string) => !!d && d >= today && d <= plus(today, AHEAD)

export const nvArriving15 = (b: NvFig, today: string) => before(b) && inWindow(day(b.eta), today)
export const nvSailing15 = (b: NvFig, today: string) => before(b) && inWindow(day(b.etd), today)
/** Open as the bookings list says it (klNvList.ts, NV_DONE): once every empty is back a booking only waits to be closed. */
export const nvOpen = (b: NvFig) => nvLive(b) && b.status !== 'Empty returned'
export const nvNoHbl = (b: NvFig) => nvOpen(b) && !(b.hbl ?? '').trim()
/** The bookings of a word: those the database names, else those the rule here finds. */
export const nvPick = <T extends NvFig & { id: string }>(rows: T[], ids: Set<string> | null | undefined, rule: (b: T) => boolean): T[] => rows.filter(ids ? (b) => ids.has(b.id) : rule)

/* ── our containers past their free days (E8): one count for Home, Fleet, Everything and Free days & M&R ── */
/** Container number → days over, from MNR's own rows (kl_mnr_boxes, whose days come from the container clock), never from the old free days typed on the container. */
export const lateBoxes = (rows: Pick<KlBoxRow, 'no' | 'back' | 'left'>[]): Map<string, number> => {
  const m = new Map<string, number>()
  for (const r of rows) if (r.no && !r.back && r.left !== null && r.left < 0) m.set(r.no, Math.max(m.get(r.no) ?? 0, -r.left))
  return m
}
