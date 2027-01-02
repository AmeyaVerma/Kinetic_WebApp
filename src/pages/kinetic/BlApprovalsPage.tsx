import '../../components/kinetic/bl/blMaker.css'
import { Navigate } from 'react-router-dom'
import { ApprovalBoard, ApprovalRowShell } from '../../components/approvals/ApprovalBoard'
import { ApprovalNotes, ApprovalSteps } from '../../components/invoicing/ApprovalSteps'
import { BlReview } from '../../components/kinetic/bl/BlReview'
import { PageLoading } from '../../components/ui/Loading'
import { fmtDayTime } from '../../components/ui/format'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { useCompanyKind } from '../../lib/company'
import { useFeaturesRead } from '../../lib/features'
import { shortName } from '../../lib/invoiceApprovals'
import { blApprovalList, blStateLine, blToRedo, findBl, splitBls, useBlApprovalsOn } from '../../lib/blApprovals'

/**
 * BL approvals (Kinetic, the owner, 26 Dec: "make sure the BL approval screen is like the invoice approval screen"): the invoice screen itself (ApprovalBoard), with BLs in it.
 * An Admin finds the BLs that wait for his yes; staff follow their own, see which came back and why, and correct them. They never decide here.
 */
export function BlApprovalsPage() {
  const kind = useCompanyKind(), on = useBlApprovalsOn(), read = useFeaturesRead(), access = useAccess(), admin = useIsAdminView()
  if (kind !== 'kinetic') return <Navigate to="/home" replace />
  if (!on) return read ? <Navigate to="/approvals" replace /> : <PageLoading />
  if (!access.loaded && !admin) return <PageLoading />
  if (!admin && !access.can('kb.documents.view')) return <p className="py-16 text-center text-[14px] text-text-2">You do not have access to BLs. Ask an Admin to tick Documents for you.</p>
  return (
    <ApprovalBoard flow title="BL approvals" subtitle={admin ? 'One Admin approves a BL, and our signature goes on it by itself.' : 'The BLs you sent for approval, and what the Admin said.'} name="blapproval.tab" listLabel="BLs"
      read={blApprovalList} split={splitBls} find={findBl} missing="This BL is not in your list any more."
      empty={{
        you: admin ? ['No BL waits for you', 'A BL shows here when it is sent for your approval.'] : ['Nothing came back to you', 'A BL you sent shows here when an Admin sends it back with a comment.'],
        waiting: admin ? ['Nothing is waiting for anyone else', 'One Admin decides, so a BL that waits stands under Needs you.'] : ['None of your BLs is waiting', 'A BL you send for approval shows here until an Admin decides.'],
        done: ['No decisions yet', 'Approved and rejected BLs are kept here with the comments.'],
      }}
      problem={() => 'The BLs could not be read just now. This page tries again by itself.'}
      row={({ r, on: open, play, onOpen }) => <ApprovalRowShell key={r.id} r={r} on={open} play={play} onOpen={onOpen} party={r.party ?? 'Customer'} end={<span className="text-fs-table">{r.doc_kind}</span>}
        line={[r.ref, r.booking].filter(Boolean).join(' · ')} more={[r.status === 'Waiting' && r.customer && 'Customer has not approved', r.route, r.sent_by && `sent by ${shortName(r.sent_by)}`].filter(Boolean).join(' · ')} steps={<ApprovalSteps r={r} play={play} />}
        bad={r.status === 'Rejected' || (r.status === 'Changed' && blToRedo(r))} good={r.status === 'Approved'} state={r.status !== 'Waiting' ? blStateLine(r) : open ? '' : fmtDayTime(r.sent_at)} notes={<ApprovalNotes r={r} />} />}
      review={(p) => <BlReview key={p.r.id} {...p} admin={admin} />} />
  )
}
