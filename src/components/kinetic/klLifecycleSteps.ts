import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { Booking, Direction } from '../../lib/types'

/**
 * Kinetic NVOCC lifecycle (Siddharth 18 Dec, spec v2 section 12, Q10 lists): Operational, Document and Container steps.
 * Operational and Document steps are one tick with a date on the booking, saved in booking_milestones under an `lc_` key.
 * Container steps are per box, saved in container_activity_marks (the same rows the Container info tab and MNR tracking
 * read and write), so the three screens always agree. A container step is done once every box has its date.
 * No database change: both tables are live already.
 */
export type KlLcGroup = 'Operational' | 'Document' | 'Container'
export const KL_LC_GROUPS: KlLcGroup[] = ['Operational', 'Document', 'Container']

export interface KlLcStep {
  /** booking_milestones key (Operational, Document) or container_activity_marks key (Container) */
  key: string
  name: string
  group: KlLcGroup
  /** Only Admin ticks or unticks it (rates, agent SOA, close: Q11) */
  admin?: boolean
  /** Close booking: needs every other step done */
  closing?: boolean
  /** Only on a booking with transhipment legs */
  legsOnly?: boolean
  /** Short column name on MNR tracking */
  short?: string
  /** Not needed to close the booking (BL pending steps, change 11: a seaway or telex BL may never need them) */
  optional?: boolean
}

const op = (key: string, name: string, extra: Partial<KlLcStep> = {}): KlLcStep => ({ key: `lc_${key}`, name, group: 'Operational', ...extra })
const doc = (key: string, name: string, extra: Partial<KlLcStep> = {}): KlLcStep => ({ key: `lc_${key}`, name, group: 'Document', ...extra })
const box = (key: string, name: string, short: string, extra: Partial<KlLcStep> = {}): KlLcStep => ({ key, name, group: 'Container', short, ...extra })

const EXPORT_STEPS: KlLcStep[] = [
  op('booking_received', 'Booking received'),
  op('rates_set', 'Rates set: sell and buy', { admin: true }),
  op('carrier_confirmed', 'Booking confirmed with the carrier'),
  op('vessel_fixed', 'Vessel and ETD fixed'),
  doc('si', 'SI received'),
  doc('vgm', 'VGM received'),
  doc('sb_leo', 'Shipping bill and LEO (CHA)'),
  doc('hbl_draft_sent', 'HBL draft sent'),
  doc('hbl_draft_approved', 'HBL draft approved'),
  doc('mbl_received', 'MBL received from the carrier'),
  doc('hbl_released', 'HBL released (after payment or Admin release)'),
  doc('onboard_sent', 'Onboard confirmation sent'),
  doc('prealert', 'Pre-alert to the destination agent'),
  // change 11 (19 Dec): ticked from Bookings > BL pending, or here
  doc('hbl_surrendered', 'HBL surrendered, telexed or seaway released', { optional: true }),
  doc('mbl_surrendered', 'MBL surrendered, telexed or seaway released with the line', { optional: true }),
  box('cro_issued', 'CRO issued', 'CRO'),
  box('gate_out', 'Empty picked up from depot', 'Empty pickup'),
  box('stuffing_done', 'Stuffing done', 'Stuffed'),
  box('gate_in', 'Gated in at port (laden)', 'Gate-in'),
  box('vessel_load', 'Loaded on vessel', 'Loaded'),
  box('vessel_sailed', 'Sailed', 'Sailed'),
  box('tranship', 'Transhipment discharge and load', 'Tranship', { legsOnly: true }),
  box('discharge', 'Discharged at POD', 'Discharged'),
  box('delivery', 'Delivered at destination', 'Delivered'),
  box('empty_return', 'Empty returned at destination depot', 'Empty back'),
  op('freight_invoice', 'Freight invoice'),
  op('local_invoice', 'Local invoice'),
  op('zoho_draft', 'Draft to Zoho Books'),
  op('payment_received', 'Payment received'),
  op('agent_soa', 'Agent SOA for the month', { admin: true }),
  op('close', 'Close booking', { admin: true, closing: true }),
]

