import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { Bars, Panel, RankBars, VIZ } from '../../reports/ops/Charts'
import { monthShort } from '../../reports/ops/opsReportData'
import { amountIn, useIsAdmin } from '../shared'
import {
  agentScorecard, cashForecast, customerProfit, fxGainLoss, gpPerTeu, leakage, marginAlerts, overdueAsOf, sumSplit, unbilledJobs,
  type AgentScoreRow, type CashForecastRow, type CustomerProfitRow, type FxRow, type GpPerTeuRow, type InvoiceLite, type LeakageRow, type MarginAlertRow, type Money, type ShowIn, type UnbilledJob,
} from './financeApi'
import { useFinanceFilters, useFinanceNav } from './financeFilters'
import { FinStemScope, reportStem, useFinanceAccess } from './financeAccess'
import { KL_UNBILLED_RULE, loadUnbilled, missingWord, UNBILLED_RULE } from '../../../lib/unbilled'
import { useFeature } from '../../../lib/features'
import { ageColors, FeedView, FinTable, useProfitRule, OpenInZoho, MoneyText, RuleNote, SplitText, moneyRaw, splitLabel, useFeed, type FinCol } from './ui'
import { profitTone } from '../../../lib/profitTone'
import { useCompanyKind } from '../../../lib/company'
import { STAFF_REPORT_BODY } from './StaffFinance'
import { fp, isFx } from './fxFinance'
import { STAFF_REPORTS } from './staffFinanceCalc'
import { useBackState } from '../../../lib/backState'

function moneyCol<R>(key: string, label: string, get: (r: R) => Money | null | undefined, showIn: ShowIn, profit = false): FinCol<R> {
  return { key, label: `${label} (${showIn})`, num: true, value: (r) => moneyRaw(get(r), showIn), render: (r) => <MoneyText m={get(r)} showIn={showIn} profit={profit} /> }
}
/** A profit, GP or net profit column: green above 0, red at 0 or below. */
const profitCol = <R,>(key: string, label: string, get: (r: R) => Money | null | undefined, showIn: ShowIn) => moneyCol<R>(key, label, get, showIn, true)
const pct = (n: number | null) => (n == null ? '' : `${n.toFixed(1)}%`)
/** A margin percentage on screen: green above 0, red at 0 or below. */
const pctTone = (n: number | null) => (n == null ? '' : <span className={profitTone(n)}>{pct(n)}</span>)
const pill = (on: boolean) => `rounded px-2.5 py-1 text-[12px] font-medium ${on ? 'bg-accent-tint text-accent' : 'text-text-2 hover:bg-surface-head'}`

/* ── Report list ─────────────────────────────────────────────────────────────── */

export const FINANCE_REPORTS: { key: string; label: string; what: string; source: 'engine' | 'erp' | 'zoho' }[] = [
  { key: 'gp-per-teu', label: 'GP per TEU', what: 'Gross profit per TEU by month, customer or lane.', source: 'engine' },
  { key: 'fx-gain-loss', label: 'Exchange gain/loss', what: 'Dollar invoices at the booked rate against the rate on the day they were settled.', source: 'engine' },
  { key: 'leakage', label: 'Leakage', what: 'Costs with no matching charge, charges below cost, and money left unbilled.', source: 'engine' },
  { key: 'cash-forecast', label: 'Cash forecast', what: 'Money expected in and out, week by week.', source: 'engine' },
  { key: 'tds', label: 'TDS', what: 'Tax deducted at source, deducted and payable.', source: 'zoho' },
  { key: 'unbilled-jobs', label: 'Unbilled jobs', what: 'Bookings that have sailed with no issued Tax Invoice.', source: 'erp' },
  { key: 'margin-alerts', label: 'Margin alerts', what: 'Bookings where the margin dropped below the estimate or turned negative.', source: 'engine' },
  { key: 'cash-collections', label: 'Cash and collections', what: 'Overdue invoices by customer and by age.', source: 'erp' },
  { key: 'agent-scorecard', label: 'Agent scorecard', what: 'The money side of each agent: GP, rebate, open statement and days to settle.', source: 'engine' },
  { key: 'customer-profitability', label: 'Customer profitability', what: 'Revenue, GP, margin and overdue per customer (the invoice party).', source: 'engine' },
]
const SOURCE: Record<'engine' | 'erp' | 'zoho', { text: string; color: string }> = {
  engine: { text: 'Profit engine', color: VIZ[3] },
  erp: { text: 'Live now', color: VIZ[2] },
  zoho: { text: 'In Zoho', color: VIZ[6] },
}

