import { useSeesProfit } from '../../lib/cfs/profitView'
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowDownLeft, ArrowUpRight, BadgeIndianRupee, BarChart3, BookOpenCheck, FileCheck2, FileSpreadsheet, Landmark, LayoutDashboard, ReceiptText, ShoppingCart, TrendingUp,
} from 'lucide-react'
import { useAccess } from '../../lib/access'
import { setPageActions } from '../../lib/pageActions'
import { useCfsUi, useConfig, useRows, inr, todayIso } from '../../lib/cfs/core'
import { fxBills, fxInvoices, fxNotes } from '../../lib/cfs/financeFeed'
import { gstByMonth, jobMoney, type FxBill, type FxInv, type FxNote } from '../../lib/cfs/financeRows'
import { useOtherBilling } from '../../lib/cfs/otherBilling'
import { billCounts } from '../../lib/cfs/money'
import { InHero } from '../../components/ui/heroSlot'
import { MetricCard } from '../../components/ui/MetricCard'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { Loading } from '../../components/ui/Loading'
import { Card, ErrorLine, NoAccess, Note } from '../../components/cfs/ui'
import { FxFinanceChecks, LatestReceipts } from '../../components/cfs/FxFinanceChecks'
import { TdsPendingCard } from '../../components/cfs/FxTds'
import { ProfitCards } from '../../components/profit/ProfitCards'
import { FinanceAccessAs, OVERVIEW_STEMS, type FinanceAccess, type FinStem } from '../../components/finance/section/financeAccess'
import { RksFinanceNav, RksPeriodBar, useRksPageTitle, type Group } from '../../components/finance/section/FinanceNav'
import { useFinanceFilters } from '../../components/finance/section/financeFilters'
import { FinTable, RuleNote } from '../../components/finance/section/ui'
import { Form16aPanel } from '../../components/finance/section/Form16aPanel'

const Overview = lazy(() => import('../../components/finance/section/StaffFinance').then((m) => ({ default: m.FinanceOverview })))
const Sales = lazy(() => import('../../components/finance/section/StaffFinance').then((m) => ({ default: m.SalesRegister })))
const Receivables = lazy(() => import('../../components/finance/section/StaffFinance').then((m) => ({ default: m.StaffReceivables })))
const Payables = lazy(() => import('../../components/finance/section/StaffFinance').then((m) => ({ default: m.StaffPayables })))
const Purchases = lazy(() => import('../../components/finance/section/StaffFinance').then((m) => ({ default: m.PurchaseRegister })))
const Office = lazy(() => import('../../components/finance/section/OfficeExpenses').then((m) => ({ default: m.OfficeExpenses })))
const NoDues = lazy(() => import('../../components/finance/section/NoDues').then((m) => ({ default: m.NoDues })))
const ReportsIndex = lazy(() => import('../../components/finance/section/reports').then((m) => ({ default: m.ReportsIndex })))
const Report = lazy(() => import('../../components/finance/section/reports').then((m) => ({ default: m.FinanceReport })))

/**
 * Fedrex Finance, laid out as RKS Finance (Fedrex 025; siddharth, 31 Dec 2026: "make fedrex finance like this too, if anything additional is in finance for fedrex add those
 * things too"). The screens are the RKS ones on Fedrex's own tables (lib/cfs/financeFeed.ts), so a change there reaches both. What Fedrex had besides stays: GST by month and this
 * month, TDS to deposit, bank lines, bills waiting for approval, advances in hand, latest payments, profit by job order and the reports R12 to R16. Profit is for the two people of SQL 3928.
 */
