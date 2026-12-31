import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, inr, todayIso, useCfsUi, useConfig, useRows } from '../../lib/cfs/core'
import { zohoDeadline } from '../../lib/cfs/financeRows'
import { useZohoNotClosed, type NotClosed } from '../../lib/zohoNotClosed'
import { billCounts } from '../../lib/cfs/money'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { MetricCard } from '../ui/MetricCard'
import { Modal } from '../ui/Modal'
import { YearLedgerCard } from '../yearEnd/YearLedgers'
import { useFinanceAccess } from '../finance/section/financeAccess'
import { FinTable } from '../finance/section/ui'
import { TdsPendingCard } from './FxTds'
import { CfsZohoNotClosed } from './ZohoNotClosed'
import { Card } from './ui'

/** Fedrex 025: the checks on the Finance Overview, as on the RKS one, and the lines Fedrex's own Finance home had before. */
export function FxFinanceChecks() {
  const nav = useNavigate(), a = useFinanceAccess(), admin = useIsAdminView(), { cfs } = useCfsUi()
  const connected = (useConfig().map.zoho_switch ?? 'off') === 'on', zoho = useZohoNotClosed()
  const seeInv = a.see('fin.receivables'), seeBills = a.see('fin.payables'), seeBank = a.see('fin.bank')
  const bills = useRows<{ id: string; partner_code: string | null; status: string | null; total: number; zoho_ref: string | null }>('cfs_bills', { select: 'id, partner_code, status, total, zoho_ref', limit: 20000 })
  const mine = bills.rows.filter((b) => cfs === 'all' || !b.partner_code || b.partner_code === cfs)
  const wait = mine.filter((b) => b.status === 'entered'), loose = mine.filter((b) => billCounts(b) && !b.zoho_ref).length
  const toMatch = zoho.rows?.filter((r) => r.part === 'bank').length
  return (
    <>
      <CfsZohoNotClosed connected={connected} state={zoho} />
      <div className="g12-66 grid empty:hidden" data-testid="fx-finance-checks">
        {(seeInv || seeBills) && <ZohoLateFx rows={zoho.rows} />}
        {seeInv && <Held />}
        <YearLedgerCard />
        {seeBank && zoho.rows && <MetricCard label="Bank lines to match" value={String(toMatch ?? 0)} tone={toMatch ? 'warning' : 'success'} sub={toMatch ? 'Money in or out not matched yet' : 'No line waits'} onOpen={() => nav('/cfs/bank')} testId="fx-bank-to-match" />}
        {seeBills && <MetricCard label="Bills waiting for approval" value={bills.loading ? undefined : String(wait.length)} loading={bills.loading} tone={wait.length ? 'warning' : 'success'} sub={wait.length ? `₹ ${inr(wait.reduce((s, b) => s + Number(b.total), 0))}, not counted here yet` : 'None'} onOpen={() => nav('/cfs/bills')} testId="fx-bills-wait" />}
        {seeBills && <MetricCard label="Purchase bills not linked to Zoho" value={bills.loading ? undefined : String(loose)} loading={bills.loading} tone={loose ? 'warning' : 'success'} sub="Approved bills without a Zoho number" onOpen={() => nav('/cfs/bills')} testId="fx-bills-loose" />}
        {admin && <PaidNoBank />}
        {seeInv && <TdsPendingCard onShowAll={() => nav('/cfs/invoices?tab=reports')} />}
      </div>
    </>
  )
}