/** 1960 (RKS): the staff reports join the list; on RKS the old TDS pointer to Zoho gives way to the real TDS list. */
/** Fedrex (025): the staff reports only, in its own words. */
const FX_WHAT: Record<string, string> = { 'sales-register': 'Every tax invoice, credit and debit note in the period.', 'purchase-register': 'Every approved purchase bill in the period.' }
function reportsFor(rks: boolean) {
  if (isFx()) return STAFF_REPORTS.map((r) => ({ key: r.key, label: r.label, what: FX_WHAT[r.key] ?? r.what, source: 'erp' as const }))
  if (!rks) return FINANCE_REPORTS
  return [...STAFF_REPORTS.map((r) => ({ key: r.key, label: r.label, what: r.what, source: (r.stem === 'fin.purchases' || r.stem === 'fin.payables' ? 'zoho' : 'erp') as 'erp' | 'zoho' })),
    ...FINANCE_REPORTS.filter((r) => r.key !== 'tds')]
}

export function ReportsIndex() {
  const f = useFinanceFilters()
  const a = useFinanceAccess()
  const rks = useCompanyKind() !== 'fedrex' // Kinetic too (21 Dec)
  const list = reportsFor(rks).filter((r) => a.see(reportStem(r.key)))
  if (rks || isFx()) return <RksReportsIndex list={list} qs={f.qs} />
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="finance-reports">
      {list.length === 0 && <p className="text-[13px] text-text-muted">No Finance reports are open to you. An Admin can tick them in Detailed access.</p>}
      {list.map((r, i) => (
        <Link key={r.key} to={{ pathname: `/finance/reports/${r.key}`, search: f.qs }} className="group flex items-start gap-3 rounded-card border border-border bg-surface px-4 py-3 hover:border-accent">
          <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: VIZ[i % VIZ.length] }} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2"><b className="text-[13px] text-text">{r.label}</b><span className="rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ color: SOURCE[r.source].color, border: `1px solid ${SOURCE[r.source].color}` }}>{SOURCE[r.source].text}</span></div>
            <p className="mt-0.5 text-[12px] text-text-muted">{r.what}</p>
          </div>
          <ChevronRight size={16} className="mt-1 text-text-muted group-hover:text-accent" />
        </Link>
      ))}
    </div>
  )
}

