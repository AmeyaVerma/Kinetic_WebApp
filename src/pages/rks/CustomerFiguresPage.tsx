import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { dayWord, inR, linkNames, perTeu, readFrom, rs, rsShort, us, ymWords, partsOf, type CompanyFigures, type FBooking, type Span } from '../../lib/companyFigures'
import { ckey, closedPer, creditOf, customersIn, daysWord, droppingOf, lostIn, monthsOf, names, pct, windowOf, type CreditRow, type CustomerData, type CustomerRow, type Incentive, type LostRow, type OwedDoc } from '../../lib/customerFigures'
import { custKey, dayOf, latestFirst, laneOf, teuRates, type RateRow, type RatesBoard } from '../../lib/ratesBoard'
import { loadEnquiry, lossLabel, type Enquiry as EnquiryRow } from '../../lib/enquiries'
import { useSimpleView } from '../../lib/simpleView'
import { profitTone } from '../../lib/profitTone'
import { EnquiryModal } from '../../components/enquiries/EnquiryModal'
import { teuOfType } from '../../components/reports/ops/teu'
import { FigCard, SpanPicker, spanLine } from '../../components/figures/FigCard'
import { FigTable, type Col } from '../../components/figures/FigTable'
import { useCompanyFigures, useSpan } from '../../components/figures/useFigures'
import { Card, OpsPage } from '../../components/ops/ui'
import { plural, todayIso } from '../../components/ops/format'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { TextInput } from '../../components/ui/Field'
import { InHero } from '../../components/ui/heroSlot'
import { toastError, toastOk } from '../../components/ui/Toast'
import { CustomersPage } from '../CustomersPage'
import { useAuthStore } from '../../store/useAuthStore'
import '../../components/figures/customers.css'

/**
 * Customers in figures (January changes 18, 19, 20, 22, 23, 32, 35 and 40), RKS and Kinetic, Admins only (SQL 4086 refuses everyone else): every customer's share, profit,
 * enquiries won, payment days, incentive and trend; one customer on one screen; credit limit and credit days; lost enquiries. Period and customer stand in the address.
 */
type View = 'main' | 'credit' | 'lost'
const PATH = '/customers'
const bkTo = (b: { id: string; nv: boolean }) => `/${b.nv ? 'nvocc' : 'freight'}/${b.id}`
const usN = (n: number) => Math.round(n).toLocaleString('en-US')
const day = (s: string | null) => (s ? dayWord(s) : '')

/** /customers: Admins of RKS and Kinetic get the figures; everyone else, and ?list=parties, the list of parties as before. */
export function CustomersRoot() {
  const admin = useIsAdminView(), [sp] = useSearchParams()
  return admin && (isRksCompany() || isKineticCompany()) && !sp.has('list') ? <Page /> : <CustomersPage />
}

const kept = new Map<string, CustomerData>()
/** Payments, incentives, enquiries, Outstanding and terms. undefined = loading, null = could not be read. */
function useCustomerData(span: Span) {
  const company = useAuthStore((s) => s.activeCompanyId), from = readFrom(span, todayIso()), key = `${company}|${from}`
  const [got, setGot] = useState<{ key: string; c: CustomerData | null } | null>(null)
  const read = useCallback(async () => {
    const { data, error } = await supabase.rpc('customer_figures', { p_from: from }), c = error ? null : (data as CustomerData)
    if (c) { kept.clear(); kept.set(key, c) }
    setGot((was) => ({ key, c: c ?? (was?.key === key ? was.c : null) }))
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void read() }, [read])
  return { c: got?.key === key ? got.c : kept.get(key), read }
}

