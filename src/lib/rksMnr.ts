import { OUT_UNTICKED } from './emptyOffload'
import { containerBreakdown } from './containerLabel'

/**
 * MNR page (M3, 16 Dec): everything the screen works out from rks_mnr_boxes() (SQL 1221, every open booking from SQL 1241). Nothing here is stored.
 * Stages, the free-days colours, the filters and the booking rows (worst box first). No amounts anywhere.
 * From SQL 1241 a booking with no container rows comes back as one row with container_id null: it shows as "No containers added".
 */
export interface MnrBox {
  ff_id: string; ref: string; booking_type: 'Import' | 'Export'; customer: string | null; shipper: string | null; line_name: string | null
  pol: string | null; pod: string | null; cfs_name: string | null
  /** SQL 1241: what the booking itself says was booked (number_of_containers, size_of_container, container_type). Absent before 1241. */
  booking_containers?: string | null; booking_size?: string | null; booking_ctype?: string | null
  etd: string | null; eta: string | null; sailed_on: string | null; arrived_fpod_on: string | null; cutoff_on: string | null; export_free_days_pol: number | null
  container_id: string | null; container_no: string | null; size_type: string | null
  port_in_on: string | null; port_out_on: string | null; cfs_in_on: string | null; cfs_out_on: string | null; empty_return_on: string | null
  empty_pickup_on: string | null; stuffed_on: string | null; gate_in_on: string | null; loaded_on: string | null
  has_eir: boolean; damage: boolean | null
  clock_from: string | null; free_days: number | null; free_ends_on: string | null; days_left: number | null; over_days: number | null
  /** SQL 1292 (18 Dec): the booking's HBL and MBL numbers (MNR search) and vessel; each container's own info for the MNR booking view. Absent before 1292. */
  hbl_no?: string | null; mbl_no?: string | null; vessel_name?: string | null; voyage_no?: string | null
  seal_no?: string | null; custom_seal_no?: string | null; gross_weight_kg?: number | string | null; packages?: string | null; return_depot?: string | null; transporter?: string | null
  /** SQL 1612 (19 Dec, pendency report): the booking's FPOD name and port ids, and each container's FPOD in / out dates. Absent before 1612. */
  fpod?: string | null; pod_port_id?: string | null; fpod_port_id?: string | null; fpod_in_on?: string | null; fpod_out_on?: string | null
}

/** The DO of an import booking (SQL 2940), from its Lifecycle steps "DO received" and "DO release to CHA". */
export interface MnrDo { ff_id: string; do_received_on: string | null; do_released_on: string | null }
/** "DO released to customer or not" (Siddharth, 23 Dec), in words. */
export const doText = (d: MnrDo, out = false): string => (d.do_released_on ? 'Released' : out ? OUT_UNTICKED : d.do_received_on ? 'Not released, DO is with us' : 'Not released')

/** 18 Dec (Siddharth): the MNR search finds a booking by its number, a container number, the HBL number or the MBL number. Spaces and case are ignored. */
export function mnrMatches(b: Pick<MnrBooking, 'ref' | 'boxes' | 'head'>, query: string): boolean {
  const norm = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/\s+/g, '')
  const s = norm(query)
  if (!s) return true
  return [b.ref, b.head.hbl_no, b.head.mbl_no, ...b.boxes.map((x) => x.container_no)].some((v) => norm(v).includes(s))
}

/** Today in India, for the callers that do not hand a day in. */
export const nowDay = () => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10)
/** The day has come. A later date on a container is a plan (it may be typed ahead), so it does not move the container yet. */
export const came = (d: string | null | undefined, today = nowDay()): boolean => !!d && d.slice(0, 10) <= today
/** The empty is really back. One planned for a later day still counts as out: its free days run on. */
export const isBack = (b: Pick<MnrBox, 'empty_return_on'>, today = nowDay()): boolean => came(b.empty_return_on, today)
/** An empty return typed for a day still to come. */
export const plannedBack = (b: Pick<MnrBox, 'empty_return_on'>, today = nowDay()): string | null => (b.empty_return_on && !came(b.empty_return_on, today) ? b.empty_return_on.slice(0, 10) : null)