/** RKS (19 Dec): the reports grouped by area, each a card that opens it; the profit reports sit in their own Admin only group. */
const RKS_REPORT_GROUPS: { title: string; adminOnly?: boolean; keys: string[] }[] = [
  { title: 'Money in', keys: ['sales-register', 'sales-by-customer', 'sales-by-month', 'receivables-ageing', 'debtors', 'payments-received', 'collection-speed', 'cash-collections', 'unbilled-jobs'] },
  { title: 'Money out', keys: ['purchase-register', 'purchases-by-vendor', 'payables-ageing', 'creditors', 'payments-due'] },
  { title: 'Tax', keys: ['tds-deducted'] },
  { title: 'Admin only', adminOnly: true, keys: ['gp-per-teu', 'customer-profitability', 'margin-alerts', 'leakage', 'fx-gain-loss', 'agent-scorecard', 'cash-forecast'] },
]
function RksReportsIndex({ list, qs }: { list: { key: string; label: string; what: string }[]; qs: string }) {
  const by = new Map(list.map((r) => [r.key, r]))
  const groups = RKS_REPORT_GROUPS.map((g) => ({ ...g, items: g.keys.map((k) => by.get(k)).filter((x): x is { key: string; label: string; what: string } => !!x) })).filter((g) => g.items.length)
  if (!groups.length) return <p className="text-[13px] text-text-muted">No Finance reports are open to you. An Admin can tick them in Detailed access.</p>
  return (
    <div className="space-y-7" data-testid="finance-reports">
      {groups.map((g, gi) => (
        <section key={g.title}>
          <h3 className={`mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] ${g.adminOnly ? 'text-warning' : 'text-text-muted'}`}>{g.title}</h3>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {g.items.map((r, i) => {
              const color = VIZ[(gi * 3 + i) % VIZ.length]
              return (
                <Link key={r.key} to={{ pathname: fp(`/finance/reports/${r.key}`), search: qs }}
                  className="group flex items-center gap-3 rounded-[12px] border border-border bg-surface px-4 py-3.5 transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] text-[13px] font-bold" style={{ background: `color-mix(in srgb, ${color} 16%, transparent)`, color }}>{r.label.slice(0, 1)}</span>
                  <span className="min-w-0 flex-1"><b className="block text-[13px] text-text">{r.label}</b><span className="block truncate text-[11.5px] text-text-muted">{r.what}</span></span>
                  <ChevronRight size={16} className="text-text-muted transition group-hover:translate-x-0.5 group-hover:text-accent" />
                </Link>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}

export function FinanceReport() {
  const { key = '' } = useParams()
  const f = useFinanceFilters()
  const a = useFinanceAccess()
  const rks = useCompanyKind() !== 'fedrex' // Kinetic too (21 Dec)
  const meta = reportsFor(rks).find((r) => r.key === key)
  if (!meta || (a.loaded && !a.see(reportStem(key)))) return <Navigate to={{ pathname: fp('/finance/reports'), search: f.qs }} replace />
  if (!a.loaded) return null
  const Body = (rks || isFx() ? STAFF_REPORT_BODY[key] : undefined) ?? BODY[key]
  return (
    <FinStemScope stem={reportStem(key)}>
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        <Link to={{ pathname: fp('/finance/reports'), search: f.qs }} className="text-accent hover:underline">Reports</Link><ChevronRight size={13} className="text-text-muted" /><b className="text-text">{meta.label}</b>
        <span className="text-text-muted">· {meta.what}</span>
      </div>
      <Body />
    </div>
    </FinStemScope>
  )
}

/* ── Engine reports ──────────────────────────────────────────────────────────── */

function GpPerTeuReport() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const [by, setBy] = useBackState<'month' | 'customer' | 'lane'>('fin-gp-teu.by', 'month')
  const rows = useFeed(() => gpPerTeu(f.query, by), [f.query.company, f.query.from, f.query.to, by])
  return (
    <div className="space-y-3">
      <span className="inline-flex gap-1">{(['month', 'customer', 'lane'] as const).map((k) => <button key={k} type="button" className={pill(by === k)} onClick={() => setBy(k)}>By {k}</button>)}</span>
      <FeedView feed={rows}>
        {(data) => (
          <div className="space-y-3">
            <Panel title="GP per TEU">
              <Bars data={data.map((r) => ({ label: by === 'month' ? monthShort(r.key) : r.key, v: moneyRaw(r.gpPerTeu, f.showIn) }))} x="label" series={[{ key: 'v', label: `GP per TEU (${f.showIn})`, color: VIZ[2] }]} />
            </Panel>
            <FinTable title="GP per TEU" subtitle={[f.label, `By ${by}`]} rows={data} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `GP per TEU: ${r.key}`) : undefined}
              cols={[
                { key: 'key', label: by[0].toUpperCase() + by.slice(1), value: (r) => r.key, render: (r) => (by === 'month' ? monthShort(r.key) : r.key) },
                { key: 'teu', label: 'TEU', num: true, value: (r) => r.teu },
                profitCol<GpPerTeuRow>('gp', 'GP', (r) => r.gp, f.showIn),
                profitCol<GpPerTeuRow>('per', 'GP per TEU', (r) => r.gpPerTeu, f.showIn),
              ]} />
          </div>
        )}
      </FeedView>
    </div>
  )
}

function FxReport() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const rows = useFeed(() => fxGainLoss(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <div className="space-y-3">
      <RuleNote>The rate is that day's rate. A line with no rate for its day shows "no rate" and is left out of the total.</RuleNote>
      <FeedView feed={rows}>
        {(data) => <FinTable title="Exchange gain/loss" subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.booking(r.bookingId) : undefined} href={(r) => go.href(r.bookingId)}
          cols={[
            { key: 'ref', label: 'Booking', value: (r) => r.ref },
            { key: 'customer', label: 'Customer', value: (r) => r.customer },
            { key: 'amount', label: 'Amount', num: true, value: (r) => r.amount, render: (r) => amountIn(r.currency, r.amount, 0) },
            { key: 'booked', label: 'Booked rate', num: true, value: (r) => r.rateBooked ?? '', render: (r) => (r.rateBooked == null ? 'no rate' : r.rateBooked.toFixed(2)) },
            { key: 'settled', label: 'Settled rate', num: true, value: (r) => r.rateSettled ?? '', render: (r) => (r.rateSettled == null ? 'no rate' : r.rateSettled.toFixed(2)) },
            moneyCol<FxRow>('gl', 'Gain or loss', (r) => (r.noRate ? null : r.gainLoss), f.showIn),
          ]} />}
      </FeedView>
    </div>
  )
}

function LeakageReport() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const rows = useFeed(() => leakage(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <FeedView feed={rows}>
      {(data) => {
        const kinds = new Map<string, number>()
        for (const r of data) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + moneyRaw(r.amount, f.showIn))
        return (
          <div className="space-y-3">
            <Panel title="Leakage by kind"><RankBars items={[...kinds].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }))} unit={f.showIn} color={VIZ[7]} /></Panel>
            <FinTable title="Leakage" subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.booking(r.bookingId) : undefined} href={(r) => go.href(r.bookingId)}
              cols={[
                { key: 'ref', label: 'Booking', value: (r) => r.ref },
                { key: 'customer', label: 'Customer', value: (r) => r.customer },
                { key: 'kind', label: 'Kind', value: (r) => r.kind },
                { key: 'detail', label: 'Detail', value: (r) => r.detail },
                moneyCol<LeakageRow>('amt', 'Amount', (r) => r.amount, f.showIn),
              ]} />
          </div>
        )
      }}
    </FeedView>
  )
}

