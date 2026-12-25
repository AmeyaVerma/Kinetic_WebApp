import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, ChevronDown, MessageSquare, PanelLeftOpen } from 'lucide-react'
import { Button } from '../ui/Button'
import { PdfPages } from '../ui/PdfPages'
import { PurchaseCompare } from './PurchaseCompare'
import { ApprovalFaults } from './InvoiceFaults'
import { WhatChanged } from './WhatChanged'
import { buildInvoicePdf } from './InvoicePdfButton'
import { ApprovalNotes, ApprovalSteps } from './ApprovalSteps'
import { fmtDate } from '../../lib/dates'
import { playMoment } from '../../lib/moments'
import { APPROVAL_MS, LEAVE_MS, rksMotion, type ApprovalPlay } from '../../lib/doneMotion'
import { commentOn, decide, decisionLine, preApprove, requestTotal, shortName, stateLine, takeBack, toRedo, turnOf, type ApprovalRequest } from '../../lib/invoiceApprovals'

/**
 * One invoice to approve (Siddharth, 22 Dec: "he should get a request which should open the invoice pdf when he clicks, then presses on
 * approve/reject and has the option to put a comment too"). The PDF fills the screen; Approve, Reject and the comment stay at the bottom.
 */
export function ApprovalReview({ r, onClose, onDone, full, wide = false, onWide, facts }: { r: ApprovalRequest; /** the MD view: what to know before deciding (components/md/DecideFacts) */ facts?: ReactNode; onClose: () => void; onDone: (line: string, /** what its row in the list then plays */ play?: ApprovalPlay) => void; /** fills the phone screen */ full: boolean; /** side by side: the page has folded its list away, so this says whose invoice it is */ wide?: boolean; onWide?: (on: boolean) => void }) {
  const nav = useNavigate()
  const [blob, setBlob] = useState<Blob | null>(null)
  const [name, setName] = useState('invoice')
  const [err, setErr] = useState('')
  const [pdfErr, setPdfErr] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState<'yes' | 'no' | 'back' | 'say' | 'pre' | null>(null)
  // what was written along the way: under the row in the list on a laptop, one tap away (with the count) on a phone, where the invoice needs the room
  const said = r.people.filter((p) => p.comment).length + (r.comments?.length ?? 0) + (r.sent_note ? 1 : 0)
  const [more, setMore] = useState(false)
  const [again, setAgain] = useState(0)
  const top = useRef<HTMLElement>(null)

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
    const play = yes && done.result === 'approved' ? 'final' : yes && done.result === 'next' ? 'own' : undefined
    if (play) {
      const stamp = () => playMoment('approved', play === 'final' ? 'Approved by everyone' : 'Approved by you', `${r.doc_kind} ${done.number ?? r.ref ?? ''}`.trim())
      // RKS: first the circles on its row, then the stamped sheet, so the one does not cover the other
      if (rksMotion()) window.setTimeout(stamp, APPROVAL_MS[play] + LEAVE_MS); else stamp()
    }
    onDone(decisionLine(r, done), play)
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
    if (error) setErr(error); else onDone(`${r.doc_kind} ${r.ref ?? ''}: ${text}`, on ? 'pre' : undefined)
  }
  const waitFor = `${turnOf(r).map((p) => shortName(p.name)).join(' and ')} ${turnOf(r).length > 1 ? 'have' : 'has'}`
  const openInvoice = () => nav(r.ff_id ? `/freight/${r.ff_id}?tab=invoicing&invoice=${r.invoice_id}` : `/accounts?invoice=${r.invoice_id}`)
  const big = 'min-h-12 flex-1 justify-center !text-[15px] font-semibold'
  return (
    <section ref={top} tabIndex={-1} style={{ outline: 'none' }} aria-label={`${r.doc_kind} ${r.ref ?? ''}, ${r.party ?? 'Customer'}`} data-testid="approval-review" className={full
      ? 'fixed inset-0 z-[110] flex flex-col bg-bg pt-[env(safe-area-inset-top)]'
      : 'flex h-full min-h-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-card'}>
      {/* on a laptop the list beside it says whose invoice this is, so nothing is repeated here; a phone shows one invoice at a time and needs it once */}
      {full && (
        <header className="border-b border-border py-1.5 pl-2 pr-3">
          <div className="flex items-center gap-1">
            <button type="button" onClick={onClose} aria-label="Back to the list" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-btn text-text hover:bg-accent-tint"><ArrowLeft size={20} /></button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold text-text">{r.party ?? 'Customer'}</p>
              <p className="truncate text-fs-caption text-text-muted">{r.ref}{r.booking ? ` · ${r.booking}` : ''}</p>
            </div>
            <p data-testid="approval-total" className="shrink-0 text-[16px] font-bold tabular-nums text-text"><span className="text-fs-caption font-semibold text-text-muted">{r.currency}</span> {requestTotal(r)}</p>
          </div>
          <button type="button" onClick={() => setMore((v) => !v)} aria-expanded={more} className="flex min-h-9 w-full items-center justify-between gap-2 pl-2 text-left">
            <ApprovalSteps r={r} />
            <span className="flex shrink-0 items-center gap-1 text-fs-caption font-semibold text-accent">{said > 0 && !more && <><MessageSquare size={14} aria-hidden="true" />{said}<span className="sr-only"> comment{said === 1 ? '' : 's'}</span></>}<ChevronDown size={16} className={`text-text-muted transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true" /></span>
            <span className="sr-only">{more ? 'Hide' : 'Show'} who said what</span>
          </button>
          {more && <div className="max-h-[30vh] overflow-y-auto pb-1 pl-2 pt-2"><ApprovalNotes r={r} /></div>}
        </header>
      )}

      {/* Siddharth, 23 Dec: "minimise the side tab showing lists of invoices when i use side by side" */}
      {wide && !full && (
        <div className="flex items-center gap-4 border-b border-border px-3 py-1.5" data-testid="approval-wide">
          <button type="button" onClick={() => onWide?.(false)} className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-btn border border-border px-3 text-fs-table font-semibold text-text hover:bg-accent-tint"><PanelLeftOpen size={16} aria-hidden="true" />Show list</button>
          <p className="min-w-0 truncate text-fs-table text-text-muted"><b className="font-semibold text-text">{r.party ?? 'Customer'}</b> · {r.ref}{r.booking ? ` · ${r.booking}` : ''}</p>
          <ApprovalSteps r={r} className="ml-auto shrink-0 max-xl:hidden" />
          <p className="shrink-0 font-bold tabular-nums text-text max-xl:ml-auto"><span className="text-fs-caption font-semibold text-text-muted">{r.currency}</span> {requestTotal(r)}</p>
        </div>
      )}
      {r.stand_in_for && r.for_me && <p data-testid="approval-stand-in" className="border-b border-border px-3 py-2 text-fs-table text-text md:px-5">{shortName(r.stand_in_for)} is away, so you also give the final yes.</p>}
      {r.status === 'Waiting' && facts}
      {r.status === 'Waiting' && <WhatChanged approvalId={r.id} on={!!r.resent} />}
      {/* Siddharth, 24 Dec: "let me and seema ma'am and capt sir see the faults when we receive it for approval too" */}
      {r.status === 'Waiting' && <ApprovalFaults invoiceId={r.invoice_id} stamp={`${r.id}${again}`} />}
      <PurchaseCompare onSide={onWide} invoiceId={r.invoice_id} phone={full} word={r.doc_kind === 'Proforma' ? 'Proforma' : 'Sales invoice'} sales={(lead) => pdfErr
        ? <>{lead && <div className="flex min-h-11 items-center border-b border-border px-2">{lead}</div>}<div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"><p className="text-fs-body text-text">{pdfErr}</p><Button variant="secondary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div></>
        : <PdfPages blob={blob} name={name} className="flex-1" lead={lead} />} />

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
              {(r.may_take_back ?? (r.sent_by_me && r.status === 'Waiting')) && <Button variant="secondary" disabled={!!busy} onClick={async () => { if (r.status === 'Approved' && !window.confirm('This is approved. Take it back to change it? It then needs all the approvals again.')) return; setBusy('back'); const e = await takeBack(r.id); setBusy(null); if (e) setErr(e); else onDone(`${r.doc_kind} ${r.ref ?? ''} is taken back.`) }}>Take back</Button>}
              {/* the approvers read the PDF here; only the person who made it goes on to the booking to correct it */}
              {(r.ff_id || !r.booking) && r.sent_by_me && <Button variant={toRedo(r) ? 'primary' : 'secondary'} onClick={openInvoice}>Open invoice</Button>}
            </div>
          </div>
        )}
      </footer>
    </section>
  )
}
