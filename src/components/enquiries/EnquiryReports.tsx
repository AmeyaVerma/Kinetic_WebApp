import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Panel, RankBars, Tile, VIZ } from '../reports/ops/Charts'
import { ReportTable, type Col } from '../reports/ops/ReportTable'
import { scoped, type Scope } from '../reports/ops/ReadyReports'
import { fyLabel, fyRange, type OpsRow } from '../reports/ops/opsReportData'
import { todayIso } from '../ops/format'
import { useDataStore } from '../../store/useDataStore'
import { laneOf, loadCapacity, loadEnquiries, type Enquiry } from '../../lib/enquiries'
import { agentLag, averageLag, givenPerMonth, lossCounts, strongestPerLane, totalsOf, winBy } from './enquiryStats'
import { useBackState } from '../../lib/backState'

/**
 * RKS change 6 (19 Dec): the Enquiries tab in Reports, Admin only (the tab shows only to an Admin and the enquiry tables refuse
 * every other login). Win rate and loss reasons by lane, customer and agent; average agent lag (booking request sent to the agent
 * -> confirmed booking copy); the strongest agent and customer on each lane; customers' capacity against what they give us.
 * Enquiries follow the page's year, month range, Import/Export, customer, agent, POL and POD choices by enquiry date (Line does not
 * apply to an enquiry). Agent lag and lane strength come from the bookings in the same choice.
 */

type By = 'lane' | 'customer' | 'agent'
const BY: { key: By; label: string; of: (e: Enquiry) => string }[] = [
  { key: 'lane', label: 'Lane', of: laneOf },
  { key: 'customer', label: 'Customer', of: (e) => e.customer_name },
  { key: 'agent', label: 'Agent', of: (e) => e.agent_name ?? '' },
]
const dash = (r: Record<string, string | number>, k: string, unit = '') => (r[k] === '' || r[k] == null ? '—' : `${r[k]}${unit}`)
const money = (n: number | null, c: string) => (n == null ? '' : `${c === 'INR' ? '₹' : c === 'EUR' ? '€' : '$'}${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n)}`)

function enquiriesInScope(list: Enquiry[], s: Scope): Enquiry[] {
  const { from, to } = fyRange(s.fy)
  return list.filter((e) => e.enquiry_date >= from && e.enquiry_date <= to)
    .filter((e) => (!s.fromMonth || e.enquiry_date.slice(0, 7) >= s.fromMonth) && (!s.toMonth || e.enquiry_date.slice(0, 7) <= s.toMonth))
    .filter((e) => (!s.direction || e.direction === s.direction) && (!s.customer || e.customer_name === s.customer) && (!s.agent || e.agent_name === s.agent)
      && (!s.pol || e.pol === s.pol) && (!s.pod || e.pod === s.pod))
}