function CashForecastReport() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const rows = useFeed(() => cashForecast(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <FeedView feed={rows}>
      {(data) => (
        <div className="space-y-3">
          <Panel title="Money in and out, by week">
            <Bars data={data.map((r) => ({ label: r.week, inflow: moneyRaw(r.inflow, f.showIn), outflow: moneyRaw(r.outflow, f.showIn) }))} x="label"
              series={[{ key: 'inflow', label: 'Coming in', color: VIZ[2] }, { key: 'outflow', label: 'Going out', color: VIZ[7] }]} />
          </Panel>
          <FinTable title="Cash forecast" subtitle={[f.label]} rows={data} initialSort={{ col: 'week', desc: false }} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `Cash forecast: week of ${r.week}`) : undefined}
            cols={[
              { key: 'week', label: 'Week starting', value: (r) => r.week },
              moneyCol<CashForecastRow>('in', 'Coming in', (r) => r.inflow, f.showIn),
              moneyCol<CashForecastRow>('out', 'Going out', (r) => r.outflow, f.showIn),
              moneyCol<CashForecastRow>('net', 'Net', (r) => r.net, f.showIn),
            ]} />
        </div>
      )}
    </FeedView>
  )
}

function MarginAlertsReport() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const rows = useFeed(() => marginAlerts(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <FeedView feed={rows}>
      {(data) => <FinTable title="Margin alerts" subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.booking(r.bookingId) : undefined} href={(r) => go.href(r.bookingId)}
        cols={[
          { key: 'ref', label: 'Booking', value: (r) => r.ref },
          { key: 'customer', label: 'Customer', value: (r) => r.customer },
          { key: 'est', label: 'Estimated margin', num: true, value: (r) => r.estimatedMarginPct ?? '', render: (r) => pctTone(r.estimatedMarginPct) },
          { key: 'act', label: 'Actual margin', num: true, value: (r) => r.actualMarginPct ?? '', render: (r) => pctTone(r.actualMarginPct) },
          profitCol<MarginAlertRow>('gp', 'GP', (r) => r.gp, f.showIn),
          { key: 'why', label: 'Why', value: (r) => r.reason },
        ]} />}
    </FeedView>
  )
}

