import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { dayWord, inR, us, type CompanyFigures, type FBooking, type Span } from '../../lib/companyFigures'
import { agentRate, agentsIn, akey, avgDays, daysOf, dayWords, ongoing, rebatesOf, slowest, wrongDates, type AgentData, type AgentRow } from '../../lib/agentFigures'
import { boxesOf, dayOf, laneOf, latestFirst, lineName, type RateRow, type RatesBoard } from '../../lib/ratesBoard'
import { FigCard, SpanPicker, spanLine } from '../../components/figures/FigCard'
import { FigTable, type Col } from '../../components/figures/FigTable'
import { useCompanyFigures, useSpan } from '../../components/figures/useFigures'
import { Card, OpsPage } from '../../components/ops/ui'
import { plural, todayIso } from '../../components/ops/format'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { InHero } from '../../components/ui/heroSlot'
import { RksAgentsPage } from '../RksAgentsPage'
import { useAuthStore } from '../../store/useAuthStore'
import '../../components/figures/customers.css'

/**
 * Agents in figures (January change 24), RKS and Kinetic, Admins only (SQL 4088 and 4084 refuse everyone else): how long each agent takes to confirm a booking, its TEUs, lines,
 * average buy, rebate credit and ongoing rates; one agent with its rate history and bookings. Period and agent stand in the address.
 */
const PATH = '/agents'
const bkTo = (b: { id: string; nv: boolean }) => `/${b.nv ? 'nvocc' : 'freight'}/${b.id}`
const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 }), dash = <span className="oex-mut">—</span>
const tone = (n: number) => (n <= 2 ? 'cf-up' : n > 3 ? 'cf-miss' : '')

/** /agents: Admins of RKS and Kinetic get the figures; everyone else, and ?list=agents, the list of agents as before. */
export function AgentsRoot() {
  const admin = useIsAdminView(), [sp] = useSearchParams()
  return admin && (isRksCompany() || isKineticCompany()) && !sp.has('list') ? <Page /> : <RksAgentsPage />
}

interface Got { a: AgentData; board: RatesBoard }
const kept = new Map<string, Got>()
/** Dates, rebates and rates. undefined = loading, null = could not be read. */
function useAgentData() {
  const company = useAuthStore((s) => s.activeCompanyId) ?? '', [got, setGot] = useState<{ key: string; x: Got | null } | null>(null)
  useEffect(() => {
    let live = true
    void Promise.all([supabase.rpc('agent_figures'), supabase.rpc('rates_board')]).then(([a, b]) => {
      const x = a.error || b.error ? null : { a: a.data as AgentData, board: b.data as RatesBoard }
      if (x) { kept.clear(); kept.set(company, x) }
      if (live) setGot({ key: company, x })
    }, () => { if (live) setGot({ key: company, x: null }) })
    return () => { live = false }
  }, [company])
  return got?.key === company ? got.x : kept.get(company)
}

function Page() {
  const [sp] = useSearchParams(), { span, set, query } = useSpan(), { d } = useCompanyFigures(span), x = useAgentData(), who = sp.get('a')
  const link = (more: Record<string, string | null> = {}) => `${PATH}${query(more)}`, id = who && /^[0-9a-f-]{36}$/.test(who) ? who : null
  const name = who && d && x ? [...d.bookings, ...x.board.rows].find((b) => akey(b) === who && b.agent)?.agent ?? 'Agent not found' : null
  return <OpsPage title={who ? name ?? 'Agent' : 'Agents'} sub={spanLine(span)}>
    <InHero><div className="flex flex-wrap items-center gap-3">
      {who && <Back key={who} to={link()} />}<SpanPicker span={span} onPick={set} />
      <span className="flex flex-wrap gap-2">{who ? id && <><Link className="ops-btn no-underline" to={`/agents/${id}`} data-testid="agent-details">Details and papers</Link><Link className="ops-btn ops-btn-primary no-underline" to={`/soa/${id}/${todayIso().slice(0, 7)}`} data-testid="agent-soa">Agent SOA</Link></>
        : <Link className="ops-btn no-underline" to={`${PATH}?list=agents`} data-testid="open-list">All agents</Link>}</span>
    </div></InHero>
    {d === null || x === null ? <p className="ops-err" role="alert">The figures could not be read just now. Reload to try again.</p>
      : !d || !x ? <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
        : <div className="space-y-4" data-testid={`agents-view-${who ? 'one' : 'main'}`}>{who ? <One who={who} name={name!} d={d} x={x} span={span} /> : <Main d={d} x={x} span={span} link={link} />}</div>}
  </OpsPage>
}
function Back({ to }: { to: string }) {
  const go = useNavigate(), [from] = useState(() => ([[PATH, 'Agents'], ['/home', 'Home'], ['/profit', 'Profit'], ['/company', 'Company report']] as const).find(([p]) => stepsBackTo(p) === 1))
  return <Link to={to} className="ops-btn no-underline" data-testid="agents-back" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button || !from) return; e.preventDefault(); go(-1) }}><ArrowLeft size={15} aria-hidden="true" /> Back to {from?.[1] ?? 'Agents'}</Link>
}
const Days = ({ n }: { n: number | null }) => (n === null ? dash : <span className={tone(n)}>{dayWords(n)}</span>)
function Wrong({ rows }: { rows: FBooking[] }) {
  if (!rows.length) return null
  return <p className="cs-note warn" data-testid="wrong-dates">Not counted in the confirmation time: on {rows.map((b, i) => <span key={b.id}>{i > 0 && (i === rows.length - 1 ? ' and ' : ', ')}<Link className="font-semibold underline" to={`${bkTo(b)}?tab=lifecycle`}>{b.ref}</Link></span>)} the booking confirmation is dated before the day it went to the agent. Correct the date on the booking's Lifecycle.</p>
}

