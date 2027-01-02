import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { Link, useNavigate } from 'react-router-dom'
import { ExternalLink, FileSpreadsheet } from 'lucide-react'
import { Bars, Panel, RankBars, VIZ } from '../../reports/ops/Charts'
import { monthShort } from '../../reports/ops/opsReportData'
import { amountIn } from '../shared'
import {
  agentProfit, bookingProfit, needsZoho, payables, zohoReport, zohoReceivables, type ZohoReportKind, type ZohoReportSection, profitByMonth, proformas, purchases, rebates, receivables, sales, sumSplit, unmatchedBills,
  type AgentProfitRow, type BillLite, type BookingProfitRow, type InvoiceLite, type Money, type MonthProfitRow, type RebateLine, type SalesBy, type SalesRow, type ShowIn,
} from './financeApi'
import { bookingPath, useFinanceFilters, useFinanceNav } from './financeFilters'
import { FinStemScope, useFinanceAccess } from './financeAccess'
import { Form16aPanel } from './Form16aPanel'
import { FeedNote, FeedView, FinTable, useProfitRule, OpenInZoho, MoneyText, RuleNote, SplitText, moneyRaw, fmtInr, splitLabel, useFeed, type FinCol } from './ui'
import { useUrlParam } from '../../../lib/useUrlState'
import { useBackState } from '../../../lib/backState'

/* ── helpers ─────────────────────────────────────────────────────────────────── */

/** A money column: shows the engine amount, sorts and exports the plain number in the currency picked. */
function moneyCol<R>(key: string, label: string, get: (r: R) => Money | null | undefined, showIn: ShowIn, profit = false): FinCol<R> {
  return { key, label: `${label} (${showIn})`, num: true, value: (r) => moneyRaw(get(r), showIn), render: (r) => <MoneyText m={get(r)} showIn={showIn} profit={profit} /> }
}
/** A profit, GP or net profit column: green above 0, red at 0 or below. */
const profitCol = <R,>(key: string, label: string, get: (r: R) => Money | null | undefined, showIn: ShowIn) => moneyCol<R>(key, label, get, showIn, true)

const daysLate = (due: string | null, today: string) => (due ? Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(due + 'T00:00:00Z')) / 86_400_000) : 0)
const BUCKETS = ['Not due', '1-30 days', '31-60 days', '61-90 days', 'Over 90 days'] as const
const bucketOf = (late: number) => (late <= 0 ? BUCKETS[0] : late <= 30 ? BUCKETS[1] : late <= 60 ? BUCKETS[2] : late <= 90 ? BUCKETS[3] : BUCKETS[4])

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="space-y-2"><h2 className="text-[14px] font-semibold text-text">{title}</h2>{children}</section>
}

/** The open company only note for the plain lists. */
const PLAIN = 'Read from the invoices and bills on file, in each document\'s own currency (₹ and $ are not added together; the INR/USD switch applies to profit-engine figures).'