function AgentScorecardReport() {
  // 20 Dec (Ameya): at RKS the agent SOA has no connection with Finance (international agents, settled by credit), so no SOA link or columns here
  const rksNoSoa = useCompanyKind() === 'rks'
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const rows = useFeed(() => agentScorecard(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <FeedView feed={rows}>
      {(data) => <FinTable title="Agent scorecard (money)" subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `Agent: ${r.agent}`) : undefined}
        toolbar={rksNoSoa ? undefined : <Link to="/soa" className="text-[12px] text-accent hover:underline">Agent SOA</Link>}
        cols={[
          { key: 'agent', label: 'Agent', value: (r) => r.agent },
          { key: 'n', label: 'Bookings', num: true, value: (r) => r.bookings },
          { key: 'teu', label: 'TEU', num: true, value: (r) => r.teu },
          profitCol<AgentScoreRow>('gp', 'GP', (r) => r.gp, f.showIn),
          moneyCol<AgentScoreRow>('reb', 'Rebate received', (r) => r.rebate, f.showIn),
          ...(rksNoSoa ? [] : [
            moneyCol<AgentScoreRow>('soa', 'Open on statement', (r) => r.soaOpen, f.showIn),
            { key: 'days', label: 'Days to settle', num: true, value: (r: AgentScoreRow) => r.daysToSettle ?? '' },
          ]),
        ]} />}
    </FeedView>
  )
}

function CustomerProfitReport() {
  const { rule: rks, note } = useProfitRule()
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const rows = useFeed(() => customerProfit(f.query), [f.query.company, f.query.from, f.query.to])
  return (
    <div className="space-y-3">
      <RuleNote>Customer profit follows the invoice party, not the booking party.{rks && ` ${note}`}</RuleNote>
      <FeedView feed={rows}>
        {(data) => (
          <div className="space-y-3">
            <Panel title="Top customers by GP">
              <RankBars items={[...data].sort((a, b) => moneyRaw(b.gp, f.showIn) - moneyRaw(a.gp, f.showIn)).map((r) => ({ label: r.customer, value: moneyRaw(r.gp, f.showIn), sub: pct(r.marginPct) }))} unit={f.showIn} color={VIZ[2]}
                onPick={(k) => { const r = data.find((x) => x.customer === k); if (r && go.drill) go.bookings(r.bookingIds, `Customer: ${k}`) }} />
            </Panel>
            <FinTable title="Customer profitability" subtitle={[f.label]} rows={data} onRow={go.drill ? (r) => go.bookings(r.bookingIds, `Customer: ${r.customer}`) : undefined}
              cols={[
                { key: 'customer', label: 'Customer', value: (r) => r.customer },
                { key: 'n', label: 'Bookings', num: true, value: (r) => r.bookings },
                { key: 'teu', label: 'TEU', num: true, value: (r) => r.teu },
                moneyCol<CustomerProfitRow>('rev', 'Revenue', (r) => r.revenue, f.showIn),
                profitCol<CustomerProfitRow>('gp', 'GP', (r) => r.gp, f.showIn),
                { key: 'm', label: 'Margin', num: true, value: (r) => r.marginPct ?? '', render: (r) => pctTone(r.marginPct) },
                moneyCol<CustomerProfitRow>('od', 'Overdue', (r) => r.overdue, f.showIn),
              ]} />
          </div>
        )}
      </FeedView>
    </div>
  )
}

function TdsReport() {
  return <OpenInZoho what="TDS deducted and payable" where="Reports, then TDS or Taxes, then TDS" />
}

