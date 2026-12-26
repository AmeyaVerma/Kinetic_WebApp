import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useCompanyKind } from '../../lib/company'
import { finishPass } from '../../lib/quickSteps'
import type { Pass } from '../../lib/myWork'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { usePasses } from '../ops/useDeliveryOrders'
import { fmtDay, todayIso } from '../ops/format'

/**
 * "Pass to a colleague" on a booking (RKS audit F190): who, what, by when. It lands in their "My work today" with a notice, and the sender is told when it is
 * done (SQL 3380). Kept to one small form on purpose.
 */
export function PassToDialog({ ffId, bookingId, refNo, open, onClose }: { ffId?: string; /** an NVOCC booking (SQL 3684) */ bookingId?: string; refNo: string; open: boolean; onClose: () => void }) {
  const me = useCurrentUser()
  const rks = useCompanyKind() === 'rks'
  const [people, setPeople] = useState<{ user_id: string; name: string }[] | null>(null)
  const [who, setWho] = useState(''), [what, setWhat] = useState(''), [by, setBy] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setWho(''); setWhat(''); setBy(''); setErr('')
    // Kinetic: only colleagues who may open this booking
    void (rks ? supabase.rpc('work_members') : supabase.rpc('pass_members', bookingId ? { p_booking: bookingId } : { p_ff: ffId })).then(({ data, error }) => { if (error) setErr(error.message); setPeople((data as { user_id: string; name: string }[] | null) ?? []) })
  }, [open, rks, bookingId, ffId])
  const today = todayIso()
  const late = !!by && by < today
  const send = async () => {
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('work_assign', { p: { ...(bookingId ? { booking_id: bookingId } : { ff_shipment_id: ffId }), assignee: who, what: what.trim(), due_at: by ? `${by}T18:00:00+05:30` : null, ref_kind: 'booking' } })
    setBusy(false)
    if (error) { setErr(error.message); return }
    window.dispatchEvent(new Event('rks-passes-changed'))
    onClose()
  }
  const box = 'mt-1 min-h-10 w-full rounded-input border border-border bg-surface px-3 py-2 text-[14px] text-text'
  return (
    <Modal open={open} onClose={onClose} title="Pass to a colleague" subtitle={refNo}
      footer={<>
        <Button variant="secondary" className="min-h-10" onClick={onClose}>Cancel</Button>
        <Button className="min-h-10" disabled={!who || what.trim().length < 3 || late || busy} why="Choose who, and say what to do" onClick={() => void send()} data-testid="pass-send">{busy ? 'Passing…' : 'Pass it on'}</Button>
      </>}>
      <div className="space-y-3" data-testid="pass-form">
        <label className="block text-[13px] font-medium text-text-2">Who
          <select className={box} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">{people === null ? 'Loading…' : 'Choose a colleague'}</option>
            {(people ?? []).filter((p) => p.user_id !== me?.id).map((p) => <option key={p.user_id} value={p.user_id}>{p.name}</option>)}
          </select></label>
        <label className="block text-[13px] font-medium text-text-2">What
          <textarea className={box} rows={2} maxLength={200} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="Please upload the final MBL" /></label>
        <div className="text-[13px] font-medium text-text-2">By when (optional)
          <div className="mt-1"><DateInput aria-label="By when" value={by} onChange={setBy} /></div></div>
        {late && <p className="text-[13px] text-er">That day has passed.</p>}
        {err && <p role="alert" className="text-[13px] text-er">{err}</p>}
        <p className="text-[12.5px] text-text-muted">It shows on their Home, and you get a notice when it is done.</p>
      </div>
    </Modal>
  )
}

/** The open jobs on this booking that were passed to me or by me, under the booking's header. */
export function PassedHere({ ffId, bookingId }: { ffId?: string; bookingId?: string }) {
  const { rows } = usePasses()
  const mine = (rows ?? []).filter((p) => (bookingId ? p.booking_id === bookingId : p.ff_id === ffId) && p.status === 'Open')
  if (!mine.length) return null
  return <div className="mt-2 space-y-1.5" data-testid="passed-here">{mine.map((p) => <PassLine key={p.id} p={p} />)}</div>
}

/** One passed job as a line with its Done (or, for the sender, Take back). Also used on an Admin's Home. */
export function PassLine({ p, withRef = false }: { p: Pass; withRef?: boolean }) {
  const [err, setErr] = useState('')
  const end = async (how: 'done' | 'cancel') => {
    const why = how === 'done' ? await finishPass(p.id) : (await supabase.rpc('work_set_status', { p_id: p.id, p_status: 'Cancelled' })).error?.message ?? ''
    if (why) setErr(why); else window.dispatchEvent(new Event('rks-passes-changed'))
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-btn border border-border bg-surface px-3 py-2 text-[13px] text-text">
      <span className="min-w-0 flex-1 basis-52">{withRef && <b className="font-semibold">{p.ref}: </b>}<span className="text-text-muted">{p.to_me ? `Passed to you by ${p.from_name ?? 'a colleague'}` : `Passed to ${p.to_name ?? 'a colleague'}`}{p.due_at ? `, by ${fmtDay(p.due_at, true)}` : ''}:</span> {p.what}</span>
      <button type="button" className="min-h-9 rounded-btn border border-border px-3 font-semibold text-link hover:bg-accent-tint" onClick={() => void end(p.to_me ? 'done' : 'cancel')}>{p.to_me ? 'Done' : 'Take back'}</button>
      {err && <span role="alert" className="basis-full text-er">{err}</span>}
    </div>
  )
}