/** ZF2: a report read live from Zoho Books for the period picked at the top: each section with its total, the lines under it opening on click. */
function ZohoReportBody({ kind }: { kind: ZohoReportKind }) {
  const f = useFinanceFilters()
  const feed = useFeed(() => zohoReport(f.query, kind), [f.query.company, f.query.from, f.query.to, kind])
  const [open, setOpen] = useState<string | null>(null)
  return (
    <FeedView feed={feed}>
      {(d) => {
        const secs: ZohoReportSection[] = (d.sections ?? []).filter((x) => x.name)
        if (!secs.length) return <p className="text-[12px] text-text-muted">Zoho has nothing to show for this period.</p>
        const inr = (v: number | null) => (v == null ? '' : fmtInr(v))
        return (
          <div className="space-y-1 text-[12.5px]">
            {secs.map((x) => (
              <div key={x.name}>
                <button type="button" className="flex w-full items-baseline justify-between gap-2 text-left hover:underline disabled:no-underline" disabled={!x.lines.length} onClick={() => setOpen(open === x.name ? null : x.name)}>
                  <span className="font-medium text-text">{x.name}{x.lines.length ? (open === x.name ? ' ▾' : ' ▸') : ''}</span>
                  <span className={`font-mono ${(x.total ?? 0) < 0 ? 'text-danger' : 'text-text'}`}>{inr(x.total)}</span>
                </button>
                {open === x.name && x.lines.map((l) => (
                  <div key={l.name} className="flex items-baseline justify-between gap-2 pl-3 text-text-muted"><span>{l.name}</span><span className="font-mono">{inr(l.total)}</span></div>
                ))}
              </div>
            ))}
            <p className="pt-1 text-[11px] text-text-muted">Read live from Zoho Books for {d.from === d.to ? d.to : `${d.from} to ${d.to}`}. <a className="inline-flex items-center gap-0.5 text-link hover:underline" href="https://books.zoho.in" target="_blank" rel="noreferrer">Open in Zoho<ExternalLink size={11} /></a></p>
          </div>
        )
      }}
    </FeedView>
  )
}

/* ── Overview ────────────────────────────────────────────────────────────────── */

/** Final decisions: Overview lives on Home now (embedded), without its own month chart since Home shows the year's GP bars. */
export function Overview({ embedded }: { embedded?: boolean } = {}) {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const months = useFeed(() => profitByMonth(f.query), [f.query.company, f.query.from, f.query.to])
  const { rule: rks, note } = useProfitRule()
  return (
    <div className="space-y-4" data-testid="finance-overview">
      <div className="grid scroll-mt-20 gap-4 lg:grid-cols-3" id="zoho-statements">
        {([['Profit and Loss', 'pnl'], ['Balance Sheet', 'balancesheet'], ['Cash Flow', 'cashflow']] as [string, ZohoReportKind][]).map(([t, kind], i) => (
          <Panel key={t} title={<span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: VIZ[i + 2] }} />{t}</span>}>
            <ZohoReportBody kind={kind} />
          </Panel>
        ))}
      </div>
      <Panel title="Profit by month" note={rks ? note : 'Revenue counts only issued Tax Invoices, Debit and Credit Notes. Cost counts only bills matched in Zoho. One profit month per booking.'}>
        <FeedView feed={months}>
          {(rows) => (
            <div className="space-y-3">
              {!embedded && <Bars data={rows.map((r) => ({ label: monthShort(r.month), revenue: moneyRaw(r.revenue, f.showIn), cost: moneyRaw(r.cost, f.showIn), gp: moneyRaw(r.gp, f.showIn) }))} x="label"
                series={[{ key: 'revenue', label: 'Revenue', color: VIZ[0] }, { key: 'cost', label: 'Cost', color: VIZ[1] }, { key: 'gp', label: 'GP', color: VIZ[2] }]} />}
              <FinTable title="Profit by month" subtitle={[f.label]} rows={rows} initialSort={{ col: 'month', desc: true }} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `Bookings with profit month ${monthShort(r.month)}`) : undefined}
                cols={[
                  { key: 'month', label: 'Month', value: (r) => r.month, render: (r) => monthShort(r.month) },
                  moneyCol<MonthProfitRow>('rev', 'Revenue', (r) => r.revenue, f.showIn),
                  moneyCol<MonthProfitRow>('cost', 'Cost', (r) => r.cost, f.showIn),
                  profitCol<MonthProfitRow>('gp', 'GP', (r) => r.gp, f.showIn),
                  profitCol<MonthProfitRow>('est', 'Estimated GP', (r) => r.estimatedGp, f.showIn),
                  profitCol<MonthProfitRow>('net', 'Net profit', (r) => r.netProfit, f.showIn),
                  { key: 'teu', label: 'TEU', num: true, value: (r) => r.teu },
                ]} />
            </div>
          )}
        </FeedView>
      </Panel>
    </div>
  )
}

/* ── Booking profit ──────────────────────────────────────────────────────────── */