function Page() {
  const [sp] = useSearchParams(), { span, set, query } = useSpan(), { d: got } = useCompanyFigures(span), { c, read } = useCustomerData(span)
  const d = useMemo(() => (got && c ? { ...got, bookings: linkNames(got.bookings, [...c.terms, ...c.pays.map((p) => ({ id: p.cid, name: p.party })), ...c.owed.map((o) => ({ id: o.cid, name: o.party }))]) } : got), [got, c])
  const who = sp.get('c'), at = sp.get('view'), view: View = at === 'credit' || at === 'lost' ? at : 'main', simple = useSimpleView(), link = (more: Record<string, string | null> = {}) => `${PATH}${query(more)}`
  const name = who && d && c ? [...d.bookings.map((b) => [ckey(b.cid, b.customer), b.customer]), ...c.terms.map((t) => [t.id, t.name]), ...c.pays.map((p) => [ckey(p.cid, p.party), p.party]), ...c.enquiries.map((e) => [ckey(e.cid, e.customer), e.customer])].find(([k]) => k === who)?.[1] ?? 'Customer not found' : null
  const title = who ? name ?? 'Customer' : view === 'credit' ? 'Credit limit and credit days' : view === 'lost' ? 'Lost enquiries' : 'Customers'
  const linked = !!who && /^[0-9a-f-]{36}$/.test(who)
  return <OpsPage title={title} sub={view === 'credit' && !who ? 'What each customer is allowed, against what they do' : view === 'lost' && !who ? 'Which enquiries we lost, at what rate and why' : spanLine(span)}>
    <InHero><div className="flex flex-wrap items-center gap-3">
      {(who || view !== 'main') && <Back key={`${view}|${who}`} to={link()} />}{(who || view !== 'credit') && <SpanPicker span={span} onPick={set} />}
      {who && <span className="flex flex-wrap gap-2"><Link className="ops-btn no-underline" to={`/profit${query({ view: 'bookings', by: 'customer', key: who })}`}>Open bookings</Link>{linked && <Link className="ops-btn no-underline" to={`/customers/${who}`}>Details and papers</Link>}
        <Link className="ops-btn ops-btn-primary no-underline" to={`/rates?view=quote&customer=${encodeURIComponent(who)}`} data-testid="quote-this">Quote this customer</Link></span>}
      {!who && view === 'main' && <span className="flex flex-wrap gap-2"><Link className="ops-btn no-underline" to={link({ view: 'credit' })} data-testid="open-credit">Credit limit and days</Link><Link className="ops-btn no-underline" to={link({ view: 'lost' })} data-testid="open-lost">Lost enquiries</Link><Link className="ops-btn no-underline" to="/customers?list=parties" data-testid="open-parties">All parties</Link></span>}
      {!who && view === 'lost' && !simple && <Link className="ops-btn no-underline" to="/enquiries" data-testid="all-enquiries">All enquiries</Link>}
    </div></InHero>
    {d === null || c === null ? <p className="ops-err" role="alert">The figures could not be read just now. Reload to try again.</p>
      : !d || !c ? <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
        : <div className="space-y-4" data-testid={`customers-view-${who ? 'one' : view}`}>{who ? <Scorecard who={who} name={name!} d={d} c={c} span={span} /> : view === 'credit' ? <Credit c={c} link={link} again={read} /> : view === 'lost' ? <Lost c={c} span={span} link={link} again={read} /> : <Main d={d} c={c} span={span} link={link} />}</div>}
  </OpsPage>
}
function Back({ to }: { to: string }) {
  const go = useNavigate(), [from] = useState(() => ([[PATH, 'Customers'], ['/home', 'Home'], ['/profit', 'Profit'], ['/company', 'Company report']] as const).find(([p]) => stepsBackTo(p) === 1))
  return <Link to={to} className="ops-btn no-underline" data-testid="customers-back" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button || !from) return; e.preventDefault(); go(-1) }}><ArrowLeft size={15} aria-hidden="true" /> Back to {from?.[1] ?? 'Customers'}</Link>
}

type Link1 = (more?: Record<string, string | null>) => string
const Share = ({ v }: { v: number | null }) => (v === null ? <span className="oex-mut">—</span> : <span className="cs-share"><i aria-hidden="true">{v > 0 && <b style={{ width: `${Math.max(3, Math.min(100, v * 100))}%` }} />}</i><span>{pct(v)}</span></span>)
const TONE: Record<string, string> = { Rising: 'ok', Steady: 'ok', New: 'new', Dropping: 'bad', Quiet: '', 'Over limit': 'bad', 'Pays late': 'warn', 'In order': 'ok', 'Not set': '' }
const Pill = ({ t, title }: { t: string; title?: string }) => <span className={`cs-pill ${TONE[t] ?? ''}`} title={title}>{t}</span>
const incWords = (r: CustomerRow) => (r.inc === null && !r.incInr ? '' : [r.inc !== null ? `${us(r.inc)}${r.incPaid >= r.inc ? ' paid' : r.incPaid > 0 ? `, ${us(r.incPaid)} paid` : ' payable'}` : '', r.incInr ? rs(r.incInr) : ''].filter(Boolean).join(' + '))

