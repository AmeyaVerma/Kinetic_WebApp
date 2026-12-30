import type { DateCol } from './containerDates'
import type { MnrBox, Tone } from './rksMnr'

/**
 * Kinetic NVOCC containers: what the MNR list, the booking's Container info and the closing list work out from kl_mnr_boxes() (SQL 3565). One clock for all
 * of them, worked out in the database from the dates the team types. Two last days are kept apart: the customer's (our free days) and the line's (its
 * free days to us). No amounts anywhere.
 */
export type HoldStatus = 'open' | 'waiting' | 'approved' | 'refused'
export interface KlHold { id: string; from: string; to: string | null; status: HoldStatus; by: string | null; file: string | null; path: string | null; note: string | null; decided_by: string | null; decision_note: string | null; days_off: number | null }
export interface KlBoxRow {
  booking_id: string; ref: string; closed: boolean; direction: 'Import' | 'Export'; customer: string | null; vessel: string | null; line: string | null; pol: string | null; pod: string | null; final: string | null
  hbl_no: string | null; mbl_no: string | null; etd: string | null; eta: string | null; legs: number; cutoff: string | null; booked: number; type: string | null
  stage_no: number; stage: string; held: boolean; ask: string | null; do_on: string | null
  free_days: number | null; line_free_days: number | null
  container_id: string | null; no: string | null; size: string | null; seal: string | null; d: Record<string, string>; back: boolean; back_on: string | null; old_erp: boolean
  start: string | null; stop: string | null; used: number | null; box_free: number | null; waived: number | null; last_day: string | null; left: number | null; over: number | null
  line_last_day: string | null; line_left: number | null; customs: KlHold | null; slip: boolean
  /** the clock running now (lib/klFreeDays): last_day, left, used and box_free are its own */ clock: 'p' | 'o' | 't' | null; free_src: string | null
  /** false only while the clock we bill runs on a number nobody has given or checked */ free_checked: boolean
  /** export: days over before gate-in, after that clock has stopped */ owed: number | null
}

/** A container's steps in the order it moves; the same list and order as the database check (_kl_box_steps, SQL 3562). Equal numbers may come in either order. */
export interface BoxStep { key: string; seq: number; label: string; /** always a column of its own; the others only once a date is in, or on request */ main?: boolean }
const EXPORT: BoxStep[] = [
  { key: 'cro_issued', seq: 1, label: 'CRO issued' }, { key: 'gate_out', seq: 2, label: 'Empty picked up', main: true }, { key: 'stuffing_done', seq: 3, label: 'Stuffed', main: true }, { key: 'gate_in', seq: 4, label: 'Gated in', main: true },
  { key: 'vessel_load', seq: 5, label: 'Loaded' }, { key: 'vessel_sailed', seq: 6, label: 'Sailed', main: true }, { key: 'tranship', seq: 7, label: 'Transhipment' }, { key: 'discharge', seq: 9, label: 'Discharged', main: true },
  { key: 'delivery', seq: 12, label: 'Delivered' }, { key: 'empty_return', seq: 13, label: 'Empty back', main: true },
]
const IMPORT: BoxStep[] = [
  { key: 'stuffing_done', seq: 3, label: 'Stuffed' }, { key: 'vessel_load', seq: 5, label: 'Loaded' }, { key: 'vessel_sailed', seq: 6, label: 'Sailed', main: true }, { key: 'tranship', seq: 7, label: 'Transhipment' }, { key: 'vessel_arrived', seq: 8, label: 'Vessel arrived' },
  { key: 'discharge', seq: 9, label: 'Discharged', main: true }, { key: 'port_in', seq: 9, label: 'Port in' }, { key: 'port_out', seq: 10, label: 'Port out', main: true }, { key: 'cfs_in', seq: 11, label: 'CFS in' }, { key: 'cfs_out', seq: 12, label: 'CFS out' },
  { key: 'delivery', seq: 12, label: 'Delivered', main: true }, { key: 'empty_return', seq: 13, label: 'Empty back', main: true }, { key: 'survey', seq: 14, label: 'Survey' },
]
export const boxSteps = (dir: string, legs = 1): BoxStep[] => (dir === 'Import' ? IMPORT : EXPORT).filter((s) => s.key !== 'tranship' || legs > 1)
/** The columns shown: the main ones, transhipment on a booking with more than one leg, and any other step that has a date somewhere. */
export const shownSteps = (dir: string, legs: number, dates: Record<string, string>[], all = false): BoxStep[] =>
  boxSteps(dir, legs).filter((s) => all || s.main || s.key === 'tranship' || dates.some((d) => d[s.key]))

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000
/** Why this date cannot go on this container, or null. The database refuses the same, this only says it before the save. */
export function klDateProblem(dates: Record<string, string | null | undefined>, steps: BoxStep[], key: string, d: string, today: string): string | null {
  if (d > today) return `${dmy(d)} has not come yet`
  if (dayNum(d) < dayNum(today) - 1096) return `${dmy(d)} is years ago, check the year`
  const me = steps.find((s) => s.key === key)
  if (!me) return null
  const near = steps.filter((s) => s.key !== key && dates[s.key]).sort((a, b) => Math.abs(a.seq - me.seq) - Math.abs(b.seq - me.seq))
  for (const s of near) {
    const v = dates[s.key] as string
    if (s.seq < me.seq && d < v) return `${dmy(d)} is before ${s.label} ${dmy(v)}`
    if (s.seq > me.seq && d > v) return `${dmy(d)} is after ${s.label} ${dmy(v)}`
  }
  return null
}