export const IMPORT_STAGES = ['At POL', 'Sailed', 'In port', 'At FPOD', 'Out of port', 'At CFS', 'Out of CFS', 'Empty back'] as const
export type Stage = (typeof IMPORT_STAGES)[number]

/** A box's stage: its latest date; before Port in, At POL until the booking has sailed, then Sailed. */
export function boxStage(b: MnrBox, today = nowDay()): Stage {
  if (isBack(b, today)) return 'Empty back'
  if (came(b.cfs_out_on, today)) return 'Out of CFS'
  if (came(b.cfs_in_on, today)) return 'At CFS'
  if (came(b.fpod_in_on, today) || came(b.fpod_out_on, today)) return 'At FPOD' // 1612: the container reached a final place that is not the POD (an ICD)
  if (came(b.port_out_on, today)) return 'Out of port'
  if (b.arrived_fpod_on) return 'At FPOD'
  if (came(b.port_in_on, today)) return 'In port'
  return b.sailed_on ? 'Sailed' : 'At POL'
}
const started = (s: Stage) => s !== 'At POL' && s !== 'Sailed'

/** F121: here, still out, and no last day can be counted: neither a DO date nor free days on the booking. */
export const daysNotSet = (b: MnrBox, today = nowDay()): boolean => b.booking_type === 'Import' && !!b.container_id && !!b.clock_from && !b.free_ends_on && !isBack(b, today)
/** Every empty is back: nothing left for MNR to do, the booking only waits to be closed. */
export const allBack = (b: MnrBooking, today = nowDay()): boolean => b.type === 'Import' && b.boxes.length > 0 && b.boxes.every((x) => isBack(x, today))

export type Tone = 'red' | 'amber' | 'green' | 'grey'
/** Red: over. Amber: 3 days or fewer. Green: more. Grey: not started or done. */
export function leftTone(b: Pick<MnrBox, 'days_left' | 'free_ends_on' | 'empty_return_on'>, today = nowDay()): Tone {
  if (isBack(b, today) || b.days_left === null || b.days_left === undefined) return 'grey'
  return b.days_left < 0 ? 'red' : b.days_left <= 3 ? 'amber' : 'green'
}
export const leftText = (b: Pick<MnrBox, 'days_left' | 'over_days'>) =>
  b.days_left === null || b.days_left === undefined ? '' : b.days_left < 0 ? `${b.over_days ?? -b.days_left} over` : `${b.days_left} left`