const rateCols = (usd: number | null): Col<RateRow>[] => [
  { head: 'Buy', num: true, strong: true, v: (r) => agentRate(r, usd).buy, fmt: num }, { head: 'Rebate', num: true, v: (r) => agentRate(r, usd).rebate, fmt: num },
  { head: 'Payable to line', num: true, v: (r) => agentRate(r, usd).pay, fmt: num }, { head: 'ETD', v: (r) => (r.etd ? dayOf(r) : null), file: (r) => (r.etd ? dayWord(r.etd) : ''), show: (r) => (r.etd ? dayWord(r.etd) : <span className="oex-mut">Not set</span>) }]
const lineCol: Col<RateRow> = { head: 'Line', v: (r) => lineName(r) || null }, laneCol: Col<RateRow> = { head: 'Lane', v: laneOf, wrap: true }

function Main({ d, x, span, link }: { d: CompanyFigures; x: Got; span: Span; link: (more?: Record<string, string | null>) => string }) {
  const rows = useMemo(() => agentsIn(d, x.a, x.board.rows, span), [d, x, span]), days = avgDays(rows), slow = slowest(rows), none = d.bookings.filter((b) => inR(b.booked, span) && !akey(b)).length, period = [spanLine(span)]
  const credit = rows.reduce((a, r) => a + r.rebate, 0), live = useMemo(() => ongoing(x.board.rows), [x]), to = (key: string) => link({ a: key })
  const cols: Col<AgentRow>[] = [
    { head: 'Agent', v: (r) => r.name, wrap: true, strong: true }, { head: 'Bookings', num: true, v: (r) => r.n }, { head: 'TEUs', num: true, strong: true, v: (r) => r.teu }, { head: 'Open', num: true, v: (r) => r.open },
    { head: 'Booking confirmation time', num: true, sum: false, v: (r) => r.days, file: (r) => (r.days === null ? '' : dayWords(r.days)), show: (r) => <span title={r.daysN ? `On ${plural(r.daysN, 'booking')}` : 'No booking with both dates'}><Days n={r.days} /></span> },
    { head: 'Lines', v: (r) => r.lines.join(', ') || null, wrap: true }, { head: 'Avg. buy per TEU USD', num: true, sum: false, v: (r) => (r.buy === null ? null : Math.round(r.buy)), fmt: num },
    { head: 'Rebate credit', num: true, strong: true, v: (r) => r.rebate || null, fmt: us }]
  return <>
    <div className="cf-row cf-4" data-testid="agent-cards">
      <FigCard label="Agents used" value={rows.length} sub={`on ${plural(rows.reduce((a, r) => a + r.n, 0), 'booking')}${none ? ` · ${none} without an agent` : ''}`} />
      <FigCard label="Avg. booking confirmation time" value={days === null ? null : dayWords(days)} blank="No dates yet" sub="Booking sent to agent → line booking confirmed" />
      <FigCard label="Slowest agent" value={slow?.name ?? null} blank="No dates yet" sub={slow ? `${dayWords(slow.days!)} on ${plural(slow.daysN, 'booking')}` : undefined} />
      <FigCard label="Rebate credit with agents" value={us(credit)} sub="Set off on the agent SOA" />
    </div>
    <Wrong rows={wrongDates(d, x.a, span)} />
    <FigTable title="Agent statistics" testId="agent-stats" period={period} rows={rows} id={(r) => r.key} to={(r) => to(r.key)} max={25} cols={cols} empty="No booking with an agent in this period."
      foot="Largest first. Press an agent for its rate history, bookings and SOA. Rebate credit is rebate x containers on the bookings of this period. A 40' counts as two TEUs." />
    <FigTable title="Ongoing rates" testId="ongoing-rates" total={false} period={['Open bookings', 'USD per TEU']} rows={live} id={(r) => `${r.id}${r.box}`} to={(r) => to(akey(r))} max={25} empty="No open booking with an agent has a buy yet."
      cols={[{ head: 'Agent', v: (r) => r.agent, strong: true, wrap: true }, laneCol, lineCol, ...rateCols(x.board.usd)]} foot="Latest buy per agent, POL and line on open bookings, USD per TEU. Payable to line is buy plus rebate." />
  </>
}