const I = 15
const FX_NAV: Group[] = [
  { title: '', items: [{ path: 'overview', label: 'Overview', icon: <LayoutDashboard size={I} /> }] },
  { title: 'Money in', items: [{ path: 'sales-register', label: 'Sales register', icon: <FileSpreadsheet size={I} /> }, { path: 'receivables', label: 'Receivables', icon: <ArrowDownLeft size={I} /> }] },
  { title: 'Money out', items: [{ path: 'purchases', label: 'Purchases', icon: <ShoppingCart size={I} /> }, { path: 'payables', label: 'Payables', icon: <ArrowUpRight size={I} /> }, { path: 'office-expenses', label: 'Office expenses', icon: <ReceiptText size={I} /> }] },
  { title: 'Bank', items: [{ path: 'bank', label: 'Bank', icon: <Landmark size={I} /> }] },
  { title: 'Tax and compliance', items: [{ path: 'taxes', label: 'Taxes and Form 16A', icon: <BadgeIndianRupee size={I} /> }, { path: 'no-dues', label: 'No-dues certificates', icon: <FileCheck2 size={I} /> }] },
  { title: 'Reports', items: [{ path: 'reports', label: 'All reports', icon: <BarChart3 size={I} /> }] },
  { title: 'Profit', adminOnly: true, items: [{ path: 'profit', label: 'Profit dashboard', icon: <TrendingUp size={I} /> }, { path: 'booking-profit', label: 'Job order profit', icon: <BookOpenCheck size={I} /> }] },
]
const NAV_NO_PROFIT = FX_NAV.filter((g) => !g.adminOnly)
/** Which Fedrex tick opens which part. The database asks the same ticks. */
const KEY: Partial<Record<FinStem, string>> = {
  'fin.receivables': 'cfs.invoices.view', 'fin.sales_register': 'cfs.invoices.view', 'fin.taxes': 'cfs.invoices.view', 'fin.rep.tds': 'cfs.invoices.view',
  'fin.payables': 'cfs.bills.view', 'fin.purchases': 'cfs.bills.view', 'fin.bank': 'cfs.bank.view', 'fin.office': 'cfs.office.view', 'fin.no_dues': 'cfs.nodues.view',
}
const STEM: Record<string, FinStem> = { 'sales-register': 'fin.sales_register', receivables: 'fin.receivables', purchases: 'fin.purchases', payables: 'fin.payables', 'office-expenses': 'fin.office', bank: 'fin.bank', taxes: 'fin.taxes', 'no-dues': 'fin.no_dues' }
/** Links from before 025: /cfs/finance?s=... */
const OLD: Record<string, string> = { home: 'overview', sales: 'sales-register', receivables: 'receivables', payables: 'payables', purchases: 'purchases', bank: 'bank', taxes: 'taxes', profit: 'profit', reports: 'reports' }
const NO_PERIOD = ['no-dues', 'bank', 'receivables', 'payables', 'taxes']

