import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { supabase } from './supabaseClient'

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

export interface LifecycleProgress {
  ready: boolean
  done: number
  total: number
  lastStep: string | null
  lastDate: string | null
  nextName: string | null
  /** the step a one-click tick would do */
  nextId: string | null
  nextClosing: boolean
  lastBy: string | null
}
const EMPTY: LifecycleProgress = { ready: false, done: 0, total: 0, lastStep: null, lastDate: null, nextName: null, nextId: null, nextClosing: false, lastBy: null }

interface StepRow { id: string; seq: number; name: string; active: boolean; is_closing?: boolean }
interface TickRow { step_id: string; step_name: string; direction: string; done_on: string; skipped: boolean; unticked_at: string | null; ticked_by_name?: string | null }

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
      const steps = ((st as StepRow[] | null) ?? []).filter((s) => s.active).sort((a, b) => a.seq - b.seq)
      const live = new Map(((tk as TickRow[] | null) ?? []).filter((t) => !t.unticked_at && t.direction === type).map((t) => [t.step_id, t]))
      const done = steps.filter((s) => live.has(s.id)).length
      const last = steps.map((s) => live.get(s.id)).filter((t): t is TickRow => !!t && !t.skipped).sort((a, b) => a.done_on.localeCompare(b.done_on)).pop()
      const next = steps.find((s) => !live.has(s.id))
      setP({ ready: true, done, total: steps.length, lastStep: last?.step_name ?? null, lastDate: last?.done_on ?? null, nextName: next?.name ?? null, nextId: next?.id ?? null, nextClosing: !!next?.is_closing, lastBy: last?.ticked_by_name ?? null })
    })()
    return () => { stale = true }
  }, [dbId, type, version])
  return p
}
