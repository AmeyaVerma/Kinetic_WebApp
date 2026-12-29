import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { boxesOf, daysBetween, STAGE_WORD, type Ship } from '../../lib/companyReport'
import { glanceOf, mixOfShip } from '../../lib/mdHome'
import { AgentRatesSection } from '../ff/AgentRatesSection'
import { InHero } from '../ui/heroSlot'
import { Modal } from '../ui/Modal'
import { AdminOnly, Card, OpsPage } from '../ops/ui'
import { Pill } from '../ops/UrgentList'
import { useIsAdmin } from '../finance/shared'
import { canReleaseDo } from '../../lib/doRelease'
import { useCompanyReport } from '../ops/useCompanyReport'
import { loadBookings, loadFreeDays, type FreeRow, type OpsBooking } from '../ops/data'
import { fmtDay, inr, plural } from '../ops/format'
import { retiredMark } from '../../lib/holdReasons'
import { DocPdf, type DocToOpen } from './DocPdf'
import { MdFact, MdFacts, MdNote, MdWait } from './MdRow'
import { ReleaseDo } from './ReleaseDo'

/**
 * Booking at a glance (F161, mockup 2, 25 Dec 2026): one booking on one screen for the MD view, for reading. Money with the invoice PDFs, the
 * shipment, and the rates. Two things can be done here: the rates (buy and sell are entered by Capt. Khurana, Seema and Siddharth), with the
 * same window as on Bookings, and the release of the DO (ReleaseDo), by the same rule as on
 * the Lifecycle. RKS only. The figures are the Company report's, so the two never disagree.
 */
const BILL: Record<string, string> = { freight: 'Freight invoice', local: 'Local invoice', additional_local: 'Additional local invoice' }
const link = 'min-h-9 px-1 font-semibold text-link hover:underline max-md:min-h-10'
const money = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })

export function BookingGlance() {
  const { id = '' } = useParams<{ id: string }>()
  const nav = useNavigate()
  const [again, setAgain] = useState(0)
  const report = useCompanyReport(true, again)
  const ship = useMemo(() => report?.ships.find((s) => s.id === id || s.ref === id), [report, id])
  const [free, setFree] = useState<FreeRow[] | null | undefined>(undefined)
  const [bill, setBill] = useState<Map<string, string>>(new Map())
  const [other, setOther] = useState<OpsBooking | null | undefined>(undefined)
  const [doc, setDoc] = useState<DocToOpen | null>(null)
  const [rates, setRates] = useState(false), [dirty, setDirty] = useState(false)
  const admin = useIsAdmin(), [release, setRelease] = useState(false)

  useEffect(() => { let on = true; void loadFreeDays(true).then((r) => { if (on) setFree(r.error ? null : r.rows) }, () => { if (on) setFree(null) }); return () => { on = false } }, [])
  const ff = ship?.id
  useEffect(() => { // which of our invoices is the freight one and which the local one
    if (!ff) return
    let on = true
    void Promise.resolve(supabase.from('invoices').select('id, bill_type').eq('ff_shipment_id', ff)).then(({ data }) => { if (on) setBill(new Map(((data as { id: string; bill_type: string | null }[] | null) ?? []).filter((x) => x.bill_type).map((x) => [x.id, x.bill_type!]))) }, () => undefined)
    return () => { on = false }
  }, [ff])
  // a cancelled booking, or one by air or road, is not in the report: say which it is rather than "not found"
  const lost = report !== undefined && !ship
  useEffect(() => { if (!lost) return; let on = true; void loadBookings().then((l) => { if (on) setOther(l.find((b) => b.id === id || b.ref === id) ?? null) }, () => { if (on) setOther(null) }); return () => { on = false } }, [lost, id])

  const back = () => { if ((window.history.state as { idx?: number } | null)?.idx) nav(-1); else nav('/freight') }
  const closeRates = useCallback(() => {
    if (dirty && !window.confirm('Close without saving the rates you changed?')) return
    setRates(false); setDirty(false); setAgain((n) => n + 1)
  }, [dirty])
  const closeRelease = useCallback(() => setRelease(false), []), readAgain = useCallback(() => setAgain((n) => n + 1), [])
  const full = (ref: string) => <Link className="ops-btn no-underline" to={`/freight/${encodeURIComponent(ref)}?full=1`} data-testid="open-full">Open full booking</Link>
  const back1 = <button type="button" className="ops-btn" onClick={back}><ArrowLeft size={15} aria-hidden="true" />Back</button>
  const actions = <>{back1}{ship ? full(ship.ref) : other && !retiredMark(other.holdReason) ? full(other.ref) : null}</>

  if (!ship) return (
    <OpsPage title={other?.ref ?? 'Booking'} sub={other ? [other.customer, `${other.pol || 'POL'} → ${other.pod || 'POD'}`].filter(Boolean).join(' · ') : undefined} actions={actions}>
      <Card>{!lost || (report && other === undefined) ? <MdWait /> : <MdNote>{report === null ? 'The booking could not be read just now. Reload to try again.' : other?.cancelled ? 'This booking is cancelled.' : other?.onHold && retiredMark(other.holdReason) === 'Number free to reuse' ? 'Number free to reuse. The booking on it was given up, so there is nothing to do here until the number is used again.' : other ? 'This booking is not in the Company report, so there is nothing more to show here.' : 'This booking was not found.'} <Link to="/freight" className="font-semibold text-link hover:underline">All bookings</Link></MdNote>}</Card>
    </OpsPage>
  )
  const s = ship, g = glanceOf(report!, s, free ?? [])
  const pdf = (d: DocToOpen) => <button type="button" className={link} aria-label={`Open the PDF of ${d.title}`} onClick={() => setDoc(d)}>PDF</button>
  return (
    <OpsPage title={s.ref} sub={[s.customer || 'Customer not set', `${s.pol || 'POL'} → ${s.dest === s.pod_name || s.destKind === 'none' ? s.pod_name : `${s.pod_name}, ${s.dest}`}`].join(' · ')} actions={actions}>
      <InHero><div className="flex flex-wrap gap-1.5" data-testid="glance-chips"><Chip tone="blue">{mixOfShip(s)}</Chip><Chip tone={s.stage === 'closed' ? 'green' : 'grey'}>{STAGE_WORD[s.stage]}</Chip>
        {s.type === 'Import' && s.stage !== 'pipeline' && <Chip tone={s.doOut ? 'green' : s.doIn ? 'amber' : 'grey'}>{s.doOut ? 'DO released' : s.doIn ? 'DO received, not released' : 'No DO yet'}</Chip>}
        {g.out > 0 && <Chip tone="amber">{g.back ? `${g.out} empties out` : 'Empties out'}</Chip>}{s.hold && <Chip tone="red">On hold</Chip>}</div></InHero>
      <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-3" data-testid="booking-glance">
        <Card title="Money">
          <MdFacts>
            <MdFact k="Customer owes"><b className={`text-[15px] font-bold tabular-nums ${s.owed ? 'text-danger' : ''}`}>{s.invoiced ? inr(s.owed) : 'Not invoiced yet'}</b></MdFact>
            {g.sales.map((i) => <MdFact key={i.id} k={<>{BILL[bill.get(i.id) ?? ''] ?? i.kind}<span className="block text-[12px]">{i.no}{BILL[bill.get(i.id) ?? ''] && i.kind === 'Proforma' ? ', proforma' : ''}</span></>}>
              {i.owed ? <Pill tone={i.late ? 'danger' : 'warn'}>{inr(i.owed)} {i.late ? `· ${plural(i.late, 'day')} late` : 'to pay'}</Pill> : <Pill tone="ok">Paid</Pill>}{pdf({ kind: 'sale', id: i.id, title: `${i.kind} ${i.no}`, sub: s.customer ?? undefined })}</MdFact>)}
            {g.buys.map((b) => <MdFact key={b.id} k={<>Line or vendor invoice<span className="block break-all text-[12px]">{[b.vendor, b.no].filter(Boolean).join(' · ')}</span></>}>{b.inr !== null && <span className="tabular-nums">{inr(b.inr)}</span>}{pdf({ kind: 'buy', id: b.id, title: b.no || 'Line or vendor invoice', sub: b.vendor ?? undefined })}</MdFact>)}
            {!g.buys.length && <MdFact k="Line's invoice"><span className="text-text-muted">Not uploaded</span></MdFact>}
          </MdFacts>
        </Card>
        <Card title="Shipment"><Shipment s={s} g={g} today={report!.today} reading={free === undefined} onRelease={admin && canReleaseDo(s) ? () => setRelease(true) : undefined} /></Card>
        <Card title="Containers"><Containers id={s.id} n={s.n} /></Card>
        <Card title={<span className="inline-flex items-center gap-2">Rates <AdminOnly /></span>} right={<button type="button" className="ops-link min-h-9 max-md:min-h-10" onClick={() => setRates(true)}>{s.rates?.length ? 'Edit' : 'Enter'}</button>}>
          <MdFacts>
            {(s.rates ?? []).flatMap((r) => { const on = (s.rates ?? []).length > 1 ? `, ${r.t}` : '', v = (n: number | null) => (n ? <span className="tabular-nums">{r.cur ?? 'USD'} {money(n)}</span> : <Pill tone="danger">Missing</Pill>)
              return [<MdFact key={`${r.t}b`} k={`Buy per container${on}`}>{v(r.buy)}</MdFact>, <MdFact key={`${r.t}s`} k={`Sell per container${on}`}>{v(r.sell)}</MdFact>] })}
            {!s.rates?.length && <MdFact k="Buy and sell"><Pill tone="danger">Not entered</Pill></MdFact>}
            <MdFact k="Freight terms on the MBL">{s.mbl_t || <Pill tone="warn">Not set</Pill>}</MdFact>
            {g.margin && <MdFact k="Freight margin, sell less buy"><b className="font-semibold tabular-nums">{g.margin.map((m) => `${m.currency} ${money(m.amount)}`).join(' + ')}</b></MdFact>}
          </MdFacts>
          <p className="border-t border-border px-5 py-2.5 text-[12px] text-text-muted max-md:px-4">Ocean freight only, for {plural(boxesOf([s]), 'container')}. Staff do not see this.</p>
        </Card>
      </div>
      <ReleaseDo open={release} onClose={closeRelease} ship={s} onDone={readAgain} />
      <DocPdf doc={doc} onClose={() => setDoc(null)} />
      <Modal open={rates} onClose={closeRates} wide title={`Rates · ${s.ref}`} subtitle={[s.customer, `${s.pol || '—'} to ${s.pod_name}`, mixOfShip(s)].filter(Boolean).join(' · ')}>
        {rates && <AgentRatesSection simple shipmentDbId={s.id} onDirty={setDirty} />}
      </Modal>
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
    <MdFacts>{boxes.slice(0, 12).map((b, i) => <MdFact key={`${b.no}${i}`} k={<span className="tabular-nums">{b.no}{b.size ? <span className="block text-[12px]">{b.size}</span> : null}</span>}><span className="text-right text-[13px]">{b.where}</span></MdFact>)}</MdFacts>
    {boxes.length > 12 && <p className="border-t border-border px-5 py-2.5 text-[12px] text-text-muted max-md:px-4">And {boxes.length - 12} more, on the full booking.</p>}
  </>
}

/** Who to call or write to at the customer, with the way to the customer's page. */
function Contact({ id }: { id: string }) {
  const [c, setC] = useState<{ party: string; phone: string; email: string } | null>(null)
  useEffect(() => {
    let on = true
    void (async () => {
      const { data: f } = await supabase.from('ff_shipments').select('booking_party_id').eq('id', id).maybeSingle()
      const party = (f as { booking_party_id: string | null } | null)?.booking_party_id
      if (!party) return
      const { data } = await supabase.from('parties').select('phone, email').eq('id', party).maybeSingle()
      const p = data as { phone: string | null; email: string | null } | null
      if (on) setC({ party, phone: p?.phone?.trim() ?? '', email: p?.email?.trim() ?? '' })
    })().catch(() => undefined)
    return () => { on = false }
  }, [id])
  if (!c) return null
  return <MdFact k="Customer's contact"><span className="min-w-0 break-words text-right">
    {c.phone && <a className="block text-link hover:underline" href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}>{c.phone}</a>}
    {c.email && <a className="block break-all text-link hover:underline" href={`mailto:${c.email}`}>{c.email}</a>}
    <Link className="block text-[13px] text-link hover:underline" to={`/customers/${c.party}`}>{c.phone || c.email ? 'Open the customer' : 'Not in the master. Open the customer'}</Link></span></MdFact>
}

