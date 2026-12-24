import { supabase } from './supabaseClient'

/**
 * A booking's lifecycle steps and its live ticks, asked for once. The header, the ship, the arrival ticks and the roll-over each need them the moment a
 * booking opens, and each asked the database for the same two lists (F202). While one reading is on its way the others share it; nothing is kept after it
 * has answered, and a reading made after a save (a higher `version`, lib/lifecycleProgress.ts) never joins one from before it.
 */
export interface SharedTick { step_id: string; step_name: string; direction: string; done_on: string; skipped: boolean; unticked_at: string | null; ticked_by_name: string | null }
export interface StepsAndTicks { steps: unknown[]; ticks: SharedTick[]; error: string | null }

export function shareWhileRunning<T>() {
  const running = new Map<string, Promise<T>>()
  return (key: string, read: () => Promise<T>): Promise<T> => {
    const had = running.get(key)
    if (had) return had
    const p = read().finally(() => { if (running.get(key) === p) running.delete(key) })
    running.set(key, p)
    return p
  }
}
const share = shareWhileRunning<StepsAndTicks>()

export const readStepsAndTicks = (ff: string, version: number): Promise<StepsAndTicks> => share(`${ff}|${version}`, async () => {
  const [st, tk] = await Promise.all([
    supabase.rpc('ff_steps_for', { p_ff: ff }),
    supabase.from('ff_lifecycle_ticks').select('step_id, step_name, direction, done_on, skipped, unticked_at, ticked_by_name').eq('ff_shipment_id', ff).is('unticked_at', null),
  ])
  return { steps: (st.data as unknown[] | null) ?? [], ticks: (tk.data as SharedTick[] | null) ?? [], error: st.error?.message ?? tk.error?.message ?? null }
})