function One({ who, name, d, x, span }: { who: string; name: string; d: CompanyFigures; x: Got; span: Span }) {
  const r = useMemo(() => agentsIn(d, x.a, x.board.rows, span), [d, x, span]).find((a) => a.key === who), by = new Map(x.a.rows.map((a) => [a.id, a])), rows = d.bookings.filter((b) => akey(b) === who && inR(b.booked, span)).sort((a, b) => b.booked.localeCompare(a.booked) || b.ref.localeCompare(a.ref))
  const rates = x.board.rows.filter((a) => akey(a) === who && a.buy).sort(latestFirst), now = ongoing(x.board.rows, who), day = (s?: string | null) => (s ? dayWord(s) : ''), cellDay = (s?: string | null) => (s ? dayWord(s) : dash)
  return <>
    <div className="cf-row cf-4">
      <FigCard label="TEUs" value={r?.teu ?? 0} sub={`${plural(r?.n ?? 0, 'booking')} · ${r?.open ?? 0} open`} />
      <FigCard label="Booking confirmation time" value={r?.days == null ? null : dayWords(r.days)} tone={r?.days == null ? '' : tone(r.days)} blank="No dates yet" sub={r?.daysN ? `Average on ${plural(r.daysN, 'booking')}` : undefined} />
      <FigCard label="Avg. buy per TEU" value={r?.buy == null ? null : us(Math.round(r.buy))} blank="No buy yet" sub={r?.lines.join(', ') || undefined} />
      <FigCard label="Rebate credit" value={us(r?.rebate ?? 0)} sub="Set off on the agent SOA" />
    </div>
    <Wrong rows={wrongDates(d, x.a, span, who)} />
    <FigTable title="Ongoing rates" testId="ongoing-rates" total={false} period={[name, 'Open bookings, USD per TEU']} rows={now} id={(a) => `${a.id}${a.box}`} to={bkTo} max={25} empty="No open booking has a buy yet." cols={[{ head: 'Booking', v: (a) => a.ref }, laneCol, lineCol, ...rateCols(x.board.usd)]} foot="Latest buy per POL and line on open bookings, USD per TEU." />
    <FigTable title="Rate history" testId="agent-rates" total={false} period={[name, 'USD per TEU']} rows={rates} id={(a) => `${a.id}${a.box}`} to={bkTo} max={15} empty="No booking with this agent has a buy yet."
      cols={[{ head: 'Booking', v: (a) => a.ref }, { head: 'Customer', v: (a) => a.customer || null, wrap: true }, { head: 'Containers', v: boxesOf }, laneCol, lineCol, ...rateCols(x.board.usd), { head: 'State', v: (a) => (a.closed ? 'Closed' : 'Open') }]} foot="Every buy from this agent, latest ETD first, whatever the period above." />
    <FigTable title="Bookings" testId="agent-bookings" period={[name, spanLine(span)]} rows={rows} id={(b) => b.id} to={bkTo} max={15} empty="No booking in this period."
      cols={[{ head: 'Booking', v: (b) => b.ref }, { head: 'Customer', v: (b) => b.customer || null, wrap: true }, { head: 'TEUs', num: true, v: (b) => b.teu }, { head: 'Sent to agent', v: (b) => by.get(b.id)?.sent ?? null, file: (b) => day(by.get(b.id)?.sent), show: (b) => cellDay(by.get(b.id)?.sent) },
        { head: 'Line confirmed', v: (b) => by.get(b.id)?.conf ?? null, file: (b) => day(by.get(b.id)?.conf), show: (b) => cellDay(by.get(b.id)?.conf) },
        { head: 'Days', num: true, sum: false, v: (b) => daysOf(by.get(b.id)), show: (b) => { const n = daysOf(by.get(b.id)); return n === null ? dash : n < 0 ? <span className="cf-miss">Wrong date</span> : n } },
        { head: 'Rebate credit', num: true, v: (b) => rebatesOf([b], x.a) || null, fmt: us }, { head: 'State', v: (b) => (b.closed ? 'Closed' : 'Open') }]} />
  </>
}