function Main({ d, c, span, link }: { d: CompanyFigures; c: CustomerData; span: Span; link: Link1 }) {
  const rows = useMemo(() => customersIn(d, c, span), [d, c, span]), drop = droppingOf(rows), w = windowOf(span), period = [spanLine(span)], of = (r: CustomerRow) => r.name || 'Customer not set'
  const trendTitle = (r: CustomerRow) => `${w.nowWord}: ${r.now} TEUs. ${w.word[0].toUpperCase()}${w.word.slice(1)}: ${r.was} TEUs.`
  const cols: Col<CustomerRow>[] = [
    { head: 'Customer', v: of, wrap: true }, { head: 'TEUs', num: true, strong: true, v: (r) => r.teu },
    { head: 'Share of TEUs', num: true, sum: false, v: (r) => r.share, file: (r) => pct(r.share), show: (r) => <Share v={r.share} /> },
    { head: 'Freight profit USD', num: true, strong: true, tone: profitTone, v: (r) => (r.usd === null ? null : Math.round(r.usd)), fmt: usN, show: (r) => (r.usd !== null ? usN(r.usd) : r.noRates ? <span className="cf-miss">Rates missing</span> : <span className="oex-mut">—</span>) },
    { head: 'Share of profit', num: true, sum: false, v: (r) => r.profitShare, file: (r) => pct(r.profitShare), show: (r) => (r.profitShare === null ? <span className="oex-mut">—</span> : pct(r.profitShare)) },
    { head: 'Profit per TEU USD', num: true, sum: false, v: (r) => perTeu(r.usd ?? 0, r.usd === null ? 0 : r.closedTeu), fmt: usN }, { head: 'Local per TEU', num: true, sum: false, v: (r) => (r.localPer === null ? null : Math.round(r.localPer)), fmt: rs },
    { head: 'Enquiries won', num: true, sum: false, v: (r) => (r.asked ? r.won / r.asked : null), file: (r) => (r.asked ? `${r.won} of ${r.asked}` : ''), show: (r) => (r.asked ? `${r.won} of ${r.asked}` : <span className="oex-mut">—</span>) },
    { head: 'Incentive', num: true, v: (r) => r.inc, fmt: us, file: incWords, show: (r) => incWords(r) || <span className="oex-mut">—</span> },
    { head: 'Avg. payment days', num: true, sum: false, v: (r) => (r.days === null ? null : Math.round(r.days)), show: (r) => (r.days === null ? <span className="oex-mut">—</span> : <span title={`${plural(r.paysN, 'invoice')} paid in full`}>{daysWord(r.days)}</span>) },
    { head: 'Trend', v: (r) => r.trend, show: (r) => <Pill t={r.trend} title={trendTitle(r)} /> },
  ]
  return <>
    {drop.length > 0 && <p className="cs-note bad" data-testid="dropping">TEUs are dropping for {plural(drop.length, 'customer')}: {names(drop.map((r) => r.name))}.</p>}
    <FigTable title={`All ${plural(rows.length, 'customer')}`} testId="all-customers" period={period} rows={rows} id={(r) => r.key} to={(r) => (r.key === '-' ? null : link({ c: r.key }))} max={25} cols={cols} empty="No booking, payment or enquiry in this period."
      foot="Press a customer for their lanes, last rates, incentive and Outstanding. Profit counts closed bookings only. Incentive is that of bookings closed in the period. Payment days run from the proforma, or the invoice when that is earlier, to the last receipt." />
    {drop.length > 0 && <FigTable title="Customers with dropping TEUs" testId="dropping-list" period={period} rows={drop} id={(r) => r.key} to={(r) => link({ c: r.key })} empty="" note={`${w.nowWord} (${dayWord(w.now.from)} to ${dayWord(w.now.to)}) against ${w.word} (${dayWord(w.was.from)} to ${dayWord(w.was.to)}), by booking day.`}
      cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'TEUs before', num: true, v: (r) => r.was }, { head: 'TEUs now', num: true, v: (r) => r.now }, { head: 'Fewer', num: true, strong: true, tone: () => 'cf-down', v: (r) => r.was - r.now }, { head: 'Down by', num: true, sum: false, v: (r) => 1 - r.now / r.was, file: (r) => pct(1 - r.now / r.was), show: (r) => pct(1 - r.now / r.was) }]} />}
  </>
}

