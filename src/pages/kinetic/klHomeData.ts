import { supabase } from '../../lib/supabaseClient'
import { klRpc } from './klRelease'
import { loadBookingStatuses } from './klBookings'
import { daysInState, lastMoveGroup, lastMoveState, loadFleet } from './klFleet'
import {
  nvIsOpen,
  type HomeBox, type HomeNvBooking, type HomeStep,
} from './klHome'

/**
 * The reads behind the Kinetic Home (NVOCC half; 18 Dec, RKS-style Home). No money column is read here.
 */
export type Load<T> = { rows: T; missing: boolean; error: string | null }
export const todayIst = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())

type RawBooking = {
  id: string; booking_ref: string | null; direction: string | null; etd: string | null; eta: string | null; created_at: string | null; booking_date: string | null
  cancelled: boolean | null; voided: boolean | null; workflow_status: string | null; hazmat_status: string | null; msds_path: string | null; pod: string | null
  pol: string | null; hbl_no: string | null; booking_party_name: string | null; vessel_name: string | null
}

/** NVOCC bookings (never test bookings) with their worked-out status. */
export async function loadNvBookings(company: string | null): Promise<{ bookings: Load<HomeNvBooking[]> }> {
  let q = supabase.from('bookings').select('id, booking_ref, direction, etd, eta, created_at, booking_date, cancelled, voided, workflow_status, hazmat_status, msds_path, pod, pol, hbl_no, booking_party_name, vessel_name')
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
      haz: /^haz/i.test(hz), hasMsds: !!r.msds_path, pod: r.pod, pol: r.pol, hbl: r.hbl_no, customer: r.booking_party_name, vessel: r.vessel_name,
    }
  })
  return { bookings: { rows, missing: false, error: error?.message ?? null } }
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
