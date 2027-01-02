import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { dayWord, inR, us, type CompanyFigures, type Span } from '../../lib/companyFigures'
import { averages, BAND_WORD, bandOf, closingTurns, daysWord, exposure, freeRows, freeState, invoiceTurns, lanesOf, leftWord, linesOf, mean, NEAR, sideWord, turnsBy, type Avg, type Band, type FreeBox, type FreeRow, type Lane, type RepData, type Stat, type Turn, type TurnBy } from '../../lib/reportFigures'
import { dotWords, sketchOf } from '../../lib/tradeMap'
import { laneOf, lineName, type RateRow, type RatesBoard } from '../../lib/ratesBoard'
import type { MoneyData } from '../../lib/moneyFigures'
import { Ageing } from '../../components/figures/Ageing'
import { FigCard } from '../../components/figures/FigCard'
import { FigTable, type Col } from '../../components/figures/FigTable'
import { spanLine } from '../../components/figures/FigCard'
import { useCompanyFigures } from '../../components/figures/useFigures'
import { Card } from '../../components/ops/ui'
import { Pill } from '../../components/ops/UrgentList'
import { plural } from '../../components/ops/format'
import { useAuthStore } from '../../store/useAuthStore'
import { loadDndBoard } from '../kinetic/klDnd'
import '../../components/figures/customers.css'
import '../../components/figures/report.css'

/**
 * Lines, Lanes, Map, Turnaround and Free days of the Company report (January changes 26 to 31 and 36), RKS and Kinetic, Admins only (SQL 4091 and the functions beside it
 * refuse everyone else). A line or a lane opens its bookings with their rates. Figures are numbers; the map is a sketch.
 */
export type RepTab = 'lines' | 'lanes' | 'map' | 'turn' | 'free'
const dash = <span className="oex-mut">—</span>, num = (n: number) => Math.round(n).toLocaleString('en-US'), bkTo = (b: { id: string; nv: boolean }) => `/${b.nv ? 'nvocc' : 'freight'}/${b.id}`
const TONE: Record<Band, string> = { good: 'cf-up', mid: 'cf-miss', low: 'cf-down', none: '' }
const whole = (v: number | null) => (v === null ? null : Math.round(v)), day = (d: string | null) => (d ? dayWord(d) : dash)

interface Got { rep: RepData; board: RatesBoard; boxes: FreeBox[]; owed: MoneyData['owed'] }
const kept = new Map<string, Got>()
type Track = { ff_id: string; ref: string; customer: string | null; line_name: string | null; container_no: string | null; returned_on: string | null; free_ends_on: string | null; days_left: number | null; discharged_on: string | null; expected: number | null; currency: string | null }
/** undefined = loading, null = could not be read */
function useReportData(kl: boolean): Got | null | undefined {
  const company = useAuthStore((s) => s.activeCompanyId) ?? '', [got, setGot] = useState<{ key: string; x: Got | null } | null>(null)
  useEffect(() => {
    let live = true
    const read = async () => {
      const today = new Date().toISOString().slice(0, 10)
      const [a, b, c, m, k] = await Promise.all([supabase.rpc('report_figures'), supabase.rpc('rates_board'), supabase.rpc('rks_detention_tracker', { p_include_test: false }), supabase.rpc('money_figures', { p_from: today }), kl ? loadDndBoard(false) : null])
      if (a.error || b.error || c.error || m.error || k?.error) return null
      // a container has a clock once it landed (or has a last free day) and is not back yet
      const ff = ((c.data ?? []) as Track[]).filter((x) => !x.returned_on && x.discharged_on).map((x): FreeBox => ({ id: x.ff_id, nv: false, ref: x.ref, customer: x.customer ?? '', line: x.line_name ?? '', dir: 'Import', no: x.container_no ?? '', end: x.free_ends_on, left: x.free_ends_on ? x.days_left : null, cost: x.expected === null ? null : Number(x.expected), cur: x.currency }))
      const own = (k?.rows ?? []).filter((x) => !x.clockEnd).map((x): FreeBox => { const end = x.firstChargeDate ? new Date(Date.parse(x.firstChargeDate) - 86_400_000).toISOString().slice(0, 10) : null, t = (a.data as RepData).today
        return { id: x.bookingId, nv: true, ref: x.bookingRef, customer: x.customer ?? '', line: 'Kinetic NVOCC', dir: x.direction === 'Export' ? 'Export' : 'Import', no: x.containerNo, end, left: end ? Math.round((Date.parse(end) - Date.parse(t)) / 86_400_000) : null, cost: x.accrued, cur: x.currency } })
      return { rep: a.data as RepData, board: b.data as RatesBoard, boxes: [...ff, ...own], owed: (m.data as MoneyData).owed }
    }
    void read().then((x) => { if (x) { kept.clear(); kept.set(company, x) } if (live) setGot({ key: company, x }) }, () => { if (live) setGot({ key: company, x: null }) })
    return () => { live = false }
  }, [company, kl])
  return got?.key === company ? got.x : kept.get(company)
}

