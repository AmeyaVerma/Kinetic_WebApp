import { useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { BY, dayWord, freightUsd, fyName, fyOf, gapsIn, groupBy, keyBy, nameBy, openOf, partsOf, perTeu, routeOf, rs, rsShort, us, ymWords, type By, type CompanyFigures, type FBooking, type FInvoice, type FReceipt, type Figures, type Group, type Span } from '../../lib/companyFigures'
import { profitTone } from '../../lib/profitTone'
import { FigCard, SpanPicker, spanLine } from '../../components/figures/FigCard'
import { FigTable, type Col } from '../../components/figures/FigTable'
import { taxWords, typesOf, Unrealised } from '../../components/figures/CompanySummary'
import { useCompanyFigures, useSpan } from '../../components/figures/useFigures'
import { Card, OpsPage } from '../../components/ops/ui'
import { plural } from '../../components/ops/format'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { InHero } from '../../components/ui/heroSlot'
import { toastOk } from '../../components/ui/Toast'
import { Concentration, Targets } from './TargetsView'
import '../../components/profit/profit.css'

/**
 * Profit (January changes 4, 5, 6 and 16), RKS and Kinetic, Admins only (SQL 4083 refuses everyone else): profit of closed bookings by customer, port and
 * line, and every list behind the cards of Home. What is open and the period stand in the address, so Back from a booking returns to the same list.
 */
type View = 'main' | 'perteu' | 'gross' | 'net' | 'pat' | 'freight' | 'local' | 'ancillary' | 'open' | 'closed' | 'norates' | 'invoiced' | 'receipts' | 'bookings' | 'teus' | 'targets' | 'concentration'
const TITLE: Record<View, string> = { main: 'Profit', perteu: 'Profit per TEU', gross: 'Gross profit', net: 'Net profit', pat: 'Profit after tax', freight: 'Ocean freight profit', local: 'Local charges profit', ancillary: 'Ancillary profit', open: 'Unrealised profit, open bookings', closed: 'Closed bookings', norates: 'Closed bookings, rates missing', invoiced: 'Invoiced', receipts: 'Receipts', targets: 'Targets', concentration: 'Concentration', bookings: 'Bookings', teus: 'TEUs' }
const BYS: By[] = ['customer', 'pol', 'line', 'lane', 'pod', 'agent']
const bkTo = (b: { id: string; nv: boolean }) => `/${b.nv ? 'nvocc' : 'freight'}/${b.id}`
const two = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100)
const usN = (n: number) => Math.round(n).toLocaleString('en-US')

export function ProfitPage() {
  const admin = useIsAdminView()
  return admin && (isRksCompany() || isKineticCompany()) ? <Page /> : <Navigate to="/home" replace />
}

function Page() {
  const [sp] = useSearchParams(), { span, set, query } = useSpan(), { d, at, again } = useCompanyFigures(span)
  const view = (sp.get('view') && sp.get('view')! in TITLE ? sp.get('view') : 'main') as View, by = BYS.find((x) => x === sp.get('by')), key = sp.get('key')
  const f = d ? at(span) : null, asOn = view === 'open', booked = view === 'bookings' || view === 'teus'
  const picked = f && by && key !== null ? (asOn ? openOf(d!).rows : booked ? f.booked : f.closed).filter((b) => keyBy(b, by) === key) : null
  const who = picked && by ? (picked[0] ? nameBy(picked[0], by) || BY[by].none : 'No booking') : ''
  const link = (v: View | null, more: Record<string, string | null> = {}) => `/profit${query({ view: v === 'main' ? null : v, ...more })}`
  const period = [asOn && d ? `As on ${dayWord(d.today)}` : spanLine(span)]
  return <OpsPage title={who ? `${who}${asOn ? ', open bookings' : booked ? ', bookings' : ''}` : TITLE[view]} sub={d ? `${period[0]}${asOn ? ' · kept apart from closed profit' : ''}` : spanLine(span)}>
    <InHero><div className="flex flex-wrap items-center gap-3">{(view !== 'main' || who) && <Back to={who ? link(view) : '/profit'} />}{!asOn && <SpanPicker span={span} onPick={set} only={view === 'targets' ? ['month', 'quarter', 'fy'] : undefined} />}{view === 'main' && !who && <span className="flex flex-wrap gap-2"><Link className="ops-btn no-underline" to={link('targets')} data-testid="open-targets">Targets</Link><Link className="ops-btn no-underline" to={link('concentration')} data-testid="open-concentration">Concentration</Link></span>}</div></InHero>
    {d === null ? <p className="ops-err" role="alert">The figures could not be read just now. Reload to try again.</p>
      : !d || !f ? <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
        : <div className="space-y-4" data-testid={`profit-view-${view}`}>
          {picked ? (asOn ? <OpenBookings rows={picked} period={[who, ...period]} /> : booked ? <Booked rows={picked} period={[who, ...period]} /> : <Closed3 rows={picked} period={[who, ...period]} />)
            : <Body v={view} d={d} f={f} span={span} period={period} link={link} again={again} />}
        </div>}
  </OpsPage>
}
/** Back to where the list was opened from: Home, Finance or Profit, as it was left. */
function Back({ to }: { to: string }) {
  const go = useNavigate(), [from] = useState(() => ([['/home', 'Home'], ['/finance', 'Finance'], ['/company', 'Company report'], ['/customers', 'Customers']] as const).find(([p]) => stepsBackTo(p) === 1))
  const inside = !from && to !== '/profit' ? 'Back' : `Back to ${from?.[1] ?? 'Profit'}`
  return <Link to={from ? from[0] : to} className="ops-btn no-underline" data-testid="profit-back" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; if (from || stepsBackTo('/profit') === 1) { e.preventDefault(); go(-1) } }}><ArrowLeft size={15} aria-hidden="true" /> {inside}</Link>
}