/** Which date a line or button asks for ("Did it sail? Enter the Sailed date.", "Enter gate-in dates"), so the bar opens on it. null: none in particular. */
export const askedStep = (text: string | null | undefined): string | null => {
  const t = text ?? ''
  return /discharged date|has it arrived/i.test(t) ? 'discharge' : /sailed date|did it sail|sailing date/i.test(t) ? 'vessel_sailed' : /empty return/i.test(t) ? 'empty_return' : /empty pick/i.test(t) ? 'gate_out'
    : /gate-in/i.test(t) ? 'gate_in' : /delivery date/i.test(t) ? 'delivery' : null
}

/** Dates that can be right but usually are not (a line under the table, never a stop): a step after the sailing dated before the ETD, and a container that is
 *  delivered or back while its discharge is blank, so the fleet, which follows the dates in order, stays behind (on the vessel, or before it). */
export function klDateDoubts(boxes: { no: string; d: Record<string, string>; old?: boolean }[], steps: BoxStep[], etd: string | null | undefined): string[] {
  const out: string[] = []
  const list = (nos: string[]) => nos.slice(0, 4).join(', ') + (nos.length > 4 ? ` and ${nos.length - 4} more` : '')
  if (etd) for (const s of steps.filter((x) => x.seq > 6)) {
    const by = new Map<string, string[]>()
    for (const b of boxes) if (b.d[s.key] && b.d[s.key] < etd.slice(0, 10)) by.set(b.d[s.key], [...(by.get(b.d[s.key]) ?? []), b.no])
    for (const [d, nos] of [...by].sort()) out.push(`${s.label} ${dmy(d)} is before the ETD ${dmy(etd)} on ${list(nos)}. Check the date, or the ETD if the ship left earlier.`)
  }
  const onShip = boxes.filter((b) => !b.old && (b.d.delivery || b.d.empty_return) && !b.d.discharge && !b.d.port_in).map((b) => b.no)
  if (onShip.length) out.push(`Discharged is blank on ${list(onShip)}, so the fleet does not show ${onShip.length === 1 ? 'it' : 'them'} as landed or back, and no free days are counted. Enter the Discharged date.`)
  return out
}

/** The rows of the pasted gate list reader (lib/containerDates) for these containers: same reader as RKS, its own date check. */
export interface WorkBox { no: string; size: string | null; d: Record<string, string>; row?: KlBoxRow }
export const asGateBoxes = (boxes: WorkBox[]): MnrBox[] => boxes.map((b) => ({ container_id: b.no, container_no: b.no, ...b.d }) as unknown as MnrBox)
export const asGateCol = (s: BoxStep): DateCol => ({ key: s.key as keyof MnrBox, field: s.key, label: s.label })

export interface KlBooking {
  id: string; ref: string; head: KlBoxRow; boxes: KlBoxRow[]; imp: boolean; route: string; sizes: string; back: number; allBack: boolean
  /** running, not back, fewest days left */ worst: KlBoxRow | null; tone: Tone
  /** a container is running on free days that are not set, or that nobody has checked */ notChecked: boolean
  lineWorst: KlBoxRow | null; missing: string[]; noSlip: string[]; holds: KlBoxRow[]
}
const TONE_RANK: Record<Tone, number> = { red: 0, amber: 1, green: 2, grey: 3 }
export const klTone = (left: number | null | undefined): Tone => (left === null || left === undefined ? 'grey' : left < 0 ? 'red' : left <= 3 ? 'amber' : 'green')
const place = (v: string | null) => (v ?? '').trim()

