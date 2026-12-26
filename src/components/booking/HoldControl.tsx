import { useCallback, useEffect, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { useDataStore } from '../../store/useDataStore'
import { useBookingEdit } from './BookingEditContext'
import { HOLD_REASONS } from '../../lib/holdReasons'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'

/**
 * K6: an NVOCC booking is never cancelled, voided or deleted. It is put on hold with a reason. Anyone with edit rights can hold;
 * only an Admin resumes it, everyone else sends a resume request that waits on the Approvals page. The database enforces all of this.
 * 1020 (Ameya, 15 Dec): on Kinetic anyone who can edit NVOCC bookings resumes at once, no request. A booking held by the credit
 * check still waits for an Admin; the server says so if they try.
 */
export function HoldControl({ dbId, onHold, isAdmin }: { dbId: string | undefined; onHold: boolean; isAdmin: boolean }) {
  const h = useNvoccHold({ dbId, onHold, isAdmin })
  if (!dbId) return null
  return (
    <div className="space-y-2">
      {h.banner ?? h.form ?? <Button size="sm" variant="ghost" onClick={h.startHold}><Pause size={13} /> Hold booking</Button>}
      {h.message}
    </div>
  )
}

/**
 * K-F25: Hold and Resume as menu actions (RKS keeps them in More). `startHold` opens the reason box (`form`); `resume`
 * resumes or sends the resume request; `banner` is the on-hold line with its reason; `message` the last answer.
 */
export function useNvoccHold({ dbId, onHold, isAdmin }: { dbId: string | undefined; onHold: boolean; isAdmin: boolean }) {
  const fetchBookings = useDataStore((s) => s.fetchBookings)
  const { canEdit } = useBookingEdit()
  const canResume = isAdmin || canEdit
  const [reason, setReason] = useState('')
  // Rule 12: at Kinetic the reason is picked from the list the customer sees in their words; the note after the colon stays with us
  const rules = useFeature('portal_rules'), kind = useCompanyKind()
  const picks = rules && kind === 'kinetic'
  const [pick, setPick] = useState('')
  const said = picks ? pick && [pick, reason.trim()].filter(Boolean).join(': ') : reason
  const [open, setOpen] = useState(false)
  const [heldFor, setHeldFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const loadReason = useCallback(async () => {
    if (!dbId || !onHold) { setHeldFor(null); return }
    const { data } = await supabase.from('bookings').select('hold_reason').eq('id', dbId).maybeSingle()
    setHeldFor((data as { hold_reason: string | null } | null)?.hold_reason ?? null)
  }, [dbId, onHold])
  useEffect(() => { void loadReason() }, [loadReason])

  const run = async (fn: 'nvocc_set_hold' | 'nvocc_resume' | 'nvocc_request_resume', args: Record<string, unknown>, done: string) => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.rpc(fn, args)
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: done }); setOpen(false); setReason(''); setPick('')
    await fetchBookings()
  }

  const banner = onHold ? (
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-accent-orange/40 bg-accent-orange/5 px-3 py-2 text-sm">
      <span><strong>On hold.</strong> {heldFor ?? ''}</span>
      {canResume
        ? <Button size="sm" disabled={busy} onClick={() => void run('nvocc_resume', { p_id: dbId, }, 'Booking resumed.')}><Play size={13} /> Resume</Button>
        : <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('nvocc_request_resume', { p_id: dbId, p_note: null }, 'Resume request sent to an Admin.')}>Request resume</Button>}
    </div>
  ) : null
  const form = !onHold && open ? (
    <div className="flex flex-wrap items-center gap-2">
      {picks && (
        <select autoFocus className="h-9 rounded-btn border border-line bg-surface px-3 text-sm" aria-label="Reason for the hold" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Pick the reason</option>
          {HOLD_REASONS.map((r) => <option key={r}>{r}</option>)}
        </select>
      )}
      <input autoFocus={!picks} className="h-9 w-72 rounded-btn border border-line bg-surface px-3 text-sm" placeholder={picks ? 'Note for us, the customer does not see it' : 'Reason (required)'} aria-label={picks ? 'Note for us' : 'Reason for the hold'} value={reason}
        onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setReason('') } }} />
      <Button size="sm" disabled={busy || !said.trim()} onClick={() => void run('nvocc_set_hold', { p_id: dbId, p_reason: said }, 'Booking put on hold.')}>Put on hold</Button>
      <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setReason('') }}>Cancel</Button>
    </div>
  ) : null
  const message = msg ? <p className={`text-xs ${msg.ok ? 'text-ok' : 'text-red-600'}`}>{msg.text}</p> : null
  return {
    banner, form, message, canResume, heldFor,
    startHold: () => { setMsg(null); setOpen(true) },
    resume: () => void run(canResume ? 'nvocc_resume' : 'nvocc_request_resume', canResume ? { p_id: dbId } : { p_id: dbId, p_note: null }, canResume ? 'Booking resumed.' : 'Resume request sent to an Admin.'),
  }
}
