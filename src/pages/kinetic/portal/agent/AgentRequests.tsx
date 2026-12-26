import { useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { DateInput } from '../../../../components/ui/DateInput'
import { Loading } from '../../../../components/ui/Loading'
import { Banner, BTN, BTN_MAIN, Empty, PAGE_SIZE, PageHead, Pager, PCard, P_TD, P_TH, StatusChip, TabBar } from '../../../../components/portalShell/PortalShell'
import { askBlChange, askBooking, loadRequests, say, type AgentBooking, type AgentRequest } from './agentApi'
import { answerSign } from './agentWords'
import { bookingPath, BOX, dayTime, localDay, useList, useTab } from './agentUtil'
import { Field, RefLink, Say } from './bits'

/** Booking requests and BL changes the whole office asked for, with our answer. */
type Show = 'all' | 'booking' | 'bl'
const isBl = (r: AgentRequest) => /bl/i.test(r.kind)
export function AgentRequests({ canAsk }: { canAsk: boolean }) {
  useTab('Requests')
  const { rows, err } = useList(loadRequests)
  const sent = (useLocation().state as { sent?: string } | null)?.sent
  const [show, setShow] = useState<Show>('all')
  const [page, setPage] = useState(0)
  if (!rows) return <Loading />
  const inTab = (r: AgentRequest, t: Show) => t === 'all' || isBl(r) === (t === 'bl')
  const shown = rows.filter((r) => inTab(r, show)), part = shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const what = (r: AgentRequest) => (isBl(r) ? 'BL change' : 'Booking request')
  return (
    <>
      <PageHead title="Requests" note="Bookings and BL changes your office asked for."
        actions={canAsk ? <div className="flex flex-wrap gap-2"><Link to="/agent/requests/booking" className={BTN_MAIN}>Ask for a booking</Link><Link to="/agent/requests/bl-change" className={BTN}>Ask for a BL change</Link></div> : undefined} />
      {sent && <Banner tone="ok">{sent}</Banner>}
      {err && <Banner tone="bad">{err}</Banner>}
      <TabBar value={show} onChange={(t) => { setShow(t); setPage(0) }} tabs={([['all', 'All'], ['booking', 'Booking requests'], ['bl', 'BL changes']] as [Show, string][]).map(([key, label]) => ({ key, label, count: rows.filter((r) => inTab(r, key)).length }))} />
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>Nothing sent yet.</Empty> : (
          <>
            <div className="hidden overflow-x-auto md:block"><table className="w-full">
              <thead className="bg-surface-head"><tr><th className={P_TH}>Request</th><th className={P_TH}>Booking</th><th className={P_TH}>Sent by</th><th className={P_TH}>Answer</th></tr></thead>
              <tbody>{part.map((r) => (
                <tr key={r.id} className="border-t border-row-line">
                  <td className={P_TD}><span className="font-medium">{what(r)}</span>{r.summary && <span className="block max-w-[520px] whitespace-pre-line text-text-muted">{r.summary}</span>}</td>
                  <td className={P_TD}>{r.ref ? <RefLink to={bookingPath(r.ref)}>{r.ref}</RefLink> : '-'}</td>
                  <td className={P_TD}>{r.sent_by || '-'}<span className="block text-fs-caption text-text-muted">{dayTime(r.sent_at)}</span></td>
                  <td className={P_TD}><StatusChip status={answerSign(r.status)} />{r.reason && <span className="mt-0.5 block max-w-[260px] text-fs-caption text-text-muted">{r.reason}</span>}</td>
                </tr>))}
              </tbody>
            </table></div>
            <ul className="divide-y divide-row-line md:hidden">{part.map((r) => (
              <li key={r.id} className="px-5 py-3 text-[13px]">
                <span className="flex items-start justify-between gap-2"><span className="font-medium">{what(r)}</span><StatusChip status={answerSign(r.status)} /></span>
                {r.ref && <span className="mt-1 block"><RefLink to={bookingPath(r.ref)}>{r.ref}</RefLink></span>}
                {r.summary && <span className="mt-1 block whitespace-pre-line text-text-muted">{r.summary}</span>}
                <span className="block text-text-muted">{[r.sent_by, dayTime(r.sent_at)].filter(Boolean).join(' · ')}</span>
                {r.reason && <span className="block">Kinetic: {r.reason}</span>}
              </li>))}
            </ul>
            <Pager page={page} total={shown.length} onPage={setPage} />
          </>
        )}
      </PCard>
    </>
  )
}

const BACK = { to: '/agent/requests', label: 'Requests' }
const TYPES: [string, string][] = [['20GP', "20' GP"], ['40GP', "40' GP"], ['40HC', "40' HC"], ['20RF', "20' RF"], ['40RF', "40' RF"], ['20OT', "20' OT"], ['40OT', "40' OT"], ['20FR', "20' FR"], ['40FR', "40' FR"]]
const ViewOnly = ({ title }: { title: string }) => <><PageHead title={title} back={BACK} /><PCard><p className="text-[13px] text-text-muted">Your login cannot send requests. Ask your company Admin.</p></PCard></>

