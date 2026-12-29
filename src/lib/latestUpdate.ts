/**
 * The customer sheet's Status at RKS and on Kinetic's freight forwarding (Siddharth, 24 Dec): not just Booked or Sailed but the latest thing that happened on the booking, with its date:
 * "DO received · 23 Dec", "1 container left to offload · 17 Dec". It comes from the lifecycle ticks and the containers' own dates; nothing is typed.
 * The sheet goes to customers, so invoices, payments, rates, job orders and an agent's hold never appear here.
 *
 * The latest is the newest date, with one guard: paperwork ticked late never hides a further move of the cargo. Once containers are out of the CFS,
 * a DO ticked today is old news. So every event has its place in the journey, and only events at or past the cargo's own furthest point count.
 */
export interface UpdateBox {
  discharged_on?: string | null; port_out_on?: string | null; fpod_in_on?: string | null; fpod_out_on?: string | null; cfs_in_on?: string | null; cfs_out_on?: string | null
  empty_dropoff_on?: string | null; empty_pickup_on?: string | null; gate_in_on?: string | null
}
export interface UpdateTick { code: string; on: string | null }
export interface Latest { text: string; on: string | null }

/** code: [place in the journey, what the customer reads, true when it is a move of the cargo itself] */
const IMPORT: Record<string, [number, string, boolean?]> = {
  imp_request: [1, 'Booking request received'], imp_booking_confirmed: [2, 'Booking confirmed'], imp_stuffing: [3, 'Containers stuffed', true], imp_on_board: [4, 'Sailed', true],
  imp_bl_draft: [5, 'HBL draft received'], imp_bl_confirm: [6, 'HBL draft confirmed'], imp_bl_final: [7, 'HBL finalised'], imp_odex_filing: [8, 'Filed on Odex'], imp_arrival_notice: [9, 'Arrival notice sent'],
  imp_discharged: [10, 'Discharged at POD', true], imp_port_out: [11, 'Out of port', true], imp_fpod_arrived: [12, 'Arrived at FPOD', true], imp_cfs_in: [13, 'Arrived at CFS', true],
  imp_obl_received: [14, 'Release BL received'], imp_odex: [15, 'DO requested'], imp_do_received: [16, 'DO received'], imp_do_release_cha: [17, 'DO released to CHA'],
  imp_cfs_out: [19, 'Out of CFS', true], imp_empty_drop: [20, 'All empties returned', true],
}
const EXPORT: Record<string, [number, string, boolean?]> = {
  exp_request: [1, 'Booking request received'], exp_line_confirmed: [2, 'Booking confirmed'], exp_etd_vessel: [3, 'Vessel confirmed'], exp_empty_pickup: [4, 'Empty containers picked up', true],
  exp_stuffing: [5, 'Containers stuffed', true], exp_si: [6, 'SI received'], exp_vgm: [7, 'VGM submitted'], exp_bl_draft: [8, 'HBL draft ready'], exp_bl_approved: [9, 'HBL draft approved'],
  exp_sb: [10, 'Shipping bill received'], exp_gate_in: [11, 'Gated in at POL', true], exp_leo: [12, 'LEO received'], exp_sailed: [13, 'Sailed', true], exp_bl_released: [14, 'BL released'],
  exp_arrived_fpod: [15, 'Arrived at FPOD', true],
}
type Date10 = string
/** the container dates that say how many of them have moved: field, code of its step, place, all of them, some of them */
const BOX_IMPORT: [keyof UpdateBox, string, number, string, (n: number, of: number) => string][] = [
  ['discharged_on', 'imp_discharged', 10, 'Discharged at POD', (n, of) => `${n} of ${of} discharged`],
  ['port_out_on', 'imp_port_out', 11, 'Out of port', (n, of) => `${n} of ${of} out of port`],
  ['fpod_in_on', 'imp_fpod_arrived', 12, 'Arrived at FPOD', (n, of) => `${n} of ${of} arrived at FPOD`],
  ['cfs_in_on', 'imp_cfs_in', 13, 'Arrived at CFS', (n, of) => `${n} of ${of} at CFS`],
  ['fpod_out_on', '', 18, 'Out of FPOD', (n, of) => `${n} of ${of} out of FPOD`],
  ['cfs_out_on', 'imp_cfs_out', 19, 'Out of CFS', (n, of) => `${n} of ${of} out of CFS`],
  ['empty_dropoff_on', 'imp_empty_drop', 20, 'All empties returned', (n, of) => `${of - n} container${of - n === 1 ? '' : 's'} left to offload`],
]
const BOX_EXPORT: typeof BOX_IMPORT = [
  ['empty_pickup_on', 'exp_empty_pickup', 4, 'Empty containers picked up', (n, of) => `${n} of ${of} empties picked up`],
  ['gate_in_on', 'exp_gate_in', 11, 'Gated in at POL', (n, of) => `${n} of ${of} gated in at POL`],
]
const day = (v: string | null | undefined): Date10 | null => (v ? v.slice(0, 10) : null)

/** `etdPassed`: the ETD when it has passed and nobody has ticked the sailing (an import); the sheet has always called that Sailed.
 *  null when nothing to tell is recorded; the sheet then keeps its plain word (Booked, Sailed, Arrived). `booked`: containers booked, which can be more than are entered. */
export function latestUpdate(type: 'Import' | 'Export', ticks: UpdateTick[], boxes: UpdateBox[], booked = 0, etdPassed: string | null = null, today: string = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10)): Latest | null {
  const steps = type === 'Import' ? IMPORT : EXPORT, of = Math.max(boxes.length, booked)
  const events: { rank: number; text: string; on: Date10 | null; move: boolean }[] = []
  const counted = new Set<string>()
  for (const [field, code, rank, all, some] of type === 'Import' ? BOX_IMPORT : BOX_EXPORT) {
    const on = boxes.map((b) => day(b[field])).filter((d): d is string => !!d && d <= today).sort() // a later date is a plan (package 069)
    if (!on.length) continue
    if (code) counted.add(code) // the containers' own dates say it better than the step's tick, which is made at the first container
    events.push({ rank, text: on.length >= of ? all : some(on.length, of), on: on[on.length - 1], move: true })
  }
  // a booking that goes on to an ICD has no CFS: those two steps then stand for the ICD's own dates (SQL 4037), which are told above
  const icd = boxes.some((b) => b.fpod_in_on || b.fpod_out_on) && !boxes.some((b) => b.cfs_in_on || b.cfs_out_on)
  for (const t of ticks) {
    if (icd && (t.code === 'imp_cfs_in' || t.code === 'imp_cfs_out')) continue
    const s = steps[t.code]
    if (s && !counted.has(t.code)) events.push({ rank: s[0], text: s[1], on: day(t.on), move: !!s[2] })
  }
  if (etdPassed && type === 'Import' && !events.some((e) => e.move && e.rank >= 4)) events.push({ rank: 4, text: 'Sailed', on: day(etdPassed), move: true })
  if (!events.length) return null
  const floor = Math.max(0, ...events.filter((e) => e.move).map((e) => e.rank))
  const best = events.filter((e) => e.rank >= floor).sort((a, b) => (b.on ?? '').localeCompare(a.on ?? '') || b.rank - a.rank)[0]
  return { text: best.text, on: best.on }
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "DO received · 23 Dec"; the date never splits over two lines */
export const latestText = (u: Latest): string => (u.on ? `${u.text} ·\u00a0${Number(u.on.slice(8, 10))}\u00a0${MONTHS[Number(u.on.slice(5, 7)) - 1]}` : u.text)