export function ReportTabs({ tab, span, kl, pick, query }: { tab: RepTab; span: Span; kl: boolean; /** the line or lane that is open */ pick: string | null; query: (more?: Record<string, string | null>) => string }) {
  const { d } = useCompanyFigures(span), x = useReportData(kl), link = (more: Record<string, string | null> = {}) => `/company${query({ tab, ...more })}`
  if (d === null || x === null) return <p className="ops-err" role="alert">The figures could not be read just now. Reload to try again.</p>
  if (!d || !x) return <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
  const p = { d, x, span, link, pick, lane: (k: string) => `/company${query({ tab: 'lanes', at: k })}` }
  return <div className="space-y-4" data-testid={`report-${tab}${pick ? '-one' : ''}`}>{tab === 'lines' ? <Lines {...p} /> : tab === 'lanes' ? <Lanes {...p} /> : tab === 'map' ? <MapTab {...p} /> : tab === 'turn' ? <Turnaround {...p} /> : <FreeDays {...p} />}</div>
}
interface P { d: CompanyFigures; x: Got; span: Span; link: (more?: Record<string, string | null>) => string; pick: string | null; lane: (key: string) => string }
const booked = (d: CompanyFigures, s: Span) => d.bookings.filter((b) => inR(b.booked, s))
const usd = (x: Got) => x.board.usd

const transit: Col<Stat> = { head: 'Avg. transit time', num: true, sum: false, v: (r) => whole(r.transit), fmt: daysWord, show: (r) => (r.transit === null ? dash : <span title={`On ${plural(r.arrived, 'arrived booking')}${r.byEta ? `, ${r.byEta} by ETA` : ''}`}>{daysWord(r.transit)}</span>) }
const avg = (head: string, of: (a: Avg) => number | null): Col<Stat> => ({ head, num: true, sum: false, v: (r) => whole(of(r)), fmt: num })
const margin: Col<Stat> = { ...avg('Avg. margin', (r) => r.margin), strong: false, show: (r) => (r.margin === null ? dash : <span className={TONE[bandOf(r.margin)]} title={`On ${r.rated} TEUs with sell and buy`}>{num(r.margin)}</span>) }
const count: Col<Stat>[] = [{ head: 'Bookings', num: true, v: (r) => r.n }, { head: 'TEUs', num: true, strong: true, v: (r) => r.teu }]
const BASIS = 'Sell, buy and margin in USD per TEU, on every booking of the period with both rates, open ones too. Margin = ocean freight less buy, incentive left out. What is earned stands on Profit, closed bookings only.'
function etaNote(rows: Stat[]) { const n = rows.reduce((a, r) => a + r.arrived, 0), e = rows.reduce((a, r) => a + r.byEta, 0); return !n ? 'Transit time: no booking has arrived yet.' : `Transit time runs from ETD to arrival, on ${plural(n, 'arrived booking')}${e ? `; on ${e} of them no actual arrival was entered, so the ETA is used` : ''}.` }