/** One entry per booking, the most urgent first. A booking with no container yet comes as one row with no number. */
export function klBookings(rows: KlBoxRow[]): KlBooking[] {
  const by = new Map<string, KlBoxRow[]>()
  for (const r of rows) by.set(r.booking_id, [...(by.get(r.booking_id) ?? []), r])
  const out = [...by.values()].map((list): KlBooking => {
    const head = list[0], boxes = list.filter((r) => r.no), imp = head.direction === 'Import', out2 = boxes.filter((b) => !b.back)
    const least = (f: (b: KlBoxRow) => number | null) => out2.filter((b) => f(b) !== null).sort((a, b) => f(a)! - f(b)!)[0] ?? null
    const worst = least((b) => b.left), sizes = new Map<string, number>()
    for (const b of boxes) sizes.set(b.size ?? 'box', (sizes.get(b.size ?? 'box') ?? 0) + 1)
    const steps = boxSteps(head.direction, 1), must = imp ? ['discharge', 'empty_return'] : ['gate_out', 'gate_in', 'vessel_sailed', 'discharge', 'empty_return']
    // a blank date before a later one that is in; a container brought over from the old ERP has none and is not counted
    const missing = boxes.filter((b) => !b.old_erp).flatMap((b) => {
      const last = Math.max(-1, ...steps.filter((s) => b.d[s.key]).map((s) => s.seq))
      return must.filter((k) => !b.d[k] && !(k === 'discharge' && b.d.port_in) && steps.find((s) => s.key === k)!.seq < last).map((k) => `${steps.find((s) => s.key === k)!.label} on ${b.no}`)
    })
    return {
      id: head.booking_id, ref: head.ref, head, boxes, imp, back: boxes.length - out2.length, allBack: boxes.length > 0 && !out2.length,
      route: `${place(head.pol) || '?'} to ${place(head.final) || place(head.pod) || '?'}`, sizes: boxes.length ? [...sizes].map(([t, n]) => `${n} × ${t}`).join(', ') : head.booked ? `${head.booked} × ${head.type ?? 'container'}, as booked` : '',
      worst, tone: klTone(worst?.left), notChecked: out2.some((b) => b.start && !b.free_checked), lineWorst: least((b) => b.line_left), missing,
      // our own containers: the gate slip proves the container's condition when it came back (imports) or went out (exports)
      noSlip: boxes.filter((b) => !b.old_erp && !b.slip && (imp ? b.d.empty_return : b.d.gate_out)).map((b) => b.no as string), holds: boxes.filter((b) => b.customs && b.customs.status !== 'approved'),
    }
  })
  return out.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || +b.notChecked - +a.notChecked || (a.worst?.left ?? 9999) - (b.worst?.left ?? 9999) || (b.head.ask ? 1 : 0) - (a.head.ask ? 1 : 0) || a.ref.localeCompare(b.ref))
}

export interface KlFilter { id: string; label: string; urgent?: boolean; test: (b: KlBooking) => boolean }
export const KL_FILTERS: KlFilter[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'over', label: 'Past the free days', urgent: true, test: (b) => b.tone === 'red' },
  { id: 'soon', label: 'Last day within 3 days', urgent: true, test: (b) => b.tone === 'amber' },
  { id: 'check', label: 'Free days not set or checked', urgent: true, test: (b) => b.notChecked },
  { id: 'ask', label: 'Dates to enter', urgent: true, test: (b) => !!b.head.ask || b.missing.length > 0 },
  { id: 'line', label: 'Past the line’s days', test: (b) => (b.lineWorst?.line_left ?? 0) < 0 },
  { id: 'customs', label: 'Held by Customs', test: (b) => b.holds.length > 0 },
  { id: 'slip', label: 'Gate slip missing', test: (b) => b.noSlip.length > 0 },
  { id: 'nobox', label: 'No containers added', test: (b) => !b.boxes.length },
]
export const klLeftText = (left: number | null | undefined): string => (left === null || left === undefined ? '' : left < 0 ? `${-left} day${left === -1 ? '' : 's'} over` : left === 0 ? 'Last day today' : `${left} day${left === 1 ? '' : 's'} left`)
export function klMatches(b: KlBooking, q: string): boolean {
  const norm = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/\s+/g, ''), s = norm(q)
  return !s || [b.ref, b.head.hbl_no, b.head.mbl_no, b.head.customer, ...b.boxes.map((x) => x.no)].some((v) => norm(v).includes(s))
}