export function BookingProfit() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const { rule: rks, note, cost } = useProfitRule()
  const [view, setView] = useUrlParam<'booking' | 'month'>('view', 'booking', (v) => v === 'month')
  const rows = useFeed(() => bookingProfit(f.query), [f.query.company, f.query.from, f.query.to])
  const months = useFeed(() => profitByMonth(f.query), [f.query.company, f.query.from, f.query.to])
  const pill = (on: boolean) => `rounded px-2.5 py-1 text-[12px] font-medium ${on ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`
  const est: FinCol<BookingProfitRow>[] = [
    moneyCol('erev', 'Est. revenue', (r) => r.estimated.revenue, f.showIn),
    moneyCol('ecost', 'Est. cost', (r) => r.estimated.cost, f.showIn),
    profitCol('egp', 'Est. GP', (r) => r.estimated.gp, f.showIn),
  ]
  const cols: FinCol<BookingProfitRow>[] = [
    { key: 'ref', label: 'Booking', value: (r) => r.ref },
    { key: 'month', label: 'Profit month', value: (r) => r.profitMonth, render: (r) => monthShort(r.profitMonth) },
    { key: 'customer', label: 'Customer (invoice party)', value: (r) => r.customer },
    // the answer first: at RKS the estimate stands after what was billed
    ...(rks ? [] : est),
    moneyCol('arev', rks ? 'Sales' : 'Actual revenue', (r) => r.actual?.revenue, f.showIn),
    moneyCol('acost', rks ? cost : 'Actual cost', (r) => r.actual?.cost, f.showIn),
    profitCol('agp', rks ? 'Profit' : 'Actual GP', (r) => r.actual?.gp, f.showIn),
    ...(rks ? [{ key: 'miss', label: 'Missing', value: (r: BookingProfitRow) => r.actual?.gp.missing ?? '', render: (r: BookingProfitRow) => <span className="block min-w-[110px] text-[12px] text-danger">{r.actual?.gp.missing}</span> }] : []),
    moneyCol('pf', rks ? 'Of the sales, on proforma' : 'Billed on proforma', (r) => r.proformaBilled, f.showIn),
    ...(rks ? [] : [{ key: 'unm', label: 'Bills not matched', num: true, value: (r: BookingProfitRow) => r.unmatchedBills }]),
    ...(rks ? est : []),
  ]
  return (
    <div className="space-y-3" data-testid="finance-booking-profit">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex gap-1"><button type="button" className={pill(view === 'booking')} onClick={() => setView('booking')}>Per booking</button><button type="button" className={pill(view === 'month')} onClick={() => setView('month')}>Per month</button></span>
        <RuleNote>{rks ? <>{note} <Link className="text-link hover:underline" to="/company?tab=profit">Company report, Profit</Link> shows the same figures.</> : 'Estimated (costing sheet) beside actual (issued documents less bills matched in Zoho). Proformas are shown apart and never count as revenue.'}</RuleNote>
      </div>
      {view === 'booking' && (
        <FeedView feed={rows}>
          {(data) => <FinTable title="Booking profit" subtitle={[f.label]} rows={data} cols={cols} initialSort={{ col: 'month', desc: true }} onRow={go.drill ? (r) => go.booking(r.bookingId) : undefined} href={(r) => go.href(r.bookingId)} />}
        </FeedView>
      )}
      {view === 'month' && (
        <FeedView feed={months}>
          {(data) => (
            <div className="space-y-3">
              <Panel title="Estimated against actual GP">
                <Bars data={data.map((r) => ({ label: monthShort(r.month), est: moneyRaw(r.estimatedGp, f.showIn), act: moneyRaw(r.gp, f.showIn) }))} x="label"
                  series={[{ key: 'est', label: 'Estimated GP', color: VIZ[0] }, { key: 'act', label: 'Actual GP', color: VIZ[2] }]} />
              </Panel>
              <FinTable title="Booking profit by month" subtitle={[f.label]} rows={data} initialSort={{ col: 'month', desc: true }} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `Bookings with profit month ${monthShort(r.month)}`) : undefined}
                cols={[
                  { key: 'month', label: 'Month', value: (r) => r.month, render: (r) => monthShort(r.month) },
                  { key: 'n', label: 'Bookings', num: true, value: (r) => r.bookingIds.length },
                  profitCol<MonthProfitRow>('est', 'Estimated GP', (r) => r.estimatedGp, f.showIn),
                  profitCol<MonthProfitRow>('act', 'Actual GP', (r) => r.gp, f.showIn),
                  { key: 'teu', label: 'TEU', num: true, value: (r) => r.teu },
                ]} />
            </div>
          )}
        </FeedView>
      )}
    </div>
  )
}