type Link3 = (v: View | null, more?: Record<string, string | null>) => string
interface BodyProps { v: View; d: CompanyFigures; f: Figures; span: Span; period: string[]; link: Link3; again: () => void }
function Body(p: BodyProps) {
  const { v, d, f, span, period, link } = p, open = openOf(d)
  if (v === 'targets') return <Targets d={d} f={f} span={span} />
  if (v === 'concentration') return <Concentration f={f} link={(by, key) => link(by === 'profit' ? 'closed' : 'bookings', { by: by === 'profit' ? 'customer' : by, key })} />
  if (v === 'open') return <Open d={d} period={period} link={link} />
  if (v === 'invoiced') return <><Totals items={[['Invoiced', rs(f.invoiced), 'with GST'], ['Without GST', rs(f.invoices.reduce((a, i) => a + i.net, 0)), 'taxable value'], ['Invoices', String(f.invoices.filter((i) => i.kind !== 'Credit Note').length), `${plural(f.invoices.filter((i) => i.kind === 'Credit Note').length, 'credit note')} taken off`]]} /><Invoices rows={f.invoices} d={d} period={period} /></>
  if (v === 'receipts') return <><Totals items={[['Received', rs(f.received), plural(f.receipts.length, 'receipt')], ['TDS deducted by customers', rs(f.receipts.reduce((a, r) => a + r.tds, 0)), 'not in the figure beside it'], ['Outstanding today', rs(d.outstanding.inr), plural(d.outstanding.n, 'invoice')]]} /><Receipts rows={f.receipts} d={d} period={period} /></>
  if (v === 'bookings' || v === 'teus') return <><Totals items={[['Bookings', String(f.booked.length), `${f.booked.filter((b) => b.closed).length} closed · ${f.booked.filter((b) => !b.closed).length} open`], ['TEUs', String(f.teuBooked), typesOf(f)], ['Containers', String(f.booked.reduce((a, b) => a + b.n, 0)), 'by the day the booking came in']]} />
    <FigTable title="By customer" period={period} rows={groupBy(f.booked, 'customer')} id={(g) => g.key} to={(g) => link(v, { by: 'customer', key: g.key })} empty="No booking in this period." cols={[{ head: 'Customer', v: (g) => g.name, wrap: true }, { head: 'Bookings', num: true, v: (g) => g.rows.length }, { head: 'TEUs', num: true, strong: true, v: (g) => g.teuAll }]} /><Booked rows={f.booked} period={period} /></>
  if (v === 'closed') return <Closed3 rows={f.closed} period={period} />
  if (v === 'norates') return <NoRates rows={f.noRates} period={period} />
  if (v === 'gross' || v === 'net' || v === 'pat') return <Opened {...p} />
  if (v === 'freight') return <><Head3 f={f} d={d} link={link} /><ByTables f={f} period={period} link={link} what="freight" /><Counted rows={f.counted} period={period} what="freight" /></>
  if (v === 'local') return <><Head3 f={f} d={d} link={link} /><ByTables f={f} period={period} link={link} what="local" /><Counted rows={f.counted} period={period} what="local" /></>
  if (v === 'ancillary') return <><Head3 f={f} d={d} link={link} /><Counted rows={f.counted.filter((b) => b.p!.anc !== 0)} period={period} what="ancillary" /></>
  return <>
    <Head3 f={f} d={d} link={link} />
    <ClosedNote f={f} />
    <div className="cf-row cf-2">{(['pol', 'line'] as const).map((by) => <FigTable key={by} title={`By ${by === 'pol' ? 'POL' : 'line'}`} testId={`by-${by}`} period={period} rows={groupBy(f.closed, by)} id={(g) => g.key} to={(g) => link(v, { by, key: g.key })} empty="No booking was closed in this period."
      cols={[{ head: BY[by].head, v: (g) => g.name }, ...base, { head: 'Freight USD', num: true, strong: true, v: (g) => (g.n ? two(g.usd) : null), fmt: usN, show: missing((g) => usN(g.usd)) }, per('usd'), per('local')]} />)}</div>
    <FigTable title="By customer" testId="by-customer" note="Freight and local charges profit for each customer" period={period} rows={groupBy(f.closed, 'customer')} id={(g) => g.key} to={(g) => link(v, { by: 'customer', key: g.key })} max={15} empty="No booking was closed in this period." cols={customerCols} foot="Other customers have no closed booking in this period. Press a row to see its bookings." />
    <Unrealised to={link('open')} usd={open.usd} n={open.rows.length} teu={open.teu} />
  </>
}

