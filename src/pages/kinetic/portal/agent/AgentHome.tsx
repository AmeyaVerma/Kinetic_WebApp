import { byEta } from '../../../../lib/etaOrder'
import { Link } from 'react-router-dom'
import type { ReactNode } from 'react'
import { InHero } from '../../../../components/ui/heroSlot'
import { HeroFigures } from '../../../../components/ui/rksCards'
import { Loading } from '../../../../components/ui/Loading'
import { Banner, BTN, BTN_MAIN, Empty, LINK, MONO, PageHead, PCard, ROWS } from '../../../../components/portalShell/PortalShell'
import { loadDocAsks, openAsks } from '../../../../components/portalShell/portalApi'
import type { PortalMe } from '../klPortal'
import { loadMoves, loadSoas, toCollect, type AgentBooking } from './agentApi'
import { boxNo, monthText, moveLabel, movesToRedo, routeText } from './agentWords'
import { BookingTable } from './AgentBookings'
import { MoveList } from './AgentMoves'
import { bookingPath, day, localDay, useList, useTab } from './agentUtil'

const SHOW = 5
const RECENT = 30 * 86_400_000

/** Home: what waits for the agent, then the plain list of bookings. */
export function AgentHome({ me, bookings, sees }: { me: PortalMe; bookings: AgentBooking[]; sees: { bookings: boolean; gate: boolean; soa: boolean; collect: boolean; send: boolean; write: boolean } }) {
  useTab('Home')
  const moves = useList(sees.gate ? loadMoves : null)
  const soas = useList(sees.soa ? loadSoas : null)
  const asks = useList(loadDocAsks)
  const today = localDay(), week = localDay(new Date(Date.now() + 7 * 86_400_000)), now = Date.now()
  const open = bookings.filter((b) => !b.closed)
  const arriving = open.filter((b) => b.eta && b.eta.slice(0, 10) >= today && b.eta.slice(0, 10) <= week)
  const collect = sees.collect ? bookings.filter(toCollect) : []
  const redo = movesToRedo(moves.rows ?? [], now)
  const papers = openAsks(asks.rows ?? [])
  const changed = (soas.rows ?? []).filter((s) => s.status === 'Changed' && now - new Date(s.decided_at ?? s.sent_at).getTime() < RECENT)
  const n = collect.length + redo.length + papers.length + changed.length
  const ready = moves.rows && soas.rows && asks.rows
  const more = (all: number, to: string) => (all > SHOW ? <li className="px-5 py-3"><Link to={to} className={LINK}>See all {all}</Link></li> : null)
  return (
    <>
      <PageHead title={`Welcome, ${me.agentName ?? 'agent'}`} note={me.ports.length ? `Your ports with Kinetic Line: ${me.ports.join(', ')}` : 'Your bookings with Kinetic Line'} />
      <InHero>
        <HeroFigures testId="agent-figures" items={[
          ...(sees.bookings ? [{ label: 'Open bookings', value: open.length, to: '/agent/bookings' }] : []),
          { label: 'Waiting for you', value: ready ? n : undefined },
          ...(sees.bookings ? [{ label: 'Arriving in 7 days', value: arriving.length, to: '/agent/bookings' }] : []),
          ...(sees.gate ? [{ label: 'Moves with Kinetic', value: moves.rows?.filter((m) => m.status === 'Waiting').length, to: '/agent/gate-moves' }] : []),
        ]} />
      </InHero>
      {[moves.err, soas.err, asks.err].filter((x, i, a) => x && a.indexOf(x) === i).map((e) => <Banner key={e} tone="bad">{e}</Banner>)}
      <div className="space-y-4">
        <PCard title="Waiting for you" pad={false}>
          {!ready ? <Loading /> : n === 0 ? <Empty>Nothing waits for you.</Empty> : (
            <ul className={ROWS} data-testid="agent-waiting">
              {collect.slice(0, SHOW).map((b) => (
                <Todo key={b.id} title={<>Freight to collect on <span className={MONO}>{b.ref}</span></>} note={<>{routeText(b.pol, b.final_place || b.pod)} · <span className="whitespace-nowrap">ETA {day(b.eta)}</span></>}
                  action={<Link to={bookingPath(b.ref)} className={BTN_MAIN}>{sees.send ? 'Mark collected' : 'Open'}</Link>} />
              ))}
              {more(collect.length, '/agent/bookings?show=collect')}
              {redo.slice(0, SHOW).map((m) => (
                <Todo key={m.id} title={<>Move not accepted: <span className={MONO}>{boxNo(m.no)}</span></>} note={`${moveLabel(m.event)}${m.reason ? `. ${m.reason}` : ''}`}
                  action={<Link to={sees.send ? `/agent/gate-moves/new?no=${m.no}&event=${m.event}` : '/agent/gate-moves'} className={BTN}>{sees.send ? 'Send again' : 'Open'}</Link>} />
              ))}
              {more(redo.length, '/agent/gate-moves')}
              {papers.slice(0, SHOW).map((a) => (
                <Todo key={a.id} title={`Kinetic asks for: ${a.docType}`} note={<>{a.ref ? <span className={MONO}>{a.ref}</span> : 'General'}{a.dueOn && <> · <span className={a.dueOn < today ? 'font-semibold text-danger' : ''}>send by {day(a.dueOn)}</span></>}</>}
                  action={<Link to={`/agent/messages?thread=${encodeURIComponent(a.threadId)}`} className={BTN}>{sees.write ? 'Send the file' : 'Open'}</Link>} />
              ))}
              {more(papers.length, '/agent/messages')}
              {changed.slice(0, SHOW).map((s) => (
                <Todo key={s.id} title={`Kinetic corrected your SOA for ${monthText(s.month)}`} note={s.our_note ?? 'Open the corrected SOA.'}
                  action={<Link to="/agent/soa" className={BTN}>Open</Link>} />
              ))}
            </ul>
          )}
        </PCard>
        {sees.bookings ? (
          <PCard title="Bookings" actions={<Link to="/agent/bookings" className={LINK}>See all</Link>} pad={false}>
            {open.length === 0 ? <Empty>No open bookings right now.</Empty> : <BookingTable rows={byEta(open, (b) => b.eta).slice(0, 10)} />}
          </PCard>
        ) : (
          <PCard title="Gate moves" actions={<Link to="/agent/gate-moves" className={LINK}>See all</Link>} pad={false}>
            {moves.rows?.length ? <MoveList moves={moves.rows.slice(0, 10)} /> : <Empty>No gate moves reported yet.</Empty>}
          </PCard>
        )}
      </div>
    </>
  )
}

function Todo({ title, note, action }: { title: ReactNode; note: ReactNode; action: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
      <div className="min-w-0 flex-1 max-sm:basis-full"><p className="text-[13px] font-semibold">{title}</p><p className="text-[13px] text-text-muted">{note}</p></div>
      {action}
    </li>
  )
}
