import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../../components/ui/Button'
import { PdfPages } from '../../components/ui/PdfPages'
import { fmtDayTime } from '../../components/ui/format'
import { ApprovalBoard, ApprovalRowShell, type ReviewProps } from '../../components/approvals/ApprovalBoard'
import { ChangesFold, DecideBar, ReviewFrame } from '../../components/approvals/ReviewFrame'
import { ApprovalNotes, ApprovalSteps } from '../../components/invoicing/ApprovalSteps'
import { fedrexPdf, useFedrexCompany } from '../../components/cfs/FxPdf'
import { useCan } from '../../components/cfs/ui'
import { FxPurchaseCompare, PurchaseLine } from '../../components/cfs/FxPurchase'
import { supabase } from '../../lib/supabaseClient'
import { inr, useCfsUi } from '../../lib/cfs/core'
import { fedrexInvoiceDoc } from '../../lib/cfs/fedrexDoc'
import { callName, cameBack, decideProforma, proformaChanges, proformaRequests, standing, takeBackProforma, type FxRequest } from '../../lib/cfs/proformaApproval'

/** Invoice approvals of Fedrex: the screen of RKS (ApprovalBoard), with one yes in place of three. Tap a proforma: its PDF opens with Approve, Reject and a comment. */
export function CfsInvoiceApprovalsPage() {
  const { cfs } = useCfsUi()
  const split = useCallback((all: FxRequest[]) => {
    const rows = all.filter((r) => cfs === 'all' || r.cfs === cfs)
    const you = rows.filter((r) => r.for_me || (r.sent_by_me && cameBack(r)))
    return { you, waiting: rows.filter((r) => r.status === 'Waiting' && !r.for_me), done: rows.filter((r) => r.status !== 'Waiting' && !you.includes(r)) }
  }, [cfs])
  return (
    <ApprovalBoard<FxRequest> key={cfs} title="Invoice approvals" subtitle="Proformas only. One yes is enough, from any of the approvers." name="cfs-invapproval.tab" listLabel="Proformas" read={proformaRequests} split={split}
      missing="This proforma is not waiting any more."
      empty={{
        you: ['Nothing needs you', 'A proforma shows here when you can approve it, or when one you sent comes back.'],
        waiting: ['Nothing is waiting for anyone else', 'Proformas you cannot decide show here until an approver does.'],
        done: ['No decisions yet', 'Approved and rejected proformas are kept here with the comments.'],
      }}
      problem={(e) => (/could not find|does not exist|schema cache/i.test(e) ? 'Invoice approvals are not switched on yet.' : e)}
      row={({ r, on, onOpen }) => <ApprovalRowShell key={r.id} r={r} on={on} onOpen={onOpen} party={r.party ?? 'Customer'} end={<>₹ {inr(r.total)}</>} line={<>{r.ref}{r.booking ? ` · ${r.booking}` : ''} · {r.cfs}</>}
        steps={<ApprovalSteps r={r} />} bad={r.status === 'Rejected' || r.status === 'Changed'} good={r.status === 'Approved'} state={r.status !== 'Waiting' ? standing(r) : on ? '' : fmtDayTime(r.sent_at)} notes={<ApprovalNotes r={r} />} />}
      review={(p) => <Review key={p.r.id} {...p} />} />
  )
}

