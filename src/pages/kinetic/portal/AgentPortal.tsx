import { RowOpen } from '../../../components/ui/RowOpen'
import { klRpc } from '../klRelease'
import type { KlSoaBalance } from '../klSoa'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card } from '../../../components/ui/Card'
import { Chip } from '../../../components/ui/Chip'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Tabs } from '../../../components/ui/Tabs'
import { DateInput } from '../../../components/ui/DateInput'
import { CsvButton } from '../../../components/ui/CsvButton'
import { fmtDate, fmtDateTime } from '../../../lib/dates'
import { logExport } from '../../../lib/exportLog'
import {
  GATE_MOVES, boxNo, boxState, call, moveLabel, num, rows,
  type AgentBooking, type AgentBox, type AgentLine, type AgentStatement, type PortalMe,
} from './klPortal'
import { Field, INPUT, Kpi, Msg, Note, TD, TH, Title } from './PortalBits'
import { MyRequests } from './MyRequests'

/**
 * P03 Boxes at my port and P04 My statement (Kinetic agent portal, SQL 1010).
 * The agent sees only boxes at their own ports and bookings they handle; a gate move they report is a request that
 * Kinetic accepts on Approvals before the box moves. Statements show only once Kinetic sent them, with the agent's
 * own sums and nothing about Kinetic's sell, buy or profit.
 */
const EIR_MOVES = ['gate_in_depot', 'gate_out_port', 'gate_out_depot']
const BOX_TYPES = ['20GP', '40GP', '40HC', '20RF', '40RF', '20OT', '40OT', '20FR', '40FR']

/** `tab` and `onTab` given: driven by the portal frame's menu (portal phase 7), so no tab bar of its own. */
export function AgentPortal({ me, tab: shownTab, onTab }: { me: PortalMe; tab?: string; onTab?: (k: string) => void }) {
  const [ownTab, setOwnTab] = useState('home')
  const tab = shownTab ?? ownTab
  const setTab = (k: string) => { if (onTab) onTab(k); else setOwnTab(k) }
  const [boxes, setBoxes] = useState<AgentBox[] | null>(null)
  const [stmts, setStmts] = useState<AgentStatement[]>([])
  const [err, setErr] = useState('')
  const [bump, setBump] = useState(0)
  const load = useCallback(async () => {
    const [b, s] = await Promise.all([rows<AgentBox>('kl_agent_boxes_at_my_port'), rows<AgentStatement>('kl_agent_statements')])
    setBoxes(b.rows); setStmts(s.rows); setErr(b.error ?? s.error ?? '')
  }, [])
  useEffect(() => { void load() }, [load])
  const refresh = () => { setBump((n) => n + 1); void load() }
  const waiting = stmts.filter((s) => s.status === 'sent' && s.pending > 0).length
  const tabs = [
    { key: 'home', label: 'Home' },
    { key: 'boxes', label: 'Boxes at my port', badge: boxes?.length || undefined },
    { key: 'moves', label: 'Gate moves' },
    { key: 'booking', label: 'Booking requests' },
    { key: 'hbl', label: 'HBL changes' },
    { key: 'statements', label: 'Statements', badge: waiting || undefined },
  ]
  return (
    <div className="space-y-5">
      {!onTab && <Tabs tabs={tabs} active={tab} onChange={setTab} />}
      <Msg text={err} />
      {tab === 'home' ? <AgentHome boxes={boxes} stmts={stmts} onTab={setTab} />
        : tab === 'boxes' ? <BoxesAtPort me={me} boxes={boxes} onSent={refresh} bump={bump} />
        : tab === 'moves' ? <MyRequests only={['gate_event', 'survey']} title="Gate moves I reported" refreshKey={bump} />
        : tab === 'booking' ? <BookingRequests onSent={refresh} bump={bump} />
        : tab === 'hbl' ? <HblChanges onSent={refresh} bump={bump} />
        : <Statements me={me} list={stmts} onChange={refresh} />}
    </div>
  )
}

