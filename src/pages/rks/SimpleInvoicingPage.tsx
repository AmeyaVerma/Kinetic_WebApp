import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CheckCircle2, ChevronDown, FileText } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useMdView, useSimpleView } from '../../lib/simpleView'
import { useBackState } from '../../lib/backState'
import { fmtDate } from '../../lib/dates'
import { approvalList, canPreApprove, type ApprovalRequest } from '../../lib/invoiceApprovals'
import { daysLate, outstandingByCustomer, owedAmount, type OwedCustomer, type OwedInvoice, type OwedRow } from '../../lib/outstandingByCustomer'
import { loadBookings, type OpsBooking } from '../../components/ops/data'
import { useOpsRole } from '../../components/ops/role'
import { PageHeader } from '../../components/ui/PageHeader'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Loading } from '../../components/ui/Loading'
import { EmptyState } from '../../components/ui/EmptyState'
import { CreditNotesForDoCard } from '../../components/invoicing/CreditNoteYes'
import { TdsPendingCard, useTdsPending } from '../../components/finance/TdsPending'
import { KycRequestsCard } from '../../components/kyc/KycBlock'
import { DecideFacts } from '../../components/md/DecideFacts'
import { useCompanyReport } from '../../components/ops/useCompanyReport'
import { useRoom } from '../../components/approvals/useRoom'
import { ApprovalReview } from '../../components/invoicing/ApprovalReview'
import { InvoicePdfView } from '../../components/invoicing/InvoicePdfView'
import { useWideReview } from './useWideReview'
import { useApprovalPlay } from './useApprovalPlay'
import type { ApprovalPlay } from '../../lib/doneMotion'
import { ApprovalRow, InvoiceApprovalsPage } from './InvoiceApprovalsPage'

/**
 * Invoicing for the MD, on the simple view (Siddharth, 22 Dec): "his invoicing should only show approvals needed , outstanding(per customer,
 * and total) as a drop down per customer so he can see which invoice is pending( only pdfs)". Two cards and nothing else: the invoices that
 * wait for him, and what customers owe. A customer opens to their unpaid invoices; an invoice opens its PDF, for reading only.
 * It stands at the approvals address, so the menu, the number on it and the approval notices all lead here.
 */
export function RksInvoiceApprovals() {
  const { admin } = useOpsRole()
  const simple = useSimpleView()
  if (!admin) return <StaffApprovalLink />
  return simple ? <SimpleInvoicingPage /> : <InvoiceApprovalsPage />
}

/**
 * Siddharth, 22 Dec: "why does sudarshan see the invoice approvals list like we do? show him only the option to send for approval". Staff
 * have no approvals page: a notice or old link to one request opens that invoice in its booking; anything else goes to Accounts.
 */
function StaffApprovalLink() {
  const nav = useNavigate()
  const open = useSearchParams()[0].get('open')
  useEffect(() => {
    if (!open) { nav('/accounts', { replace: true }); return }
    void approvalList().then(({ rows }) => {
      const r = rows.find((x) => x.id === open)
      nav(r?.ff_id ? `/freight/${r.ff_id}?tab=invoicing&invoice=${r.invoice_id}` : '/accounts', { replace: true })
    }, () => nav('/accounts', { replace: true }))
  }, [open, nav])
  return null
}

