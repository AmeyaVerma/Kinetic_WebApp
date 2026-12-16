/**
 * MNR page (M3, 16 Dec): everything the screen works out from rks_mnr_boxes() (SQL 1221). Nothing here is stored.
 * Stages, the free-days colours, the filters and the booking rows (worst box first). No amounts anywhere.
 */
export interface MnrBox {
  ff_id: string; ref: string; booking_type: 'Import' | 'Export'; customer: string | null; shipper: string | null; line_name: string | null
  pol: string | null; pod: string | null; cfs_name: string | null
  etd: string | null; eta: string | null; sailed_on: string | null; arrived_fpod_on: string | null; cutoff_on: string | null; export_free_days_pol: number | null
  container_id: string; container_no: string | null; size_type: string | null
  port_in_on: string | null; port_out_on: string | null; cfs_in_on: string | null; cfs_out_on: string | null; empty_return_on: string | null
  empty_pickup_on: string | null; stuffed_on: string | null; gate_in_on: string | null; loaded_on: string | null
  has_eir: boolean; damage: boolean | null
  clock_from: string | null; free_days: number | null; free_ends_on: string | null; days_left: number | null; over_days: number | null
}

export const IMPORT_STAGES = ['At POL', 'Sailed', 'In port', 'At FPOD', 'Out of port', 'At CFS', 'Out of CFS', 'Empty back'] as const
export type Stage = (typeof IMPORT_STAGES)[number]

/** A box's stage: its latest date; before Port in, At POL until the booking has sailed, then Sailed. */
export function boxStage(b: MnrBox): Stage {
  if (b.empty_return_on) return 'Empty back'
  if (b.cfs_out_on) return 'Out of CFS'
  if (b.cfs_in_on) return 'At CFS'
  if (b.port_out_on) return 'Out of port'
  if (b.arrived_fpod_on) return 'At FPOD'
  if (b.port_in_on) return 'In port'
  return b.sailed_on ? 'Sailed' : 'At POL'
}
const started = (s: Stage) => s !== 'At POL' && s !== 'Sailed'

export type Tone = 'red' | 'amber' | 'green' | 'grey'
/** Red: over. Amber: 3 days or fewer. Green: more. Grey: not started or done. */
export function leftTone(b: Pick<MnrBox, 'days_left' | 'free_ends_on' | 'empty_return_on'>): Tone {
  if (b.empty_return_on || b.days_left === null || b.days_left === undefined) return 'grey'
  return b.days_left < 0 ? 'red' : b.days_left <= 3 ? 'amber' : 'green'
}
export const leftText = (b: Pick<MnrBox, 'days_left' | 'over_days'>) =>
  b.days_left === null || b.days_left === undefined ? '' : b.days_left < 0 ? `${b.over_days ?? -b.days_left} over` : `${b.days_left} left`

export interface MnrBooking {
  ff_id: string; ref: string; customer: string; line: string; route: string; type: 'Import' | 'Export'
  boxes: MnrBox[]; sizes: string
  stage: Stage; stageText: string; notStarted: boolean
  worst: MnrBox | null          // the box with the fewest days left (imports) or the shortest POL clock (exports)
  tone: Tone; datesMissing: string[]; eirMissing: boolean
  etaText: string; etdText: string
  // export counts
  nPickup: number; nStuffed: number; nGated: number; nLoaded: number
  polLeft: number | null; polStopped: boolean
}

const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86400000
export const daysBetween = (a: string, b: string) => Math.round(dayNum(b.slice(0, 10)) - dayNum(a.slice(0, 10)))

const sizesText = (boxes: MnrBox[]) => {
  const m = new Map<string, number>(); for (const b of boxes) m.set(b.size_type ?? 'box', (m.get(b.size_type ?? 'box') ?? 0) + 1)
  return [...m].map(([t, n]) => `${n} × ${t}`).join(', ')
}

/** A blank date before a later one that is filled (CFS in and out are skipped: direct-delivery boxes have none). */
function missingDates(b: MnrBox): string[] {
  const order: [string, string | null][] = [['Port in', b.port_in_on], ['Port out', b.port_out_on], ['Empty return', b.empty_return_on]]
  const last = order.reduce((m, o, i) => (o[1] ? i : m), -1)
  return order.slice(0, Math.max(last, 0)).filter((o) => !o[1]).map((o) => `${o[0]} on ${b.container_no ?? 'a box'}`)
}

