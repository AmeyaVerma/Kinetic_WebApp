import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import { useDataStore } from '../../store/useDataStore'
import type { Booking } from '../../lib/types'
import { useBookingEdit } from './BookingEditContext'
import { useRollovers, useRollVersion } from '../kinetic/KlRollover'

interface RollRow { id: string; reason: string; old_etd: string | null; new_etd: string | null; old_eta: string | null; new_eta: string | null; rolled_by: string; rolled_at: string }

/**
 * K9: rolled cargo. A roll shifts ETD and ETA with a reason and keeps the history.
 * On Kinetic there is one way to roll (Roll-overs, SQL 1710): "Record a roll" opens that form, and what was written here before is listed in that card.
 */
export function RollCargoPanel({ booking, canRoll }: { booking: Booking; canRoll: boolean }) {
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const rolls = useRollovers(booking.dbId), oneWay = !!rolls && !rolls.missing, askForm = useRollVersion((s) => s.setAsk)
  const [rows, setRows] = useState<RollRow[]>([])
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [etd, setEtd] = useState('')
  const [eta, setEta] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!booking.dbId) { setRows([]); return } // bug 18: keyed on the row id, not the booking number
    const { data } = await supabase.from('booking_rolls').select('*').eq('booking_id', booking.dbId).order('rolled_at', { ascending: false })
    setRows((data ?? []) as RollRow[])
  }, [booking.dbId])
  useEffect(() => { void load() }, [load])

  const roll = async () => {
    if (!booking.dbId) { setMsg('Save the booking first.'); return }
    setMsg(null)
    const { error } = await supabase.rpc('nvocc_roll_cargo', { p_booking: booking.dbId, p_reason: reason, p_new_etd: etd ? new Date(etd).toISOString() : null, p_new_eta: eta ? new Date(eta).toISOString() : null })
    if (error) { setMsg(error.message); return }
    setOpen(false); setReason(''); setEtd(''); setEta('')
    await Promise.all([load(), fetchBookings()])
  }

  const { canEdit } = useBookingEdit()
  if (rolls === null && booking.dbId) return null
  if (oneWay) {
    return !canRoll || !canEdit || booking.cancelled ? null : (
      <div className="flex items-center gap-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Rolled cargo</p>
        <Button size="sm" variant="ghost" onClick={() => askForm(booking.dbId!)}>Record a roll</Button>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Rolled cargo{rows.length > 0 ? ` (${rows.length})` : ''}</p>
        {canRoll && !open && <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Record a roll</Button>}
      </div>
      {open && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-[11px] text-muted">New ETD<input type="datetime-local" className="mt-0.5 block h-9 rounded-btn border border-line bg-surface px-2 text-sm" value={etd} onChange={(e) => setEtd(e.target.value)} /></label>
          <label className="text-[11px] text-muted">New ETA<input type="datetime-local" className="mt-0.5 block h-9 rounded-btn border border-line bg-surface px-2 text-sm" value={eta} onChange={(e) => setEta(e.target.value)} /></label>
          <input className="h-9 w-64 rounded-btn border border-line bg-surface px-3 text-sm" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button size="sm" disabled={!reason.trim() || (!etd && !eta)} onClick={() => void roll()}>Save roll</Button>
          <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
        </div>
      )}
      {msg && <p className="text-xs text-red-600">{msg}</p>}
      {rows.map((r) => (
        <p key={r.id} className="text-xs text-body">
          {fmtDateTime(r.rolled_at)} · {r.rolled_by} · ETD {fmtDateTime(r.old_etd) || '-'} → {fmtDateTime(r.new_etd) || '-'} · ETA {fmtDateTime(r.old_eta) || '-'} → {fmtDateTime(r.new_eta) || '-'} · {r.reason}
        </p>
      ))}
    </div>
  )
}