/* ── Live reports (on file today) ────────────────────────────────────────────── */

function UnbilledJobsReport() {
  const rks = useCompanyKind() === 'rks', one = useFeature('unbilled_one_list') && !rks, admin = useIsAdmin()
  const [part, setPart] = useState<Map<string, string>>(new Map())
  useEffect(() => { if (!one) return; let live = true; void loadUnbilled().then((r) => { if (live) setPart(new Map((r ?? []).map((u) => [u.booking_id, missingWord(u) || 'Freight and local invoice to make']))) }); return () => { live = false } }, [one])
  const f = useFinanceFilters()
  const go = useFinanceNav()
  // the database gives staff no profit: the column goes, instead of a red 0 on every line; and
  // at Kinetic a booking with no rate typed has no estimate: it reads as empty, not as a profit of 0
  const gpOf = (r: UnbilledJob) => ((one || !admin) && !r.estimatedGp?.inr ? null : r.estimatedGp)
  const rows = useFeed(() => unbilledJobs(f.query, f.today), [f.query.company, f.query.from, f.query.to, f.today])
  return (
    <div className="space-y-3">
      <RuleNote>{rks ? `Bookings created in the period. ${UNBILLED_RULE}` : one ? `All open now, whatever the period. ${KL_UNBILLED_RULE}` : 'Bookings created in the period that have sailed (or have no sailing date) and have no issued Tax Invoice. A proforma alone still counts as unbilled.'}</RuleNote>
      <FeedView feed={rows}>
        {(data) => <FinTable title="Unbilled jobs" subtitle={one ? ['Open now'] : [f.label]} rows={data} initialSort={{ col: 'days', desc: true }} onRow={go.drill ? (r) => go.booking(r.id) : undefined} href={(r) => go.href(r.id)}
          cols={[
            { key: 'ref', label: 'Booking', value: (r) => r.ref },
            { key: 'customer', label: 'Customer', value: (r) => r.customer },
            { key: 'dir', label: 'Type', value: (r) => r.direction },
            { key: 'lane', label: 'Lane', value: (r) => r.lane },
            { key: 'etd', label: 'Sailed', value: (r) => r.etd },
            { key: 'days', label: 'Days since sailing', num: true, value: (r) => r.daysSinceSailing ?? '' },
            { key: 'pf', label: 'Proforma', value: (r) => (r.hasProforma ? 'Billed on proforma' : '') },
            ...(one ? [{ key: 'part', label: 'To make', value: (r: UnbilledJob) => (r.mode === 'NVOCC' ? part.get(r.id) ?? '' : 'Tax invoice') }] : []),
            ...(data.some((r) => gpOf(r)) ? [profitCol<UnbilledJob>('egp', 'Est. GP waiting', gpOf, f.showIn)] : []),
            { key: 'status', label: 'Status', value: (r) => r.status },
          ]} />}
      </FeedView>
    </div>
  )
}

const daysLate = (due: string | null, today: string) => (due ? Math.round((Date.parse(today + 'T00:00:00Z') - Date.parse(due + 'T00:00:00Z')) / 86_400_000) : 0)
const AGE = ['1-30 days', '31-60 days', '61-90 days', 'Over 90 days'] as const
const ageOf = (d: number) => (d <= 30 ? AGE[0] : d <= 60 ? AGE[1] : d <= 90 ? AGE[2] : AGE[3])