function Lines({ d, x, span, link, pick }: P) {
  const rows = useMemo(() => linesOf(booked(d, span), x.rep, x.board.rows, usd(x)), [d, x, span]), one = pick && rows.find((r) => r.key === pick)
  if (pick) return <One s={one || null} what="line" {...{ x, span, back: link() }} />
  return <FigTable title="Line statistics" testId="line-stats" period={[spanLine(span), BASIS]} rows={rows} id={(r) => r.key} max={15} to={(r) => link({ at: r.key })} empty="No booking in this period."
    note="Tap a line for its bookings and rates." cols={[{ head: 'Line', v: (r) => r.name, wrap: true, strong: true }, ...count, transit, { head: 'Roll-overs', num: true, v: (r) => r.rolls },
      { head: 'Avg. delay', num: true, sum: false, v: (r) => whole(r.delay), fmt: daysWord, show: (r) => (r.delay === null ? dash : <span title={`On ${plural(r.delayed, 'booking')} whose ETD or ETA was moved later`}>{daysWord(r.delay)} <span className="oex-mut">on {r.delayed}</span></span>) }, avg('Avg. buy', (r) => r.buy), margin]}
    foot={<>{etaNote(rows)} Delay: days the ETD or ETA was moved later, on the bookings it happened to. {BASIS}</>} />
}
function Lanes({ d, x, span, link, pick }: P) {
  const rows = useMemo(() => lanesOf(booked(d, span), x.rep, x.board.rows, usd(x)), [d, x, span]), one = pick && rows.find((r) => r.key === pick)
  if (pick) return <One s={one || null} what="lane" {...{ x, span, back: link() }} />
  return <FigTable title="Lane statistics" testId="lane-stats" period={[spanLine(span), BASIS]} rows={rows} id={(r) => r.key} to={(r) => link({ at: r.key })} empty="No booking in this period."
    note="Largest lanes by TEUs first. A lane ends at the final destination where there is one. Tap a lane for its bookings and rate history."
    cols={[{ head: 'Lane', v: (r) => r.name, wrap: true, strong: true }, ...count, { head: 'Lines', v: (r) => r.lines.join(', ') || null, wrap: true }, avg('Avg. final sell', (r) => r.sell), avg('Avg. buy', (r) => r.buy), margin]} foot={BASIS} />
}

/** One line or lane: its figures, and every booking of the period with its rates. */
function One({ s, what, x, span, back }: { s: Stat | null; what: 'line' | 'lane'; x: Got; span: Span; back: string }) {
  const go = useNavigate(), [from] = useState(() => stepsBackTo('/company') === 1), by = useMemo(() => new Map(x.rep.rows.map((r) => [r.id, r])), [x])
  const list = useMemo(() => (s?.rows ?? []).map((b) => { const r = by.get(b.id), rates = x.board.rows.filter((q) => q.id === b.id); return { b, r, a: averages(rates, x.board.usd) } }).sort((p, q) => (q.r?.eta ?? '9').localeCompare(p.r?.eta ?? '9') || q.b.ref.localeCompare(p.b.ref)), [s, by, x])
  type R = (typeof list)[0]
  const cols: Col<R>[] = [{ head: 'Booking', v: (r) => r.b.ref, strong: true }, { head: 'Customer', v: (r) => r.b.customer || null, wrap: true }, what === 'line' ? { head: 'Lane', v: (r) => laneOf(r.b as unknown as RateRow), wrap: true } : { head: 'Line', v: (r) => lineName(r.b as unknown as RateRow) || null },
    { head: 'TEUs', num: true, v: (r) => r.b.teu }, { head: 'ETD', v: (r) => r.r?.etd ?? null, file: (r) => (r.r?.etd ? dayWord(r.r.etd) : ''), show: (r) => day(r.r?.etd ?? null) },
    { head: 'ETA / arrived', v: (r) => r.r?.ata ?? r.r?.eta ?? null, file: (r) => { const v = r.r?.ata ?? r.r?.eta; return v ? dayWord(v) : '' }, show: (r) => (r.r?.ata ? <span title="Actual arrival">{dayWord(r.r.ata)} ✓</span> : day(r.r?.eta ?? null)) },
    { head: 'Final sell', num: true, sum: false, v: (r) => whole(r.a.sell), fmt: num }, { head: 'Incentive', num: true, sum: false, v: (r) => (r.a.sell === null || r.a.ocean === null || r.a.sell === r.a.ocean ? null : whole(r.a.sell - r.a.ocean)), fmt: num }, { head: 'Buy', num: true, sum: false, v: (r) => whole(r.a.buy), fmt: num }, { head: 'Margin', num: true, sum: false, v: (r) => whole(r.a.margin), fmt: num, tone: (n) => TONE[bandOf(n)] }]
  return <>
    <div className="flex flex-wrap items-center gap-3"><Link to={back} className="ops-btn no-underline" data-testid="report-back" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button || !from) return; e.preventDefault(); go(-1) }}><ArrowLeft size={15} aria-hidden="true" /> Back</Link><h2 className="text-[20px] font-semibold text-text">{s?.name ?? (what === 'line' ? 'Line' : 'Lane')}</h2></div>
    {!s ? <p className="cs-note warn">No booking of this {what} in {spanLine(span)}. Choose another period.</p> : <>
      <div className="cf-row cf-4"><FigCard label="TEUs" value={num(s.teu)} sub={plural(s.n, 'booking')} /><FigCard label="Avg. margin per TEU" value={s.margin === null ? null : us(s.margin)} blank="No rates" tone={TONE[bandOf(s.margin)]} sub={s.rated ? `on ${s.rated} TEUs with sell and buy` : undefined} />
        <FigCard label="Avg. transit time" value={s.transit === null ? null : daysWord(s.transit)} blank="None arrived yet" sub={s.arrived ? `on ${plural(s.arrived, 'arrived booking')}${s.byEta ? `, ${s.byEta} by ETA` : ''}` : undefined} /><FigCard label="Roll-overs" value={s.rolls} sub={s.delay === null ? 'no delay recorded' : `avg. delay ${daysWord(s.delay)} on ${plural(s.delayed, 'booking')}`} /></div>
      <FigTable title="Bookings and rate history" testId="report-bookings" period={[s.name, spanLine(span), 'USD per TEU']} rows={list} id={(r) => r.b.id} to={(r) => bkTo(r.b)} max={25} cols={cols} empty="No booking." foot="Rates in USD per TEU. Margin = final sell less incentive less buy. Latest ETA first. A tick marks an arrival that was entered." /></>}
  </>
}

