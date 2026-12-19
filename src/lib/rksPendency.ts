import type { MnrBox } from './rksMnr'

/**
 * MNR pendency report (RKS, Ameya 19 Dec): "containers that have reached POD but havent reached FPOD, like a container which has arrived at
 * Nhava Sheva but hasnt reached the ICD". Imports only, one row per container, with the booking no. on every row. Port names come from the
 * booking (POD = the booking's destination, FPOD = its fpod; a blank FPOD means the port is the final place).
 * Same POD and FPOD: Port in, Port out, CFS in, CFS out, Empty return. Different: Port in, Port out, "<FPOD> in", "<FPOD> out", Empty return
 * (the FPOD dates are ff_containers.fpod_in_on / fpod_out_on, SQL 1612). Everything is worked out "as on" a date: a date after it does not count yet.
 * Nothing here is stored, and there are no amounts.
 */

/** Same place? When both port ids are there they decide. Otherwise the names: case, spaces and punctuation ignored; one inside the other counts
 *  ("Jawaharlal Nehru (Nhava Sheva)" = "Nhava Sheva"). */
const key = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
export function samePlace(pod: string | null | undefined, fpod: string | null | undefined, podId?: string | null, fpodId?: string | null): boolean {
  if (!key(fpod)) return true // no FPOD on the booking: the port is the final place
  // both ports picked from the master: the ids decide (live data, 19 Dec: Nhava Sheva / ICD TUMB differ, Nhava Sheva / "Jawaharlal Nehru (Nhava Sheva)" match)
  if (podId && fpodId) return podId === fpodId
  const a = key(pod), b = key(fpod)
  if (!a) return false
  return a === b || a.includes(b) || b.includes(a)
}

export type PendStatus = 'arrive' | 'podonly' | 'atfinal' | 'out' | 'back'
export const PEND_STATUSES: PendStatus[] = ['arrive', 'podonly', 'atfinal', 'out', 'back']

export interface PendDate { label: string; field: string; value: string | null }
export interface PendRow {
  ffId: string; ref: string; customer: string; line: string; containerId: string; containerNo: string | null; sizeType: string | null
  pod: string; fpod: string; same: boolean; route: string
  eta: string | null; hbl: string | null; mbl: string | null
  /** The five dates in Ameya's order, with the column names for this route. */
  dates: PendDate[]
  status: PendStatus; statusText: string
  /** Days since the date that put the container in its status (blank when it has not arrived yet). */
  days: number | null
}

const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000
const daysFrom = (a: string, b: string) => Math.round(dayNum(b.slice(0, 10)) - dayNum(a.slice(0, 10)))

export const routeText = (pod: string, fpod: string, same: boolean) => (same ? `${pod} (final place)` : `${pod} → ${fpod}`)

/** The five date columns for a route, named from the booking's own ports. */
export function pendColumns(fpod: string, same: boolean): { label: string; field: keyof MnrBox }[] {
  return same
    ? [{ label: 'Port in', field: 'port_in_on' }, { label: 'Port out', field: 'port_out_on' }, { label: 'CFS in', field: 'cfs_in_on' },
       { label: 'CFS out', field: 'cfs_out_on' }, { label: 'Empty return', field: 'empty_return_on' }]
    : [{ label: 'Port in', field: 'port_in_on' }, { label: 'Port out', field: 'port_out_on' }, { label: `${fpod} in`, field: 'fpod_in_on' },
       { label: `${fpod} out`, field: 'fpod_out_on' }, { label: 'Empty return', field: 'empty_return_on' }]
}

/** Status words with the real names, e.g. "At Nhava Sheva, not yet at ICD TUMB". */
export function statusText(s: PendStatus, pod: string, fpod: string, same: boolean): string {
  switch (s) {
    case 'arrive': return same ? `Yet to reach ${pod}` : `Yet to reach ${pod} (going on to ${fpod})`
    case 'podonly': return `At ${pod}, not yet at ${fpod}`
    case 'atfinal': return same ? `At ${pod}, not out of port` : `At ${fpod}, not out`
    case 'out': return same ? `Out of ${pod}, empty not back` : `Out of ${fpod}, empty not back`
    case 'back': return 'Empty returned'
  }
}

