import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { doNotOut } from '../../lib/deliveryOrders'
import { lateBoxes, nvArriving15, nvPick, nvSailing15 } from '../../lib/klFigures'
import { useNvLists } from '../../lib/nvLists'
import { readKlBoxes } from '../../lib/klBoxesRead'
import { monthName } from '../../lib/simpleBookings'
import { loadAgentsOverview, loadUnsettled } from '../../pages/kinetic/klAgency'
import { loadNvBookings } from '../../pages/kinetic/klHomeData'
import { useAuthStore } from '../../store/useAuthStore'
import { useKlBlPending } from '../kinetic/KlBlPending'
import { Card } from '../ops/ui'
import { Pill } from '../ops/UrgentList'
import { addDays, plural, todayIso } from '../ops/format'
import { arrivingThisWeek, isLive, loadBookings, loadDocsIncomplete } from '../ops/data'
import { useDeliveryOrders } from '../ops/useDeliveryOrders'
import { MdNote, MdRow, MdRows, MdWait } from './MdRow'

/** BL pending: a view of the full NVOCC list. The short list of the MD view does not have it, so the address asks for the full one. */
export const NV_BL = '/nvocc?full=1&show=bl'
/** The extra cards of the MD view (memberships.md_parts, SQL 3704): agents and SOA, and what is going on in NVOCC and in forwarding. Counts only; every row opens the list it counts. */
export interface GoRow { key: string; title: string; sub?: string; n: number | null | undefined; to: string; bad?: boolean }

/** A row whose list could not be read says so; it is never shown as 0. */
export function CountRows({ rows }: { rows: GoRow[] }) {
  return <MdRows>{rows.map((r) => <MdRow key={r.key} to={r.to} title={r.title} sub={r.sub}
    end={r.n === undefined ? <span className="shimmer block h-6 w-9 rounded-chip" aria-busy="true" /> : <Pill tone={r.n === null ? 'muted' : r.n && r.bad ? 'danger' : r.n ? 'accent' : 'muted'}>{r.n === null ? 'Not read' : r.n}</Pill>} />)}</MdRows>
}

/** Read once, and again when the tab is shown. undefined while loading, null when it could not be read. */
export function useLoad<T>(read: () => Promise<T | null>): T | null | undefined {
  const [v, setV] = useState<T | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    const go = () => { if (document.visibilityState === 'visible') void read().then((x) => { if (live) setV((was) => x ?? was ?? null) }, () => { if (live) setV((was) => was ?? null) }) }
    go()
    document.addEventListener('visibilitychange', go)
    return () => { live = false; document.removeEventListener('visibilitychange', go) }
  }, [read])
  return v
}

export const readFreight = async () => { const l = await loadBookings(), live = l.filter(isLive), today = todayIso(); return { open: live.length, arriving: live.filter((b) => arrivingThisWeek(b, today)).length, papers: (await loadDocsIncomplete(live)).size } }
export function MdFreightCard() {
  const f = useLoad(readFreight), dos = useDeliveryOrders()
  const notOut = dos.data === undefined ? undefined : dos.data === null || dos.err ? null : dos.data.rows.filter(doNotOut).length
  return <Card title="Forwarding, what is going on" right={<Link className="ops-link" to="/freight">Freight bookings</Link>}>
    <div data-testid="md-freight"><CountRows rows={[
      { key: 'in', title: 'Arriving in the next 15 days', n: f && f.arriving, to: '/freight?view=arriving' },
      { key: 'do', title: 'DO not released', sub: 'Arrived, the DO is not out yet', n: notOut, to: '/delivery-orders?show=notout', bad: true },
      { key: 'docs', title: 'Papers missing', n: f && f.papers, to: '/freight?view=docs', bad: true },
    ]} /></div>
  </Card>
}

export function MdNvoccCard() {
  const company = useAuthStore((s) => s.activeCompanyId), today = todayIso()
  const list = useLoad(useCallback(async () => { const r = await loadNvBookings(company); return r.bookings.error ? null : r.bookings.rows }, [company]))
  const late = useLoad(readLate), bl = useKlBlPending(), words = useNvLists()
  const count = (w: 'sailing15' | 'arriving15', rule: typeof nvSailing15) => (words && list ? nvPick(list, words[w], (b) => rule(b, today)).length : words ? list as null | undefined : undefined)
  return <Card title="NVOCC, what is going on" right={<Link className="ops-link" to="/nvocc?show=open">NVOCC bookings</Link>}>
    <div data-testid="md-nvocc"><CountRows rows={[
      { key: 'out', title: 'Sailing in the next 15 days', n: count('sailing15', nvSailing15), to: '/nvocc?show=sailing15' },
      { key: 'in', title: 'Arriving in the next 15 days', n: count('arriving15', nvArriving15), to: '/nvocc?show=arriving15' },
      { key: 'bl', title: 'BL not released', sub: 'Not surrendered, released or handed in', n: bl.error ? null : bl.count?.n, to: NV_BL, bad: true },
      { key: 'late', title: 'Our containers late', sub: 'Past their free days, not back', n: late && late.size, to: '/free-days?tab=tracking&nf=over', bad: true },
    ]} /></div>
  </Card>
}
const readLate = async () => { const r = await readKlBoxes(); return r.rows ? lateBoxes(r.rows) : null }

const readAgents = async () => {
  const today = todayIso(), last = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7), [open, all] = await Promise.all([loadUnsettled(), loadAgentsOverview()])
  const make = open.filter((r) => r.state === 'not started' || r.state === 'draft' || r.state === 'no agreement'), owe = new Set(open.filter((r) => r.state === 'sent' || r.state === 'finalised').map((r) => r.agent_id))
  const ending = [...all.rows.values()].filter((a) => a.agreementEnds && a.agreementStatus === 'active' && a.agreementEnds.slice(0, 10) >= today && a.agreementEnds.slice(0, 10) <= addDays(today, 30))
  return { last, make: make.length, older: make.filter((r) => r.month.slice(0, 7) < last).length, owe: owe.size, ending: ending.length }
}
/** Our own ports have no agent, so they can never stand here: the database leaves them out (kl_agents_unsettled). An agent with bookings and no agreement counts as a statement to make. */
export function MdAgentsCard() {
  const a = useLoad(readAgents)
  return <Card title="Agents and SOA" right={<Link className="ops-link" to="/soa">Open SOA</Link>}>
    <div data-testid="md-agents">{a === undefined ? <MdWait /> : a === null ? <MdNote bad>The agents could not be read just now. Reload to try again.</MdNote> : <CountRows rows={[
      { key: 'make', title: `SOAs to make for ${monthName(a.last)}`, sub: a.older ? `${plural(a.older, 'more')} from earlier months` : undefined, n: a.make - a.older, to: '/soa/nvocc', bad: true },
      { key: 'owe', title: 'Agents who have not settled', sub: 'Months that are over', n: a.owe, to: '/soa/nvocc', bad: true },
      { key: 'end', title: 'Agreements ending in 30 days', n: a.ending, to: '/agents?list=agents' },
    ]} />}</div>
  </Card>
}