/** KA02 Home: what is arriving at the agent's port and what the agent has to do. No prices, no other agents' bookings. */
function AgentHome({ boxes, stmts, onTab }: { boxes: AgentBox[] | null; stmts: AgentStatement[]; onTab: (k: string) => void }) {
  const [bks, setBks] = useState<AgentBooking[] | null>(null)
  useEffect(() => { void rows<AgentBooking>('kl_agent_my_bookings').then((r) => setBks(r.rows)) }, [])
  const today = new Date().toISOString().slice(0, 10)
  const week = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  const arriving = (bks ?? []).filter((b) => b.eta && b.eta.slice(0, 10) >= today).sort((a, b) => (a.eta ?? '').localeCompare(b.eta ?? ''))
  const notMatched = (boxes ?? []).filter((b) => b.move_not_matched)
  const toAnswer = stmts.filter((s) => s.status === 'sent' && s.pending > 0)
  const waiting = notMatched.length + toAnswer.length
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Bookings at your port" value={bks ? bks.length : '…'} />
        <Kpi label="Boxes at your port" value={boxes ? boxes.length : '…'} />
        <Kpi label="Waiting for you" value={waiting} tone={waiting ? 'warn' : undefined} />
        <Kpi label="Arriving this week" value={arriving.filter((b) => (b.eta ?? '').slice(0, 10) <= week).length} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onTab('boxes')}>Record a gate move</Button>
        <Button variant="secondary" onClick={() => onTab('booking')}>Request a booking</Button>
      </div>
      {waiting > 0 && (
        <Card className="space-y-2 p-4">
          <Title>Waiting for you</Title>
          {notMatched.map((b) => <p key={b.container_id} className="text-fs-body">Gate move for <span className="font-mono">{boxNo(b.container_no)}</span> did not match. <button type="button" className="font-semibold text-accent" onClick={() => onTab('boxes')}>Check it</button></p>)}
          {toAnswer.map((s) => <p key={s.id} className="text-fs-body">Statement {s.ref} has {s.pending} line{s.pending === 1 ? '' : 's'} to answer. <button type="button" className="font-semibold text-accent" onClick={() => onTab('statements')}>Open</button></p>)}
        </Card>
      )}
      <Card className="overflow-hidden">
        <div className="px-4 pt-4"><Title>Arriving at your port</Title></div>
        {!bks ? <p className="px-4 py-6 text-fs-body text-text-muted">Loading…</p> : arriving.length === 0 ? <p className="px-4 py-6 text-fs-body text-text-muted">Nothing is due to arrive.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr><th className={TH}>Booking</th><th className={TH}>Route</th><th className={TH}>ETA</th><th className={TH}>Status</th></tr></thead>
              <tbody>
                {arriving.slice(0, 15).map((b) => (
                  <tr key={b.booking_id} className="border-t border-border">
                    <td className={`${TD} font-mono`}>{b.booking_ref}</td><td className={TD}>{b.pol} to {b.pod}</td><td className={TD}>{fmtDate(b.eta)}</td><td className={TD}>{b.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}

function BoxesAtPort({ me, boxes, onSent, bump }: { me: PortalMe; boxes: AgentBox[] | null; onSent: () => void; bump: number }) {
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<{ no: string } | null>(null)
  const list = useMemo(() => {
    const s = q.trim().toUpperCase().replace(/\s/g, '')
    return (boxes ?? []).filter((b) => !s || b.container_no.includes(s) || (b.booking_ref ?? '').toUpperCase().includes(s) || (b.consignee ?? '').toUpperCase().includes(s))
  }, [boxes, q])
  const all = boxes ?? []
  const withConsignee = all.filter((b) => b.fleet_status === 'full_out')
  const late = withConsignee.filter((b) => (b.free_left ?? 0) < 0)
  const toReport = all.filter((b) => b.fleet_status === 'discharged' || b.fleet_status === 'full_out')
  const notMatched = all.filter((b) => b.move_not_matched)
  const csv = list.map((b) => ({ Container: b.container_no, Type: b.size_group ?? '', Port: b.port ?? '', Booking: b.booking_ref ?? '', Consignee: b.consignee ?? '', Status: boxState(b).label, 'Last move': moveLabel(b.last_event), At: b.last_event_at ? fmtDateTime(b.last_event_at) : '', 'Free days left': b.free_left ?? '' }))
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-text">Boxes at my port</h1>
          <p className="text-fs-body text-text-muted">{me.agentName} · {me.ports.join(', ') || 'no port set'}{me.agreementRef ? ` · agreement ${me.agreementRef}` : ''}</p>
        </div>
        <CsvButton filename="kinetic-boxes-at-my-port" rows={csv} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Kinetic boxes here" value={all.length} note={`${all.filter((b) => b.fleet_status === 'available').length} empty in depot`} />
        <Kpi label="With consignees" value={withConsignee.length} note={late.length ? `${late.length} past free days` : 'None past free days'} tone={late.length ? 'warn' : undefined} />
        <Kpi label="Moves to report" value={toReport.length} note="Discharged or out full" />
        <Kpi label="Not matched" value={notMatched.length} tone={notMatched.length ? 'bad' : undefined} note={notMatched.length ? 'Kinetic did not accept a move' : 'All moves matched'} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 p-3">
            <input className={`${INPUT} max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search box, booking or consignee" aria-label="Search" />
          </div>
          {boxes === null ? <p className="p-5 text-fs-body text-text-muted">Loading…</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px]">
                <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Container</th><th className={TH}>Booking</th><th className={TH}>Consignee</th><th className={TH}>Status</th><th className={TH}>Last move</th><th className={`${TH} text-right`}>Free left</th><th className={TH} /></tr></thead>
                <tbody>
                  {list.map((b) => {
                    const st = boxState(b)
                    return (
                      <tr key={b.container_id} className="border-b border-border last:border-0">
                        <td className={`${TD} font-mono`}>{boxNo(b.container_no)}<span className="block font-sans text-fs-caption text-text-muted">{b.size_group} · {b.port}</span></td>
                        <td className={`${TD} font-mono`}>{b.booking_ref ?? ''}</td>
                        <td className={TD}>{b.consignee ?? ''}</td>
                        <td className={TD}><Chip variant={st.tone}>{st.label}</Chip>{b.move_pending && <span className="mt-1 block text-fs-caption text-text-muted">Your move is with Kinetic</span>}</td>
                        <td className={TD}>{moveLabel(b.last_event)}<span className="block font-mono text-fs-caption text-text-muted">{b.last_event_at ? fmtDateTime(b.last_event_at) : ''}</span></td>
                        <td className={`${TD} text-right font-mono ${(b.free_left ?? 0) < 0 ? 'text-chip-hold-fg' : ''}`}>{b.free_left ?? ''}</td>
                        <td className={`${TD} text-right`}><Button size="sm" variant="secondary" onClick={() => setPick({ no: b.container_no })}>Report move</Button></td>
                      </tr>
                    )
                  })}
                  {list.length === 0 && <tr><td colSpan={7} className="px-5 py-10 text-center text-fs-body text-text-muted">{all.length ? 'No box matches.' : 'No Kinetic boxes at your port.'}</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          <p className="border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">Only boxes at {me.ports.join(', ') || 'your ports'} show here. Free days are the consignee&apos;s; Kinetic bills detention.</p>
        </Card>
        <GateMoveForm pick={pick} onSent={() => { setPick(null); onSent() }} />
      </div>
      <MyRequests only={['gate_event', 'survey']} title="Gate moves I reported" refreshKey={bump} />
    </>
  )
}

function nowLocal() {
  const d = new Date(); const p = (n: number) => String(n).padStart(2, '0')
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` }
}

function GateMoveForm({ pick, onSent }: { /** the box pressed in the list */ pick: { no: string } | null; onSent: () => void }) {
  const n = nowLocal()
  const [f, setF] = useState({ no: '', event: 'gate_out_port', date: n.date, time: n.time, depot: '', condition: '', eir: '', note: '' })
  const [msg, setMsg] = useState({ text: '', ok: false })
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  useEffect(() => { if (pick) { setF((x) => ({ ...x, no: pick.no })); setMsg({ text: '', ok: false }) } }, [pick])
  const needsEir = EIR_MOVES.includes(f.event)
  const send = async () => {
    const no = f.no.trim().toUpperCase().replace(/\s/g, '')
    if (!no || !f.date || !f.time) { setMsg({ text: 'Type the box number, the date and the time.', ok: false }); return }
    if (needsEir && !f.eir.trim()) { setMsg({ text: 'This move needs the EIR. Upload it and type its name.', ok: false }); return }
    if (f.event === 'gate_in_depot' && !f.depot.trim()) { setMsg({ text: 'Type the depot the box came back to.', ok: false }); return }
    const at = new Date(`${f.date}T${f.time}:00`)
    if (Number.isNaN(at.getTime()) || at.getTime() > Date.now() + 10 * 60_000) { setMsg({ text: 'The move cannot be in the future.', ok: false }); return }
    const e = await call('kl_agent_report_gate_move', { p_container_no: no, p_event: f.event, p_event_at: at.toISOString(), p_depot_name: f.depot.trim() || null, p_condition: f.condition || null, p_eir_name: f.eir.trim() || null, p_note: f.note.trim() || null })
    if (e) { setMsg({ text: e, ok: false }); return }
    setMsg({ text: 'Sent. Kinetic checks it and moves the box.', ok: true })
    setF((x) => ({ ...x, no: '', eir: '', note: '', condition: '' }))
    onSent()
  }
  return (
    <Card className="space-y-3 p-4">
      <Title note="Kinetic checks it before the box moves">Report a gate move</Title>
      <Field label="Container" required><input className={`${INPUT} font-mono`} value={f.no} onChange={(e) => set('no', e.target.value)} placeholder="KLNU2001365" /></Field>
      <Field label="Move" required><select className={INPUT} value={f.event} onChange={(e) => set('event', e.target.value)}>{GATE_MOVES.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}</select></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Date" required><DateInput value={f.date} onChange={(v) => set('date', v)} aria-label="Date" /></Field>
        <Field label="Time" required><input type="time" className={INPUT} value={f.time} onChange={(e) => set('time', e.target.value)} /></Field>
      </div>
      {(f.event === 'gate_in_depot' || f.event === 'gate_out_depot') && <Field label="Depot" required={f.event === 'gate_in_depot'}><input className={INPUT} value={f.depot} onChange={(e) => set('depot', e.target.value)} /></Field>}
      {f.event === 'gate_in_depot' && (
        <Field label="Condition"><select className={INPUT} value={f.condition} onChange={(e) => set('condition', e.target.value)}><option value="">Not surveyed yet</option><option value="sound">Sound</option><option value="damaged">Damaged</option></select></Field>
      )}
      <Field label="EIR file name" required={needsEir} hint="The EIR itself goes to Kinetic by email for now."><input className={INPUT} value={f.eir} onChange={(e) => set('eir', e.target.value)} /></Field>
      <Field label="Note"><input className={INPUT} value={f.note} onChange={(e) => set('note', e.target.value)} /></Field>
      <Msg text={msg.text} ok={msg.ok} />
      <div className="flex justify-end"><Button onClick={send}>Send move</Button></div>
    </Card>
  )
}

function BookingRequests({ onSent, bump }: { onSent: () => void; bump: number }) {
  const [f, setF] = useState({ customer: '', pol: '', pod: '', qty: '1', type: '20GP', commodity: '', ready: '', weight: '', ref: '' })
  const [msg, setMsg] = useState({ text: '', ok: false })
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const send = async () => {
    if (!f.customer.trim() || !f.pol.trim() || !f.pod.trim() || !f.commodity.trim() || !f.ready || Number(f.qty) < 1) { setMsg({ text: 'Fill in the fields marked *.', ok: false }); return }
    const e = await call('kl_portal_request_booking', { p_payload: {
      direction: 'Export', customerName: f.customer.trim(), pol: f.pol.trim(), pod: f.pod.trim(), containerQty: String(Number(f.qty)), containerType: f.type,
      commodity: f.commodity.trim(), readyDate: f.ready, weightPerBoxKg: f.weight ? String(Number(f.weight)) : '', customerReference: f.ref.trim() || null } })
    if (e) { setMsg({ text: e, ok: false }); return }
    setMsg({ text: 'Sent. Kinetic confirms it with a booking number.', ok: true })
    setF({ customer: '', pol: '', pod: '', qty: '1', type: '20GP', commodity: '', ready: '', weight: '', ref: '' })
    onSent()
  }
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      <MyRequests only={['booking']} title="Booking requests I sent" refreshKey={bump} />
      <Card className="space-y-3 p-4">
        <Title note="For a shipper you canvassed; Kinetic confirms it">Request a booking</Title>
        <Field label="Shipper" required><input className={INPUT} value={f.customer} onChange={(e) => set('customer', e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Load port" required><input className={INPUT} value={f.pol} onChange={(e) => set('pol', e.target.value)} /></Field>
          <Field label="Discharge port" required><input className={INPUT} value={f.pod} onChange={(e) => set('pod', e.target.value)} /></Field>
          <Field label="Boxes" required><input className={INPUT} inputMode="numeric" value={f.qty} onChange={(e) => set('qty', e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="Type" required><select className={INPUT} value={f.type} onChange={(e) => set('type', e.target.value)}>{BOX_TYPES.map((t) => <option key={t} value={t}>{t.slice(0, 2)}&apos; {t.slice(2)}</option>)}</select></Field>
        </div>
        <Field label="Cargo" required><input className={INPUT} value={f.commodity} onChange={(e) => set('commodity', e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ready to load" required><DateInput value={f.ready} onChange={(v) => set('ready', v)} aria-label="Ready to load" /></Field>
          <Field label="Weight per box (kg)"><input className={INPUT} inputMode="numeric" value={f.weight} onChange={(e) => set('weight', e.target.value.replace(/[^\d.]/g, ''))} /></Field>
        </div>
        <Field label="Your reference"><input className={INPUT} value={f.ref} onChange={(e) => set('ref', e.target.value)} /></Field>
        <Note>No prices here. The rate comes from Kinetic sales.</Note>
        <Msg text={msg.text} ok={msg.ok} />
        <div className="flex justify-end"><Button onClick={send}>Send request</Button></div>
      </Card>
    </div>
  )
}

function HblChanges({ onSent, bump }: { onSent: () => void; bump: number }) {
  const [bks, setBks] = useState<AgentBooking[]>([])
  const [b, setB] = useState('')
  const [what, setWhat] = useState('')
  const [msg, setMsg] = useState({ text: '', ok: false })
  useEffect(() => { void rows<AgentBooking>('kl_agent_my_bookings').then((r) => { setBks(r.rows); if (r.error) setMsg({ text: r.error, ok: false }) }) }, [])
  const send = async () => {
    const pick = b || bks[0]?.booking_id
    if (!pick || !what.trim()) { setMsg({ text: 'Choose the booking and say what should change.', ok: false }); return }
    const e = await call('kl_portal_request', { p_type: 'hbl_change', p_booking: pick, p_payload: { note: what.trim() }, p_entity: null })
    if (e) { setMsg({ text: e, ok: false }); return }
    setMsg({ text: 'Sent to Kinetic.', ok: true }); setWhat(''); onSent()
  }
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      <MyRequests only={['hbl_change']} title="HBL changes I asked for" refreshKey={bump} />
      <Card className="space-y-3 p-4">
        <Title note="Kinetic amends the HBL and tells you">Ask for an HBL change</Title>
        <Field label="Booking" required>
          <select className={INPUT} value={b || bks[0]?.booking_id || ''} onChange={(e) => setB(e.target.value)}>
            {bks.map((x) => <option key={x.booking_id} value={x.booking_id}>{x.booking_ref}{x.hbl_no ? ` · HBL ${x.hbl_no}` : ''} · {x.pol} → {x.pod}</option>)}
          </select>
        </Field>
        <Field label="What should change" required><textarea className={INPUT} rows={4} value={what} onChange={(e) => setWhat(e.target.value)} /></Field>
        <Msg text={msg.text} ok={msg.ok} />
        <div className="flex justify-end"><Button onClick={send} disabled={!bks.length} why={bks.length ? undefined : 'No bookings to change'}>Send</Button></div>
      </Card>
    </div>
  )
}

const ST_LABEL: Record<AgentStatement['status'], string> = { sent: 'Waiting for your answer', finalised: 'Final', settled: 'Settled' }
const monthText = (m: string) => { const d = new Date(`${m.slice(0, 10)}T00:00:00`); return Number.isNaN(d.getTime()) ? m : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) }

function Statements({ me, list, onChange }: { me: PortalMe; list: AgentStatement[]; onChange: () => void }) {
  const [open, setOpen] = useState<string | null>(null)
  const s = list.find((x) => x.id === open)
  if (s) return <StatementDetail me={me} s={s} onBack={() => setOpen(null)} onChange={onChange} />
  return (
    <Card className="overflow-hidden">
      <div className="p-4 pb-2"><Title note="Kinetic sends one each month; answer each line">My statements</Title></div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px]">
          <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Statement</th><th className={TH}>Month</th><th className={`${TH} text-right`}>Lines</th><th className={`${TH} text-right`}>Net</th><th className={TH}>Status</th></tr></thead>
          <tbody>
            {list.map((x) => {
              const net = Number(x.kinetic_due) - Number(x.agent_due)
              return (
                <tr key={x.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-accent-tint" onClick={() => setOpen(x.id)}>
                  <td className={`${TD} font-mono`}><RowOpen onOpen={() => setOpen(x.id)}>{x.ref}</RowOpen></td>
                  <td className={TD}>{monthText(x.month)}</td>
                  <td className={`${TD} text-right font-mono`}>{x.lines}{x.disputed ? <span className="block text-fs-caption text-chip-customs-fg">{x.disputed} disputed</span> : null}</td>
                  <td className={`${TD} text-right font-mono`}>{x.currency} {num(Math.abs(net))}<span className="block font-sans text-fs-caption text-text-muted">{net >= 0 ? 'you pay Kinetic' : 'Kinetic pays you'}</span></td>
                  <td className={TD}><Chip variant={x.status === 'settled' ? 'delivered' : x.status === 'finalised' ? 'booked' : 'customs'}>{ST_LABEL[x.status]}</Chip></td>
                </tr>
              )
            })}
            {list.length === 0 && <tr><td colSpan={5} className="px-5 py-10 text-center text-fs-body text-text-muted">No statement yet. Kinetic sends one after the month closes.</td></tr>}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

function StatementDetail({ me, s, onBack, onChange }: { me: PortalMe; s: AgentStatement; onBack: () => void; onChange: () => void }) {
  const [lines, setLines] = useState<AgentLine[] | null>(null)
  const [msg, setMsg] = useState({ text: '', ok: false })
  const [dispute, setDispute] = useState<AgentLine | null>(null)
  const [noteFor, setNoteFor] = useState<AgentLine | null>(null)
  const [bal, setBal] = useState<KlSoaBalance | null>(null) // 26 Dec (SQL 3541): earlier months not settled, payments and what is left
  const load = useCallback(async () => {
    const r = await rows<AgentLine>('kl_agent_statement_lines', { p_settlement: s.id })
    setLines(r.rows); if (r.error) setMsg({ text: r.error, ok: false })
    const b = await klRpc('kl_settlement_balance', { p_settlement: s.id }); setBal(b.error || b.missing ? null : (b.data as KlSoaBalance))
  }, [s.id])
  useEffect(() => { void load() }, [load])
  const act = async (fn: string, args: Record<string, unknown>, done: string) => {
    const e = await call(fn, args)
    if (e) { setMsg({ text: e, ok: false }); return false }
    setMsg({ text: done, ok: true }); await load(); onChange(); return true
  }
  const all = lines ?? []
  const tot = all.reduce((t, l) => ({ c: t.c + Number(l.agent_collected ?? 0), k: t.k + Number(l.kinetic_due ?? 0), a: t.a + Number(l.agent_due ?? 0) }), { c: 0, k: 0, a: 0 })
  const net = tot.k - tot.a
  const owes = net >= 0 ? `You owe Kinetic` : `Kinetic owes you`
  const open = s.status === 'sent'
  const pending = all.filter((l) => l.agent_says === 'pending').length
  const disputes = all.filter((l) => l.agent_says === 'disputed')
  const csv = all.map((l) => ({ Booking: l.booking_ref ?? '', Side: l.side ?? '', What: l.what, 'You collected': l.agent_collected ?? '', 'Kinetic due': l.kinetic_due ?? '', 'Due to you': l.agent_due ?? '', 'Your answer': l.agent_says }))
  const pdf = async () => {
    const tab = window.open('', '_blank')
    try {
      const [{ pdf: render }, { createElement }, { KlSettlementDocument }, { loadInvoiceFonts }, { paperCompany }] = await Promise.all([
        import('@react-pdf/renderer'), import('react'), import('../../../lib/pdf/templates/KlSettlementDocument'), import('../../../lib/pdf/templates/InvoiceDocument'), import('../../../lib/agentPapers'),
      ])
      const fonts = await loadInvoiceFonts()
      const co = await paperCompany().catch(() => null)
      const block = co?.block ?? { legalName: '', addressLine: '', tel: '', email: '', website: '', gstin: '', pan: '', cin: '', registeredOffice: '', bankName: '', bankAccount: '', bankIfsc: '', tagline: '', taxLine: '' }
      const p = { company: { ...block, legalName: block.legalName || 'Kinetic Line', mark: 'KINETIC' }, agent: me.agentName ?? '', ref: s.ref, month: monthText(s.month), currency: s.currency, status: ST_LABEL[s.status], generatedOn: fmtDate(new Date()),
        rows: all.map((l) => [l.booking_ref ?? '', l.side ?? '', l.what, num(l.agent_collected), num(l.kinetic_due), num(l.agent_due)]),
        kineticDue: num(tot.k), agentDue: num(tot.a), net: num(Math.abs(net)), netText: owes }
      const blob = await render(createElement(KlSettlementDocument, { f: fonts, logo: co?.logoUrl ?? null, p }) as never).toBlob()
      logExport('pdf', `Agent statement ${s.ref}`)
      const href = URL.createObjectURL(blob)
      if (tab) tab.location.href = href; else window.open(href, '_blank')
    } catch (e) { tab?.close(); setMsg({ text: e instanceof Error ? e.message : 'Could not build the PDF.', ok: false }) }
  }
  return (
    <div className="space-y-4">
      <button className="text-fs-body text-accent" onClick={onBack}>‹ My statements</button>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2"><h1 className="font-mono text-xl font-semibold text-text">{s.ref}</h1><Chip variant={s.status === 'settled' ? 'delivered' : s.status === 'finalised' ? 'booked' : 'customs'}>{ST_LABEL[s.status]}</Chip></div>
          <p className="mt-1 text-fs-body text-text-muted">{me.agentName} · {monthText(s.month)} · {s.currency}{s.sent_at ? ` · sent ${fmtDate(s.sent_at)}` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CsvButton filename={`kinetic-statement-${s.ref}`} rows={csv} />
          <Button variant="secondary" onClick={() => void pdf()}>Download PDF</Button>
          {open && <Button disabled={!pending} why={pending ? undefined : 'Every line has your answer'} onClick={() => void act('kl_agent_confirm_statement', { p_settlement: s.id }, 'Statement confirmed. Kinetic finalises it.')}>Confirm statement</Button>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="You collected" value={`${s.currency} ${num(tot.c)}`} />
        <Kpi label="Due to Kinetic" value={`${s.currency} ${num(tot.k)}`} />
        <Kpi label="Due to you" value={`${s.currency} ${num(tot.a)}`} />
        <Kpi label={owes} value={`${s.currency} ${num(Math.abs(net))}`} tone={disputes.length ? 'warn' : undefined} note={disputes.length ? `${disputes.length} line${disputes.length > 1 ? 's' : ''} disputed` : pending ? `${pending} to answer` : 'All lines answered'} />
      </div>
      {bal && (bal.brought.length > 0 || bal.payments.length > 0) && <Card className="px-5 py-4 text-fs-body text-text"><h2 className="mb-2 font-semibold">Balance</h2><dl className="space-y-1">
        <div className="flex justify-between gap-4"><dt>This month</dt><dd className="tabular-nums">{num(bal.net)}</dd></div>
        {bal.brought.map((x) => <div key={x.id} className="flex justify-between gap-4"><dt>Not settled from {monthText(x.month)}</dt><dd className="tabular-nums">{num(Number(x.amount))}</dd></div>)}
        {bal.payments.map((x) => <div key={x.group} className="flex justify-between gap-4"><dt>{x.amount >= 0 ? 'You paid' : 'Paid to you'} on {fmtDate(x.on)}{x.ref ? `, ${x.ref}` : ''}</dt><dd className="tabular-nums">{num(-x.amount)}</dd></div>)}
        <div className="flex justify-between gap-4 border-t border-border pt-1.5 font-semibold"><dt>{bal.left > 0 ? 'You owe Kinetic' : bal.left < 0 ? 'Kinetic owes you' : 'Nothing to settle'}</dt><dd className="tabular-nums">{s.currency} {num(Math.abs(bal.left))}</dd></div></dl></Card>}
      <Msg text={msg.text} ok={msg.ok} />
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px]">
            <thead><tr className="border-b border-border bg-surface-head"><th className={TH}>Booking</th><th className={TH}>What</th><th className={`${TH} text-right`}>You collected</th><th className={`${TH} text-right`}>Kinetic due</th><th className={`${TH} text-right`}>Due to you</th><th className={TH}>Your answer</th></tr></thead>
            <tbody>
              {all.map((l) => (
                <tr key={l.line_id} className="border-b border-border last:border-0">
                  <td className={`${TD} font-mono`}>{l.booking_ref ?? ''}<span className="block font-sans text-fs-caption text-text-muted">{l.side ?? ''}</span></td>
                  <td className={TD}>{l.what}</td>
                  <td className={`${TD} text-right font-mono`}>{num(l.agent_collected)}</td>
                  <td className={`${TD} text-right font-mono`}>{num(l.kinetic_due)}</td>
                  <td className={`${TD} text-right font-mono`}>{num(l.agent_due)}</td>
                  <td className={TD}>
                    {l.agent_says === 'agreed' ? <Chip variant="delivered">Agreed</Chip> : l.agent_says === 'disputed' ? <Chip variant="customs">Disputed</Chip> : <Chip variant="booked">To answer</Chip>}
                    {open && l.agent_says !== 'agreed' && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <Button size="sm" variant="secondary" onClick={() => void act('kl_agent_answer_line', { p_line: l.line_id, p_agreed: true, p_note: null }, l.agent_says === 'disputed' ? 'Dispute withdrawn.' : 'Line agreed.')}>{l.agent_says === 'disputed' ? 'Withdraw dispute' : 'Agree'}</Button>
                        {l.agent_says === 'pending' && <Button size="sm" variant="secondary" onClick={() => setDispute(l)}>Dispute</Button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {lines !== null && all.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-fs-body text-text-muted">No lines on this statement.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      {disputes.map((l) => (
        <Card key={l.line_id} className="space-y-2 p-4">
          <Title note={l.dispute_at ? `Raised ${fmtDateTime(l.dispute_at)}` : undefined}>Dispute: {l.booking_ref ?? ''} {l.what}</Title>
          <p className="whitespace-pre-wrap text-fs-body text-text-2">{l.dispute_note}</p>
          {l.admin_reply ? <Note>Kinetic replied{l.replied_at ? ` on ${fmtDate(l.replied_at)}` : ''}: {l.admin_reply}</Note> : <p className="text-fs-caption text-text-muted">Waiting for Kinetic&apos;s reply.</p>}
          {open && <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => setNoteFor(l)}>Add a note</Button></div>}
        </Card>
      ))}
      <NoteModal open={!!dispute} title="Dispute this line" label="Why the line is wrong (what you have on your side)" onClose={() => setDispute(null)}
        onSend={(t) => act('kl_agent_answer_line', { p_line: dispute?.line_id, p_agreed: false, p_note: t }, 'Dispute sent to Kinetic.').then((ok) => { if (ok) setDispute(null); return ok })} />
      <NoteModal open={!!noteFor} title="Add a note to the dispute" label="Your note" onClose={() => setNoteFor(null)}
        onSend={(t) => act('kl_agent_dispute_note', { p_line: noteFor?.line_id, p_note: t }, 'Note added.').then((ok) => { if (ok) setNoteFor(null); return ok })} />
    </div>
  )
}

function NoteModal({ open, title, label, onClose, onSend }: { open: boolean; title: string; label: string; onClose: () => void; onSend: (t: string) => Promise<boolean> }) {
  const [t, setT] = useState('')
  const [e, setE] = useState('')
  return (
    <Modal open={open} onClose={onClose} title={title}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={async () => { if (!t.trim()) { setE('Type the reason.'); return } if (await onSend(t.trim())) { setT(''); setE('') } }}>Send</Button></>}>
      <Field label={label} required><textarea className={INPUT} rows={4} value={t} onChange={(x) => setT(x.target.value)} /></Field>
      <Msg text={e} />
    </Modal>
  )
}