const PHONE = '(max-width: 1023px)'
function usePhone() {
  const [p, setP] = useState(() => window.matchMedia(PHONE).matches)
  useEffect(() => { const m = window.matchMedia(PHONE); const f = () => setP(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return p
}
const notOn = (m: string) => /could not find|does not exist|schema cache/i.test(m)

export function SimpleInvoicingPage() {
  const tdsDue = useTdsPending(), [tdsOpen, setTdsOpen] = useState(false)
  const [asks, setAsks] = useState<ApprovalRequest[] | null>(null)
  const [askErr, setAskErr] = useState('')
  const [owed, setOwed] = useState<OwedRow[] | null>(null)
  const [owedErr, setOwedErr] = useState('')
  const [said, setSaid] = useState('')
  // Siddharth, 22 Dec: each outstanding invoice also shows the booking's line, container numbers and POL to POD (read once; if it fails the rows simply stay as before)
  const [books, setBooks] = useState<Map<string, OpsBooking>>(new Map())
  useEffect(() => {
    let on = true
    void loadBookings().then((b) => { if (on) setBooks(new Map(b.map((x) => [x.ref, x]))) }, () => undefined)
    return () => { on = false }
  }, [])
  const [openCust, setOpenCust] = useBackState<string[]>('md-invoicing.open', [])
  const [sp, setSp] = useSearchParams()
  const phone = usePhone()
  // the MD view (F160): beside a proforma, what the customer also owes and the booking's freight margin; and KYC requests, which any Admin decides
  const md = useMdView()
  const report = useCompanyReport(md)
  const facts = (r: ApprovalRequest) => (md ? <DecideFacts r={r} out={out} report={report} /> : undefined)

  // a list that is already on screen stays there when a later read fails (a phone that lost its signal)
  const load = useCallback(async (withRows?: (list: ApprovalRequest[]) => void) => {
    const [a, o] = await Promise.all([approvalList(), supabase.rpc('rks_invoice_report', { p_include_test: false })])
    setAskErr(a.error ?? ''); setAsks((was) => (a.error ? was ?? [] : a.rows))
    if (!a.error) withRows?.(a.rows)
    setOwedErr(o.error?.message ?? ''); setOwed((was) => (o.error ? was : (o.data as OwedRow[] | null) ?? []))
  }, [])
  useEffect(() => {
    void load()
    const again = () => { if (document.visibilityState === 'visible') void load() }
    const t = setInterval(again, 60_000)
    document.addEventListener('visibilitychange', again)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again) }
  }, [load])

  const mine = useMemo(() => (asks ?? []).filter((r) => r.for_me || canPreApprove(r)), [asks])
  // SQL 2930 (Siddharth, 23 Dec): everything waiting on him is above, the checkers done or not; here is what he approved ahead, until they do
  const early = useMemo(() => (asks ?? []).filter((r) => r.can_comment && r.pre_at), [asks])
  const out = useMemo(() => (owed ? outstandingByCustomer(owed) : null), [owed])
  const openId = sp.get('open'); const pdfId = sp.get('pdf')
  // a notice can point at a request he has decided since, so an open request is looked for among all of them
  const ask = useMemo(() => (asks ?? []).find((r) => r.id === openId) ?? null, [asks, openId])
  const pdf = useMemo(() => {
    for (const c of out?.customers ?? []) { const inv = c.invoices.find((i) => i.id === pdfId); if (inv) return { inv, customer: c.name } }
    return null
  }, [out, pdfId])

  // the open invoice is a step in the browser's history, so Back on a phone closes it and stays on the list
  const nav = useNavigate()
  const stepped = useRef(false)
  const show = (what: { open: string } | { pdf: string }) => { setSaid(''); stepped.current = phone && !openId && !pdfId; setSp(what, { replace: !stepped.current }) }
  const close = () => { if (stepped.current) { stepped.current = false; nav(-1) } else setSp({}, { replace: true }) }
  const row = useApprovalPlay()
  const done = async (r: ApprovalRequest, line: string, play?: ApprovalPlay, sheet?: () => void, stay?: boolean) => {
    if (stay) { setSaid(line); if (!openId) setSp({ open: r.id }, { replace: true }); await load(); return }
    const at = mine.findIndex((x) => x.id === r.id)
    let plays = false
    setSaid(line); close(); await load(play && ((list) => { plays = row.start('mine', at, r, list, play, sheet) })); if (!plays) sheet?.(); window.scrollTo({ top: 0 })
  }
  const waiting = row.rowsOf('mine', mine)

  // while an invoice fills the phone screen the page behind does not scroll
  const covers = phone && !!(ask || pdf)
  useEffect(() => {
    if (!covers) return
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = was }
  }, [covers])

  // a laptop has the invoice beside the lists: the one picked, else the first that waits for him
  const besideAsk = ask ?? (pdf ? null : mine[0] ?? null)
  const { wide, onWide, panel } = useWideReview(besideAsk?.id)
  const room = useRoom(true)
  const toggle = (k: string) => setOpenCust((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
  return (
    <div className="space-y-4">
      <PageHeader title="Invoicing" />
      {said && <p role="status" data-testid="approval-said" className="m-drop flex items-start gap-2 rounded-card border border-border bg-surface px-4 py-3 text-fs-body font-medium text-text shadow-card"><CheckCircle2 size={18} className="mt-px shrink-0 text-ok" aria-hidden="true" />{said}</p>}
      <div ref={room} className={`grid grid-cols-1 gap-4 lg:items-start ${wide ? '' : 'lg:grid-cols-[minmax(340px,430px)_minmax(0,1fr)]'}`}>
        <div className={`min-w-0 space-y-4 ${wide ? 'lg:hidden' : ''}`}>
          {md && <KycRequestsCard />}
          <CreditNotesForDoCard />
          {!!tdsDue?.length && <button type="button" aria-expanded={tdsOpen} data-testid="md-tds" onClick={() => setTdsOpen(!tdsOpen)} className="flex min-h-11 w-full items-center gap-2 rounded-card border border-border bg-surface px-4 text-left text-[13px] font-semibold text-text shadow-card"><span className={`rkc-pill rkc-pill-${tdsDue.some((r) => r.days > 0) ? 'danger' : 'warn'}`}>{tdsDue.length}</span>{tdsDue.length === 1 ? 'TDS declaration pending' : 'TDS declarations pending'}<ChevronDown size={15} aria-hidden="true" className={`ml-auto shrink-0 text-text-muted transition-transform ${tdsOpen ? 'rotate-180' : ''}`} /></button>}
          {tdsOpen && <TdsPendingCard rows={tdsDue} />}
          {/* until the approvals are switched on in the database this card is not there at all */}
          {!notOn(askErr) && (
            <Card className="overflow-hidden" data-testid="md-approvals">
              <h2 className="flex items-center gap-2 border-b border-border px-4 py-3 text-fs-section font-semibold text-text">Approvals needed
                {mine.length > 0 && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1.5 text-[12px] font-bold leading-none text-white">{mine.length}</span>}
              </h2>
              {asks === null ? <div className="py-8"><Loading /></div>
                : askErr ? <Problem text="The invoices waiting for you could not be read." onAgain={() => load()} />
                  : waiting.length === 0 ? <p className="px-4 py-5 text-fs-body text-text-muted">No invoice is waiting for you.</p>
                    : <ul className="divide-y divide-[color:var(--row-line)]" ref={row.box} data-testid="approval-list">{waiting.map(({ r, play }) => <ApprovalRow key={r.id} r={r} play={play} on={!play && !phone && besideAsk?.id === r.id} onOpen={() => show({ open: r.id })} />)}</ul>}
            </Card>
          )}
          {early.length > 0 && (
            <Card className="overflow-hidden" data-testid="md-with-checkers">
              <h2 className="border-b border-border px-4 py-3 text-fs-section font-semibold text-text">Pre-approved by you <span className="text-fs-table font-normal text-text-muted">final once the checkers approve</span></h2>
              <ul className="divide-y divide-[color:var(--row-line)]">{early.map((r) => <ApprovalRow key={r.id} r={r} on={!phone && besideAsk?.id === r.id} onOpen={() => show({ open: r.id })} />)}</ul>
            </Card>
          )}
          <Card className="overflow-hidden" data-testid="md-outstanding">
            <div className="border-b border-border px-4 py-3">
              <h2 className="text-fs-section font-semibold text-text">Outstanding</h2>
              {out?.totals.map((t) => (
                <div key={t.currency} className="mt-1 [&+&]:mt-3" data-testid={`owed-${t.currency}`}>
                  <p className="text-[26px] font-bold leading-tight tabular-nums text-text"><span className="text-[14px] font-semibold text-text-muted">{t.currency}</span> {owedAmount(t.currency, t.due)}</p>
                  {t.overdue > 0 && <p className="text-fs-table font-semibold tabular-nums text-danger">{t.overdue >= t.due ? 'All of it is overdue' : `${owedAmount(t.currency, t.overdue)} is overdue`}</p>}
                  <dl className="mt-1.5 space-y-0.5 text-fs-table text-text-muted">
                    {t.tax > 0 && <Split label="Tax invoices" v={owedAmount(t.currency, t.tax)} />}
                    {t.proforma > 0 && <Split label="Proformas, not paid yet" v={owedAmount(t.currency, t.proforma)} />}
                  </dl>
                </div>
              ))}
            </div>
            {!out ? (owedErr ? <Problem text="The outstanding invoices could not be read." onAgain={() => load()} /> : <div className="py-10"><Loading /></div>)
              : out.customers.length === 0 ? <EmptyState title="Nothing is outstanding" hint="Every invoice is paid in full." />
                : <ul className="divide-y divide-[color:var(--row-line)]">{out.customers.map((c) => <Customer key={c.key} c={c} books={books} open={openCust.includes(c.key)} on={phone ? null : pdfId} onToggle={() => toggle(c.key)} onPdf={(i) => show({ pdf: i.id })} />)}</ul>}
          </Card>
        </div>
        {!phone && (
          <div ref={panel} className={`sticky top-4 scroll-mt-2 ${wide ? 'h-[calc(100vh-1.5rem)] min-h-[380px]' : 'h-[var(--room,calc(100vh-11rem))]'}`}>
            {besideAsk ? <ApprovalReview key={besideAsk.id} r={besideAsk} facts={facts(besideAsk)} wide={wide} onWide={onWide} full={false} onClose={close} onDone={(...a) => void done(besideAsk, ...a)} />
              : pdf ? <InvoicePdfView key={pdf.inv.id} inv={pdf.inv} customer={pdf.customer} full={false} onClose={close} />
                : <Card className="flex h-full items-center justify-center"><EmptyState title="Pick an invoice to see its PDF" hint="Open a customer on the left, then an invoice." /></Card>}
          </div>
        )}
      </div>
      {/* drawn on the page itself, not inside a card, so nothing around it can cut it off on a phone */}
      {covers && createPortal(ask ? <ApprovalReview key={ask.id} r={ask} facts={facts(ask)} full onClose={close} onDone={(...a) => void done(ask, ...a)} />
        : pdf && <InvoicePdfView key={pdf.inv.id} inv={pdf.inv} customer={pdf.customer} full onClose={close} />, document.body)}
    </div>
  )
}

/** Line, POL to POD, shipper and container numbers of the invoice's booking (22 Dec): two lines, nothing when the booking is not known. */
function Lane({ b }: { b: OpsBooking | undefined }) {
  if (!b) return null
  const boxes = b.containerNos.length > 2 ? `${b.containerNos.slice(0, 2).join(', ')} +${b.containerNos.length - 2} more` : b.containerNos.join(', ')
  return <span data-testid="owed-lane">
    <span className="block truncate text-fs-table text-text-muted">{[b.line || 'Line not set', `${b.pol || 'POL'} to ${b.pod || 'POD'}`].join(' · ')}</span>
    <span className="block truncate text-fs-table text-text-muted">{b.shipper ? `Shipper: ${b.shipper}` : 'Shipper not set'}</span>
    <span className="block truncate text-fs-table text-text-muted">{boxes ? `Container ${boxes}` : 'No container no. yet'}</span>
  </span>
}
function Split({ label, v }: { label: string; v: string }) {
  return <div className="flex justify-between gap-3"><dt>{label}</dt><dd className="font-medium tabular-nums text-text-2">{v}</dd></div>
}
function Problem({ text, onAgain }: { text: string; onAgain: () => Promise<void> }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4"><p role="alert" className="text-fs-body text-danger">{text}</p><Button variant="secondary" size="sm" onClick={() => void onAgain()}>Try again</Button></div>
}

function Customer({ c, books, open, on, onToggle, onPdf }: { c: OwedCustomer; books: Map<string, OpsBooking>; open: boolean; on: string | null; onToggle: () => void; onPdf: (i: OwedInvoice) => void }) {
  const n = c.invoices.length
  return (
    <li>
      <button type="button" onClick={onToggle} aria-expanded={open} data-testid="owed-customer" className="flex min-h-[60px] w-full items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-surface-head">
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-3">
            <span className="line-clamp-2 min-w-0 text-[15px] font-semibold leading-snug text-text">{c.name}</span>
            <span className="shrink-0 text-right text-[15px] font-semibold leading-snug tabular-nums text-text">{c.due.map((d) => <span key={d.currency} className="block"><span className="text-fs-caption text-text-muted">{d.currency}</span> {owedAmount(d.currency, d.amount)}</span>)}</span>
          </span>
          <span className="mt-0.5 block text-fs-table text-text-muted">{n} invoice{n === 1 ? '' : 's'}{c.oldest > 0 && <> · <span className="font-medium text-danger">{n > 1 ? `up to ${daysLate(c.oldest)}` : daysLate(c.oldest)}</span></>}</span>
        </span>
        <ChevronDown size={18} aria-hidden="true" className={`shrink-0 text-text-muted transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="m-drop divide-y divide-[color:var(--row-line)] border-t border-[color:var(--row-line)] bg-surface-head">
          {c.invoices.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => onPdf(i)} data-testid="owed-invoice" aria-current={on === i.id ? 'true' : undefined} aria-label={`Open the PDF of ${i.doc} ${i.ref}`} className={`flex min-h-[56px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors ${on === i.id ? 'bg-accent-tint' : 'hover:bg-accent-tint'}`}>
                <FileText size={18} aria-hidden="true" className="shrink-0 text-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-fs-body font-semibold text-text">{i.ref}</span>
                  <span className="block truncate text-fs-table text-text-muted">{i.doc}{i.booking && i.booking !== i.ref ? ` · ${i.booking}` : ''}</span>
                  <Lane b={i.booking ? books.get(i.booking) : undefined} />
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-fs-body font-semibold tabular-nums text-text"><span className="text-fs-caption text-text-muted">{i.currency}</span> {owedAmount(i.currency, i.balance)}</span>
                  <span className={`block text-fs-table ${i.days > 0 ? 'font-medium text-danger' : 'text-text-muted'}`}>{i.days > 0 ? daysLate(i.days) : i.due ? `Due ${fmtDate(i.due)}` : ''}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
