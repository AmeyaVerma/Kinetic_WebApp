import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { supabase } from './supabaseClient'
import { ownSteps } from '../components/rks-booking/lifecycleSpec'
import { stepProgress, stepCount } from './stepProgress'

/**
 * One count for the lifecycle ship. The job-file header and the Lifecycle tab both read it here, so they always agree.
 * Handled steps = active steps with a live tick, ticked or skipped. Call bumpLifecycle(dbId) right after a save (tick, skip, untick, undo)
 * and both places re-read and the ship sails, with no remount.
 */
interface BumpState { version: Record<string, number>; bump: (id: string) => void }
const useBumpStore = create<BumpState>((set) => ({
  version: {},
  bump: (id) => set((s) => ({ version: { ...s.version, [id]: (s.version[id] ?? 0) + 1 } })),
}))
export const bumpLifecycle = (dbId: string) => useBumpStore.getState().bump(dbId)
/** T3: a number that changes after every save on this booking's lifecycle, so other readers re-read too. */
export const useLifecycleVersion = (dbId: string | undefined) => useBumpStore((s) => (dbId ? s.version[dbId] ?? 0 : 0))

export interface LifecycleProgress {
  ready: boolean
  done: number
  /** F3: required steps of this booking's lifecycle, Not applicable ones left out. The one total shown everywhere. */
  total: number
  /** F3: optional steps, shown as "(+3 optional)", never in the total */
  optional: number
  lastStep: string | null
  lastDate: string | null
  nextName: string | null
  /** the step a one-click tick would do */
  nextId: string | null
  nextClosing: boolean
  lastBy: string | null
}
const EMPTY: LifecycleProgress = { ready: false, done: 0, total: 0, optional: 0, lastStep: null, lastDate: null, nextName: null, nextId: null, nextClosing: false, lastBy: null }

interface StepRow { id: string; seq: number; name: string; active: boolean; is_closing?: boolean; optional?: boolean; code?: string | null; direction?: string }
interface TickRow { step_id: string; step_name: string; direction: string; done_on: string; skipped: boolean; unticked_at: string | null; ticked_by_name?: string | null }

/** F3: the one step count. Required steps only (optional ones are listed apart), a step marked Not applicable is out of the total, done = ticked and not skipped. */
export function countSteps(steps: { id: string; seq?: number; name?: string; optional?: boolean }[], live: Map<string, { skipped: boolean }>): { done: number; total: number; optional: number } {
  const p = stepProgress(steps.map((s, i) => ({ id: s.id, seq: s.seq ?? i, name: s.name ?? '', optional: s.optional })), live)
  return { done: p.done, total: p.total, optional: p.optional }
}
/** "Step 3 of 24 (+3 optional)" */
export const stepCountText = (done: number, total: number, optional: number): string => `${stepCount(done, total)}${optional ? ` (+${optional} optional)` : ''}`

export function useLifecycleProgress(dbId: string | undefined, type: string | null | undefined): LifecycleProgress {
  const version = useBumpStore((s) => (dbId ? s.version[dbId] ?? 0 : 0))
  const [p, setP] = useState<LifecycleProgress>(EMPTY)
  useEffect(() => {
    if (!dbId || !type) { setP(EMPTY); return }
    let stale = false
    void (async () => {
      const [{ data: st }, { data: tk }] = await Promise.all([
        supabase.rpc('ff_steps_for', { p_ff: dbId }),
        supabase.from('ff_lifecycle_ticks').select('step_id, step_name, direction, done_on, skipped, unticked_at, ticked_by_name').eq('ff_shipment_id', dbId),
      ])
      if (stale) return
      // T3: this booking's own list (an import never carries the stuffing or SI steps)
      const steps = ownSteps(((st as StepRow[] | null) ?? []).filter((s) => s.active), type)
      const live = new Map(((tk as TickRow[] | null) ?? []).filter((t) => !t.unticked_at && t.direction === type).map((t) => [t.step_id, t]))
      // 59: the shared helper gives the count and the next action, the same as the header, the lists and the Tracker
      const c = stepProgress(steps, live)
      const last = steps.map((s) => live.get(s.id)).filter((t): t is TickRow => !!t && !t.skipped).sort((a, b) => a.done_on.localeCompare(b.done_on)).pop()
      const next = c.next
      setP({ ready: true, done: c.done, total: c.total, optional: c.optional, lastStep: last ? steps.find((s) => s.id === last.step_id)?.name ?? last.step_name : null, lastDate: last?.done_on ?? null, nextName: c.nextName, nextId: next?.id ?? null, nextClosing: !!next?.is_closing, lastBy: last?.ticked_by_name ?? null })
    })()
    return () => { stale = true }
  }, [dbId, type, version])
  return p
}
