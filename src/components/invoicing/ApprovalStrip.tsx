import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { APPROVALS_PATH, stateLine, takeBack, toRedo, type ApprovalState } from '../../lib/invoiceApprovals'
import { ApprovalNotes, ApprovalSteps } from './ApprovalSteps'
import { checkInvoice, FaultList, type Fault } from './InvoiceFaults'
import { CHECK_FAILED } from '../../lib/invoiceReason'
import { useOpsRole } from '../ops/role'

/** On the invoice itself: who has approved it, whose turn it is, and the comment when it came back. Nothing shows until it is sent once. */
export function ApprovalStrip({ state, onChanged, final }: { /** it is a tax invoice now: nothing can be taken back */ final?: boolean; state: ApprovalState | null; onChanged: () => void }) {
  const [err, setErr] = useState('')
  const { admin } = useOpsRole()
  const r = state?.request
  if (!r || r.status === 'Withdrawn') return null
  // Siddharth, 22 Dec: for staff an approved invoice is just the normal invoice, and there is no approvals list to open
  const mine = !final && (r.may_take_back ?? (r.status === 'Waiting' && r.sent_by_me))
  const back = async () => {
    if (r.status === 'Approved' && !window.confirm('This is approved. Take it back to change it? It then needs all the approvals again.')) return
    const e = await takeBack(r.id); setErr(e ?? ''); if (!e) onChanged() // a refusal stays readable
  }
  if (!admin && r.status === 'Approved' && !r.final_error) return !mine ? null : (
    <div data-testid="approval-strip" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-btn border border-line px-3 py-2 text-[13px]">
      <p className="text-heading"><b className="font-semibold">Approved.</b> It is locked. To change it, take it back; it then needs the approvals again.</p>
      <button type="button" data-testid="take-back" className="min-h-9 font-semibold text-link hover:underline" onClick={() => void back()}>Take back</button>
      {err && <p role="alert" className="w-full text-danger">{err}</p>}
    </div>
  )
  const redo = toRedo(r)
  return (
    <div data-testid="approval-strip" className={`space-y-2 rounded-btn border px-3 py-2.5 ${redo ? 'border-danger' : 'border-line'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className={`text-[13px] font-semibold ${redo ? 'text-danger' : 'text-heading'}`}>{stateLine(r)}{r.status === 'Rejected' && redo ? '. Correct it and send it again.' : r.status === 'Changed' && redo ? '. Send it again.' : ''}</p>
        <ApprovalSteps r={r} />
        <span className="flex items-center gap-3 text-[13px] font-semibold">
          {mine && <button type="button" data-testid="take-back" className="min-h-9 text-link hover:underline" onClick={() => void back()}>Take back to change it</button>}
          {admin && <Link to={`${APPROVALS_PATH}?open=${r.id}`} className="text-link hover:underline">{r.for_me ? 'Approve or reject' : 'See it'}</Link>}
        </span>
      </div>
      {r.final_error && <p className="text-[13px] text-danger">{r.final_error}</p>}
      {(redo || r.sent_note || r.people.some((p) => p.comment) || !!r.comments?.length) && <ApprovalNotes r={r} />}
      {redo && r.status === 'Rejected' && !r.people.some((p) => p.decision === 'Rejected' && p.comment) && <WithoutComment state={state} />}
      {err && <p role="alert" className="text-[13px] text-danger">{err}</p>}
    </div>
  )
}

/** Sent back without a comment, which stays allowed: the maker then reads here what does not match the booking, with his own rights, and need not call to ask why. */
function WithoutComment({ state }: { state: ApprovalState }) {
  const [faults, setFaults] = useState<Fault[]>([])
  useEffect(() => {
    let live = true
    void checkInvoice(state.invoice_id).then((c) => { if (live) setFaults((c?.faults ?? []).filter((f) => f.topic !== CHECK_FAILED)) })
    return () => { live = false }
  }, [state])
  if (!faults.length) return null
  return <div data-testid="rejected-without-comment" className="space-y-1.5"><p className="text-[13px] text-muted">No reason was written. This does not match the booking:</p><FaultList faults={faults} /></div>
}