export function CfsFinancePage() {
  const acc = useAccess(), admin = useIsAdminView(), profit = useSeesProfit(), { cfs } = useCfsUi(), { pathname } = useLocation()
  const head = useRksPageTitle(profit ? FX_NAV : NAV_NO_PROFIT)
  const access = useMemo<FinanceAccess>(() => {
    const see = (s: FinStem) => { const k = KEY[s]; return !!k && (admin || acc.can(k)) }
    return { full: admin, loaded: acc.loaded, any: true, see, use: (s) => s !== 'fin.no_dues' || admin || acc.can('cfs.nodues.use') /* a table that shows may be downloaded, as everywhere at Fedrex */ }
  }, [acc, admin])
  const anyOverview = OVERVIEW_STEMS.some((s) => access.see(s))
  const show = (p: string) => (p === 'overview' || p === 'reports' ? anyOverview : p === 'profit' || p === 'booking-profit' ? profit : access.see(STEM[p]))
  const page = (p: string, el: React.ReactNode) => (show(p) ? el : <NoAccess what="this page" />)
  const seg = pathname.replace(/^\/cfs\/finance\/?/, '').split('/')[0]
  const zohoOn = (useConfig().map.zoho_switch ?? 'off') === 'on'
  return (
    <FinanceAccessAs value={access}>
      <div className="flex flex-col gap-4 lg:flex-row lg:gap-7" data-testid="finance-section">
        <RksFinanceNav show={show} admin={profit} nav={FX_NAV} base="/cfs/finance" />
        <div className="min-w-0 flex-1 space-y-4">
          {seg !== 'office-expenses' && <InHero>
            <header className="page-header flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Finance{head.group && <><span className="text-border">/</span><span className={head.adminOnly ? 'text-warning' : ''}>{head.group}</span></>}</p>
                <h1 className="mt-1 text-[24px] font-bold leading-tight tracking-tight text-text">{head.title}</h1>
              </div>
              <div ref={setPageActions} className="flex flex-wrap items-center gap-2">{!NO_PERIOD.includes(seg) && <RksPeriodBar currency={false} />}</div>
            </header>
          </InHero>}
          {!zohoOn && (!seg || seg === 'overview') && <Note tone="amber">Fedrex's Zoho Books is not connected yet. Figures come from the invoices, bills and payments in this app.</Note>}
          {/* another CFS at the top reads everything again */}
          <Suspense key={cfs} fallback={<div className="py-10"><Loading /></div>}>
            <Routes>
              <Route index element={<Start first={FX_NAV.flatMap((g) => g.items).find((i) => show(i.path))?.path} />} />
              <Route path="overview" element={page('overview', <Overview fx={{ checks: <FxFinanceChecks />, more: <><GstNow />{access.see('fin.receivables') && <LatestReceipts />}</> }} />)} />
              <Route path="sales-register" element={page('sales-register', <Sales />)} />
              <Route path="receivables" element={page('receivables', <Receivables />)} />
              <Route path="purchases" element={page('purchases', <><BillsWait /><Purchases /></>)} />
              <Route path="payables" element={page('payables', <><BillsWait /><Payables /></>)} />
              <Route path="office-expenses" element={page('office-expenses', <Office />)} />
              <Route path="bank" element={page('bank', <BankLines />)} />
              <Route path="taxes" element={page('taxes', <Taxes />)} />
              <Route path="no-dues" element={page('no-dues', <NoDues />)} />
              <Route path="reports" element={page('reports', <><ReportsIndex /><CfsReports /></>)} />
              <Route path="reports/:key" element={page('reports', <Report />)} />
              <Route path="profit" element={page('profit', <Profit />)} />
              <Route path="booking-profit" element={page('booking-profit', <JobProfit />)} />
              <Route path="*" element={<Navigate to="/cfs/finance" replace />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    </FinanceAccessAs>
  )
}

/** /cfs/finance opens the first page the person may see; an old ?s= link opens its new page. */
function Start({ first }: { first?: string }) {
  const { search } = useLocation(), p = new URLSearchParams(search), old = OLD[p.get('s') ?? '']
  p.delete('s')
  if (!first) return <Card title="Finance"><p className="text-[13.5px] text-mut">No part of Finance is open to you yet. An Admin can tick Invoices, Bills or Bank for you in Users.</p></Card>
  return <Navigate to={{ pathname: `/cfs/finance/${old ?? first}`, search: p.toString() }} replace />
}

interface Books { inv: FxInv[]; notes: FxNote[]; bills: FxBill[] }
/** Invoices, notes and bills once, for the tax and profit pages. */
function useBooks() {
  const [s, setS] = useState<{ data: Books | null; error: string | null }>({ data: null, error: null })
  useEffect(() => {
    let live = true
    Promise.all([fxInvoices(), fxNotes(), fxBills()]).then(([inv, notes, bills]) => { if (live) setS({ data: { inv, notes, bills: bills.filter(billCounts) }, error: null }) }, () => { if (live) setS({ data: null, error: 'The figures could not be read. Reload the page.' }) })
    return () => { live = false }
  }, [])
  return s
}
const fyFrom = (t: string) => `${Number(t.slice(0, 4)) - (Number(t.slice(5, 7)) >= 4 ? 0 : 1)}-04-01`
const monthWord = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })

function BillsWait() {
  const { cfs } = useCfsUi(), r = useRows<{ id: string; total: number; partner_code: string | null }>('cfs_bills', { select: 'id, total, partner_code', build: (q) => q.eq('status', 'entered'), limit: 20000 })
  const w = r.rows.filter((b) => cfs === 'all' || !b.partner_code || b.partner_code === cfs), one = w.length === 1
  if (!w.length) return null
  return <div className="mb-4"><Note tone="amber">{w.length} bill{one ? '' : 's'} of ₹ {inr(w.reduce((s, b) => s + Number(b.total), 0))} wait{one ? 's' : ''} for approval and {one ? 'is' : 'are'} not counted here. <Link to="/cfs/bills" className="font-semibold underline">Open the bills</Link></Note></div>
}

/** This month's taxable sales and GST, on the Overview. */
function GstNow() {
  const nav = useNavigate(), b = useBooks(), t = todayIso(), m = t.slice(0, 7)
  if (b.error) return <ErrorLine msg={b.error} />
  if (!b.data) return null
  const g = gstByMonth(b.data.inv, b.data.notes, b.data.bills).find((x) => x.month === m), out = g ? g.cgst + g.sgst + g.igst : 0
  const of = new Set(b.data.inv.map((i) => i.id))
  const sales = (from: string) => b.data!.inv.filter((i) => i.invoice_date >= from).reduce((s, i) => s + Number(i.subtotal), 0) + b.data!.notes.filter((n) => n.note_date >= from && of.has(n.invoice_id ?? '')).reduce((s, n) => s + (n.kind === 'credit' ? -1 : 1) * Number(n.amount ?? 0), 0)
  return (
    <div className="g12-66 grid" data-testid="fx-gst-now">
      <MetricCard label="Sales this month, before GST" value={`₹ ${inr(sales(`${m}-01`))}`} sub={`₹ ${inr(sales(fyFrom(t)))} this financial year`} onOpen={() => nav('/cfs/finance/sales-register')} />
      <MetricCard label="GST this month" value={`₹ ${inr(g?.net ?? 0)}`} sub={`₹ ${inr(out)} on sales less ₹ ${inr(g?.input ?? 0)} on bills`} onOpen={() => nav('/cfs/finance/taxes')} />
    </div>
  )
}

function Taxes() {
  const nav = useNavigate(), b = useBooks(), from = fyFrom(todayIso())
  const rows = useMemo(() => (b.data ? gstByMonth(b.data.inv, b.data.notes, b.data.bills) : []), [b.data])
  const tds = b.data?.bills.filter((x) => x.bill_date >= from).reduce((s, x) => s + Number(x.tds_amount ?? 0), 0) ?? 0
  const col = (key: 'cgst' | 'sgst' | 'igst' | 'input' | 'net', label: string) => ({ key, label, num: true, value: (r: (typeof rows)[number]) => r[key], render: (r: (typeof rows)[number]) => (key === 'net' ? <b>{inr(r[key])}</b> : inr(r[key])) })
  return (
    <div className="space-y-4" data-testid="fx-taxes">
      <ErrorLine msg={b.error} />
      {!b.data && !b.error ? <Loading /> : b.data && <>
        <FinTable title="GST by month" rows={rows} empty="Nothing yet." initialSort={{ col: 'm', desc: true }} cols={[{ key: 'm', label: 'Month', value: (r) => r.month, render: (r) => monthWord(r.month) }, col('cgst', 'CGST on sales'), col('sgst', 'SGST on sales'), col('igst', 'IGST on sales'), col('input', 'GST on bills (input)'), col('net', 'Net payable')]} />
        <RuleNote>Approved credit and debit notes are counted in the month of the note. Only approved bills give input GST.</RuleNote>
        <div className="g12-66 grid">
          <MetricCard label="TDS to deposit on this year's bills" value={`₹ ${inr(tds)}`} sub="Cut from vendors since April" onOpen={() => nav('/cfs/bills')} testId="fx-tds-deposit" />
          <TdsPendingCard onShowAll={() => nav('/cfs/invoices?tab=reports')} />
        </div>
      </>}
      <Form16aPanel />
    </div>
  )
}

