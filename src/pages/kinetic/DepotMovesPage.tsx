import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card, CardHeader } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { CsvButton } from '../../components/ui/CsvButton'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { useAccess } from '../../lib/access'
import { fmtDateTime } from '../../lib/dates'
import { displayContainerNo } from '../../lib/klDomain'
import { loadEvents, loadFleet, daysInState, type KlBox, type KlEvent } from './klFleet'
import { eventLabel, MOVE_TABS } from './klMoveLabels'
import { NotSwitchedOn } from './KlState'
import { RecordMoveForm } from './RecordMoveForm'

/** K10 Depot moves: record gate-outs, gate-ins, loads and discharges; each one moves the box's state (1002). */
const istToday = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

export function DepotMovesPage() {
  const admin = useIsAdminView()
  const { can } = useAccess()
  const mayMove = admin || can('kl.equipment.use')
  const [tab, setTab] = useState('today')
  const [tick, setTick] = useState(0)
  const [ev, setEv] = useState<{ events: KlEvent[]; missing: boolean; error: string | null } | null>(null)
  const [boxes, setBoxes] = useState<KlBox[]>([])
  useEffect(() => {
    let live = true
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    void Promise.all([loadEvents({ since, limit: 1000 }), loadFleet()]).then(([e, f]) => { if (live) { setEv(e); setBoxes(f.boxes) } })
    return () => { live = false }
  }, [tick])
  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes])
  // Exceptions: a box with the customer past its free days, a damaged box waiting, or a box with no known state.
  const exceptions = useMemo(() => boxes.filter((b) => {
    const d = daysInState(b)
    if (b.fleetStatus === 'empty_out' || b.fleetStatus === 'full_out') return d !== null && b.freeDays > 0 && d > b.freeDays
    if (b.fleetStatus === 'empty_returned') return d !== null && d > 2
    return b.fleetStatus === null
  }), [boxes])
  const rows = useMemo(() => {
    const all = (ev?.events ?? []).filter((e) => !e.cancelledAt)
    if (tab === 'today') { const t = istToday(); return all.filter((e) => new Date(Date.parse(e.eventAt) + 5.5 * 3_600_000).toISOString().slice(0, 10) === t) }
    const def = MOVE_TABS.find((m) => m.key === tab)
    return def ? all.filter((e) => def.events.includes(e.event)) : all
  }, [ev, tab])
  const counts = useMemo(() => Object.fromEntries(MOVE_TABS.map((m) => [m.key, m.key === 'exceptions' ? exceptions.length : undefined])), [exceptions])
  const csv = useMemo(() => rows.map((e) => ({ Time: fmtDateTime(e.eventAt), Container: byId.get(e.containerId)?.containerNo ?? '', Move: eventLabel(e.event), Where: e.port ?? '', Note: e.note ?? '' })), [rows, byId])

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <PageHeader title="Depot moves" subtitle="Every gate-out, gate-in, load and discharge moves the box's state."
        actions={<CsvButton filename="depot-moves" rows={csv} />} />
      {ev?.missing && <NotSwitchedOn what="Depot moves" file="1002_kl_fleet_status_events.sql" />}
      <Tabs tabs={MOVE_TABS.map((m) => ({ key: m.key, label: m.label, badge: counts[m.key] }))} active={tab} onChange={setTab} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {mayMove && !ev?.missing && (
          <Card className="lg:col-span-1">
            <CardHeader title="Record a move" />
            <div className="px-5 pb-5"><RecordMoveForm admin={admin} onSaved={() => setTick((n) => n + 1)} /></div>
          </Card>
        )}
        <Card className={mayMove && !ev?.missing ? 'lg:col-span-2' : 'lg:col-span-3'}>
          {tab === 'exceptions' ? (
            <>
              <CardHeader title="Needs a look" />
              {!exceptions.length ? <p className="px-5 pb-5 text-fs-body text-text-muted">Nothing out of the ordinary.</p> : (
                <ul className="divide-y divide-border">{exceptions.slice(0, 200).map((b) => {
                  const d = daysInState(b)
                  const why = b.fleetStatus === null ? 'State not known yet' : b.fleetStatus === 'empty_returned' ? `Survey due, back ${d} days` : `With customer ${d} days, ${b.freeDays} free`
                  return <li key={b.id} className="flex items-center justify-between gap-3 px-5 py-2 text-fs-body"><Link className="font-mono text-accent" to={`/fleet/${encodeURIComponent(b.containerNo)}`}>{displayContainerNo(b.containerNo)}</Link><Chip variant="hold">{why}</Chip></li>
                })}</ul>)}
            </>
          ) : ev?.error ? <p className="p-5 text-fs-body text-chip-hold-fg">{ev.error}</p> : !rows.length ? (
            <p className="p-5 text-fs-body text-text-muted">{ev ? 'No moves here in the last 30 days.' : 'Loading…'}</p>
          ) : (
            <div className="overflow-x-auto"><table className="w-full text-fs-body">
              <thead className="bg-surface-head text-left text-fs-caption uppercase text-text-muted"><tr><th className="px-4 py-2">Time</th><th className="px-4 py-2">Container</th><th className="px-4 py-2">Move</th><th className="px-4 py-2">Where</th><th className="px-4 py-2">Result</th></tr></thead>
              <tbody>{rows.slice(0, 300).map((e) => {
                const b = byId.get(e.containerId)
                return (
                  <tr key={e.id} className="border-t border-border text-text">
                    <td className="whitespace-nowrap px-4 py-2">{fmtDateTime(e.eventAt)}</td>
                    <td className="px-4 py-2 font-mono">{b ? <Link className="text-accent" to={`/fleet/${encodeURIComponent(b.containerNo)}`}>{displayContainerNo(b.containerNo)}</Link> : '—'}</td>
                    <td className="px-4 py-2">{eventLabel(e.event)}</td>
                    <td className="px-4 py-2">{e.port ?? '—'}</td>
                    <td className="px-4 py-2 text-text-2">{e.toStatus ? e.toStatus.replace(/_/g, ' ') : '—'}</td>
                  </tr>)
              })}</tbody></table></div>
          )}
        </Card>
      </div>
    </div>
  )
}
