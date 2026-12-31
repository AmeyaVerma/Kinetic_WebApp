import { byEta } from '../../../../lib/etaOrder'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Loading } from '../../../../components/ui/Loading'
import { DateInput } from '../../../../components/ui/DateInput'
import { portalBucket, portalStatus } from '../../../../lib/portalStatus'
import { notePortal } from '../../../../components/portalShell/portalApi'
import { Banner, BTN, BTN_MAIN, Empty, MONO, PAGE_SIZE, PageHead, Pager, PCard, P_TD, P_TH, ROWS, StatusChip, TabBar } from '../../../../components/portalShell/PortalShell'
import { loadBooking, say, sendCollected, toCollect, type AgentBooking, type AgentBookingDetail } from './agentApi'
import { boxNo, boxState, moveLabel, routeText, typedAmount } from './agentWords'
import { amountText, bookingPath, BOX, day, localDay, useTab } from './agentUtil'
import { BoxCount, DocButton, Field, FreeDays, RefLink, ReleaseChip, Say } from './bits'

/** Rule 2: the bookings where this agent is the POL or the POD agent. */
const statusOf = (b: AgentBooking) => portalStatus({ statusText: b.status, onHold: b.on_hold }, 'kinetic')
const END: Record<AgentBooking['end'], string> = { POL: 'Loading port', POD: 'Discharge port', Both: 'Both ports' }
const vessel = (b: AgentBooking) => [b.vessel, b.voyage].filter(Boolean).join(' ') || '-'

type Show = 'all' | 'active' | 'arriving' | 'collect' | 'closed'
export function AgentBookings({ rows, seesCollect }: { rows: AgentBooking[]; seesCollect: boolean }) {
  useTab('Bookings')
  const [params] = useSearchParams()
  const [show, setShow] = useState<Show>(params.get('show') === 'collect' && seesCollect ? 'collect' : 'all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const inTab = (b: AgentBooking, t: Show) => {
    if (t === 'all') return true
    if (t === 'collect') return toCollect(b)
    const k = b.closed ? 'closed' : portalBucket(statusOf(b))
    return t === 'closed' ? k === 'closed' || k === 'delivered' || k === 'other' : k === t
  }
  const need = q.trim().toLowerCase()
  const shown = byEta(rows, (b) => b.eta).filter((b) => inTab(b, show) && (!need || [b.ref, b.vessel, ...(b.bl_numbers ?? [])].some((v) => (v ?? '').toLowerCase().includes(need))))
  const tabs: { key: Show; label: string }[] = [{ key: 'all', label: 'All' }, { key: 'active', label: 'Active' }, { key: 'arriving', label: 'Arrived' },
    ...(seesCollect ? [{ key: 'collect' as const, label: 'Freight to collect' }] : []), { key: 'closed', label: 'Closed' }]
  return (
    <>
      <PageHead title="Bookings" note="Every Kinetic booking you handle at the loading or the discharge port." />
      <TabBar value={show} onChange={(t) => { setShow(t); setPage(0) }} tabs={tabs.map((t) => ({ ...t, count: rows.filter((b) => inTab(b, t.key)).length }))} />
      <div className="mb-3 flex flex-wrap items-center gap-2"><input value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} placeholder="Search booking, BL or vessel" aria-label="Search bookings" className="ops-input w-full max-w-[320px]" /></div>
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>{rows.length ? 'No bookings match.' : 'No bookings yet.'}</Empty> : (
          <><BookingTable rows={shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)} /><Pager page={page} total={shown.length} onPage={setPage} /></>
        )}
      </PCard>
    </>
  )
}