function Shipment({ s, g, today, reading, onRelease }: { s: Ship; g: ReturnType<typeof glanceOf>; today: string; reading: boolean; onRelease?: () => void }) {
  const sailed = s.stage !== 'pipeline', arrived = s.stage === 'arrived' || (s.stage === 'closed' && !!s.arrivedOn), left = g.lastDay ? daysBetween(today, g.lastDay) : null
  const guess = (on: boolean) => on && <span className="block text-[12px] text-danger">by its date, not entered</span>
  return (
    <MdFacts>
      <MdFact k={sailed ? 'Sailed' : 'Sails'}><span>{fmtDay(s.etd)}{guess(s.byDate && s.stage === 'ongoing')}</span></MdFact>
      <MdFact k={arrived ? 'Arrived' : 'Arrives'}><span>{fmtDay(arrived ? s.arrivedOn : s.eta)}{guess(s.byDate && s.stage === 'arrived')}</span></MdFact>
      <MdFact k="Line"><span>{s.line || 'Not set'}<span className={`block text-[12px] ${s.line_no ? 'text-text-muted' : 'text-danger'}`}>{s.line_no ?? 'No booking no. yet'}</span></span></MdFact>
      {s.vessel && <MdFact k="Vessel">{s.vessel}</MdFact>}
      <MdFact k="HBL">{s.hbl || <span className="text-text-muted">Not yet</span>}</MdFact>
      <MdFact k="MBL">{s.mbl || <span className="text-text-muted">Not yet</span>}</MdFact>
      <Contact id={s.id} />
      {s.type === 'Import' ? <>
        <MdFact k="Release BL">{s.bl ? `Received ${fmtDay(s.bl)}` : s.doIn ? 'Received' : s.doOut ? 'Not marked received' : s.agentHold ? <Pill tone="danger">On hold by agent</Pill> : 'Not received'}</MdFact>
        <MdFact k="DO">{s.doOut ? `Released ${fmtDay(s.doOut)}` : s.doIn ? `Received ${fmtDay(s.doIn)}, not released` : 'Not received'}{s.doOut && !s.doIn && <span className="block text-[12px] text-danger">Not marked received from the line</span>}
          {onRelease && <button type="button" className="inline-flex min-h-9 items-center rounded-btn bg-accent px-3.5 text-[13px] font-semibold text-accent-ink max-md:min-h-10" onClick={onRelease}>Release DO</button>}</MdFact>
        {arrived && <MdFact k="Containers">{g.back} of {s.n} empty returned</MdFact>}
        {arrived && g.out > 0 && <MdFact k="Last free day">{reading ? <span className="shimmer block h-4 w-24 rounded-chip" /> : g.lastDay && left !== null ? <Pill tone={left < 0 ? 'danger' : left <= 5 ? 'warn' : 'muted'}>{fmtDay(g.lastDay)}, {left < 0 ? `${plural(-left, 'day')} late` : left === 0 ? 'today' : plural(left, 'day')}</Pill> : <span className="text-text-muted">Not known</span>}</MdFact>}
      </> : <MdFact k="BL released to the customer">{s.bl ? fmtDay(s.bl) : 'Not yet'}</MdFact>}
    </MdFacts>
  )
}

/** Marks on the blue and red header: solid, so they read on it in light and dark. */
const CHIP = { blue: 'bg-[#e0eaff] text-[#0a3fb4]', green: 'bg-[#dcf5e5] text-[#13663a]', amber: 'bg-[#fef0cf] text-[#8a4b06]', red: 'bg-[#fee2e2] text-[#a61b1b]', grey: 'bg-white/90 text-[#334155]' }
const Chip = ({ tone, children }: { tone: keyof typeof CHIP; children: ReactNode }) => <span className={`md-chip inline-block whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold ${CHIP[tone]}`}>{children}</span>