/* ── Sales ───────────────────────────────────────────────────────────────────── */

export function Sales() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const [by, setBy] = useBackState<SalesBy>('fin-sales.by', 'customer')
  const { rule: rks, note } = useProfitRule()
  const rows = useFeed(() => sales(f.query, by), [f.query.company, f.query.from, f.query.to, by])
  const pf = useFeed(() => proformas(f.query), [f.query.company, f.query.from, f.query.to])
  const pill = (on: boolean) => `rounded px-2.5 py-1 text-[12px] font-medium ${on ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`
  const LABEL: Record<SalesBy, string> = { customer: 'Customer', service: 'Service', lane: 'Lane' }
  return (
    <div className="space-y-4" data-testid="finance-sales">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex gap-1">{(['customer', 'service', 'lane'] as SalesBy[]).map((k) => <button key={k} type="button" className={pill(by === k)} onClick={() => setBy(k)}>By {LABEL[k].toLowerCase()}</button>)}</span>
        <RuleNote>{rks ? `Sales count tax invoices and proformas, less credit notes. ${note}` : 'Sales count issued Tax Invoices, Debit and Credit Notes. Customer follows the invoice party.'}</RuleNote>
      </div>
      <FeedView feed={rows}>
        {(data) => (
          <div className="space-y-3">
            <Panel title={`Top ${LABEL[by].toLowerCase()}s by revenue`}>
              <RankBars items={[...data].sort((a, b) => moneyRaw(b.revenue, f.showIn) - moneyRaw(a.revenue, f.showIn)).map((r) => ({ label: r.key, value: moneyRaw(r.revenue, f.showIn) }))} unit={f.showIn} color={VIZ[0]}
                onPick={(k) => { const r = data.find((x) => x.key === k); if (r && go.drill) go.bookings(r.bookingIds, `Sales: ${k}`) }} />
            </Panel>
            <FinTable title={`Sales by ${LABEL[by].toLowerCase()}`} subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `Sales: ${r.key}`) : undefined}
              cols={[
                { key: 'key', label: LABEL[by], value: (r) => r.key },
                { key: 'n', label: 'Bookings', num: true, value: (r) => r.bookings },
                { key: 'teu', label: 'TEU', num: true, value: (r) => r.teu },
                moneyCol<SalesRow>('rev', 'Revenue', (r) => r.revenue, f.showIn),
                profitCol<SalesRow>('gp', 'GP', (r) => r.gp, f.showIn),
                moneyCol<SalesRow>('pf', rks ? 'Of it on proforma' : 'Billed on proforma', (r) => r.proformaBilled, f.showIn),
              ]} />
          </div>
        )}
      </FeedView>
      <Section title="Billed on proforma">
        <RuleNote>Proformas raised in the period. {rks ? 'They count as sales: the tax invoice is made once the proforma is paid.' : `They are shown apart and never count as sales. ${PLAIN}`}</RuleNote>
        <FeedView feed={pf}>{(data) => <InvoiceTable title="Billed on proforma" rows={data} label={f.label} />}</FeedView>
      </Section>
    </div>
  )
}

/* ── Receivables ─────────────────────────────────────────────────────────────── */