function Review({ r, full, wide, onWide, onClose, onDone }: ReviewProps<FxRequest>) {
  const nav = useNavigate(); const can = useCan(); const fx = useFedrexCompany()
  const [data, setData] = useState<{ inv: Record<string, unknown>; lines: unknown[]; conts: unknown[]; jo: { jo_no: string; jo_type: string } | null } | null>(null)
  const [blob, setBlob] = useState<Blob | null>(null)
  const [pdfErr, setPdfErr] = useState(''); const [err, setErr] = useState(''); const [comment, setComment] = useState('')
  const [busy, setBusy] = useState<'yes' | 'no' | 'back' | null>(null); const [again, setAgain] = useState(0)

  useEffect(() => {
    let live = true
    setData(null); setBlob(null); setPdfErr('')
    void (async () => {
      const [a, b, c] = await Promise.all([supabase.from('cfs_invoices').select('*').eq('id', r.invoice_id).maybeSingle(), supabase.from('cfs_invoice_lines').select('*').eq('invoice_id', r.invoice_id).order('sr'), supabase.from('cfs_invoice_containers').select('*').eq('invoice_id', r.invoice_id).order('sr')])
      const inv = a.data as Record<string, unknown> | null
      if (!inv || a.error || b.error || c.error) { if (live) setPdfErr('The proforma could not be read.'); return }
      const j = inv.job_order_id ? await supabase.from('cfs_job_orders').select('jo_no, jo_type').eq('id', inv.job_order_id as string).maybeSingle() : null
      if (live) setData({ inv, lines: b.data ?? [], conts: c.data ?? [], jo: (j?.data as { jo_no: string; jo_type: string } | null) ?? null })
    })().catch(() => { if (live) setPdfErr('The proforma could not be read.') })
    return () => { live = false }
  }, [r.id, r.seen, r.status, r.invoice_id, again])

  const doc = useMemo(() => (!data || fx.loading ? null : fedrexInvoiceDoc({ ...(data.inv as unknown as Parameters<typeof fedrexInvoiceDoc>[0]), jo_no: data.jo?.jo_no ?? null, jo_type: data.jo?.jo_type ?? null }, data.lines as Parameters<typeof fedrexInvoiceDoc>[1], data.conts as Parameters<typeof fedrexInvoiceDoc>[2], fx.co,
    fx.partner(data.inv.partner_code as string))), [data, fx.loading, fx.co]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!doc) return
    let live = true
    fedrexPdf(doc).then((b) => { if (live) setBlob(b) }, () => { if (live) setPdfErr('The PDF could not be made.') })
    return () => { live = false }
  }, [doc])

  const changes = useMemo(() => (r.before ? proformaChanges(r.before.said, r.said) : []), [r.before, r.said])
  const act = async (ok: boolean) => {
    setBusy(ok ? 'yes' : 'no'); setErr('')
    const { done, error } = await decideProforma(r, ok, comment)
    setBusy(null)
    if (error || !done) { setErr(error ?? 'That did not go through. Try again.'); return }
    onDone(done.result === 'closed' ? `Proforma ${r.ref ?? ''}: ${done.message ?? 'it is no longer waiting.'}` : done.result === 'approved' ? `Proforma ${r.ref ?? ''} is approved. It can go to the customer.` : `Proforma ${r.ref ?? ''} is rejected. It goes back to ${callName(r.sent_by ?? 'Accounts')}${comment.trim() ? ' with your comment' : ''}.`)
  }
  const back = async () => { setBusy('back'); const e = await takeBackProforma(r.id); setBusy(null); if (e) setErr(e); else onDone(`Proforma ${r.ref ?? ''} is taken back.`) }
  return (
    <ReviewFrame r={r} what="Proforma" party={r.party ?? 'Customer'} line={<>{r.ref}{r.booking ? ` · ${r.booking}` : ''}</>} end={<>₹ {inr(r.total)}</>} full={full} wide={wide} onWide={onWide} onClose={onClose} footer={<>
      {err && <p role="alert" className="text-fs-body font-medium text-danger">{err}</p>}
      {r.for_me ? <DecideBar comment={comment} onComment={setComment} busy={busy} onReject={() => void act(false)} onApprove={() => void act(true)} blocked={pdfErr ? 'Open the proforma first' : !blob ? 'The proforma is still opening' : null} />
        : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-fs-body font-medium text-text">{standing(r)}{cameBack(r) ? '. Correct it if needed and send it again.' : ''}</p>
            <div className="flex gap-2">
              {r.may_take_back && <Button variant="secondary" disabled={!!busy} onClick={() => void back()}>{busy === 'back' ? 'One moment…' : 'Take back'}</Button>}
              {can('cfs.invoices.view') && <Button variant={cameBack(r) ? 'primary' : 'secondary'} onClick={() => nav(`/cfs/invoices/${r.invoice_id}`)}>Open proforma</Button>}
            </div>
          </div>
        )}
    </>}>
      {r.status === 'Waiting' && r.old_dates && <p className="border-b border-border px-3 py-2 text-fs-table font-medium text-danger md:px-5">Customs counts or container dates changed after this proforma was made. Its charges may be old.</p>}
      {r.status === 'Waiting' && r.before && <ChangesFold list={changes} at={r.before.at} />}
      {data && <PurchaseLine invoiceId={r.invoice_id} lines={data.lines as { charge_code: string | null; description: string; amount: number }[]} boxes={(data.conts as { container_no: string }[]).map((c) => c.container_no)} />}
      <FxPurchaseCompare invoiceId={r.invoice_id} phone={full} onSide={onWide} main={(lead) => pdfErr ? <>{lead && <div className="flex min-h-11 items-center border-b border-border px-2">{lead}</div>}<div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center"><p className="text-fs-body text-text">{pdfErr}</p><Button variant="secondary" onClick={() => setAgain((n) => n + 1)}>Try again</Button></div></>
        : <PdfPages blob={blob} name={r.ref ?? 'proforma'} className="flex-1" lead={lead} />} />
    </ReviewFrame>
  )
}
