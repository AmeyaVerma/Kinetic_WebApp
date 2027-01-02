import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { markGlance } from '../../lib/backState'
import { ArrowLeft } from 'lucide-react'
import { BackLink } from '../ui/BackLink'
import { supabase } from '../../lib/supabaseClient'
import { daysBetween, STAGE_WORD, type Ship } from '../../lib/companyReport'
import { glanceOf, mixOfShip } from '../../lib/mdHome'
import { TimelineCard } from '../timeline/TimelineCard'
import { AgentRatesSection } from '../ff/AgentRatesSection'
import { InHero } from '../ui/heroSlot'
import { Card, OpsPage } from '../ops/ui'
import { Pill } from '../ops/UrgentList'
import { useIsAdmin } from '../finance/shared'
import { canReleaseDo } from '../../lib/doRelease'
import { useCompanyReport } from '../ops/useCompanyReport'
import { loadBookings, loadFreeDays, type FreeRow, type OpsBooking } from '../ops/data'
import { fmtDay, inr, plural } from '../ops/format'
import { retiredMark } from '../../lib/holdReasons'
import { DocPdf, type DocToOpen } from './DocPdf'
import { MdNote, MdWait } from './MdRow'
import { InvoiceMatch } from './InvoiceMatch'
import { CompareTwo, InvoicesBoth } from './InvoicesBoth'
import { Fact, Facts, LocalProfit } from './MdbParts'
import { useBookingInvoices } from './useBookingInvoices'
import { QuickMissing } from '../quick/QuickParts'
import { ReleaseDo } from './ReleaseDo'
import { Bk } from '../rks-booking/ui'

/**
 * Booking at a glance (F161, mockup 2, 25 Dec 2026): one booking on one screen for the MD view, for reading. Money with the invoice PDFs, the
 * shipment, and the rates. Two things can be done here: the rates (buy and sell are entered by Capt. Khurana, Seema and Siddharth), with the
 * same window as on Bookings, and the release of the DO (ReleaseDo), by the same rule as on
 * the Lifecycle. RKS and Kinetic freight. The figures are the Company report's, so the two never disagree.
 * January change 8: first what identifies the booking, then the rates card, then the sales and purchase invoices side by side; any two open against one another (?compare=).
 */

/** 17x20' + 2x40' */
const mixWords = (s: Ship) => mixOfShip(s).replace(/X(\d{2})/g, "x$1'")

