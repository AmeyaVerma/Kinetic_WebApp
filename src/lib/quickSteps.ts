import { supabase } from './supabaseClient'
import { todayIso } from '../components/ops/format'
import { useUndo } from '../components/ui/UndoBar'
import { playDoReleased } from './scenes'

/**
 * The few things My work today and Delivery orders do on the spot, by the same database functions the booking page uses, so every rule and block holds.
 * Each answers '' when done, else the reason in words. A tick offers Undo for 10 seconds, as on the Lifecycle.
 */
async function tickStep(ff: string, codes: string[], done: string, onUndone?: () => void, on = todayIso(), note: string | null = null): Promise<string> {
  const st = await supabase.rpc('ff_steps_for', { p_ff: ff })
  if (st.error) return st.error.message
  const step = ((st.data as { id: string; code: string | null; active: boolean }[] | null) ?? []).find((s) => s.code && codes.includes(s.code))
  if (!step) return 'This booking has no such step. Open its Lifecycle.'
  const { error } = await supabase.rpc('tick_ff_step', { p_ff: ff, p_step: step.id, p_date: on, p_note: note })
  if (error) return error.message
  useUndo.getState().offer(done, async () => {
    const r = await supabase.rpc('undo_ff_tick', { p_ff: ff, p_step: step.id })
    if (!r.error) onUndone?.()
    return r.error ? r.error.message : null
  })
  return ''
}
export const markFiled = (ff: string, ref: string, onUndone?: () => void) => tickStep(ff, ['imp_odex_filing'], `${ref}: filed on Odex.`, onUndone)

/** Releases the DO when nothing stands against it. When something does, the reason comes back and an Admin goes on at the Lifecycle step. */
export async function releaseDo(ff: string, ref: string, onUndone?: () => void): Promise<string> {
  const { data, error } = await supabase.rpc('rks_do_release_block', { p_ff: ff })
  if (error) return error.message
  if (typeof data === 'string' && data) return `DO not released. ${data}`
  const why = await tickStep(ff, ['imp_do_release_cha'], `${ref}: DO released.`, onUndone)
  if (!why) playDoReleased()
  return why
}
/** The same tick on a date and, for an Admin passing the block, with the reason (Booking at a glance). The database refuses a block without one, and staff always. */
export const releaseDoOn = (ff: string, ref: string, on: string, note: string | null, onUndone?: () => void) => tickStep(ff, ['imp_do_release_cha'], `${ref}: DO released.`, onUndone, on, note)
export async function markLinePaid(ff: string, ref: string, onUndone?: () => void): Promise<string> {
  const { error } = await supabase.rpc('rks_line_paid_set', { p_ff: ff, p_on: todayIso(), p_off: false })
  if (error) return error.message
  useUndo.getState().offer(`${ref}: line is paid.`, async () => {
    const r = await supabase.rpc('rks_line_paid_set', { p_ff: ff, p_on: null, p_off: true })
    if (!r.error) onUndone?.()
    return r.error ? r.error.message : null
  })
  return ''
}
export async function clearLinePaid(ff: string): Promise<string> {
  const { error } = await supabase.rpc('rks_line_paid_set', { p_ff: ff, p_on: null, p_off: true })
  return error ? error.message : ''
}
export async function setFreeDays(ff: string, days: number): Promise<string> {
  const { data, error } = await supabase.from('ff_shipments').update({ free_days: days }).eq('id', ff).select('id')
  return error ? error.message : (data ?? []).length ? '' : 'Not saved: you cannot change this booking.'
}
export async function finishPass(id: string): Promise<string> {
  const { error } = await supabase.rpc('work_set_status', { p_id: id, p_status: 'Done' })
  if (!error) window.dispatchEvent(new Event('rks-notes-refresh'))
  return error ? error.message : ''
}
