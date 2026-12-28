import { useState } from 'react'
import { useAccess } from '../../lib/access'
import { Check } from 'lucide-react'
import { Button } from '../ui/Button'
import { toast } from '../ui/Toast'
import { useUndo } from '../ui/UndoBar'
import { supabase } from '../../lib/supabaseClient'
import { bumpLifecycle, useLifecycleProgress } from '../../lib/lifecycleProgress'
import { useDataStore } from '../../store/useDataStore'
import type { FfShipment } from '../../lib/types'

const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** "Mark next step done": ticks the next lifecycle step with today's date, through the same database function as the Lifecycle tab. */
export function MarkNextDone({ shipment }: { shipment: FfShipment }) {
  const p = useLifecycleProgress(shipment.dbId, shipment.bookingType)
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const access = useAccess()
  const [busy, setBusy] = useState(false)
  if (!access.can('rb.lifecycle.use')) return null
  if (shipment.workflowStatus === 'Cancelled' || shipment.closedAt || !p.ready || !p.nextId || !shipment.dbId) return null

  const go = async () => {
    setBusy(true)
    const id = p.nextId as string, name = p.nextName ?? 'Step', closing = p.nextClosing
    // bug 34: a date already saved on the step wins over today's date
    let on = todayIst()
    const { data: st } = await supabase.from('lifecycle_steps').select('code').eq('id', id).maybeSingle()
    if (st?.code) {
      const { data: sd } = await supabase.from('ff_step_dates').select('step_date').eq('ff_shipment_id', shipment.dbId).eq('step_code', st.code).maybeSingle()
      if (sd?.step_date) on = sd.step_date as string
    }
    const { error } = await supabase.rpc('tick_ff_step', { p_ff: shipment.dbId, p_step: id, p_date: on, p_note: null })
    setBusy(false)
    if (error) { toast(error.message); return }
    bumpLifecycle(shipment.dbId as string)
    await refreshFfShipment(shipment.dbId)
    toast(`${name} done`)
    if (!closing) {
      useUndo.getState().offer(`${name} ticked.`, async () => {
        const r = await supabase.rpc('undo_ff_tick', { p_ff: shipment.dbId, p_step: id })
        if (!r.error) { bumpLifecycle(shipment.dbId as string); await refreshFfShipment(shipment.dbId) }
        return r.error ? r.error.message : null
      })
    }
  }
  return <Button size="sm" disabled={busy} onClick={() => void go()} title={p.nextName ? `Ticks "${p.nextName}" with the date saved on the step, else today` : undefined}><Check size={14} /> {busy ? 'Saving…' : 'Mark next step done'}</Button>
}
