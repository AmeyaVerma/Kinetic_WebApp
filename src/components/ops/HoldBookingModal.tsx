import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { fmtDay, todayIso } from './format'

/**
 * 33 Hold (T2). Reason (required), a note for the team, an optional "hold until" date, then Put on hold.
 * No delete or cancel here. An Admin holds at once; anyone else sends the existing hold approval. The team is told (migration 0613).
 * Until 0613 is applied it falls back to the existing calls (set_ff_flag for an Admin, request_booking_hold for staff), with the note
 * and the date written into the reason.
 */

export const HOLD_REASONS = ['Customer asked', 'Documents missing', 'Payment pending', 'Line or vessel issue', 'Customs issue', 'Other']

const missingFn = (e: { code?: string; message?: string } | null) => !!e && (e.code === 'PGRST202' || /could not find the function/i.test(e.message ?? ''))

export function HoldBookingModal({ open, booking, onClose, onDone }: {
  open: boolean
  booking: { id: string; ref: string } | null
  onClose: () => void
  /** called with "held" or "requested" */
  onDone: (result: 'held' | 'requested', message: string) => void
}) {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const isAdmin = String(viewAs ?? user?.role ?? '') === 'admin'
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const [note, setNote] = useState('')
  const [until, setUntil] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (open) { setReason(''); setOther(''); setNote(''); setUntil(''); setErr('') } }, [open])

  const why = reason === 'Other' ? other.trim() : reason
  const past = !!until && until < todayIso()
  const ready = !!why && !past && !busy

  const submit = async () => {
    if (!booking || !ready) return
    setBusy(true); setErr('')
    let res = await supabase.rpc('rks_hold_booking', { p_id: booking.id, p_reason: why, p_note: note.trim() || null, p_until: until || null })
    let result: 'held' | 'requested' = res.data === 'held' ? 'held' : 'requested'
    let told = true
    if (missingFn(res.error)) {
      // before 0613: the existing calls, with the note and date kept in the reason
      told = false
      const text = `${why}${note.trim() ? `: ${note.trim()}` : ''}${until ? ` (until ${fmtDay(until)})` : ''}`
      res = isAdmin
        ? await supabase.rpc('set_ff_flag', { p_id: booking.id, p_flag: 'hold', p_reason: text })
        : await supabase.rpc('request_booking_hold', { p_id: booking.id, p_reason: text })
      result = isAdmin ? 'held' : 'requested'
    }
    setBusy(false)
    if (res.error) { setErr(res.error.message); return }
    const msg = result === 'held'
      ? `${booking.ref} is on hold.${told ? ' The team has been told.' : ''}`
      : `Hold request for ${booking.ref} sent to an Admin.${told ? ' The team has been told.' : ''}`
    onDone(result, msg)
  }

  return (
    <Modal open={open} onClose={onClose} title={booking ? `Hold ${booking.ref}` : 'Hold booking'}
      subtitle={isAdmin ? 'The booking stops until it is resumed.' : 'An Admin approves the hold before it applies.'}
      footer={<>
        <button type="button" className="ops-btn" onClick={onClose}>Back</button>
        <button type="button" className="ops-btn ops-btn-primary" disabled={!ready} onClick={() => void submit()}>{busy ? 'Saving…' : isAdmin ? 'Put on hold' : 'Send for approval'}</button>
      </>}>
      <div className="ops space-y-3">
        <label className="ops-cap block">Reason*
          <select className="ops-input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} aria-required="true">
            <option value="">Choose a reason</option>
            {HOLD_REASONS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select></label>
        {reason === 'Other' && (
          <label className="ops-cap block">The reason*
            <input className="ops-input mt-1 w-full" value={other} onChange={(e) => setOther(e.target.value)} maxLength={120} /></label>
        )}
        <label className="ops-cap block">Note for the team
          <textarea className="ops-input mt-1 w-full" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
        <label className="ops-cap block">Hold until (optional)
          <DateInput value={until} onChange={setUntil} className="mt-1 w-full" aria-label="Hold until" /></label>
        {past && <p className="ops-err">That date has passed.</p>}
        {err && <p className="ops-err">{err}</p>}
      </div>
    </Modal>
  )
}
