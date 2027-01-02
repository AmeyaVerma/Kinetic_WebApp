import { useBackState } from '../../../lib/backState'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Panel, RankBars, Tile, VIZ } from './Charts'
import { ReportTable, type Col } from './ReportTable'
import { scoped, type Scope } from './ReadyReports'
import { fyLabel, type OpsRow } from './opsReportData'
import { faultLabel, loadAllRollovers, reasonLabel, type Rollover } from '../../../lib/rollovers'

/**
 * RKS change 7 (19 Dec, SQL 1570): the Roll-overs tab in Reports. Every roll-over saved on a booking's lifecycle, for the bookings
 * in the page's choice (year, month range by booking date, Import/Export, customer, agent, line, POL, POD). Counts by agent, line,
 * port and reason, split into due to the line or agent and due to the customer, with the days each roll-over added to the ETA.
 * Agent and line are the booking's own today; a booking with none uses the one saved with the roll-over.
 */
type By = 'agent' | 'line' | 'port' | 'reason'
interface Item { r: Rollover; b: OpsRow; agent: string; line: string; port: string }
const BY: { key: By; label: string; of: (x: Item) => string }[] = [
  { key: 'agent', label: 'Agent', of: (x) => x.agent },
  { key: 'line', label: 'Line', of: (x) => x.line },
  { key: 'port', label: 'Port', of: (x) => x.port },
  { key: 'reason', label: 'Reason', of: (x) => `${reasonLabel(x.r.reason)} (${x.r.reason_group === 'Customer' ? 'customer' : 'line or agent'})` },
]
const avg = (ns: number[]) => (ns.length ? Math.round((ns.reduce((a, n) => a + n, 0) / ns.length) * 10) / 10 : null)
const vv = (v: string | null, voy: string | null) => [v, voy].filter(Boolean).join(' ') || '—'

function group(items: Item[], of: (x: Item) => string) {
  const m = new Map<string, Item[]>()
  for (const x of items) { const k = of(x) || '—'; m.set(k, [...(m.get(k) ?? []), x]) }
  return [...m.entries()].map(([name, xs]) => {
    const days = xs.map((x) => x.r.days_added).filter((n): n is number => n != null)
    return {
      name, rolls: xs.length, bookings: new Set(xs.map((x) => x.b.id)).size,
      lineAgent: xs.filter((x) => x.r.reason_group === 'Line/Agent').length, customer: xs.filter((x) => x.r.reason_group === 'Customer').length,
      days: days.reduce((a, n) => a + n, 0), avg: avg(days) ?? '',
    }
  })
}

