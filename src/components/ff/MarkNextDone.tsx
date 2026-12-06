import { useState } from 'react'
import { Check } from 'lucide-react'
import { Button } from '../ui/Button'
import { toast } from '../ui/Toast'
import { useUndo } from '../ui/UndoBar'
import { supabase } from '../../lib/supabaseClient'
import { bumpLifecycle, useLifecycleProgress } from '../../lib/lifecycleProgress'
import { useDataStore } from '../../store/useDataStore'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import type { FfShipment } from '../../lib/types'

const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** "Mark next step done": ticks the next lifecycle step with today's date, through the same database function as the Lifecycle tab. */
export function MarkNextDone({ shipment }: { shipment: FfShipment }) {
  const p = useLifecycleProgress(shipment.dbId, shipment.bookingType)
  const fetchFfShipments = useDataStore((s) => s.fetchFfShipments)
  const asRole = useAuthStore((s) => s.viewAsRole)
  const me = useCurrentUser()
  const role = String(asRole ?? me?.role ?? '')
  const [busy, setBusy] = useState(false)
  if (!['admin', 'ops', 'documentation'].includes(role)) return null
  if (shipment.workflowStatus === 'Cancelled' || !p.ready || !p.nextId || !shipment.dbId) return null

  const go = async () => {
    setBusy(true)
    const id = p.nextId as string, name = p.nextName ?? 'Step', closing = p.nextClosing
    const { error } = await supabase.rpc('tick_ff_step', { p_ff: shipment.dbId, p_step: id, p_date: todayIst(), p_note: null })
    setBusy(false)
    if (error) { toast(error.message); return }
    bumpLifecycle(shipment.dbId as string)
    await fetchFfShipments()
    toast(`${name} done`)
    if (!closing) {
      useUndo.getState().offer(`${name} ticked.`, async () => {
        const r = await supabase.rpc('undo_ff_tick', { p_ff: shipment.dbId, p_step: id })
        if (!r.error) { bumpLifecycle(shipment.dbId as string); await fetchFfShipments() }
        return r.error ? r.error.message : null
      })
    }
  }
  return <Button size="sm" disabled={busy} onClick={() => void go()} title={p.nextName ? `Ticks "${p.nextName}" with today's date` : undefined}><Check size={14} /> {busy ? 'Saving…' : 'Mark next step done'}</Button>
}