export function BookingTable({ rows }: { rows: AgentBooking[] }) {
  const go = useNavigate()
  return (
    <>
      <div className="hidden overflow-x-auto lg:block"><table className="w-full">
        <thead className="bg-surface-head"><tr>
          <th className={P_TH}>Booking</th><th className={P_TH}>Route</th><th className={P_TH}>Vessel</th><th className={P_TH}>Containers</th><th className={P_TH}>ETD</th><th className={P_TH}>ETA</th><th className={P_TH}>Status</th><th className={P_TH}>Cargo release</th>
        </tr></thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id} className="cursor-pointer border-t border-row-line hover:bg-surface-head" onClick={() => go(bookingPath(b.ref))}>
              <td className={P_TD}><RefLink to={bookingPath(b.ref)}>{b.ref}</RefLink>{!!b.bl_numbers?.length && <span className="block text-fs-caption text-text-muted">BL {b.bl_numbers.join(', ')}</span>}</td>
              <td className={P_TD}>{routeText(b.pol, b.final_place || b.pod)}</td>
              <td className={P_TD}>{vessel(b)}</td>
              <td className={P_TD}><BoxCount n={b.boxes} text={b.box_text} /></td>
              <td className={`${P_TD} whitespace-nowrap`}>{day(b.etd)}</td>
              <td className={`${P_TD} whitespace-nowrap`}>{day(b.eta)}</td>
              <td className={P_TD}><StatusChip status={statusOf(b)} /></td>
              <td className={P_TD}><ReleaseChip release={b.release} /></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <ul className="divide-y divide-row-line lg:hidden">
        {rows.map((b) => (
          <li key={b.id}><Link to={bookingPath(b.ref)} className="block px-5 py-3">
            <span className="flex items-start justify-between gap-2"><span className={`${MONO} font-semibold`}>{b.ref}</span><StatusChip status={statusOf(b)} /></span>
            <span className="mt-1 block text-[13px] text-text-muted">{routeText(b.pol, b.final_place || b.pod)}</span>
            <span className="block text-[13px] text-text-muted"><BoxCount n={b.boxes} text={b.box_text} /> · ETA {day(b.eta)}</span>
            {b.release && <span className="mt-1.5 flex flex-wrap items-center gap-2 text-[13px] text-text-muted">Cargo release <ReleaseChip release={b.release} /></span>}
          </Link></li>
        ))}
      </ul>
    </>
  )
}