function BankLines() {
  const nav = useNavigate(), r = useRows<{ id: string; txn_date: string; narration: string | null; debit: number; credit: number; match_status: string | null }>('cfs_bank_txns', { select: 'id, txn_date, narration, debit, credit, match_status', order: 'txn_date', limit: 2000 })
  const free = (x: { match_status: string | null }) => !x.match_status || x.match_status === 'none' || x.match_status === 'suggested', n = r.rows.filter(free).length
  const word = (s: string | null) => (s === 'approved' ? 'Matched' : s === 'rejected' ? 'Rejected' : s === 'suggested' ? 'Suggested' : 'Not matched')
  return (
    <div className="space-y-4" data-testid="fx-bank-lines">
      <ErrorLine msg={r.error} />
      <MetricCard label="Bank lines to match" value={r.loading ? undefined : String(n)} loading={r.loading} tone={n ? 'warning' : 'success'} sub="Lines are matched on the Bank page" onOpen={() => nav('/cfs/bank')} />
      <FinTable title="Bank lines" rows={r.rows} empty={r.loading ? 'Reading…' : 'No bank lines yet.'} initialSort={{ col: 'd', desc: true }} onRow={() => nav('/cfs/bank')} cols={[
        { key: 'd', label: 'Date', value: (x) => x.txn_date }, { key: 'n', label: 'Narration', value: (x) => x.narration ?? '' },
        { key: 'in', label: 'Money in', num: true, value: (x) => Number(x.credit), render: (x) => (Number(x.credit) ? inr(Number(x.credit)) : '') }, { key: 'out', label: 'Money out', num: true, value: (x) => Number(x.debit), render: (x) => (Number(x.debit) ? inr(Number(x.debit)) : '') },
        { key: 'm', label: 'Match', value: (x) => word(x.match_status) },
      ]} />
    </div>
  )
}

/** Fedrex's own reports, below the shared ones. */
function CfsReports() {
  const l: [string, string, string][] = [
    ['/cfs/reports?r=r13', 'R13 Customer outstanding', 'With ageing'], ['/cfs/reports?r=r14', 'R14 Vendor payable', 'With ageing'], ['/cfs/reports?r=r15', 'R15 Customer activity', 'What each customer moved and was billed'],
    ['/cfs/reports?r=r16', 'R16 Sales register', 'In the CFS format'], ['/cfs/reports?r=r12', 'R12 Unbilled cargo', 'Containers without an invoice'], ['/cfs/invoices?tab=reports', 'Invoice reports', 'Status, TDS declarations, no payment received'],
  ]
  return (
    <section className="mt-7" data-testid="fx-cfs-reports">
      <h3 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">CFS reports</h3>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {l.map(([to, a, b]) => <Link key={to} to={to} className="flex items-center gap-3 rounded-[12px] border border-border bg-surface px-4 py-3.5 transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md"><span className="min-w-0 flex-1"><b className="block text-[13px] text-text">{a}</b><span className="block truncate text-[11.5px] text-text-muted">{b}</span></span></Link>)}
      </div>
    </section>
  )
}

