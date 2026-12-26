import { useCallback, useMemo, type ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { GlobalSearch } from '../components/layout/GlobalSearch'
import { CountRows, NV_BL, readFreight, useLoad, type GoRow } from '../components/md/MdGoingOn'
import { MdNote, MdRow, MdRows, MdWait } from '../components/md/MdRow'
import { RatesCard } from '../components/md/MdHomeKl'
import { useKlBlPending } from '../components/kinetic/KlBlPending'
import { loadFreeDays } from '../components/ops/data'
import { plural } from '../components/ops/format'
import { Card, OpsPage } from '../components/ops/ui'
import { Pill } from '../components/ops/UrgentList'
import { useCompanyReport } from '../components/ops/useCompanyReport'
import { useDeliveryOrders } from '../components/ops/useDeliveryOrders'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import { InHero } from '../components/ui/heroSlot'
import { useCompanyKind } from '../lib/company'
import { inrShort, monthOf, sumInr, type Report } from '../lib/companyReport'
import { loadBlPending } from '../lib/blPending'
import { doNotOut } from '../lib/deliveryOrders'
import { bars, runningNow, STAGES, type Bar, type Counts, type Running } from '../lib/everything'
import { useFeature, useFeaturesRead } from '../lib/features'
import { fleetGroupLabel } from '../lib/klDomain'
import { lateBoxes } from '../lib/klFigures'
import { mixOfShip } from '../lib/mdHome'
import { portShown } from '../lib/portDisplay'
import { useSimpleView } from '../lib/simpleView'
import { supabase } from '../lib/supabaseClient'
import { GRADE_LABEL } from './kinetic/klFleetHealth'
import { loadDoBoard } from './kinetic/klRelease'
import { loadFleet } from './kinetic/klFleet'

/**
 * Everything, in one place (E6: S9; layout: mockup Find_everything): one search box and a card for each part of the company, so an Admin finds any figure without asking.
 * Only counts and links: every row opens the page that already has the report, and says the same number as that page. RKS and Kinetic, Admins only; the database refuses
 * everybody else too (SQL 3706).
 */
export function EverythingPage() {
  const admin = useIsAdminView(), on = useFeature('everything'), read = useFeaturesRead()
  if (!admin || (read && !on)) return <Navigate to="/home" replace />
  return on ? <Page /> : null
}

const readCounts = async (): Promise<Counts | null> => { const { data, error } = await supabase.rpc('md_everything'); return error ? null : (data as Counts | null) }

function Page() {
  const kl = useCompanyKind() === 'kinetic'
  const counts = useLoad(readCounts), report = useCompanyReport()
  return (
    <OpsPage title="Everything, in one place" sub="Every figure and every report. No need to call and ask.">
      <InHero><div className="ev-search pt-3"><GlobalSearch wide /></div></InHero>
      {kl && <RunningCard report={report} counts={counts} />}
      <div className="m-stagger grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="everything-cards">
        {kl && <FleetCards />}
        <AgentsCard kl={kl} counts={counts} />
        <MoneyCard report={report} />
        {kl ? <KlPapersCard counts={counts} /> : <PapersCard />}
        <ForwardingCard />
        {kl ? <KlBoxesCard counts={counts} /> : <BoxesCard />}
        <RatesCard kl={kl} report={report} />
        <ReportsCard kl={kl} />
      </div>
    </OpsPage>
  )
}

const more = (to: string, text: string) => <Link className="ops-link" to={to}>{text}</Link>
/** One figure of a whole list: undefined while it loads, null when it could not be read. */
const of = <T,>(v: T | null | undefined, n: (v: T) => number | undefined): number | null | undefined => (v ? n(v) ?? null : v as null | undefined)

/* ── NVOCC shipments running now ── */
const SHOWN = 5
const sellWord = (r: Running) => (r.sell === null ? 'Not billed' : inrShort(r.sell)), marginWord = (r: Running) => (r.margin === null ? 'Costs not in' : inrShort(r.margin))
const routeOf = (r: Running) => `${portShown(r.ship.pol) || 'POL not set'} to ${portShown(r.ship.pod) || 'POD not set'}`
function StageLine({ r }: { r: Running }) {
  return <span className="inline-flex items-center gap-2.5"><span className="inline-flex gap-1" aria-hidden="true">{Array.from({ length: STAGES }, (_, i) => <span key={i} className={`h-2 w-4 rounded-full ${i <= r.no ? 'bg-accent' : 'bg-border'}`} />)}</span>
    <span className="whitespace-nowrap text-[13px] text-text-muted">{r.held ? `${r.stage}, on hold` : r.stage}</span></span>
}
function RunningCard({ report, counts }: { report: Report | null | undefined; counts: Counts | null | undefined }) {
  const rows = useMemo(() => (report && counts?.stages ? runningNow(report, counts.stages) : undefined), [report, counts])
  const n = counts?.stages?.length, failed = counts === null || report === null
  const num = 'px-5 py-3 text-right tabular-nums'
  return (
    <Card title="NVOCC shipments running now" right={more('/nvocc?show=open', n === undefined ? 'All running shipments' : `All ${n} running shipments`)}>
      <div data-testid="everything-running">
        {failed ? <MdNote bad>The running shipments could not be read just now. Reload to try again.</MdNote> : !rows ? <MdWait /> : !rows.length ? <MdNote>No NVOCC shipment is running.</MdNote> : <>
          <div className="max-md:hidden"><table className="w-full border-t border-border text-left text-[13.5px]">
            <caption className="sr-only">Running NVOCC shipments with their stage, sell and margin</caption>
            <thead><tr className="border-b border-border text-[12.5px] text-text-muted">{['Booking', 'Route', 'Containers', 'Stage'].map((h) => <th key={h} scope="col" className="px-5 py-2.5 font-medium">{h}</th>)}<th scope="col" className="px-5 py-2.5 text-right font-medium">Sell</th><th scope="col" className="px-5 py-2.5 text-right font-medium">Margin</th></tr></thead>
            <tbody>{rows.slice(0, SHOWN).map((r) => <tr key={r.id} className="border-b border-border last:border-0">
              <th scope="row" className="whitespace-nowrap px-5 py-3 font-semibold"><Link className="text-link hover:underline" to={`/nvocc/${encodeURIComponent(r.ref)}`}>{r.ref}</Link></th>
              <td className="px-5 py-3 text-text">{routeOf(r)}</td><td className="px-5 py-3 text-text">{mixOfShip(r.ship)}</td><td className="px-5 py-3"><StageLine r={r} /></td>
              <td className={`${num} ${r.sell === null ? 'text-text-muted' : 'text-text'}`}>{sellWord(r)}</td><td className={`${num} ${r.margin === null ? 'text-text-muted' : 'text-text'}`}>{marginWord(r)}</td>
            </tr>)}</tbody>
          </table></div>
          <ul className="divide-y divide-border border-t border-border md:hidden">{rows.slice(0, SHOWN).map((r) => <li key={r.id}><Link to={`/nvocc/${encodeURIComponent(r.ref)}`} className="block px-4 py-3 no-underline">
            <span className="flex items-baseline justify-between gap-3"><span className="text-[13.5px] font-semibold text-text">{r.ref}</span><span className="text-[13px] font-semibold tabular-nums text-text">{sellWord(r)}</span></span>
            <span className="flex items-baseline justify-between gap-3 text-[12.5px] text-text-muted"><span>{routeOf(r)} · {mixOfShip(r.ship)}</span><span className="shrink-0 whitespace-nowrap">{r.margin === null ? 'Costs not in' : `margin ${inrShort(r.margin)}`}</span></span>
            <span className="mt-1.5 block"><StageLine r={r} /></span>
          </Link></li>)}</ul>
        </>}
      </div>
    </Card>
  )
}

/* ── our containers ── */
function Bars({ rows }: { rows: Bar[] }) {
  const top = Math.max(1, ...rows.map((r) => r.n))
  return <ul className="border-t border-border py-1.5">{rows.map((r) => <li key={r.key}><Link to={r.to} className="keep-grid grid min-h-9 grid-cols-[minmax(0,8.5rem)_1fr_2.5rem] items-center gap-3 px-5 text-[13px] no-underline hover:bg-accent-tint max-md:min-h-11 max-md:px-4">
    <span className="truncate text-text">{r.label}</span><span aria-hidden="true"><span className="block h-3 rounded-r-md bg-accent" style={{ width: `${Math.max(2, (r.n / top) * 100)}%` }} /></span><b className="text-right tabular-nums text-text">{r.n}</b>
  </Link></li>)}</ul>
}
const GRADES = ['A', 'B', 'C', 'none'] as const
function FleetCards() {
  const f = useLoad(useCallback(async () => { const r = await loadFleet(); return r.error ? null : r.boxes }, []))
  const b = f ? {
    where: bars(f.map((x) => ({ key: x.port, label: x.port ? portShown(x.port) : 'Port not known' })), (k) => `/fleet?port=${encodeURIComponent(k)}`, '/fleet'),
    grades: GRADES.map((g): Bar => ({ key: g, label: GRADE_LABEL[g], n: f.filter((x) => (x.grade ?? 'none') === g).length, to: `/fleet?grade=${g}` })).filter((x) => x.n).sort((x, y) => y.n - x.n),
    doing: bars(f.map((x) => ({ key: x.group, label: x.group === 'Unknown' ? 'Not known' : fleetGroupLabel(x.group) })), (k) => `/fleet?tab=${encodeURIComponent(k)}`, '/fleet', 9),
  } : null
  const out = f ? f.filter((x) => x.group === 'Out of fleet').length : 0
  const body = (rows: Bar[] | undefined): ReactNode => (f === undefined ? <MdWait /> : !rows ? <MdNote bad>The containers could not be read just now.</MdNote> : rows.length ? <Bars rows={rows} /> : <MdNote>No container is in the fleet yet.</MdNote>)
  return <>
    <Card title={f ? `Where our ${plural(f.length, 'container')} are` : 'Where our containers are'} right={more('/fleet', 'Map and list')}><div data-testid="everything-where">{body(b?.where)}{out > 0 && <MdNote>{out} of these {out === 1 ? 'is' : 'are'} out of the fleet. Home counts the other {f!.length - out}.</MdNote>}</div></Card>
    <Card title="Container grades" right={more('/fleet', 'Grade and age')}><div data-testid="everything-grades">{body(b?.grades)}</div></Card>
    <Card title="What they are doing" right={more('/fleet/balance', 'Plan and leases')}><div data-testid="everything-doing">{body(b?.doing)}</div></Card>
  </>
}

/* ── the cards of counts ── */
function AgentsCard({ kl, counts }: { kl: boolean; counts: Counts | null | undefined }) {
  const rows: GoRow[] = kl ? [
    { key: 'agents', title: 'Agents', sub: 'Balance, ports and papers of each', n: of(counts, (c) => c.agents), to: '/agents' },
    { key: 'soa', title: 'NVOCC SOAs not settled', sub: 'This month too, if its SOA is made', n: of(counts, (c) => c.settle), to: '/soa/nvocc', bad: true },
    { key: 'agr', title: 'Agreements in force', n: of(counts, (c) => c.agreements), to: '/agents' },
  ] : [
    { key: 'agents', title: 'Agents', sub: 'Bookings, contacts and papers of each', n: of(counts, (c) => c.agents), to: '/agents' },
    { key: 'soa', title: 'Agents to settle', n: of(counts, (c) => c.soa_agents), to: '/soa', bad: true },
  ]
  return <Card title="Agents and SOA" right={more('/soa', 'Open SOA')}><div data-testid="everything-agents"><CountRows rows={rows} /></div></Card>
}

function MoneyCard({ report: r }: { report: Report | null | undefined }) {
  const m = useMemo(() => (r ? monthOf(r, r.today.slice(0, 7)) : null), [r])
  const amount = (v: string) => <b className="text-[13.5px] tabular-nums text-text">{v}</b>
  return <Card title="Money" right={more('/finance', 'Finance')}><div data-testid="everything-money">
    {r === undefined ? <MdWait /> : !r || !m ? <MdNote bad>The money figures could not be read just now. Reload to try again.</MdNote> : <MdRows>
      <MdRow to="/company?tab=money" title="Customers owe us" sub={plural(r.receivable.length, 'invoice')} end={amount(inrShort(sumInr(r.receivable)))} />
      <MdRow to="/company?tab=money&show=out" title="We owe lines and vendors" sub={r.noBills ? undefined : plural(r.payable.length, 'open bill')} end={amount(r.noBills ? 'No bill entered' : inrShort(sumInr(r.payable)))} />
      <MdRow to="/company?tab=month" title="Received this month" sub="with TDS" end={amount(inrShort(m.received))} />
    </MdRows>}
  </div></Card>
}

const notOut = (d: ReturnType<typeof useDeliveryOrders>) => (d.data === undefined ? undefined : d.data === null || d.err ? null : d.data.rows.filter(doNotOut).length)
const DO_ROW = (n: number | null | undefined): GoRow => ({ key: 'do', title: 'DOs not released', sub: 'Arrived, the DO is not out yet', n, to: '/delivery-orders?show=notout', bad: true })
/** Our own DOs of NVOCC imports that have arrived, from the rows of the DO desk. */
const readNvDo = async () => { const r = await loadDoBoard(); return r.error || r.missing ? null : r.rows.filter((x) => x.state !== 'Issued' && x.state !== 'Arriving').map((x) => x.bookingId) }
function KlPapersCard({ counts }: { counts: Counts | null | undefined }) {
  const bl = useKlBlPending(), dos = useDeliveryOrders(), nv = useLoad(readNvDo)
  // only the running ones, as the morning summary: on the others every empty is back and nothing is left to hand over
  const running = new Set((counts?.stages ?? []).map((s) => s.id)), nvDo = !nv || !counts ? (nv === null || counts === null ? null : undefined) : nv.filter((id) => running.has(id)).length
  return <Card title="Papers and release" right={more('/documents', 'Documents')}><div data-testid="everything-papers"><CountRows rows={[
    { key: 'bl', title: 'NVOCC BLs not released', sub: 'Not surrendered, released or handed in', n: bl.error ? null : bl.count?.n, to: NV_BL, bad: true },
    { key: 'nvdo', title: 'NVOCC DOs not released', sub: 'Running bookings that arrived, our DO is not given', n: nvDo, to: '/documents?tab=do', bad: true }, { ...DO_ROW(notOut(dos)), title: 'Freight DOs not released' },
  ]} /></div></Card>
}
const readBl = async () => { const r = await loadBlPending(); return r.error ? null : r.rows.length }
function PapersCard() {
  const bl = useLoad(readBl), dos = useDeliveryOrders()
  return <Card title="Papers and release" right={more('/company?tab=bldo', 'BL and DO')}><div data-testid="everything-papers"><CountRows rows={[
    { key: 'bl', title: 'BLs not released', sub: 'Not surrendered, released or handed in', n: bl, to: '/freight?view=bl', bad: true }, DO_ROW(notOut(dos)),
  ]} /></div></Card>
}
function ForwardingCard() {
  const f = useLoad(readFreight)
  return <Card title="Forwarding" right={more('/freight', 'Bookings')}><div data-testid="everything-freight"><CountRows rows={[
    { key: 'open', title: 'Open freight bookings', n: of(f, (x) => x.open), to: '/freight' },
    { key: 'in', title: 'Arriving in the next 15 days', n: of(f, (x) => x.arriving), to: '/freight?view=arriving' },
    { key: 'docs', title: 'Papers missing', n: of(f, (x) => x.papers), to: '/freight?view=docs', bad: true },
  ]} /></div></Card>
}
function KlBoxesCard({ counts }: { counts: Counts | null | undefined }) {
  const late = counts?.boxes && lateBoxes(counts.boxes), on = late?.size ? new Set(counts!.boxes!.filter((b) => b.no && !b.back && (b.left ?? 0) < 0).map((b) => b.b)).size : 0
  return <Card title="Free days and repairs" right={more('/free-days?tab=tracking', 'Free days & M&R')}><div data-testid="everything-boxes"><CountRows rows={[
    { key: 'late', title: 'Containers late', sub: on ? `Past their free days, on ${plural(on, 'booking')}` : 'Past their free days, not back', n: of(counts, () => late?.size), to: '/free-days?tab=tracking&nf=over', bad: true },
    { key: 'rep', title: 'Repairs open', sub: 'Estimates and costs', n: of(counts, (c) => c.repairs), to: '/free-days?tab=repairs' },
  ]} /></div></Card>
}
const readOver = async () => { const r = await loadFreeDays(false); if (r.error) return null; const over = r.rows.filter((x) => !x.returned && x.over > 0); return { boxes: over.length, bookings: new Set(over.map((x) => x.ffId)).size } }
function BoxesCard() {
  const b = useLoad(readOver)
  return <Card title="Containers and MNR" right={more('/mnr-tracking', 'MNR')}><div data-testid="everything-boxes"><CountRows rows={[
    { key: 'over', title: 'Bookings past the last day', sub: b?.boxes ? `${plural(b.boxes, 'container')} not back` : 'Every container is inside its free days', n: of(b, (x) => x.bookings), to: '/mnr-tracking?f=over', bad: true },
  ]} /></div></Card>
}

/** Every report page there is, by its own name. */
function ReportsCard({ kl }: { kl: boolean }) {
  const simple = useSimpleView() // the Customer summary is a page of the MD view
  const l: [string, string, string][] = [['Company report', 'Shipments, money, funds, profit', '/company'], ['MIS', 'The month against the last ones', '/company?tab=mis'], ...(simple ? [['Customer summary', 'One customer, everything', '/customer-summary'] as [string, string, string]] : []), ['Customers', 'KYC, terms and contacts', '/customers'],
    ['Reports', 'Bookings, invoices, containers', '/reports'], ['Finance reports', 'Registers and statements', '/finance/reports'], ['Local charges', 'Rates by port and by customer', '/local-charges'], ...(kl ? [['Free days & D&D', 'Detention by container', '/free-days?tab=dnd'] as [string, string, string]] : [])]
  return <Card className="md:col-span-2 xl:col-span-3" title="All reports"><nav aria-label="All reports" data-testid="everything-reports"><ul className="grid grid-cols-1 border-t border-border sm:grid-cols-2 xl:grid-cols-4">
    {l.map(([t, s, to]) => <MdRow key={to} title={t} sub={s} to={to} end={<Pill>Open</Pill>} />)}
  </ul></nav></Card>
}
