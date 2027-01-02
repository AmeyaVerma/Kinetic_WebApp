import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../ui/Button'
import { PdfPages } from '../ui/PdfPages'
import { DecideFacts } from '../md/DecideFacts'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import type { Outstanding } from '../../lib/outstandingByCustomer'
import { PurchaseCompare } from './PurchaseCompare'
import { ApprovalFaults } from './InvoiceFaults'
import { WhatChanged } from './WhatChanged'
import { buildInvoicePdf } from './InvoicePdfButton'
import { useSettled } from '../approvals/useSettled'
import { BIG_BUTTON as big, DecideBar, ReviewFrame, type ApproveWho } from '../approvals/ReviewFrame'
import { fmtDate } from '../../lib/dates'
import { playMoment } from '../../lib/moments'
import type { ApprovalPlay } from '../../lib/doneMotion'
import { commentOn, decide, decisionLine, preApprove, requestTotal, shortName, stateLine, takeBack, toRedo, turnOf, type ApprovalRequest } from '../../lib/invoiceApprovals'

/**
 * One invoice to approve (Siddharth, 22 Dec: "he should get a request which should open the invoice pdf when he clicks, then presses on
 * approve/reject and has the option to put a comment too"). The PDF fills the screen; Approve, Reject and the comment stay at the bottom.
 */
