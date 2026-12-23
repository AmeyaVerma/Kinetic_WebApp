import { supabase } from '../../lib/supabaseClient'
import { klRpc } from './klRelease'
import { loadDndBoard, type DndRow } from './klDnd'
import { loadMnrBoard } from './klMnr'
import { loadBookingStatuses } from './klBookings'
import { loadKlCutoffAlerts } from './klCutoffs'
import { daysInState, lastMoveGroup, lastMoveState, loadFleet } from './klFleet'
import { daysLeft, loadAgents, loadAgreements } from './klAgency'
import {
  expiredCros, fleetByPort, nvIsOpen, nvoccWarnItems, teuOfType,
  type HomeBox, type HomeCro, type HomeNvBooking, type HomeStep, type NvWarn,
} from './klHome'

/**
 * The reads behind the Kinetic Home (NVOCC half) and the NVOCC lines of the warnings bell (18 Dec, RKS-style Home). One set of
 * loaders, so Home and the bell count the same boxes and bookings. No money column is read here: the free days board answers
 * amounts only to people allowed to see them, and nothing below passes an amount on.
 */
export type Load<T> = { rows: T; missing: boolean; error: string | null }
export const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

type RawBooking = {
  id: string; booking_ref: string | null; direction: string | null; etd: string | null; eta: string | null; created_at: string | null; booking_date: string | null
  cancelled: boolean | null; voided: boolean | null; workflow_status: string | null; hazmat_status: string | null; msds_path: string | null; pod: string | null
  pol: string | null; booking_party_name: string | null; vessel_name: string | null; voyage_no: string | null; mbl_no: string | null; container_qty: number | null; container_type: string | null
}

/** NVOCC bookings (never test bookings) with their worked-out status, and the refs of open bookings whose CRO ran out unused. */
export async function loadNvBookings(company: string | null): Promise<{ bookings: Load<HomeNvBooking[]>; expiredCroRefs: string[] }> {
  const today = todayIst()
  let q = supabase.from('bookings').select('id, booking_ref, direction, etd, eta, created_at, booking_date, cancelled, voided, workflow_status, hazmat_status, msds_path, pod, pol, booking_party_name, vessel_name, voyage_no, mbl_no, container_qty, container_type')
    .eq('module', 'nvocc').eq('is_test', false).order('created_at', { ascending: false }).limit(5000)
  if (company) q = q.eq('tenant_id', company)
  const { data, error } = await q
  const raw = (data ?? []) as RawBooking[]
  const st = await loadBookingStatuses(raw.map((r) => r.id))
  const rows: HomeNvBooking[] = raw.map((r) => {
    const hz = String(r.hazmat_status ?? '').trim()
    return {
      id: r.id, ref: r.booking_ref ?? '', direction: r.direction ?? '', status: st.map.get(r.id)?.status ?? r.workflow_status ?? 'Booked',
      // sweep 18 Dec: the booking's own date, so bookings loaded from the old software count in their month
      etd: r.etd, eta: r.eta, created: r.booking_date ?? r.created_at, cancelled: !!r.cancelled || !!r.voided,
      haz: /^haz/i.test(hz), hasMsds: !!r.msds_path, pod: r.pod, pol: r.pol, customer: r.booking_party_name ?? '', vessel: [r.vessel_name, r.voyage_no].filter(Boolean).join(' '), mbl: (r.mbl_no ?? '').trim(),
      boxes: Number(r.container_qty) || 0, teu: (Number(r.container_qty) || 0) * teuOfType(r.container_type),
    }
  })
  // 007b: CROs past their valid-till date with no box picked up on them
  const openIds = new Set(rows.filter(nvIsOpen).map((b) => b.id))
  let cq = supabase.from('cro_documents').select('id, booking_id, status, valid_until, voided_at').limit(5000)
  if (company) cq = cq.eq('tenant_id', company)
  const c = await cq
  const croRows = ((c.data ?? []) as { id: string; booking_id: string; status: string | null; valid_until: string | null; voided_at: string | null }[])
    .map((x): HomeCro => ({ id: x.id, bookingId: x.booking_id, status: x.status ?? '', validUntil: x.valid_until, voided: !!x.voided_at }))
  let picked = new Set<string>()
  const late = croRows.filter((x) => !x.voided && x.status === 'Issued' && !!x.validUntil && x.validUntil.slice(0, 10) < today).map((x) => x.id)
  if (late.length) {
    const p = await supabase.from('booking_containers').select('cro_id').in('cro_id', late).not('picked_at', 'is', null)
    picked = new Set(((p.data ?? []) as { cro_id: string }[]).map((x) => x.cro_id))
  }
  const refs = new Map(rows.map((b) => [b.id, b.ref]))
  return {
    bookings: { rows, missing: false, error: error?.message ?? null },
    expiredCroRefs: c.error ? [] : expiredCros(croRows, picked, openIds, today).map((id) => refs.get(id) ?? '').filter(Boolean),
  }
}

