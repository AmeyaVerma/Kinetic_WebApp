import { lazy, Suspense } from 'react'
import { Bars, Panel, VIZ } from '../../reports/ops/Charts'
import { ownerFigures, overdueAsOf, profitByMonth, unbilledJobs, unmatchedBills, type OwnerFigureKey } from './financeApi'
import { useFinanceFilters, useFinanceNav } from './financeFilters'
import { FinStemScope, reportStem, useFinanceAccess, type FinStem } from './financeAccess'
import { FeedView, FigureTile, FinTable, SplitText, moneyRaw, useFeed } from './ui'
import { monthShort } from '../../reports/ops/opsReportData'
import { useCompanyKind } from '../../../lib/company'
import { useFeature } from '../../../lib/features'
import { KL_UNBILLED_RULE, UNBILLED_RULE } from '../../../lib/unbilled'
import { CompanySummary } from '../../figures/CompanySummary'
import { MetricCard } from '../../ui/MetricCard'
import { CountUp } from '../../ui/motionKit'

const Overview = lazy(() => import('./screens').then((m) => ({ default: m.Overview })))
const UnmatchedBillsList = lazy(() => import('./screens').then((m) => ({ default: m.UnmatchedBillsList })))

/**
 * Finance home (final decisions, 15 Dec): Home and Overview are one tab. Six figures against last month, an Unbilled jobs tile and
 * a "Bills not yet matched in Zoho" count tile (the list itself is on Payables), GP for every month of the financial year as bars,
 * overdue by customer as amounts by age, then the Zoho statements and the profit by month table that were on Overview.
 */
/** The box that opens each figure's target page. */
const OPEN_STEM: Record<OwnerFigureKey, FinStem> = {
  gp: 'fin.booking_profit', net_profit: 'fin.overview', bank_balance: 'fin.bank', overdue_receivables: reportStem('cash-collections'),
  payables_due_week: 'fin.payables', gp_per_teu: reportStem('gp-per-teu'),
}
const OPEN: Partial<Record<OwnerFigureKey, string>> = {
  gp: '/finance/booking-profit',
  overdue_receivables: '/finance/reports/cash-collections',
  payables_due_week: '/finance/payables',
  gp_per_teu: '/finance/reports/gp-per-teu',
  // card review (20 Dec): every card opens something; the bank balance opens the Bank page
  bank_balance: '/finance/bank',
}
/** Net profit has no page of its own: it scrolls to the Zoho Profit and Loss lower on this page (card review, 20 Dec). */
const toStatements = () => document.getElementById('zoho-statements')?.scrollIntoView({ behavior: 'smooth', block: 'start' })

/** Indian financial year (April to March) holding the day. */
function fyOf(today: string) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7))
  const start = m >= 4 ? y : y - 1
  const months = Array.from({ length: 12 }, (_, i) => { const mm = ((3 + i) % 12) + 1; return `${mm >= 4 ? start : start + 1}-${String(mm).padStart(2, '0')}` })
  return { from: `${start}-04-01`, to: `${start + 1}-03-31`, months }
}

export function FinanceHome() {
  const a = useFinanceAccess()
  return (
    <div className="space-y-4" data-testid="finance-home">
      <CompanySummary only="profit" />
      {(a.see('fin.home') || a.see('fin.unmatched_bills')) && <FinStemScope stem="fin.home"><OwnerDashboard /></FinStemScope>}
      <Suspense fallback={null}>
        {/* someone with the unmatched bills box but not Payables still sees the list here */}
        {a.see('fin.unmatched_bills') && !a.see('fin.payables') && <FinStemScope stem="fin.unmatched_bills"><UnmatchedBillsList /></FinStemScope>}
        {a.see('fin.overview') && <FinStemScope stem="fin.overview"><Overview embedded /></FinStemScope>}
      </Suspense>
    </div>
  )
}

function CountTile({ label, hint, count, color, unit, onOpen }: { label: string; hint: string; count: number | null; color: string; unit: string; onOpen?: () => void }) {
  // card review (20 Dec): the one card style
  return <MetricCard label={label} title={hint} color={color} value={count === null ? undefined : <CountUp value={count.toLocaleString('en-IN')} />} loading={count === null} sub={unit} onOpen={onOpen} />
}

const AGES = ['0–30 days', '31–60 days', '61–90 days', '90+ days'] as const
const ageOf = (late: number) => (late <= 30 ? 0 : late <= 60 ? 1 : late <= 90 ? 2 : 3)

