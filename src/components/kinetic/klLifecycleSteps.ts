import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useFeature } from '../../lib/features'
import { fpodDiffersFrom } from '../../lib/fpod'
import { needsJobOrder } from '../../lib/jobOrders'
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

/** Invoices, the agent's account, the survey and Close: beside the eight stages, after them in the list. */
export const PAPERS = 8
export const KL_STAGES = ['Booked', 'Empty picked up', 'Gated in', 'Sailed', 'BL released', 'Arrived', 'Delivered', 'Empty back']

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
  /** The stage of the booking it belongs to, 0 Booked to 7 Empty back (the eight stages of kl_stages); PAPERS for papers and money that run alongside */
  stage: number
  /** Not needed to close the booking (BL pending steps, change 11: a seaway or telex BL may never need them) */
  optional?: boolean
  /** Said under the step when this booking does not need it */
  why?: string
}

const op = (key: string, name: string, stage: number, extra: Partial<KlLcStep> = {}): KlLcStep => ({ key: `lc_${key}`, name, group: 'Operational', stage, ...extra })
const doc = (key: string, name: string, stage: number, extra: Partial<KlLcStep> = {}): KlLcStep => ({ key: `lc_${key}`, name, group: 'Document', stage, ...extra })
const box = (key: string, name: string, short: string, stage: number, extra: Partial<KlLcStep> = {}): KlLcStep => ({ key, name, group: 'Container', short, stage, ...extra })

const EXPORT_STEPS: KlLcStep[] = [
  op('booking_received', 'Booking received', 0),
  op('rates_set', 'Rates set: sell and buy', PAPERS, { admin: true }),
  op('carrier_confirmed', 'Booking confirmed with the carrier', 0),
  op('vessel_fixed', 'Vessel and ETD fixed', 0),
  doc('si', 'SI received', 2),
  doc('vgm', 'VGM received', 2),
  doc('sb_leo', 'Shipping bill and LEO (CHA)', 2),
  doc('hbl_draft_sent', 'HBL draft sent', 3),
  doc('hbl_draft_approved', 'HBL draft approved', 3),
  doc('mbl_received', 'MBL received from the carrier', 4),
  doc('hbl_released', 'HBL released (after payment or Admin release)', 4),
  doc('onboard_sent', 'Onboard confirmation sent', 4),
  doc('prealert', 'Pre-alert to the destination agent', 4),
  // change 11 (19 Dec): ticked from Bookings > BL pending, or here
  doc('hbl_surrendered', 'HBL surrendered, telexed or seaway released', 4, { optional: true }),
  doc('mbl_surrendered', 'MBL surrendered, telexed or seaway released with the line', 4, { optional: true }),
  box('cro_issued', 'CRO issued', 'CRO', 1),
  box('gate_out', 'Empty picked up from depot', 'Empty pickup', 1),
  box('stuffing_done', 'Stuffing done', 'Stuffed', 2),
  box('gate_in', 'Gated in at port (laden)', 'Gate-in', 2),
  box('vessel_load', 'Loaded on vessel', 'Loaded', 3),
  box('vessel_sailed', 'Sailed', 'Sailed', 3),
  box('tranship', 'Transhipment discharge and load', 'Tranship', 5, { legsOnly: true }),
  box('discharge', 'Discharged at POD', 'Discharged', 5),
  box('delivery', 'Delivered at destination', 'Delivered', 6),
  box('empty_return', 'Empty returned at destination depot', 'Empty back', 7),
  op('freight_invoice', 'Freight invoice', PAPERS),
  op('local_invoice', 'Local invoice', PAPERS),
  op('zoho_draft', 'Draft to Zoho Books', PAPERS),
  op('payment_received', 'Payment received', PAPERS),
  op('agent_soa', 'Agent SOA for the month', PAPERS, { admin: true }),
  op('close', 'Close booking', PAPERS, { admin: true, closing: true }),
]

const IMPORT_STEPS: KlLcStep[] = [
  op('origin_confirmation', 'Booking confirmation from the origin agent', 0),
  op('rates_set', 'Rates set: sell and buy', PAPERS, { admin: true }),
  op('eta_updated', 'ETA updated', 5),
  op('cfs_nomination', 'CFS nomination (job order)', 5),
  doc('hbl_draft_origin', 'HBL draft from the origin agent', 4),
  doc('hbl_issued', 'HBL approved and issued by Mumbai', 4),
  doc('igm_filed', 'IGM filed by the surveyor', 5),
  doc('can_sent', 'Arrival notice (CAN) sent', 5),
  // 30 Dec: done by itself when the certificate is issued on Documents
  doc('freight_certificate', 'Freight certificate', 5, { optional: true, why: 'Only when the customer asks for one.' }),
  // change 11 (19 Dec): ticked from Bookings > BL pending, or here
  doc('obl_received', 'OBL received from the consignee', 6, { optional: true }),
  doc('mbl_line_released', 'Line MBL released', 4, { optional: true }),
  doc('do_released', 'DO released (after payment or Admin release)', 6),
  doc('offloading_letter', 'Off-loading letter', 6),
  box('stuffing_done', 'Stuffing done at origin (agent)', 'Stuffed', 2),
  box('vessel_load', 'Loaded at origin', 'Loaded', 3),
  box('vessel_sailed', 'Sailed', 'Sailed', 3),
  box('tranship', 'Transhipment discharge and load', 'Tranship', 5, { legsOnly: true }),
  box('vessel_arrived', 'Vessel arrived', 'Arrived', 5),
  box('discharge', 'Discharged, free days start', 'Discharged', 5),
  box('port_in', 'Port in', 'Port in', 5),
  box('port_out', 'Port out', 'Port out', 6),
  box('cfs_in', 'CFS in', 'CFS in', 6),
  box('cfs_out', 'CFS out', 'CFS out', 6),
  box('delivery', 'Delivered to consignee', 'Delivered', 6),
  box('empty_return', 'Empty returned to depot, free days stop', 'Empty back', 7),
  box('survey', 'Survey: sound or damaged', 'Survey', PAPERS),
  op('freight_invoice', 'Freight invoice', PAPERS),
  op('local_invoice', 'Local invoice', PAPERS),
  op('zoho_draft', 'Draft to Zoho Books', PAPERS),
  op('payment_received', 'Payment received', PAPERS),
  op('agent_soa', 'Agent SOA for the month', PAPERS, { admin: true }),
  op('close', 'Close booking', PAPERS, { admin: true, closing: true }),
]

