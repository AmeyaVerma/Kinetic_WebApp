import { DocDropCard } from '../home/DocDropCard'
import { CompanySummary } from '../figures/CompanySummary'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { inrShort, type Report } from '../../lib/companyReport'
import { loadPorts } from '../../lib/localCharges'
import { closedProfit } from '../../lib/mdHomeKl'
import { mdName, ratesMissing } from '../../lib/mdHome'
import { useRatesMissing } from '../../lib/ratesMissing'
import { useMdParts, useSimpleView } from '../../lib/simpleView'
import { useApprovalsForMe } from '../../lib/useApprovalCount'
import { useBlApprovalCount, useBlApprovalsOn } from '../../lib/blApprovals'
import { useKycRequestsWaiting } from '../../lib/kycBlock'
import { useCurrentUser } from '../../store/useAuthStore'
import { useDataStore } from '../../store/useDataStore'
import { AgentDueNote } from '../kinetic/AgentDueNote'
import { plural } from '../ops/format'
import { Card, OpsPage } from '../ops/ui'
import { Pill } from '../ops/UrgentList'
import { useCompanyReport } from '../ops/useCompanyReport'
import { useMis } from '../ops/useMis'
import { InHero } from '../ui/heroSlot'
import { QuickHeroCard } from '../quick/QuickParts'
import { HeroFigures } from '../ui/rksCards'
import { AskRow, Counted, Few, greeting, readAsks, readOwed, todayLong, useRead } from './MdHome'
import { CountRows, MdAgentsCard, MdFreightCard, MdNvoccCard, type GoRow } from './MdGoingOn'
import { focusLink } from '../ops/bookingFocus'
import { MdNote, MdRow, MdWait } from './MdRow'

/**
 * Home of the MD view at Kinetic (E4, mockup "What each person opens"): sales, margin and TEU of the month, what waits for a yes, the rates to fill and the customers
 * of the month; then the extra parts this person has (agents, NVOCC, forwarding; memberships.md_parts, set on Permissions). The month's figures are those of the
 * Company report and its MIS tab, from the same functions, so they always agree with the page they open.
 */
export function MdHomeKl() {
  const report = useCompanyReport()
  return report ? <WithMonth report={report} /> : <Page failed={report === null} />
}
function WithMonth({ report }: { report: Report }) { const mis = useMis(report); return <Page report={report} mis={mis} failed={mis === null} /> }

function Page({ report, mis, failed }: { report?: Report; mis?: ReturnType<typeof useMis>; failed: boolean }) {
  const user = useCurrentUser(), parts = useMdParts()
  const ym = report?.today.slice(0, 7) ?? ''
  const m = useMemo(() => (mis ? mis.month(ym) : undefined), [mis, ym]), customers = useMemo(() => (mis ? mis.customers(ym).filter((c) => c.teu || c.sales) : undefined), [mis, ym])
  const profit = report && closedProfit(report, ym)
  return (
    <OpsPage title={`${greeting()}, ${mdName(user?.name)}`} sub={todayLong()}>
      <InHero>
        <HeroFigures testId="md-figures" last={<QuickHeroCard />} items={[
          { label: 'Sales this month', value: m ? inrShort(m.sales) : failed ? '—' : undefined, note: m ? `${plural(m.salesN - m.creditN, 'invoice')}${m.creditN ? ` less ${plural(m.creditN, 'credit note')}` : ''}, without GST` : undefined, to: '/company?tab=mis' },
          { label: 'Profit this month', value: profit ? (profit.n ? inrShort(profit.inr) : profit.of ? 'Rates missing' : '—') : failed ? '—' : undefined, note: profit ? (!profit.of ? 'no booking closed this month' : profit.n === profit.of ? `on ${plural(profit.of, 'booking')} closed this month` : `on ${profit.n} of ${plural(profit.of, 'booking')} closed this month, rates of the others missing`) : undefined, to: `/company?tab=profit&m=${ym}` },
          { label: 'TEU booked', value: m ? m.teu : failed ? '—' : undefined, note: m ? plural(m.booked.length, 'new booking') : undefined, to: '/company?tab=mis' },
        ]} />
      </InHero>
      <DocDropCard />
      <CompanySummary />
      {failed && <p className="ops-err" role="alert">The figures of the month could not be read just now. Reload to try again.</p>}
      {parts.includes('agents') && <AgentDueNote compact />}
      <div className="m-stagger grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="md-first-row">
        <YesCard />
        <RatesCard report={failed ? null : report} />
        <Card title={<Counted n={customers?.length}>Customers this month</Counted>} right={<Link className="ops-link" to="/company?tab=mis">MIS report</Link>}>
          <div data-testid="md-customers">{failed ? <MdNote bad>The customers could not be read just now.</MdNote> : !customers ? <MdWait /> : !customers.length ? <MdNote>No booking and no invoice this month yet.</MdNote>
            : <Few rows={customers} max={5} more="/company?tab=mis" draw={(c) => <MdRow key={c.id} title={c.name} sub={[c.teu ? `${c.teu} TEU` : 'No new booking', c.owes ? `owes ${inrShort(c.owes)}` : ''].filter(Boolean).join(' · ')} end={<b className="font-semibold tabular-nums text-text">{c.sales ? inrShort(c.sales) : 'Not billed'}</b>} />} />}</div>
        </Card>
        {parts.includes('agents') && <MdAgentsCard />}
        {parts.includes('nvocc') && <MdNvoccCard />}
        {parts.includes('freight') && <MdFreightCard />}
      </div>
    </OpsPage>
  )
}

