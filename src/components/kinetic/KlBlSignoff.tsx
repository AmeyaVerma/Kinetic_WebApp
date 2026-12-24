import { useCallback, useEffect, useState } from 'react'
import { PenLine } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { decideRelease } from '../../pages/kinetic/klRelease'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'

/**
 * A Kinetic BL that carries our signature (Original, Surrender, Seaway, Express) is issued only once an Admin has approved it as it stands (Siddharth, 24 Dec;
 * SQL 3170, which refuses it in the database too). Until then it prints as a draft. A change to anything that prints needs a new approval.
 */
export const BL_NEEDS_SIGN = ['Original', 'Surrender', 'Seaway', 'Express']
export interface BlSign { bl_id: string; state: 'none' | 'waiting' | 'approved' | 'changed' | 'rejected'; approval_id: string | null; asked_by: string | null; asked_at: string | null; by: string | null; at: string | null; reason: string | null }

/** Every BL of the booking that needs the approval, by BL id. Read again when `stamp` changes (a save on the BL or the booking). null: it could not be read. */
export function useBlSigns(bookingId: string | null, stamp: string): { signs: Map<string, BlSign> | null | undefined; reload: () => Promise<void> } {
  const [signs, setSigns] = useState<Map<string, BlSign> | null | undefined>(undefined)
  const reload = useCallback(async () => {
    if (!bookingId) return
    const { data, error } = await supabase.rpc('kl_bl_sign_states', { p_booking: bookingId })
    setSigns(error ? null : new Map(((data as BlSign[] | null) ?? []).map((s) => [s.bl_id, s])))
  }, [bookingId])
  useEffect(() => { void reload() }, [reload, stamp])
  return { signs, reload }
}

export function KlBlSignoff({ blId, blType, sign, admin, me, canSend, blocked, onDone }: {
  blId: string; blType: string; sign: BlSign | undefined; admin: boolean; me: string; canSend: boolean
  /** what still has to be filled in before it can be sent */ blocked: string[]; onDone: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [rejecting, setRejecting] = useState(false), [reason, setReason] = useState('')
  const state = sign?.state ?? 'none'
  const run = async (f: () => PromiseLike<string | null>) => { setBusy(true); setErr(''); const e = await f(); setBusy(false); if (e) setErr(e); else { setRejecting(false); setReason('') } await onDone() }
  const send = () => run(async () => (await supabase.rpc('kl_bl_send_for_approval', { p_bl: blId, p_note: null })).error?.message ?? null)
  const decide = (yes: boolean) => run(() => decideRelease(sign!.approval_id!, yes, me, reason))
  const line = state === 'approved' ? `Approved by ${sign!.by ?? 'an Admin'}${sign!.at ? `, ${fmtDateTime(sign!.at)}` : ''}. It can be issued as it is.`
    : state === 'waiting' ? `Waiting for an Admin. Sent by ${sign!.asked_by ?? 'staff'}${sign!.asked_at ? `, ${fmtDateTime(sign!.asked_at)}` : ''}.`
    : state === 'changed' ? 'This BL was changed after it was sent or approved, so it needs approval again.'
    : state === 'rejected' ? `Not approved by ${sign!.by ?? 'an Admin'}: ${sign!.reason ?? 'no reason given'}`
    : admin ? 'It carries our signature. Check it below, then issue it: issuing it is your approval.' : 'It carries our signature, so an Admin approves it before it is issued. Until then it prints as a draft.'
  const tone = state === 'approved' ? 'border-ok/40' : state === 'rejected' || state === 'changed' ? 'border-danger/40' : 'border-border'
  return (
    <div className={`rounded-btn border ${tone} bg-surface px-4 py-3`} data-testid="kl-bl-signoff">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="flex min-w-0 flex-1 basis-72 items-start gap-2 text-[13.5px] text-text"><PenLine size={16} className="mt-0.5 shrink-0 text-text-muted" aria-hidden="true" /><span><b className="font-semibold">{blType} BL.</b> {line}</span></p>
        {!admin && canSend && ['none', 'changed', 'rejected'].includes(state) && <Button size="sm" disabled={busy || blocked.length > 0} title={blocked.length ? `Fill these first: ${blocked.join(', ')}` : undefined} onClick={() => void send()}>{state === 'none' ? 'Send for approval' : 'Send again'}</Button>}
        {admin && state === 'waiting' && !rejecting && <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={busy} onClick={() => setRejecting(true)}>Reject</Button><Button size="sm" disabled={busy} onClick={() => void decide(true)}>Approve</Button></div>}
      </div>
      {rejecting && <div className="mt-3 flex flex-wrap items-center gap-2"><div className="min-w-0 flex-1 basis-60"><TextInput value={reason} onChange={(e) => setReason(e.target.value)} placeholder="What has to be corrected" aria-label="Reason" /></div>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => setRejecting(false)}>Cancel</Button><Button size="sm" disabled={busy || !reason.trim()} onClick={() => void decide(false)}>Reject this BL</Button></div>}
      {err && <p role="alert" className="mt-2 text-[13px] text-danger">{err}</p>}
    </div>
  )
}