/* ── pieces ── */
const Totals = ({ items }: { items: [string, string, string?][] }) => <div className="cf-row cf-3">{items.map(([label, value, sub]) => <FigCard key={label} label={label} value={value} sub={sub} />)}</div>
const missing = (show: (g: Group) => ReactNode) => (g: Group) => (g.n ? show(g) : <span className="cf-miss">Rates missing</span>)
const base: Col<Group>[] = [{ head: 'Bookings', num: true, v: (g) => g.rows.length, show: (g) => <>{g.rows.length}{g.n > 0 && g.noRates > 0 && <span className="cf-miss" title={`${plural(g.noRates, 'booking')} without rates, not in the profit`}> ({g.noRates} no rates)</span>}</> }, { head: 'TEUs', num: true, v: (g) => g.teuAll }]
const per = (k: 'usd' | 'local'): Col<Group> => (k === 'usd' ? { head: 'Freight per TEU', num: true, sum: false, tone: profitTone, v: (g) => two(perTeu(g.usd, g.teu)), fmt: usN } : { head: 'Local per TEU', num: true, sum: false, tone: profitTone, v: (g) => two(perTeu(g.local, g.localTeu)), fmt: rs })
const known = (g: Group, v: number) => (g.localN ? two(v) : null)
const customerCols: Col<Group>[] = [
  { head: 'Customer', v: (g) => g.name, wrap: true }, ...base, { head: 'Freight USD', num: true, strong: true, v: (g) => (g.n ? two(g.usd) : null), fmt: usN, show: missing((g) => usN(g.usd)) }, per('usd'),
  { head: 'Local sales', num: true, v: (g) => known(g, g.ls), fmt: rs }, { head: 'Local purchases', num: true, v: (g) => known(g, g.lc), fmt: rs }, { head: 'Local profit', num: true, strong: true, v: (g) => known(g, g.local), fmt: rs }, per('local'),
]
function ClosedNote({ f }: { f: Figures }) {
  return <p className="cf-note" data-testid="closed-note">Closed bookings only: {f.closed.length} closed, {f.counted.length} with rates, {f.teu} TEUs. Profit falls in the month the booking closes.{f.noLocal.length ? ` ${plural(f.noLocal.length, 'booking')} of these ${f.noLocal.length === 1 ? 'has' : 'have'} local invoices still to come, so ${f.noLocal.length === 1 ? 'its' : 'their'} local profit is not counted.` : ''}</p>
}
function Head3({ f, d, link }: { f: Figures; d: CompanyFigures; link: Link3 }) {
  const fp = perTeu(f.usd, f.teu), lp = perTeu(f.local, f.localTeu)
  return <div className="cf-row cf-3" data-testid="profit-parts">
    <FigCard label="Ocean freight profit" value={f.n ? us(f.usd) : null} blank="None yet" tone={f.n ? profitTone(f.usd) : ''} sub={<>{fp !== null && `${us(fp)} per TEU · `}ocean freight − buy{f.n > 0 && <span className="block">{rs(f.freight)} at each booking's closing day rate</span>}</>} to={link('freight')} testId="part-freight" />
    <FigCard label="Local profit" value={f.localN ? rs(f.local) : null} tone={f.localN ? profitTone(f.local) : ''} sub={<>{lp !== null && `${rs(lp)} per TEU · `}local sales − local purchases{f.n > 0 && <span className="block">{f.localN} of {plural(f.n, 'booking')} with every local invoice in</span>}</>} to={link('local')} testId="part-local" />
    <FigCard label="Ancillary profit" value={f.ancN ? rs(f.anc) : f.n ? rs(0) : null} blank="None yet" tone={f.anc ? profitTone(f.anc) : ''} sub={`${f.ancN === 1 ? '1 entry' : `${f.ancN} entries`} · gained through our relations`} to={link('ancillary')} testId="part-ancillary" />
    {f.loose.length > 0 && <FigCard label="On no booking" value={rs(f.looseInr)} tone={profitTone(f.looseInr)} sub={f.loose.map((x) => `${x.name}, ${ymWords(x.m)}`).slice(0, 3).join('; ') + (f.loose.length > 3 ? ` and ${f.loose.length - 3} more` : '')} />}
    {d.usd === null && <p className="ops-err" role="alert">No USD rate is in Exchange rates.</p>}
  </div>
}
/** By customer, POL and line for one part of the profit (the local one is a view of its own: change 6). */
function ByTables({ f, period, link, what }: { f: Figures; period: string[]; link: Link3; what: 'freight' | 'local' }) {
  const fr = what === 'freight', cols = (by: By): Col<Group>[] => [{ head: BY[by].head, v: (g) => g.name, wrap: by === 'customer' || by === 'lane' }, ...base,
    ...(fr ? [{ head: 'Profit USD', num: true, strong: true, v: (g: Group) => (g.n ? two(g.usd) : null), fmt: usN, show: missing((g) => usN(g.usd)) }, per('usd')]
      : [{ head: 'Local sales', num: true, v: (g: Group) => known(g, g.ls), fmt: rs }, { head: 'Local purchases', num: true, v: (g: Group) => known(g, g.lc), fmt: rs }, { head: 'Local profit', num: true, strong: true, v: (g: Group) => known(g, g.local), fmt: rs, show: missing((g) => (g.localN ? rs(g.local) : '—')) }, per('local')])]
  const t = (by: By) => <FigTable key={by} title={`By ${by === 'pol' ? 'POL' : by}`} testId={`by-${by}`} period={[fr ? 'Ocean freight profit' : 'Local charges profit', ...period]} rows={groupBy(f.closed, by)} id={(g) => g.key} to={(g) => link(what, { by, key: g.key })} empty="No booking was closed in this period." cols={cols(by)} />
  return fr ? <><div className="cf-row cf-2">{t('customer')}{t('pol')}</div><div className="cf-row cf-2">{t('line')}{t('lane')}</div></> : <>{t('customer')}{t('pol')}{t('line')}</>
}

const bookingCols: Col<FBooking>[] = [{ head: 'Booking', v: (b) => b.ref }, { head: 'Customer', v: (b) => b.customer, wrap: true }, { head: 'Route', v: routeOf }, { head: 'Line', v: (b) => b.line }, { head: 'TEUs', num: true, v: (b) => b.teu }]
const inUsd = (b: FBooking, v: number) => (b.fx ? two(v / b.fx) : null)
const closedCol: Col<FBooking> = { head: 'Closed', v: (b) => b.closed, file: (b) => (b.closed ? dayWord(b.closed) : ''), show: (b) => (b.closed ? dayWord(b.closed) : '—') }
function Counted({ rows, period, what }: { rows: FBooking[]; period: string[]; what: 'freight' | 'local' | 'ancillary' }) {
  const more: Col<FBooking>[] = what === 'freight' ? [{ head: 'Ocean freight', num: true, v: (b) => inUsd(b, b.p!.sell), fmt: usN }, { head: 'Buy', num: true, v: (b) => inUsd(b, b.p!.buy), fmt: usN }, { head: 'Profit per TEU', num: true, sum: false, tone: profitTone, v: (b) => two(perTeu(freightUsd(b), b.teu)), fmt: usN }, { head: 'Profit USD', num: true, strong: true, v: (b) => two(freightUsd(b)), fmt: usN }]
    : what === 'local' ? [{ head: 'Local sales', num: true, v: (b) => b.p!.ls, fmt: rs }, { head: 'Local purchases', num: true, v: (b) => b.p!.lc, fmt: rs }, { head: 'Per TEU', num: true, sum: false, tone: profitTone, v: (b) => (b.p!.local === null ? null : two(perTeu(b.p!.local, b.teu))), fmt: rs }, { head: 'Local profit', num: true, strong: true, v: (b) => b.p!.local, fmt: rs }, { head: 'Still to come', v: (b) => b.lmiss.join(', '), wrap: true }]
      : [{ head: 'Ancillary profit', num: true, strong: true, v: (b) => b.p!.anc, fmt: rs }]
  return <FigTable title="The bookings behind this figure" testId="behind" period={[{ freight: 'Ocean freight profit, in USD', local: 'Local charges profit, in INR', ancillary: 'Ancillary profit, in INR' }[what], ...period]} rows={rows} id={(b) => b.id} to={bkTo} max={15} cols={[...bookingCols, ...more, closedCol]}
    empty={what === 'ancillary' ? 'No ancillary profit is typed on a booking closed in this period. An Admin types it on the rates card of the booking.' : 'No booking closed in this period has its rates in.'} foot="Press a booking to open it. Back returns here." />
}
/** Closed bookings with all three parts; one customer's, port's or line's, or every one. */
function Closed3({ rows, period }: { rows: FBooking[]; period: string[] }) {
  const m = partsOf(rows), ok = m.n > 0, fp = perTeu(m.usd, m.teu), lp = perTeu(m.local, m.localTeu)
  return <><Totals items={[['Ocean freight profit', ok ? us(m.usd) : 'Rates missing', fp === null ? undefined : `${us(fp)} per TEU · ${m.teu} TEUs`], ['Local profit', m.localN ? rs(m.local) : 'Not known yet', lp === null ? undefined : `${rs(lp)} per TEU · ${m.localN} of ${plural(m.n, 'booking')}`], ['Ancillary profit', rs(m.anc), m.ancN === 1 ? '1 entry' : `${m.ancN} entries`]]} />
    <FigTable title="Closed bookings" testId="closed-list" period={period} rows={rows} id={(b) => b.id} to={bkTo} max={25} empty="No booking was closed in this period." foot="Press a booking to open it. Back returns here."
      cols={[...bookingCols, { head: 'Freight USD', num: true, strong: true, tone: profitTone, v: (b) => (b.p ? two(freightUsd(b)) : null), fmt: usN, show: (b) => (b.p ? usN(freightUsd(b)) : <span className="cf-miss">{b.missing.join(', ')} missing</span>) }, { head: 'Freight per TEU', num: true, sum: false, v: (b) => (b.p ? two(perTeu(freightUsd(b), b.teu)) : null), fmt: usN },
        { head: 'Local profit', num: true, tone: profitTone, v: (b) => b.p?.local ?? null, fmt: rs }, { head: 'Ancillary', num: true, v: (b) => b.p?.anc ?? null, fmt: rs }, closedCol]} /></>
}
const NoRates = ({ rows, period }: { rows: FBooking[]; period: string[] }) => <FigTable title="Closed bookings, rates missing" testId="norates" note="Their profit is in no figure until an Admin types what is missing." period={period} rows={rows} id={(b) => b.id} to={bkTo} max={25} empty="Every booking closed in this period has its rates in." cols={[...bookingCols, { head: 'Missing', v: (b) => b.missing.join(', '), show: (b) => <span className="cf-miss">{b.missing.join(', ')}</span> }, closedCol]} foot="Press a booking and type its rates on the rates card. Back returns here." />

function OpenBookings({ rows, period }: { rows: FBooking[]; period: string[] }) {
  return <FigTable title="The bookings" testId="open-list" period={period} rows={[...rows].sort((a, b) => freightUsd(b) - freightUsd(a))} id={(b) => b.id} to={bkTo} max={10} empty="No open booking has its rates in."
    cols={[{ head: 'Booking', v: (b) => b.ref }, { head: 'Customer', v: (b) => b.customer, wrap: true }, { head: 'Line', v: (b) => b.line }, { head: 'Route', v: routeOf }, { head: 'TEUs', num: true, v: (b) => b.teu }, { head: 'Per TEU', num: true, sum: false, v: (b) => two(perTeu(freightUsd(b), b.teu)), fmt: usN }, { head: 'Freight USD', num: true, strong: true, tone: profitTone, v: (b) => two(freightUsd(b)), fmt: usN },
      { head: 'Local profit', num: true, v: (b) => b.w!.local, show: (b) => (b.w!.local === null ? <span className="oex-mut">on closing</span> : rs(b.w!.local)), fmt: rs }]} foot="Press a booking to open it. Back returns here." />
}
function Open({ d, period, link }: { d: CompanyFigures; period: string[]; link: Link3 }) {
  const o = openOf(d)
  return <>
    <div className="cf-row cf-3"><FigCard label="Unrealised freight profit" value={us(o.usd)} tone={profitTone(o.usd)} sub="Not counted until closed" testId="open-usd" /><FigCard label="Open bookings, rates in" value={o.rows.length} sub={`${o.teu} TEUs`} /><FigCard label="Open bookings, rates missing" value={o.missing.length} sub="Not in this figure" /></div>
    <FigTable title="By customer" testId="by-customer" period={period} rows={groupBy(o.rows, 'customer')} id={(g) => g.key} to={(g) => link('open', { by: 'customer', key: g.key })} empty="No open booking has its rates in." cols={[{ head: 'Customer', v: (g) => g.name, wrap: true }, { head: 'Bookings', num: true, v: (g) => g.rows.length }, { head: 'TEUs', num: true, v: (g) => g.teuAll }, { head: 'Freight USD', num: true, strong: true, v: (g) => two(g.usd), fmt: usN }, { head: 'Per TEU', num: true, sum: false, v: (g) => two(perTeu(g.usd, g.teu)), fmt: usN }, { head: 'Local profit known so far', num: true, v: (g) => known(g, g.local), fmt: rs }]} />
    <OpenBookings rows={o.rows} period={period} />
    <FigTable title="Open bookings, rates missing" testId="open-norates" period={period} rows={o.missing} id={(b) => b.id} to={bkTo} empty="Every open booking has its rates in." cols={[...bookingCols, { head: 'Missing', v: (b) => b.missing.join(', '), show: (b) => <span className="cf-miss">{b.missing.join(', ')}</span> }]} />
  </>
}
const Invoices = ({ rows, d, period }: { rows: FInvoice[]; d: CompanyFigures; period: string[] }) => { const ref = refs(d); return <FigTable title="All invoices" testId="invoices" period={period} rows={rows} id={(i) => i.id} max={25} empty="No invoice in this period." to={(i) => { const b = i.bk ? ref.get(i.bk) : undefined; return b && !i.z ? `${bkTo(b)}?tab=invoicing&invoice=${i.id}` : b ? `${bkTo(b)}?tab=invoicing` : null }}
  cols={[{ head: 'Invoice', v: (i) => i.no }, { head: 'Date', v: (i) => i.d, show: (i) => dayWord(i.d) }, { head: 'Kind', v: (i) => (i.z ? `${i.kind}, in Zoho only` : i.kind) }, { head: 'Customer', v: (i) => i.party, wrap: true }, { head: 'Booking', v: (i) => (i.bk ? ref.get(i.bk)?.ref ?? '' : '') }, { head: 'Without GST', num: true, v: (i) => i.net, fmt: rs }, { head: 'Amount', num: true, strong: true, v: (i) => i.inr, fmt: rs }]} /> }
const Receipts = ({ rows, d, period }: { rows: FReceipt[]; d: CompanyFigures; period: string[] }) => { const ref = refs(d); return <FigTable title="All receipts" testId="receipts" period={period} rows={rows} id={(r) => r.id} max={25} empty="No receipt in this period." to={(r) => { const b = r.bk ? ref.get(r.bk) : undefined; return b ? `${bkTo(b)}?tab=invoicing&invoice=${r.inv}` : null }}
  cols={[{ head: 'Invoice', v: (r) => r.no }, { head: 'Received on', v: (r) => r.d, show: (r) => dayWord(r.d) }, { head: 'Customer', v: (r) => r.party, wrap: true }, { head: 'Booking', v: (r) => (r.bk ? ref.get(r.bk)?.ref ?? '' : '') }, { head: 'Mode', v: (r) => r.mode }, { head: 'TDS', num: true, v: (r) => r.tds, fmt: rs }, { head: 'Received', num: true, strong: true, v: (r) => r.inr, fmt: rs }]} /> }
const refs = (d: CompanyFigures) => new Map(d.bookings.map((b) => [b.id, b]))
const Booked = ({ rows, period }: { rows: FBooking[]; period: string[] }) => <FigTable title="The bookings" testId="booked" period={period} rows={rows} id={(b) => b.id} to={bkTo} max={25} empty="No booking in this period." cols={[{ head: 'Booking', v: (b) => b.ref }, { head: 'Came in', v: (b) => b.booked, show: (b) => dayWord(b.booked) }, { head: 'Customer', v: (b) => b.customer, wrap: true }, { head: 'Type', v: (b) => (b.nv ? `NVOCC ${b.type ?? ''}`.trim() : b.type) }, { head: 'Route', v: routeOf }, { head: 'Line', v: (b) => b.line }, { head: 'Containers', num: true, v: (b) => b.n }, { head: 'TEUs', num: true, strong: true, v: (b) => b.teu }, { head: 'Status', v: (b) => (b.closed ? `Closed ${dayWord(b.closed)}` : 'Open') }]} foot="Press a booking to open it. Back returns here." />

/** Gross, net or after tax opened: the figure, how it is made, the three parts, then customers, ports, lines and the bookings. */
function Opened({ v, d, f, span, period, link, again }: BodyProps) {
  const value = v === 'gross' ? f.gross : v === 'net' ? f.net : f.after, gaps = gapsIn(d, span), teuPer = f.gross !== null ? perTeu(f.gross, f.teu) : null
  const make: [string, number | null, 'part' | 'less' | 'total'][] = [['Ocean freight profit', f.n ? f.freight : null, 'part'], ['Local profit', f.localN ? f.local : null, 'part'], ['Ancillary profit', f.n ? f.anc : null, 'part'], ...(f.loose.length ? [['Costs and bills on no booking', f.looseInr, 'part'] as [string, number, 'part']] : []), ['Gross profit', f.gross, 'total'],
    ...(v === 'gross' ? [] : [['Indirect expenses', f.spent, 'less'], ['Net profit', f.net, 'total']] as [string, number | null, 'less' | 'total'][]), ...(v === 'pat' ? [[f.rates.length === 1 ? `Income tax at ${f.rates[0]}%` : 'Income tax', f.tax, 'less'], ['Profit after tax', f.after, 'total']] as [string, number | null, 'less' | 'total'][] : [])]
  return <>
    <Card><div className="cf-head grid gap-x-10 gap-y-4 p-5 md:grid-cols-2">
      <div><p className={`cf-big ${value === null ? '' : profitTone(value)}`} data-testid="opened-figure">{value === null ? <span className="cf-blank">Not known yet</span> : rsShort(value)}</p>
        <p className="mt-1 text-[13px] text-text-2">{plural(f.counted.length, 'closed booking')} · {f.teu} TEUs{v === 'gross' && teuPer !== null ? ` · ${rs(teuPer)} per TEU` : ''}</p>
        {v === 'pat' && <p className="mt-1 text-[13px] text-text-2">{taxWords(f)}</p>}
        {v !== 'gross' && f.spent === null && <p className="oex-ask mt-3">No office expense and no staff salary is entered for this period, so the net profit is not known. <Link className="oex-link" to="/finance/office-expenses">Enter office expenses</Link></p>}
        {v !== 'gross' && f.spent !== null && gaps.length > 0 && <div className="oex-ask mt-3"><b className="font-semibold">The real net profit is lower than this.</b><ul className="mt-1 list-disc pl-5">{gaps.map((g) => <li key={g}>{g}</li>)}</ul></div>}
        {v !== 'gross' && span.key === 'range' && <p className="mt-2 text-[12.5px] text-text-muted">Expenses are kept by month: every month the range touches is counted whole.</p>}</div>
      <table className="pfc-steps keep" data-testid="profit-steps"><caption className="sr-only">How it is worked out</caption><tbody>{make.map(([label, n, kind]) => <tr key={label} className={kind === 'total' ? 'pfc-total' : undefined}><th scope="row"><span aria-hidden="true" className="pfc-sign">{kind === 'less' ? '−' : kind === 'total' ? '=' : '+'}</span>{kind === 'less' && <span className="sr-only">Less </span>}{label}</th><td className={kind === 'total' && n !== null ? profitTone(n) : ''}>{n === null ? <span className="pfc-none">Not known yet</span> : rs(n)}</td></tr>)}</tbody></table>
    </div></Card>
    {v === 'pat' && (f.noTax.length ? f.noTax : [fyOf(span.to)]).map((fy) => <TaxRate key={fy} fy={fy} d={d} again={again} />)}
    <Head3 f={f} d={d} link={link} /><ClosedNote f={f} />
    {v !== 'gross' && <FigTable title="Indirect expenses" testId="expenses" period={period} rows={f.expenses} id={(e) => `${e.m}|${e.name}|${e.inr}`} max={25} empty="None is entered for this period." cols={[{ head: 'Expense', v: (e) => e.name, wrap: true }, { head: 'Month', v: (e) => e.m, show: (e) => ymWords(e.m) }, { head: 'Amount', num: true, strong: true, v: (e) => e.inr, fmt: rs }]} />}
    <FigTable title="By customer" testId="by-customer" period={[TITLE[v], ...period]} rows={groupBy(f.closed, 'customer')} id={(g) => g.key} to={(g) => link(v, { by: 'customer', key: g.key })} max={15} cols={customerCols} empty="No booking was closed in this period." />
    <div className="cf-row cf-2">{(['pol', 'line'] as const).map((by) => <FigTable key={by} title={`By ${by === 'pol' ? 'POL' : 'line'}`} period={[TITLE[v], ...period]} rows={groupBy(f.closed, by)} id={(g) => g.key} to={(g) => link(v, { by, key: g.key })} empty="No booking was closed in this period." cols={[{ head: BY[by].head, v: (g) => g.name }, ...base, { head: 'Freight USD', num: true, strong: true, v: (g) => (g.n ? two(g.usd) : null), fmt: usN, show: missing((g) => usN(g.usd)) }, per('usd'), per('local')]} />)}</div>
    <Counted rows={f.counted} period={period} what="freight" />
  </>
}
function TaxRate({ fy, d, again }: { fy: number; d: CompanyFigures; again: () => void }) {
  const t = d.tax[String(fy)], [v, setV] = useState(t ? String(t.rate) : ''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const n = Number(v.trim().replace(/%$/, ''))
    if (!v.trim() || !Number.isFinite(n) || n < 0 || n > 60) return setErr('Type a percentage between 0 and 60.')
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('profit_tax_rate_set', { p_fy: fy, p_rate: n })
    setBusy(false)
    if (error) return setErr(error.message)
    toastOk(`Tax rate for ${fyName(fy)} saved: ${n}%`); again()
  }
  return <Card><form onSubmit={(e) => void save(e)} className="p-5" data-testid="tax-rate">
    <label className="oex-lab" htmlFor={`tax-${fy}`}>Income tax rate for {fyName(fy)}, in %</label>
    <div className="flex flex-wrap items-center gap-2"><input id={`tax-${fy}`} className="oex-box" style={{ width: 120 }} inputMode="decimal" value={v} aria-invalid={!!err} onChange={(e) => { setV(e.target.value); setErr('') }} /><button type="submit" className="ops-btn ops-btn-primary" disabled={busy || (!!t && Number(v) === t.rate)}>{busy ? 'Saving' : 'Save'}</button></div>
    {err && <p role="alert" className="oex-err">{err}</p>}
    <p className="oex-mut mt-2 text-[12.5px]">{t ? `Set by ${t.by ?? 'an Admin'} on ${dayWord(t.at.slice(0, 10))}.` : 'Not set yet. Ask the accountant for the full rate, with surcharge and cess.'} An estimate: the final tax comes from the accountant.</p>
  </form></Card>
}
