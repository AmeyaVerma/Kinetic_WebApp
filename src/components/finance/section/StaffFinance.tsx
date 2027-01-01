import { useSeesProfit } from '../../../lib/cfs/profitView'
import { DepositsCard } from '../../deposits/Deposits'
import { LiquidBack } from '../../ui/Liquid'
import { CompanySummary } from '../../figures/CompanySummary'
import { useBackState } from '../../../lib/backState'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, FileSpreadsheet, Search, X } from 'lucide-react'
import { Bars, Panel, RankBars, VIZ } from '../../reports/ops/Charts'
import { monthShort } from '../../reports/ops/opsReportData'
import { amountIn } from '../shared'
import { useFinanceFilters } from './financeFilters'
import { useFinanceAccess } from './financeAccess'
import { ageColors, FeedView, FinTable, RuleNote, splitLabel, useFeed, type FinCol } from './ui'
import { BillBookingCell, useBillLinks, type BillLinks } from './BillBookingLink'
import { ALL_FROM, ALL_TO, staffAp, staffAr, staffArWithGroup, staffReceipts, zohoLate } from './staffFinanceApi'
import { useSimpleView } from '../../../lib/simpleView'
import { useCompanyKind } from '../../../lib/company'
import { featureOn, useFeature } from '../../../lib/features'
import { heldWords, customersOwe, type CustomersOwe } from '../../../lib/customersOwe'
import { OWED_WORD } from '../../../lib/companyReport'
import { ZohoLateCard } from './ZohoLateCard'
import { ZohoOpenCard } from './ZohoOpenCard'
import { ZohoNotClosedCard } from './ZohoNotClosedCard'
import { YearLedgerCard } from '../../yearEnd/YearLedgers'
import { PaidNoBankCard } from './PaidNoBankCard'
import { MetricCard } from '../../ui/MetricCard'
import { AdminOnlyTag } from '../../ui/AdminOnlyTag'
import { useKlApart } from './useKlApart'
import { fp, fxWord, isFx } from './fxFinance'
import { bankToMatch } from './bankToMatch'
import {
  AGE_BUCKETS, ageing, arParts, isGroupCompany, byParty, collectionSpeed, daysLate, bucketOf, dueByWeek, fyQuarter, inr, inrShort, monthsBetween, perMonth, registerTotals, zohoDocUrl,
  STAFF_REPORTS, type AgeBucket, type Ageing, type ApDoc, type ArDoc, type PartyBalance, type Receipt,
} from './staffFinanceCalc'

/**
 * RKS Finance for staff (Ameya, 19 Dec): "make a screen for finance that shows the important things to staff too while the gp is hidden",
 * "each card, report, button should be pressable". Overview, Sales register, Receivables (debtors), Payables (creditors), Purchase register
 * and the reports below. Every list comes from SQL 1980, which has no sell rate, rebate, cost line, GP or margin. Sales and purchase TOTALS
 * are Admin only ("sales and purchase total only for admin"): staff see the documents and their counts; receivable and payable balances
 * (debtors, creditors) are shown to staff. The page is open to Admins and to the staff an Admin ticks (Ameya: him and Sudarshan).
 */

const splitOf = <T,>(rows: T[], get: (r: T) => { currency: string; amount: number }) =>
  rows.reduce<Record<string, number>>((o, r) => { const g = get(r); o[g.currency] = (o[g.currency] ?? 0) + g.amount; return o }, {})

/* ── small pieces ────────────────────────────────────────────────────────────── */

/** A headline card: the whole card is a button that opens what the number counts. */
export function KpiCard({ label, value, sub, color, onOpen, tone, active }: { label: string; value: ReactNode; sub?: ReactNode; color: string; onOpen?: () => void; tone?: 'bad' | 'good'; active?: boolean }) {
  // card review (20 Dec): the one card style
  return <MetricCard label={label} value={value} sub={sub} color={color} onOpen={onOpen} active={active} tone={tone === 'bad' ? 'danger' : tone === 'good' ? 'success' : undefined} />
}