function InvoiceTable({ title, rows, label, today }: { title: string; rows: InvoiceLite[]; label: string; today?: string }) {
  const go = useFinanceNav()
  const cols: FinCol<InvoiceLite>[] = [
    { key: 'no', label: 'Number', value: (r) => r.number },
    { key: 'kind', label: 'Kind', value: (r) => r.docKind },
    { key: 'party', label: 'Customer', value: (r) => r.party },
    { key: 'date', label: 'Date', value: (r) => r.invoiceDate ?? '' },
    { key: 'due', label: 'Due', value: (r) => r.dueDate ?? '' },
    ...(today ? [{ key: 'late', label: 'Days late', num: true, value: (r: InvoiceLite) => Math.max(0, daysLate(r.dueDate, today)) }] : []),
    { key: 'amount', label: 'Amount', num: true, value: (r) => r.amount, render: (r) => amountIn(r.currency, r.amount, 0) },
    { key: 'cur', label: 'Currency', value: (r) => r.currency },
    { key: 'zoho', label: 'Zoho', value: (r) => r.zohoStatus },
  ]
  const tot = sumSplit(rows)
  return <FinTable title={title} subtitle={[label]} rows={rows} cols={cols} initialSort={{ col: today ? 'late' : 'date', desc: true }}
    total={{ no: 'Total', amount: splitLabel(tot) }} onRow={go.drill ? (r) => r.bookingId && go.booking(r.bookingId) : undefined} href={(r) => go.href(r.bookingId)} />
}

export function Receivables() {
  const f = useFinanceFilters()
  const rows = useFeed(() => receivables(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <div className="space-y-4" data-testid="finance-receivables">
      <RuleNote>Issued Tax Invoices and Debit Notes not yet paid, invoice date in the period. The overdue figure on the owner dashboard comes from the profit engine and also takes off part-payments. {PLAIN}</RuleNote>
      <FeedView feed={rows}>
        {(data) => {
          const ageing = BUCKETS.map((b) => { const inB = data.filter((r) => bucketOf(daysLate(r.dueDate, f.today)) === b); return { bucket: b, n: inB.length, split: sumSplit(inB) } })
          return (
            <div className="space-y-3">
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Ageing (number of invoices)">
                  <Bars data={ageing.map((a) => ({ label: a.bucket, n: a.n }))} x="label" series={[{ key: 'n', label: 'Invoices', color: VIZ[7] }]} height={220} />
                </Panel>
                <Panel title="Ageing (amount)">
                  <table className="w-full text-[12px]"><tbody>
                    {ageing.map((a, i) => <tr key={a.bucket} className="h-9 border-t border-border first:border-0"><td className="px-2"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: VIZ[i] }} />{a.bucket}</td><td className="px-2 text-right font-mono text-text-muted">{a.n}</td><td className="px-2 text-right font-mono text-text"><SplitText split={a.split} /></td></tr>)}
                    <tr className="h-9 border-t-2 border-border font-semibold"><td className="px-2">Total</td><td className="px-2 text-right font-mono">{data.length}</td><td className="px-2 text-right font-mono"><SplitText split={sumSplit(data)} /></td></tr>
                  </tbody></table>
                </Panel>
              </div>
              <InvoiceTable title="Open receivables" rows={data} label={f.label} today={f.today} />
            </div>
          )
        }}
      </FeedView>
      <ZohoOpenInvoices />
    </div>
  )
}