/** Chip names for the status filter (the rows themselves carry the port names). */
export const STATUS_CHIP: Record<PendStatus, string> = {
  arrive: 'Yet to arrive', podonly: 'At port, not yet at final place', atfinal: 'At final place, not out', out: 'Out, empty not back', back: 'Empty returned',
}

/** One row per import container. Bookings with no containers added are left out (counted by the caller). */
export function pendencyRows(boxes: MnrBox[], asOn: string): PendRow[] {
  const on = (v: string | null | undefined) => (v && v.slice(0, 10) <= asOn ? v.slice(0, 10) : null)
  const out: PendRow[] = []
  for (const b of boxes) {
    if (b.booking_type !== 'Import' || !b.container_id) continue
    const pod = (b.pod ?? '').trim() || '?'
    const fpodRaw = (b.fpod ?? '').trim()
    const same = samePlace(b.pod, b.fpod, b.pod_port_id, b.fpod_port_id)
    const fpod = same ? pod : fpodRaw
    const cols = pendColumns(fpod, same)
    const dates = cols.map((c) => ({ label: c.label, field: c.field as string, value: (b[c.field] as string | null | undefined) ?? null }))
    const portIn = on(b.port_in_on), portOut = on(b.port_out_on), empty = on(b.empty_return_on)
    const fin = on(b.fpod_in_on), fout = on(b.fpod_out_on), cfsOut = on(b.cfs_out_on)
    let status: PendStatus, since: string | null
    if (empty) { status = 'back'; since = empty }
    else if (same) {
      const left = portOut ?? cfsOut
      if (left) { status = 'out'; since = cfsOut ?? portOut }
      else if (portIn) { status = 'atfinal'; since = portIn }
      else { status = 'arrive'; since = null }
    } else if (fout) { status = 'out'; since = fout }
    else if (fin) { status = 'atfinal'; since = fin }
    else if (portIn) { status = 'podonly'; since = portIn }
    else { status = 'arrive'; since = null }
    out.push({
      ffId: b.ff_id, ref: b.ref, customer: b.customer ?? '', line: b.line_name ?? '', containerId: b.container_id, containerNo: b.container_no, sizeType: b.size_type,
      pod, fpod, same, route: routeText(pod, fpod, same), eta: b.eta, hbl: b.hbl_no ?? null, mbl: b.mbl_no ?? null,
      dates, status, statusText: statusText(status, pod, fpod, same), days: since ? daysFrom(since, asOn) : null,
    })
  }
  // longest waiting first inside a status; routes kept together
  return out.sort((a, b) => a.route.localeCompare(b.route) || PEND_STATUSES.indexOf(a.status) - PEND_STATUSES.indexOf(b.status)
    || (b.days ?? -1) - (a.days ?? -1) || a.ref.localeCompare(b.ref))
}

export interface RouteCount { route: string; pod: string; fpod: string; same: boolean; total: number; by: Record<PendStatus, number> }
/** Counts per route (and a total), as on the date. */
export function pendencyCounts(rows: PendRow[]): { routes: RouteCount[]; total: RouteCount } {
  const zero = (): Record<PendStatus, number> => ({ arrive: 0, podonly: 0, atfinal: 0, out: 0, back: 0 })
  const m = new Map<string, RouteCount>()
  const total: RouteCount = { route: 'All routes', pod: '', fpod: '', same: false, total: 0, by: zero() }
  for (const r of rows) {
    const c = m.get(r.route) ?? { route: r.route, pod: r.pod, fpod: r.fpod, same: r.same, total: 0, by: zero() }
    c.total++; c.by[r.status]++; m.set(r.route, c)
    total.total++; total.by[r.status]++
  }
  // routes going on to another final place first (the pendency ones), then the most containers
  const routes = [...m.values()].sort((a, b) => (+a.same - +b.same) || b.total - a.total || a.route.localeCompare(b.route))
  return { routes, total }
}

/** The report search: booking no., container no., HBL or MBL. Spaces and case ignored. */
export function pendMatches(r: PendRow, q: string): boolean {
  const s = key(q)
  if (!s) return true
  return [r.ref, r.containerNo, r.hbl, r.mbl].some((v) => key(v).includes(s))
}
