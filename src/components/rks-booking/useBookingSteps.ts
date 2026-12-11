import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useLifecycleVersion } from '../../lib/lifecycleProgress'
import type { FfShipment } from '../../lib/types'
import { ownSteps, stepRole, cleanStepName, type LcRole, type StepLike } from './lifecycleSpec'
import { todayIst } from './ui'

export interface BkStep extends StepLike { direction: string; container_field?: string | null; doc_slots?: string[] | null }
export interface BkTick { step_id: string; step_name: string; direction: string; done_on: string; skipped: boolean; unticked_at: string | null; ticked_by_name: string | null }

export const STAGES = ['Booked', 'Sailed', 'On water', 'Arrived', 'Delivered'] as const

/** Which stage a ticked step puts the booking in (1 Sailed, 2 On water, 3 Arrived, 4 Delivered). */
const STAGE_OF: Record<string, number> = {
  imp_on_board: 1, imp_pol_eta: 2, imp_job_order: 2, imp_odex: 2, imp_arrival_notice: 2, imp_do_received: 2,
  imp_discharged: 3, imp_do_release_cha: 3, imp_port_in: 3, imp_port_out: 3, imp_cfs_in: 3, imp_cfs_out: 4, imp_empty_drop: 4, imp_close: 4,
  exp_sailed: 1, exp_bl_released: 2, exp_pre_alert: 2, exp_close: 4,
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
}

/** The booking's own lifecycle list and ticks, read once and again after every save (same reads as the Lifecycle tab). */
export function useBookingSteps(f: FfShipment): BookingSteps {
  const version = useLifecycleVersion(f.dbId)
  const [state, setState] = useState<BookingSteps>({ ready: false, steps: [], live: new Map(), next: null, nextRole: null, nextName: null, done: 0, total: 0, stage: 0, lastOn: null, nextPlanned: null })
  const type = f.bookingType ?? null
  useEffect(() => {
    if (!f.dbId || !type) { setState((s) => ({ ...s, ready: true, steps: [], next: null })); return }
    let live = true
    void (async () => {
      const [{ data: st }, { data: tk }] = await Promise.all([
        supabase.rpc('ff_steps_for', { p_ff: f.dbId }),
        supabase.from('ff_lifecycle_ticks').select('step_id, step_name, direction, done_on, skipped, unticked_at, ticked_by_name').eq('ff_shipment_id', f.dbId).is('unticked_at', null),
      ])
      if (!live) return
      const steps = ownSteps(((st as BkStep[] | null) ?? []).filter((s) => s.active !== false), type)
      const ticks = new Map(((tk as BkTick[] | null) ?? []).filter((t) => t.direction === type).map((t) => [t.step_id, t]))
      const required = steps.filter((s) => !s.optional)
      const next = required.find((s) => !ticks.has(s.id)) ?? null
      let stage = 0
      for (const s of steps) if (ticks.has(s.id) && !ticks.get(s.id)!.skipped && s.code) stage = Math.max(stage, STAGE_OF[s.code] ?? 0)
      // An export has no arrival step: once sailed, the ETA at POD passing means Arrived.
      const eta = f.podEta ? f.podEta.slice(0, 10) : null
      if (type === 'Export' && stage >= 1 && stage < 3 && eta && eta <= todayIst()) stage = 3
      if (f.lcClosed) stage = 4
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
        ready: true, steps, live: ticks, next, nextRole: next ? stepRole(next) : null, nextName: next ? cleanStepName(next.name) : null,
        done: required.filter((s) => ticks.has(s.id) && !ticks.get(s.id)!.skipped).length,
        total: required.filter((s) => !ticks.get(s.id)?.skipped).length,
        stage, lastOn, nextPlanned,
      })
    })()
    return () => { live = false }
  }, [f.dbId, type, f.lcDone, f.lcTotal, f.lcClosed, f.podEta, version])
  return state
}
