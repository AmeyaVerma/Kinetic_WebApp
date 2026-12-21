import { supabase } from '../../lib/supabaseClient'
import { loadBookingStatuses } from './klBookings'
import { klCutoffAlerts, type KlCutoffAlert, type KlCutoffBooking, type KlCutoffFacts } from './klCutoffRules'

/**
 * Reads behind the Kinetic cut-off alerts (warnings bell, Home card, booking page). Rules are in klCutoffRules.ts.
 * Only open export NVOCC bookings with a cut-off in the alert window are looked at closely, so the extra reads stay small.
 */

type RawLeg = { plannedSiCutoff?: string | null; plannedVgmCutoff?: string | null; plannedGateClose?: string | null; plannedCyCutoff?: string | null }
type RawBooking = {
  id: string; booking_ref: string | null; direction: string | null; booking_party_name: string | null; vessel_name: string | null; voyage_no: string | null
  cancelled: boolean | null; voided: boolean | null; workflow_status: string | null; container_qty: number | null
  container_details: { containerNo?: string | null; gateIn?: string | null }[] | null; vessel_legs: RawLeg[] | null
  planned_si_cutoff: string | null; planned_vgm_cutoff: string | null; planned_gate_close: string | null; planned_cy_cutoff: string | null
}

const norm = (v: string | null | undefined) => String(v ?? '').replace(/\s/g, '').toUpperCase()
const WINDOW_BACK_MS = 15 * 86_400_000
const WINDOW_AHEAD_MS = 4 * 86_400_000

const COLS = 'id, booking_ref, direction, booking_party_name, vessel_name, voyage_no, cancelled, voided, workflow_status, container_qty, container_details, vessel_legs, planned_si_cutoff, planned_vgm_cutoff, planned_gate_close, planned_cy_cutoff'

function toBooking(r: RawBooking, status: string): KlCutoffBooking {
  // the booking's own fields first; the first vessel leg fills any that are empty (bookings saved with legs only)
  const leg = (r.vessel_legs ?? [])[0] ?? {}
  return {
    id: r.id, ref: r.booking_ref ?? '', party: r.booking_party_name ?? '', vessel: [r.vessel_name, r.voyage_no].filter(Boolean).join(' / '),
    direction: r.direction ?? '', status, cancelled: !!r.cancelled || !!r.voided,
    si: r.planned_si_cutoff ?? leg.plannedSiCutoff ?? null,
    vgm: r.planned_vgm_cutoff ?? leg.plannedVgmCutoff ?? null,
    gateClose: r.planned_gate_close ?? leg.plannedGateClose ?? null,
    cyCutoff: r.planned_cy_cutoff ?? leg.plannedCyCutoff ?? null,
    boxNos: [...new Set((r.container_details ?? []).map((c) => norm(c.containerNo)).filter(Boolean))],
    boxQty: Number(r.container_qty) || 0,
  }
}

function inWindow(b: KlCutoffBooking, now: number): boolean {
  return [b.si, b.vgm, b.gateClose ?? b.cyCutoff].some((v) => {
    const t = v ? Date.parse(v) : NaN
    return !Number.isNaN(t) && t >= now - WINDOW_BACK_MS && t <= now + WINDOW_AHEAD_MS
  })
}

/** Ticks, gate-ins, VGMs and sailings for the given bookings, in four small reads. */
async function loadFacts(rows: RawBooking[]): Promise<Map<string, KlCutoffFacts>> {
  const ids = rows.map((r) => r.id)
  const facts = new Map<string, KlCutoffFacts>(ids.map((id) => [id, { ticks: new Set(), gatedIn: new Set(), vgmBoxes: new Set(), sailed: false }]))
  if (!ids.length) return facts
  const [ms, marks, vgm, alloc] = await Promise.all([
    supabase.from('booking_milestones').select('booking_id, key, completed_at').in('booking_id', ids).in('key', ['lc_si', 'lc_vgm', 'lc_close']),
    supabase.from('container_activity_marks').select('booking_id, key, container_no, completed_at').in('booking_id', ids).in('key', ['gate_in', 'vessel_sailed']),
    supabase.from('booking_vgm').select('booking_id, container_no').in('booking_id', ids),
    supabase.from('booking_containers').select('booking_id, container_id, vgm_kg, released_at').in('booking_id', ids),
  ])
  for (const m of (ms.data ?? []) as { booking_id: string; key: string; completed_at: string | null }[]) if (m.completed_at) facts.get(m.booking_id)?.ticks.add(m.key)
  for (const m of (marks.data ?? []) as { booking_id: string; key: string; container_no: string; completed_at: string | null }[]) {
    const f = facts.get(m.booking_id)
    if (!f || !m.completed_at) continue
    if (m.key === 'vessel_sailed') f.sailed = true
    else f.gatedIn.add(norm(m.container_no))
  }
  for (const v of (vgm.data ?? []) as { booking_id: string; container_no: string }[]) facts.get(v.booking_id)?.vgmBoxes.add(norm(v.container_no))
  // a gate-in date typed on the container line counts as gated in too
  for (const r of rows) for (const c of r.container_details ?? []) if (c.gateIn && c.containerNo) facts.get(r.id)?.gatedIn.add(norm(c.containerNo))
  // allocated boxes: their number joins the booking's boxes, and a VGM weight on the allocation counts as declared
  const live = ((alloc.data ?? []) as { booking_id: string; container_id: string | null; vgm_kg: number | null; released_at: string | null }[]).filter((a) => !a.released_at && a.container_id)
  if (live.length) {
    const cs = await supabase.from('containers').select('id, container_no').in('id', [...new Set(live.map((a) => a.container_id as string))])
    const no = new Map(((cs.data ?? []) as { id: string; container_no: string }[]).map((c) => [c.id, norm(c.container_no)]))
    for (const a of live) {
      const n = no.get(a.container_id as string)
      const f = facts.get(a.booking_id)
      if (!n || !f) continue
      f.allocated = [...(f.allocated ?? []), n]
      if (Number(a.vgm_kg) > 0) f.vgmBoxes.add(n)
    }
  }
  return facts
}

export interface KlCutoffLoad { alerts: KlCutoffAlert[]; error: string | null }

/**
 * The cut-off alerts for the open company (or for one booking when `bookingId` is given). Test bookings are never read.
 */
export async function loadKlCutoffAlerts(company: string | null, bookingId?: string, now: number = Date.now()): Promise<KlCutoffLoad> {
  let q = supabase.from('bookings').select(COLS).eq('module', 'nvocc').eq('is_test', false).eq('direction', 'Export').eq('cancelled', false).limit(2000)
  if (bookingId) q = q.eq('id', bookingId)
  if (company) q = q.eq('tenant_id', company)
  const { data, error } = await q
  if (error) return { alerts: [], error: error.message }
  const raw = ((data ?? []) as RawBooking[]).filter((r) => !r.voided && inWindow(toBooking(r, ''), now))
  if (!raw.length) return { alerts: [], error: null }
  const [st, facts] = await Promise.all([loadBookingStatuses(raw.map((r) => r.id)), loadFacts(raw)])
  const rows = raw.map((r) => {
    const b = toBooking(r, st.map.get(r.id)?.status ?? r.workflow_status ?? 'Booked')
    const extra = facts.get(r.id)?.allocated ?? []
    return { ...b, boxNos: [...new Set([...b.boxNos, ...extra])] }
  })
  return { alerts: klCutoffAlerts(rows, facts, now), error: null }
}