export function BookingGlance() {
  const { id = '' } = useParams<{ id: string }>()
  const nav = useNavigate()
  const [again, setAgain] = useState(0)
  const report = useCompanyReport(true, again)
  const ship = useMemo(() => report?.ships.find((s) => s.id === id || s.ref === id), [report, id])
  const [free, setFree] = useState<FreeRow[] | null | undefined>(undefined)
  const [ticked, setTicked] = useState<string[]>([]), [sp] = useSearchParams(), pair = sp.get('compare')?.split(',') ?? null
  const [other, setOther] = useState<OpsBooking | null | undefined>(undefined)
  const [doc, setDoc] = useState<DocToOpen | null>(null)
  const admin = useIsAdmin(), [release, setRelease] = useState(false)

  useEffect(() => { let on = true; void loadFreeDays(true).then((r) => { if (on) setFree(r.error ? null : r.rows) }, () => { if (on) setFree(null) }); return () => { on = false } }, [])
  const ff = ship?.id
  const invoices = useBookingInvoices({ ff, again })
  // a cancelled booking, or one by air or road, is not in the report: say which it is rather than "not found"
  const lost = report !== undefined && !ship
  useEffect(() => { if (!lost) return; let on = true; void loadBookings().then((l) => { if (on) setOther(l.find((b) => b.id === id || b.ref === id) ?? null) }, () => { if (on) setOther(null) }); return () => { on = false } }, [lost, id])

  useEffect(() => markGlance(), [sp]) // its own page for Back, beside the full booking at the same address
  const closeRelease = useCallback(() => setRelease(false), []), readAgain = useCallback(() => setAgain((n) => n + 1), [])
  const full = (ref: string) => <Link className="ops-btn no-underline" to={`/freight/${encodeURIComponent(ref)}?full=1`} data-testid="open-full">Open full booking</Link>
  const back1 = <BackLink to="/freight" className="ops-btn no-underline" data-testid="glance-back"><ArrowLeft size={15} aria-hidden="true" />Bookings</BackLink>
  const actions = <div className="flex flex-wrap gap-2">{back1}{ship ? full(ship.ref) : other && !retiredMark(other.holdReason) ? full(other.ref) : null}</div>

  if (!ship) return (
    <OpsPage title={other?.ref ?? 'Booking'} sub={other ? [other.customer, `${other.pol || 'POL'} → ${other.pod || 'POD'}`].filter(Boolean).join(' · ') : undefined} actions={actions}>
      <Card>{!lost || (report && other === undefined) ? <MdWait /> : <MdNote>{report === null ? 'The booking could not be read just now. Reload to try again.' : other?.cancelled ? 'This booking is cancelled.' : other?.onHold && retiredMark(other.holdReason) === 'Number free to reuse' ? 'Number free to reuse. The booking on it was given up, so there is nothing to do here until the number is used again.' : other ? 'This booking is not in the Company report, so there is nothing more to show here.' : 'This booking was not found.'} <Link to="/freight" className="font-semibold text-link hover:underline">All bookings</Link></MdNote>}</Card>
    </OpsPage>
  )
  const s = ship, g = glanceOf(report!, s, free ?? [])
  const place = `${s.pol || 'POL'} → ${s.dest === s.pod_name || s.destKind === 'none' ? s.pod_name : `${s.pod_name}, ${s.dest}`}`, who = s.customer || 'Customer not set'
  if (pair) return <OpsPage title="Compare two invoices" sub={`${s.ref} · ${who}`} actions={<button type="button" className="ops-btn" onClick={() => { if ((window.history.state as { idx?: number } | null)?.idx) nav(-1); else nav(`/freight/${id}`) }}><ArrowLeft size={15} aria-hidden="true" />Back to {s.ref}</button>}>
    <CompareTwo got={invoices} ids={pair} boxes={s.n} of={`${s.ref}, ${who}`} onOpen={setDoc} /><DocPdf doc={doc} onClose={() => setDoc(null)} />
  </OpsPage>
  const left = new Map(g.sales.map((i) => [i.id, i])), state = (x: string) => { const i = left.get(x); return !i ? null : i.owed ? <Pill tone={i.late ? 'danger' : 'warn'}>{inr(i.owed)} {i.late ? `· ${plural(i.late, 'day')} late` : 'to pay'}</Pill> : <Pill tone="ok">Paid</Pill> }
  // where the uploaded file itself was not read, the amount of its bill in Zoho stands
  const bills = new Map(g.buys.map((b) => [b.id, b.inr])), both = invoices && { ...invoices, buys: invoices.buys.map((b) => (b.total === null && bills.get(b.id) != null ? { ...b, total: bills.get(b.id)!, totalIn: 'INR' } : b)) }
  const tick = (x: string) => setTicked((l) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x].slice(-2)))
  return (
    <OpsPage title={s.ref} sub={[who, place, s.stage === 'closed' && s.closed_on ? `Closed ${fmtDay(s.closed_on)}` : ''].filter(Boolean).join(' · ')} actions={actions}>
      <InHero><div className="flex flex-wrap gap-1.5" data-testid="glance-chips"><Chip tone="blue">{mixWords(s)}</Chip><Chip tone={s.stage === 'closed' ? 'green' : 'grey'}>{STAGE_WORD[s.stage]}</Chip>
        {s.type === 'Import' && s.stage !== 'pipeline' && <Chip tone={s.doOut ? 'green' : s.doIn ? 'amber' : 'grey'}>{s.doOut ? 'DO released' : s.doIn ? 'DO received, not released' : 'No DO yet'}</Chip>}
        {g.out > 0 && <Chip tone="amber">{g.back ? `${g.out} empties out` : 'Empties out'}</Chip>}{s.hold && <Chip tone="red">On hold</Chip>}</div></InHero>
      <QuickMissing id={s.id} seen={again} />
      <div className="grid gap-4" data-testid="booking-glance">
        <Card title="Shipment"><Shipment s={s} g={g} today={report!.today} reading={free === undefined} onRelease={admin && canReleaseDo(s) ? () => setRelease(true) : undefined} /></Card>
        <Bk className="grid"><AgentRatesSection key={again} card shipmentDbId={s.id} /></Bk>
        <LocalProfit id={s.id} teu={s.teu} again={again} />
        <InvoicesBoth got={both} customer={s.customer} head={s.invoiced ? <>Outstanding <b className={`tabular-nums ${s.owed ? 'text-danger' : 'text-text'}`}>{inr(s.owed)}</b></> : undefined} state={state} ticked={ticked} onTick={tick} onCompare={() => nav(`/freight/${id}?compare=${ticked.join(',')}`)} onOpen={setDoc} />
        <InvoiceMatch got={invoices} />
        <Card title="Containers"><Containers id={s.id} n={s.n} /></Card>
        <TimelineCard ff={s.id} again={again} />
      </div>
      <ReleaseDo open={release} onClose={closeRelease} ship={s} onDone={readAgain} />
      <DocPdf doc={doc} onClose={() => setDoc(null)} />
    </OpsPage>
  )
}

