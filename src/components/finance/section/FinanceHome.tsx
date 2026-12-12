import { useNavigate } from 'react-router-dom'
import { ExternalLink } from 'lucide-react'
import { Panel, RankBars, Trend, VIZ } from '../../reports/ops/Charts'
import { amountIn } from '../shared'
import { ownerFigures, overdueAsOf, profitByMonth, unmatchedBills, type OwnerFigureKey } from './financeApi'
import { useFinanceFilters, useFinanceNav } from './financeFilters'
import { FinStemScope, reportStem, useFinanceAccess, type FinStem } from './financeAccess'
import { FeedView, FigureTile, FinTable, RuleNote, moneyRaw, useFeed } from './ui'
import { monthShort } from '../../reports/ops/opsReportData'

/**
 * Finance home: the owner dashboard. Six figures against last month (month's GP, net profit, bank balance, overdue receivables,
 * payables due this week, GP per TEU), the profit trend, who owes the most, and the "Bills not yet matched in Zoho" list with
 * a link to each bill.
 */
/** The box that opens each figure's target page. */
const OPEN_STEM: Record<OwnerFigureKey, FinStem> = {
  gp: 'fin.booking_profit', net_profit: 'fin.overview', bank_balance: 'fin.overview', overdue_receivables: reportStem('cash-collections'),
  payables_due_week: 'fin.payables', gp_per_teu: reportStem('gp-per-teu'),
}
const OPEN: Record<OwnerFigureKey, string> = {
  gp: '/finance/booking-profit',
  net_profit: '/finance/overview',
  bank_balance: '/finance/overview',
  overdue_receivables: '/finance/reports/cash-collections',
  payables_due_week: '/finance/payables',
  gp_per_teu: '/finance/reports/gp-per-teu',
}

/** Home: the owner dashboard (its own box) and the unmatched bills list (its own box), each shown only when ticked. */
export function FinanceHome() {
  const a = useFinanceAccess()
  return (
    <div className="space-y-4" data-testid="finance-home">
      {a.see('fin.home') && <FinStemScope stem="fin.home"><OwnerDashboard /></FinStemScope>}
      {a.see('fin.unmatched_bills') && <FinStemScope stem="fin.unmatched_bills"><UnmatchedBillsList /></FinStemScope>}
    </div>
  )
}

function OwnerDashboard() {
  const f = useFinanceFilters()
  const go = useFinanceNav()
  const a = useFinanceAccess()
  // the dashboard is always this month against last month, for the company picked
  const month = { company: f.query.company, from: f.today.slice(0, 7) + '-01', to: f.today }
  const figures = useFeed(async () => ({ state: 'ready' as const, data: await ownerFigures(month, f.today), source: 'erp' as const, asOf: '' }), [month.company, f.today])
  const trend = useFeed(() => profitByMonth({ ...month, from: `${Number(f.today.slice(0, 4)) - 1}${f.today.slice(4, 7)}-01` }), [month.company, f.today])
  const overdue = useFeed(() => overdueAsOf(f.today, f.query.company), [f.query.company, f.today])

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {figures?.state === 'ready'
          ? figures.data.map((fig, i) => <FigureTile key={fig.key} label={fig.label} hint={fig.hint} feed={fig.feed} showIn={f.showIn} color={VIZ[i % VIZ.length]} onOpen={a.see(OPEN_STEM[fig.key]) ? () => go.to(OPEN[fig.key]) : undefined} />)
          : Array.from({ length: 6 }, (_, i) => <div key={i} className="h-[92px] animate-pulse rounded-card border border-border bg-surface" />)}
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Panel className="xl:col-span-2" title="GP and net profit, last 12 months" note={go.drill ? "Profit month = the booking's one profit month. Click a month to open its bookings." : "Profit month = the booking's one profit month."}>
          <FeedView feed={trend}>
            {(rows) => (
              <>
                <Trend data={rows.map((r) => ({ label: monthShort(r.month), gp: moneyRaw(r.gp, f.showIn), est: moneyRaw(r.estimatedGp, f.showIn), net: moneyRaw(r.netProfit, f.showIn) }))} x="label"
                  series={[{ key: 'gp', label: 'Actual GP', color: VIZ[2] }, { key: 'est', label: 'Estimated GP', color: VIZ[0] }, { key: 'net', label: 'Net profit', color: VIZ[6] }]} />
                {go.drill && <div className="mt-2 flex flex-wrap gap-1">
                  {rows.map((r) => <button key={r.month} type="button" onClick={() => go.bookings(r.bookingIds, `Bookings with profit month ${monthShort(r.month)}`)} className="rounded border border-border px-2 py-0.5 text-[11px] text-text-2 hover:bg-surface-head">{monthShort(r.month)}</button>)}
                </div>}
              </>
            )}
          </FeedView>
        </Panel>
        <Panel title="Overdue, by customer" note={a.see(reportStem('cash-collections')) ? 'Count of overdue invoices. Click a customer for their invoices.' : 'Count of overdue invoices.'}>
          <FeedView feed={overdue}>
            {(rows) => {
              const by = new Map<string, number>()
              for (const r of rows) by.set(r.party, (by.get(r.party) ?? 0) + 1)
              return <RankBars items={[...by].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }))} unit="invoices" color={VIZ[7]} limit={8}
                onPick={a.see(reportStem('cash-collections')) ? (c) => go.to('/finance/reports/cash-collections', { party: c }) : undefined} />
            }}
          </FeedView>
        </Panel>
      </div>
    </>
  )
}

function UnmatchedBillsList() {
  const f = useFinanceFilters()
  const nav = useNavigate()
  const bills = useFeed(() => unmatchedBills({ ...f.query, from: '2000-01-01', to: f.today }), [f.query.company, f.today])
  return (
      <FeedView feed={bills}>
        {(rows) => (
          <FinTable title="Bills not yet matched in Zoho" subtitle={['Left out of actual cost until matched in Zoho', COMPANYLESS]} rows={rows} initialSort={{ col: 'date', desc: false }}
            empty="Every vendor bill is matched in Zoho."
            toolbar={<RuleNote>Cost counts only from bills matched in Zoho. Each line opens the bill on its booking.</RuleNote>}
            onRow={(b) => b.bookingRef && nav(`/freight/${encodeURIComponent(b.bookingRef)}?tab=invoicing`)}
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

const COMPANYLESS = 'All dates'
