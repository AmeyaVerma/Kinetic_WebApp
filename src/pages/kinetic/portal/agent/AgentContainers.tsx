import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Loading } from '../../../../components/ui/Loading'
import { Banner, BTN, BTN_MAIN, Empty, MONO, PAGE_SIZE, PageHead, Pager, PCard, P_TD, P_TH, StatusChip, TabBar } from '../../../../components/portalShell/PortalShell'
import { loadBoxes, type AgentBox } from './agentApi'
import { boxNo, boxState, cleanNo, moveLabel } from './agentWords'
import { bookingPath, dayTime, useList, useTab } from './agentUtil'
import { FreeDays, RefLink } from './bits'

/** Rule 3: containers on the agent's own bookings, and the empty ones in the depot, which carry no customer's name. */
type Show = 'all' | 'mine' | 'empty'
export function AgentContainers({ canSend }: { canSend: boolean }) {
  useTab('Containers')
  const { rows, err } = useList(loadBoxes)
  const [show, setShow] = useState<Show>('all')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  if (!rows) return <Loading />
  const inTab = (b: AgentBox, t: Show) => t === 'all' || (t === 'mine') === !!b.ref
  const need = q.trim().toLowerCase()
  const shown = rows.filter((b) => inTab(b, show) && (!need || (!!cleanNo(need) && b.no.includes(cleanNo(need))) || [b.ref, b.consignee, b.depot].some((v) => (v ?? '').toLowerCase().includes(need))))
  const tabs: { key: Show; label: string }[] = [{ key: 'all', label: 'All' }, { key: 'mine', label: 'On your bookings' }, { key: 'empty', label: 'Empty at the depot' }]
  const newMove = (no: string) => `/agent/gate-moves/new?no=${no}`
  const note = (b: AgentBox) => (b.pending ? 'Your move is with Kinetic' : b.not_matched ? b.not_matched.replace(/^Not accepted/, 'Last move not accepted') : '')
  return (
    <>
      <PageHead title="Containers" note="Containers on your bookings, and empty Kinetic containers in the depot at your ports."
        actions={canSend ? <Link to="/agent/gate-moves/new" className={BTN_MAIN}>Report a move</Link> : undefined} />
      {err && <Banner tone="bad">{err}</Banner>}
      <TabBar value={show} onChange={(t) => { setShow(t); setPage(0) }} tabs={tabs.map((t) => ({ ...t, count: rows.filter((b) => inTab(b, t.key)).length }))} />
      <div className="mb-3 flex flex-wrap items-center gap-2"><input value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} placeholder="Search container, booking or consignee" aria-label="Search containers" className="ops-input w-full max-w-[320px]" /></div>
      <PCard pad={false}>
        {shown.length === 0 ? <Empty>{rows.length ? 'No containers match.' : 'No containers yet.'}</Empty> : (
          <>
            <div className="hidden overflow-x-auto lg:block"><table className="w-full">
              <thead className="bg-surface-head"><tr>
                <th className={P_TH}>Container</th><th className={`${P_TH} whitespace-nowrap`}>Port and depot</th><th className={P_TH}>Booking</th><th className={P_TH}>Consignee</th><th className={P_TH}>Status</th><th className={P_TH}>Last move</th><th className={P_TH}>Free days</th>{canSend && <th className={P_TH}><span className="sr-only">Report a move</span></th>}
              </tr></thead>
              <tbody>
                {shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((b) => (
                  <tr key={b.id} className="border-t border-row-line">
                    <td className={`${P_TD} whitespace-nowrap`}><span className={`${MONO} font-semibold`}>{boxNo(b.no)}</span><span className="block text-fs-caption text-text-muted">{b.size}</span></td>
                    <td className={`${P_TD} whitespace-nowrap`}>{b.port || '-'}{b.depot && <span className="block text-fs-caption text-text-muted">{b.depot}</span>}</td>
                    <td className={P_TD}>{b.ref ? <RefLink to={bookingPath(b.ref)}>{b.ref}</RefLink> : '-'}</td>
                    <td className={P_TD}>{b.consignee || '-'}</td>
                    <td className={P_TD}><StatusChip status={boxState(b.state)} />{note(b) && <span className={`mt-0.5 block max-w-[220px] text-fs-caption ${b.not_matched && !b.pending ? 'text-danger' : 'text-text-muted'}`}>{note(b)}</span>}</td>
                    <td className={P_TD}>{moveLabel(b.last_move) || '-'}{b.last_at && <span className="block text-fs-caption text-text-muted">{dayTime(b.last_at)}</span>}</td>
                    <td className={`${P_TD} whitespace-nowrap`}>{b.free_left == null ? '-' : <FreeDays left={b.free_left} />}</td>
                    {canSend && <td className={`${P_TD} text-right`}><Link to={newMove(b.no)} className={`${BTN} whitespace-nowrap`} aria-label={`Report a move for ${b.no}`}>Report move</Link></td>}
                  </tr>
                ))}
              </tbody>
            </table></div>
            <ul className="divide-y divide-row-line lg:hidden">
              {shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((b) => (
                <li key={b.id} className="px-5 py-3 text-[13px]">
                  <span className="flex items-start justify-between gap-2"><span className={`${MONO} font-semibold`}>{boxNo(b.no)}</span><StatusChip status={boxState(b.state)} /></span>
                  <span className="mt-1 block text-text-muted">{[b.size, b.port, b.depot].filter(Boolean).join(' · ')}</span>
                  {b.ref && <span className="block text-text-muted"><RefLink to={bookingPath(b.ref)}>{b.ref}</RefLink>{b.consignee && ` · ${b.consignee}`}</span>}
                  {b.last_move && <span className="block text-text-muted">{moveLabel(b.last_move)}, {dayTime(b.last_at)}</span>}
                  {note(b) && <span className={`block ${b.not_matched && !b.pending ? 'text-danger' : 'text-text-muted'}`}>{note(b)}</span>}
                  {(b.free_left != null || canSend) && <span className="mt-2 flex items-center justify-between gap-2"><FreeDays left={b.free_left} />{canSend && <Link to={newMove(b.no)} className={`${BTN} ml-auto`}>Report move</Link>}</span>}
                </li>
              ))}
            </ul>
            <Pager page={page} total={shown.length} onPage={setPage} />
          </>
        )}
      </PCard>
    </>
  )
}
