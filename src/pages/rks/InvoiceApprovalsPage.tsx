import { ApprovalNotes, ApprovalSteps } from '../../components/invoicing/ApprovalSteps'
import { ApprovalReview } from '../../components/invoicing/ApprovalReview'
import { CreditNotesForDoCard } from '../../components/invoicing/CreditNoteYes'
import { KycRequestsCard } from '../../components/kyc/KycBlock'
import { ApprovalBoard, ApprovalRowShell } from '../../components/approvals/ApprovalBoard'
import type { RowPlay } from './useApprovalPlay'
import { fmtDayTime } from '../../components/ui/format'
import { approvalList, canPreApprove, requestTotal, stateLine, toRedo, useApprovalSetup, type ApprovalRequest } from '../../lib/invoiceApprovals'

/**
 * Invoice approvals (RKS, Siddharth 22 Dec: "you can make a approval invoice screen for all 3 of us"). One screen for Seema, Siddharth and
 * Capt. Khurana, and for Sudarshan, who sees where his invoices are and which came back. Tap a request: the invoice PDF opens with
 * Approve, Reject and a comment. On a phone it fills the screen; on a laptop it opens beside the list. The screen itself is ApprovalBoard, shared with BL approvals.
 */
const needsYou = (r: ApprovalRequest) => r.for_me || canPreApprove(r) || (r.sent_by_me && toRedo(r))
const split = (all: ApprovalRequest[]) => {
  const you = all.filter(needsYou)
  const waiting = all.filter((r) => r.status === 'Waiting' && !r.for_me && !canPreApprove(r))
  return { you, waiting, done: all.filter((r) => !you.includes(r) && r.status !== 'Waiting' && r.latest) }
}

export function InvoiceApprovalsPage() {
  const setup = useApprovalSetup()
  return (
    <ApprovalBoard title="Invoice approvals" subtitle={setup?.for_all ? 'Proformas only. Your Approve gives all three approvals.' : setup ? `Proformas only. ${setup.people.slice(0, -1).join(' and ')} check in any order, then ${setup.people[setup.people.length - 1]} decides.` : 'Proformas only.'}
      name="invapproval.tab" listLabel="Invoices" read={approvalList} split={split}
      empty={{
        you: ['Nothing needs you', 'An invoice shows here when it is your turn to approve it, or when one you sent comes back.'],
        waiting: ['Nothing is waiting for anyone else', 'Invoices with another approver show here until they decide.'],
        done: ['No decisions yet', 'Approved and rejected invoices are kept here with the comments.'],
      }}
      problem={(err) => (/could not find|does not exist|schema cache/i.test(err) ? 'Invoice approvals are not switched on yet.' : err)}
      above={<><KycRequestsCard /><CreditNotesForDoCard /></>}
      row={(p) => <ApprovalRow key={p.r.id} {...p} />}
      review={({ r, onSay: _, ...p }) => <ApprovalReview key={r.id} r={r} {...p} />} />
  )
}

/** The one place that says whose invoice it is, how much, who has checked it and what was said; the open row shows all of it (Siddharth, 23 Dec: "you
    dont have to mention details twice"). Also the list of Capt. Khurana's Invoicing (SimpleInvoicingPage). */
export function ApprovalRow({ r, on, play, onOpen }: { r: ApprovalRequest; on: boolean; /** just approved here: on its way out of the list */ play?: RowPlay; onOpen: () => void }) {
  const bad = r.status === 'Rejected' || (r.status === 'Changed' && r.latest) || !!r.final_error
  return <ApprovalRowShell r={r} on={on} play={play} onOpen={onOpen} party={r.party ?? 'Customer'} end={<><span className="text-fs-caption text-text-muted">{r.currency}</span> {requestTotal(r)}</>}
    line={<>{r.doc_kind} {r.ref}{r.booking ? ` · ${r.booking}` : ''}</>} steps={<ApprovalSteps r={r} play={play} />} bad={bad} good={r.status === 'Approved'}
    state={r.status !== 'Waiting' ? stateLine(r) : on ? '' : fmtDayTime(r.sent_at)} notes={<ApprovalNotes r={r} />} />
}