export function groupBookings(boxes: MnrBox[], today: string): MnrBooking[] {
  const by = new Map<string, MnrBox[]>()
  for (const b of boxes) by.set(b.ff_id, [...(by.get(b.ff_id) ?? []), b])
  const out: MnrBooking[] = []
  for (const list of by.values()) {
    const f = list[0]
    const base = { ff_id: f.ff_id, ref: f.ref, customer: (f.booking_type === 'Export' ? f.shipper : f.customer) ?? f.customer ?? '', line: f.line_name ?? '', type: f.booking_type, boxes: list, sizes: sizesText(list),
      route: `${f.pol ?? '?'} → ${f.pod ?? '?'}`, etaText: f.eta ?? '', etdText: f.etd ?? '' }
    const nPickup = list.filter((b) => b.empty_pickup_on).length, nStuffed = list.filter((b) => b.stuffed_on).length
    const nGated = list.filter((b) => b.gate_in_on).length, nLoaded = list.filter((b) => b.loaded_on).length
    // stage text: "Out of CFS · 2 of 2" when every box agrees, otherwise the mix by count
    const stages = list.map(boxStage)
    const counts = new Map<Stage, number>(); for (const s of stages) counts.set(s, (counts.get(s) ?? 0) + 1)
    const lead = IMPORT_STAGES.filter((s) => counts.has(s)).sort((a, b) => (counts.get(b)! - counts.get(a)!) || (IMPORT_STAGES.indexOf(a) - IMPORT_STAGES.indexOf(b)))[0]
    const stageText = counts.size === 1 ? `${lead} · ${list.length} of ${list.length}` : [...counts].sort((a, b) => IMPORT_STAGES.indexOf(a[0]) - IMPORT_STAGES.indexOf(b[0])).map(([s, n]) => `${s} ${n}`).join(' · ')
    // worst box: fewest days left among boxes whose clock is running (not returned); all returned -> the last one
    const running = list.filter((b) => !b.empty_return_on && b.days_left !== null)
    const worst = running.length ? running.reduce((m, b) => (b.days_left! < m.days_left! ? b : m)) : null
    // export POL clock: empty pickup to gate-in, using the line's export free days at POL (blank = no clock)
    let polLeft: number | null = null, polStopped = false
    if (f.booking_type === 'Export' && f.export_free_days_pol !== null) {
      const open = list.filter((b) => b.empty_pickup_on && !b.gate_in_on)
      polStopped = list.length > 0 && list.every((b) => b.gate_in_on)
      for (const b of open) { const left = f.export_free_days_pol - daysBetween(b.empty_pickup_on!, today); polLeft = polLeft === null ? left : Math.min(polLeft, left) }
    }
    out.push({ ...base, stage: lead, stageText, notStarted: stages.every((s) => !started(s)), worst,
      tone: f.booking_type === 'Export' ? (polStopped || polLeft === null ? 'grey' : polLeft < 0 ? 'red' : polLeft <= 3 ? 'amber' : 'green') : worst ? leftTone(worst) : 'grey',
      datesMissing: f.booking_type === 'Import' ? list.flatMap(missingDates) : [], eirMissing: list.some((b) => b.empty_return_on && !b.has_eir),
      nPickup, nStuffed, nGated, nLoaded, polLeft, polStopped })
  }
  // worst first; bookings still at POL or sailed come last
  return out.sort((a, b) => (+a.notStarted - +b.notStarted) || ((a.worst?.days_left ?? 9999) - (b.worst?.days_left ?? 9999)) || a.ref.localeCompare(b.ref))
}

export interface FilterDef { id: string; label: string; test: (b: MnrBooking, today: string) => boolean }
export const IMPORT_FILTERS: FilterDef[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'over', label: 'Over free days', test: (b) => b.tone === 'red' },
  { id: 'soon', label: 'Ending in 3 days', test: (b) => b.tone === 'amber' },
  { id: 'notout', label: 'Not out of port', test: (b) => b.boxes.some((x) => x.port_in_on && !x.port_out_on) },
  { id: 'cfsempty', label: 'Out of CFS, empty not back', test: (b) => b.boxes.some((x) => x.cfs_out_on && !x.empty_return_on) },
  { id: 'missing', label: 'Dates missing', test: (b) => b.datesMissing.length > 0 },
  { id: 'eir', label: 'EIR missing', test: (b) => b.eirMissing },
]
export const EXPORT_FILTERS: FilterDef[] = [
  { id: 'all', label: 'All open', test: () => true },
  { id: 'nostuff', label: 'Not fully stuffed', test: (b) => b.nStuffed < b.boxes.length },
  { id: 'cutoff', label: 'Cut-off in 2 days', test: (b, t) => { const c = b.boxes[0].cutoff_on; return !!c && b.nGated < b.boxes.length && daysBetween(t, c) >= 0 && daysBetween(t, c) <= 2 } },
  { id: 'polover', label: 'POL free days over', test: (b) => b.tone === 'red' },
  { id: 'sailed', label: 'Sailed this week', test: (b, t) => b.nLoaded === b.boxes.length && b.boxes.every((x) => x.loaded_on && daysBetween(x.loaded_on, t) <= 7 && daysBetween(x.loaded_on, t) >= 0) },
]

/** The daily MNR list (M4): what needs a look today, booking by booking. Same rules as the page filters. */
export interface DailyItem { section: string; ref: string; ffId: string; party: string; detail: string }
export function dailyList(bookings: MnrBooking[], today: string): DailyItem[] {
  const out: DailyItem[] = []
  const add = (section: string, b: MnrBooking, detail: string) => out.push({ section, ref: b.ref, ffId: b.ff_id, party: b.customer, detail })
  for (const b of bookings) {
    if (b.type === 'Import') {
      if (b.tone === 'red' && b.worst) add('Over free days', b, `${leftText(b.worst)} (${b.worst.container_no ?? 'a box'}, free days ended ${b.worst.free_ends_on ?? ''})`)
      else if (b.tone === 'amber' && b.worst) add('Ending in 3 days', b, `${leftText(b.worst)}, ends ${b.worst.free_ends_on ?? ''}`)
      const notOut = b.boxes.filter((x) => x.port_in_on && !x.port_out_on).length
      if (notOut) add('Port in but not out of port', b, `${notOut} of ${b.boxes.length} box${b.boxes.length > 1 ? 'es' : ''}`)
      for (const m of b.datesMissing) add('Dates missing', b, m)
      if (b.eirMissing) add('EIR missing', b, 'Empty is back, no EIR copy yet')
    } else {
      const c = b.boxes[0].cutoff_on
      if (c && b.nGated < b.boxes.length) { const d = daysBetween(today, c); if (d >= 0 && d <= 2) add('Export cut-off', b, `Gate-in cut-off ${c}${d === 0 ? ' today' : d === 1 ? ' tomorrow' : ' in 2 days'}, ${b.nGated} of ${b.boxes.length} gated in`) }
      if (b.tone === 'red' && b.polLeft !== null) add('Over free days', b, `POL free days ${-b.polLeft} over (pickup to gate-in)`)
    }
  }
  return out
}