const IMPORT_STEPS: KlLcStep[] = [
  op('origin_confirmation', 'Booking confirmation from the origin agent'),
  op('rates_set', 'Rates set: sell and buy', { admin: true }),
  op('eta_updated', 'ETA updated'),
  op('cfs_nomination', 'CFS nomination (job order)'),
  doc('hbl_draft_origin', 'HBL draft from the origin agent'),
  doc('hbl_issued', 'HBL approved and issued by Mumbai'),
  doc('igm_filed', 'IGM filed by the surveyor'),
  doc('can_sent', 'Arrival notice (CAN) sent'),
  // change 11 (19 Dec): ticked from Bookings > BL pending, or here
  doc('obl_received', 'OBL received from the consignee', { optional: true }),
  doc('mbl_line_released', 'Line MBL released', { optional: true }),
  doc('do_released', 'DO released (after payment or Admin release)'),
  doc('offloading_letter', 'Off-loading letter'),
  box('stuffing_done', 'Stuffing done at origin (agent)', 'Stuffed'),
  box('vessel_load', 'Loaded at origin', 'Loaded'),
  box('vessel_sailed', 'Sailed', 'Sailed'),
  box('tranship', 'Transhipment discharge and load', 'Tranship', { legsOnly: true }),
  box('vessel_arrived', 'Vessel arrived', 'Arrived'),
  box('discharge', 'Discharged, free days start', 'Discharged'),
  box('port_in', 'Port in', 'Port in'),
  box('port_out', 'Port out', 'Port out'),
  box('cfs_in', 'CFS in', 'CFS in'),
  box('cfs_out', 'CFS out', 'CFS out'),
  box('delivery', 'Delivered to consignee', 'Delivered'),
  box('empty_return', 'Empty returned to depot, free days stop', 'Empty back'),
  box('survey', 'Survey: sound or damaged', 'Survey'),
  op('freight_invoice', 'Freight invoice'),
  op('local_invoice', 'Local invoice'),
  op('zoho_draft', 'Draft to Zoho Books'),
  op('payment_received', 'Payment received'),
  op('agent_soa', 'Agent SOA for the month', { admin: true }),
  op('close', 'Close booking', { admin: true, closing: true }),
]

/** The steps for one booking, in the order they happen. Transhipment only shows when the booking has more than one vessel leg. */
export function klLifecycleSteps(direction: Direction, legs = 1): KlLcStep[] {
  return (direction === 'Import' ? IMPORT_STEPS : EXPORT_STEPS).filter((s) => !s.legsOnly || legs > 1)
}

/** Box steps only, in order: the date columns of the Container info grid and MNR tracking. */
export function klBoxSteps(direction: Direction, legs = 1): KlLcStep[] {
  return klLifecycleSteps(direction, legs).filter((s) => s.group === 'Container')
}

export interface KlMark { key: string; containerNo: string; completedAt: string | null; markedBy: string | null }
export interface KlTick { key: string; completedAt: string | null; completedBy: string | null }

/** Container numbers on a booking: the allocated boxes first, then any typed on the booking. Blank and duplicate numbers dropped. */
export function klBoxNos(booking: Booking, allocated: string[] = []): string[] {
  const typed = (booking.containerDetails ?? []).map((c) => (c.containerNo ?? '').trim())
  const out: string[] = []
  for (const n of [...allocated, ...typed]) {
    const v = (n ?? '').trim().toUpperCase()
    if (v && v !== '—' && !out.includes(v)) out.push(v)
  }
  return out
}

export const dayOf = (v: string | null | undefined) => (v ? v.slice(0, 10) : null)
/** A date picked on screen, saved as noon IST so it never moves a day in any time zone */
export const atNoonIst = (day: string) => `${day}T12:00:00+05:30`

export interface KlLifecycleState {
  ready: boolean
  error: string | null
  ticks: Map<string, KlTick>
  marks: KlMark[]
  /** Planned date per step key (kl_step_plans, SQL 1430). Empty before 1430 is applied. */
  plans: Map<string, string>
  /** True while kl_step_plans is not in the database yet (SQL 1430): planned dates are hidden, nothing else changes. */
  plansMissing: boolean
  reload: () => Promise<void>
}

/** Loads one booking's lifecycle ticks and box dates. `version` reloads it from outside (after a save elsewhere on the page). */
export function useKlLifecycle(dbId: string | undefined, version = 0): KlLifecycleState {
  const [ticks, setTicks] = useState<Map<string, KlTick>>(new Map())
  const [marks, setMarks] = useState<KlMark[]>([])
  const [plans, setPlans] = useState<Map<string, string>>(new Map())
  const [plansMissing, setPlansMissing] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(async () => {
    if (!dbId) { setReady(true); return }
    const [m, c, p] = await Promise.all([
      supabase.from('booking_milestones').select('key, completed_at, completed_by').eq('booking_id', dbId),
      supabase.from('container_activity_marks').select('key, container_no, completed_at, marked_by').eq('booking_id', dbId),
      supabase.from('kl_step_plans').select('step_key, planned_on').eq('booking_id', dbId),
    ])
    setError(m.error?.message ?? c.error?.message ?? null)
    // before SQL 1430 the table is not there: planned dates stay hidden and the rest of the lifecycle works as before
    setPlansMissing(!!p.error)
    setPlans(new Map(((p.data ?? []) as { step_key: string; planned_on: string }[]).map((r) => [r.step_key, r.planned_on.slice(0, 10)])))
    type M = { key: string; completed_at: string | null; completed_by: string | null }
    type C = { key: string; container_no: string; completed_at: string | null; marked_by: string | null }
    setTicks(new Map(((m.data ?? []) as M[]).map((r) => [r.key, { key: r.key, completedAt: r.completed_at, completedBy: r.completed_by }])))
    setMarks(((c.data ?? []) as C[]).map((r) => ({ key: r.key, containerNo: r.container_no.trim().toUpperCase(), completedAt: r.completed_at, markedBy: r.marked_by })))
    setReady(true)
  }, [dbId])
  useEffect(() => { void reload() }, [reload, version])
  return { ready, error, ticks, marks, plans, plansMissing, reload }
}

