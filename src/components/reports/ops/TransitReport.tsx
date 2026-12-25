import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Panel, RankBars, Tile, VIZ } from './Charts'
import { ReportTable, type Col } from './ReportTable'
import { scoped, type Scope } from './ReadyReports'
import { fyLabel, type OpsRow } from './opsReportData'
import { todayIso } from '../../ops/format'
import { groupTransit, summary, transitOf } from './transit'

/**
 * RKS (19 Dec): the Transit time tab in Reports. For the bookings in the page's choice (year, month range by booking date,
 * Import/Export, customer, agent, line, POL, POD) plus a lane picked here: each shipping line used, its bookings, and the average,
 * fastest and slowest days from sailing at the POL to arrival at the POD. Planned dates (POL ETD, POD ETA) are used until staff
 * fill in the actual ones (on-board date once it has passed, actual arrival); each booking says which dates it used.
 * Operations only: no money is read or shown.
 */
const dmy = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—')
const daysTxt = (n: number | null) => (n == null ? '—' : `${n} day${n === 1 ? '' : 's'}`)

export function TransitReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const [lane, setLane] = useState('')
  const [byLane, setByLane] = useState(false)
  const [plannedOnly, setPlannedOnly] = useState(false)

  const inScope = useMemo(() => scoped(rows, scope), [rows, scope])
  const lanes = useMemo(() => [...new Set(inScope.map((r) => r.lane))].sort((a, b) => a.localeCompare(b)), [inScope])
  const chosen = useMemo(() => (lane ? inScope.filter((r) => r.lane === lane) : inScope), [inScope, lane])
  const { rows: tr, missing } = useMemo(
    () => transitOf(chosen.map((r) => ({ id: r.id, ref: r.ref, line: r.line, lane: r.lane, vessel: r.vessel, direction: r.direction, handling: r.handling, etd: r.etd, eta: r.eta, onBoard: r.dsrOnBoard, arrived: r.arrived })), todayIso(), plannedOnly),
    [chosen, plannedOnly],
  )
  const sum = summary(tr)
  const groups = useMemo(() => groupTransit(tr, byLane), [tr, byLane])

  const sub = [
    `${fyLabel(scope.fy)}, bookings by booking date${lane ? ` · Lane: ${lane}` : ''}`,
    plannedOnly ? 'Planned dates only: POL ETD to POD ETA.' : 'POL ETD to POD ETA, with the on-board date (once passed) and the actual arrival used where staff filled them in.',
  ]
  const groupCols: Col[] = [
    { key: 'line', label: 'Line' },
    ...(byLane ? [{ key: 'lane', label: 'Lane' }] : [{ key: 'lanes', label: 'Lanes', num: true }]),
    { key: 'bookings', label: 'Bookings', num: true },
    { key: 'avg', label: 'Average days', num: true },
    { key: 'fastest', label: 'Fastest days', num: true },
    { key: 'slowest', label: 'Slowest days', num: true },
    ...(plannedOnly ? [] : [{ key: 'actual', label: 'Actual dates', num: true }, { key: 'partActual', label: 'Part actual', num: true }, { key: 'planned', label: 'Planned dates', num: true }]),
  ]
  const groupRows = groups.map((g) => ({ ...g }) as unknown as Record<string, string | number>)
  const listRows = tr.map((r) => ({
    id: r.id, ref: r.ref, line: r.line, lane: r.lane, vessel: r.vessel || '—', direction: r.direction || '—',
    sailed: r.sailed, sailedTxt: `${dmy(r.sailed)} ${r.sailedActual ? '(on board)' : '(ETD)'}`,
    arrived: r.arrived, arrivedTxt: `${dmy(r.arrived)} ${r.arrivedActual ? '(arrived)' : '(ETA)'}`,
    days: r.days, used: r.used,
  }))
  const listCols: Col[] = [
    { key: 'ref', label: 'Booking', render: (r) => <Link className="text-accent hover:underline" to={`/freight/${r.id}`}>{r.ref}</Link> },
    { key: 'line', label: 'Line' }, { key: 'lane', label: 'Lane' }, { key: 'vessel', label: 'Vessel' }, { key: 'direction', label: 'Import / Export' },
    { key: 'sailedTxt', label: 'Sailed', sortKey: 'sailed' }, { key: 'arrivedTxt', label: 'Arrived', sortKey: 'arrived' },
    { key: 'days', label: 'Transit days', num: true }, { key: 'used', label: 'Dates used' },
  ]
  const today = todayIso()
  const missingRows = missing.map((x) => ({ ...x, dsrOnBoardPassed: !!x.onBoard && x.onBoard <= today })).map((m) => ({
    id: m.id, ref: m.ref, line: m.line || '—', lane: m.lane, etd: dmy(m.etd), eta: dmy(m.eta),
    why: !m.eta && !m.arrived ? 'No ETA' : !m.etd && !(m.dsrOnBoardPassed) ? 'No ETD' : 'Arrival is not after sailing',
  }))
  const missingCols: Col[] = [
    { key: 'ref', label: 'Booking', render: (r) => <Link className="text-accent hover:underline" to={`/freight/${r.id}`}>{r.ref}</Link> },
    { key: 'line', label: 'Line' }, { key: 'lane', label: 'Lane' }, { key: 'etd', label: 'ETD' }, { key: 'eta', label: 'ETA' }, { key: 'why', label: 'Why left out' },
  ]
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text'
  const seg = (on: boolean) => `rounded px-3 py-1 ${on ? 'bg-accent-tint text-accent' : 'text-text-2'}`

  return (
    <div className="space-y-4" data-testid="transit-report">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Lane" value={lane} onChange={(e) => setLane(e.target.value)} className={`max-w-[18rem] ${sel}`}>
          <option value="">All lanes</option>
          {lanes.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]" role="group" aria-label="Dates">
          <button type="button" onClick={() => setPlannedOnly(false)} aria-pressed={!plannedOnly} className={seg(!plannedOnly)}>Actual where filled</button>
          <button type="button" onClick={() => setPlannedOnly(true)} aria-pressed={plannedOnly} className={seg(plannedOnly)}>Planned only</button>
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile label="Average transit" value={daysTxt(sum.avg)} sub={`${sum.bookings} of ${chosen.length} bookings have both dates`} color={VIZ[2]} />
        <Tile label="Fastest" value={daysTxt(sum.fastest)} color={VIZ[1]} />
        <Tile label="Slowest" value={daysTxt(sum.slowest)} color={VIZ[3]} />
        <Tile label="Lines used" value={sum.lines} color={VIZ[0]} />
        <Tile label="On actual dates" value={plannedOnly ? '—' : sum.actual} sub={plannedOnly ? 'planned dates only' : `${sum.partActual} more use one actual date`} color={VIZ[6]} />
      </div>

      <ReportTable title={`Transit time by line${byLane ? ' and lane' : ''} ${fyLabel(scope.fy)}`} subtitle={sub} cols={groupCols} rows={groupRows} sort={{ col: 'bookings', desc: true }}
        empty="No booking in this choice has both a sailing and an arrival date."
        toolbar={(
          <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]" role="group" aria-label="Group by">
            <button type="button" onClick={() => setByLane(false)} aria-pressed={!byLane} className={seg(!byLane)}>By line</button>
            <button type="button" onClick={() => setByLane(true)} aria-pressed={byLane} className={seg(byLane)}>By line and lane</button>
          </span>
        )}
        total={{ line: 'All lines', lane: '', lanes: new Set(tr.map((r) => r.lane)).size, bookings: sum.bookings, avg: sum.avg ?? '—', fastest: sum.fastest ?? '—', slowest: sum.slowest ?? '—', actual: sum.actual, partActual: sum.partActual, planned: sum.bookings - sum.actual - sum.partActual }} />

      <Panel title="Average transit days by line" note="Lines with more bookings give a steadier average; the table above shows how many each has.">
        <RankBars items={groupTransit(tr, false).sort((a, b) => a.avg - b.avg).map((g) => ({ label: g.line, value: g.avg, sub: `${g.bookings} booking${g.bookings === 1 ? '' : 's'}, ${g.fastest} to ${g.slowest} days` }))} color={VIZ[2]} unit="days" limit={20} />
      </Panel>

      <ReportTable title="Every booking" subtitle={sub} cols={listCols} rows={listRows} sort={{ col: 'sailed', desc: true }} empty="No booking in this choice has both a sailing and an arrival date." />

      {missingRows.length > 0 && (
        <ReportTable title="Left out: no transit time yet" subtitle={['These bookings need an ETD and an ETA on the booking before they count. Cancelled bookings are not listed.']}
          cols={missingCols} rows={missingRows} sort={{ col: 'ref', desc: false }} />
      )}
    </div>
  )
}