/** ZF4: the open invoices Zoho Books shows (34 on the last read), beside the ERP's own list above. Read from the nightly check; nothing is written to Zoho. */
function ZohoOpenInvoices() {
  const f = useFinanceFilters()
  const feed = useFeed(() => zohoReceivables(f.query), [f.query.company])
  if (feed?.state === 'ready' && !feed.data.length) return null
  return (
    <Section title="From Zoho">
      <FeedView feed={feed}>
        {(data) => {
          const at = data.reduce((m, r) => (r.fetchedAt > m ? r.fetchedAt : m), '')
          return (
            <div className="space-y-2">
              <RuleNote>Open invoices as Zoho Books showed them at the last check{at ? ` (${at.slice(0, 16).replace('T', ' ')} UTC)` : ''}. These are Zoho's own invoices, so they can include ones the ERP never made. Amounts stay in each invoice's own currency.</RuleNote>
              <FinTable title="Open invoices in Zoho" subtitle={[f.label]} rows={data} initialSort={{ col: 'due', desc: false }} total={{ invoice: 'Total', balance: splitLabel(sumSplit(data.map((r) => ({ currency: r.currency, amount: r.balance })))) }}
                cols={[
                  { key: 'invoice', label: 'Invoice', value: (r) => r.invoiceNo },
                  { key: 'customer', label: 'Customer', value: (r) => r.customer },
                  { key: 'date', label: 'Invoice date', value: (r) => r.invoiceDate ?? '' },
                  { key: 'due', label: 'Due date', value: (r) => r.dueDate ?? '' },
                  { key: 'late', label: 'Days late', num: true, value: (r) => Math.max(0, daysLate(r.dueDate, f.today)) },
                  { key: 'status', label: 'Status', value: (r) => r.status },
                  { key: 'total', label: 'Total', num: true, value: (r) => r.total, render: (r) => amountIn(r.currency, r.total, 0) },
                  { key: 'balance', label: 'Balance', num: true, value: (r) => r.balance, render: (r) => amountIn(r.currency, r.balance, 0) },
                  { key: 'cur', label: 'Currency', value: (r) => r.currency },
                ]} />
            </div>
          )
        }}
      </FeedView>
    </Section>
  )
}

/* ── Payables and purchases ──────────────────────────────────────────────────── */

function BillTable({ title, rows, label }: { title: string; rows: BillLite[]; label: string }) {
  const nav = useNavigate()
  return <FinTable title={title} subtitle={[label]} rows={rows} initialSort={{ col: 'date', desc: true }} total={{ bill: 'Total', amount: splitLabel(sumSplit(rows)) }}
    onRow={(b) => b.bookingRef && nav(bookingPath(b.bookingRef, 'invoicing'))} href={(b) => (b.bookingRef ? bookingPath(b.bookingRef, 'invoicing') : undefined)}
    cols={[
      { key: 'bill', label: 'Bill', value: (b) => b.billNo },
      { key: 'vendor', label: 'Vendor', value: (b) => b.vendor },
      { key: 'booking', label: 'Booking', value: (b) => b.bookingRef },
      { key: 'date', label: 'Bill date', value: (b) => b.billDate ?? '' },
      { key: 'status', label: 'Status', value: (b) => b.status },
      { key: 'amount', label: 'Amount', num: true, value: (b) => b.amount, render: (b) => amountIn(b.currency, b.amount, 0) },
      { key: 'cur', label: 'Currency', value: (b) => b.currency },
      { key: 'zoho', label: 'Zoho bill', value: (b) => b.zohoBillNo || 'Not in Zoho' },
    ]} />
}

export function Payables() {
  const f = useFinanceFilters()
  const a = useFinanceAccess()
  const rows = useFeed(() => payables(f.query), [f.query.company])
  return (
    <div className="space-y-4" data-testid="finance-payables">
      <RuleNote>Vendor bills entered and not yet paid, whatever their date (what is owed now). "Due this week" on the owner dashboard comes from the profit engine. {PLAIN}</RuleNote>
      <FeedView feed={rows}>
        {(data) => {
          const by = new Map<string, number>()
          for (const b of data) by.set(b.vendor, (by.get(b.vendor) ?? 0) + 1)
          return (
            <div className="space-y-3">
              <Panel title="Open bills by vendor (number of bills)">
                <RankBars items={[...by].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }))} unit="bills" color={VIZ[1]} />
              </Panel>
              <BillTable title="Open payables" rows={data} label="Open now" />
            </div>
          )
        }}
      </FeedView>
      {/* final decisions: "Bills not yet matched in Zoho" moved here from Home (its own box still decides who sees it) */}
      {a.see('fin.unmatched_bills') && <FinStemScope stem="fin.unmatched_bills"><div id="unmatched-bills"><UnmatchedBillsList /></div></FinStemScope>}
    </div>
  )
}

