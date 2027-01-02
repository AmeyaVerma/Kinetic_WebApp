import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { markGlance } from '../../lib/backState'
import { ArrowLeft } from 'lucide-react'
import { BackLink } from '../ui/BackLink'
import { supabase } from '../../lib/supabaseClient'
import { shortDay } from '../../lib/bookingGlance'
import { klKind, mblWords } from '../../lib/klGlance'
import { readKlBoxes } from '../../lib/klBoxesRead'
import { boxSteps, type KlBoxRow } from '../../lib/klBoxes'
import { KlVoyage } from '../kinetic/KlBookingTop'
import { hblWords } from '../kinetic/KlPapersCard'
import { KlReleaseGate } from '../kinetic/KlReleaseGate'
import { useKlGlance } from '../kinetic/useKlGlance'
import { Card, OpsPage } from '../ops/ui'
import { Pill } from '../ops/UrgentList'
import { fmtDay, inr, plural } from '../ops/format'
import { Bk } from '../rks-booking/ui'
import { DocPdf, type DocToOpen } from './DocPdf'
import { InvoiceMatch } from './InvoiceMatch'
import { CompareTwo, InvoicesBoth } from './InvoicesBoth'
import { Fact, Facts, LocalProfit } from './MdbParts'
import { useBookingInvoices } from './useBookingInvoices'
import { MdNote, MdWait } from './MdRow'
import { TimelineCard } from '../timeline/TimelineCard'
import { KlNvRatesCard } from '../kinetic/KlNvRatesCard'
import { QuickMissing } from '../quick/QuickParts'
import { useDataStore } from '../../store/useDataStore'
import { portShown } from '../../lib/portDisplay'
import { teuOfType } from '../reports/ops/teu'

/**
 * Booking at a glance for an NVOCC booking on the MD view (C3, SQL 3682, 3683): where it is, its papers, the containers, the money and the margin on one screen, for reading.
 * One thing can be done here: the release of the House BL or the DO before payment, with a reason, by the same card and the same rule as on the booking (KlReleaseGate, SQL 3521);
 * a missing paper is never offered. January change 8: the shipment first, then the rates card, then the sales and purchase invoices side by side; any two open against one another.
 * Admins only: the money comes from a function that refuses anybody else.
 */
interface Bill { id: string; no: string; kind: string; type: string | null; currency: string; owed: number; late: number; /** a proforma with no approval (SQL 4032): not owed yet */ hold?: string | null }
interface Money {
  ref: string; customer: string | null; pol: string | null; pod: string | null; final: string | null; vessel: string | null; size: string | null; qty: number; /** as booked, per type: 1 × 20GP + 1 × 40HC (SQL 3761) */ boxes?: string | null
  bills: Bill[]; buys: { id: string; no: string | null; vendor: string | null; currency: string; total: number | null }[]
  sell: { currency: string; amount: number }[]; slot: { type: string; boxes: number; rate: number; currency: string; partner: string | null }[]
}
interface Profit { income: number | null; cost: number | null; profit: number | null; missing: string[] | null }
const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const cash = (cur: string, n: number) => (cur === 'INR' ? inr(n) : `${cur} ${num(n)}`)
const none = (t = 'Not yet') => <span className="text-text-muted">{t}</span>

/** Where a container is: the last date it has. */
export function whereIs(b: KlBoxRow): string {
  if (b.back) return `Empty back${b.back_on ? ` ${fmtDay(b.back_on)}` : ''}`
  const last = boxSteps(b.direction, b.legs).filter((s) => b.d[s.key]).at(-1)
  return last ? `${last.label} ${fmtDay(b.d[last.key])}` : 'Not moved yet'
}

/** The address may hold the booking's number instead of its id. */
export function KlBookingGlance({ of }: { of: string }) {
  const known = /^[0-9a-f-]{36}$/i.test(of), [id, setId] = useState<string | null | undefined>(known ? of : undefined)
  useEffect(() => {
    if (known) { setId(of); return }
    let on = true
    void Promise.resolve(supabase.from('bookings').select('id').eq('booking_ref', of).maybeSingle()).then(({ data }) => { if (on) setId((data as { id: string } | null)?.id ?? null) }, () => { if (on) setId(null) })
    return () => { on = false }
  }, [of, known])
  if (id) return <Glance key={id} id={id} />
  return <OpsPage title="Booking"><Card>{id === undefined ? <MdWait /> : <MdNote bad>This booking was not found.</MdNote>}</Card></OpsPage>
}