/** Each box's state from its last move, read through the Fleet page's own loader. */
export async function loadHomeBoxes(): Promise<Load<HomeBox[]>> {
  const f = await loadFleet()
  const now = Date.now()
  return { rows: f.boxes.map((b) => ({ containerNo: b.containerNo, group: lastMoveGroup(b), fleetStatus: lastMoveState(b), port: b.port, freeDays: b.freeDays, daysInState: daysInState(b, now) })), missing: false, error: f.error }
}

/** Boxes export bookings need in the next 14 days, per port (1012). */
export async function loadBoxNeed(): Promise<{ port: string; need: number }[]> {
  const r = await klRpc('kl_home_fleet', { p_days: 14 })
  return ((r.data ?? []) as { port: string; need: number }[]).map((x) => ({ port: x.port, need: Number(x.need) || 0 }))
}

/** Open NVOCC bookings' next step (1012), the source of "Bookings by step" and of the NVOCC part of My day. */
export async function loadHomeSteps(): Promise<Load<HomeStep[]>> {
  const r = await klRpc('kl_home_steps', {})
  return {
    rows: ((r.data ?? []) as { booking_id: string; booking_ref: string; direction: string; customer: string | null; status: string; step: string; step_label: string; due_on: string | null; detail: string | null }[])
      .map((x) => ({ bookingId: x.booking_id, bookingRef: x.booking_ref, direction: x.direction, customer: x.customer, status: x.status, step: x.step, stepLabel: x.step_label, dueOn: x.due_on, detail: x.detail })),
    missing: r.missing, error: r.error,
  }
}

/** Steps of finished bookings (closed or cancelled) never count (sweep item 20). */
export function openStepsOf(steps: HomeStep[], bookings: HomeNvBooking[] | undefined): HomeStep[] {
  if (!bookings) return steps
  const open = new Set(bookings.filter(nvIsOpen).map((b) => b.id))
  return steps.filter((x) => open.has(x.bookingId))
}

export interface NvSight { admin: boolean; nvOk: boolean; fleetOk: boolean; dndOk: boolean; mnrOk: boolean; company: string | null }

/**
 * The NVOCC lines of the warnings bell (Kinetic only). Each list is read only for people who may see it, the same rule the Home
 * card "Needs you today" had; a list that cannot be read adds no line.
 */
export async function loadNvoccWarnings(s: NvSight): Promise<NvWarn[]> {
  const none = <T,>(v: T) => Promise.resolve(v)
  const [nv, boxes, need, dnd, mnr, agr, cut] = await Promise.all([
    s.nvOk ? loadNvBookings(s.company).catch(() => null) : none(null),
    s.fleetOk ? loadHomeBoxes().catch(() => null) : none(null),
    s.fleetOk ? loadBoxNeed().catch(() => null) : none(null),
    s.dndOk ? loadDndBoard(false).catch(() => null) : none(null),
    s.mnrOk ? loadMnrBoard().catch(() => null) : none(null),
    s.admin ? loadAgents().then((a) => loadAgreements(a)).catch(() => null) : none(null),
    s.nvOk ? loadKlCutoffAlerts(s.company).catch(() => null) : none(null),
  ])
  const dndRows = dnd && !dnd.missing && !dnd.error ? (dnd.rows as DndRow[]).map((r) => ({ containerNo: r.containerNo, clockEnd: r.clockEnd, freeLeft: r.freeLeft, over: r.over, bookingRef: r.bookingRef })) : undefined
  return nvoccWarnItems({
    bookings: nv && !nv.bookings.error ? nv.bookings.rows : undefined,
    expiredCroRefs: nv ? nv.expiredCroRefs : undefined,
    boxes: boxes && !boxes.error ? boxes.rows : undefined,
    dnd: dndRows,
    mnrWaiting: mnr && !mnr.missing && !mnr.error ? mnr.jobs.filter((j) => j.stage === 'estimate_received' || j.stage === 'waiting_approval').map((j) => ({ jobNo: j.jobNo, containerNo: j.containerNo })) : undefined,
    ports: boxes && !boxes.error && need ? fleetByPort(boxes.rows, need) : undefined,
    agreements: agr ? agr.rows.map((a) => ({ id: a.id, agentId: a.agentId, agentName: a.agentName, port: a.port, active: a.status === 'active', daysLeft: daysLeft(a) })) : undefined,
    cutoffs: cut && !cut.error ? cut.alerts : undefined,
    may: { dnd: s.dndOk, fleet: s.fleetOk, admin: s.admin },
  })
}
