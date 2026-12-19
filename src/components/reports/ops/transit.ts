/**
 * RKS (19 Dec): transit time per shipping line. Kept free of imports so it can be tested on its own.
 *
 * Transit is whole days from sailing at the POL to arrival at the POD. Planned dates are the booking's POL ETD and POD ETA. Where
 * staff have filled in an actual date it is used instead, per booking and per end:
 *  - sailed: the on-board date, only once that day has come (staff also type a coming on-board date before the vessel sails);
 *  - arrived: the actual arrival date.
 * With "planned only" both ends stay on ETD and ETA. A booking with no sailing or no arrival date, or one whose arrival is not after
 * its sailing, gives no transit and is counted as missing. Cancelled bookings never sailed and are left out.
 */

export type DatesUsed = 'Actual' | 'Planned' | 'Part actual'

export interface TransitInput {
  id: string
  ref: string
  line: string
  lane: string
  vessel: string
  direction: string
  handling: string
  etd: string
  eta: string
  onBoard: string
  arrived: string
}

export interface TransitRow {
  id: string; ref: string; line: string; lane: string; vessel: string; direction: string
  sailed: string; sailedActual: boolean; arrived: string; arrivedActual: boolean
  days: number; used: DatesUsed
}

export interface TransitResult { rows: TransitRow[]; missing: TransitInput[] }

const dayNo = (d: string) => Math.round(Date.parse(`${d}T00:00:00Z`) / 86_400_000)
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)

export function transitOf(list: TransitInput[], today: string, plannedOnly = false): TransitResult {
  const rows: TransitRow[] = [], missing: TransitInput[] = []
  for (const b of list) {
    if (b.handling === 'Cancelled') continue
    const sailedActual = !plannedOnly && isDay(b.onBoard) && b.onBoard <= today
    const arrivedActual = !plannedOnly && isDay(b.arrived)
    const sailed = sailedActual ? b.onBoard : b.etd
    const arrived = arrivedActual ? b.arrived : b.eta
    if (!isDay(sailed) || !isDay(arrived) || dayNo(arrived) <= dayNo(sailed)) { missing.push(b); continue }
    const used: DatesUsed = sailedActual && arrivedActual ? 'Actual' : sailedActual || arrivedActual ? 'Part actual' : 'Planned'
    rows.push({ id: b.id, ref: b.ref, line: b.line || '—', lane: b.lane, vessel: b.vessel, direction: b.direction, sailed, sailedActual, arrived, arrivedActual, days: dayNo(arrived) - dayNo(sailed), used })
  }
  return { rows, missing }
}

export interface TransitGroup {
  key: string; line: string; lane: string
  bookings: number; avg: number; fastest: number; slowest: number
  actual: number; partActual: number; planned: number; lanes: number
}

const round1 = (n: number) => Math.round(n * 10) / 10

/** One line per shipping line, or per line and lane. */
export function groupTransit(rows: TransitRow[], byLane: boolean): TransitGroup[] {
  const m = new Map<string, TransitRow[]>()
  for (const r of rows) { const k = byLane ? `${r.line}\u0001${r.lane}` : r.line; m.set(k, [...(m.get(k) ?? []), r]) }
  return [...m.entries()].map(([key, xs]) => {
    const d = xs.map((x) => x.days)
    return {
      key, line: xs[0].line, lane: byLane ? xs[0].lane : '',
      bookings: xs.length, avg: round1(d.reduce((a, n) => a + n, 0) / d.length), fastest: Math.min(...d), slowest: Math.max(...d),
      actual: xs.filter((x) => x.used === 'Actual').length, partActual: xs.filter((x) => x.used === 'Part actual').length,
      planned: xs.filter((x) => x.used === 'Planned').length, lanes: new Set(xs.map((x) => x.lane)).size,
    }
  })
}

export function summary(rows: TransitRow[]) {
  const d = rows.map((r) => r.days)
  return {
    bookings: rows.length,
    avg: d.length ? round1(d.reduce((a, n) => a + n, 0) / d.length) : null,
    fastest: d.length ? Math.min(...d) : null,
    slowest: d.length ? Math.max(...d) : null,
    lines: new Set(rows.map((r) => r.line)).size,
    actual: rows.filter((r) => r.used === 'Actual').length,
    partActual: rows.filter((r) => r.used === 'Part actual').length,
  }
}