/** One booking. */
export function AgentBookingPage({ canSend, canAsk, canCollect, seesCollect, onChanged }: { canSend: boolean; canAsk: boolean; canCollect: boolean; seesCollect: boolean; onChanged: () => void }) {
  const { ref = '' } = useParams()
  useTab(ref)
  const [b, setB] = useState<AgentBookingDetail | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const [docErr, setDocErr] = useState('')
  const [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    loadBooking(ref).then((x) => { if (live) { setB(x); setErr(''); if (x) notePortal('Opened shipment', x.ref) } }).catch((e: unknown) => { if (live) { setErr(say(e, 'Could not load the booking.')); setB((old) => old ?? null) } })
    return () => { live = false }
  }, [ref, n])
  const back = { to: '/agent/bookings', label: 'All bookings' }
  if (b === undefined) return <Loading />
  if (!b) return <><PageHead title={ref} back={back} /><PCard><Empty>{err || 'That booking was not found.'}</Empty></PCard></>
  const facts: [string, string | null][] = [
    ['Shipper', b.shipper], ['Consignee', b.consignee], ['Port of loading', b.pol], ['Port of discharge', b.pod], ['Final destination', b.final_place], ['Vessel and voyage', vessel(b)],
    ['ETD', day(b.etd)], ['ETA', day(b.eta)], ['BL number', b.bl_numbers?.join(', ') || null], ['Containers', b.box_text || String(b.boxes || '-')], ['You are the agent at', END[b.end] ?? null],
  ]
  const boxes = b.containers ?? [], docs = b.docs ?? []
  return (
    <>
      <PageHead title={b.ref} back={back} note={routeText(b.pol, b.final_place || b.pod)}
        actions={<div className="flex flex-wrap items-center gap-2"><StatusChip status={statusOf(b)} />
          {canAsk && !b.closed && <Link to={`/agent/requests/bl-change?ref=${encodeURIComponent(b.ref)}`} className={BTN}>Ask for a BL change</Link>}
          {canSend && <Link to={`/agent/messages?ref=${encodeURIComponent(b.ref)}`} className={BTN}>Message Kinetic</Link>}</div>} />
      {err && <Banner tone="bad">{err}</Banner>}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <PCard title="Booking details">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              {facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-fs-caption uppercase tracking-wide text-text-muted">{k}</dt><dd className="whitespace-pre-line break-words text-[13px]">{v || '-'}</dd></div>)}
            </dl>
          </PCard>
          <PCard title="Containers" pad={false}>
            {boxes.length === 0 ? <Empty>No containers listed yet.</Empty> : (
              <ul className={ROWS}>
                {boxes.map((c) => (
                  <li key={c.no} className="px-5 py-3 text-[13px] text-text-muted">
                    <span className="flex items-start justify-between gap-2"><span className={`${MONO} font-semibold text-text`}>{boxNo(c.no)}</span><StatusChip status={boxState(c.state)} /></span>
                    <span className="flex items-start justify-between gap-2"><span>{[c.size, c.seal && `Seal ${c.seal}`].filter(Boolean).join(' · ') || '-'}</span><FreeDays left={c.free_left} /></span>
                    {c.last_move && <span className="block">{moveLabel(c.last_move)}, {day(c.last_at)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </PCard>
        </div>
        <div className="flex min-w-0 flex-col gap-4 max-lg:order-first">
          {b.release && (
            <PCard title="Cargo release">
              <div data-testid="release-sign"><ReleaseChip release={b.release} /></div>
              <p className="mt-2 text-[13px] text-text-muted">{b.release === 'Hold' ? 'Do not release the cargo yet.' : b.release === 'Original' ? 'Release the cargo only when you have received the original BL.' : 'You can release the cargo.'}</p>
            </PCard>
          )}
          {seesCollect && b.collect && <CollectCard b={b} canCollect={canCollect} onDone={() => { setN((x) => x + 1); onChanged() }} />}
          <PCard title="Documents" pad={false}>
            {docErr && <div className="px-5 pt-3"><Say err={docErr} /></div>}
            {docs.length === 0 ? <Empty>No documents sent yet.</Empty> : (
              <ul className={ROWS}>
                {docs.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1"><p className="text-[13px] font-medium">{d.kind === 'BL' ? 'BL copy' : 'TDR'}</p><p className="break-words text-fs-caption text-text-muted">{d.name}<span className="block">{day(d.sent_at)}</span></p></div>
                    <DocButton id={d.id} name={d.name} onError={setDocErr} />
                  </li>
                ))}
              </ul>
            )}
          </PCard>
        </div>
      </div>
    </>
  )
}

const CURRENCIES = ['USD', 'INR', 'AED', 'EUR']
/** Rule 8: the agent marks the freight collected, with the amount and the date. It counts for the release at once. */
function CollectCard({ b, canCollect, onDone }: { b: AgentBookingDetail; canCollect: boolean; onDone: () => void }) {
  const c = b.collect
  const [f, setF] = useState({ amount: '', currency: c?.currency || 'USD', on: localDay(), note: '' })
  const [st, setSt] = useState<{ busy?: boolean; err?: string; sure?: boolean }>({})
  const set = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setSt({}) }
  const amount = typedAmount(f.amount)
  const money = useMemo(() => [...new Set([...(c?.currency ? [c.currency] : []), ...CURRENCIES])], [c?.currency])
  if (!c) return null
  if (c.state === 'Collected') return (
    <PCard title="Freight">
      <StatusChip status={{ label: 'Collected', tone: 'green' }} />
      <p className="mt-2 text-[13px] text-text-muted">{c.amount != null ? `${amountText(c.amount, c.currency)} on ` : 'On '}{day(c.on)}. To correct it, write us a message.</p>
    </PCard>
  )
  const check = () => {
    if (!f.amount.trim() || amount === 0) return setSt({ err: 'Type the amount you collected.' })
    if (!(amount > 0)) return setSt({ err: 'Type the amount like 1250.50, with a point before the cents.' })
    if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return setSt({ err: 'Type the amount with two decimals at most.' })
    if (!f.on || f.on > localDay()) return setSt({ err: 'Give the day you collected it. It cannot be in the future.' })
    setSt({ sure: true })
  }
  const send = async () => {
    setSt({ busy: true, sure: true })
    try { await sendCollected({ ref: b.ref, amount, currency: f.currency, on: f.on, note: f.note }); setSt({}); onDone() } catch (e) { setSt({ err: say(e, 'Could not send.') }) }
  }
  return (
    <PCard title="Freight to collect">
      <div data-testid="collect" className="grid gap-3">
        <p className="text-[13px] text-text-muted">You collect the freight on this booking{c.amount != null ? `: ${amountText(c.amount, c.currency)}` : ''}.</p>
        {canCollect && (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
              <Field label="Amount" need><input className={BOX} inputMode="decimal" maxLength={16} value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.,]/g, ''))} /></Field>
              <Field label="Currency" need><select className={BOX} value={f.currency} onChange={(e) => set('currency', e.target.value)}>{money.map((x) => <option key={x}>{x}</option>)}</select></Field>
            </div>
            <Field label="Collected on" need><DateInput value={f.on} max={localDay()} onChange={(v) => set('on', v)} className="mt-1" inputClassName="ops-input" aria-label="Collected on" /></Field>
            <Field label="Note"><input className={BOX} maxLength={300} value={f.note} onChange={(e) => set('note', e.target.value)} /></Field>
            <Say err={st.err} />
            {st.sure ? (
              <div className="grid gap-2" role="status">
                <p className="text-[13px] font-medium">Collected {amountText(amount, f.currency)} on {day(f.on)}? You cannot take this back here.</p>
                <div className="flex gap-2"><button type="button" disabled={st.busy} className={BTN_MAIN} onClick={() => void send()}>{st.busy ? 'Sending…' : 'Yes, collected'}</button><button type="button" disabled={st.busy} className={BTN} onClick={() => setSt({})}>Cancel</button></div>
              </div>
            ) : <div><button type="button" className={BTN_MAIN} onClick={check}>Collected</button></div>}
          </>
        )}
      </div>
    </PCard>
  )
}
