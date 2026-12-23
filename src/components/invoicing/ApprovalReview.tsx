import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronDown, MessageSquare } from 'lucide-react'
import { Button } from '../ui/Button'
import { PdfPages } from '../ui/PdfPages'
import { PurchaseCompare } from './PurchaseCompare'
import { buildInvoicePdf } from './InvoicePdfButton'
import { ApprovalNotes, ApprovalSteps } from './ApprovalSteps'
import { fmtDate } from '../../lib/dates'
import { playMoment } from '../../lib/moments'
import { commentOn, decide, decisionLine, preApprove, requestTotal, shortName, stateLine, takeBack, toRedo, turnOf, type ApprovalRequest } from '../../lib/invoiceApprovals'

/**
 * One invoice to approve (Siddharth, 22 Dec: "he should get a request which should open the invoice pdf when he clicks, then presses on
 * approve/reject and has the option to put a comment too"). The PDF fills the screen; Approve, Reject and the comment stay at the bottom.
 */
export function ApprovalReview({ r, onClose, onDone, full }: { r: ApprovalRequest; onClose: () => void; onDone: (line: string) => void; /** fills the phone screen */ full: boolean }) {
  const nav = useNavigate()
  const [blob, setBlob] = useState<Blob | null>(null)
  const [name, setName] = useState('invoice')
  const [err, setErr] = useState('')
  const [pdfErr, setPdfErr] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState<'yes' | 'no' | 'back' | 'say' | 'pre' | null>(null)
  // what was written along the way: shown at once on a laptop, one tap away (with the count) on a phone, where the invoice needs the room
  const said = r.people.filter((p) => p.comment).length + (r.comments?.length ?? 0) + (r.sent_note ? 1 : 0)
  const [more, setMore] = useState(!full && said > 0)
  const [again, setAgain] = useState(0)
  const top = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    let live = true
    setBlob(null); setPdfErr(''); setErr(''); setComment('')
    // a draft waiting as a Tax Invoice is shown as the Tax Invoice it will become
    buildInvoicePdf(r.invoice_id, false, r.doc_kind === 'Tax Invoice' && !r.final).then(
      (x) => { if (live) { setBlob(x.blob); setName(x.name) } },
      (e: unknown) => { if (live) setPdfErr(e instanceof Error && e.name === 'TdsLetterBlock' ? e.message : 'The invoice PDF could not be made.') })
    return () => { live = false }
  }, [r.id, r.invoice_id, r.doc_kind, r.final, again])
  useEffect(() => { top.current?.focus({ preventScroll: true }) }, [r.id])

  const act = async (yes: boolean) => {
    setBusy(yes ? 'yes' : 'no'); setErr('')
    const { done, error } = await decide(r, yes, comment)
    setBusy(null)
    if (error || !done) { setErr(error ?? 'That did not go through. Try again.'); return }
    if (yes && (done.result === 'next' || done.result === 'approved')) playMoment('approved', done.result === 'approved' ? 'Approved by everyone' : 'Approved by you', `${r.doc_kind} ${done.number ?? r.ref ?? ''}`.trim())
    onDone(decisionLine(r, done))
  }
  // SQL 2840: until both checkers have approved, the Final Checker reads, comments and may pre-approve
  const say = async () => {
    setBusy('say'); setErr('')
    const e = await commentOn(r.id, comment)
    setBusy(null)
    if (e) setErr(e); else { setComment(''); onDone('Your comment is added.') }
  }
  // SQL 2930: he approves ahead of the checkers; it counts once both have approved
  const ahead = async (on: boolean) => {
    setBusy('pre'); setErr('')
    const { text, error } = await preApprove(r, on, comment)
    setBusy(null)
    if (error) setErr(error); else onDone(`${r.doc_kind} ${r.ref ?? ''}: ${text}`)
  }
  const waitFor = `${turnOf(r).map((p) => shortName(p.name)).join(' and ')} ${turnOf(r).length > 1 ? 'have' : 'has'}`
  const openInvoice = () => nav(r.ff_id ? `/freight/${r.ff_id}?tab=invoicing&invoice=${r.invoice_id}` : `/accounts?invoice=${r.invoice_id}`)
  const total = <p data-testid="approval-total" className={`font-bold tabular-nums text-text ${full ? 'mt-0.5 text-[18px]' : 'shrink-0 pt-0.5 text-right text-[20px]'}`}><span className="text-fs-caption font-semibold text-text-muted">{r.currency}</span> {requestTotal(r)}</p>
  const big = 'min-h-12 flex-1 justify-center !text-[15px] font-semibold'
  return (
    <section aria-label={`${r.doc_kind} ${r.ref ?? ''}`} data-testid="approval-review" className={full
      ? 'fixed inset-0 z-[110] flex flex-col bg-bg pt-[env(safe-area-inset-top)]'
      : 'flex h-full min-h-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card'}>
      <header className="border-b border-border px-3 py-2.5 md:px-5 md:py-4">
        <div className="flex items-start gap-2">
          {full && <button type="button" onClick={onClose} aria-label="Back to the list" className="-ml-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-btn text-text hover:bg-accent-tint"><ArrowLeft size={20} /></button>}
          <div className="min-w-0 flex-1">
            {/* takes the focus for screen readers when an invoice opens; the app's focus ring is for things you can press, so none here */}
            <h2 ref={top} tabIndex={-1} style={{ outline: 'none', boxShadow: 'none' }} className="truncate text-fs-section font-semibold text-text md:text-[18px]">{r.party ?? 'Customer'}</h2>
            <p className="truncate text-fs-table text-text-muted">{r.doc_kind} {r.ref}{r.booking ? ` · ${r.booking}` : ''}{r.invoice_date ? ` · ${fmtDate(r.invoice_date)}` : ''}</p>
            {/* on a phone the total has a line of its own, so a long customer name can never push it off the screen */}
            {full && total}
          </div>
          {!full && total}
        </div>
        <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="mt-1 flex min-h-9 w-full items-center justify-between gap-2 text-left md:mt-2">
          <ApprovalSteps r={r} />
          <span className="flex shrink-0 items-center gap-1 text-fs-caption font-semibold text-accent">{said > 0 && !more && <><MessageSquare size={14} aria-hidden="true" />{said}<span className="sr-only"> comment{said === 1 ? '' : 's'}</span></>}<ChevronDown size={16} className={`text-text-muted transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true" /></span>
          <span className="sr-only">{more ? 'Hide' : 'Show'} who said what</span>
        </button>
        {more && <div className="max-h-[30vh] overflow-y-auto pb-1 pt-2 lg:max-h-[20vh]"><ApprovalNotes r={r} /></div>}
      </header>

      <PurchaseCompare invoiceId={r.invoice_id} phone={full} sales={pdfErr
        ? <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"><p className="text-fs-body text-text">{pdfErr}</p><Button variant="secondary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div>
        : <PdfPages blob={blob} name={name} className="flex-1" />} />

      <footer className="space-y-2 border-t border-border bg-surface px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2.5 md:px-5 md:pb-4">
        {err && <p role="alert" className="text-fs-body font-medium text-danger">{err}</p>}
        {r.for_me ? (
          <div className="space-y-2 lg:flex lg:items-stretch lg:gap-2.5 lg:space-y-0">
            {/* 16 px text: an iPhone zooms the whole page into any smaller box */}
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={1} maxLength={1000} aria-label="Comment, optional" placeholder="Add a comment (optional)"
              className="block w-full min-w-0 resize-none lg:flex-1 rounded-input border border-border bg-surface px-3 py-2.5 text-[16px] leading-snug text-text focus:border-accent focus:outline-none" data-testid="approval-comment" />
            <div className="flex gap-2.5 lg:w-[300px] lg:shrink-0">
              <Button variant="secondary" className={`${big} !border-danger !text-danger`} disabled={!!busy} why="One moment" onClick={() => void act(false)} data-testid="approval-reject">{busy === 'no' ? 'Rejecting…' : 'Reject'}</Button>
              <Button className={big} disabled={!!busy || (!blob && !pdfErr) || !!pdfErr} why={pdfErr ? 'Open the invoice first' : 'The invoice is still opening'} onClick={() => void act(true)} data-testid="approval-approve">{busy === 'yes' ? 'Approving…' : 'Approve'}</Button>
            </div>
          </div>
        ) : r.can_comment ? (
          <div className="space-y-2" data-testid="approval-comment-only">
            <p className="text-fs-table text-text-muted">{r.pre_at
              ? <><b className="font-semibold text-ok">Pre-approved by you</b> on {fmtDate(r.pre_at)}. It is final by itself once {waitFor} approved.</>
              : <>{waitFor} not approved yet. Pre-approve it now and it is final once they do, or wait and approve then.</>}</p>
            <div className="space-y-2 lg:flex lg:items-stretch lg:gap-2.5 lg:space-y-0">
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={1} maxLength={1000} aria-label="Comment" placeholder="Add a comment (optional)"
                className="block w-full min-w-0 resize-none rounded-input border border-border bg-surface px-3 py-2.5 text-[16px] leading-snug text-text focus:border-accent focus:outline-none lg:flex-1" />
              <div className="flex gap-2.5 lg:shrink-0">
                <Button variant="secondary" className="min-h-12 justify-center" disabled={!!busy || !comment.trim()} why="Write a comment first" onClick={() => void say()} data-testid="approval-say">{busy === 'say' ? 'Adding…' : 'Comment'}</Button>
                {r.pre_at
                  ? <Button variant="secondary" className={big} disabled={!!busy} onClick={() => void ahead(false)} data-testid="approval-pre-undo">{busy === 'pre' ? 'One moment…' : 'Take back pre-approval'}</Button>
                  : <>
                    <Button className={`${big} whitespace-nowrap !px-3`} disabled={!!busy || (!blob && !pdfErr) || !!pdfErr} why={pdfErr ? 'Open the invoice first' : 'The invoice is still opening'} onClick={() => void ahead(true)} data-testid="approval-pre">{busy === 'pre' ? 'Saving…' : 'Pre-approve'}</Button>
                    <Button variant="secondary" className={big} disabled why={`Opens once ${turnOf(r).map((p) => shortName(p.name)).join(' and ')} approve`}>Approve</Button>
                  </>}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-fs-body font-medium text-text">{stateLine(r)}{r.final_error ? `: ${r.final_error}` : r.status === 'Changed' && toRedo(r) ? `. ${r.sent_by_me ? 'Send it again from the invoice.' : `${shortName(r.sent_by ?? 'Accounts')} sends it again.`}` : ''}</p>
            <div className="flex gap-2">
              {r.sent_by_me && r.status === 'Waiting' && <Button variant="secondary" disabled={!!busy} onClick={async () => { setBusy('back'); const e = await takeBack(r.id); setBusy(null); if (e) setErr(e); else onDone(`${r.doc_kind} ${r.ref ?? ''} is taken back.`) }}>Take back</Button>}
              {/* the approvers read the PDF here; only the person who made it goes on to the booking to correct it */}
              {(r.ff_id || !r.booking) && r.sent_by_me && <Button variant={toRedo(r) ? 'primary' : 'secondary'} onClick={openInvoice}>Open invoice</Button>}
            </div>
          </div>
        )}
      </footer>
    </section>
  )
}