/** Proformas, and the House BLs that carry our signature; whatever else waits for an Admin stands under them only while there is some. */
function YesCard() {
  const asks = useRead(readAsks), out = useRead(readOwed), kyc = useKycRequestsWaiting(true).length
  const fetchApprovals = useDataStore((s) => s.fetchApprovals)
  const [read, setRead] = useState(false)
  useEffect(() => { let live = true; void fetchApprovals().finally(() => { if (live) setRead(true) }); return () => { live = false } }, [fetchApprovals])
  const blOn = useBlApprovalsOn(), blN = useBlApprovalCount()
  const mine = useApprovalsForMe(), asked = mine.filter((a) => a.entityType === 'bl_draft_to_real').length, other = mine.length - asked, bls = blOn ? blN : read ? asked : undefined
  const rows: GoRow[] = [{ key: 'bl', title: 'BLs to approve', sub: 'House BLs that carry our signature', n: bls, to: blOn ? '/bl-approvals' : '/approvals', bad: true },
    ...(other > 0 ? [{ key: 'other', title: 'Requests to decide', sub: 'Asked by the staff', n: other, to: '/approvals', bad: true }] : []),
    ...(kyc > 0 ? [{ key: 'kyc', title: 'KYC approvals', sub: 'Customers without full KYC', n: kyc, to: '/invoice-approvals', bad: true }] : [])]
  return <Card title="Waiting for your yes" right={<Link className="ops-link" to="/invoice-approvals">Invoicing</Link>}>
    <div data-testid="md-yes">
      <CountRows rows={[{ key: 'pf', title: 'Proformas', n: asks === undefined ? undefined : asks === null ? null : asks.length, to: '/invoice-approvals', bad: true }]} />
      {!!asks?.length && <Few rows={asks} draw={(r) => <AskRow key={r.id} r={r} out={out} />} />}
      <CountRows rows={rows} />
    </div>
  </Card>
}

/** What still needs a rate from this person. Rates missing comes from the database for Admins only (rks_rates_missing); without it these two rows are not drawn. */
export function RatesCard({ kl = true, report }: { /** false = RKS, which has no NVOCC */ kl?: boolean; report: Report | null | undefined }) {
  const miss = useRatesMissing(true), simple = useSimpleView() // a full Admin's bookings list has this filter under its own address
  const [ports, setPorts] = useState<{ n: number; none: boolean } | null | undefined>(undefined)
  useEffect(() => { let live = true; void loadPorts().then((l) => { if (live) setPorts({ n: l.filter((p) => !(p.export + p.import)).length, none: !l.length }) }, () => { if (live) setPorts(null) }); return () => { live = false } }, [])
  const nv = miss?.filter((r) => r.kind === 'nvocc').length
  // the MD view's freight list finds the missing rates in the Company report (SimpleBookings), so its figure is counted there too
  const ff = simple ? report && ratesMissing(report).filter((r) => !r.ship.nv).length : miss?.filter((r) => r.kind !== 'nvocc').length
  const rows: GoRow[] = [...(miss === null ? [] : [
    ...(kl ? [{ key: 'nv', title: 'NVOCC without sell or slot cost', n: nv, to: '/nvocc?show=rates', bad: true }] : []), { key: 'ff', title: kl ? 'Freight without sell or buy' : 'Bookings without buy, sell or freight terms', n: ff, to: simple ? '/freight?view=rates' : focusLink('rates'), bad: true }])]
  return <Card title="Sell/buy not put in yet" right={<Link className="ops-link" to="/local-charges">Local charges</Link>}>
    <div data-testid="md-rates">
      {rows.length > 0 && <CountRows rows={rows} />}
      {ports?.none ? <ul className="border-t border-border"><MdRow to="/local-charges" title="Ports without local charges" sub="No port is added yet" end={<Pill tone="warn">Add</Pill>} /></ul>
        : ports !== null && <CountRows rows={[{ key: 'ports', title: 'Ports without local charges', n: ports?.n, to: '/local-charges', bad: true }]} />}
    </div>
  </Card>
}