/** A booking for a shipper the agent found. No prices: staff pick the customer and confirm it. Import or export follows from the ports (SQL 3844). */
export function AgentAskBooking({ ports, bookings, canAsk }: { ports: string[]; bookings: AgentBooking[]; canAsk: boolean }) {
  useTab('Ask for a booking')
  const go = useNavigate()
  const [haz, setHaz] = useState(false)
  const [f, setF] = useState({ shipper: '', pol: '', pod: '', type: '20GP', qty: '1', cargo: '', ready: '', weight: '', ref: '' })
  const [st, setSt] = useState<{ busy?: boolean; err?: string }>({})
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const v = e.target.value; setF((x) => ({ ...x, [k]: v })); setSt({}) }
  if (!canAsk) return <ViewOnly title="Ask for a booking" />
  const known = [...new Set([...ports, ...bookings.flatMap((b) => [b.pol, b.pod])].filter((x): x is string => !!x))].sort()
  const send = async () => {
    if (!f.shipper.trim() || !f.pol.trim() || !f.pod.trim() || !f.cargo.trim() || !f.ready || !(Number(f.qty) > 0)) return setSt({ err: 'Fill in the fields marked *.' })
    setSt({ busy: true })
    try {
      await askBooking({ shipper: f.shipper.trim(), customerName: f.shipper.trim(), pol: f.pol.trim(), pod: f.pod.trim(), containerType: f.type, containerQty: String(Number(f.qty)), commodity: f.cargo.trim(), hazardous: haz, readyDate: f.ready, weightPerBoxKg: f.weight ? String(Number(f.weight)) : '', customerReference: f.ref.trim() || null })
      go('/agent/requests', { state: { sent: 'Booking request sent. Kinetic confirms it with a booking number.' } })
    } catch (e) { setSt({ err: say(e, 'Could not send the request.') }) }
  }
  return (
    <>
      <PageHead title="Ask for a booking" back={BACK} note="Kinetic confirms it with a number." />
      <PCard>
        <form className="max-w-[720px]" data-testid="ask-booking" onSubmit={(e) => { e.preventDefault(); if (!st.busy) void send() }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Shipper" need><input className={BOX} maxLength={120} value={f.shipper} onChange={set('shipper')} /></Field>
            <Field label="Cargo" need><input className={BOX} maxLength={120} value={f.cargo} onChange={set('cargo')} /></Field>
            <Field label="Port of loading" need><input className={BOX} list="agent-ports" maxLength={80} value={f.pol} onChange={set('pol')} /></Field>
            <Field label="Port of discharge" need><input className={BOX} list="agent-ports" maxLength={80} value={f.pod} onChange={set('pod')} /></Field>
            <datalist id="agent-ports">{known.map((p) => <option key={p} value={p} />)}</datalist>
            <Field label="Container type" need><select className={BOX} value={f.type} onChange={set('type')}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="How many" need><input className={BOX} type="number" min={1} max={999} value={f.qty} onChange={set('qty')} /></Field>
            <Field label="Weight per container (kg)"><input className={BOX} type="number" min={0} max={99999} value={f.weight} onChange={set('weight')} /></Field>
            <Field label="Cargo ready on" need><DateInput value={f.ready} min={localDay()} onChange={(v) => set('ready')({ target: { value: v } })} className="mt-1" inputClassName="ops-input" aria-label="Cargo ready on" /></Field>
            <Field label="Your reference"><input className={BOX} maxLength={60} value={f.ref} onChange={set('ref')} /></Field>
          </div>
          <label className="mt-4 flex min-h-6 items-center gap-2 text-[13px] text-text max-md:min-h-10"><input type="checkbox" checked={haz} onChange={(e) => setHaz(e.target.checked)} /> Hazardous cargo</label>
          {haz && <p className="mt-1 text-[13px] text-text-muted">Kinetic will ask you for the MSDS.</p>}
          <div className="mt-4 grid gap-3"><Say err={st.err} /><div><button type="submit" disabled={st.busy} className={BTN_MAIN}>{st.busy ? 'Sending…' : 'Send to Kinetic'}</button></div></div>
        </form>
      </PCard>
    </>
  )
}

export function AgentBlChange({ bookings, canAsk }: { bookings: AgentBooking[]; canAsk: boolean }) {
  useTab('Ask for a BL change')
  const go = useNavigate()
  const [params] = useSearchParams()
  const [ref, setRef] = useState(params.get('ref') ?? '')
  const [what, setWhat] = useState('')
  const [st, setSt] = useState<{ busy?: boolean; err?: string }>({})
  if (!canAsk) return <ViewOnly title="Ask for a BL change" />
  const list = bookings.filter((b) => !b.closed || b.ref === ref)
  const send = async () => {
    const b = list.find((x) => x.ref === ref)
    if (!b || what.trim().length < 5) return setSt({ err: 'Choose the booking and say what should change.' })
    setSt({ busy: true })
    try { await askBlChange(b.id, what.trim()); go('/agent/requests', { state: { sent: `BL change for ${b.ref} sent. Kinetic answers here.` } }) } catch (e) { setSt({ err: say(e, 'Could not send the request.') }) }
  }
  return (
    <>
      <PageHead title="Ask for a BL change" back={BACK} note="Kinetic checks it and answers." />
      <PCard>
        <form className="grid max-w-[720px] gap-4" data-testid="bl-change" onSubmit={(e) => { e.preventDefault(); if (!st.busy) void send() }}>
          <Field label="Booking" need><select className={BOX} value={ref} onChange={(e) => { setRef(e.target.value); setSt({}) }}><option value="">Choose</option>{list.map((b) => <option key={b.id} value={b.ref}>{[b.ref, b.bl_numbers?.join(', ')].filter(Boolean).join(' · ')}</option>)}</select></Field>
          <Field label="What should change" need><textarea className={BOX} rows={5} maxLength={2000} value={what} onChange={(e) => { setWhat(e.target.value); setSt({}) }} /></Field>
          <Say err={st.err} />
          <div><button type="submit" disabled={st.busy} className={BTN_MAIN}>{st.busy ? 'Sending…' : 'Send to Kinetic'}</button></div>
        </form>
      </PCard>
    </>
  )
}