function MapTab({ d, x, span, lane }: P) {
  const rows = useMemo(() => lanesOf(booked(d, span), x.rep, x.board.rows, usd(x)), [d, x, span]), m = useMemo(() => sketchOf(rows), [rows]), go = useNavigate(), [at, setAt] = useState<Lane | null>(null)
  const bands = (['good', 'mid', 'low', 'none'] as const)
  return <>
    <Card title="Where the containers move" right={<ul className="tm-legend" aria-label="Colour of a lane: margin per TEU">{bands.map((b) => <li key={b}><span className={`tm-key tm-${b}`} aria-hidden="true" />{BAND_WORD[b]}</li>)}</ul>}>
      {!m.dots.length ? <p className="px-5 py-5 text-[13px] text-text">No booking with a known POL and POD in this period.</p> : <div className="tm-scroll"><svg viewBox={`0 0 ${m.w} ${m.h}`} className="tm-map" role="group" aria-label="Map of the lanes" data-testid="trade-map">
        {m.land.map((l, i) => <path key={i} d={l} className="tm-land" />)}
        {m.arcs.map((a) => { const say = `${a.lane.name}: ${num(a.lane.teu)} TEUs, ${a.lane.margin === null ? 'no rates' : `margin ${us(a.lane.margin)} per TEU`}`, to = lane(a.lane.key)
          return <a key={a.lane.key} href={to} aria-label={`${say}. Open its bookings`} className="tm-lane" data-lane={a.lane.key} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to) }} onMouseEnter={() => setAt(a.lane)} onMouseLeave={() => setAt(null)} onFocus={() => setAt(a.lane)} onBlur={() => setAt(null)}>
            <title>{say}</title><path d={a.d} className="tm-hit" /><path d={a.d} className={`tm-arc tm-${bandOf(a.lane.margin)}`} strokeWidth={a.w} /></a> })}
        {m.dots.map((o) => <g key={o.key} className="tm-port"><circle cx={o.x} cy={o.y} r={o.r} className={o.side} /><text x={o.tx} y={o.ty} textAnchor={o.anchor}>{dotWords(o)}</text></g>)}
      </svg></div>}
      <p className="tm-say" aria-live="polite">{at ? <><b>{at.name}</b> · {num(at.teu)} TEUs · {at.margin === null ? 'No rates' : <span className={TONE[bandOf(at.margin)]}>{us(at.margin)} per TEU</span>}</> : 'Line thickness = TEUs. Number beside a port = TEUs. Blue = mostly POL, red = mostly POD. Tap a lane to open its bookings. The map is a sketch, not to scale.'}</p>
      {m.off.length > 0 && <p className="cf-foot" data-testid="map-off">Not on the map: {m.off.join(', ')}. Their lanes are in the table below.</p>}
    </Card>
    <FigTable title="Busiest lanes" testId="busiest-lanes" period={[spanLine(span), BASIS]} rows={rows} id={(r) => r.key} to={(r) => lane(r.key)} empty="No booking in this period." cols={[{ head: 'Lane', v: (r) => r.name, wrap: true, strong: true }, count[0], count[1],
      { head: 'Freight profit per TEU, rated bookings', num: true, sum: false, v: (r) => whole(r.margin), fmt: us, show: (r) => (r.margin === null ? <span className="oex-mut">No rates</span> : <b className={TONE[bandOf(r.margin)]}>{us(r.margin)}</b>) }]} foot={BASIS} />
  </>
}