export function Purchases() {
  const f = useFinanceFilters()
  const rows = useFeed(() => purchases(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <div className="space-y-4" data-testid="finance-purchases">
      <Section title="Vendor bills">
        <RuleNote>Every vendor bill dated in the period, rejected ones left out. {PLAIN}</RuleNote>
        <FeedView feed={rows}>
          {(data) => {
            const months = [...new Set(data.map((b) => (b.billDate ?? '').slice(0, 7)).filter(Boolean))].sort()
            const curs = [...new Set(data.map((b) => b.currency))]
            return (
              <div className="space-y-3">
                <Panel title="Bills per month (number of bills)">
                  <Bars data={months.map((m) => ({ label: monthShort(m), ...Object.fromEntries(curs.map((c) => [c, data.filter((b) => b.billDate?.startsWith(m) && b.currency === c).length])) }))} x="label" stacked
                    series={curs.map((c, i) => ({ key: c, label: `${c} bills`, color: VIZ[i % VIZ.length] }))} height={220} />
                </Panel>
                <BillTable title="Purchases" rows={data} label={f.label} />
              </div>
            )
          }}
        </FeedView>
      </Section>
      <Section title="Other expenses">
        <FeedNote feed={needsZoho('Overheads and other expenses')} />
      </Section>
    </div>
  )
}

/* ── Agents ──────────────────────────────────────────────────────────────────── */

export function Agents() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const rows = useFeed(() => agentProfit(f.query), [f.query.company, f.query.from, f.query.to])
  const lines = useFeed(() => rebates(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <div className="space-y-4" data-testid="finance-agents">
      <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-4 py-3">
        <FileSpreadsheet size={18} style={{ color: VIZ[6] }} />
        <div className="text-[13px]"><b className="text-text">Agent statements (SOA)</b><p className="text-text-muted">Each agent's statement, month by month.</p></div>
        <Link to="/soa" className="ml-auto rounded-btn border border-border px-3 py-1.5 text-[12px] text-accent hover:bg-surface-head">Open agent SOA</Link>
      </div>
      <Section title="Agent profit and rebate">
        <FeedView feed={rows}>
          {(data) => (
            <div className="space-y-3">
              <Panel title="GP by agent">
                <RankBars items={[...data].sort((a, b) => moneyRaw(b.gp, f.showIn) - moneyRaw(a.gp, f.showIn)).map((r) => ({ label: r.agent, value: moneyRaw(r.gp, f.showIn) }))} unit={f.showIn} color={VIZ[6]}
                  onPick={(k) => { const r = data.find((x) => x.agent === k); if (r && go.drill) go.bookings(r.bookingIds, `Agent: ${k}`) }} />
              </Panel>
              <FinTable title="Agent profit and rebate" subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `Agent: ${r.agent}`) : undefined}
                cols={[
                  { key: 'agent', label: 'Agent', value: (r) => r.agent },
                  { key: 'n', label: 'Bookings', num: true, value: (r) => r.bookings },
                  { key: 'teu', label: 'TEU', num: true, value: (r) => r.teu },
                  profitCol<AgentProfitRow>('gp', 'GP', (r) => r.gp, f.showIn),
                  moneyCol<AgentProfitRow>('reb', 'Rebate received', (r) => r.rebate, f.showIn),
                ]} />
            </div>
          )}
        </FeedView>
      </Section>
      <Section title="Rebate by booking">
        <RuleNote>Rebate as typed per container on the booking, × containers, from the profit engine. Each booking's rebate is from or to a party (from the agent unless another party is picked).</RuleNote>
        <FeedView feed={lines}>
          {(data) => <FinTable title="Rebate by booking" subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.booking(r.bookingId) : undefined} href={(r) => go.href(r.bookingId)}
            cols={[
              { key: 'ref', label: 'Booking', value: (r) => r.ref },
              { key: 'agent', label: 'Agent', value: (r) => r.agent },
              { key: 'line', label: 'Line', value: (r) => r.line },
              moneyCol<RebateLine>('paid', 'Paid to line', (r) => r.paidToLine, f.showIn),
              moneyCol<RebateLine>('buy', 'Buy', (r) => r.buy, f.showIn),
              { key: 'cont', label: 'Containers', num: true, value: (r) => r.containers },
              { key: 'who', label: 'From / to', value: (r) => r.rebateWho ?? '' },
              moneyCol<RebateLine>('reb', 'Rebate', (r) => r.rebate, f.showIn),
            ]} />}
        </FeedView>
      </Section>
    </div>
  )
}