function Glance({ id }: { id: string }) {
  const nav = useNavigate()
  const [again, setAgain] = useState(0)
  const [m, setM] = useState<Money | null | undefined>(undefined), [profit, setProfit] = useState<Profit | null>(null)
  const [boxes, setBoxes] = useState<KlBoxRow[] | null | undefined>(undefined)
  const [doc, setDoc] = useState<DocToOpen | null>(null)
  const g = useKlGlance(id, true, String(again)), invoices = useBookingInvoices({ booking: id, again }), more = useMore(id)
  const [ticked, setTicked] = useState<string[]>([]), [sp] = useSearchParams(), pair = sp.get('compare')?.split(',') ?? null
  // the rates card is the booking page's own, so it takes the booking as that page has it
  const own = useDataStore((s) => s.bookings.find((b) => b.dbId === id)), fetchOne = useDataStore((s) => s.refreshBooking)
  useEffect(() => { void fetchOne(id) }, [id, fetchOne])
  useEffect(() => {
    let on = true
    void Promise.resolve(supabase.rpc('kl_booking_glance_md', { p_booking: id })).then(({ data, error }) => { if (on) setM(error ? null : (data as Money | null)) }, () => { if (on) setM(null) })
    // the money package's own sum; without it, or with a cost still missing, the page says so and shows no figure
    void Promise.resolve(supabase.rpc('kl_booking_profit', { p_booking: id })).then(({ data, error }) => { if (on) setProfit(error ? null : ((data as Profit[] | null)?.[0] ?? null)) }, () => undefined)
    void readKlBoxes(id).then((r) => { if (on) setBoxes(r.rows?.filter((x) => x.no) ?? null) }, () => { if (on) setBoxes(null) })
    return () => { on = false }
  }, [id, again])
  const changed = useCallback(() => setAgain((n) => n + 1), [])
  useEffect(() => markGlance(), [sp]) // its own page for Back, beside the full booking at the same address
  const actions = <div className="flex flex-wrap gap-2">
    <BackLink to="/nvocc" className="ops-btn no-underline" data-testid="glance-back"><ArrowLeft size={15} aria-hidden="true" />Bookings</BackLink>
    <Link className="ops-btn no-underline" to={`/nvocc/${id}?full=1`} data-testid="open-full">Open full booking</Link>
  </div>
  if (!m || !g) return (
    <OpsPage title={m?.ref ?? 'Booking'} actions={actions}><Card>{m === undefined || (m && g === undefined) ? <MdWait /> : <MdNote bad>The booking was not found, or could not be read just now. Reload to try again.</MdNote>}</Card></OpsPage>
  )
  const list = boxes ?? [], over = list.filter((b) => !b.back && (b.over ?? 0) > 0), left = list.filter((b) => !b.back), due = left.map((b) => b.last_day).filter((d): d is string => !!d).sort()[0]
  const owed = [...m.bills.filter((b) => !b.hold).reduce((a, b) => a.set(b.currency, (a.get(b.currency) ?? 0) + b.owed), new Map<string, number>())].filter(([, v]) => v > 0)
  const count = boxCount(m), who = m.customer || 'Customer not set', held = new Map(m.bills.map((b) => [b.id, b]))
  if (pair) return <OpsPage title="Compare two invoices" sub={`${m.ref} · ${who}`} actions={<button type="button" className="ops-btn" onClick={() => { if ((window.history.state as { idx?: number } | null)?.idx) nav(-1); else nav(`/nvocc/${id}`) }}><ArrowLeft size={15} aria-hidden="true" />Back to {m.ref}</button>}>
    <CompareTwo got={invoices} ids={pair} boxes={count.n} of={`${m.ref}, ${who}`} onOpen={setDoc} /><DocPdf doc={doc} onClose={() => setDoc(null)} />
  </OpsPage>
  const state = (x: string) => { const i = held.get(x); return !i ? null : i.hold && i.owed > 0 ? <Pill tone="muted">{i.hold}</Pill> : i.owed > 0 ? <Pill tone={i.late ? 'danger' : 'warn'}>{cash(i.currency, i.owed)} {i.late ? `· ${plural(i.late, 'day')} late` : 'to pay'}</Pill> : <Pill tone="ok">Paid</Pill> }
  const tick = (x: string) => setTicked((l) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x].slice(-2)))
  const terms = g.terms ? `${g.terms}, ${g.agent_collects ? 'the agent collects' : 'we collect'}` : null
  return (
    <OpsPage title={m.ref} sub={[m.customer || 'Customer not set', `${m.pol || 'POL'} → ${m.final || m.pod || 'POD'}`, m.vessel, boxCount(m).words].filter(Boolean).join(' · ')} actions={actions}>
      <Bk><div className="bk-card bkt !pt-2" data-testid="glance-voyage"><p className="text-[13px] font-semibold text-text">{g.status}{`, ${klKind(g)}`}</p><KlVoyage b={{ dbId: id, cancelled: g.cancelled }} g={g} onHold={g.held} /></div></Bk>
      <QuickMissing id={id} seen={again} />
      <div className="mt-4 grid gap-4" data-testid="kl-booking-glance">
        <Card title="Shipment"><Facts testId="glance-shipment">
          <Fact k="Line">{g.line}</Fact>
          <Fact k="Shipper">{more?.shipper}</Fact>
          <Fact k="Consignee">{more?.consignee}</Fact>
          <Fact k="Containers" sub={list.length || g.qty ? `${g.empties.back} of ${list.length || g.qty} empty back` : undefined}>{count.words && `${count.words} · ${plural(count.teu, 'TEU')}`}</Fact>
          <Fact k="POL">{m.pol && portShown(m.pol)}</Fact>
          <Fact k="POD" sub={m.final && m.final !== m.pod ? `Final: ${m.final}` : undefined}>{m.pod && portShown(m.pod)}</Fact>
          <Fact k="Vessel">{m.vessel}</Fact>
          <Fact k="Agent">{more?.agents}</Fact>
          <Fact k="House BL">{g.hbl.length ? hblWords(g).map((h) => <span key={h.no} className="block">{h.no}<small>{h.is}</small></span>) : none('Not made in the ERP')}</Fact>
          <Fact k="Line's MBL">{mblWords(g) ?? none()}</Fact>
          <Fact k="ETD">{g.etd && fmtDay(g.etd)}</Fact>
          <Fact k={g.arrival ? 'ATA' : 'ETA'}>{(g.arrival ?? g.eta) && fmtDay(g.arrival ?? g.eta)}</Fact>
          <Fact k="Freight terms">{terms ?? <Pill tone="danger">Not set</Pill>}</Fact>
          {g.import && <Fact k="Line's DO">{g.line_do?.on ? `Received ${fmtDay(g.line_do.on)}` : g.line_do?.none ? 'Not needed' : none()}</Fact>}
          {g.import && <Fact k="Our DO" sub={g.do ? `Issued ${fmtDay(g.do.on)}${g.do.till ? `, valid till ${fmtDay(g.do.till)}` : ''}` : undefined}>{g.do ? g.do.no : g.do_marked ? `Released ${fmtDay(g.do_marked)}` : none('Not issued')}</Fact>}
          {due && <Fact k="Last free day"><Pill tone={due < g.today ? 'danger' : 'muted'}>{fmtDay(due)}</Pill></Fact>}
          <Fact k="Detention">{over.length ? <Pill tone="danger">{plural(over.reduce((a, b) => a + (b.over ?? 0), 0), 'day')} on {plural(over.length, 'container')}</Pill> : list.length ? 'None' : none('No container yet')}</Fact>
        </Facts></Card>
        {own && <Bk><KlNvRatesCard key={`${id}${again}`} booking={own} locked={g.closed || g.cancelled} onMore={() => nav(`/nvocc/${id}?full=1&tab=rates`)} /></Bk>}
        <LocalProfit id={id} teu={count.teu} again={again}><div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-[13.5px] max-md:px-4" data-testid="kl-profit"><span className="text-text">Profit of the whole booking, every cost in</span><Margin p={profit} /></div></LocalProfit>
        <InvoicesBoth got={invoices} customer={m.customer} head={m.bills.length ? <>Outstanding <b className={`tabular-nums ${owed.length ? 'text-danger' : 'text-text'}`}>{owed.length ? owed.map(([c, v]) => cash(c, v)).join(' + ') : inr(0)}</b></> : undefined} state={state} ticked={ticked} onTick={tick} onCompare={() => nav(`/nvocc/${id}?compare=${ticked.join(',')}`)} onOpen={setDoc} />
        <InvoiceMatch got={invoices} noFreight={!!g.agent_collects} />
        <Card title="Containers">{boxes === undefined ? <MdWait /> : boxes === null ? <MdNote bad>The containers could not be read just now.</MdNote> : !list.length ? <MdNote>{g.qty ? `${plural(g.qty, 'container')} booked, no numbers yet.` : 'No containers yet.'}</MdNote> : <>
          <div className="mdb-boxes">{list.slice(0, 20).map((b) => <div key={b.no}><b className="font-semibold tabular-nums">{b.no}</b>{b.size && ` ${b.size}`}<span>{whereIs(b)}</span></div>)}</div>
          {list.length > 20 && <p className="cf-foot">And {list.length - 20} more, on the full booking.</p>}</>}</Card>
        <TimelineCard booking={id} again={again} />
      </div>
      <div className="mt-4"><KlReleaseGate key={again} bookingId={id} bookingRef={m.ref} onChanged={changed} /></div>
      {g.passes[0] && <p className="mt-2 text-[12px] text-text-muted">Last pass: {g.passes[0].what} by {g.passes[0].by}, {shortDay(g.passes[0].on, g.today)}</p>}
      <DocPdf doc={doc} onClose={() => setDoc(null)} />
    </OpsPage>
  )
}