const CROSS_WHY: Record<string, string> = { lc_local_invoice: 'Not needed: we raise no local invoice on a cross trade.', lc_sb_leo: 'Not needed: a cross trade has no Indian shipping bill.' }
const CFS_STEPS = ['lc_cfs_nomination', 'cfs_in', 'cfs_out']
/**
 * The steps for one booking, in the order they happen. Transhipment only shows when the booking has more than one vessel leg. `noCfs`: the import goes on to a final place
 * after its POD and the switch nv_icd_no_cfs is on (off until the owner answers), so no job order and no CFS dates are asked for. A cross trade gets no
 * local invoice from us (the owner, 26 Dec; SQL 3734): the step stays, so an invoice made anyway can be ticked, but nothing asks for it.
 */
export function klLifecycleSteps(direction: Direction, legs = 1, noCfs = false, crossTrade = false, noJobOrder = false): KlLcStep[] {
  return (direction === 'Import' ? IMPORT_STEPS : EXPORT_STEPS).filter((s) => (!s.legsOnly || legs > 1) && !(noCfs && CFS_STEPS.includes(s.key)) && !(noJobOrder && s.key === 'lc_cfs_nomination'))
    .map((s) => (crossTrade && CROSS_WHY[s.key] ? { ...s, optional: true, why: CROSS_WHY[s.key] } : s))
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

export interface KlStepState { step: KlLcStep; done: boolean; date: string | null; boxesDone: number; /** done on its own page, not ticked here */ auto?: boolean }

/** Where each step stands. A box step is done when every box has its date (its date is the latest box date). */
/** `auto`: steps whose work was done on its own page (the agent's account settled, the rates typed); they count as done without a tick. The day where one is known. */
export function klStepStates(steps: KlLcStep[], ticks: Map<string, KlTick>, marks: KlMark[], boxNos: string[], auto: Record<string, string | null> = {}): KlStepState[] {
  return steps.map((step) => {
    if (step.group !== 'Container') {
      const d = dayOf(ticks.get(step.key)?.completedAt ?? null)
      if (!d && step.key in auto) return { step, done: true, date: auto[step.key], boxesDone: 0, auto: true }
      return { step, done: !!d, date: d, boxesDone: 0 }
    }
    const dates = boxNos.map((n) => boxDate(marks, step.key, n))
    const have = dates.filter((d): d is string => !!d)
    const done = boxNos.length > 0 && have.length === boxNos.length
    // the CRO went out for every container: done, whichever container it was typed on
    if (!done && step.key in auto) return { step, done: true, date: auto[step.key], boxesDone: boxNos.length, auto: true }
    return { step, done, date: done ? have.sort().at(-1)! : null, boxesDone: have.length }
  })
}

/**
 * The next open step. A step belongs to a stage; once the booking has reached a stage, what was left open before it is no longer "next": a booking that has sailed asks for
 * its House BL, not for "Booking received" (C16). First the stage reached and later, then papers and money, then Close, then what was left open earlier.
 */
export function nextOpen(states: KlStepState[], stageNo = 0): KlStepState | null {
  if (stageNo < 0) return states.find((s) => !s.done) ?? null // the switch nv_booking_top is off: as before
  const reached = Math.max(stageNo, ...states.filter((s) => s.step.stage < PAPERS && (s.done || s.boxesDone > 0)).map((s) => s.step.stage), 0)
  const rank = (s: KlStepState) => (s.step.closing ? 3 : s.step.stage >= PAPERS ? 2 : s.step.stage >= reached ? 1 : 4)
  const at = (s: KlStepState) => rank(s) * 100 + (rank(s) === 1 ? s.step.stage : 0)
  return states.filter((s) => !s.done && !s.step.optional).reduce<KlStepState | null>((best, s) => (!best || at(s) < at(best) ? s : best), null)
}

/** Progress for the header ship: steps done, total, last done, next open. */
export function klProgress(states: KlStepState[], stageNo = 0) {
  const done = states.filter((s) => s.done)
  const last = [...done].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')).at(-1) ?? null
  const next = nextOpen(states, stageNo)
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

export function useStepsFor(booking: Booking): KlLcStep[] {
  const on = useFeature('nv_icd_no_cfs'), noCfs = on && booking.direction === 'Import' && fpodDiffersFrom(booking.finalPlaceOfDischarge, booking.pod)
  const noJob = !needsJobOrder(booking.finalPlaceOfDischarge, booking.pod) // 28 Dec: a job order only for Nhava Sheva
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => klLifecycleSteps(booking.direction, booking.vesselLegs?.length ?? 1, noCfs, !!booking.crossTrade, noJob), [booking.direction, booking.vesselLegs?.length, noCfs, booking.crossTrade, noJob])
}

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