/** Where one container stands: the last date typed for it. */
interface Box { no: string; size: string; where: string }
const LAST: [string, string][] = [['empty_return_on', 'Empty returned'], ['cfs_out_on', 'Out of CFS'], ['cfs_in_on', 'In CFS'], ['fpod_out_on', 'Out of the final port'], ['fpod_in_on', 'At the final port'], ['port_out_on', 'Out of port'],
  ['port_in_on', 'In port'], ['discharged_on', 'Discharged'], ['sailed_on', 'Sailed'], ['gate_in_on', 'Gated in'], ['stuffed_on', 'Stuffed'], ['empty_pickup_on', 'Empty picked up'], ['picked_up_on', 'Picked up']]
/** The MD reads each container and the customer's contact here, as on the NVOCC page, instead of only "3 of 10 empty returned". */
function Containers({ id, n }: { id: string; n: number }) {
  const [boxes, setBoxes] = useState<Box[] | null | undefined>(undefined)
  useEffect(() => {
    let on = true
    void Promise.resolve(supabase.from('ff_containers').select(`container_no, size_type, ${LAST.map(([c]) => c).join(', ')}`).eq('ff_shipment_id', id).order('container_no')).then(({ data, error }) => {
      if (!on) return
      setBoxes(error ? null : ((data ?? []) as unknown as Record<string, string | null>[]).map((r) => { const l = LAST.find(([c]) => r[c]); return { no: r.container_no ?? 'No number yet', size: r.size_type ?? '', where: l ? `${l[1]} ${fmtDay(r[l[0]])}` : 'No date yet' } }))
    }, () => { if (on) setBoxes(null) })
    return () => { on = false }
  }, [id])
  if (boxes === undefined) return <MdWait />
  if (boxes === null) return <MdNote>The containers could not be read just now.</MdNote>
  if (!boxes.length) return <MdNote>{n ? `${plural(n, 'container')} booked, no numbers yet.` : 'No containers yet.'}</MdNote>
  return <>
    <div className="mdb-boxes">{boxes.slice(0, 20).map((b, i) => <div key={`${b.no}${i}`}><b className="font-semibold tabular-nums">{b.no}</b>{b.size && ` ${b.size}`}<span>{b.where}</span></div>)}</div>
    {boxes.length > 20 && <p className="cf-foot">And {boxes.length - 20} more, on the full booking.</p>}
  </>
}

/** What the report does not carry: the agent, the HBL's terms, and who to call or write to at the customer. */
interface More { agent: string | null; hblTerms: string | null; party: string | null; phone: string; email: string }
function useMore(id: string): More | null {
  const [c, setC] = useState<More | null>(null)
  useEffect(() => {
    let on = true
    void (async () => {
      const { data } = await supabase.from('ff_shipments').select('booking_party_id, agent_name, origin_agent_name, hbl_freight_terms').eq('id', id).maybeSingle()
      const f = data as { booking_party_id: string | null; agent_name: string | null; origin_agent_name: string | null; hbl_freight_terms: string | null } | null
      if (!f) return
      const { data: d } = f.booking_party_id ? await supabase.from('parties').select('phone, email').eq('id', f.booking_party_id).maybeSingle() : { data: null }
      const p = d as { phone: string | null; email: string | null } | null
      if (on) setC({ agent: f.agent_name || f.origin_agent_name, hblTerms: f.hbl_freight_terms, party: f.booking_party_id, phone: p?.phone?.trim() ?? '', email: p?.email?.trim() ?? '' })
    })().catch(() => undefined)
    return () => { on = false }
  }, [id])
  return c
}