/* ── Taxes ───────────────────────────────────────────────────────────────────── */

export function Taxes() {
  const items = useMemo(() => [
    { t: 'GST summary (output and input)', where: 'Reports, then GST, then GST Summary' },
    { t: 'GST returns (GSTR-1, GSTR-3B)', where: 'Taxes, then GST Filing' },
    { t: 'TDS deducted and payable', where: 'Reports, then TDS or Taxes, then TDS' },
  ], [])
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3" data-testid="finance-taxes">
        {items.map(({ t, where }, i) => <Panel key={t} title={<span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: VIZ[i + 3] }} />{t}</span>}><OpenInZoho what={t} where={where} /></Panel>)}
      </div>
      {/* 1520 (change 2): Form 16A from customers who cut TDS, tracked each quarter */}
      <Form16aPanel />
    </div>
  )
}

/* ── Bills not yet matched in Zoho (on Payables since the final decisions; Home shows only the count) ── */

export function UnmatchedBillsList() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const bills = useFeed(() => unmatchedBills({ ...f.query, from: '2000-01-01', to: f.today }), [f.query.company, f.today])
  // sweep item 11: with Zoho not connected nothing can be matched, so the empty list says that instead of "everything is matched"
  const [zohoOn, setZohoOn] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.from('zoho_connections').select('connected').maybeSingle())
      .then(({ data }) => { if (live) setZohoOn(!!(data as { connected: boolean | null } | null)?.connected) }, () => undefined)
    return () => { live = false }
  }, [f.query.company])
  return (
    <FeedView feed={bills}>
      {(rows) => (
        <FinTable title="Bills not yet matched in Zoho" subtitle={['Left out of actual cost until matched in Zoho', 'All dates']} rows={rows} initialSort={{ col: 'date', desc: false }}
          empty={zohoOn === false ? 'Zoho is not connected for this company, so no bill is matched yet.' : 'Every vendor bill is matched in Zoho.'}
          toolbar={<RuleNote>Cost counts only from bills matched in Zoho. Each line opens the bill on its booking.</RuleNote>}
          onRow={(b) => b.bookingRef && nav(bookingPath(b.bookingRef, 'invoicing'))} href={(b) => (b.bookingRef ? bookingPath(b.bookingRef, 'invoicing') : undefined)}
          cols={[
            { key: 'bill', label: 'Bill', value: (b) => b.billNo, render: (b) => <span className="inline-flex items-center gap-1 text-accent">{b.billNo}<ExternalLink size={11} /></span> },
            { key: 'vendor', label: 'Vendor', value: (b) => b.vendor },
            { key: 'booking', label: 'Booking', value: (b) => b.bookingRef },
            { key: 'date', label: 'Bill date', value: (b) => b.billDate ?? '' },
            { key: 'amount', label: 'Amount', num: true, value: (b) => b.amount, render: (b) => amountIn(b.currency, b.amount, 0) },
            { key: 'cur', label: 'Currency', value: (b) => b.currency },
            { key: 'why', label: 'Why', value: (b) => b.reason },
          ]} />
      )}
    </FeedView>
  )
}