export function EnquiryReports({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const [all, setAll] = useState<Enquiry[] | null>(null)
  const [cap, setCap] = useState<Map<string, number | null>>(new Map())
  const [err, setErr] = useState('')
  const [by, setBy] = useBackState<By>('enquiry-reports.by', 'lane')
  const { parties, fetchParties } = useDataStore()
  useEffect(() => { if (parties.length === 0) fetchParties() }, [parties.length, fetchParties])
  useEffect(() => {
    let live = true
    Promise.all([loadEnquiries(), loadCapacity()])
      .then(([e, c]) => { if (live) { setAll(e); setCap(c) } })
      .catch((e) => { if (live) setErr(e instanceof Error ? e.message : 'The enquiries could not be read.') })
    return () => { live = false }
  }, [])

  const enq = useMemo(() => enquiriesInScope(all ?? [], scope), [all, scope])
  const bookings = useMemo(() => scoped(rows, scope), [rows, scope])
  const t = totalsOf(enq)
  const lag = averageLag(bookings)
  const losses = lossCounts(enq)
  const byDef = BY.find((b) => b.key === by)!

  const winRows = winBy(enq, byDef.of).map((w) => ({ name: w.key, enquiries: w.enquiries, open: w.open, won: w.won, lost: w.lost, winRate: w.winRate ?? '', boxes: w.boxes, topLoss: w.topLoss }))
  const winCols: Col[] = [
    { key: 'name', label: byDef.label }, { key: 'enquiries', label: 'Enquiries', num: true }, { key: 'open', label: 'Open', num: true },
    { key: 'won', label: 'Won', num: true }, { key: 'lost', label: 'Lost', num: true }, { key: 'winRate', label: 'Win rate', num: true, render: (r) => dash(r, 'winRate', '%') },
    { key: 'boxes', label: 'Boxes asked', num: true }, { key: 'topLoss', label: 'Main loss reason' },
  ]

  const rateLosses = enq.filter((e) => e.status === 'Lost' && e.loss_reason === 'rate').map((e) => ({
    no: e.enquiry_no, id: e.id, date: e.enquiry_date, customer: e.customer_name, lane: laneOf(e), agent: e.agent_name ?? '',
    quoted: money(e.quoted_rate, e.quoted_currency), wanted: money(e.wanted_rate, e.quoted_currency),
    gap: e.quoted_rate != null && e.wanted_rate != null ? money(Math.round((e.quoted_rate - e.wanted_rate) * 100) / 100, e.quoted_currency) : '',
  }))
  const rateCols: Col[] = [
    { key: 'no', label: 'Enquiry', render: (r) => <Link className="text-accent hover:underline" to={`/enquiries?open=${r.id}`}>{r.no}</Link> },
    { key: 'date', label: 'Date' }, { key: 'customer', label: 'Customer' }, { key: 'lane', label: 'Lane' }, { key: 'agent', label: 'Agent' },
    { key: 'quoted', label: 'We quoted' }, { key: 'wanted', label: 'Lost to' }, { key: 'gap', label: 'Gap' },
  ]

  const lagRows = agentLag(bookings).filter((a) => a.agent !== '—').map((a) => ({ agent: a.agent, bookings: a.bookings, withDates: a.withDates, avg: a.avg ?? '', min: a.min ?? '', max: a.max ?? '' }))
  const lagCols: Col[] = [
    { key: 'agent', label: 'Agent' }, { key: 'bookings', label: 'Bookings', num: true }, { key: 'withDates', label: 'With both dates', num: true },
    { key: 'avg', label: 'Average lag (days)', num: true, render: (r) => dash(r, 'avg') }, { key: 'min', label: 'Fastest', num: true, render: (r) => dash(r, 'min') }, { key: 'max', label: 'Slowest', num: true, render: (r) => dash(r, 'max') },
  ]

  const strong = strongestPerLane(bookings, enq).map((l) => ({
    lane: l.lane, bookings: l.bookings, teu: l.teu, agent: l.agent, agentShare: l.agent ? l.agentShare : '', agentLag: l.agentLag ?? '',
    customer: l.customer, customerShare: l.customer ? l.customerShare : '', enquiries: l.enquiries, winRate: l.winRate ?? '',
  }))
  const strongCols: Col[] = [
    { key: 'lane', label: 'Lane' }, { key: 'bookings', label: 'Bookings', num: true }, { key: 'teu', label: 'TEU', num: true },
    { key: 'agent', label: 'Strongest agent' }, { key: 'agentShare', label: 'Agent share', num: true, render: (r) => dash(r, 'agentShare', '%') },
    { key: 'agentLag', label: 'Agent lag (days)', num: true, render: (r) => dash(r, 'agentLag') },
    { key: 'customer', label: 'Strongest customer' }, { key: 'customerShare', label: 'Customer share', num: true, render: (r) => dash(r, 'customerShare', '%') },
    { key: 'enquiries', label: 'Enquiries', num: true }, { key: 'winRate', label: 'Win rate', num: true, render: (r) => dash(r, 'winRate', '%') },
  ]

  // capacity vs given: every customer with a capacity saved, against their last 12 months with us (not the page's year)
  const nameOf = (id: string) => { const p = parties.find((x) => x.id === id); return p ? (p.legalName || p.displayName) : rows.find((r) => r.customerId === id)?.customer ?? (all ?? []).find((e) => e.customer_party_id === id)?.customer_name ?? '' }
  const ym = todayIso().slice(0, 7)
  const capRows = [...cap.entries()].filter(([, c]) => c != null && c > 0).map(([id, c]) => {
    const name = nameOf(id)
    const g = givenPerMonth(rows.filter((r) => r.customerId === id || (!r.customerId && name && r.customer.trim().toLowerCase() === name.trim().toLowerCase())), ym)
    return { customer: name || 'Unknown party', capacity: c as number, given: g.boxesPerMonth, share: Math.round((g.boxesPerMonth / (c as number)) * 100), code: parties.find((x) => x.id === id)?.code ?? id }
  })
  const capCols: Col[] = [
    { key: 'customer', label: 'Customer', render: (r) => <Link className="text-accent hover:underline" to={`/master/parties/${r.code}?tab=enquiries`}>{r.customer}</Link> },
    { key: 'capacity', label: 'Their capacity a month', num: true }, { key: 'given', label: 'Given to us a month', num: true },
    { key: 'share', label: 'Our share', num: true, render: (r) => `${r.share}%` },
  ]

  if (err) return <p className="rounded-card border border-border bg-surface px-4 py-3 text-[12px] text-danger" role="alert">{err}</p>
  if (!all) return <p className="py-10 text-center text-[12px] text-text-muted">Reading the enquiries…</p>
  const sub = [`${fyLabel(scope.fy)}, by enquiry date`]

  return (
    <div className="space-y-4" data-testid="enquiry-reports">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Enquiries" value={t.enquiries} color={VIZ[0]} />
        <Tile label="Won" value={t.won} color={VIZ[1]} />
        <Tile label="Lost" value={t.lost} color={VIZ[3]} />
        <Tile label="Open" value={t.open} color={VIZ[4]} />
        <Tile label="Win rate" value={t.winRate == null ? '—' : `${t.winRate}%`} sub={`of ${t.won + t.lost} decided`} color={VIZ[2]} />
        <Tile label="Average agent lag" value={lag.avg == null ? '—' : `${lag.avg} days`} sub={`${lag.n} of ${bookings.length} bookings have both dates`} color={VIZ[6]} />
      </div>

      <ReportTable title={`Enquiries by ${byDef.label.toLowerCase()} ${fyLabel(scope.fy)}`} subtitle={sub} cols={winCols} rows={winRows} sort={{ col: 'enquiries', desc: true }}
        empty="No enquiries in this choice. Add them on the Enquiries page."
        toolbar={(
          <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]" role="group" aria-label="Win rate by">
            {BY.map((b) => <button key={b.key} type="button" onClick={() => setBy(b.key)} aria-pressed={by === b.key} className={`rounded px-3 py-1 ${by === b.key ? 'bg-accent-tint text-accent' : 'text-text-2'}`}>By {b.label.toLowerCase()}</button>)}
          </span>
        )}
        total={{ name: 'Total', enquiries: t.enquiries, open: t.open, won: t.won, lost: t.lost, winRate: t.winRate == null ? '—' : `${t.winRate}%`, boxes: winRows.reduce((a, r) => a + r.boxes, 0), topLoss: losses[0]?.n ? losses[0].label : '' }} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Why we lose enquiries" note="Lost enquiries in this choice, by the reason given when they were marked Lost.">
          <RankBars items={losses.filter((l) => l.n > 0).map((l) => ({ label: l.label, value: l.n, sub: `${l.boxes} boxes` }))} color={VIZ[3]} unit="lost" />
        </Panel>
        <Panel title="Agent lag" note="Days from sending the booking request to the agent to getting the confirmed booking copy, from the two dates on each booking in this choice.">
          <RankBars items={lagRows.filter((a) => a.avg !== '').map((a) => ({ label: a.agent, value: Number(a.avg), sub: `${a.withDates} bookings` }))} color={VIZ[6]} unit="days" />
        </Panel>
      </div>

      <ReportTable title={`Agent lag ${fyLabel(scope.fy)}`} subtitle={['By booking date. Fastest agents first.']} cols={lagCols} rows={lagRows} sort={{ col: 'avg', desc: false }} empty="No bookings in this choice." />
      <ReportTable title={`Strongest agent and customer per lane ${fyLabel(scope.fy)}`} subtitle={['Strongest = most TEU booked on the lane (containers where no size is known). Share is of the lane.']} cols={strongCols} rows={strong} sort={{ col: 'teu', desc: true }} empty="No bookings in this choice." />
      <ReportTable title="Enquiries lost on rate" subtitle={sub} cols={rateCols} rows={rateLosses} sort={{ col: 'date', desc: true }} empty="No enquiry in this choice was lost on rate." />
      <ReportTable title="Customer capacity against what they give us" subtitle={['Capacity is set on the customer\'s Enquiries tab. Given = boxes booked with us a month over the last 12 months.']} cols={capCols} rows={capRows} sort={{ col: 'capacity', desc: true }}
        empty="No customer has a monthly capacity yet. Set it on the customer's Enquiries tab in Parties." />
    </div>
  )
}