/* ── one customer ── */
function useRates() {
  const company = useAuthStore((s) => s.activeCompanyId), [b, setB] = useState<RatesBoard | null | undefined>(undefined)
  useEffect(() => { let live = true; setB(undefined); void Promise.resolve(supabase.rpc('rates_board')).then(({ data, error }) => { if (live) setB(error ? null : (data as RatesBoard)) }, () => { if (live) setB(null) }); return () => { live = false } }, [company])
  return b
}
interface Lane { lane: string; teu: number; n: number; last: RateRow | null; sell: number | null; per: number | null }
function lanesOf(rates: RateRow[], rows: FBooking[], usd: number | null, span: Span): Lane[] {
  const by = new Map(rows.map((b) => [b.id, b])), m = new Map<string, RateRow[]>()
  for (const r of rates) m.set(laneOf(r), [...(m.get(laneOf(r)) ?? []), r])
  return [...m].map(([lane, l]) => {
    const mine = [...new Set(l.map((r) => r.id))].map((id) => by.get(id)).filter((b): b is FBooking => !!b), last = [...l].sort(latestFirst).find((r) => teuRates(r, usd).sell !== null) ?? null, inside = mine.filter((b) => inR(b.booked, span))
    return { lane, teu: inside.reduce((a, b) => a + b.teu, 0), n: inside.length, last, sell: last && teuRates(last, usd).sell, per: closedPer(mine.filter((b) => inR(b.closed, span))) }
  }).filter((x) => x.n || x.per !== null || x.sell !== null).sort((a, b) => b.teu - a.teu || a.lane.localeCompare(b.lane))
}
function Scorecard({ who, name, d, c, span }: { who: string; name: string; d: CompanyFigures; c: CustomerData; span: Span }) {
  const board = useRates(), all = useMemo(() => customersIn(d, c, span), [d, c, span]), row = all.find((r) => r.key === who), period = [name, spanLine(span)]
  const rows = d.bookings.filter((b) => ckey(b.cid, b.customer) === who), booked = rows.filter((b) => inR(b.booked, span)), closed = rows.filter((b) => inR(b.closed, span)), p = partsOf(closed), per = perTeu(p.usd, p.teu)
  const credit = creditOf(c).find((x) => x.key === who), owed = c.owed.filter((o) => ckey(o.cid, o.party) === who), inc = c.incentives.filter((i) => ckey(i.cid, i.customer) === who), m = monthsOf(rows, d.today), w = windowOf(span)
  const gaps = rows.filter((b) => b.missing.length), due = inc.filter((i) => i.closed && !i.paid_on), paid = inc.filter((i) => i.paid_on), late = owed.filter((o) => o.due && o.late > 0), owedSum = owed.reduce((a, o) => a + o.inr, 0)
  const lanes = board ? lanesOf(board.rows.filter((r) => custKey(r) === who), rows, board.usd, span) : []
  const total = (l: Incentive[]) => [...new Set(l.map((i) => i.cur))].map((cur) => { const v = l.filter((i) => i.cur === cur).reduce((a, i) => a + i.amt, 0); return cur === 'USD' ? us(v) : rs(v) }).join(' + ')
  return <>
    <div className="cf-row cf-4" data-testid="score-cards">
      <FigCard label="TEUs" value={booked.reduce((a, b) => a + b.teu, 0)} sub={`${plural(booked.length, 'booking')}${row?.share != null ? ` · ${pct(row.share)} of the company` : ''}`} />
      <FigCard label="Freight profit, closed" value={p.n ? us(p.usd) : null} blank={closed.length ? 'Rates missing' : 'None closed yet'} tone={p.n ? profitTone(p.usd) : ''} sub={per === null ? undefined : `${us(per)} per TEU on ${p.teu} TEUs${row?.profitShare != null ? ` · ${pct(row.profitShare)} of the company` : ''}`} />
      <FigCard label="Avg. payment days" value={row?.days == null ? null : Math.round(row.days)} blank="No invoice paid yet" tone={credit?.days != null && row?.days != null ? (row.days > credit.days ? 'cf-miss' : '') : ''} sub={`${row?.paysN ? `${plural(row.paysN, 'invoice')} · ` : ''}${credit?.days != null ? `Credit days allowed ${credit.days}` : 'Credit days not set'}`} />
      <FigCard label="Outstanding" value={rsShort(credit?.owed ?? 0)} tone={credit?.over ? 'cf-down' : ''} sub={`${credit?.limit != null ? `Credit limit ${rsShort(credit.limit)}` : 'Credit limit not set'}${late.length ? ` · ${plural(late.length, 'invoice')} past due` : ''}`} />
    </div>
    <div className="cs-two">
      <Card title="TEUs by ETD month" right={row && <Pill t={row.trend} title={`${w.nowWord}: ${row.now} TEUs, ${w.word}: ${row.was}`} />}>
        {m.months.length ? <div className="cs-months" data-testid="score-months">{m.months.map((x) => <div key={x.ym}><span>{ymWords(`${x.ym}-01`)}</span><b>{x.teu}</b></div>)}</div> : <p className="cf-foot pt-3">No booking with an ETD yet.</p>}
        {m.noEtd > 0 && <p className="cf-foot">{plural(m.noEtd, 'booking')} without an ETD {m.noEtd === 1 ? 'is' : 'are'} not in these months.</p>}
      </Card>
      <Card title="Before you call"><div className="cs-calls" data-testid="before-call">
        {inc.length > 0 && <p className="cs-note ok">Incentive on {plural(inc.length, 'booking')}: {paid.length ? `${total(paid)} paid on ${paid.length}` : 'none paid yet'}{due.length ? `, ${total(due)} payable on ${due.length} closed` : ''}.</p>}
        {gaps.length > 0 && <p className="cs-note warn">{plural(gaps.length, 'booking')} {gaps.length === 1 ? 'has' : 'have'} no sell or buy yet. <Link to="/rates?view=missing" className="oex-link">Fill rates</Link></p>}
        {owedSum > 0 && !late.length && <p className="cs-note warn">{rs(owedSum)} is Outstanding on {plural(owed.length, 'invoice')}.</p>}
        {late.length > 0 && <p className="cs-note bad">{rs(late.reduce((a, o) => a + o.inr, 0))} is past due on {plural(late.length, 'invoice')}, the oldest by {plural(Math.max(...late.map((o) => o.late)), 'day')}.</p>}
        {row?.trend === 'Dropping' && <p className="cs-note bad">TEUs fell to {row.now} from {row.was} in {w.word}.</p>}
        <p className="text-[13px] text-text-muted">{row?.asked ? `Enquiries won: ${row.won} of ${row.asked}.` : 'No enquiry is recorded in this period.'}</p>
      </div></Card>
    </div>
    {board === null ? <p className="ops-err" role="alert">The lanes and rates could not be read just now. Reload to try again.</p> : board && <FigTable title="Lanes and last rates" testId="score-lanes" period={period} rows={lanes} id={(x) => x.lane} max={12} empty="No booking on any lane yet." to={(x) => (x.last ? bkTo(x.last) : null)}
      cols={[{ head: 'Lane', v: (x) => x.lane, wrap: true }, { head: 'Bookings', num: true, v: (x) => x.n }, { head: 'TEUs', num: true, v: (x) => x.teu }, { head: 'Last sell per TEU', num: true, sum: false, strong: true, v: (x) => x.sell, fmt: us },
        { head: 'Of', v: (x) => (x.last ? dayOf(x.last) : ''), file: (x) => (x.last ? day(dayOf(x.last)) : ''), show: (x) => (x.last ? day(dayOf(x.last)) : <span className="oex-mut">—</span>) }, { head: 'Freight profit per TEU', num: true, sum: false, tone: profitTone, v: (x) => (x.per === null ? null : Math.round(x.per)), fmt: us }]}
      foot="Last sell is the final sell. Profit per TEU is of bookings closed in the period." />}
    {inc.length > 0 && <FigTable title="Incentive" testId="score-incentive" period={[name]} rows={inc} id={(i) => `${i.id}${i.cur}`} to={bkTo} empty="" total={new Set(inc.map((i) => i.cur)).size === 1}
      cols={[{ head: 'Booking', v: (i) => i.ref }, { head: 'Closed', v: (i) => i.closed ?? '', file: (i) => day(i.closed) || 'Open', show: (i) => day(i.closed) || <span className="oex-mut">Open</span> }, { head: 'Incentive', num: true, strong: true, v: (i) => i.amt, fmt: inc[0].cur === 'USD' ? us : rs, show: (i) => (i.cur === 'USD' ? us(i.amt) : rs(i.amt)), file: (i) => (i.cur === 'USD' ? us(i.amt) : rs(i.amt)) },
        { head: 'Incentive paid', v: (i) => i.paid_on ?? '', file: (i) => (i.paid_on ? `${day(i.paid_on)}, ${i.how}` : 'Not yet'), show: (i) => (i.paid_on ? <span className="cf-up">{day(i.paid_on)}, {i.how?.toLowerCase()}</span> : i.closed ? <span className="cf-miss">Payable</span> : <span className="oex-mut">After closing</span>) }]}
      foot="The mark is set on the booking's Rates card, once the booking is closed." />}
    {owed.length > 0 && <FigTable title="Outstanding" testId="score-owed" period={[name, `As on ${dayWord(c.today)}`]} rows={owed} id={(o) => o.id} empty="" to={(o) => (o.ff ? `/freight/${o.ff}?tab=invoicing` : o.nv ? `/nvocc/${o.nv}?tab=invoicing` : null)} cols={owedCols} />}
  </>
}
const owedCols: Col<OwedDoc>[] = [{ head: 'Invoice', v: (o) => o.no }, { head: 'Type', v: (o) => (o.z ? 'Zoho invoice' : o.kind) }, { head: 'Date', v: (o) => o.d, file: (o) => day(o.d), show: (o) => day(o.d) }, { head: 'Due', v: (o) => o.due ?? '', file: (o) => day(o.due), show: (o) => day(o.due) || <span className="oex-mut">Not set</span> },
  { head: 'Days late', num: true, sum: false, v: (o) => (o.due && o.late) || null, tone: () => 'cf-miss' }, { head: 'Outstanding', num: true, strong: true, v: (o) => o.inr, fmt: rs }]

