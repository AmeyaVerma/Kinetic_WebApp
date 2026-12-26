import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Info } from 'lucide-react'
import { Button } from '../../ui/Button'
import { PdfPages } from '../../ui/PdfPages'
import { ChangesFold, CheckFold, DecideBar, ReviewFrame } from '../../approvals/ReviewFrame'
import { DocCompare } from '../../approvals/DocCompare'
import type { ReviewProps } from '../../approvals/ApprovalBoard'
import { useCurrentUser } from '../../../store/useAuthStore'
import { useDataStore } from '../../../store/useDataStore'
import { approveBl } from '../../../lib/blApproval'
import { blApprovalsChanged, blStateLine, blToRedo, sayOnBl, type BlRequest } from '../../../lib/blApprovals'
import { shortName } from '../../../lib/invoiceApprovals'
import { playMoment } from '../../../lib/moments'
import { decideRelease } from '../../../pages/kinetic/klRelease'
import { useBlReview, type Told } from './useBlReview'
import { useOurSignature } from './OurSignature'
import type { KlBlRow } from './useKlBl'

/**
 * One BL to approve, on the same card as an invoice (the owner, 26 Dec). The real BL is in the middle, the customer's SI beside it; above it what an Admin wants to know before he
 * says yes: what does not agree yet, what is different since the last time, and whether it says what the customer asked for. One Admin approves, and our signature goes on by itself.
 */
export function BlReview({ r, full, wide, onWide, onClose, onDone, onSay, admin }: ReviewProps<BlRequest> & { admin: boolean }) {
  const nav = useNavigate(), me = useCurrentUser()
  const { data, failed, tryAgain } = useBlReview(r, admin)
  const [comment, setComment] = useState(''), [busy, setBusy] = useState<'yes' | 'no' | 'say' | null>(null), [err, setErr] = useState('')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { setComment(''); setErr('') }, [r.id])
  const openBl = () => nav(`/nvocc/${encodeURIComponent(data?.bookingRef ?? r.booking ?? '')}/bl/${r.bl_id}`)
  const told = () => { blApprovalsChanged(); void useDataStore.getState().fetchApprovals() }
  const name = `${r.doc_kind} BL ${r.ref ?? ''}`.trim(), by = me?.name ?? 'Admin', sender = shortName(r.sent_by ?? 'the person who sent it')

  const approve = async () => {
    setBusy('yes'); setErr('')
    const words = comment.trim()
    let first = true, extra = ''
    // the yes is recorded first; then the list moves on, and the line that was said follows our signature
    await approveBl(r.id, r.bl_id, by, async (text, bad) => {
      if (bad) { setBusy(null); setErr(text); return }
      const line = () => `${name}: ${text.charAt(0).toLowerCase()}${text.slice(1)}${extra}`
      if (!first) { onSay(line()); return }
      first = false
      if (words) { const e = await sayOnBl(r.id, words, true); if (e) extra = ` Your comment could not be saved: ${e}` }
      told()
      onDone(line(), 'final', () => playMoment('approved', 'Approved by you', name))
    }, r.seen)
  }
  const reject = async () => {
    if (!comment.trim()) { setErr('Write in the comment what has to be corrected, then press Reject.'); box.current?.querySelector('textarea')?.focus(); return }
    setBusy('no'); setErr('')
    const e = await decideRelease(r.id, false, by, comment, r.seen)
    setBusy(null)
    if (e) { setErr(e); return }
    told(); onDone(`${name} is sent back. ${sender} is told, with your comment.`)
  }
  const say = async () => {
    setBusy('say'); setErr('')
    const e = await sayOnBl(r.id, comment)
    setBusy(null)
    if (e) setErr(e); else { setComment(''); onDone(`Your comment is added. ${sender} is told.`) }
  }

  const line = [r.ref, r.booking, r.route].filter(Boolean).join(' · ')
  return (
    <ReviewFrame r={r} what={`${r.doc_kind} BL`} party={r.party ?? 'Customer'} line={line} end={r.doc_kind} full={full} wide={wide} onWide={onWide} onClose={onClose} footer={<div ref={box} className="space-y-2">
      {err && <p role="alert" className="text-fs-body font-medium text-danger">{err}</p>}
      {r.for_me ? (
        <DecideBar comment={comment} onComment={setComment} busy={busy} onReject={() => void reject()} onApprove={() => void approve()} label="Comment, needed to reject" placeholder="Add a comment (needed to reject)"
          blocked={failed ? 'Open the BL first' : !data ? 'The BL is still opening' : null}
          extra={<Button variant="secondary" className="min-h-12 justify-center max-lg:w-full" disabled={!!busy || !comment.trim()} why="Write a comment first" onClick={() => void say()} data-testid="approval-say">{busy === 'say' ? 'Adding…' : 'Comment'}</Button>} />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-fs-body font-medium text-text">{blStateLine(r)}{blToRedo(r) ? `. ${r.sent_by_me ? (r.status === 'Rejected' ? 'Correct it on the BL and send it again.' : 'Send it again from the BL.') : `${sender} sends it again.`}` : ''}</p>
          <div className="flex flex-wrap gap-2">
            {admin && r.status === 'Approved' && data && <Signature r={r} row={data.row} />}
            <Button variant={r.sent_by_me && blToRedo(r) ? 'primary' : 'secondary'} className="max-md:min-h-11" onClick={openBl}>Open the BL</Button>
          </div>
        </div>
      )}
    </div>}>
      {r.status === 'Rejected' && r.people[0]?.comment && !admin && <p className="border-b border-border bg-ers px-3 py-2.5 text-[14px] text-text md:px-5"><b className="font-semibold text-danger">Sent back by {r.people[0].name}.</b> {r.people[0].comment}</p>}
      {r.status === 'Waiting' && data?.changes && <ChangesFold list={data.changes.list} at={data.changes.at} />}
      {r.status === 'Waiting' && data && <Checks list={data.checks} />}
      <DocCompare of={r.id} word="BL" phone={full} onSide={onWide} docs={() => []} testId="bl-compare" main={(lead) => failed
        ? <>{lead && <div className="flex min-h-11 items-center border-b border-border px-2">{lead}</div>}<div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"><p role="alert" className="text-fs-body text-text">The BL could not be opened just now.</p><Button variant="secondary" onClick={tryAgain}>Try again</Button></div></>
        : <PdfPages blob={data?.blob ?? null} name={`BL ${r.ref ?? ''}`} className="flex-1" lead={lead} />} />
    </ReviewFrame>
  )
}