function Turnaround({ d, x, span, link }: P) {
  const close = useMemo(() => closingTurns(d.bookings, x.rep, span), [d, x, span]), inv = useMemo(() => invoiceTurns(d.bookings, x.rep, span), [d, x, span]), ca = mean(close.map((t) => t.days)), ia = mean(inv.map((t) => t.days))
  const over = x.boxes.filter((b) => freeState(b) === 'over').length, sum = x.owed.reduce((a, o) => a + Number(o.inr), 0), eta = (l: Turn[]) => { const n = l.filter((t) => t.byEta).length; return n ? ` On ${plural(n, 'booking')} no actual arrival was entered, so the ETA is used.` : '' }
  const ct = (n: number) => (n <= 30 ? 'cf-up' : 'cf-miss'), side = (n: number) => <Pill tone={n <= 0 ? 'ok' : 'warn'}>{sideWord(n)}{Math.round(n) ? ' arrival' : ''}</Pill>
  const each = (date: string): Col<Turn>[] => [{ head: 'Booking', v: (t) => t.b.ref, strong: true }, { head: 'Customer', v: (t) => t.b.customer || null, wrap: true }, { head: 'Arrived', v: (t) => t.came, file: (t) => dayWord(t.came), show: (t) => <>{dayWord(t.came)}{t.byEta && <span className="oex-mut"> ETA</span>}</> }, { head: date, v: (t) => t.on, file: (t) => dayWord(t.on), show: (t) => dayWord(t.on) }]
  return <>
    <div className="cf-row cf-4">
      <FigCard label="Arrival to closing" testId="turn-close" value={ca === null ? null : daysWord(ca)} blank="None closed" sub={`average on ${plural(close.length, 'closed booking')}`} />
      <FigCard label="Arrival to first Tax Invoice" testId="turn-inv" value={ia === null ? null : sideWord(ia)} blank="None invoiced" sub={`average on ${plural(inv.length, 'invoiced booking')}`} />
      <FigCard label="Over free days" testId="turn-free" value={over} tone={over ? 'cf-down' : ''} sub={over ? `${over === 1 ? 'container' : 'containers'}, detention running` : 'no detention running'} to={link({ tab: 'free' })} open="Free days" />
      <FigCard label="Outstanding" testId="turn-owed" value={`₹${Math.round(sum).toLocaleString('en-IN')}`} tone={sum ? 'cf-down' : ''} sub={plural(x.owed.length, 'invoice')} to="/money?view=owed" />
    </div>
    <div className="cf-row cf-2">
      <FigTable<TurnBy> title="Days from arrival to closing" testId="close-by" note="Per customer, import bookings closed in the period." period={[spanLine(span)]} rows={turnsBy(close)} id={(r) => r.key} total={false} empty="No import booking was closed in this period." cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Closed bookings', num: true, v: (r) => r.n }, { head: 'Avg. days', num: true, strong: true, v: (r) => whole(r.avg), show: (r) => <span className={ct(r.avg)}>{daysWord(r.avg)}</span> }]} />
      <FigTable<TurnBy> title="Days from arrival to invoice" testId="inv-by" note="Per customer, to the first Tax Invoice of an import booking that arrived." period={[spanLine(span)]} rows={turnsBy(inv)} id={(r) => r.key} total={false} empty="No Tax Invoice on an arrived import booking in this period." cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Bookings', num: true, v: (r) => r.n }, { head: 'First invoice', num: true, v: (r) => whole(r.avg), file: (r) => sideWord(r.avg), show: (r) => side(r.avg) }]} />
    </div>
    <div className="cf-row cf-2">
      <FigTable title="Closing, per booking" testId="close-each" period={[spanLine(span)]} rows={close} id={(t) => t.b.id} to={(t) => bkTo(t.b)} total={false} empty="No import booking was closed in this period." cols={[...each('Closed'), { head: 'Days', num: true, v: (t) => t.days, tone: ct }]} foot={`The longest first.${eta(close)}`} />
      <FigTable title="First Tax Invoice, per booking" testId="inv-each" period={[spanLine(span)]} rows={inv} id={(t) => t.b.id} to={(t) => bkTo(t.b)} total={false} empty="No Tax Invoice on an arrived import booking in this period." cols={[...each('Invoiced'), { head: 'Against arrival', num: true, v: (t) => t.days, file: (t) => sideWord(t.days), show: (t) => <Pill tone={t.days <= 0 ? 'ok' : 'warn'}>{sideWord(t.days)}</Pill> }]} foot={`The latest first.${eta(inv)}`} />
    </div>
    <Ageing owed={x.owed} today={x.rep.today} />
  </>
}