export interface MnrBooking {
  ff_id: string; ref: string; customer: string; line: string; route: string; type: 'Import' | 'Export'
  /** The booking-level fields (ETD, ETA, sailed, cut-off): always there, even when the booking has no container rows. */
  head: MnrBox
  boxes: MnrBox[]; sizes: string
  /** No container rows typed in yet (SQL 1241). */
  noBoxes: boolean
  stage: Stage; stageText: string; notStarted: boolean
  worst: MnrBox | null          // the box with the fewest days left (imports) or the shortest POL clock (exports)
  tone: Tone; datesMissing: string[]; eirMissing: boolean
  /** F121: containers here with no last day */
  nNotSet: number
  etaText: string; etdText: string
  /** Exports: the furthest step any box has reached, "Gated in · 2 of 4". */
  exportText: string
  /** For sorting: imports the worst box's days left, exports the POL free days left. */
  urgency: number | null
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
  for (const rows of by.values()) {
    const f = rows[0]
    const list = rows.filter((b) => b.container_id)
    const noBoxes = list.length === 0
    // no container rows yet: say what the booking itself was booked with ("3 × 20'GP"), or plainly that none are added
    const sizes = noBoxes ? containerBreakdown({ count: f.booking_containers, size: f.booking_size, type: f.booking_ctype }) : sizesText(list)
    const base = { ff_id: f.ff_id, ref: f.ref, customer: (f.booking_type === 'Export' ? f.shipper : f.customer) ?? f.customer ?? '', line: f.line_name ?? '', type: f.booking_type, head: f, boxes: list, noBoxes, sizes,
      route: `${f.pol ?? '?'} → ${f.pod ?? '?'}`, etaText: f.eta ?? '', etdText: f.etd ?? '' }
    const nPickup = list.filter((b) => came(b.empty_pickup_on, today)).length, nStuffed = list.filter((b) => came(b.stuffed_on, today)).length
    const nGated = list.filter((b) => came(b.gate_in_on, today)).length, nLoaded = list.filter((b) => came(b.loaded_on, today)).length
    // stage text: "Out of CFS · 2 of 2" when every box agrees, otherwise the mix by count
    const stages = noBoxes ? [boxStage(f, today)] : list.map((b) => boxStage(b, today))
    const counts = new Map<Stage, number>(); for (const s of stages) counts.set(s, (counts.get(s) ?? 0) + 1)
    const lead = IMPORT_STAGES.filter((s) => counts.has(s)).sort((a, b) => (counts.get(b)! - counts.get(a)!) || (IMPORT_STAGES.indexOf(a) - IMPORT_STAGES.indexOf(b)))[0]
    const stageText = noBoxes ? 'No containers added' : counts.size === 1 ? `${lead} · ${list.length} of ${list.length}` : [...counts].sort((a, b) => IMPORT_STAGES.indexOf(a[0]) - IMPORT_STAGES.indexOf(b[0])).map(([s, n]) => `${s} ${n}`).join(' · ')
    // worst box: fewest days left among boxes whose clock is running (not returned); all returned -> the last one
    const running = list.filter((b) => !isBack(b, today) && b.days_left !== null)
    const worst = running.length ? running.reduce((m, b) => (b.days_left! < m.days_left! ? b : m)) : null
    // export POL clock: empty pickup to gate-in, using the line's export free days at POL (blank = no clock)
    let polLeft: number | null = null, polStopped = false
    if (f.booking_type === 'Export' && f.export_free_days_pol !== null) {
      const open = list.filter((b) => came(b.empty_pickup_on, today) && !came(b.gate_in_on, today))
      polStopped = list.length > 0 && list.every((b) => came(b.gate_in_on, today))
      for (const b of open) { const left = f.export_free_days_pol - daysBetween(b.empty_pickup_on!, today); polLeft = polLeft === null ? left : Math.min(polLeft, left) }
    }
    const n = list.length
    const exportText = noBoxes ? 'No containers added'
      : nLoaded === n ? `Loaded · ${n} of ${n}` : nLoaded ? `Loaded · ${nLoaded} of ${n}` : nGated ? `Gated in · ${nGated} of ${n}`
      : nStuffed ? `Stuffed · ${nStuffed} of ${n}` : nPickup ? `Empty picked up · ${nPickup} of ${n}` : `Empty not picked up · 0 of ${n}`
    const urgency = f.booking_type === 'Export' ? (polStopped ? null : polLeft) : worst?.days_left ?? null
    out.push({ ...base, stage: lead, stageText, exportText, urgency, notStarted: f.booking_type === 'Export' ? nPickup === 0 : stages.every((s) => !started(s)), worst,
      tone: f.booking_type === 'Export' ? (polStopped || polLeft === null ? 'grey' : polLeft < 0 ? 'red' : polLeft <= 3 ? 'amber' : 'green') : worst ? leftTone(worst, today) : 'grey',
      datesMissing: f.booking_type === 'Import' ? list.flatMap(missingDates) : [], eirMissing: list.some((b) => isBack(b, today) && !b.has_eir), nNotSet: list.filter((b) => daysNotSet(b, today)).length,
      nPickup, nStuffed, nGated, nLoaded, polLeft, polStopped })
  }
  // worst first (red, amber, green, then grey); bookings still at POL or sailed come last, those with no containers added after them
  const rank: Record<Tone, number> = { red: 0, amber: 1, green: 2, grey: 3 }
  const place = (b: MnrBooking) => (b.nNotSet && b.tone !== 'red' ? 0.5 : rank[b.tone])
  return out.sort((a, b) => (place(a) - place(b)) || (+a.notStarted - +b.notStarted) || (+a.noBoxes - +b.noBoxes)
    || ((a.urgency ?? 9999) - (b.urgency ?? 9999)) || a.ref.localeCompare(b.ref))
}

