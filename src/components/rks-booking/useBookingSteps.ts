import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { readStepsAndTicks } from '../../lib/bookingSteps'
import { useLifecycleVersion } from '../../lib/lifecycleProgress'
import type { FfShipment } from '../../lib/types'
import { ownSteps, stepRole, type LcRole, type StepLike } from './lifecycleSpec'
import { closeAsTick, stepProgress } from '../../lib/stepProgress'
import { todayIst } from './ui'
import { onBoard } from '../../lib/onBoard'

export interface BkStep extends StepLike { direction: string; container_field?: string | null; doc_slots?: string[] | null }
export interface BkTick { step_id: string; step_name: string; direction: string; done_on: string; skipped: boolean; unticked_at: string | null; ticked_by_name: string | null }

export const STAGES = ['Booked', 'Sailed', 'On board', 'Arrived', 'Delivered'] as const

/** Which stage a ticked step puts the booking in (1 Sailed, 2 On board, 3 Arrived, 4 Delivered). */
const STAGE_OF: Record<string, number> = {
  imp_on_board: 1, imp_pol_eta: 2, imp_job_order: 2, imp_odex_filing: 2, imp_odex: 2, imp_arrival_notice: 2, imp_do_received: 2,
  imp_discharged: 3, imp_fpod_arrived: 3, imp_do_release_cha: 3, imp_port_in: 3, imp_port_out: 3, imp_cfs_in: 3, imp_cfs_out: 4, imp_empty_drop: 4, imp_close: 4,
  exp_sailed: 1, exp_bl_released: 2, exp_cust_bl_released: 2, exp_pre_alert: 2, exp_close: 4,
}

export interface BookingSteps {
  ready: boolean
  steps: BkStep[]
  live: Map<string, BkTick>
  next: BkStep | null
  nextRole: LcRole | null
  nextName: string | null
  done: number
  total: number
  stage: number
  lastOn: string | null
  /** The next open step's own date: its planned date, or the earliest container date for a container step. */
  nextPlanned: string | null
  /** M6 40/53/152: the database's own stage (rks_booking_stage, migration 0800), when it is applied; null before. */
  engine: BookingEngine | null
}

/** One row of rks_booking_stage (0800): the stage the lists, Tracker and DSR also show. */
export interface BookingEngine {
  stageNo: number
  status: string
  chip: string
  chipLabel: string
  onWater: boolean
  byDate: boolean
  etd: string | null
  eta: string | null
  etdPassedNotSailed: boolean
  etaPassedNotArrived: boolean
}

/** M6: read the database stage of one booking. Returns null when 0800 is not applied yet (the caller keeps its own rule). */
export async function readBookingEngine(id: string): Promise<BookingEngine | null> {
  const { data, error } = await supabase.rpc('rks_booking_stage', { p_id: id })
  if (error) return null
  const r = ((Array.isArray(data) ? data[0] : data) ?? null) as Record<string, unknown> | null
  if (!r || r.stage_no == null) return null
  return {
    stageNo: Number(r.stage_no) || 0, status: onBoard(String(r.status ?? '')), chip: String(r.chip ?? ''), chipLabel: onBoard(String(r.chip_label ?? '')),
    onWater: !!r.on_water, byDate: !!r.by_date, etd: (r.etd ?? null) as string | null, eta: (r.eta ?? null) as string | null,
    etdPassedNotSailed: !!r.etd_passed_not_sailed, etaPassedNotArrived: !!r.eta_passed_not_arrived,
  }
}

/** The booking's own lifecycle list and ticks, read once and again after every save (same reads as the Lifecycle tab). */
export function useBookingSteps(f: FfShipment): BookingSteps {
  const version = useLifecycleVersion(f.dbId)
  const [state, setState] = useState<BookingSteps>({ ready: false, steps: [], live: new Map(), next: null, nextRole: null, nextName: null, done: 0, total: 0, stage: 0, lastOn: null, nextPlanned: null, engine: null })
  const type = f.bookingType ?? null
  useEffect(() => {
    if (!f.dbId || !type) { setState((s) => ({ ...s, ready: true, steps: [], next: null })); return }
    let live = true
    void (async () => {
      const [{ steps: st, ticks: tk }, engine] = await Promise.all([
        readStepsAndTicks(f.dbId!, version),
        readBookingEngine(f.dbId!),
      ])
      if (!live) return
      const steps = ownSteps((st as BkStep[]).filter((s) => s.active !== false), type)
      const ticks = new Map((tk as BkTick[]).filter((t) => t.direction === type).map((t) => [t.step_id, t]))
      closeAsTick(steps, ticks, f.closedAt, (s, on) => ({ step_id: s.id, step_name: s.name, direction: type, done_on: on, skipped: false, unticked_at: null, ticked_by_name: f.closedBy ?? null }))
      // 59: count and next action from the shared helper, so the header, the lists and the Tracker agree
      const prog = stepProgress(steps, ticks)
      const next = prog.next
      let stage = 0
      for (const s of steps) if (ticks.has(s.id) && !ticks.get(s.id)!.skipped && s.code) stage = Math.max(stage, STAGE_OF[s.code] ?? 0)
      // An export has no arrival step: once sailed, the ETA at POD passing means Arrived.
      const eta = f.podEta ? f.podEta.slice(0, 10) : null
      if (type === 'Export' && stage >= 1 && stage < 3 && eta && eta <= todayIst()) stage = 3
      if (f.lcClosed) stage = 4
      // M6 40/53/152: once 0800 is applied the database stage wins, so this page, the lists, the Tracker and the DSR agree.
      if (engine) stage = engine.stageNo
      const lastOn = [...ticks.values()].map((t) => t.done_on).sort().pop() ?? null
      let nextPlanned: string | null = null
      if (next?.container_field) {
        const { data: cs } = await supabase.from('ff_containers').select(next.container_field).eq('ff_shipment_id', f.dbId)
        const ds = ((cs as unknown as Record<string, string | null>[] | null) ?? []).map((c) => c[next.container_field!]).filter(Boolean).sort() as string[]
        nextPlanned = ds[0] ?? null
      } else if (next?.code) {
        const { data: sd } = await supabase.from('ff_step_dates').select('step_date').eq('ff_shipment_id', f.dbId).eq('step_code', next.code).maybeSingle()
        nextPlanned = (sd as { step_date: string | null } | null)?.step_date ?? null
      }
      if (!live) return
      setState({
        ready: true, steps, live: ticks, next, nextRole: next ? stepRole(next) : null, nextName: prog.nextName,
        done: prog.done, total: prog.total,
        stage, lastOn, nextPlanned, engine,
      })
    })()
    return () => { live = false }
  }, [f.dbId, type, f.lcDone, f.lcTotal, f.lcClosed, f.closedAt, f.podEta, version])
  return state
}
