import { useCallback, useEffect, useState } from 'react'
import { Lock, Unlock } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'

/**
 * Admin only: a closed booking is locked once its period is closed (month close). An Admin can unlock that one booking with a reason, work on it, and lock it again.
 * The server decides (unlock_booking and relock_booking refuse anyone else, and both are audited); this strip only asks for the reason.
 */
export function BookingUnlock({ shipmentDbId, closed }: { shipmentDbId?: string; closed: boolean }) {
  const isAdmin = String(useCurrentUser()?.role) === 'admin'
  const refreshFfShipment = useDataStore((s) => s.refreshFfShipment)
  const [unlock, setUnlock] = useState<{ at: string | null; by: string | null; reason: string | null } | null>(null)
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    if (!shipmentDbId) return
    const { data } = await supabase.from('ff_shipments').select('period_unlocked_at, period_unlocked_by, period_unlock_reason').eq('id', shipmentDbId).maybeSingle()
    const d = data as { period_unlocked_at: string | null; period_unlocked_by: string | null; period_unlock_reason: string | null } | null
    setUnlock(d ? { at: d.period_unlocked_at, by: d.period_unlocked_by, reason: d.period_unlock_reason } : null)
  }, [shipmentDbId])
  useEffect(() => { void load() }, [load])
  if (!isAdmin || !closed || !shipmentDbId) return null

  const run = async (fn: 'unlock_booking' | 'relock_booking') => {
    setMsg('')
    const { error } = fn === 'unlock_booking' ? await supabase.rpc(fn, { p_id: shipmentDbId, p_reason: reason }) : await supabase.rpc(fn, { p_id: shipmentDbId })
    if (error) return setMsg(error.message)
    setAsking(false); setReason(''); await load(); await refreshFfShipment(shipmentDbId)
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-btn border border-line bg-surface-2 px-3 py-2 text-xs" data-testid="booking-unlock">
      {unlock?.at ? (
        <>
          <Unlock size={13} className="text-wa" />
          <span className="text-heading">Unlocked by {unlock.by ?? 'an Admin'}: {unlock.reason}</span>
          <Button size="sm" variant="secondary" onClick={() => void run('relock_booking')}><Lock size={12} /> Lock again</Button>
        </>
      ) : asking ? (
        <>
          <TextInput className="min-w-[14rem] flex-1" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void run('unlock_booking')}>Confirm unlock</Button>
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
        </>
      ) : (
        <>
          <Lock size={13} className="text-muted" />
          <span className="text-muted">This booking is closed.</span>
          <Button size="sm" variant="secondary" onClick={() => setAsking(true)}><Unlock size={12} /> Unlock</Button>
        </>
      )}
      {msg && <span className="text-red-600">{msg}</span>}
    </div>
  )
}