/** The date a box has for a step, or null */
export function boxDate(marks: KlMark[], key: string, no: string): string | null {
  return dayOf(marks.find((m) => m.key === key && m.containerNo === no)?.completedAt ?? null)
}

export interface KlStepState { step: KlLcStep; done: boolean; date: string | null; boxesDone: number }

/** Where each step stands. A box step is done when every box has its date (its date is the latest box date). */
export function klStepStates(steps: KlLcStep[], ticks: Map<string, KlTick>, marks: KlMark[], boxNos: string[]): KlStepState[] {
  return steps.map((step) => {
    if (step.group !== 'Container') {
      const d = dayOf(ticks.get(step.key)?.completedAt ?? null)
      return { step, done: !!d, date: d, boxesDone: 0 }
    }
    const dates = boxNos.map((n) => boxDate(marks, step.key, n))
    const have = dates.filter((d): d is string => !!d)
    const done = boxNos.length > 0 && have.length === boxNos.length
    return { step, done, date: done ? have.sort().at(-1)! : null, boxesDone: have.length }
  })
}

/** Progress for the header ship: steps done, total, last done, next open. */
export function klProgress(states: KlStepState[]) {
  const done = states.filter((s) => s.done)
  const last = [...done].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')).at(-1) ?? null
  const next = states.find((s) => !s.done) ?? null
  return {
    done: done.length, total: states.length,
    lastStep: last?.step.name ?? null, lastDate: last?.date ?? null,
    nextName: next?.step.name ?? null,
    closed: states.some((s) => s.step.closing && s.done),
  }
}

/** Save one date on chosen boxes for a box step (null clears it). Returns the database's message on refusal. */
export async function saveBoxDates(dbId: string, key: string, boxNos: string[], day: string | null, by: string | null): Promise<string | null> {
  if (!boxNos.length) return null
  // all or nothing, with the order, future and rights checks of SQL 3562; `by` is taken from the signed-in person there
  void by
  const { error } = await supabase.rpc('kl_set_box_dates', { p_booking: dbId, p_key: key, p_rows: boxNos.map((no) => ({ no, d: day })) })
  return error ? error.message : null
}

/** Tick (day) or untick (null) an Operational or Document step. */
export async function saveTick(dbId: string, key: string, day: string | null, by: string | null, note?: string): Promise<string | null> {
  const { error } = await supabase.from('booking_milestones').upsert(
    { booking_id: dbId, key, completed_at: day ? atNoonIst(day) : null, completed_by: day ? by : null, ...(note !== undefined ? { note: note.trim() || null } : {}) },
    { onConflict: 'booking_id,key' },
  )
  return error ? error.message : null
}

/**
 * Planned date for a step (SQL 1430, kl_step_plans), future allowed; null removes it. The bell reminds from it like RKS's planned dates:
 * "Coming up" every day before it, "Did it get completed?" every day from it until the step is done. Rates, Agent SOA and Close: Admin only.
 */
export async function savePlan(dbId: string, step: KlLcStep, day: string | null, by: string | null): Promise<string | null> {
  const { error } = day
    ? await supabase.from('kl_step_plans').upsert(
        { booking_id: dbId, step_key: step.key, step_name: step.name, box_step: step.group === 'Container', planned_on: day, set_by_name: by, updated_at: new Date().toISOString() },
        { onConflict: 'booking_id,step_key' },
      )
    : await supabase.from('kl_step_plans').delete().eq('booking_id', dbId).eq('step_key', step.key)
  if (error && /kl_step_plans|schema cache|does not exist/i.test(error.message)) return 'Planned dates need the database update SQL 1430. Nothing was saved.'
  return error ? error.message : null
}

/** Boxes that already hold a different date for a step (the one-time "overwrite?" question). */
export function conflicts(marks: KlMark[], key: string, boxNos: string[], day: string): string[] {
  return boxNos.filter((n) => { const d = boxDate(marks, key, n); return !!d && d !== day })
}

export const useStepsFor = (booking: Booking) =>
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useMemo(() => klLifecycleSteps(booking.direction, booking.vesselLegs?.length ?? 1), [booking.direction, booking.vesselLegs?.length])

/** Container numbers of the boxes allocated to a booking (released boxes left out). Empty while loading or when nothing is allocated. */
export function useAllocatedNos(dbId: string | undefined, version = 0): string[] {
  const [nos, setNos] = useState<string[]>([])
  useEffect(() => {
    if (!dbId) return
    let live = true
    void (async () => {
      const { data } = await supabase.from('booking_containers').select('container_id, released_at').eq('booking_id', dbId)
      const ids = ((data ?? []) as { container_id: string; released_at: string | null }[]).filter((r) => !r.released_at).map((r) => r.container_id)
      if (!ids.length) { if (live) setNos([]); return }
      const { data: cs } = await supabase.from('containers').select('container_no').in('id', ids)
      if (live) setNos(((cs ?? []) as { container_no: string }[]).map((c) => c.container_no))
    })()
    return () => { live = false }
  }, [dbId, version])
  return nos
}
