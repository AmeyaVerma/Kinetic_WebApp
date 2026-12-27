import { useCallback, useEffect, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { useDataStore } from '../../store/useDataStore'
import { useBookingEdit } from './BookingEditContext'
import { useFeature } from '../../lib/features'
import { HOLD_REASONS, retiredMark } from '../../lib/holdReasons'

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
  const refreshBooking = useDataStore((s) => s.refreshBooking)
  const { canEdit } = useBookingEdit()
  // C11: the pick list of reasons; a booking the customer cancelled is taken off hold by an Admin only (SQL 3696)
  const picks = useFeature('hold_reasons')
  // Rule 12: with the portal on, the customer reads the reason in their own words, never the note
  const portal = useFeature('portal_rules')
  const [reason, setReason] = useState('')
  const [open, setOpen] = useState(false)
  const [heldFor, setHeldFor] = useState<string | null>(null)
  const canResume = isAdmin || (canEdit && !(picks && retiredMark(heldFor)))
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
    setMsg({ ok: true, text: done }); setOpen(false); setReason('')
    await refreshBooking(dbId)
  }

  const [note, setNote] = useState(''), [also, setAlso] = useState({ boxes: false, cro: false, bl: false })
  const gone = reason === 'Cancelled by customer'
  const holdIt = async () => {
    setBusy(true); setMsg(null)
    const { data, error } = await supabase.rpc('kl_hold_booking', { p_booking: dbId, p_reason: reason, p_note: note.trim() || null, p_boxes: gone && also.boxes, p_cro: gone && also.cro, p_bl: gone && also.bl })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    const d = (data ?? {}) as Record<string, number>, n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
    const said = gone ? [also.boxes && `${n(d.boxes, 'container')} released${d.boxes_out ? `, ${d.boxes_out} already out stay on the booking` : ''}`, also.cro && `${n(d.cro, 'pickup order')} voided${d.cro_used ? `, ${d.cro_used} in use kept` : ''}`,
      also.bl && `${n(d.bl, 'draft House BL')} cancelled${d.bl_issued ? `, ${d.bl_issued} issued kept` : ''}`].filter(Boolean) : []
    setMsg({ ok: true, text: ['Booking put on hold.', said.length ? `${said.join('; ')}.` : ''].filter(Boolean).join(' ') }); setOpen(false); setReason(''); setNote('')
    await refreshBooking(dbId)
  }
  const pickForm = !onHold && open && picks ? (
    <div className="w-full space-y-2.5 rounded-card border border-line bg-surface p-3" data-testid="nv-hold" onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setReason('') } }}>
      <p className="text-[13px] font-medium text-heading" id="nv-hold-why">Why is it on hold?</p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="nv-hold-why">
        {[...HOLD_REASONS, 'Cancelled by customer'].map((r) => (
          <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)}
            className={`min-h-10 rounded-full border px-3 text-xs font-medium sm:min-h-8 ${reason === r ? 'border-accent bg-accent text-accent-ink' : 'border-border bg-surface text-text hover:bg-surface-head'}`}>{r}</button>))}
      </div>
      {gone && (
        <fieldset className="space-y-1.5 text-[13px] text-text">
          <legend className="mb-1 text-[12px] text-text-muted">Also do this now? Each only if you tick it. An issued BL and a container already out are never touched.</legend>
          {([['boxes', 'Release its containers, so they are free again'], ['cro', 'Void the pickup order (CRO)'], ['bl', 'Cancel the draft House BL']] as const).map(([k, l]) => (
            <label key={k} className="flex min-h-10 items-center gap-2 sm:min-h-7"><input type="checkbox" checked={also[k]} onChange={(e) => setAlso((a) => ({ ...a, [k]: e.target.checked }))} />{l}</label>))}
          {!isAdmin && <p className="text-[12px] text-text-muted">Only an Admin can take it off hold again.</p>}
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input className="h-10 w-72 max-w-full rounded-btn border border-line bg-surface px-3 text-[13px] sm:h-9" maxLength={200} placeholder={portal ? 'Note for us, the customer does not see it' : 'Note, if any'} aria-label="Note about the hold" value={note} onChange={(e) => setNote(e.target.value)} />
        <Button size="sm" className="max-sm:min-h-10" disabled={busy || !reason} onClick={() => void holdIt()}>{busy ? 'Saving…' : 'Put on hold'}</Button>
        <Button size="sm" className="max-sm:min-h-10" variant="ghost" onClick={() => { setOpen(false); setReason('') }}>Cancel</Button>
      </div>
    </div>
  ) : null

  const banner = onHold ? (
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-accent-orange/40 bg-accent-orange/5 px-3 py-2 text-sm">
      <span><strong>On hold.</strong> {heldFor ?? ''}</span>
      {canResume
        ? <Button size="sm" disabled={busy} onClick={() => void run('nvocc_resume', { p_id: dbId, }, 'Booking resumed.')}><Play size={13} /> Resume</Button>
        : <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run('nvocc_request_resume', { p_id: dbId, p_note: null }, 'Resume request sent to an Admin.')}>Request resume</Button>}
    </div>
  ) : null
  const form = pickForm ?? (!onHold && open ? (
    <div className="flex flex-wrap items-center gap-2">
      <input autoFocus className="h-9 w-72 rounded-btn border border-line bg-surface px-3 text-sm" placeholder="Reason (required)" aria-label="Reason for the hold" value={reason}
        onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setOpen(false); setReason('') } }} />
      <Button size="sm" disabled={busy || !reason.trim()} onClick={() => void run('nvocc_set_hold', { p_id: dbId, p_reason: reason }, 'Booking put on hold.')}>Put on hold</Button>
      <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setReason('') }}>Cancel</Button>
    </div>
  ) : null)
  const message = msg ? <p className={`text-xs ${msg.ok ? 'text-ok' : 'text-red-600'}`}>{msg.text}</p> : null
  return {
    banner, form, message, canResume, heldFor,
    startHold: () => { setMsg(null); setReason(''); setNote(''); setAlso({ boxes: false, cro: false, bl: false }); setOpen(true) },
    resume: () => void run(canResume ? 'nvocc_resume' : 'nvocc_request_resume', canResume ? { p_id: dbId } : { p_id: dbId, p_note: null }, canResume ? 'Booking resumed.' : 'Resume request sent to an Admin.'),
  }
}