export interface FilterDef { id: string; label: string; test: (b: MnrBooking, today: string) => boolean }
export const IMPORT_FILTERS: FilterDef[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'over', label: 'Over free days', test: (b) => b.tone === 'red' },
  { id: 'soon', label: 'Ending in 3 days', test: (b) => b.tone === 'amber' },
  { id: 'notout', label: 'Not out of port', test: (b, t) => b.boxes.some((x) => x.port_in_on && !came(x.port_out_on, t)) },
  { id: 'cfsempty', label: 'Out of CFS, empty not back', test: (b, t) => b.boxes.some((x) => came(x.cfs_out_on, t) && !isBack(x, t)) },
  { id: 'missing', label: 'Dates missing', test: (b) => b.datesMissing.length > 0 },
  { id: 'eir', label: 'EIR missing', test: (b) => b.eirMissing },
  { id: 'nobox', label: 'No containers added', test: (b) => b.noBoxes },
]
export const EXPORT_FILTERS: FilterDef[] = [
  { id: 'all', label: 'All open', test: () => true },
  { id: 'nostuff', label: 'Not fully stuffed', test: (b) => b.nStuffed < b.boxes.length },
  { id: 'cutoff', label: 'Cut-off in 2 days', test: (b, t) => cutoffSoon(b, t) },
  { id: 'polover', label: 'POL free days over', test: (b) => b.tone === 'red' },
  { id: 'sailed', label: 'Sailed this week', test: (b, t) => !b.noBoxes && b.nLoaded === b.boxes.length && b.boxes.every((x) => x.loaded_on && daysBetween(x.loaded_on, t) <= 7 && daysBetween(x.loaded_on, t) >= 0) },
  { id: 'nobox', label: 'No containers added', test: (b) => b.noBoxes },
]
/** Gate-in cut-off today or in the next 2 days, with boxes still to gate in (a booking with no containers yet counts: none are in). */
function cutoffSoon(b: MnrBooking, t: string) { const c = b.head.cutoff_on; return !!c && (b.noBoxes || b.nGated < b.boxes.length) && daysBetween(t, c) >= 0 && daysBetween(t, c) <= 2 }
/** The All tab (imports and exports together): the chips that mean something for both, then the ones for one side only. */
const imp = (b: MnrBooking) => b.type === 'Import', exp = (b: MnrBooking) => b.type === 'Export'
const pick = (id: string, list: FilterDef[]) => list.find((f) => f.id === id)!
export const ALL_FILTERS: FilterDef[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'over', label: 'Over free days', test: (b) => b.tone === 'red' },
  { id: 'soon', label: 'Ending in 3 days', test: (b) => b.tone === 'amber' },
  { id: 'notout', label: 'Not out of port', test: (b, t) => imp(b) && pick('notout', IMPORT_FILTERS).test(b, t) },
  { id: 'cutoff', label: 'Export cut-off in 2 days', test: (b, t) => exp(b) && cutoffSoon(b, t) },
  { id: 'missing', label: 'Dates missing', test: (b) => b.datesMissing.length > 0 },
  { id: 'eir', label: 'EIR missing', test: (b) => b.eirMissing },
  { id: 'nobox', label: 'No containers added', test: (b) => b.noBoxes },
]
/** RKS: no EIR filter (F183: RKS does not collect them), and "Free days not set" beside the free-days ones (F121). */
const NOT_SET: FilterDef = { id: 'notset', label: 'Free days not set', test: (b) => b.nNotSet > 0 }
/** Where Home's containers bar leads: the two parts of it that no chip counted. They stand among the chips only while one of them is on. */
export const LINK_FILTERS: FilterDef[] = [
  { id: 'inside', label: 'Inside free days', test: (b, t) => b.boxes.some((x) => !isBack(x, t) && x.days_left !== null && x.days_left !== undefined && x.days_left > 3) },
  { id: 'emptyback', label: 'Empty returned', test: (b, t) => b.boxes.some((x) => isBack(x, t)) },
]
export const rksFilters = (tab: 'All' | 'Import' | 'Export'): FilterDef[] => {
  if (tab === 'Export') return EXPORT_FILTERS
  return (tab === 'Import' ? IMPORT_FILTERS : ALL_FILTERS).flatMap((f) => (f.id === 'eir' ? [] : f.id === 'soon' ? [f, NOT_SET] : [f]))
}
/** Siddharth, 23 Dec: "show mnr only bookings once they have 5 days left for sailing till they are closed, not before". rks_mnr_boxes() leaves out
 *  closed bookings. One already moving (sailed, or any container date in) shows whatever its ETD says; with no ETD and nothing moving it waits. */