/** Open balances by age as one bar; each part, and each chip under it, filters the list. */
export function AgeStrip({ data, active, onPick, money = true }: { data: Ageing[]; active?: AgeBucket | 'overdue' | null; onPick?: (b: AgeBucket | 'overdue' | null) => void; money?: boolean }) {
  const total = data.reduce((s, d) => s + (money ? d.inr : d.count), 0), AGE_COLORS = ageColors(useCompanyKind())
  return (
    <div className="space-y-2.5">
      <div className="m-scale-x flex h-3.5 w-full overflow-hidden rounded-full bg-surface-head">
        {data.map((d, i) => {
          const v = money ? d.inr : d.count
          return v > 0 ? <button key={d.bucket} type="button" title={`${d.bucket}: ${money ? inr(d.inr) : d.count}`} onClick={() => onPick?.(active === d.bucket ? null : d.bucket)}
            className={`h-full transition-opacity ${active && active !== d.bucket && !(active === 'overdue' && i > 0) ? 'opacity-30' : ''}`} style={{ width: `${(v / Math.max(total, 1)) * 100}%`, background: AGE_COLORS[i] }} /> : null
        })}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {data.map((d, i) => (
          <button key={d.bucket} type="button" onClick={() => onPick?.(active === d.bucket ? null : d.bucket)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] transition-colors ${active === d.bucket || (active === 'overdue' && i > 0) ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:bg-surface-head'}`}>
            <span className="h-2 w-2 rounded-full" style={{ background: AGE_COLORS[i] }} />{d.bucket}
            <b className="font-mono font-semibold text-text">{money ? inrShort(d.inr) : d.count}</b>
            <span className="text-text-muted">· {d.count}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Seg<K extends string>({ value, options, onChange }: { value: K; options: [K, string][]; onChange: (k: K) => void }) {
  return (
    <span className="inline-flex rounded-btn border border-border bg-surface p-0.5" role="group">
      {options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
        className={`rounded px-3 py-1 text-[12px] font-medium ${value === k ? 'bg-accent text-accent-ink shadow-sm' : 'text-text-2 hover:text-text'}`}>{l}</button>)}
    </span>
  )
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative inline-flex items-center">
      <Search size={13} className="absolute left-2.5 text-text-muted" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="w-64 rounded-input border border-border bg-surface py-1.5 pl-8 pr-2 text-[12px] text-text" />
    </label>
  )
}

function Chip({ children, onClear }: { children: ReactNode; onClear: () => void }) {
  return <span className="inline-flex items-center gap-1 rounded-full bg-accent-tint px-2.5 py-1 text-[12px] text-accent">{children}<button type="button" aria-label="Clear" onClick={onClear}><X size={12} /></button></span>
}

const StatusPill = ({ s }: { s: string }) => {
  const tone = s === 'Paid' ? 'text-success border-current' : s === 'Overdue' ? 'text-danger border-current' : s === 'Part paid' ? 'text-warning border-current' : 'text-text-2 border-border'
  return <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] ${tone}`}>{s}</span>
}

/** Freight and NVOCC bookings have their own pages: a Kinetic row with a booking and no freight job is NVOCC. */
const place = (ff: string | null | undefined) => (ff === null && featureOn('finance_nvocc') ? 'nvocc' : 'freight')
/** Where a document's row goes: its booking in the ERP, else the document in Zoho. */
function useOpenDoc() {
  const nav = useNavigate()
  return (d: { src?: 'erp' | 'zoho'; kind: 'invoice' | 'bill'; doc_id: string; booking_ref: string | null; ff_shipment_id?: string | null }) => {
    if (isFx()) return nav(d.kind === 'bill' ? `/cfs/bills?bill=${d.doc_id}` : `/cfs/invoices/${d.doc_id}`)
    if (d.booking_ref) nav(`/${place(d.ff_shipment_id)}/${encodeURIComponent(d.booking_ref.split(', ')[0]!)}${d.src === 'erp' ? '?tab=invoicing' : ''}`)
    else if (d.src !== 'erp') window.open(zohoDocUrl(d.kind, d.doc_id), '_blank', 'noopener')
  }
}

/** ?party= and ?age= on the address, so a card or a bar opens the list already filtered and the back button works. */
function useListParams() {
  const [params, setParams] = useSearchParams()
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }) }
  const age = params.get('age') as AgeBucket | 'overdue' | null
  return { party: params.get('party'), age: age === 'overdue' || AGE_BUCKETS.includes(age as AgeBucket) ? age : null, view: params.get('view'), set }
}
const inAge = (late: number, age: AgeBucket | 'overdue' | null) => !age || (age === 'overdue' ? late > 0 : bucketOf(late) === age)
const matches = (q: string, ...xs: (string | null | undefined)[]) => !q || xs.some((x) => (x ?? '').toLowerCase().includes(q.toLowerCase()))

/* ── Overview ────────────────────────────────────────────────────────────────── */

/** A white figure on the coloured band at the top of the Overview; the whole figure is a button when it opens something. */
function BandFigure({ label, value, sub, big, onOpen }: { label: string; value: ReactNode; sub?: ReactNode; big?: boolean; onOpen?: () => void }) {
  const inner = (
    <>
      <p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/65">{label}{onOpen && <ArrowUpRight size={12} className="opacity-60 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" />}</p>
      <p className={`mt-1 truncate font-bold tabular-nums leading-tight ${big ? 'text-[34px] sm:text-[40px]' : 'text-[22px] text-white/95 sm:text-[26px]'}`}>{value}</p>
      {sub && <p className="mt-1 text-[12px] text-white/75">{sub}</p>}
    </>
  )
  return onOpen ? <button type="button" onClick={onOpen} className="group min-w-0 rounded-[10px] text-left outline-none focus-visible:ring-2 focus-visible:ring-white/70">{inner}</button> : <div className="min-w-0">{inner}</div>
}

/** One line in "Needs a look": a coloured dot, what it is, how much, and where it goes. */
function AttentionRow({ tone, title, detail, value, onOpen }: { tone: 'bad' | 'warn' | 'ok'; title: string; detail: string; value: string; onOpen: () => void }) {
  const dot = tone === 'bad' ? 'bg-danger' : tone === 'warn' ? 'bg-warning' : 'bg-success'
  return (
    <li>
      <button type="button" onClick={onOpen} className="group flex w-full items-center gap-3 rounded-[10px] px-3 py-2.5 text-left transition-colors hover:bg-surface-head">
        <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
        <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-text">{title}</span><span className="block truncate text-[11.5px] text-text-muted">{detail}</span></span>
        <span className="shrink-0 font-mono text-[13px] font-semibold text-text">{value}</span>
        <ArrowUpRight size={14} className="shrink-0 text-text-muted transition group-hover:text-accent" />
      </button>
    </li>
  )
}

/** A clean white card with a title line, used for each block of the Overview. */
function Card({ title, action, children, className = '' }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`overflow-hidden rounded-[14px] border border-border bg-surface ${className}`}>
      <header className="flex items-center justify-between gap-2 px-5 pt-4"><h3 className="text-[14px] font-semibold text-text">{title}</h3>{action}</header>
      <div className="px-5 pb-5 pt-3">{children}</div>
    </section>
  )
}
const CardLink = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button type="button" onClick={onClick} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-accent hover:underline">{children}<ArrowUpRight size={12} /></button>

/** Big tiles for the most used reports: each opens its report. */
const OVERVIEW_REPORTS: { key: string; label: string; what: string; color: string }[] = [
  { key: 'receivables-ageing', label: 'Receivables ageing', what: 'Who owes what, by age', color: 'var(--viz-1)' },
  { key: 'payments-due', label: 'Payments due', what: 'Bills week by week', color: 'var(--viz-5)' },
  { key: 'payments-received', label: 'Payments received', what: 'Every receipt with UTR', color: 'var(--viz-3)' },
  { key: 'collection-speed', label: 'Collection speed', what: 'Days each customer takes', color: 'var(--viz-8)' },
  { key: 'creditors', label: 'Creditors', what: 'Vendor balances', color: 'var(--viz-2)' },
  { key: 'tds-deducted', label: 'TDS by customers', what: 'By customer and quarter', color: 'var(--viz-6)' },
]

/** `fx`: Fedrex's own cards. `checks` take the place of the checks made of Zoho and freight, `more` stands above the reports. */
export function FinanceOverview({ fx }: { fx?: { checks: ReactNode; more: ReactNode } } = {}) {
  const f = useFinanceFilters()
  const a = useFinanceAccess(), profit = useSeesProfit(), both = a.full && (!isFx() || profit) // Fedrex: sales beside purchases is the profit
  const nav = useNavigate()
  const go = (path: string, extra?: Record<string, string>) => { const p = new URLSearchParams(f.qs); for (const [k, v] of Object.entries(extra ?? {})) p.set(k, v); nav({ pathname: path, search: p.toString() }) }
  const seeAr = a.see('fin.receivables'), seeAp = a.see('fin.payables'), seeSales = a.see('fin.sales_register'), seeBuy = a.see('fin.purchases')
  const fy = useMemo(() => { const y = Number(f.today.slice(0, 4)), m = Number(f.today.slice(5, 7)); const st = m >= 4 ? y : y - 1; return { from: `${st}-04-01`, to: `${st + 1}-03-31` } }, [f.today])
  const none = Promise.resolve({ state: 'ready' as const, data: [], source: 'erp' as const, asOf: '' })
  const openAr = useFeed(() => (seeAr ? staffAr('open', ALL_FROM, ALL_TO) : none), [seeAr])
  const openAp = useFeed(() => (seeAp ? staffAp('open', ALL_FROM, ALL_TO) : none), [seeAp])
  const sales = useFeed(() => (seeSales ? staffAr('period', fy.from, f.today) : none), [seeSales, fy.from, f.today])
  const buys = useFeed(() => (seeBuy ? staffAp('period', fy.from, f.today) : none), [seeBuy, fy.from, f.today])
  const receipts = useFeed(() => (seeAr ? staffReceipts(fy.from, f.today) : none), [seeAr, fy.from, f.today])
  // 2100 (Ameya, 19 Dec): invoices and purchases not booked in Zoho within 15 days or the same month
  const late = useFeed(() => ((seeSales || seeBuy) && !fx ? zohoLate() : none), [seeSales, seeBuy])
  const zohoList = useFeature('zoho_open_list') // SQL 3679: RKS; Kinetic once its own Zoho is connected
  const simple = useSimpleView() // 22 Dec: no Zoho or bank matching work on the MD's Overview
  const seeBank = a.see('fin.bank') && !simple && !fx, rks = useCompanyKind() === 'rks'
  const [bank, setBank] = useState<{ lines: number; accounts: number } | null | undefined>(undefined)
  useEffect(() => { if (!seeBank) return; let live = true; void bankToMatch(a.full).then((r) => { if (live) setBank(r) }); return () => { live = false } }, [seeBank, a.full])
  const ready = <T,>(x: { state: string; data?: T } | undefined): T | null => (x?.state === 'ready' ? (x as { data: T }).data : null)
  const ar = ready<ArDoc[]>(openAr), ap = ready<ApDoc[]>(openAp), sl = ready<ArDoc[]>(sales), bl = ready<ApDoc[]>(buys), rc = ready<Receipt[]>(receipts)
  const kin = useCompanyKind() === 'kinetic', apart = useKlApart(kin, a.full, fy.from, f.today), noZoho = kin && apart?.zoho === false
  const sum = (xs: number[]) => xs.reduce((t, v) => t + v, 0)
  const dots = '…'
  const inPeriod = (d: string | null) => !!d && d >= f.query.from && d <= f.query.to
  const periodWord = f.label.split(' (')[0].toLowerCase()
  const months = monthsBetween(fy.from, f.today.slice(0, 7) + '-01')
  const arAge = ar ? ageing(ar, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today) : null
  const apAge = ap ? ageing(ap, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today) : null
  const debtors = ar ? byParty(ar, (r) => ({ party: r.party, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today) : null
  const creditors = ap ? byParty(ap, (r) => ({ party: r.vendor, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today) : null
  const weekEnd = new Date(Date.parse(f.today + 'T00:00:00Z') + 6 * 86_400_000).toISOString().slice(0, 10)
  const dueWeek = ap ? ap.filter((r) => { const d = r.due_date ?? r.doc_date ?? ''; return d >= f.today && d <= weekEnd }) : null
  const periodReceipts = rc?.filter((r) => inPeriod(r.received_on)) ?? null
  const collected = periodReceipts ? splitOf(periodReceipts, (r) => ({ currency: r.currency, amount: r.amount })) : null
  const collectedText = collected ? (Object.keys(collected).length > 1 ? splitLabel(collected) : inrShort(collected.INR ?? Object.values(collected)[0] ?? 0)) : dots
  const owedOver90 = arAge ? arAge[4] : null
  const avgDays = rc && rc.length ? Math.round(sum(rc.map((r) => r.days_to_collect ?? 0)) / rc.length) : null

  return (
    <div className="space-y-4" data-testid="finance-money-overview">
      {/* the band: where the money stands right now */}
      <section className="we-band px-6 py-6 sm:px-8">
        <LiquidBack />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12.5px] font-medium text-white/80">Where the money stands today</p>
          <span className="rounded-full bg-white/15 px-3 py-1 text-[11.5px] font-medium">{seeSales ? `${sl?.length ?? 0} invoices and ${bl?.length ?? 0} bills this financial year` : 'Open balances, all dates'}</span>
        </div>
        <div className="relative mt-5 grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
          {seeAr && <BandFigure big label="Customers owe us" value={ar ? inrShort(sum(ar.map((r) => r.balance_inr))) : dots}
            sub={ar ? `${ar.length} open invoices · ${debtors?.length ?? 0} customers${rks && ar.some((r) => r.doc_kind === 'Proforma') ? ', unpaid proformas included' : ''}` : undefined} onOpen={() => go(fp('/finance/receivables'))} />}
          {seeAp && <BandFigure big label="We owe vendors" value={noZoho && ap && !ap.length ? 'Not known' : ap ? inrShort(sum(ap.map((r) => r.balance_inr))) : dots}
            sub={noZoho && !ap?.length ? 'Nothing open on the invoices entered here. Zoho bills are not connected' : noZoho ? `${ap!.length} vendor and port invoices entered here. Zoho bills are not connected` : ap ? `${ap.length} open bills · ${creditors?.length ?? 0} vendors` : undefined} onOpen={() => go(fp('/finance/payables'))} />}
          {seeAr && <BandFigure label={`Collected, ${periodWord}`} value={collectedText}
            sub={periodReceipts ? `${periodReceipts.length} payments recorded` : undefined} onOpen={() => go(fp('/finance/reports/payments-received'))} />}
          {seeAr && <BandFigure label="Days to collect" value={avgDays == null ? 'None yet' : `${avgDays} days`} sub={fxWord('From the approved proforma, average this year', 'From the invoice date, average this year')} onOpen={() => go(fp('/finance/reports/collection-speed'))} />}
        </div>
      </section>

      {/* siddharth, 30 Dec: ocean freight, gross, net and profit after tax, Admins only */}
      <CompanySummary only="profit" />

      {/* the checks, two beside each other (kr/126) */}
      {fx ? fx.checks : <div className="g12-66 grid empty:hidden" data-testid="finance-checks">
        {/* kr/109: everything not closed in Zoho, with its list */}
        {!simple && <ZohoNotClosedCard />}
        {/* kr/140: customers' security deposits, first those still with us after the empty return */}
        {!simple && <DepositsCard />}
        {/* 2100: what is not booked in Zoho on time; a click opens the list */}
        {(seeSales || seeBuy) && !simple && <ZohoLateCard feed={late} seeInvoices={seeSales} seeBuys={seeBuy} />}
        {/* kr/110: every customer's ledger at the year end */}
        {!simple && <YearLedgerCard />}
        {/* card review (20 Dec): bank lines still to match in Zoho; opens the Bank page on those lines */}
        {seeBank && bank !== null && (
          <MetricCard label="Bank lines to match" value={bank?.lines.toLocaleString('en-IN')} loading={bank === undefined} tone={bank && bank.lines ? 'warning' : 'success'}
            sub={bank ? (bank.lines ? `In ${bank.accounts} account${bank.accounts === 1 ? '' : 's'}, not yet matched in Zoho` : 'Every line is matched') : undefined}
            onOpen={() => go(fp('/finance/bank'), bank?.lines ? { only: 'unmatched' } : undefined)} testId="fin-bank-to-match" />
        )}
        {/* F138: paid here, still open in Zoho; hidden for people who may not see Zoho */}
        {!simple && zohoList && <ZohoOpenCard />}
        {/* SQL 3666: marked paid, but not in the bank after 3 days; Admins only */}
        {!simple && <PaidNoBankCard isAdmin={a.full} />}
      </div>}

      {/* Admin only: the totals and profit Ameya keeps for Admins */}
      {both && (seeSales || seeBuy) && (
        <section className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-[14px] border border-warning/40 bg-surface px-5 py-3.5" style={{ borderColor: 'color-mix(in srgb, var(--warning) 45%, transparent)' }}>
          <AdminOnlyTag />
          <button type="button" onClick={() => go(fp('/finance/sales-register'), { p: 'this-fy' })} className="text-left"><span className="block text-[11px] text-text-muted">{kin || fx ? 'Sales this FY, with GST' : 'Sales this FY'}</span><b className="font-mono text-[17px] text-text">{sl ? inrShort(sum(sl.map((r) => r.total_inr))) : dots}</b>{!!apart?.old && <span className="block text-[11.5px] text-text-muted" data-testid="fin-old-left-out">{apart.old} older {apart.old === 1 ? 'invoice' : 'invoices'} from the old ERP not counted. The MIS counts them</span>}</button>
          <button type="button" onClick={() => go(fp('/finance/purchases'), { p: 'this-fy' })} className="text-left"><span className="block text-[11px] text-text-muted">{kin || fx ? 'Purchases this FY, with GST' : 'Purchases this FY'}</span><b className="font-mono text-[17px] text-text">{noZoho && bl && !bl.length ? 'Not known' : bl ? inrShort(sum(bl.map((r) => r.total_inr))) : dots}</b></button>
          <span className="ml-auto flex flex-wrap gap-3">
            <CardLink onClick={() => go(fp('/finance/profit'))}>Profit dashboard</CardLink>
            <CardLink onClick={() => go(fp('/finance/booking-profit'))}>{fxWord('Booking profit', 'Job order profit')}</CardLink>
          </span>
        </section>
      )}

      <div className="g12-66 grid">
        {/* what needs someone today */}
        <Card title="Needs a look">
          <ul className="-mx-3 divide-y divide-border">
            {seeAr && arAge && <AttentionRow tone={sum(arAge.slice(1).map((x) => x.inr)) > 0 ? 'bad' : 'ok'} title="Overdue from customers"
              detail={`${sum(arAge.slice(1).map((x) => x.count))} invoices past their due date`} value={inrShort(sum(arAge.slice(1).map((x) => x.inr)))} onOpen={() => go(fp('/finance/receivables'), { age: 'overdue' })} />}
            {seeAr && owedOver90 && owedOver90.count > 0 && <AttentionRow tone="bad" title="Over 90 days late" detail={`${owedOver90.count} invoices; chase these first`} value={inrShort(owedOver90.inr)}
              onOpen={() => go(fp('/finance/receivables'), { age: 'Over 90 days' })} />}
            {seeAp && dueWeek && <AttentionRow tone={dueWeek.length ? 'warn' : 'ok'} title="Bills due in the next 7 days" detail={`${dueWeek.length} bills to pay this week`}
              value={inrShort(sum(dueWeek.map((r) => r.balance_inr)))} onOpen={() => go(fp('/finance/reports/payments-due'))} />}
            {seeAp && apAge && <AttentionRow tone={sum(apAge.slice(1).map((x) => x.inr)) > 0 ? 'warn' : 'ok'} title="Bills already overdue" detail={`${sum(apAge.slice(1).map((x) => x.count))} bills past their due date`}
              value={inrShort(sum(apAge.slice(1).map((x) => x.inr)))} onOpen={() => go(fp('/finance/payables'), { age: 'overdue' })} />}
            {seeAr && debtors && debtors[0] && <AttentionRow tone="warn" title={`Biggest debtor: ${debtors[0].party}`} detail={`${debtors[0].count} open invoices, oldest ${Math.max(0, debtors[0].oldestLate)} days late`}
              value={inrShort(debtors[0].inr)} onOpen={() => go(fp('/finance/receivables'), { party: debtors[0].party, view: 'invoice' })} />}
          </ul>
        </Card>

        {/* money collected month by month */}
        {seeAr && <Card title="Money collected by month" action={<CardLink onClick={() => go(fp('/finance/reports/payments-received'), { p: 'this-fy' })}>All payments</CardLink>}>
          {rc ? <Bars height={210} x="label" data={perMonth(rc, (r) => ({ date: r.received_on, inr: r.currency === 'INR' ? r.amount : 0 }), months, true).map((m) => ({ label: monthShort(m.month), v: m.inr }))}
            series={[{ key: 'v', label: 'Collected (₹)', color: VIZ[2] }]} /> : <p className="py-16 text-center text-[12px] text-text-muted">Reading…</p>}
        </Card>}
      </div>

      <div className="g12-66 grid">
        {seeAr && <Card title="Money in: customers" action={<CardLink onClick={() => go(fp('/finance/receivables'))}>Receivables</CardLink>}>
          {arAge ? <AgeStrip data={arAge} onPick={(b) => go(fp('/finance/receivables'), b ? { age: b } : {})} /> : null}
          <div className="mt-5">{debtors ? <RankBars unit="" color={VIZ[0]} limit={6} onPick={(p) => go(fp('/finance/receivables'), { party: p, view: 'invoice' })}
            items={debtors.map((p) => ({ label: p.party, value: Math.round(p.inr), sub: p.overdueInr > 0 ? `${inrShort(p.overdueInr)} overdue` : 'not overdue' }))} /> : null}</div>
        </Card>}
        {seeAp && <Card title="Money out: vendors" action={<CardLink onClick={() => go(fp('/finance/payables'))}>Payables</CardLink>}>
          {apAge ? <AgeStrip data={apAge} onPick={(b) => go(fp('/finance/payables'), b ? { age: b } : {})} /> : null}
          <div className="mt-5">{creditors ? <RankBars unit="" color={VIZ[1]} limit={6} onPick={(p) => go(fp('/finance/payables'), { party: p, view: 'bill' })}
            items={creditors.map((p) => ({ label: p.party, value: Math.round(p.inr), sub: p.overdueInr > 0 ? `${inrShort(p.overdueInr)} overdue` : 'not overdue' }))} /> : null}</div>
        </Card>}
      </div>

      {(seeSales || seeBuy) && <Card title={both ? 'Sales and purchases by month' : 'Invoices and bills by month'} action={<CardLink onClick={() => go(fp('/finance/reports/sales-by-month'), { p: 'this-fy' })}>Open report</CardLink>}>
        {sl || bl ? (() => {
          const s2 = sl ? perMonth(sl, (r) => ({ date: r.doc_date, inr: r.total_inr }), months, both) : null
          const b2 = bl ? perMonth(bl, (r) => ({ date: r.doc_date, inr: r.total_inr }), months, both) : null
          const data = months.map((m, k) => ({ label: monthShort(m), s: s2 ? (both ? s2[k].inr : s2[k].count) : 0, b: b2 ? (both ? b2[k].inr : b2[k].count) : 0 }))
          return <Bars height={220} x="label" data={data} series={[...(s2 ? [{ key: 's', label: both ? 'Sales (₹)' : 'Invoices', color: VIZ[5] }] : []), ...(b2 ? [{ key: 'b', label: both ? 'Purchases (₹)' : 'Bills', color: VIZ[6] }] : [])]} />
        })() : null}
        {!both && <p className="mt-2 text-[11.5px] text-text-muted">The number of documents each month. {isFx() ? '' : 'Amounts are for an Admin.'}</p>}
      </Card>}

      {fx?.more}
      {/* the reports most used, one press away */}
      <section>
        <div className="mb-3 flex items-center justify-between"><h3 className="text-[14px] font-semibold text-text">Reports</h3><CardLink onClick={() => go(fp('/finance/reports'))}>All reports</CardLink></div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {OVERVIEW_REPORTS.filter((r) => a.see(STAFF_REPORTS.find((x) => x.key === r.key)!.stem)).map((r) => (
            <button key={r.key} type="button" onClick={() => go(fp(`/finance/reports/${r.key}`))}
              className="group flex items-center gap-3 rounded-[12px] border border-border bg-surface px-4 py-3.5 text-left transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px]" style={{ background: `color-mix(in srgb, ${r.color} 16%, transparent)`, color: r.color }}><FileSpreadsheet size={17} /></span>
              <span className="min-w-0 flex-1"><b className="block text-[13px] text-text">{r.label}</b><span className="block text-[11.5px] text-text-muted">{r.what}</span></span>
              <ArrowUpRight size={15} className="text-text-muted transition group-hover:text-accent" />
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}

/* ── Receivables / debtors ───────────────────────────────────────────────────── */

const partyCols = (who: string, onPick: (p: string) => void): FinCol<PartyBalance>[] => [
  { key: 'party', label: who, own: true, value: (r) => r.party, render: (r) => <button type="button" className="text-left font-medium text-text hover:text-accent hover:underline" onClick={(e) => { e.stopPropagation(); onPick(r.party) }}>{r.party}</button> },
  { key: 'n', label: 'Open', num: true, value: (r) => r.count },
  ...AGE_BUCKETS.map((b, i) => ({ key: `b${i}`, label: b, num: true, value: (r: PartyBalance) => Math.round(r.byBucket[i]), render: (r: PartyBalance) => (r.byBucket[i] ? inr(r.byBucket[i]) : <span className="text-text-muted">—</span>) })),
  { key: 'total', label: 'Balance (₹)', num: true, value: (r) => Math.round(r.inr), render: (r) => <b>{inr(r.inr)}</b> },
  { key: 'late', label: 'Oldest, days late', num: true, value: (r) => Math.max(0, r.oldestLate), render: (r) => (r.oldestLate > 0 ? <span className={r.oldestLate > 60 ? 'text-danger' : ''}>{r.oldestLate}</span> : '—') },
  { key: 'next', label: 'Next due', value: (r) => r.nextDue ?? '' },
]

export function StaffReceivables() {
  const f = useFinanceFilters()
  const lp = useListParams()
  const open = useOpenDoc()
  const [q, setQ] = useBackState('staff-finance.q', '')
  const rks = useCompanyKind() !== 'fedrex' // Kinetic too (SQL 3581): one definition of what customers owe
  const feed = useFeed(() => staffArWithGroup(), [])
  const view = lp.view === 'invoice' ? 'invoice' : 'customer'
  const held = useHeld()
  return (
    <div className="space-y-4" data-testid="finance-staff-receivables">
      <FeedView feed={feed}>
        {(all) => {
          // F62: the group companies stand under the parts, never in the total
          const group = rks ? all.filter((r) => isGroupCompany(r.party)) : [], rows = group.length ? all.filter((r) => !isGroupCompany(r.party)) : all
          const list = rows.filter((r) => (!lp.party || r.party === lp.party) && inAge(daysLate(r.due_date, r.doc_date, f.today), lp.age) && matches(q, r.number, r.party, r.booking_ref))
          const age = ageing(rows.filter((r) => !lp.party || r.party === lp.party), (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const parties = byParty(list, (r) => ({ party: r.party, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const total = list.reduce((s, r) => s + r.balance_inr, 0)
          return (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <KpiCard label="Open balance" color={VIZ[0]} value={inrShort(total)} sub={`${list.length} invoices, ${parties.length} customers`} active={!lp.age} onOpen={() => lp.set('age', null)} />
                <KpiCard label="Overdue" color={VIZ[7]} tone="bad" value={inrShort(age.slice(1).reduce((s, x) => s + x.inr, 0))} sub="Press to show only these" active={lp.age === 'overdue'} onOpen={() => lp.set('age', lp.age === 'overdue' ? null : 'overdue')} />
                <KpiCard label="Over 90 days" color={VIZ[6]} value={inrShort(age[4].inr)} sub={`${age[4].count} invoices`} active={lp.age === 'Over 90 days'} onOpen={() => lp.set('age', lp.age === 'Over 90 days' ? null : 'Over 90 days')} />
              </div>
              {rks && <OwedPartsLine rows={list} group={lp.age || lp.party || q ? [] : group} />}
              {rks && !lp.age && !lp.party && !q && <OwedBesides />}
              {rks && !lp.age && !lp.party && !q && !!held?.n && <p className="text-[13px] text-text-2" data-testid="receivables-held"><Link className="text-link underline" to="/accounts?tab=reports&iview=outstanding">Not counted</Link>: {inr(Number(held.inr))} on {heldWords(held)}.</p>}
              <Panel title="Ageing" right={<span className="text-[11px] text-text-muted">Click a part to filter</span>}><AgeStrip data={age} active={lp.age} onPick={(b) => lp.set('age', b)} /></Panel>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['customer', 'By customer'], ['invoice', 'By invoice']]} onChange={(v) => lp.set('view', v === 'customer' ? null : v)} />
                <SearchBox value={q} onChange={setQ} placeholder={fxWord('Search invoice, customer, booking', 'Search invoice, customer, job order')} />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
                {lp.age && <Chip onClear={() => lp.set('age', null)}>{lp.age === 'overdue' ? 'Overdue' : lp.age}</Chip>}
              </div>
              {view === 'customer'
                ? <FinTable title="Debtors" subtitle={['Open now, in ₹']} rows={parties} initialSort={{ col: 'total', desc: true }} empty="No customer owes anything for this choice."
                    total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(total), ...Object.fromEntries(AGE_BUCKETS.map((_, i) => [`b${i}`, inr(parties.reduce((s, p) => s + p.byBucket[i], 0))])) }}
                    onRow={(p) => { lp.set('party', p.party); lp.set('view', 'invoice') }} cols={partyCols('Customer', (p) => { lp.set('party', p) })} />
                : <ArTable title="Open invoices" rows={list} today={f.today} onRow={(r) => open({ src: r.src, kind: 'invoice', doc_id: r.doc_id, booking_ref: r.booking_ref, ff_shipment_id: r.ff_shipment_id })} withTotal />}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

/** kr/066: the unpaid proformas without approval, which are not in the open balance (SQL 4032). */
function useHeld() {
  const [h, setH] = useState<CustomersOwe['held']>()
  useEffect(() => { if (isFx()) return; let live = true; void customersOwe().then((o) => { if (live) setH(o?.held) }, () => undefined); return () => { live = false } }, [])
  return h
}

/** Kinetic (SQL 3645): the balance as freight and NVOCC and in its own currencies, and, for Admins, what agents owe on their statements, which is never in it. */
function OwedBesides() {
  const kin = useCompanyKind() === 'kinetic', on = useFeature('owed_one_figure') && kin
  const [o, setO] = useState<CustomersOwe | null>(null)
  useEffect(() => { if (!on) return; let live = true; void customersOwe().then((r) => { if (live) setO(r) }); return () => { live = false } }, [on])
  if (!on || !o) return null
  const cur = Object.entries(o.by_currency ?? {}).filter(([, v]) => Number(v)), split = splitLabel(Object.fromEntries(cur.map(([c, v]) => [c, Number(v)])))
  const loose = Number(o.inr ?? 0) - Number(o.freight?.inr ?? 0) - Number(o.nvocc?.inr ?? 0)
  return (
    <div className="space-y-1.5 text-[13px] text-text-2" data-testid="owed-besides">
      {!!(o.nvocc?.n || o.freight?.n) && <p>Freight bookings {inrShort(Number(o.freight?.inr ?? 0))}, NVOCC bookings {inrShort(Number(o.nvocc?.inr ?? 0))}{loose >= 1 && <>, without a booking {inrShort(loose)}</>}{cur.some(([c]) => c !== 'INR') && <>. In its own currency: {split}</>}.</p>}
      {!!o.agents?.n && <div><p>Agents owe {inrShort(Number(o.agents.inr))} on their statements, not in the balance above:</p>
        <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{o.agents.rows.map((a) => <li key={a.id}><Link className="text-link underline" to={`/soa/nvocc/${a.id}`}>{a.ref}</Link> {a.agent} · {amountIn(a.currency, Number(a.balance), 0)}</li>)}</ul></div>}
    </div>
  )
}

/** What the open balance is made of, in the words Home and the Company report use. */
function OwedPartsLine({ rows, group }: { rows: ArDoc[]; group: ArDoc[] }) {
  const parts = arParts(rows), kl = useCompanyKind() === 'kinetic'
  if (!parts.length && !group.length) return null
  return (
    <dl className="grid gap-x-6 gap-y-2 rounded-card border border-border bg-surface px-4 py-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="owed-parts">
      {[...parts.map((p) => ({ label: OWED_WORD[p.key], n: p.n, inr: p.inr, out: false })), ...(group.length ? [{ label: kl ? 'RKS and Fedrex, not counted' : OWED_WORD.group, n: group.length, inr: group.reduce((a, r) => a + r.balance_inr, 0), out: true }] : [])].map((p) => (
        <div key={p.label} className={`min-w-0 ${p.out ? 'text-text-muted' : 'text-text'}`}><dt className="text-[12px] text-text-muted">{p.label}</dt><dd className="text-[15px] font-semibold tabular-nums">{inrShort(p.inr)} <span className="text-[12px] font-normal text-text-muted">{p.n} {p.n === 1 ? 'invoice' : 'invoices'}</span></dd></div>
      ))}
    </dl>
  )
}

function ArTable({ title, rows, today, onRow, withTotal, subtitle }: { title: string; rows: ArDoc[]; today?: string; onRow: (r: ArDoc) => void; withTotal: boolean; subtitle?: string[] }) {
  const cols: FinCol<ArDoc>[] = [
    { key: 'no', label: 'Number', value: (r) => r.number, render: (r) => <span className="font-medium text-text">{r.number}</span> },
    ...(isFx() ? [] : [{ key: 'src', label: 'From', value: (r: ArDoc) => (r.src === 'erp' ? 'ERP' : 'Zoho') }]),
    { key: 'kind', label: 'Kind', value: (r) => r.doc_kind },
    { key: 'party', label: 'Customer', value: (r) => r.party },
    { key: 'date', label: 'Date', value: (r) => r.doc_date ?? '' },
    ...(isFx() ? [] : [{ key: 'due', label: 'Due', value: (r: ArDoc) => r.due_date ?? '' }]),
    ...(today ? [{ key: 'late', label: fxWord('Days late', 'Days'), num: true, value: (r: ArDoc) => Math.max(0, daysLate(r.due_date, r.doc_date, today)) }] : []),
    { key: 'status', label: 'Status', value: (r) => r.status, render: (r) => <StatusPill s={r.status} /> },
    isFx() ? { key: 'cfs', label: 'CFS', value: (r) => r.cfs ?? '' } : { key: 'cur', label: 'Currency', value: (r) => r.currency },
    { key: 'total', label: 'Invoice total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
    ...(isFx() ? [{ key: 'rec', label: 'Received', num: true, value: (r: ArDoc) => r.received ?? 0, render: (r: ArDoc) => inr(r.received ?? 0) }]
      : [{ key: 'bal', label: 'Balance', num: true, value: (r: ArDoc) => r.balance, render: (r: ArDoc) => amountIn(r.currency, r.balance, 0) }]),
    { key: 'balinr', label: 'Balance (₹)', num: true, value: (r) => Math.round(r.balance_inr), render: (r) => <b>{inr(r.balance_inr)}</b> },
    { key: 'booking', label: fxWord('Booking', 'Job order'), value: (r) => r.booking_ref ?? '' },
  ]
  return <FinTable title={title} subtitle={subtitle} rows={rows} cols={cols} initialSort={{ col: today ? 'late' : 'date', desc: true }} onRow={onRow} empty="No invoices for this choice."
    total={withTotal ? { no: 'Total', balinr: inr(rows.reduce((s, r) => s + r.balance_inr, 0)) } : undefined} />
}

/* ── Payables / creditors ────────────────────────────────────────────────────── */

function ApTable({ title, rows, today, onRow, total, subtitle, balance = true, links }: { title: string; rows: ApDoc[]; today?: string; onRow: (r: ApDoc) => void; total?: Record<string, string | number>; subtitle?: string[]; balance?: boolean; links?: BillLinks }) {
  const lk = links
  const linkCell = lk?.can ? (r: ApDoc) => (r.src === 'erp' ? <>{r.booking_ref ?? '—'}</> : <BillBookingCell row={r} links={lk} />) : null
  const cols: FinCol<ApDoc>[] = [
    { key: 'no', label: 'Bill', value: (r) => r.number, render: (r) => <span className="font-medium text-text">{r.number}</span> },
    { key: 'vendor', label: 'Vendor', value: (r) => r.vendor },
    { key: 'date', label: 'Bill date', value: (r) => r.doc_date ?? '' },
    { key: 'due', label: 'Due', value: (r) => r.due_date ?? '' },
    ...(today ? [{ key: 'late', label: 'Days late', num: true, value: (r: ApDoc) => Math.max(0, daysLate(r.due_date, r.doc_date, today)) }] : []),
    { key: 'status', label: 'Status', value: (r) => r.status, render: (r) => <StatusPill s={r.status} /> },
    ...(isFx() ? [{ key: 'cfs', label: 'CFS', value: (r: ApDoc) => r.cfs ?? '' }, { key: 'sub', label: 'Before tax', num: true, value: (r: ApDoc) => r.sub_total ?? 0, render: (r: ApDoc) => inr(r.sub_total ?? 0) }, { key: 'tax', label: 'GST', num: true, value: (r: ApDoc) => r.tax_total ?? 0, render: (r: ApDoc) => inr(r.tax_total ?? 0) }]
      : [{ key: 'cur', label: 'Currency', value: (r: ApDoc) => r.currency }]),
    { key: 'total', label: 'Bill total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
    ...(balance ? [{ key: 'balinr', label: 'Balance (₹)', num: true, value: (r: ApDoc) => Math.round(r.balance_inr), render: (r: ApDoc) => <b>{inr(r.balance_inr)}</b> }] : []),
    ...(isFx() ? [{ key: 'tds', label: 'TDS', num: true, value: (r: ApDoc) => r.tds ?? 0, render: (r: ApDoc) => (r.tds ? inr(r.tds) : '—') }, { key: 'paid', label: 'Paid', num: true, value: (r: ApDoc) => r.paid ?? 0, render: (r: ApDoc) => (r.paid ? inr(r.paid) : '—') }] : []),
    { key: 'ref', label: fxWord('Reference', 'Zoho'), value: (r) => r.reference || fxWord('', 'Not linked') },
    { key: 'booking', label: fxWord('Booking', 'Job order'), value: (r) => r.booking_ref ?? '', ...(linkCell ? { render: linkCell } : {}) },
  ]
  return <FinTable title={title} subtitle={subtitle} rows={rows} cols={cols} initialSort={{ col: today ? 'late' : 'date', desc: true }} onRow={onRow} empty="No bills for this choice." total={total} />
}

export function StaffPayables() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const lp = useListParams()
  const open = useOpenDoc()
  const [q, setQ] = useBackState('staff-finance.q2', '')
  const feed = useFeed(() => staffAp('open', ALL_FROM, ALL_TO), [])
  const links = useBillLinks()
  const view = lp.view === 'bill' ? 'bill' : 'vendor', kin = useCompanyKind() === 'kinetic'
  return (
    <div className="space-y-4" data-testid="finance-staff-payables">
      <FeedView feed={feed}>
        {(raw) => {
          const rows = links.apply(raw)
          const list = rows.filter((r) => (!lp.party || r.vendor === lp.party) && inAge(daysLate(r.due_date, r.doc_date, f.today), lp.age) && matches(q, r.number, r.vendor, r.reference, r.booking_ref))
          const age = ageing(rows.filter((r) => !lp.party || r.vendor === lp.party), (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const parties = byParty(list, (r) => ({ party: r.vendor, due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
          const weeks = dueByWeek(rows, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today, 4)
          const total = list.reduce((s, r) => s + r.balance_inr, 0)
          return (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <KpiCard label="We owe" color={VIZ[1]} value={inrShort(total)} sub={`${list.length} bills, ${parties.length} vendors`} active={!lp.age} onOpen={() => lp.set('age', null)} />
                <KpiCard label="Overdue" color={VIZ[7]} tone="bad" value={inrShort(age.slice(1).reduce((s, x) => s + x.inr, 0))} sub="Press to show only these" active={lp.age === 'overdue'} onOpen={() => lp.set('age', lp.age === 'overdue' ? null : 'overdue')} />
                <KpiCard label="Due this week" color={VIZ[4]} value={inrShort(weeks[1].inr)} sub={`${weeks[1].count} bills, see the calendar`} onOpen={() => nav({ pathname: fp('/finance/reports/payments-due'), search: f.qs })} />
              </div>
              <Panel title="Ageing" right={<span className="text-[11px] text-text-muted">Click a part to filter</span>}><AgeStrip data={age} active={lp.age} onPick={(b) => lp.set('age', b)} /></Panel>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['vendor', 'By vendor'], ['bill', 'By bill']]} onChange={(v) => lp.set('view', v === 'vendor' ? null : v)} />
                <SearchBox value={q} onChange={setQ} placeholder={fxWord('Search bill, vendor, reference', 'Search bill, vendor, job order')} />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
                {lp.age && <Chip onClear={() => lp.set('age', null)}>{lp.age === 'overdue' ? 'Overdue' : lp.age}</Chip>}
              </div>
              {view === 'vendor'
                ? <FinTable title="Creditors" subtitle={['Open now, in ₹', fxWord(kin ? 'Vendor and port invoices entered here, and Zoho bills' : 'Zoho bills', 'Approved bills')]} rows={parties} initialSort={{ col: 'total', desc: true }} empty="Nothing is owed for this choice."
                    total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(total), ...Object.fromEntries(AGE_BUCKETS.map((_, i) => [`b${i}`, inr(parties.reduce((s, p) => s + p.byBucket[i], 0))])) }}
                    onRow={(p) => { lp.set('party', p.party); lp.set('view', 'bill') }} cols={partyCols('Vendor', (p) => lp.set('party', p))} />
                : <ApTable title="Open bills" rows={list} today={f.today} links={links} onRow={(r) => open({ src: r.src, kind: 'bill', doc_id: r.doc_id, booking_ref: r.booking_ref, ff_shipment_id: r.ff_shipment_id })} total={{ no: 'Total', balinr: inr(total) }} />}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

/* ── Sales register ──────────────────────────────────────────────────────────── */

export function SalesRegister() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const a = useFinanceAccess()
  const open = useOpenDoc()
  const lp = useListParams()
  const [q, setQ] = useBackState('staff-finance.q3', '')
  const [src, setSrc] = useState<'all' | 'erp' | 'zoho'>('all')
  const feed = useFeed(() => staffAr('period', f.query.from, f.query.to), [f.query.from, f.query.to])
  const view = (lp.view === 'customer' || lp.view === 'month' ? lp.view : 'doc') as 'doc' | 'customer' | 'month'
  return (
    <div className="space-y-4" data-testid="finance-sales-register">
      <FeedView feed={feed}>
        {(rows) => {
          const list = rows.filter((r) => (src === 'all' || r.src === src) && (!lp.party || r.party === lp.party) && matches(q, r.number, r.party, r.booking_ref))
          const tot = registerTotals(list, (r) => r.total_inr, a.full)
          const open$ = list.reduce((s, r) => s + r.balance_inr, 0)
          const byCustomer = [...list.reduce((m, r) => { const x = m.get(r.party) ?? { party: r.party, n: 0, inr: 0, open: 0 }; x.n++; x.inr += r.total_inr; x.open += r.balance_inr; return m.set(r.party, x) }, new Map<string, { party: string; n: number; inr: number; open: number }>()).values()]
          const months = perMonth(list, (r) => ({ date: r.doc_date, inr: r.total_inr }), monthsBetween(f.query.from, f.query.to), a.full)
          return (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Documents" color={VIZ[5]} value={list.length} sub={fxWord(`${list.filter((r) => r.src === 'erp').length} from the ERP, ${list.filter((r) => r.src === 'zoho').length} from Zoho`, 'Tax invoices, credit and debit notes')} onOpen={() => lp.set('view', null)} />
                {tot != null && <KpiCard label="Sales total (Admin)" color={VIZ[2]} value={inrShort(tot)} sub="Before payments; credit notes taken off. By month" onOpen={() => lp.set('view', 'month')} />}
                <KpiCard label="Customers billed" color={VIZ[0]} value={byCustomer.length} sub="Press to list them" onOpen={() => lp.set('view', 'customer')} />
                <KpiCard label="Still unpaid from these" color={VIZ[7]} value={inrShort(open$)} sub="Open now, opens Receivables" onOpen={() => nav({ pathname: fp('/finance/receivables'), search: f.qs })} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['doc', 'By document'], ['customer', 'By customer'], ['month', 'By month']]} onChange={(v) => lp.set('view', v === 'doc' ? null : v)} />
                {!isFx() && <Seg value={src} options={[['all', 'All'], ['erp', 'ERP'], ['zoho', 'Zoho']]} onChange={setSrc} />}
                <SearchBox value={q} onChange={setQ} placeholder={fxWord('Search number, customer, booking', 'Search number, customer, job order')} />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
              </div>
              {view === 'doc' && <FinTable title="Sales register" subtitle={[f.label]} rows={list} initialSort={{ col: 'date', desc: true }}
                onRow={(r) => open({ src: r.src, kind: 'invoice', doc_id: r.doc_id, booking_ref: r.booking_ref })}
                total={tot != null ? { no: 'Total', [fxWord('inr', 'total')]: inr(tot) } : undefined}
                cols={[
                  { key: 'no', label: 'Number', value: (r) => r.number, render: (r) => <span className="font-medium text-text">{r.number}</span> },
                  ...(isFx() ? [] : [{ key: 'src', label: 'From', value: (r: ArDoc) => (r.src === 'erp' ? 'ERP' : 'Zoho') }]),
                  { key: 'kind', label: 'Kind', value: (r) => r.doc_kind },
                  { key: 'party', label: 'Customer', value: (r) => r.party },
                  { key: 'date', label: 'Date', value: (r) => r.doc_date ?? '' },
                  ...(isFx() ? [] : [{ key: 'due', label: 'Due', value: (r: ArDoc) => r.due_date ?? '' }]),
                  isFx() ? { key: 'cfs', label: 'CFS', value: (r) => r.cfs ?? '' } : { key: 'cur', label: 'Currency', value: (r) => r.currency },
                  { key: 'sub', label: 'Before tax', num: true, value: (r) => r.sub_total ?? '', render: (r) => (r.sub_total == null ? '' : amountIn(r.currency, r.sub_total, 0)) },
                  { key: 'tax', label: 'Tax', num: true, value: (r) => r.tax_total ?? '', render: (r) => (r.tax_total == null ? '' : amountIn(r.currency, r.tax_total, 0)) },
                  { key: 'total', label: 'Total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
                  ...(isFx() ? [{ key: 'bal', label: 'Balance', num: true, value: (r: ArDoc) => r.balance_inr, render: (r: ArDoc) => (r.balance_inr ? <b>{inr(r.balance_inr)}</b> : '—') }] : [{ key: 'inr', label: 'Total (₹)', num: true, value: (r: ArDoc) => Math.round(r.total_inr), render: (r: ArDoc) => inr(r.total_inr) }]),
                  { key: 'status', label: 'Status', value: (r) => r.status, render: (r) => <StatusPill s={r.status} /> },
                  { key: 'booking', label: fxWord('Booking', 'Job order'), value: (r) => r.booking_ref ?? '' },
                ]} />}
              {view === 'customer' && <FinTable title="Sales register by customer" subtitle={[f.label]} rows={byCustomer} initialSort={{ col: a.full ? 'inr' : 'n', desc: true }}
                onRow={(r) => { lp.set('party', r.party); lp.set('view', null) }}
                total={a.full ? { party: 'Total', inr: inr(byCustomer.reduce((s, r) => s + r.inr, 0)) } : undefined}
                cols={[
                  { key: 'party', label: 'Customer', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                  { key: 'n', label: 'Documents', num: true, value: (r) => r.n },
                  ...(a.full ? [{ key: 'inr', label: 'Sales (₹, Admin)', num: true, value: (r: { inr: number }) => Math.round(r.inr), render: (r: { inr: number }) => inr(r.inr) }] : []),
                  { key: 'open', label: 'Still unpaid (₹)', num: true, value: (r) => Math.round(r.open), render: (r) => inr(r.open) },
                ]} />}
              {view === 'month' && <Panel title={a.full ? 'Sales by month (₹)' : 'Documents by month'}>
                <Bars height={220} x="label" data={months.map((m) => ({ label: monthShort(m.month), v: a.full ? m.inr : m.count }))} series={[{ key: 'v', label: a.full ? 'Sales (₹)' : 'Documents', color: VIZ[5] }]} />
              </Panel>}
              {!a.full && <RuleNote>Totals of sales are for an Admin. Each document still shows its own amount.</RuleNote>}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

/* ── Purchase register ───────────────────────────────────────────────────────── */

export function PurchaseRegister() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const a = useFinanceAccess()
  const open = useOpenDoc()
  const lp = useListParams()
  const [q, setQ] = useBackState('staff-finance.q4', '')
  const feed = useFeed(() => staffAp('period', f.query.from, f.query.to), [f.query.from, f.query.to])
  const links = useBillLinks()
  const view = (lp.view === 'vendor' || lp.view === 'month' ? lp.view : 'doc') as 'doc' | 'vendor' | 'month'
  return (
    <div className="space-y-4" data-testid="finance-purchase-register">
      <FeedView feed={feed}>
        {(raw) => {
          const rows = links.apply(raw)
          const list = rows.filter((r) => (!lp.party || r.vendor === lp.party) && matches(q, r.number, r.vendor, r.reference, r.booking_ref))
          const tot = registerTotals(list, (r) => r.total_inr, a.full)
          const byVendor = [...list.reduce((m, r) => { const x = m.get(r.vendor) ?? { vendor: r.vendor, n: 0, inr: 0, open: 0 }; x.n++; x.inr += r.total_inr; x.open += r.balance_inr; return m.set(r.vendor, x) }, new Map<string, { vendor: string; n: number; inr: number; open: number }>()).values()]
          const months = perMonth(list, (r) => ({ date: r.doc_date, inr: r.total_inr }), monthsBetween(f.query.from, f.query.to), a.full)
          return (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <KpiCard label="Bills" color={VIZ[6]} value={list.length} sub={fxWord('Zoho bills dated in the period', 'Approved bills dated in the period')} onOpen={() => lp.set('view', null)} />
                {tot != null && <KpiCard label="Purchases total (Admin)" color={VIZ[2]} value={inrShort(tot)} sub="Bill totals, tax included. By month" onOpen={() => lp.set('view', 'month')} />}
                <KpiCard label="Vendors" color={VIZ[1]} value={byVendor.length} sub="Press to list them" onOpen={() => lp.set('view', 'vendor')} />
                <KpiCard label="Still unpaid from these" color={VIZ[7]} value={inrShort(list.reduce((s, r) => s + r.balance_inr, 0))} sub="Open now, opens Payables" onOpen={() => nav({ pathname: fp('/finance/payables'), search: f.qs })} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Seg value={view} options={[['doc', 'By bill'], ['vendor', 'By vendor'], ['month', 'By month']]} onChange={(v) => lp.set('view', v === 'doc' ? null : v)} />
                <SearchBox value={q} onChange={setQ} placeholder={fxWord('Search bill, vendor, reference', 'Search bill, vendor, job order')} />
                {lp.party && <Chip onClear={() => lp.set('party', null)}>{lp.party}</Chip>}
              </div>
              {view === 'doc' && <ApTable title="Purchase register" subtitle={[f.label, fxWord('Zoho bills', 'Approved bills')]} rows={list} links={links} onRow={(r) => open({ kind: 'bill', doc_id: r.doc_id, booking_ref: r.booking_ref })} balance={isFx()}
                total={tot != null ? { no: 'Total', total: inr(tot) } : undefined} />}
              {view === 'vendor' && <FinTable title="Purchase register by vendor" subtitle={[f.label]} rows={byVendor} initialSort={{ col: a.full ? 'inr' : 'n', desc: true }}
                onRow={(r) => { lp.set('party', r.vendor); lp.set('view', null) }}
                total={a.full ? { vendor: 'Total', inr: inr(byVendor.reduce((s, r) => s + r.inr, 0)) } : undefined}
                cols={[
                  { key: 'vendor', label: 'Vendor', value: (r) => r.vendor, render: (r) => <span className="font-medium text-text">{r.vendor}</span> },
                  { key: 'n', label: 'Bills', num: true, value: (r) => r.n },
                  ...(a.full ? [{ key: 'inr', label: 'Purchases (₹, Admin)', num: true, value: (r: { inr: number }) => Math.round(r.inr), render: (r: { inr: number }) => inr(r.inr) }] : []),
                  { key: 'open', label: 'Still unpaid (₹)', num: true, value: (r) => Math.round(r.open), render: (r) => inr(r.open) },
                ]} />}
              {view === 'month' && <Panel title={a.full ? 'Purchases by month (₹)' : 'Bills by month'}>
                <Bars height={220} x="label" data={months.map((m) => ({ label: monthShort(m.month), v: a.full ? m.inr : m.count }))} series={[{ key: 'v', label: a.full ? 'Purchases (₹)' : 'Bills', color: VIZ[6] }]} />
              </Panel>}
              {!a.full && <RuleNote>Totals of purchases are for an Admin. Each bill still shows its own amount.</RuleNote>}
            </>
          )
        }}
      </FeedView>
    </div>
  )
}

/* ── Reports (RKS) ───────────────────────────────────────────────────────────── */


function PartyAgeingReport({ kind }: { kind: 'ar' | 'ap' }) {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed<(ArDoc | ApDoc)[]>(() => (kind === 'ar' ? staffAr('open', ALL_FROM, ALL_TO) : staffAp('open', ALL_FROM, ALL_TO)), [kind])
  const name = (r: ArDoc | ApDoc) => ('party' in r ? r.party : r.vendor)
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const parties = byParty(rows, (r) => ({ party: name(r), due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
        const total = parties.reduce((s, p) => s + p.inr, 0)
        const page = kind === 'ar' ? fp('/finance/receivables') : fp('/finance/payables')
        return (
          <div className="space-y-3">
            <Panel title="By age"><AgeStrip data={ageing(rows, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)} onPick={(b) => nav({ pathname: page, search: b ? `age=${encodeURIComponent(b)}` : '' })} /></Panel>
            <FinTable title={kind === 'ar' ? 'Receivables ageing' : 'Payables ageing'} subtitle={[`Open on ${f.today}`, 'Amounts in ₹']} rows={parties} initialSort={{ col: 'total', desc: true }}
              total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(total), ...Object.fromEntries(AGE_BUCKETS.map((_, i) => [`b${i}`, inr(parties.reduce((s, p) => s + p.byBucket[i], 0))])) }}
              onRow={(p) => nav({ pathname: page, search: `party=${encodeURIComponent(p.party)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` })}
              cols={partyCols(kind === 'ar' ? 'Customer' : 'Vendor', (p) => nav({ pathname: page, search: `party=${encodeURIComponent(p)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` }))} />
          </div>
        )
      }}
    </FeedView>
  )
}

function BalancesReport({ kind }: { kind: 'ar' | 'ap' }) {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed<(ArDoc | ApDoc)[]>(() => (kind === 'ar' ? staffAr('open', ALL_FROM, ALL_TO) : staffAp('open', ALL_FROM, ALL_TO)), [kind])
  const name = (r: ArDoc | ApDoc) => ('party' in r ? r.party : r.vendor)
  const page = kind === 'ar' ? fp('/finance/receivables') : fp('/finance/payables')
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const parties = byParty(rows, (r) => ({ party: name(r), due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today)
        return (
          <div className="space-y-3">
            <Panel title={kind === 'ar' ? 'Biggest balances' : 'Biggest balances owed'}>
              <RankBars unit="" color={kind === 'ar' ? VIZ[0] : VIZ[1]} limit={12} onPick={(p) => nav({ pathname: page, search: `party=${encodeURIComponent(p)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` })}
                items={parties.map((p) => ({ label: p.party, value: Math.round(p.inr), sub: `${p.count} open, ${p.overdueInr > 0 ? inrShort(p.overdueInr) + ' overdue' : 'none overdue'}` }))} />
            </Panel>
            <FinTable title={kind === 'ar' ? 'Debtors' : 'Creditors'} subtitle={[`Open on ${f.today}`, 'Amounts in ₹']} rows={parties} initialSort={{ col: 'total', desc: true }}
              total={{ party: 'Total', n: parties.reduce((s, p) => s + p.count, 0), total: inr(parties.reduce((s, p) => s + p.inr, 0)), over: inr(parties.reduce((s, p) => s + p.overdueInr, 0)) }}
              onRow={(p) => nav({ pathname: page, search: `party=${encodeURIComponent(p.party)}&view=${kind === 'ar' ? 'invoice' : 'bill'}` })}
              cols={[
                { key: 'party', label: kind === 'ar' ? 'Customer' : 'Vendor', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                { key: 'n', label: 'Open', num: true, value: (r) => r.count },
                { key: 'total', label: 'Balance (₹)', num: true, value: (r) => Math.round(r.inr), render: (r) => <b>{inr(r.inr)}</b> },
                { key: 'over', label: 'Overdue (₹)', num: true, value: (r) => Math.round(r.overdueInr), render: (r) => (r.overdueInr ? <span className="text-danger">{inr(r.overdueInr)}</span> : '—') },
                { key: 'late', label: 'Oldest, days late', num: true, value: (r) => Math.max(0, r.oldestLate) },
                { key: 'next', label: 'Next due', value: (r) => r.nextDue ?? '' },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

function PaymentsReceivedReport() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed(() => staffReceipts(f.query.from, f.query.to), [f.query.from, f.query.to])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const split = splitOf(rows, (r) => ({ currency: r.currency, amount: r.amount }))
        const tds = splitOf(rows, (r) => ({ currency: r.currency, amount: r.tds }))
        return (
          <div className="space-y-3">
            <div className="grid gap-4 sm:grid-cols-3">
              <KpiCard label="Collected" color={VIZ[2]} tone="good" value={splitLabel(split)} sub={`${rows.length} payments, listed below`} onOpen={() => document.getElementById('payments-received-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} />
              <KpiCard label="TDS cut by customers" color={VIZ[4]} value={splitLabel(tds)} sub="Opens the TDS report" onOpen={() => nav({ pathname: fp('/finance/reports/tds-deducted'), search: f.qs })} />
              <KpiCard label="Customers who paid" color={VIZ[0]} value={new Set(rows.map((r) => r.party)).size} sub="Opens collection speed" onOpen={() => nav({ pathname: fp('/finance/reports/collection-speed'), search: f.qs })} />
            </div>
            <div id="payments-received-list" className="scroll-mt-20" />
            <FinTable title="Payments received" subtitle={[f.label]} rows={rows} initialSort={{ col: 'on', desc: true }}
              onRow={(r) => { if (isFx()) nav(`/cfs/invoices/${r.invoice_id}`); else if (r.booking_ref) nav(`/${place(r.ff_shipment_id)}/${encodeURIComponent(r.booking_ref)}?tab=invoicing`) }}
              total={{ on: 'Total', amount: splitLabel(split), tds: splitLabel(tds) }}
              cols={[
                { key: 'on', label: 'Received on', value: (r) => r.received_on },
                { key: 'inv', label: 'Invoice', value: (r) => r.invoice_no, render: (r) => <span className="font-medium text-text">{r.invoice_no}</span> },
                { key: 'party', label: 'Customer', value: (r) => r.party },
                { key: 'cur', label: 'Currency', value: (r) => r.currency },
                { key: 'amount', label: 'Amount', num: true, value: (r) => r.amount, render: (r) => amountIn(r.currency, r.amount, 0) },
                { key: 'tds', label: 'TDS', num: true, value: (r) => r.tds, render: (r) => (r.tds ? amountIn(r.currency, r.tds, 0) : '—') },
                { key: 'mode', label: 'Mode', value: (r) => r.mode },
                { key: 'ref', label: 'UTR / reference', value: (r) => r.reference },
                { key: 'days', label: 'Days to collect', num: true, value: (r) => r.days_to_collect ?? '' },
                { key: 'booking', label: fxWord('Booking', 'Job order'), value: (r) => r.booking_ref ?? '' },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

function CollectionSpeedReport() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed(() => staffReceipts(f.query.from, f.query.to), [f.query.from, f.query.to])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const list = collectionSpeed(rows, (r) => (r.currency === 'INR' ? r.amount : 0))
        return (
          <div className="space-y-3">
            <Panel title="Slowest payers first (average days)">
              <RankBars unit="days" color={VIZ[7]} limit={12} items={list.map((p) => ({ label: p.party, value: p.avgDays, sub: `slowest ${p.slowest} days` }))}
                onPick={(p) => nav({ pathname: fp('/finance/receivables'), search: `party=${encodeURIComponent(p)}&view=invoice` })} />
            </Panel>
            <FinTable title="Collection speed" subtitle={[f.label]} rows={list} initialSort={{ col: 'avg', desc: true }}
              onRow={(p) => nav({ pathname: fp('/finance/receivables'), search: `party=${encodeURIComponent(p.party)}&view=invoice` })}
              cols={[
                { key: 'party', label: 'Customer', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                { key: 'n', label: 'Payments', num: true, value: (r) => r.receipts },
                { key: 'avg', label: 'Average days', num: true, value: (r) => r.avgDays, render: (r) => <span className={r.avgDays > 60 ? 'text-danger' : r.avgDays <= 30 ? 'text-success' : ''}>{r.avgDays}</span> },
                { key: 'slow', label: 'Slowest', num: true, value: (r) => r.slowest },
                { key: 'inr', label: 'Collected (₹ payments)', num: true, value: (r) => Math.round(r.collectedInr), render: (r) => inr(r.collectedInr) },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

function PaymentsDueReport() {
  const f = useFinanceFilters()
  const open = useOpenDoc()
  const [pick, setPick] = useState<number | null>(null)
  const feed = useFeed(() => staffAp('open', ALL_FROM, ALL_TO), [])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const weeks = dueByWeek(rows, (r) => ({ due: r.due_date, date: r.doc_date, inr: r.balance_inr }), f.today, 8)
        const max = Math.max(1, ...weeks.map((w) => w.inr))
        const list = pick == null ? rows : rows.filter((r) => { const d = r.due_date ?? r.doc_date ?? f.today; return d >= weeks[pick].from && d <= weeks[pick].to })
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 xl:grid-cols-10">
              {weeks.map((w, i) => (
                <button key={w.label} type="button" onClick={() => setPick(pick === i ? null : i)} aria-pressed={pick === i}
                  className={`flex flex-col rounded-card border px-3 py-2 text-left transition-colors ${pick === i ? 'border-accent bg-accent-tint' : 'border-border bg-surface hover:border-accent'}`}>
                  <span className={`text-[11px] font-semibold uppercase tracking-wide ${i === 0 ? 'text-danger' : 'text-text-muted'}`}>{w.label}</span>
                  <span className="mt-1 font-mono text-[15px] font-semibold text-text">{inrShort(w.inr)}</span>
                  <span className="text-[11px] text-text-muted">{w.count} bills</span>
                  <span className="mt-1.5 h-1.5 w-full rounded bg-surface-head"><span className="block h-1.5 rounded" style={{ width: `${(w.inr / max) * 100}%`, background: i === 0 ? 'var(--viz-8)' : 'var(--viz-2)' }} /></span>
                </button>
              ))}
            </div>
            <ApTable title={pick == null ? 'Open bills by due date' : `Bills due: ${weeks[pick].label}`} subtitle={[`Open on ${f.today}`]} rows={list} today={f.today}
              onRow={(r) => open({ src: r.src, kind: 'bill', doc_id: r.doc_id, booking_ref: r.booking_ref, ff_shipment_id: r.ff_shipment_id })}
              total={{ no: 'Total', balinr: inr(list.reduce((s, r) => s + r.balance_inr, 0)) }} />
          </div>
        )
      }}
    </FeedView>
  )
}

function TdsDeductedReport() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const feed = useFeed(() => staffReceipts(f.query.from, f.query.to), [f.query.from, f.query.to])
  return (
    <FeedView feed={feed}>
      {(rows) => {
        const cut = rows.filter((r) => r.tds > 0)
        const by = [...cut.reduce((m, r) => { const k = `${r.party}|${fyQuarter(r.received_on)}`; const x = m.get(k) ?? { party: r.party, quarter: fyQuarter(r.received_on), n: 0, tds: {} as Record<string, number> }; x.n++; x.tds[r.currency] = (x.tds[r.currency] ?? 0) + r.tds; return m.set(k, x) }, new Map<string, { party: string; quarter: string; n: number; tds: Record<string, number> }>()).values()]
        return (
          <div className="space-y-3">
            <RuleNote>TDS customers deducted when they paid, as recorded on each receipt. Form 16A tracking is on the Taxes page.</RuleNote>
            <FinTable title="TDS deducted by customers" subtitle={[f.label]} rows={by} initialSort={{ col: 'q', desc: true }}
              onRow={() => nav({ pathname: fp('/finance/reports/payments-received'), search: f.qs })}
              total={{ party: 'Total', tds: splitLabel(splitOf(cut, (r) => ({ currency: r.currency, amount: r.tds }))) }}
              cols={[
                { key: 'party', label: 'Customer', value: (r) => r.party, render: (r) => <span className="font-medium text-text">{r.party}</span> },
                { key: 'q', label: 'Quarter', value: (r) => r.quarter },
                { key: 'n', label: 'Payments with TDS', num: true, value: (r) => r.n },
                { key: 'tds', label: 'TDS', num: true, value: (r) => Object.values(r.tds).reduce((s, v) => s + v, 0), render: (r) => splitLabel(r.tds) },
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

/** The body for each report key above. The two register reports reuse the pages, already set to a view. */
export const STAFF_REPORT_BODY: Record<string, () => ReactNode> = {
  'sales-register': () => <SalesRegister />,
  'sales-by-customer': () => <ForceView v="customer"><SalesRegister /></ForceView>,
  'sales-by-month': () => <ForceView v="month"><SalesRegister /></ForceView>,
  'purchase-register': () => <PurchaseRegister />,
  'purchases-by-vendor': () => <ForceView v="vendor"><PurchaseRegister /></ForceView>,
  'receivables-ageing': () => <PartyAgeingReport kind="ar" />,
  debtors: () => <BalancesReport kind="ar" />,
  'payments-received': () => <PaymentsReceivedReport />,
  'collection-speed': () => <CollectionSpeedReport />,
  'payables-ageing': () => <PartyAgeingReport kind="ap" />,
  creditors: () => <BalancesReport kind="ap" />,
  'payments-due': () => <PaymentsDueReport />,
  'tds-deducted': () => <TdsDeductedReport />,
}

/** Sets ?view= once when a report opens a register in a set view (the person can still switch). */
function ForceView({ v, children }: { v: string; children: ReactNode }) {
  const [params, setParams] = useSearchParams()
  const set = !params.get('view')
  useEffect(() => { if (set) { const n = new URLSearchParams(params); n.set('view', v); setParams(n, { replace: true }) } }, [set]) // eslint-disable-line react-hooks/exhaustive-deps
  return set ? null : <>{children}</>
}