/** What the maker's own checklist says, so nobody opens the BL maker to find out: open while something is not right, one quiet line when everything is. */
function Checks({ list }: { list: Told[] }) {
  const bad = list.filter((c) => !c.ok), notes = list.filter((c) => c.ok && c.note), good = list.filter((c) => c.ok && !c.note), n = bad.length
  const [open, setOpen] = useState(n > 0)
  return (
    <CheckFold label="Checks before you approve" testId="bl-checks" n={n} open={open} onOpen={setOpen} bad={`${n} thing${n === 1 ? '' : 's'} to look at before you approve`} good={notes.length ? `Everything is in order, ${notes.length} thing${notes.length === 1 ? '' : 's'} to know` : 'Everything on the checklist is in order'}>
      {(n > 0 || notes.length > 0) && <ul className="space-y-1.5">
        {[...bad, ...notes].map((c) => <li key={c.id} className="flex gap-2 text-[14px] leading-snug">{c.ok ? <Info size={16} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" /> : <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />}
          <span className="min-w-0 break-words text-text"><b className={`font-semibold ${c.ok ? '' : 'text-danger'}`}>{c.title}.</b> {c.text}</span></li>)}
      </ul>}
      {good.length > 0 && <p className="text-[13px] text-text-muted">In order: {good.map((c) => `${c.title} (${c.text})`).join('; ')}.</p>}
    </CheckFold>
  )
}

/** Approved, and our signature did not go on: it is put on from here too. */
function Signature({ r, row }: { r: BlRequest; row: KlBlRow }) {
  const { ours } = useOurSignature(r.booking_id, row, r.id, true)
  if (!ours?.missing) return null
  return <span className="flex flex-wrap items-center gap-2 text-fs-table text-text blm-pop"><span role="status">{ours.note}</span>{ours.button}</span>
}
