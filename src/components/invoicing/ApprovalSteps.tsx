import { Check, X } from 'lucide-react'
import { fmtDayTime } from '../ui/format'
import { shortName, type ApprovalRequest } from '../../lib/invoiceApprovals'

/** Seema, Siddharth, Capt. Khurana on one line: a tick once approved, a cross where it was rejected, a filled dot on whose turn it is. */
export function ApprovalSteps({ r, className = '' }: { r: ApprovalRequest; className?: string }) {
  return (
    <ol className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 text-fs-caption ${className}`} aria-label="Approvals">
      {r.people.map((p) => {
        const now = r.status === 'Waiting' && p.step === r.step
        const said = p.decision === 'Approved' ? 'approved' : p.decision === 'Rejected' ? 'rejected' : now ? 'waiting' : 'not yet'
        return (
          <li key={p.step} className="flex items-center gap-1.5" title={`${p.name}: ${said}${p.at ? `, ${fmtDayTime(p.at)}` : ''}`}>
            {p.step > 1 && <span aria-hidden="true" className={`h-px w-3 ${p.decision || now ? 'bg-accent' : 'bg-border'}`} />}
            <span aria-hidden="true" className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full ${p.decision === 'Approved' ? 'bg-ok text-white dark:text-surface' : p.decision === 'Rejected' ? 'bg-danger text-white' : now ? 'border-2 border-accent' : 'border border-border'}`}>
              {p.decision === 'Approved' ? <Check size={11} strokeWidth={3} /> : p.decision === 'Rejected' ? <X size={11} strokeWidth={3} /> : now ? <span className="h-2 w-2 rounded-full bg-accent" /> : null}
            </span>
            <span className={now ? 'font-semibold text-text' : p.decision ? 'text-text' : 'text-text-muted'}>{shortName(p.name)}<span className="sr-only"> {said}</span></span>
          </li>
        )
      })}
    </ol>
  )
}

/** What was said along the way: the note it was sent with, then each decision with its comment. */
export function ApprovalNotes({ r }: { r: ApprovalRequest }) {
  const said = r.people.filter((p) => p.decision)
  return (
    <ul className="space-y-2 text-fs-table">
      <li className="text-text-2"><b className="font-semibold text-text">{r.sent_by ?? 'Accounts'}</b> sent it · {fmtDayTime(r.sent_at)}{r.sent_note && <span className="mt-0.5 block whitespace-pre-wrap text-text">“{r.sent_note}”</span>}</li>
      {said.map((p) => (
        <li key={p.step} className="text-text-2">
          <b className="font-semibold text-text">{p.name}</b> <span className={p.decision === 'Rejected' ? 'font-semibold text-danger' : 'text-ok'}>{p.decision === 'Rejected' ? 'rejected it' : 'approved'}</span>{p.at && ` · ${fmtDayTime(p.at)}`}
          {p.comment && <span className="mt-0.5 block whitespace-pre-wrap text-text">“{p.comment}”</span>}
        </li>
      ))}
    </ul>
  )
}
