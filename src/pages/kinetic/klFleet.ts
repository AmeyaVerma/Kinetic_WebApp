import { supabase } from '../../lib/supabaseClient'
import { isMissing } from './KlState'
import { fleetGroup, sizeGroup, type FleetGroup, type FleetStatus, FLEET_STATUSES } from '../../lib/klDomain'
import type { ChipVariant } from '../../components/ui/Chip'
import { depotDisagrees } from '../../components/kinetic/fleet/fleetPlaces'
import { asGrade, type Grade } from './klFleetHealth'

/**
 * P2 Fleet data (K08 / K09 / K10). Reads named columns only (never per diem, which is Admin-only and moves to
 * container_hire_costs in 1001). Before 1002 is applied the new columns are missing: the list then shows each box's group
 * worked out from the old status text (same mapping as the 1003 preview), marked as not switched on.
 */
export interface KlBox {
  id: string; containerNo: string; size: string | null; type: string | null; sizeGroup: string
  oldStatus: string | null; hireStatus: string | null; fleetStatus: FleetStatus | null; group: FleetGroup | 'Unknown'
  port: string | null; depot: string | null; depotId: string | null; /** the town of the depot, from the depot list */ depotCity?: string | null; bookingId: string | null; bookingRef: string | null
  lastEventAt: string | null; lastActivity: string | null; owner: string | null; tare: number | null; maxGross: number | null
  built: number | null; cscExpiry: string | null; freeDays: number
  /** 1400: grade A/B/C, build month (1-12) and a condition note such as Floor (plank) repair. Null until 1400 is applied. */
  grade: Grade | null; builtMonth: number | null; conditionNote: string | null
  /** True when no move is recorded yet and the state comes from the old status typed on the box (before the fleet sheet is loaded). */
  fromOldStatus: boolean
  /** The current booking's vessel, voyage and port of discharge (for boxes on the water). */
  vessel: string | null; voyage: string | null; pod: string | null
  /** When the box was added to the ERP (containers.created_at). */
  importedAt?: string | null
}

const BASE = 'id, container_no, size, container_type, status, hire_status, port, depot, owner, tare_weight, max_gross_wt, manufacture_year, csc_expiry, free_days, last_activity_date, created_at'
const NEW = ', fleet_status, current_booking_id, current_port, current_depot_id, last_event_at'
const HEALTH = ', grade, manufacture_month, condition_note'

/** The 1003 preview mapping, used only while 1002 is not applied. */
export function legacyFleetStatus(status: string | null, hire: string | null): FleetStatus | null {
  // An off-hire box is out of the fleet whatever its last status says (4 Kinetic boxes read Loaded Full + Off Hire).
  if (hire === 'Off Hire') return 'off_hire'
  switch (status) {
    case 'AVAILABLE': return 'available'
    case 'Gate In Empty': return 'empty_returned'
    case 'Pickup by Shipper': return 'empty_out'
    case 'Gate In Full': return 'full_in'
    case 'Loaded Full': return 'on_vessel'
    case 'UNDER REPAIRE': return 'damaged'
    default: return null
  }
}

export const GROUP_CHIP: Record<FleetGroup | 'Unknown', ChipVariant> = {
  Available: 'delivered', 'Out with customer': 'transit', 'Laden at port': 'arrived', 'On water': 'transit',
  'M&R': 'customs', 'On hold': 'hold', 'Leased out': 'booked', 'Out of fleet': 'booked', Unknown: 'booked',
}
export const GROUPS: FleetGroup[] = ['Available', 'Out with customer', 'Laden at port', 'On water', 'M&R', 'On hold', 'Leased out', 'Out of fleet']

const asStatus = (v: unknown): FleetStatus | null => (FLEET_STATUSES as readonly string[]).includes(String(v)) ? (v as FleetStatus) : null

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function toBox(r: any, live: boolean, refs: Map<string, BookingBits>, depots: Map<string, string>, cities: Map<string, string | null>): KlBox {
  // Before 1002, or for a box with no move recorded yet (fleet_status blank), the state is read from the old status text.
  const recorded = live ? asStatus(r.fleet_status) : null
  const fs = recorded ?? legacyFleetStatus(r.status, r.hire_status)
  const bk = live && r.current_booking_id ? refs.get(r.current_booking_id) : undefined
  const depotId = live ? (r.current_depot_id ?? null) : null
  return {
    id: r.id, containerNo: r.container_no, size: r.size, type: r.container_type, sizeGroup: sizeGroup(r.size, r.container_type),
    oldStatus: r.status, hireStatus: r.hire_status, fleetStatus: fs, group: fleetGroup(fs),
    port: (live ? r.current_port : null) || r.port || null, depot: (depotId && depots.get(depotId)) || r.depot || null, depotId, depotCity: depotId ? cities.get(depotId) ?? null : null,
    bookingId: live ? r.current_booking_id ?? null : null, bookingRef: bk?.ref ?? null,
    lastEventAt: live ? r.last_event_at ?? null : null, lastActivity: r.last_activity_date ?? null, owner: r.owner ?? null,
    tare: r.tare_weight == null ? null : Number(r.tare_weight), maxGross: r.max_gross_wt == null ? null : Number(r.max_gross_wt),
    built: r.manufacture_year == null ? null : Number(r.manufacture_year), cscExpiry: r.csc_expiry ?? null, freeDays: Number(r.free_days ?? 0),
    grade: asGrade(r.grade), builtMonth: r.manufacture_month == null ? null : Number(r.manufacture_month), conditionNote: r.condition_note ?? null,
    fromOldStatus: !recorded && fs !== null, vessel: bk?.vessel ?? null, voyage: bk?.voyage ?? null, pod: bk?.pod ?? null,
    importedAt: r.created_at ?? null,
  }
}

