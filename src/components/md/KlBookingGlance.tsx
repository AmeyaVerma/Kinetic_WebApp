import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { shortDay } from '../../lib/bookingGlance'
import { klKind, mblWords } from '../../lib/klGlance'
import { readKlBoxes } from '../../lib/klBoxesRead'
import { boxSteps, type KlBoxRow } from '../../lib/klBoxes'
import { KlVoyage } from '../kinetic/KlBookingTop'
import { hblWords } from '../kinetic/KlPapersCard'
import { KlReleaseGate } from '../kinetic/KlReleaseGate'
import { useKlGlance } from '../kinetic/useKlGlance'
import { AdminOnly, Card, OpsPage } from '../ops/ui'
import { Pill } from '../ops/UrgentList'
import { fmtDay, inr, plural } from '../ops/format'
import { Bk } from '../rks-booking/ui'
import { DocPdf, type DocToOpen } from './DocPdf'
import { InvoiceMatch } from './InvoiceMatch'
import { MdFact, MdFacts, MdNote, MdWait } from './MdRow'

/**
 * Booking at a glance for an NVOCC booking on the MD view (C3, SQL 3682, 3683): where it is, its papers, the containers, the money and the margin on one screen, for reading.
 * One thing can be done here: the release of the House BL or the DO before payment, with a reason, by the same card and the same rule as on the booking (KlReleaseGate, SQL 3521);
 * a missing paper is never offered. Admins only: the money comes from a function that refuses anybody else.
 */