interface Late { r: NotClosed; by: string; late: number }
/** Issued invoices, approved notes and approved bills not in Zoho by 15 days or the month's end, whichever comes first. Made from the same list as "Not closed in Zoho". */
function ZohoLateFx({ rows }: { rows: NotClosed[] | null | undefined }) {
  const nav = useNavigate(), [open, setOpen] = useState(false), t = todayIso()
  const all = useMemo(() => (rows ?? []).filter((r) => r.doc_date && (r.part === 'inv_missing' || r.part === 'bill_missing')).map((r): Late => {
    const by = zohoDeadline(r.doc_date!); return { r, by, late: Math.round((Date.parse(t) - Date.parse(by)) / 86_400_000) }
  }), [rows, t])
  if (!rows) return null
  const late = all.filter((x) => x.late > 0), inv = late.filter((x) => x.r.part === 'inv_missing').length, link = (x: Late) => (x.r.part === 'bill_missing' ? `/cfs/bills?bill=${x.r.doc_id}` : x.r.ref ? `/cfs/invoices/${x.r.ref}` : '/cfs/invoices?tab=notes')
  return (
    <>
      <MetricCard label="Not booked in Zoho on time" value={String(late.length)} tone={late.length ? 'danger' : 'success'} testId="fx-zoho-late" onOpen={all.length ? () => setOpen(true) : undefined}
        sub={late.length ? `${inv} invoices and notes, ${late.length - inv} bills. Due within 15 days or the same month` : all.length ? `None late, ${all.length} still to book` : 'Nothing waits'} />
      <Modal wide open={open} onClose={() => setOpen(false)} title="Not booked in Zoho on time" subtitle="Due in Zoho 15 days after the date, or by the last day of that month if that comes first">
        <FinTable title="Not booked in Zoho" rows={all} initialSort={{ col: 'late', desc: true }} href={link} onRow={(x) => nav(link(x))} cols={[
          { key: 'no', label: 'Number', value: (x) => x.r.number }, { key: 'kind', label: 'Type', value: (x) => x.r.doc_kind }, { key: 'party', label: 'Customer or vendor', value: (x) => x.r.party },
          { key: 'date', label: 'Date', value: (x) => x.r.doc_date ?? '' }, { key: 'by', label: 'Due in Zoho by', value: (x) => x.by },
          { key: 'late', label: 'Days late', num: true, value: (x) => Math.max(0, x.late), render: (x) => (x.late > 0 ? <span className="font-medium text-danger">{x.late}</span> : '—') },
          { key: 'amt', label: 'Amount (₹)', num: true, value: (x) => x.r.open_inr, render: (x) => inr(x.r.open_inr) },
        ]} />
      </Modal>
    </>
  )
}

/** Customers' deposits and advances still with us. */
function Held() {
  const nav = useNavigate(), [left, setLeft] = useState<{ kind: string; left_amount: number }[] | null>(null)
  useEffect(() => { let live = true; void supabase.rpc('cfs_advances_left').then(({ data }) => { if (live) setLeft((data as { kind: string; left_amount: number }[] | null) ?? null) }); return () => { live = false } }, [])
  if (!left) return null
  const of = (k: string) => left.filter((x) => x.kind === k && Number(x.left_amount) > 0), sum = (k: string) => of(k).reduce((s, x) => s + Number(x.left_amount), 0), open = () => nav('/cfs/invoices?tab=advances')
  const say = (k: string) => (of(k).length ? `${of(k).length} not given back or used` : 'None in hand')
  return (<>
    <MetricCard label="Security deposits with us" value={`₹ ${inr(sum('deposit'))}`} sub={say('deposit')} onOpen={open} testId="fx-deposits" />
    <MetricCard label="Customer advances in hand" value={`₹ ${inr(sum('advance'))}`} sub={say('advance')} onOpen={open} testId="fx-advances" />
  </>)
}