function OwnerDashboard() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const a = useFinanceAccess()
  const fy = fyOf(f.today), rks = useCompanyKind() === 'rks', rule = useFeature('freight_profit'), one = useFeature('unbilled_one_list')
  // the figures are always this month against last month, for the company open at the top
  const month = { company: f.query.company, from: f.today.slice(0, 7) + '-01', to: f.today }
  const figures = useFeed(async () => ({ state: 'ready' as const, data: await ownerFigures(month, f.today), source: 'erp' as const, asOf: '' }), [month.company, f.today])
  const year = useFeed(() => profitByMonth({ company: f.query.company, from: fy.from, to: fy.to }), [f.query.company, fy.from])
  const overdue = useFeed(() => overdueAsOf(f.today, f.query.company), [f.query.company, f.today])
  const unbilled = useFeed(() => unbilledJobs({ company: f.query.company, from: fy.from, to: f.today }, f.today), [f.query.company, f.today, fy.from])
  const unmatched = useFeed(() => (a.see('fin.unmatched_bills') ? unmatchedBills({ ...f.query, from: '2000-01-01', to: f.today }) : Promise.resolve({ state: 'ready' as const, data: [], source: 'erp' as const, asOf: '' })),
    [f.query.company, f.today, a.see('fin.unmatched_bills')])
  const home = a.see('fin.home')
  const count = (feed: { state: string; data?: unknown } | undefined) => (feed?.state === 'ready' && Array.isArray(feed.data) ? feed.data.length : null)

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {home && (figures?.state === 'ready'
          ? figures.data.map((fig, i) => <FigureTile key={fig.key} label={fig.label} hint={fig.hint} feed={fig.feed} showIn={f.showIn} color={VIZ[i % VIZ.length]} profit={fig.key === 'gp' || fig.key === 'net_profit' || fig.key === 'gp_per_teu'}
            onOpen={fig.key === 'net_profit' ? (a.see('fin.overview') ? toStatements : undefined) : OPEN[fig.key] && a.see(OPEN_STEM[fig.key]) ? () => go.to(OPEN[fig.key]!) : undefined} />)
          : Array.from({ length: 6 }, (_, i) => <div key={i} className="h-[92px] animate-pulse rounded-card border border-border bg-surface" />))}
        {home && <CountTile label="Unbilled jobs" hint={rks ? UNBILLED_RULE : one ? KL_UNBILLED_RULE : 'Bookings this financial year that have sailed with no issued Tax Invoice (a proforma alone still counts as unbilled).'}
          count={count(unbilled)} unit="sailed, no sales invoice yet" color={VIZ[7]}
          onOpen={a.see(reportStem('unbilled-jobs')) ? () => go.to('/finance/reports/unbilled-jobs', { p: 'this-fy' }) : undefined} />}
        {a.see('fin.unmatched_bills') && !(rks && !count(unmatched)) && <CountTile label="Bills not matched in Zoho" hint="Vendor bills left out of actual cost until matched in Zoho. The list is on Payables."
          count={count(unmatched)} unit={a.see('fin.payables') ? 'open the list on Payables' : 'listed below'} color={VIZ[1]}
          onOpen={a.see('fin.payables') ? () => go.to('/finance/payables') : undefined} />}
      </div>

      {home && <div className="space-y-4">
        <Panel title={`GP by month, financial year ${fy.from.slice(0, 4)}-${fy.to.slice(2, 4)}`}
          note={go.drill ? "Profit month = the booking's one profit month. Click a month below to open its bookings." : "Profit month = the booking's one profit month."}>
          <FeedView feed={year}>
            {(rows) => {
              const by = new Map(rows.map((r) => [r.month.slice(0, 7), r]))
              const data = fy.months.map((m) => { const r = by.get(m); return { label: monthShort(m), gp: r ? moneyRaw(r.gp, f.showIn) : 0, est: r ? moneyRaw(r.estimatedGp, f.showIn) : 0 } })
              return (
                <>
                  <Bars data={data} x="label" series={[{ key: 'gp', label: rule ? 'Profit' : 'Actual GP', color: VIZ[2] }, { key: 'est', label: 'Estimated GP', color: VIZ[0] }]} />
                  {go.drill && rows.length > 0 && <div className="mt-2 flex flex-wrap gap-1">
                    {rows.map((r) => <button key={r.month} type="button" onClick={() => go.bookings(r.bookingIds, `Bookings with profit month ${monthShort(r.month)}`)} className="rounded border border-border px-2 py-0.5 text-[11px] text-text-2 hover:bg-surface-head">{monthShort(r.month)}</button>)}
                  </div>}
                </>
              )
            }}
          </FeedView>
        </Panel>
        <Panel title="Overdue, by customer" note={a.see(reportStem('cash-collections')) ? 'Amount overdue by days past due. Click a customer for their invoices.' : 'Amount overdue by days past due.'}>
          <FeedView feed={overdue}>
            {(rows) => {
              const t = Date.parse(f.today + 'T00:00:00Z')
              type Row = { party: string; ages: Record<string, number>[]; total: Record<string, number>; sortKey: number }
              const by = new Map<string, Row>()
              for (const r of rows) {
                const late = r.dueDate ? Math.round((t - Date.parse(r.dueDate + 'T00:00:00Z')) / 86_400_000) : 0
                const row: Row = by.get(r.party) ?? { party: r.party, ages: AGES.map(() => ({} as Record<string, number>)), total: {}, sortKey: 0 }
                const age = row.ages[ageOf(late)]
                age[r.currency] = (age[r.currency] ?? 0) + r.amount
                row.total[r.currency] = (row.total[r.currency] ?? 0) + r.amount
                row.sortKey += r.currency === 'INR' ? r.amount : r.amount * 85
                by.set(r.party, row)
              }
              const list = [...by.values()].sort((x, y) => y.sortKey - x.sortKey)
              return (
                <FinTable title="Overdue by customer" subtitle={['Overdue today, by days past due']} rows={list} initialSort={{ col: 'total', desc: true }}
                  empty="Nothing is overdue."
                  onRow={a.see(reportStem('cash-collections')) ? (r) => go.to('/finance/reports/cash-collections', { party: r.party }) : undefined}
                  cols={[
                    { key: 'party', label: 'Customer', value: (r) => r.party },
                    ...AGES.map((label, i) => ({ key: `a${i}`, label, num: true, value: (r: Row) => Object.values(r.ages[i]).reduce((s, v) => s + v, 0), render: (r: Row) => <SplitText split={r.ages[i]} /> })),
                    { key: 'total', label: 'Total', num: true, value: (r) => r.sortKey, render: (r) => <SplitText split={r.total} /> },
                  ]} />
              )
            }}
          </FeedView>
        </Panel>
      </div>}
    </>
  )
}
