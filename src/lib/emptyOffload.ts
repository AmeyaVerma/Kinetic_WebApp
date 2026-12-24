import type { MnrBox } from './rksMnr'
import { samePlace } from './rksPendency'
import { portShown } from './portDisplay'

/**
 * "Empty offloading status" (Siddharth, 23 Dec, from his sheet): one line per import booking whose containers are here and not all handed back
 * empty. Everything comes from the dates the MNR team enters: Offloaded = the Empty return date is in; Last day = the last free day of the
 * containers still out (the earliest, when they differ). A booking leaves the list once every empty is back.
 */
export interface OffloadRow {
  /** a Kinetic NVOCC booking: its own empties, imports and exports, once discharged */ nv?: boolean
  ffId: string; ref: string; customer: string; line: string; loc: string
  booked: string; offloaded: string; balance: string; nBooked: number; nOffloaded: number; nBalance: number
  lastDay: string | null
  /** days from today to the last day (negative = over), null without one */
  left: number | null
  /** the containers still out by their last day (24 Dec: MSC prints one per container), the earliest first; those without one last */
  due: { day: string | null; left: number | null; nos: string[]; size: string }[]
}
export interface Offload { rows: OffloadRow[]; /** arrived by ETA, no date entered on MNR yet, so they cannot be judged */ noDates: { ffId: string; ref: string; nv?: boolean }[]; /** bookings with containers here whose DO is not released yet: not on the list */ noDo: number }

const dayNum = (iso: string) => Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86_400_000
/** "20" of 20GP, "40" of 40HC. */
const feet = (b: MnrBox) => /^\s*(\d{2})/.exec(b.size_type || b.booking_size || '')?.[1] ?? ''
/** 15X20, or 2X20 + 1X40 when sizes are mixed. */
export function countText(boxes: MnrBox[]): string {
  const m = new Map<string, number>()
  for (const b of boxes) m.set(feet(b), (m.get(feet(b)) ?? 0) + 1)
  return [...m].sort(([a], [b]) => a.localeCompare(b)).map(([f, n]) => (f ? `${n}X${f}` : String(n))).join(' + ') || '0'
}
const place = (v: string | null | undefined) => { const s = (v ?? '').trim(); return /nhava\s*sheva|jawaharlal nehru|^innsa/i.test(s) ? 'NSA' : portShown(s) }
const hasDate = (b: MnrBox) => !!(b.port_in_on || b.port_out_on || b.fpod_in_on || b.fpod_out_on || b.cfs_in_on || b.cfs_out_on || b.empty_return_on)

/**
 * Siddharth, 24 Dec: only bookings whose DO is released. Released = "DO release to CHA" is ticked, or a container has already left the CFS or the ICD or come
 * back empty, which cannot happen without a DO (the step is often ticked late). `released`: the ticked bookings; null when they could not be read, then nothing is left out.
 */
const outWithDo = (b: MnrBox) => !!(b.cfs_out_on || b.fpod_out_on || b.empty_return_on)
export function emptyOffload(boxes: MnrBox[], today: string, released: Set<string> | null = null): Offload {
  const by = new Map<string, MnrBox[]>()
  for (const b of boxes) if ((b.booking_type === 'Import' || b.nv) && b.container_id) by.set(b.ff_id, [...(by.get(b.ff_id) ?? []), b])
  const rows: OffloadRow[] = [], noDates: Offload['noDates'] = []
  let noDo = 0
  for (const list of by.values()) {
    const f = list[0]
    if (released && !released.has(f.ff_id) && !(f.nv && f.do_released_on) && !list.some(outWithDo)) { if (list.some(hasDate)) noDo++; continue }
    if (!list.some(hasDate)) {
      if (f.eta && f.eta.slice(0, 10) < today) noDates.push({ ffId: f.ff_id, ref: f.ref, ...(f.nv && { nv: true }) })
      continue
    }
    const back = list.filter((b) => b.empty_return_on), out = list.filter((b) => !b.empty_return_on)
    if (!out.length) continue
    const lastDay = out.map((b) => b.free_ends_on?.slice(0, 10)).filter((d): d is string => !!d).sort()[0] ?? null
    const days = [...new Set(out.map((b) => b.free_ends_on?.slice(0, 10) ?? null))].sort((a, b) => (a ?? '9999').localeCompare(b ?? '9999'))
    rows.push({
      ffId: f.ff_id, ...(f.nv && { nv: true }), ref: f.ref, customer: f.customer ?? '', line: f.line_name ?? '',
      loc: samePlace(f.pod, f.fpod, f.pod_port_id, f.fpod_port_id) ? place(f.pod) : place(f.fpod),
      booked: countText(list), offloaded: back.length ? countText(back) : '0', balance: countText(out), nBooked: list.length, nOffloaded: back.length, nBalance: out.length,
      lastDay, left: lastDay ? dayNum(lastDay) - dayNum(today) : null,
      due: days.map((day) => { const l = out.filter((b) => (b.free_ends_on?.slice(0, 10) ?? null) === day); return { day, left: day ? dayNum(day) - dayNum(today) : null, nos: l.map((b) => b.container_no ?? 'No number').sort(), size: countText(l) } }),
    })
  }
  rows.sort((a, b) => (a.lastDay ?? '9999').localeCompare(b.lastDay ?? '9999') || a.ref.localeCompare(b.ref))
  return { rows, noDates: noDates.sort((a, b) => a.ref.localeCompare(b.ref)), noDo }
}
export const leftWords = (left: number | null): string =>
  left === null ? 'Free days not set' : left < 0 ? `${-left} day${left === -1 ? '' : 's'} over` : left === 0 ? 'Today' : `${left} day${left === 1 ? '' : 's'} left`

/** `entered`: containers on the booking; `booked`: the number booked, which can be more while some numbers are still to come. */
export const allEmptiesBack = (back: number, entered: number, booked: number): boolean => entered > 0 && back >= entered && entered >= booked