/** "1 × 20GP + 1 × 40HC" as booked: how many, the TEUs, and the words the ERP writes, 1x20'GP + 1x40'HC. */
export function boxCount(m: Pick<Money, 'boxes' | 'qty' | 'size'>): { n: number; teu: number; words: string } {
  const l = (m.boxes ? m.boxes.split('+') : m.qty ? [`${m.qty} × ${m.size ?? ''}`] : []).map((x) => /^\s*(\d+)\s*×\s*(.*?)\s*$/.exec(x)).filter((x): x is RegExpExecArray => !!x).map((x) => ({ n: Number(x[1]), t: x[2] }))
  return { n: l.reduce((a, x) => a + x.n, 0), teu: l.reduce((a, x) => a + x.n * teuOfType(x.t), 0), words: l.map((x) => `${x.n}x${x.t ? x.t.replace(/^(\d{2})\D?(?=\D|$)/, (s, f) => (s.length > 2 && !/[A-Z]/i.test(s[2]) ? `${f}'` : `${f}'${s.slice(2)}`)) : 'containers'}`).join(' + ') }
}

interface More { shipper: string | null; consignee: string | null; agents: string | null }
/** The parties and our agents, from the booking itself. */
function useMore(id: string): More | null {
  const [c, setC] = useState<More | null>(null)
  useEffect(() => {
    let on = true
    void (async () => {
      const { data } = await supabase.from('bookings').select('shipper, consignee, origin_agent_id, destination_agent_id, pod_agent_id').eq('id', id).maybeSingle()
      const b = data as { shipper: string | null; consignee: string | null; origin_agent_id: string | null; destination_agent_id: string | null; pod_agent_id: string | null } | null
      if (!b) return
      const ids = [...new Set([b.origin_agent_id, b.destination_agent_id, b.pod_agent_id].filter((x): x is string => !!x && /^[0-9a-f-]{36}$/i.test(x)))]
      const { data: a } = ids.length ? await supabase.from('agents').select('name').in('id', ids) : { data: null }
      if (on) setC({ shipper: b.shipper, consignee: b.consignee, agents: ((a as { name: string }[] | null) ?? []).map((x) => x.name).join(', ') || null })
    })().catch(() => undefined)
    return () => { on = false }
  }, [id])
  return c
}

/** A figure only when every cost is in; otherwise what is missing, in words. */
function Margin({ p }: { p: Profit | null }): ReactNode {
  if (!p || p.profit === null || p.profit === undefined) return <span className="text-right"><Pill tone="warn">{p?.missing?.[0] === 'Booking not closed' ? 'Counted when closed' : 'Not complete'}</Pill>{p?.missing?.filter((m) => m !== 'Booking not closed').length ? <span className="mt-1 block text-[12px] text-text-muted">{`Missing: ${p.missing.filter((m) => m !== 'Booking not closed').join(', ')}`}</span> : null}</span>
  return <b className={`font-semibold tabular-nums ${p.profit < 0 ? 'text-danger' : ''}`}>{inr(p.profit)}</b>
}