export function RolloverReport({ rows, scope }: { rows: OpsRow[]; scope: Scope }) {
  const [all, setAll] = useState<Rollover[] | null>(null)
  const [err, setErr] = useState('')
  const [by, setBy] = useBackState<By>('rollover-report.by', 'agent')
  // card review (20 Dec): each tile narrows the "Every roll-over" list and scrolls to it
  const [only, setOnly] = useBackState<'all' | 'Line/Agent' | 'Customer'>('rollover-report.only', 'all')
  useEffect(() => {
    let live = true
    loadAllRollovers().then((r) => { if (live) setAll(r) }).catch((e) => { if (live) setErr(e instanceof Error ? e.message : 'The roll-overs could not be read.') })
    return () => { live = false }
  }, [])

  const bookings = useMemo(() => scoped(rows, scope), [rows, scope])
  const items: Item[] = useMemo(() => {
    const byId = new Map(bookings.map((b) => [b.id, b]))
    return (all ?? []).flatMap((r) => {
      const b = byId.get(r.ff_shipment_id)
      if (!b) return []
      const port = `${r.port_name || '—'} (${r.at_where === 'POL' ? 'POL' : 'transhipment'})`
      return [{ r, b, agent: b.agent || r.agent_name || '—', line: b.line || r.line_name || '—', port }]
    })
  }, [all, bookings])

  if (err) return <p className="rounded-card border border-border bg-surface px-4 py-3 text-[12px] text-danger" role="alert">{err}</p>
  if (!all) return <p className="py-10 text-center text-[12px] text-text-muted">Reading the roll-overs…</p>

  const show = (o: typeof only) => { setOnly(o); requestAnimationFrame(() => document.getElementById('every-rollover')?.scrollIntoView({ behavior: 'smooth', block: 'start' })) }
  const rolled = new Set(items.map((x) => x.b.id)).size
  const la = items.filter((x) => x.r.reason_group === 'Line/Agent')
  const cu = items.filter((x) => x.r.reason_group === 'Customer')
  const days = items.map((x) => x.r.days_added).filter((n): n is number => n != null)
  const byDef = BY.find((b) => b.key === by)!
  const groupRows = group(items, byDef.of)
  const cols: Col[] = [
    { key: 'name', label: byDef.label }, { key: 'rolls', label: 'Roll-overs', num: true }, { key: 'bookings', label: 'Bookings', num: true },
    { key: 'lineAgent', label: 'Due to line or agent', num: true }, { key: 'customer', label: 'Due to customer', num: true },
    { key: 'days', label: 'Days added', num: true }, { key: 'avg', label: 'Average days', num: true, render: (r) => (r.avg === '' ? '—' : String(r.avg)) },
  ]
  const listRows = items.filter((x) => only === 'all' || x.r.reason_group === only).map((x) => ({
    id: x.b.id, ref: x.b.ref, date: x.r.rolled_at.slice(0, 10), where: x.port, agent: x.agent, line: x.line,
    from: vv(x.r.old_vessel, x.r.old_voyage), to: vv(x.r.new_vessel, x.r.new_voyage),
    reason: `${x.r.reason_group}: ${reasonLabel(x.r.reason)}`, fault: faultLabel(x.r.at_fault), days: x.r.days_added ?? '', comment: x.r.comment ?? '', by: x.r.rolled_by_name ?? '',
  }))
  const listCols: Col[] = [
    { key: 'ref', label: 'Booking', render: (r) => <Link className="text-accent hover:underline" to={`/freight/${r.id}?tab=lifecycle`}>{r.ref}</Link> },
    { key: 'date', label: 'Rolled on' }, { key: 'where', label: 'Where' }, { key: 'agent', label: 'Agent' }, { key: 'line', label: 'Line' },
    { key: 'from', label: 'Old vessel' }, { key: 'to', label: 'New vessel' }, { key: 'reason', label: 'Reason' }, { key: 'fault', label: 'At fault' },
    { key: 'days', label: 'Days added', num: true, render: (r) => (r.days === '' ? '—' : String(r.days)) }, { key: 'comment', label: 'Comment' }, { key: 'by', label: 'By' },
  ]
  const agentLa = group(la, (x) => x.agent).sort((a, b) => b.rolls - a.rolls)
  const reasons = group(items, BY[3].of).sort((a, b) => b.rolls - a.rolls)
  const sub = [`${fyLabel(scope.fy)}, bookings by booking date`]

  return (
    <div className="space-y-4" data-testid="rollover-report">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Tile label="Roll-overs" value={items.length} color={VIZ[3]} onClick={() => show('all')} />
        <Tile label="Bookings rolled" value={rolled} sub={`of ${bookings.length} bookings${bookings.length ? `, ${Math.round((rolled / bookings.length) * 100)}%` : ''}`} color={VIZ[0]} onClick={() => show('all')} />
        <Tile label="Due to line or agent" value={la.length} color={VIZ[4]} onClick={() => show('Line/Agent')} />
        <Tile label="Due to customer" value={cu.length} color={VIZ[1]} onClick={() => show('Customer')} />
        <Tile label="Days added" value={days.reduce((a, n) => a + n, 0)} sub={days.length ? `average ${avg(days)} a roll-over` : 'no ETA to compare'} color={VIZ[6]} onClick={() => show('all')} />
      </div>

      <ReportTable title={`Roll-overs by ${byDef.label.toLowerCase()} ${fyLabel(scope.fy)}`} subtitle={sub} cols={cols} rows={groupRows} sort={{ col: 'rolls', desc: true }}
        empty="No roll-overs in this choice. They are saved with Roll over on a booking's lifecycle."
        toolbar={(
          <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]" role="group" aria-label="Roll-overs by">
            {BY.map((b) => <button key={b.key} type="button" onClick={() => setBy(b.key)} aria-pressed={by === b.key} className={`rounded px-3 py-1 ${by === b.key ? 'bg-accent-tint text-accent' : 'text-text-2'}`}>By {b.label.toLowerCase()}</button>)}
          </span>
        )}
        total={{ name: 'Total', rolls: items.length, bookings: rolled, lineAgent: la.length, customer: cu.length, days: days.reduce((a, n) => a + n, 0), avg: avg(days) ?? '—' }} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Agents with roll-overs due to line or agent" note="Space, overbooking, port omission or no equipment, by the booking's agent.">
          <RankBars items={agentLa.map((a) => ({ label: a.name, value: a.rolls, sub: `${a.days} days added` }))} color={VIZ[4]} unit="roll-overs" />
        </Panel>
        <Panel title="Why bookings roll over" note="Every roll-over in this choice, by the reason given.">
          <RankBars items={reasons.map((r) => ({ label: r.name, value: r.rolls, sub: `${r.days} days added` }))} color={VIZ[3]} unit="roll-overs" />
        </Panel>
      </div>

      <div id="every-rollover" className="scroll-mt-20" />
      <ReportTable title={only === 'all' ? 'Every roll-over' : only === 'Customer' ? 'Roll-overs due to the customer' : 'Roll-overs due to the line or agent'} subtitle={sub} cols={listCols} rows={listRows} sort={{ col: 'date', desc: true }} empty="No roll-overs in this choice." />
    </div>
  )
}