interface Bill { id: string; no: string; kind: string; type: string | null; currency: string; owed: number; late: number; /** a proforma with no approval (SQL 4032): not owed yet */ hold?: string | null }
interface Money {
  ref: string; customer: string | null; pol: string | null; pod: string | null; final: string | null; vessel: string | null; size: string | null; qty: number; /** as booked, per type: 1 × 20GP + 1 × 40HC (SQL 3761) */ boxes?: string | null
  bills: Bill[]; buys: { id: string; no: string | null; vendor: string | null; currency: string; total: number | null }[]
  sell: { currency: string; amount: number }[]; slot: { type: string; boxes: number; rate: number; currency: string; partner: string | null }[]
}
interface Profit { income: number | null; cost: number | null; profit: number | null; missing: string[] | null }
const TYPE: Record<string, string> = { freight: 'Freight invoice', local: 'Local invoice', additional_local: 'Additional local invoice' }
const num = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const cash = (cur: string, n: number) => (cur === 'INR' ? inr(n) : `${cur} ${num(n)}`)
const link = 'inline-flex min-h-9 items-center px-1 font-semibold text-link hover:underline max-md:min-h-10'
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
  const g = useKlGlance(id, true, String(again))
  useEffect(() => {
    let on = true
    void Promise.resolve(supabase.rpc('kl_booking_glance_md', { p_booking: id })).then(({ data, error }) => { if (on) setM(error ? null : (data as Money | null)) }, () => { if (on) setM(null) })
    // the money package's own sum; without it, or with a cost still missing, the page says so and shows no figure
    void Promise.resolve(supabase.rpc('kl_booking_profit', { p_booking: id })).then(({ data, error }) => { if (on) setProfit(error ? null : ((data as Profit[] | null)?.[0] ?? null)) }, () => undefined)
    void readKlBoxes(id).then((r) => { if (on) setBoxes(r.rows?.filter((x) => x.no) ?? null) }, () => { if (on) setBoxes(null) })
    return () => { on = false }
  }, [id, again])
  const changed = useCallback(() => setAgain((n) => n + 1), [])
  const back = () => { if ((window.history.state as { idx?: number } | null)?.idx) nav(-1); else nav('/nvocc') }
  const actions = <div className="flex flex-wrap gap-2">
    <button type="button" className="ops-btn" onClick={back}><ArrowLeft size={15} aria-hidden="true" />Back</button>
    <Link className="ops-btn no-underline" to={`/nvocc/${id}?full=1`} data-testid="open-full">Open full booking</Link>
  </div>
  if (!m || !g) return (
    <OpsPage title={m?.ref ?? 'Booking'} actions={actions}><Card>{m === undefined || (m && g === undefined) ? <MdWait /> : <MdNote bad>The booking was not found, or could not be read just now. Reload to try again.</MdNote>}</Card></OpsPage>
  )
  const pdf = (d: DocToOpen) => <button type="button" className={link} aria-label={`Open the PDF of ${d.title}`} onClick={() => setDoc(d)}>PDF</button>
  const list = boxes ?? [], over = list.filter((b) => !b.back && (b.over ?? 0) > 0), left = list.filter((b) => !b.back), due = left.map((b) => b.last_day).filter((d): d is string => !!d).sort()[0]
  const owed = [...m.bills.filter((b) => !b.hold).reduce((a, b) => a.set(b.currency, (a.get(b.currency) ?? 0) + b.owed), new Map<string, number>())].filter(([, v]) => v > 0)
  const terms = g.terms ? `${g.terms}, ${g.agent_collects ? 'the agent collects' : 'we collect'}` : null
  return (
    <OpsPage title={m.ref} sub={[m.customer || 'Customer not set', `${m.pol || 'POL'} → ${m.final || m.pod || 'POD'}`, m.vessel, m.boxes || (m.qty ? `${m.qty} × ${m.size ?? 'containers'}` : '')].filter(Boolean).join(' · ')} actions={actions}>
      <Bk><div className="bk-card bkt !pt-2" data-testid="glance-voyage"><p className="text-[13px] font-semibold text-text">{g.status}{`, ${klKind(g)}`}</p><KlVoyage b={{ dbId: id, cancelled: g.cancelled }} g={g} onHold={g.held} /></div></Bk>
      <div className="g12-fit mt-4 grid grid-cols-1" data-testid="kl-booking-glance">
        <Card title="Papers">
          <MdFacts>
            {g.hbl.length ? hblWords(g).map((h) => <MdFact key={h.no} k="House BL"><span className="text-right">{h.no}<span className="block text-[12px] text-text-muted">{h.is}</span></span></MdFact>) : <MdFact k="House BL">{none('Not made in the ERP')}</MdFact>}
            <MdFact k="Line's MBL">{mblWords(g) ?? none()}</MdFact>
            {g.import && <MdFact k="Line's DO">{g.line_do?.on ? `Received ${fmtDay(g.line_do.on)}` : g.line_do?.none ? 'Not needed' : none()}</MdFact>}
            {g.import && <MdFact k="Our DO">{g.do ? <span className="text-right">{g.do.no}<span className="block text-[12px] text-text-muted">Issued {fmtDay(g.do.on)}{g.do.till ? `, valid till ${fmtDay(g.do.till)}` : ''}</span></span> : g.do_marked ? `Released ${fmtDay(g.do_marked)}` : none('Not issued')}</MdFact>}
            <MdFact k="Line">{g.line || none('Not set')}</MdFact>
            <MdFact k="Freight terms">{terms ?? <Pill tone="danger">Not set</Pill>}</MdFact>
          </MdFacts>
        </Card>
        <Card title="Containers">
          {boxes === undefined ? <MdWait /> : boxes === null ? <MdNote bad>The containers could not be read just now.</MdNote> : <>
            <MdFacts>
              <MdFact k="Empties back">{g.empties.back} of {list.length || g.qty}</MdFact>
              {due && <MdFact k="Last free day"><Pill tone={due < g.today ? 'danger' : 'muted'}>{fmtDay(due)}</Pill></MdFact>}
              <MdFact k="Detention">{over.length ? <Pill tone="danger">{plural(over.reduce((a, b) => a + (b.over ?? 0), 0), 'day')} on {plural(over.length, 'container')}</Pill> : list.length ? 'None' : none('No container yet')}</MdFact>
              {list.slice(0, 12).map((b) => <MdFact key={b.no} k={<span className="tabular-nums">{b.no}{b.size ? <span className="block text-[12px]">{b.size}</span> : null}</span>}><span className="text-right text-[13px]">{whereIs(b)}</span></MdFact>)}
            </MdFacts>
            {list.length > 12 && <p className="border-t border-border px-5 py-2.5 text-[12px] text-text-muted max-md:px-4">And {list.length - 12} more, on the full booking.</p>}
          </>}
        </Card>
        <Card title={<span className="inline-flex items-center gap-2">Money <AdminOnly /></span>} right={<Link className="ops-link inline-flex min-h-9 items-center max-md:min-h-10" to={`/nvocc/${id}?full=1&tab=rates`}>Rates</Link>}>
          <MdFacts>
            <MdFact k="Customer owes"><b className={`text-[15px] font-bold tabular-nums ${owed.length ? 'text-danger' : ''}`}>{!m.bills.length ? 'Not invoiced yet' : owed.length ? owed.map(([c, v]) => cash(c, v)).join(' + ') : inr(0)}</b></MdFact>
            {m.bills.map((i) => <MdFact key={i.id} k={<>{TYPE[i.type ?? ''] ?? i.kind}<span className="block text-[12px]">{i.no}{i.kind === 'Proforma' ? ', proforma' : ''}</span></>}>
              {i.hold && i.owed > 0 ? <Pill tone="muted">{i.hold}</Pill> : i.owed > 0 ? <Pill tone={i.late ? 'danger' : 'warn'}>{cash(i.currency, i.owed)} {i.late ? `· ${plural(i.late, 'day')} late` : 'to pay'}</Pill> : <Pill tone="ok">Paid</Pill>}{pdf({ kind: 'sale', id: i.id, title: `${i.kind} ${i.no}`, sub: m.customer ?? undefined })}</MdFact>)}
            {m.buys.map((b) => <MdFact key={b.id} k={<>Line or vendor invoice<span className="block break-all text-[12px]">{[b.vendor, b.no].filter(Boolean).join(' · ')}</span></>}>{b.total !== null && <span className="tabular-nums">{cash(b.currency, b.total)}</span>}{pdf({ kind: 'buy', id: b.id, title: b.no || 'Line or vendor invoice', sub: b.vendor ?? undefined })}</MdFact>)}
            <MdFact k="Sell">{m.sell.length ? <span className="tabular-nums">{m.sell.map((x) => cash(x.currency, x.amount)).join(' + ')}</span> : <Pill tone="danger">Not entered</Pill>}</MdFact>
            {m.slot.length ? m.slot.map((x) => <MdFact key={`${x.type}${x.partner}`} k={<>Slot cost, {x.type}{x.partner ? <span className="block text-[12px]">{x.partner}</span> : null}</>}><span className="tabular-nums">{x.boxes} × {cash(x.currency, x.rate)}</span></MdFact>) : <MdFact k="Slot cost"><Pill tone="danger">Not entered</Pill></MdFact>}
            <MdFact k="Profit"><Margin p={profit} /></MdFact>
          </MdFacts>
        </Card>
      </div>
      <div className="mt-4"><InvoiceMatch booking={id} again={again} noFreight={!!g.agent_collects} onOpen={setDoc} /></div>
      <div className="mt-4"><KlReleaseGate key={again} bookingId={id} bookingRef={m.ref} onChanged={changed} /></div>
      {g.passes[0] && <p className="mt-2 text-[12px] text-text-muted">Last pass: {g.passes[0].what} by {g.passes[0].by}, {shortDay(g.passes[0].on, g.today)}</p>}
      <DocPdf doc={doc} onClose={() => setDoc(null)} />
    </OpsPage>
  )
}

/** A figure only when every cost is in; otherwise what is missing, in words. */
function Margin({ p }: { p: Profit | null }): ReactNode {
  if (!p || p.profit === null || p.profit === undefined) return <span className="text-right"><Pill tone="warn">{p?.missing?.[0] === 'Booking not closed' ? 'Counted when closed' : 'Not complete'}</Pill>{p?.missing?.filter((m) => m !== 'Booking not closed').length ? <span className="mt-1 block text-[12px] text-text-muted">{`Missing: ${p.missing.filter((m) => m !== 'Booking not closed').join(', ')}`}</span> : null}</span>
  return <b className={`font-semibold tabular-nums ${p.profit < 0 ? 'text-danger' : ''}`}>{inr(p.profit)}</b>
}
