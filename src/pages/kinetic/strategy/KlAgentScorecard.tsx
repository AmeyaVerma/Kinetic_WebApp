import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { agentCard, bookingDay, dayN, istToday, laneKey, portKey, avg } from './klStrategy'
import { Errors, Section, Tbl, Tile, dash, money, useStrategy } from './StrategyUi'

/**
 * Agent scorecard, a tab on a Kinetic agent's page (19 Dec). Everyone who opens the agent: bookings the agent canvasses (export and
 * import), bookings they handle at origin or POD, how quickly box moves are typed in after they happen, box turn at their ports,
 * detention past free days at their ports and how long BLs take after sailing. Admin only: agency commission per box from the
 * agreement, statement settlement days and the open statements.
 */
export function KlAgentScorecard({ agentId }: { agentId: string }) {
  const admin = useIsAdminView()
  const { data } = useStrategy(admin)
  const today = istToday()
  const agent = data?.agents.find((a) => a.id === agentId)
  const mine = useMemo(() => (data?.bookings ?? []).filter((b) => [b.canvassAgentId, b.originAgentId, b.podAgentId, b.nominatedById].includes(agentId)), [data, agentId])
  if (!data) return <p className="text-fs-body text-text-muted">Reading this agent's bookings…</p>
  // the agent's ports: from the agent record, else the ports of the bookings where they are the origin or POD agent
  const ports = agent?.ports.length ? agent.ports : [...new Set(mine.flatMap((b) => [b.originAgentId === agentId ? b.pol : '', b.podAgentId === agentId ? b.pod : '']).filter(Boolean))]
  const c = agentCard(agentId, data.bookings, data.marks, data.turns, ports)
  const podIds = new Set(data.bookings.filter((b) => b.podAgentId === agentId).map((b) => b.id))
  const dndHere = data.dnd.filter((r) => podIds.has(r.bookingId))
  const overNow = dndHere.filter((r) => r.over > 0 && !r.clockEnd).length
  const overDays = dndHere.reduce((s, r) => s + Math.max(0, r.over), 0)
  const billed = data.dndBilled.filter((x) => podIds.has(x.bookingId))
  const collected = billed.filter((x) => /paid|collected/i.test(x.status)).length
  // BL turnaround: HBL draft sent (export) or received from the origin agent (import) → HBL released or issued, on bookings they handle
  const handled = new Set(data.bookings.filter((b) => b.originAgentId === agentId || b.podAgentId === agentId).map((b) => b.id))
  const blDays = [...handled].flatMap((id) => {
    const t = data.ticks.filter((x) => x.bookingId === id)
    const from = t.find((x) => x.key === 'lc_hbl_draft_sent' || x.key === 'lc_hbl_draft_origin')?.day
    const to = t.find((x) => x.key === 'lc_hbl_released' || x.key === 'lc_hbl_issued')?.day
    return from && to && to >= from ? [dayN(to) - dayN(from)] : []
  })
  const agr = data.agreements.filter((a) => a.agentId === agentId && (a.status ?? '').toLowerCase() !== 'ended')
  const handledBoxes = mine.reduce((s, b) => s + b.boxes, 0)
  const sets = data.settlements.filter((s) => s.agentId === agentId)
  const setDays = sets.filter((s) => s.paidOn).map((s) => {
    const end = new Date(Date.UTC(Number(s.month.slice(0, 4)), Number(s.month.slice(5, 7)), 0)).toISOString().slice(0, 10)
    return Math.max(0, dayN(s.paidOn!) - dayN(end))
  })
  const open = sets.filter((s) => !/settled|paid/i.test(s.status))

  return (
    <div className="space-y-4" data-testid="kl-agent-scorecard">
      <Errors list={data.errors} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Bookings canvassed" value={c.canvassedExport + c.canvassedImport} sub={`${c.canvassedExport} export, ${c.canvassedImport} import, ${c.canvassedBoxes} boxes`} />
        <Tile label="Handled" value={c.originBookings + c.podBookings} sub={`${c.originBookings} as origin, ${c.podBookings} as POD agent`} />
        <Tile label="Nominated to us" value={c.nominated} sub="bookings this agent handed to Kinetic" />
        <Tile label="Reporting lag" value={dash(c.reportLagAvg, ' days')} sub={c.reportLagN ? `from the move to it being typed, ${c.reportLagN} box dates` : 'no box dates typed yet'} />
        <Tile label="Box turn at their ports" value={dash(c.turnAvg, ' days')} sub={c.turnN ? `${c.turnN} turns, ${ports.map(portKey).join(', ') || 'no port on file'}` : 'no turn recorded at their ports'} />
        <Tile label="Detention at their port" value={`${overDays} days`} sub={`${overNow} boxes past free days now; ${collected} of ${billed.length} bills collected`} tone={overNow ? 'warn' : undefined} />
        <Tile label="BL turnaround" value={dash(avg(blDays), ' days')} sub={blDays.length ? `HBL draft to HBL released, ${blDays.length} bookings` : 'no BL dates on their bookings yet'} />
        <Tile label="Carrier confirmation" value={dash(c.confirmLag, ' h')} sub="median, their bookings" />
        {admin && agr.map((a, i) => <Tile key={i} admin label="Agency commission" value={a.value == null ? '—' : money(a.value, a.currency ?? 'USD')} sub={`${a.basis ?? 'per booking'}${handledBoxes ? `, about ${money(Math.round(((a.value ?? 0) * mine.length) / handledBoxes), a.currency ?? 'USD')} a box` : ''}`} />)}
        {admin && !agr.length && <Tile admin label="Agency commission" value="—" sub="no agreement entered" />}
        {admin && <Tile admin label="Settlement days" value={dash(avg(setDays))} sub={sets.length ? `month end to paid, ${open.length} statements open` : 'no statements yet'} />}
      </div>
      <Section title={`Their bookings (${mine.length})`}>
        <Tbl head={['Booking', 'Sails', 'Lane', 'Role', 'Boxes']} right={[4]}
          rows={[...mine].sort((a, b) => bookingDay(b).localeCompare(bookingDay(a))).slice(0, 100).map((b) => [
            <Link className="text-accent hover:underline" to={`/nvocc/${b.ref}`}>{b.ref}</Link>, b.etd ?? '—', laneKey(b),
            [b.canvassAgentId === agentId && 'canvassed', b.originAgentId === agentId && 'origin', b.podAgentId === agentId && 'POD', b.nominatedById === agentId && 'nominated'].filter(Boolean).join(', '), b.boxes])} />
      </Section>
      <p className="text-fs-caption text-text-muted">Counts from Kinetic NVOCC bookings only, as of {today}. Most of the 62 older bookings have no agent yet, so these numbers grow as agents are entered.</p>
    </div>
  )
}
