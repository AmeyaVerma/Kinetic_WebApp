import { useState } from 'react'
import { Link } from 'react-router-dom'
import { APPROVALS_PATH, stateLine, takeBack, toRedo, type ApprovalState } from '../../lib/invoiceApprovals'
import { ApprovalNotes, ApprovalSteps } from './ApprovalSteps'
import { useOpsRole } from '../ops/role'

/** On the invoice itself: who has approved it, whose turn it is, and the comment when it came back. Nothing shows until it is sent once. */
export function ApprovalStrip({ state, onChanged }: { state: ApprovalState | null; onChanged: () => void }) {
  const [err, setErr] = useState('')
  const { admin } = useOpsRole()
  const r = state?.request
  if (!r || r.status === 'Withdrawn') return null
  // Siddharth, 22 Dec: for staff an approved invoice is just the normal invoice, and there is no approvals list to open
  if (!admin && r.status === 'Approved' && !r.final_error) return null
  const redo = toRedo(r)
  return (
    <div data-testid="approval-strip" className={`space-y-2 rounded-btn border px-3 py-2.5 ${redo ? 'border-danger' : 'border-line'}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className={`text-[13px] font-semibold ${redo ? 'text-danger' : 'text-heading'}`}>{stateLine(r)}{r.status === 'Rejected' && redo ? '. Correct it and send it again.' : r.status === 'Changed' && redo ? '. Send it again.' : ''}</p>
        <ApprovalSteps r={r} />
        <span className="flex items-center gap-3 text-[13px] font-semibold">
          {r.status === 'Waiting' && r.sent_by_me && <button type="button" className="text-link hover:underline" onClick={async () => { const e = await takeBack(r.id); setErr(e ?? ''); onChanged() }}>Take back</button>}
          {admin && <Link to={`${APPROVALS_PATH}?open=${r.id}`} className="text-link hover:underline">{r.for_me ? 'Approve or reject' : 'See it'}</Link>}
        </span>
      </div>
      {r.final_error && <p className="text-[13px] text-danger">{r.final_error}</p>}
      {(redo || r.sent_note || r.people.some((p) => p.comment) || !!r.comments?.length) && <ApprovalNotes r={r} />}
      {err && <p role="alert" className="text-[13px] text-danger">{err}</p>}
    </div>
  )
}