/* ── credit limit and credit days ── */
type Typed = Record<string, { limit: string; days: string }>
const clean = (s: string) => s.replace(/[,\s₹]/g, '')
function Credit({ c, link, again }: { c: CustomerData; link: Link1; again: () => Promise<void> }) {
  const rows = useMemo(() => creditOf(c), [c]), [typed, setTyped] = useState<Typed | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const over = rows.filter((r) => r.over), late = rows.filter((r) => r.late), fine = rows.filter((r) => r.standing === 'In order'), none = rows.filter((r) => r.standing === 'Not set')
  const was = (r: CreditRow) => ({ limit: r.limit === null ? '' : String(r.limit), days: r.days === null ? '' : String(r.days) })
  const put = (r: CreditRow, k: 'limit' | 'days', v: string) => { setErr(''); setTyped((t) => ({ ...t, [r.key]: { ...(t?.[r.key] ?? was(r)), [k]: v } })) }
  const save = async () => {
    const list = rows.filter((r) => r.cid && typed?.[r.key] && (clean(typed[r.key].limit) !== was(r).limit || clean(typed[r.key].days) !== was(r).days)).map((r) => ({ r, limit: clean(typed![r.key].limit), days: clean(typed![r.key].days) }))
    const bad = list.find((x) => (x.limit && !/^\d+(\.\d+)?$/.test(x.limit)) || (x.days && (!/^\d+$/.test(x.days) || Number(x.days) > 365)))
    if (bad) { setErr(`${bad.r.name}: type the limit in rupees and the days as a whole number up to 365.`); return }
    if (!list.length) { setTyped(null); return }
    setBusy(true)
    const { error } = await supabase.rpc('customer_terms_save', { p_rows: list.map((x) => ({ party: x.r.cid, limit: x.limit, days: x.days })) })
    setBusy(false)
    if (error) { toastError(error.message); return }
    toastOk(`Saved for ${plural(list.length, 'customer')}.`); setTyped(null); await again()
  }
  const box = (r: CreditRow, k: 'limit' | 'days', word: string) => <TextInput className={`oex-box cs-box ${k}`} inputMode="decimal" aria-label={`${word}, ${r.name}`} value={typed?.[r.key]?.[k] ?? was(r)[k]} placeholder="Not set" onChange={(e) => put(r, k, e.target.value)} />
  return <>
    <div className="cf-row cf-3" data-testid="credit-cards">
      <FigCard label="Over credit limit" value={over.length} tone={over.length ? 'cf-down' : ''} sub={over.length ? names(over.map((r) => r.name)) : 'Nobody'} />
      <FigCard label="Paying after credit days" value={late.length} tone={late.length ? 'cf-miss' : ''} sub={late.length ? names(late.map((r) => r.name)) : 'Nobody'} />
      <FigCard label="In order" value={fine.length} tone={fine.length ? 'cf-up' : ''} sub={none.length ? `${plural(none.length, 'customer')} without a limit or days` : `of ${rows.length}`} />
    </div>
    <div className="flex flex-wrap items-center justify-end gap-2">{err && <p className="ops-err mr-auto" role="alert">{err}</p>}
      {typed ? <><button type="button" className="ops-btn" disabled={busy} onClick={() => { setTyped(null); setErr('') }}>Cancel</button><button type="button" className="ops-btn ops-btn-primary" disabled={busy} onClick={() => void save()} data-testid="credit-save">{busy ? 'Saving…' : 'Save'}</button></>
        : <button type="button" className="ops-btn ops-btn-primary" onClick={() => setTyped({})} data-testid="credit-edit">Set limits and days</button>}</div>
    <FigTable title="Credit limit and credit days" testId="credit-table" period={[`As on ${dayWord(c.today)}`]} rows={rows} id={(r) => r.key} to={typed ? undefined : (r) => link({ c: r.key })} max={typed ? 9999 : 25} empty="No customer has a booking or an unpaid invoice yet."
      cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Outstanding', num: true, strong: true, v: (r) => r.owed, fmt: rs },
        { head: 'Credit limit', num: true, sum: false, v: (r) => r.limit, fmt: rs, ...(typed ? { show: (r: CreditRow) => (r.cid ? box(r, 'limit', 'Credit limit in rupees') : <span className="oex-mut">Not in the master</span>) } : {}) },
        { head: 'Used', num: true, sum: false, v: (r) => r.used, file: (r) => (r.used === null ? '' : pct(r.used)), show: (r) => (r.used === null ? <span className="oex-mut">—</span> : <span className={r.over ? 'cf-down' : ''}>{pct(r.used)}</span>) },
        { head: 'Credit days', num: true, sum: false, v: (r) => r.days, ...(typed ? { show: (r: CreditRow) => (r.cid ? box(r, 'days', 'Credit days') : null) } : {}) },
        { head: 'Avg. payment days', num: true, sum: false, v: (r) => (r.avg === null ? null : Math.round(r.avg)), show: (r) => (r.avg === null ? <span className="oex-mut">—</span> : <span className={r.late ? 'cf-miss' : ''} title={`${plural(r.paysN, 'invoice')} paid in the last 12 months`}>{Math.round(r.avg)}</span>) },
        { head: 'Standing', v: (r) => r.standing, file: (r) => (r.over && r.late ? 'Over limit, pays late' : r.standing), show: (r) => <span className="inline-flex gap-1.5">{r.over && r.late ? <><Pill t="Over limit" /><Pill t="Pays late" /></> : <Pill t={r.standing} title={r.by ? `Limit typed by ${r.by}` : undefined} />}</span> }]}
      foot="A limit marks a customer and stops nothing. Credit days also set the due date of new invoices. Payment days are the average of the last 12 months." />
  </>
}