export const SAIL_DAYS = 5
const moving = (b: MnrBooking) => !!(b.head.sailed_on || b.head.arrived_fpod_on) || b.boxes.some((x) => x.port_in_on || x.port_out_on || x.cfs_in_on || x.cfs_out_on
  || x.fpod_in_on || x.fpod_out_on || x.empty_return_on || x.empty_pickup_on || x.stuffed_on || x.gate_in_on || x.loaded_on)
export const stillOnPage = (b: MnrBooking, today: string) => moving(b) || (!!b.head.etd && daysBetween(today, b.head.etd) <= SAIL_DAYS)
/** What the list leaves out, in words, so a booking without a sailing date is not lost. Blank when nothing is left out. */
export function notYetText(all: MnrBooking[], today: string): string {
  const out = all.filter((b) => !stillOnPage(b, today)), noEtd = out.filter((b) => !b.head.etd).length, later = out.length - noEtd
  return [later ? `${later} sail${later === 1 ? 's' : ''} in more than ${SAIL_DAYS} days` : '', noEtd ? `${noEtd} ${noEtd === 1 ? 'has' : 'have'} no sailing date yet` : ''].filter(Boolean).join(', ')
}

/** The daily MNR list (M4): what needs a look today, booking by booking. Same rules as the page filters. */
const dmy = (d: string | null | undefined): string => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
export interface DailyItem { section: string; ref: string; ffId: string; party: string; detail: string }
export function dailyList(bookings: MnrBooking[], today: string, eir = true): DailyItem[] {
  const out: DailyItem[] = []
  const add = (section: string, b: MnrBooking, detail: string) => out.push({ section, ref: b.ref, ffId: b.ff_id, party: b.customer, detail })
  for (const b of bookings) {
    if (b.type === 'Import') {
      if (b.tone === 'red' && b.worst) add('Over free days', b, `${leftText(b.worst)} (${b.worst.container_no ?? 'a box'}, free days ended ${dmy(b.worst.free_ends_on)})`)
      else if (b.tone === 'amber' && b.worst) add('Ending in 3 days', b, `${leftText(b.worst)}, ends ${dmy(b.worst.free_ends_on)}`)
      if (b.nNotSet) add('Free days not set', b, `${b.nNotSet} container${b.nNotSet > 1 ? 's' : ''} here, last day not known: type the free days on the booking or upload the DO`)
      const notOut = b.boxes.filter((x) => x.port_in_on && !came(x.port_out_on, today)).length
      if (notOut) add('Port in but not out of port', b, `${notOut} of ${b.boxes.length} box${b.boxes.length > 1 ? 'es' : ''}`)
      for (const m of b.datesMissing) add('Dates missing', b, m)
      if (eir && b.eirMissing) add('EIR missing', b, 'Empty is back, no EIR copy yet')
    } else {
      const c = b.head.cutoff_on
      if (c && (b.noBoxes || b.nGated < b.boxes.length)) { const d = daysBetween(today, c); if (d >= 0 && d <= 2) add('Export cut-off', b, `Gate-in cut-off ${dmy(c)}${d === 0 ? ' today' : d === 1 ? ' tomorrow' : ' in 2 days'}, ${b.noBoxes ? 'no containers added yet' : `${b.nGated} of ${b.boxes.length} gated in`}`) }
      if (b.tone === 'red' && b.polLeft !== null) add('Over free days', b, `POL free days ${-b.polLeft} over (pickup to gate-in)`)
    }
    // no containers typed in yet, and the ship is close: an import arriving within 3 days (or already past its ETA), an export sailing within 3 days
    if (b.noBoxes) {
      const d = b.type === 'Import' ? b.head.eta : b.head.etd
      if (d && daysBetween(today, d) <= 3) add('No containers added', b, `${b.type === 'Import' ? 'ETA' : 'ETD'} ${dmy(d)}${daysBetween(today, d) < 0 ? ' (passed)' : ''}, add the containers in the booking`)
    }
  }
  return out
}