function FreeDays({ d, x }: P) {
  const open = x.rep.rows.filter((r) => r.imp && !r.closed), set = open.filter((r) => r.free), avgFree = mean(set.map((r) => r.free!)), n = (s: string) => x.boxes.filter((b) => freeState(b) === s).length, ex = exposure(x.boxes)
  const rows = useMemo(() => freeRows(x.boxes, (id) => d.bookings.find((b) => b.id === id)?.n), [x, d]), unset = [...new Map(x.boxes.filter((b) => b.left === null).map((b) => [b.id, b])).values()], kl = x.boxes.some((b) => b.nv), c = (v: number) => plural(v, 'container')
  const money = ex.sums.map(([cur, v]) => `${cur} ${num(v)}`).join(' + ')
  return <>
    <p className="cs-note" data-testid="free-line">{plural(open.length, 'open import booking')} · free days typed on {set.length}{avgFree !== null && ` · average ${Math.round(avgFree)} free days`}</p>
    <div className="cf-row cf-4">
      <FigCard label="Inside free days" testId="free-in" value={c(n('inside'))} sub={`more than ${NEAR} days left`} /><FigCard label={`Ending in ${NEAR} days`} testId="free-near" value={c(n('near'))} tone={n('near') ? 'cf-miss' : ''} sub="today included" />
      <FigCard label="Over free days" testId="free-over" value={c(n('over'))} tone={n('over') ? 'cf-down' : ''} sub={n('over') ? 'detention running' : 'no detention running'} />
      <FigCard label="Detention so far" testId="free-cost" value={money || (ex.unpriced ? null : 'None')} blank="No line rates" tone={money ? 'cf-down' : ''} sub={ex.unpriced ? `${c(ex.unpriced)} over, the line's detention rates are not entered` : undefined} />
    </div>
    <FigTable<FreeRow> title="Free days and detention" testId="free-rows" period={[`As on ${dayWord(x.rep.today)}`]} rows={rows} id={(r) => r.key} to={(r) => bkTo(r)} max={15} total={false} empty="No landed container with a last free day."
      cols={[{ head: 'Booking', v: (r) => r.ref, strong: true }, { head: 'Status', v: (r) => r.left, file: (r) => leftWord(r.left), show: (r) => <Pill tone={r.left < 0 ? 'danger' : r.left <= NEAR ? 'warn' : 'muted'}>{leftWord(r.left)}</Pill> }, { head: 'Customer', v: (r) => r.customer || null, wrap: true }, { head: 'Line', v: (r) => r.line || null }, ...(kl ? [{ head: 'Type', v: (r: FreeRow) => r.dir }] : []), { head: 'Containers', num: true, v: (r) => r.n, file: (r) => `${r.n} of ${r.of}`, show: (r) => `${r.n} of ${r.of}` },
        { head: 'Free days end', v: (r) => r.end, file: (r) => dayWord(r.end), show: (r) => dayWord(r.end) },
        { head: 'Detention', num: true, v: (r) => r.cost, file: (r) => (r.cost ? `${r.cur ?? 'USD'} ${num(r.cost)}` : ''), show: (r) => (r.cost ? `${r.cur ?? 'USD'} ${num(r.cost)}` : r.dear ? <span className="oex-mut">No rate</span> : dash) }]}
      foot={<>Days over come first. Freight: the line's free days.{kl && ' Kinetic NVOCC: our own free days, charged to the customer.'}</>} />
    {unset.length > 0 && <p className="cs-note warn" data-testid="free-unset">No last free day on {c(n('unset'))} that landed: {unset.map((b, i) => <span key={b.id}>{i > 0 && ', '}<Link className="font-semibold underline" to={`${bkTo(b)}?tab=containers`}>{b.ref}</Link></span>)}. Type the free days on the booking.</p>}
  </>
}