/* ── lost enquiries ── */
const lostName = (k: string) => lossLabel(k) || 'No reason'
const inCur = (n: number, cur: string) => (cur === 'INR' ? rs(n) : cur === 'USD' ? us(n) : `${cur} ${n.toLocaleString('en-US')}`)
function Lost({ c, span, link, again }: { c: CustomerData; span: Span; link: Link1; again: () => Promise<void> }) {
  const f = useMemo(() => lostIn(c, span, teuOfType), [c, span]), [sp, setSp] = useSearchParams(), go = useNavigate(), id = sp.get('open'), [row, setRow] = useState<EnquiryRow | null>(null), [inside] = useState(() => !id)
  useEffect(() => { let live = true; setRow(null); if (id) void loadEnquiry(id).then((e) => { if (live) { if (e) setRow(e); else toastError('That enquiry does not exist any more.') } }, () => { if (live) toastError('The enquiry could not be read. Try again.') }); return () => { live = false } }, [id])
  const shut = () => { setRow(null); if (inside) go(-1); else setSp((p) => { const n = new URLSearchParams(p); n.delete('open'); return n }, { replace: true }) }
  const cols: Col<LostRow>[] = [
    { head: 'Customer', v: (r) => r.e.customer, wrap: true }, { head: 'Lane', v: (r) => r.lane, wrap: true }, { head: 'Date', v: (r) => r.e.d, file: (r) => day(r.e.d), show: (r) => day(r.e.d) }, { head: 'TEUs', num: true, v: (r) => r.teu || null },
    { head: 'Our sell', num: true, sum: false, v: (r) => r.sell, file: (r) => (r.sells.length ? r.sells.join(', ') : r.sell === null ? '' : inCur(r.sell, r.e.cur)), show: (r) => (r.sells.length ? <>{r.sells.map((s) => <div key={s}>{s}</div>)}</> : r.sell === null ? <span className="oex-mut">—</span> : inCur(r.sell, r.e.cur)) },
    { head: 'Lost to', num: true, sum: false, strong: true, v: (r) => r.lostTo, file: (r) => (r.lostTo === null ? '' : inCur(r.lostTo, r.e.cur)), show: (r) => (r.lostTo === null ? <span className="oex-mut">—</span> : <span className="cf-down">{inCur(r.lostTo, r.e.cur)}</span>) },
    { head: 'Reason', v: (r) => lostName(r.e.reason ?? ''), file: (r) => [lostName(r.e.reason ?? ''), r.e.note].filter(Boolean).join(': '), show: (r) => <span className={`cs-pill ${r.e.reason === 'rate' ? 'bad' : 'warn'}`} title={r.e.note ?? undefined}>{lostName(r.e.reason ?? '')}</span> },
    { head: 'Agent', v: (r) => r.e.agent ?? '', wrap: true },
  ]
  return <>
    <div className="cf-row cs-lost" data-testid="lost-cards">
      <Card title="Why we lost"><div className="cs-why" data-testid="why-lost">{f.why.length ? f.why.map((w) => <div key={w.reason}><span>{lostName(w.reason)}</span><b>{w.n}</b><i>{pct(w.share)}</i></div>) : <p className="text-[13px] text-text-muted">No enquiry lost in this period.</p>}</div></Card>
      <FigCard label="Enquiry conversion" value={f.decided ? pct(f.won / f.decided) : null} blank="None decided yet" sub={f.decided ? `${f.won} won of ${f.decided}${f.open ? ` · ${f.open} still open` : ''}` : f.open ? `${f.open} still open` : undefined} />
      <FigCard label="Lost on rate by" value={f.gap === null ? null : us(Math.round(f.gap))} blank="None lost on rate" tone="cf-down" sub={f.gapN ? `Average gap per TEU, ${plural(f.gapN, 'enquiry', 'enquiries')}` : undefined} />
      <FigCard label="TEUs lost" value={f.teu} sub={f.unsized ? `${plural(f.unsized, 'enquiry', 'enquiries')} without a container type` : plural(f.lost.length, 'enquiry', 'enquiries')} />
    </div>
    <FigTable title="Lost enquiries" testId="lost-table" period={[spanLine(span)]} rows={f.lost} id={(r) => r.e.id} to={(r) => link({ view: 'lost', open: r.e.id })} max={25} cols={cols} empty={c.enquiries.length ? 'No enquiry was lost in this period.' : 'No enquiry is recorded yet. This page fills as staff record each enquiry and its result under Enquiries.'}
      foot="By the day of the enquiry. Our sell and Lost to are per container; the average gap is per TEU, for enquiries quoted in USD." />
    <EnquiryModal open={!!row} enquiry={row} onClose={shut} onSaved={() => { shut(); void again() }} />
  </>
}