function useJobMoney(from: string, to: string) {
  const b = useBooks(), other = useOtherBilling(true), { cfs } = useCfsUi()
  const jo = useRows<{ id: string; jo_no: string; customer_name: string | null; partner_code: string | null }>('cfs_job_orders', { select: 'id, jo_no, customer_name, partner_code', limit: 20000 })
  const m = useMemo(() => {
    if (!b.data || jo.loading) return null
    const of = new Map(jo.rows.map((j) => [j.id, j.partner_code]))
    return jobMoney({ ...b.data, other: other.rows.filter((o) => { const c = of.get(o.job_order_id); return cfs === 'all' || !c || c === cfs }), jobs: jo.rows }, from, to)
  }, [b.data, other.rows, jo.rows, jo.loading, cfs, from, to])
  return { m, error: b.error ?? jo.error ?? other.error }
}
const total = (m: NonNullable<ReturnType<typeof useJobMoney>['m']>) => { const s = (k: 'billed' | 'bills' | 'other') => m.rows.reduce((t, r) => t + r[k], 0); const billed = s('billed') + m.loose.billed, cost = s('bills') + s('other') + m.loose.bills; return { billed, cost, profit: billed - cost } }

function Profit() {
  const nav = useNavigate(), f = useFinanceFilters(), { m, error } = useJobMoney(f.query.from, f.query.to), t = m && total(m), open = () => nav({ pathname: '/cfs/finance/booking-profit', search: f.qs })
  return (
    <div className="space-y-4" data-testid="fx-profit">
      <ProfitCards />
      <ErrorLine msg={error} />
      <div className="g12-66 grid xl:grid-cols-3">
        <MetricCard label="Billed so far, before GST" value={t ? `₹ ${inr(t.billed)}` : undefined} loading={!t} sub={f.label} onOpen={open} />
        <MetricCard label="CFS bills and other billing" value={t ? `₹ ${inr(t.cost)}` : undefined} loading={!t} sub={f.label} onOpen={open} />
        <MetricCard label="Profit so far" value={t ? `₹ ${inr(t.profit)}` : undefined} loading={!t} tone={t && t.profit < 0 ? 'danger' : 'success'} sub="Unfinished job orders included, by document date" onOpen={open} testId="fx-profit-so-far" />
      </div>
    </div>
  )
}

function JobProfit() {
  const nav = useNavigate(), f = useFinanceFilters(), { m, error } = useJobMoney(f.query.from, f.query.to)
  if (error) return <ErrorLine msg={error} />
  if (!m) return <Loading />
  const t = total(m), link = (r: { id: string }) => `/cfs/job-orders/${r.id}?tab=invoicing`
  const col = (key: 'billed' | 'bills' | 'other' | 'profit', label: string) => ({ key, label, num: true, value: (r: (typeof m.rows)[number]) => r[key], render: (r: (typeof m.rows)[number]) => (key === 'profit' ? <b className={r.profit < 0 ? 'text-danger' : 'text-success'}>{inr(r.profit)}</b> : inr(r[key])) })
  return (
    <div className="space-y-3" data-testid="fx-job-profit">
      <FinTable title="Job order profit" subtitle={[f.label]} rows={m.rows} href={link} onRow={(r) => nav(link(r))} empty="No job order was billed in this period." initialSort={{ col: 'profit', desc: true }}
        total={m.rows.length ? { no: 'Total', billed: inr(t.billed - m.loose.billed), bills: inr(m.rows.reduce((s, r) => s + r.bills, 0)), other: inr(m.rows.reduce((s, r) => s + r.other, 0)), profit: inr(m.rows.reduce((s, r) => s + r.profit, 0)) } : undefined}
        cols={[{ key: 'no', label: 'Job order', value: (r) => r.no }, { key: 'c', label: 'Customer', value: (r) => r.customer }, { key: 'cfs', label: 'CFS', value: (r) => r.cfs ?? '' }, col('billed', 'Billed'), col('bills', 'CFS bills'), col('other', 'Other billing'), col('profit', 'Profit')]} />
      <RuleNote>Before GST, by the date of each document. Unfinished job orders are included.{m.loose.billed || m.loose.bills ? ` Not on a job order: ₹ ${inr(m.loose.billed)} billed and ₹ ${inr(m.loose.bills)} of bills.` : ''}</RuleNote>
    </div>
  )
}