function Shipment({ s, g, today, reading, onRelease }: { s: Ship; g: ReturnType<typeof glanceOf>; today: string; reading: boolean; onRelease?: () => void }) {
  const c = useMore(s.id)
  const sailed = s.stage !== 'pipeline', arrived = s.stage === 'arrived' || (s.stage === 'closed' && !!s.arrivedOn), left = g.lastDay ? daysBetween(today, g.lastDay) : null
  const guess = (on: boolean) => on && <span className="text-danger">by its date, not entered</span>
  return (
    <Facts testId="glance-shipment">
      <Fact k="Line">{s.line}</Fact>
      <Fact k="Shipper">{s.shipper}</Fact>
      <Fact k="Consignee">{s.consignee}</Fact>
      <Fact k="Containers" sub={arrived && s.type === 'Import' ? `${g.back} of ${s.n} empty returned` : undefined}>{s.n ? `${mixWords(s)} · ${plural(s.teu, 'TEU')}` : null}</Fact>
      <Fact k="POL">{s.pol}</Fact>
      <Fact k="POD" sub={s.dest !== s.pod_name && s.destKind !== 'none' ? `Final: ${s.dest}` : undefined}>{s.pod_name}</Fact>
      <Fact k="Vessel">{s.vessel}</Fact>
      <Fact k="Agent">{c?.agent}</Fact>
      <Fact k="Line booking no.">{s.line_no || <span className="text-danger">No booking no. yet</span>}</Fact>
      <Fact k="MBL" sub={s.mbl_t || <span className="text-danger">Freight terms not set</span>}>{s.mbl || <span className="font-normal text-text-muted">Not yet</span>}</Fact>
      <Fact k="HBL" sub={c?.hblTerms}>{s.hbl || <span className="font-normal text-text-muted">Not yet</span>}</Fact>
      <Fact k="Customer's contact" sub={c?.party && <Link className="text-link hover:underline" to={`/customers/${c.party}`}>{c.phone || c.email ? 'Open the customer' : 'Not in the master. Open the customer'}</Link>}>{c && (c.phone || c.email) ? <>{c.phone && <a className="block text-link hover:underline" href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}>{c.phone}</a>}{c.email && <a className="block text-link hover:underline" href={`mailto:${c.email}`}>{c.email}</a>}</> : null}</Fact>
      <Fact k={sailed ? 'ETD, sailed' : 'ETD'} sub={guess(s.byDate && s.stage === 'ongoing')}>{s.etd && fmtDay(s.etd)}</Fact>
      <Fact k={arrived ? 'ATA' : 'ETA'} sub={guess(s.byDate && s.stage === 'arrived')}>{(arrived ? s.arrivedOn : s.eta) && fmtDay(arrived ? s.arrivedOn : s.eta)}</Fact>
      {s.type === 'Import' ? <>
        <Fact k="Release BL">{s.bl ? `Received ${fmtDay(s.bl)}` : s.doIn ? 'Received' : s.doOut ? 'Not marked received' : s.agentHold ? <Pill tone="danger">On hold by agent</Pill> : 'Not received'}</Fact>
        <Fact k="DO" sub={s.doOut && !s.doIn ? <span className="text-danger">Not marked received from the line</span> : onRelease && <button type="button" className="mt-1.5 inline-flex min-h-9 items-center rounded-btn bg-accent px-3.5 text-[13px] font-semibold text-accent-ink max-md:min-h-10" onClick={onRelease}>Release DO</button>}>{s.doOut ? `Released ${fmtDay(s.doOut)}` : s.doIn ? `Received ${fmtDay(s.doIn)}, not released` : 'Not received'}</Fact>
        {arrived && g.out > 0 && <Fact k="Last free day">{reading ? <span className="shimmer block h-4 w-24 rounded-chip" /> : g.lastDay && left !== null ? <Pill tone={left < 0 ? 'danger' : left <= 5 ? 'warn' : 'muted'}>{fmtDay(g.lastDay)}, {left < 0 ? `${plural(-left, 'day')} late` : left === 0 ? 'today' : plural(left, 'day')}</Pill> : <span className="font-normal text-text-muted">Not known</span>}</Fact>}
      </> : <Fact k="BL released to the customer">{s.bl ? fmtDay(s.bl) : 'Not yet'}</Fact>}
    </Facts>
  )
}

/** Marks on the blue and red header: solid, so they read on it in light and dark. */
const CHIP = { blue: 'bg-[#e0eaff] text-[#0a3fb4]', green: 'bg-[#dcf5e5] text-[#13663a]', amber: 'bg-[#fef0cf] text-[#8a4b06]', red: 'bg-[#fee2e2] text-[#a61b1b]', grey: 'bg-white/90 text-[#334155]' }
const Chip = ({ tone, children }: { tone: keyof typeof CHIP; children: ReactNode }) => <span className={`md-chip inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold ${CHIP[tone]}`}>{children}</span>
