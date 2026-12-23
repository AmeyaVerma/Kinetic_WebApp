import { Check, X } from 'lucide-react'
import { fmtDayTime } from '../ui/format'
import { shortName, staffView, type ApprovalRequest } from '../../lib/invoiceApprovals'

function Dot({ state }: { state: 'done' | 'no' | 'pending' | 'pre' | 'none' }) {
  const cls = { done: 'bg-ok text-white dark:text-surface', no: 'bg-danger text-white', pending: 'border-2 border-danger', pre: 'border-2 border-ok text-ok', none: 'border border-border' }[state]
  return (
    <span aria-hidden="true" className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full ${cls}`}>
      {state === 'done' || state === 'pre' ? <Check size={11} strokeWidth={3} /> : state === 'no' ? <X size={11} strokeWidth={3} /> : state === 'pending' ? <span className="h-2 w-2 rounded-full bg-danger" /> : null}
    </span>
  )
}

/** Who has checked it (Siddharth, 23 Dec): a red circle while pending, green with a tick once done, a red cross where it was rejected, a green ring where
    Capt. Khurana approved ahead of the checkers.
    Admins read the names; staff read Maker, Checker 1, Checker 2, Final Checker. */
export function ApprovalSteps({ r, className = '' }: { r: ApprovalRequest; className?: string }) {
  return (
    <ol className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-fs-caption ${className}`} aria-label="Approvals">
      {staffView(r) && <li className="flex items-center gap-1.5" title={`Maker: sent, ${fmtDayTime(r.sent_at)}`}><Dot state="done" /><span className="text-text">Maker<span className="sr-only"> sent it</span></span></li>}
      {r.people.map((p) => {
        const state = p.decision === 'Approved' ? 'done' : p.decision === 'Rejected' ? 'no' : r.status === 'Waiting' ? (p.step === 3 && r.pre_at ? 'pre' : 'pending') : 'none'
        const said = { done: 'approved', no: 'rejected', pending: 'pending', pre: 'pre-approved', none: 'not decided' }[state]
        return (
          <li key={p.step} className="flex items-center gap-1.5" data-state={state} title={`${p.name}: ${said}${p.at ? `, ${fmtDayTime(p.at)}` : ''}`}>
            <Dot state={state} />
            <span className={state === 'none' ? 'text-text-muted' : 'text-text'}>{shortName(p.name)}{state === 'pre' ? ' (pre-approved)' : ''}<span className="sr-only"> {said}</span></span>
          </li>
        )
      })}
    </ol>
  )
}

/** What was said along the way: the note it was sent with, each decision, and the Final Checker's comments, in the order they were written. */
export function ApprovalNotes({ r }: { r: ApprovalRequest }) {
  const said = [
    ...r.people.filter((p) => p.decision).map((p) => ({ key: `s${p.step}`, name: p.name, what: p.decision === 'Rejected' ? 'rejected it' : 'approved', bad: p.decision === 'Rejected', comment: p.comment, at: p.at ?? '' })),
    ...(r.comments ?? []).map((c, i) => ({ key: `c${i}`, name: c.name, what: 'commented', bad: false, comment: c.comment as string | null, at: c.at })),
  ].sort((a, b) => a.at.localeCompare(b.at))
  return (
    <ul className="space-y-2 text-fs-table">
      <li className="text-text-2"><b className="font-semibold text-text">{staffView(r) ? `Maker (${r.sent_by ?? 'Accounts'})` : r.sent_by ?? 'Accounts'}</b> sent it · {fmtDayTime(r.sent_at)}{r.sent_note && <span className="mt-0.5 block whitespace-pre-wrap text-text">“{r.sent_note}”</span>}</li>
      {said.map((p) => (
        <li key={p.key} className="text-text-2">
          <b className="font-semibold text-text">{p.name}</b> <span className={p.bad ? 'font-semibold text-danger' : p.what === 'approved' ? 'text-ok' : ''}>{p.what}</span>{p.at && ` · ${fmtDayTime(p.at)}`}
          {p.comment && <span className="mt-0.5 block whitespace-pre-wrap text-text">“{p.comment}”</span>}
        </li>
      ))}
    </ul>
  )
}