/** The old overdue-invoices view, now inside Finance: issued Tax Invoices past their due date and not paid. */
function CashCollectionsReport() {
  const one = useFeature('owed_one_figure'), kind = useCompanyKind(), warm = useFeature('money_screens'), ages4 = warm ? ageColors(kind).slice(1) : []
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const party = params.get('party') ?? ''
  const rows = useFeed(() => overdueAsOf(f.today, f.query.company), [f.query.company, f.today])
  const setParty = (p: string) => { const next = new URLSearchParams(params); if (p) next.set('party', p); else next.delete('party'); nav({ search: next.toString() }, { replace: true }) }
  return (
    <div className="space-y-3">
      <RuleNote>{one ? 'Tax invoices, unpaid proformas and older invoices in Zoho only, past their due date, as of today, whatever the period. The amount is what is still to come. ' + (kind === 'rks' ? 'Kinetic and Fedrex' : 'RKS and Fedrex') + ' are left out.' : "Issued Tax Invoices and Debit Notes past their due date and not yet paid, as of today, whatever the period. Amounts stay in each invoice's own currency."}</RuleNote>
      <FeedView feed={rows}>
        {(all) => {
          const data = party ? all.filter((r) => r.party === party) : all
          const byParty = new Map<string, InvoiceLite[]>()
          for (const r of all) byParty.set(r.party, [...(byParty.get(r.party) ?? []), r])
          const ages = AGE.map((a) => { const inA = data.filter((r) => ageOf(daysLate(r.dueDate, f.today)) === a); return { age: a, n: inA.length, split: sumSplit(inA) } })
          const cols: FinCol<InvoiceLite>[] = [
            { key: 'no', label: 'Invoice', value: (r) => r.number },
            { key: 'party', label: 'Customer', value: (r) => r.party },
            { key: 'date', label: 'Date', value: (r) => r.invoiceDate ?? '' },
            { key: 'due', label: 'Due', value: (r) => r.dueDate ?? '' },
            { key: 'late', label: 'Days late', num: true, value: (r) => daysLate(r.dueDate, f.today) },
            { key: 'amount', label: 'Amount', num: true, value: (r) => r.amount, render: (r) => amountIn(r.currency, r.amount, 0) },
            { key: 'cur', label: 'Currency', value: (r) => r.currency },
          ]
          return (
            <div className="space-y-3">
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Overdue, by customer (number of invoices)" right={party && <button type="button" className="text-[12px] text-accent hover:underline" onClick={() => setParty('')}>Show all customers</button>}>
                  <RankBars items={[...byParty].sort((a, b) => b[1].length - a[1].length).map(([label, list]) => ({ label, value: list.length, sub: splitLabel(sumSplit(list)) }))} unit="invoices" color={VIZ[7]} onPick={setParty} />
                </Panel>
                <Panel title={party ? `Ageing for ${party}` : 'Ageing'}>
                  <table className="w-full text-[12px]"><tbody>
                    {ages.map((a, i) => <tr key={a.age} className="h-9 border-t border-border first:border-0"><td className="px-2"><span className="mr-2 inline-block h-2 w-2 rounded-full" style={{ background: ages4[i] ?? VIZ[i + 3] }} />{a.age}</td><td className="px-2 text-right font-mono text-text-muted">{a.n}</td><td className="px-2 text-right font-mono text-text"><SplitText split={a.split} /></td></tr>)}
                    <tr className="h-9 border-t-2 border-border font-semibold"><td className="px-2">Total</td><td className="px-2 text-right font-mono">{data.length}</td><td className="px-2 text-right font-mono"><SplitText split={sumSplit(data)} /></td></tr>
                  </tbody></table>
                </Panel>
              </div>
              <FinTable title="Cash and collections: overdue invoices" subtitle={[`As of ${f.today}`, ...(party ? [party] : [])]} rows={data} cols={cols} initialSort={{ col: 'late', desc: true }}
                total={{ no: 'Total', amount: splitLabel(sumSplit(data)) }} onRow={go.drill ? (r) => r.bookingId && go.booking(r.bookingId) : undefined} href={(r) => go.href(r.bookingId)} />
            </div>
          )
        }}
      </FeedView>
    </div>
  )
}

const BODY: Record<string, () => React.ReactNode> = {
  'gp-per-teu': GpPerTeuReport,
  'fx-gain-loss': FxReport,
  leakage: LeakageReport,
  'cash-forecast': CashForecastReport,
  tds: TdsReport,
  'unbilled-jobs': UnbilledJobsReport,
  'margin-alerts': MarginAlertsReport,
  'cash-collections': CashCollectionsReport,
  'agent-scorecard': AgentScorecardReport,
  'customer-profitability': CustomerProfitReport,
}