interface BookingBits { ref: string; vessel: string | null; voyage: string | null; pod: string | null }

export interface FleetLoad { boxes: KlBox[]; live: boolean; error: string | null }

/** An empty box whose depot stands at another port than the one written on it. Which of the two is right only the depot can say. */
export const portAndDepotDiffer = (b: KlBox): boolean => ['Available', 'M&R', 'On hold'].includes(b.group) && depotDisagrees(b.port, b.depot, b.depotCity)

/** All boxes of the open company. `live` = 1002 is applied (states come from events). */
export async function loadFleet(only?: { containerNo?: string }): Promise<FleetLoad> {
  let live = true
  const run = async (cols: string) => {
    let q = supabase.from('containers').select(cols).order('container_no').limit(5000)
    if (only?.containerNo) q = q.eq('container_no', only.containerNo)
    const { data, error } = await q
    return { data: data as unknown[] | null, error }
  }
  // Newest columns first (1400 grade and build month), then 1002's, then the old base set.
  let res = await run(BASE + NEW + HEALTH)
  if (res.error && isMissing(res.error)) res = await run(BASE + NEW)
  if (res.error && isMissing(res.error)) { live = false; res = await run(BASE) }
  if (res.error) return { boxes: [], live, error: res.error.message }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (res.data ?? []) as any[]
  const ids = [...new Set(rows.map((r) => r.current_booking_id).filter(Boolean))] as string[]
  const dIds = [...new Set(rows.map((r) => r.current_depot_id).filter(Boolean))] as string[]
  const refs = new Map<string, BookingBits>()
  const depots = new Map<string, string>(), cities = new Map<string, string | null>()
  if (ids.length) {
    type B = { id: string; booking_ref: string; vessel_name?: string | null; voyage_no?: string | null; pod?: string | null }
    const full = await supabase.from('bookings').select('id, booking_ref, vessel_name, voyage_no, pod').in('id', ids)
    const rows = (full.error ? (await supabase.from('bookings').select('id, booking_ref').in('id', ids)).data : full.data) as B[] | null
    for (const b of rows ?? []) refs.set(b.id, { ref: b.booking_ref, vessel: b.vessel_name ?? null, voyage: b.voyage_no ?? null, pod: b.pod ?? null })
  }
  if (dIds.length) {
    const { data } = await supabase.from('empty_depots').select('id, name, city').in('id', dIds)
    for (const d of (data ?? []) as { id: string; name: string; city: string | null }[]) { depots.set(d.id, d.name); cities.set(d.id, d.city) }
  }
  return { boxes: rows.map((r) => toBox(r, live, refs, depots, cities)), live, error: null }
}

export interface KlEvent {
  id: string; containerId: string; event: string; fromStatus: string | null; toStatus: string | null; eventAt: string
  bookingId: string | null; port: string | null; depotId: string | null; source: string; note: string | null
  cancelledAt: string | null; cancelReason: string | null; createdAt: string
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toEvent = (r: any): KlEvent => ({ id: r.id, containerId: r.container_id, event: r.event, fromStatus: r.from_status, toStatus: r.to_status, eventAt: r.event_at,
  bookingId: r.booking_id, port: r.port, depotId: r.depot_id, source: r.source, note: r.note, cancelledAt: r.cancelled_at, cancelReason: r.cancel_reason, createdAt: r.created_at })
const EV_COLS = 'id, container_id, event, from_status, to_status, event_at, booking_id, port, depot_id, source, note, cancelled_at, cancel_reason, created_at'

/** Events, newest first. `missing` = container_events does not exist yet (1002 not applied). */
export async function loadEvents(opts: { containerId?: string; since?: string; limit?: number }): Promise<{ events: KlEvent[]; missing: boolean; error: string | null }> {
  let q = supabase.from('container_events').select(EV_COLS).order('event_at', { ascending: false }).limit(opts.limit ?? 200)
  if (opts.containerId) q = q.eq('container_id', opts.containerId)
  if (opts.since) q = q.gte('event_at', opts.since)
  const { data, error } = await q
  if (isMissing(error)) return { events: [], missing: true, error: null }
  if (error) return { events: [], missing: false, error: error.message }
  return { events: ((data ?? []) as unknown[]).map(toEvent), missing: false, error: null }
}

/** Days since the box last changed state (an event, or the old activity date before 1002). */
export function daysInState(b: KlBox, now = Date.now()): number | null {
  const at = b.lastEventAt ?? b.lastActivity
  if (!at) return null
  // sweep item 15: with no move recorded, a sheet date older than the day the box was added to the ERP does not say when this state
  // began (BSIU2427350 read 610 days), so the days are left blank
  if (!b.lastEventAt && b.importedAt && Date.parse(at) < Date.parse(b.importedAt.slice(0, 10))) return null
  return Math.max(0, Math.floor((now - Date.parse(at)) / 86_400_000))
}

/**
 * 007a (17 Dec): the state a box is counted in on Home: its state from depot and booking moves, or, while no move has been recorded
 * for it yet, the last move written on the box itself (the status text from the fleet sheets: Gate In Empty, Pickup by Shipper ...),
 * read with the same mapping as above. Display and counts only: the move form and box allocation keep using `fleetStatus`, which is
 * what the database checks.
 */
export const lastMoveState = (b: Pick<KlBox, 'fleetStatus' | 'oldStatus' | 'hireStatus'>): FleetStatus | null =>
  b.fleetStatus ?? legacyFleetStatus(b.oldStatus, b.hireStatus)
export const lastMoveGroup = (b: Pick<KlBox, 'fleetStatus' | 'oldStatus' | 'hireStatus'>): FleetGroup | 'Unknown' => fleetGroup(lastMoveState(b))