export function ApprovalReview({ r, onClose, onDone, full, wide = false, onWide, out }: { r: ApprovalRequest; /** the MD view: what the customers owe, for DecideFacts */ out?: Outstanding | null; onClose: () => void; onDone: (line: string, /** what its row in the list then plays */ play?: ApprovalPlay, /** shows the stamped sheet: once the row has played, so the one does not cover the other */ sheet?: () => void, /** more can be decided on it: it stays open */ stay?: boolean) => void; /** fills the phone screen */ full: boolean; /** side by side: the page has folded its list away, so this says whose invoice it is */ wide?: boolean; onWide?: (on: boolean) => void }) {
  const nav = useNavigate(), admin = useIsAdminView()
  const [blob, setBlob] = useState<Blob | null>(null)
  const [name, setName] = useState('invoice')
  const [err, setErr] = useState('')
  const [pdfErr, setPdfErr] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState<'yes' | 'no' | 'back' | 'say' | 'pre' | null>(null)
  const [again, setAgain] = useState(0)
  const settled = useSettled()
  // on a laptop they stand in the bar over the invoice; where that bar has tabs, or is narrow, on a line of their own
  const facts = r.status === 'Waiting' && admin, [tabs, setTabs] = useState(false)
  // what was pressed stays pressed until the list is read again: the decided one is still on screen for a moment
  useEffect(() => { setBusy(null) }, [r])
  // SQL 4044: for whom the decision is given: oneself, or an approver chosen from the list. One's own approval never counts for anybody else.
  const [forStep, setForStep] = useState(0)
  const [told, setTold] = useState('')
  const may = r.may_for ?? [], mine = r.for_me
  const step = may.includes(forStep) ? forStep : 0
  const me = r.people.find((p) => !may.includes(p.step) && !(p.step === 3 && !r.stand_in_for))
  const forName = step ? shortName(r.people.find((p) => p.step === step)?.name ?? '') : ''
  useEffect(() => { setTold('') }, [r.id])

  useEffect(() => {
    let live = true
    setBlob(null); setPdfErr(''); setErr(''); setComment('')
    // a draft waiting as a Tax Invoice is shown as the Tax Invoice it will become
    buildInvoicePdf(r.invoice_id, false, r.doc_kind === 'Tax Invoice' && !r.final).then(
      (x) => { if (live) { setBlob(x.blob); setName(x.name) } },
      (e: unknown) => { if (live) setPdfErr(e instanceof Error && e.name === 'TdsLetterBlock' ? e.message : 'The invoice PDF could not be made.') })
    return () => { live = false }
  }, [r.id, r.invoice_id, r.doc_kind, r.final, again])

  const act = async (yes: boolean) => {
    if (!mine && !step) { setErr('Choose who you decide for first.'); return }
    setBusy(yes ? 'yes' : 'no'); setErr('')
    const { done, error } = await decide(r, yes, comment, step || null)
    if (error || !done) { setBusy(null); setErr(error ?? 'That did not go through. Try again.'); return }
    const play = yes && done.result === 'approved' ? 'final' : yes && done.result === 'next' ? 'own' : undefined
    // more to decide here: the invoice stays open for the next approval
    if (yes && done.result === 'next' && r.may_for) { const line = decisionLine(r, done, comment, forName); setTold(line); setComment(''); setForStep(0); setBusy(null); onDone(line, undefined, undefined, true); return }
    onDone(decisionLine(r, done, comment, forName), play, play && (() => playMoment('approved', play === 'final' ? 'Approved by everyone' : 'Approved by you', `${r.doc_kind} ${done.number ?? r.ref ?? ''}`.trim())))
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
    if (error) { setBusy(null); setErr(error) } else onDone(`${r.doc_kind} ${r.ref ?? ''}: ${text}`, on ? 'pre' : undefined)
  }
  const maker = shortName(r.sent_by ?? 'Accounts')
  const waitFor = `${turnOf(r).map((p) => shortName(p.name)).join(' and ')} ${turnOf(r).length > 1 ? 'have' : 'has'}`
  // Siddharth, 29 Dec: "a drop down for siddharth, seema or capt khurana in approval": inside the Approve button, no bar of its own
  const who: ApproveWho | undefined = r.may_for ? {
    value: step, onPick: (n) => { setForStep(n); setErr('') },
    options: [...r.people].sort((a, b) => Number(b === me) - Number(a === me)).map((p) => {
      const self = p === me, value = self ? 0 : p.step
      return { value, name: shortName(p.name), note: p.decision ? 'Approved' : self && !mine ? 'Not your turn' : !self && !may.includes(p.step) ? 'After both checkers' : '', off: !!p.decision || (self ? !mine : !may.includes(p.step)) }
    }),
  } : undefined
  const openInvoice = () => nav(r.ff_id ? `/freight/${r.ff_id}?tab=invoicing&invoice=${r.invoice_id}` : `/accounts?invoice=${r.invoice_id}`)
  return (
    <ReviewFrame r={r} what={r.doc_kind} party={r.party ?? 'Customer'} line={<>{r.ref}{r.booking ? ` · ${r.booking}` : ''}</>} end={<><span className="text-fs-caption font-semibold text-text-muted">{r.currency}</span> {requestTotal(r)}</>} full={full} wide={wide} onWide={onWide} onClose={onClose} footer={<>
        {err && <p role="alert" className="text-fs-body font-medium text-danger">{err}</p>}
        {told && full && <p role="status" data-testid="approval-told" className="text-fs-table font-medium text-ok">{told}</p>}
        {mine || may.length ? (
          <DecideBar who={who} comment={comment} onComment={setComment} busy={busy} onReject={() => void act(false)} onApprove={() => void act(true)} blocked={pdfErr ? 'Open the invoice first' : !blob ? 'The invoice is still opening' : !mine && !step ? 'Choose the approver first' : null} busyWhy="The invoice is still opening"
            rejecting={<><b className="font-semibold">Reject {r.ref ?? 'this proforma'}?</b> {maker} is told{comment.trim() ? ', with your comment' : '. You wrote no comment'}.</>} />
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
                    <Button className={`${big} whitespace-nowrap !px-3`} disabled={!!busy || !settled || (!blob && !pdfErr) || !!pdfErr} why={pdfErr ? 'Open the invoice first' : !blob ? 'The invoice is still opening' : 'One moment, this one has just opened'} onClick={() => void ahead(true)} data-testid="approval-pre">{busy === 'pre' ? 'Saving…' : 'Pre-approve'}</Button>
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
      </>}>
      {r.stand_in_for && r.for_me && <p data-testid="approval-stand-in" className="border-b border-border px-3 py-2 text-fs-table text-text md:px-5">{shortName(r.stand_in_for)} is away, so you also give the final yes.</p>}
      {facts && (full || wide || tabs) && <DecideFacts r={r} out={out} />}
      {r.status === 'Waiting' && <WhatChanged approvalId={r.id} on={!!r.resent} />}
      {/* Siddharth, 24 Dec: "let me and seema ma'am and capt sir see the faults when we receive it for approval too" */}
      {/* the maker of a rejected one sees them too, read with his own rights: often that is why it came back, and a comment is not always written */}
      {(r.status === 'Waiting' || (r.sent_by_me && toRedo(r))) && <ApprovalFaults invoiceId={r.invoice_id} stamp={`${r.id}${again}`} />}
      <PurchaseCompare onTabs={setTabs} onSide={onWide} invoiceId={r.invoice_id} phone={full} word={r.doc_kind === 'Proforma' ? 'Proforma' : 'Sales invoice'} sales={(lead) => pdfErr
        ? <>{lead && <div className="flex min-h-11 items-center border-b border-border px-2">{lead}</div>}<div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"><p className="text-fs-body text-text">{pdfErr}</p><Button variant="secondary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div></>
        : <PdfPages blob={blob} name={name} className="flex-1" lead={lead ?? (facts && !full && !wide && !tabs ? <DecideFacts inBar r={r} out={out} /> : undefined)} />} />
    </ReviewFrame>
  )
}