interface Pay { id: string; day: string; what: string; no: string; party: string; amount: number; ref: string; to: string }
/** Admin: money marked received or paid more than 3 days ago with no bank line tied to it. Cash never has one, so it is left out. */
function PaidNoBank() {
  const nav = useNavigate(), [open, setOpen] = useState(false)
  const old = new Date(Date.parse(todayIso()) - 3 * 86_400_000).toISOString().slice(0, 10)
  const bank = useRows<{ id: string }>('cfs_bank_txns', { select: 'id', limit: 1 })
  const free = (q: any) => q.is('voided_at', null).is('bank_txn_id', null).neq('mode', 'Cash') // eslint-disable-line @typescript-eslint/no-explicit-any
  const rc = useRows<{ id: string; invoice_id: string; received_on: string; mode: string; reference: string | null; amount: number; advance_id: string | null }>('cfs_receipts', { select: 'id, invoice_id, received_on, mode, reference, amount, advance_id', build: free, limit: 20000 })
  const bp = useRows<{ id: string; bill_id: string; paid_on: string; mode: string; reference: string | null; amount: number }>('cfs_bill_payments', { select: 'id, bill_id, paid_on, mode, reference, amount', build: free, limit: 20000 })
  const inv = useRows<{ id: string; invoice_no: string; customer_name: string | null }>('cfs_invoices', { select: 'id, invoice_no, customer_name', limit: 20000 })
  const bills = useRows<{ id: string; bill_no: string; vendor_name: string | null }>('cfs_bills', { select: 'id, bill_no, vendor_name', limit: 20000 })
  const error = bank.error ?? rc.error ?? bp.error ?? inv.error ?? bills.error
  if (error) return <Card title="Paid here, no bank line"><p className="text-[13px] text-mut">Could not be read. Reload the page.</p></Card>
  if (bank.loading || rc.loading || bp.loading || inv.loading || bills.loading) return null
  if (!bank.rows.length) return <MetricCard label="Paid here, no bank line" value="Not known" sub="No bank line is in yet, so payments cannot be compared" testId="fx-no-bank" />
  const i = new Map(inv.rows.map((x) => [x.id, x])), b = new Map(bills.rows.map((x) => [x.id, x]))
  const rows: Pay[] = [
    ...rc.rows.filter((x) => !x.advance_id && x.received_on < old && Number(x.amount) > 0).map((x) => ({ id: x.id, day: x.received_on, what: 'Received', no: i.get(x.invoice_id)?.invoice_no ?? '', party: i.get(x.invoice_id)?.customer_name ?? '', amount: Number(x.amount), ref: x.reference ?? '', to: `/cfs/invoices/${x.invoice_id}` })),
    ...bp.rows.filter((x) => x.paid_on < old && Number(x.amount) > 0).map((x) => ({ id: x.id, day: x.paid_on, what: 'Paid to vendor', no: b.get(x.bill_id)?.bill_no ?? '', party: b.get(x.bill_id)?.vendor_name ?? '', amount: Number(x.amount), ref: x.reference ?? '', to: `/cfs/bills?bill=${x.bill_id}` })),
  ]
  return (
    <>
      <MetricCard label="Paid here, no bank line" value={String(rows.length)} tone={rows.length ? 'warning' : 'success'} sub={rows.length ? `₹ ${inr(rows.reduce((s, r) => s + r.amount, 0))} in payments older than 3 days` : 'Every payment is tied to a bank line'} onOpen={rows.length ? () => setOpen(true) : undefined} testId="fx-no-bank" />
      <Modal wide open={open} onClose={() => setOpen(false)} title="Paid here, no bank line" subtitle="Marked paid more than 3 days ago. Only Admins see this. Match the line on the Bank page.">
        <FinTable title="Paid here, no bank line" rows={rows} initialSort={{ col: 'day', desc: false }} href={(r) => r.to} onRow={(r) => nav(r.to)} cols={[
          { key: 'no', label: 'Invoice or bill', value: (r) => r.no }, { key: 'day', label: 'Date', value: (r) => r.day }, { key: 'what', label: 'What', value: (r) => r.what }, { key: 'party', label: 'Party', value: (r) => r.party },
          { key: 'amt', label: 'Amount (₹)', num: true, value: (r) => r.amount, render: (r) => <b>{inr(r.amount)}</b> }, { key: 'ref', label: 'UTR', value: (r) => r.ref },
        ]} />
      </Modal>
    </>
  )
}

/** The latest payments received, as the old Finance home showed them. */
export function LatestReceipts() {
  const { cfs } = useCfsUi()
  const rc = useRows<{ id: string; invoice_id: string; received_on: string; amount: number; tds_amount: number | null }>('cfs_receipts', { select: 'id, invoice_id, received_on, amount, tds_amount', order: 'received_on', build: (q) => q.is('voided_at', null), limit: 200 })
  const inv = useRows<{ id: string; invoice_no: string; customer_name: string | null; partner_code: string | null }>('cfs_invoices', { select: 'id, invoice_no, customer_name, partner_code', limit: 20000 })
  const of = new Map(inv.rows.map((i) => [i.id, i]))
  const rows = rc.rows.flatMap((r) => { const i = of.get(r.invoice_id); return i && (cfs === 'all' || !i.partner_code || i.partner_code === cfs) ? [{ r, i }] : [] }).slice(0, 6)
  return (
    <Card title="Latest payments received">
      <ul className="space-y-2 text-[13.5px]" data-testid="fx-latest-receipts">
        {rows.map(({ r, i }) => <li key={r.id} className="flex justify-between gap-3"><Link to={`/cfs/invoices/${i.id}`} className="truncate hover:text-acc hover:underline">{i.customer_name} · {i.invoice_no}</Link><span className="whitespace-nowrap text-mut">{fmtDate(r.received_on)} · <b className="text-ink">₹ {inr(Number(r.amount))}</b></span></li>)}
        {!rows.length && <li className="text-mut">{rc.loading || inv.loading ? 'Reading…' : 'No payment recorded yet.'}</li>}
      </ul>
    </Card>
  )
}
