import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { CsvButton } from '../../components/ui/CsvButton'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { displayContainerNo, FLEET_STATUS_LABEL, fleetGroupLabel } from '../../lib/klDomain'
import { loadFleet, daysInState, GROUPS, GROUP_CHIP, type KlBox } from './klFleet'
import { FleetMap } from '../../components/kinetic/fleet/FleetMap'
import { FleetHealth } from '../../components/kinetic/fleet/FleetHealth'
import { healthFilterLabel, matchesHealth, type HealthFilter } from '../../components/kinetic/fleet/fleetHealthFilter'
import { ageYears, builtText, GRADE_COLOR, hasFloorIssue } from './klFleetHealth'
import { portShown } from '../../lib/portDisplay'
import { FleetBoard } from './strategy/FleetBoard'

/**
 * K08 Fleet: every box in exactly one state. States come from depot moves and booking events (1002), never typed.
 * Row 018: a map on top shows where the boxes are and how many; it reads the same boxes as the list, so the two agree.
 * A box with no recorded move yet takes its state from the old status typed on it (until the fleet sheet is loaded).
 */
const BAR: Record<string, string> = {
  Available: 'bg-chip-delivered-fg', 'Out with customer': 'bg-chip-transit-fg', 'Laden at port': 'bg-chip-arrived-fg', 'On water': 'bg-accent',
  'M&R': 'bg-chip-customs-fg', 'On hold': 'bg-chip-hold-fg', 'Leased out': 'bg-chip-booked-fg', 'Out of fleet': 'bg-border', Unknown: 'bg-surface-head',
}
type Tab = 'all' | (typeof GROUPS)[number] | 'Unknown'
const PAGE = 50

export function nextStep(b: KlBox, days: number | null): string {
  switch (b.fleetStatus) {
    case 'available': return b.bookingRef ? 'Allocated' : 'Ready to allocate'
    case 'empty_out': case 'full_out': return days !== null && b.freeDays > 0 && days > b.freeDays ? `Past ${b.freeDays} free days` : 'With customer'
    case 'full_in': return 'Waits to load'
    case 'on_vessel': case 'in_transshipment': return 'On the way'
    case 'discharged': return 'Waits for delivery'
    case 'empty_returned': return 'Survey due'
    case 'damaged': return 'In M&R'
    case 'hold': return 'On hold'
    case 'leased_out': return 'Leased out'
    case 'off_hire': case 'total_loss': return 'Out of the fleet count'
    default: return 'State not known yet'
  }
}

/** 19 Dec strategy data: the Fleet page has two views, the box list (as before) and the Fleet board (per port numbers). ?view=board opens the board. */
export function FleetPage() {
  const [params, setParams] = useSearchParams()
  const board = params.get('view') === 'board'
  const pick = (b: boolean) => setParams((p) => { const n = new URLSearchParams(p); if (b) n.set('view', 'board'); else n.delete('view'); return n }, { replace: true })
  return (
    <div className="space-y-3">
      <div className="flex justify-end" role="group" aria-label="Fleet view">
        {([['Boxes', false], ['Fleet board', true]] as const).map(([label, b]) => (
          <button key={label} type="button" aria-pressed={board === b} onClick={() => pick(b)}
            className={`px-3 py-1.5 text-fs-caption font-semibold first:rounded-l-btn last:rounded-r-btn ${board === b ? 'bg-accent text-accent-ink' : 'border border-border text-text-2 hover:bg-surface-head'}`}>{label}</button>
        ))}
      </div>
      {board ? <><PageHeader title="Fleet board" subtitle="Boxes, idle days, turn time and balance per port" /><FleetBoard /></> : <FleetList />}
    </div>
  )
}

function FleetList() {
  const admin = useIsAdminView()
  const [data, setData] = useState<{ boxes: KlBox[]; live: boolean; error: string | null } | null>(null)
  const [tab, setTab] = useState<Tab>('all')
  const [q, setQ] = useState('')
  const [port, setPort] = useState('')
  const [type, setType] = useState('')
  const [minDays, setMinDays] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [place, setPlace] = useState<{ ids: Set<string>; label: string } | null>(null)
  const [health, setHealth] = useState<HealthFilter | null>(null)
  useEffect(() => { let live = true; void loadFleet().then((r) => { if (live) setData(r) }); return () => { live = false } }, [])

  const boxes = useMemo(() => data?.boxes ?? [], [data])
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of boxes) m.set(b.group, (m.get(b.group) ?? 0) + 1)
    return m
  }, [boxes])
  const ports = useMemo(() => [...new Set(boxes.map((b) => b.port).filter(Boolean) as string[])].sort(), [boxes])
  const types = useMemo(() => [...new Set(boxes.map((b) => b.sizeGroup))].sort(), [boxes])
  const now = useMemo(() => Date.now(), [])
  const rows = useMemo(() => {
    const s = q.trim().toUpperCase().replace(/\s+/g, '')
    const md = minDays ? Number(minDays) : null
    return boxes.filter((b) => (!place || place.ids.has(b.id)) && (tab === 'all' || b.group === tab)
      && (!s || b.containerNo.toUpperCase().includes(s) || (b.bookingRef ?? '').toUpperCase().includes(s))
      && (!port || b.port === port) && (!type || b.sizeGroup === type)
      && (md === null || (daysInState(b, now) ?? -1) >= md) && matchesHealth(b, health, now))
  }, [boxes, tab, q, port, type, minDays, now, place, health])
  useEffect(() => { setShown(PAGE) }, [tab, q, port, type, minDays, place, health])
  const oldStatus = useMemo(() => boxes.filter((b) => b.fromOldStatus).length, [boxes])
  const showInList = (ids: string[], label: string) => {
    setPlace({ ids: new Set(ids), label }); setHealth(null); setTab('all'); setQ(''); setPort(''); setType(''); setMinDays('')
    requestAnimationFrame(() => document.getElementById('fleet-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const showHealth = (f: HealthFilter) => {
    const same = JSON.stringify(f) === JSON.stringify(health)
    setHealth(same ? null : f); setPlace(null); setTab('all'); setQ(''); setPort(''); setType(''); setMinDays('')
    if (!same) requestAnimationFrame(() => document.getElementById('fleet-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  const total = boxes.length
  const tabs = [{ key: 'all', label: 'All', badge: total }, ...GROUPS.filter((g) => counts.get(g)).map((g) => ({ key: g, label: fleetGroupLabel(g), badge: counts.get(g) })),
    ...(counts.get('Unknown') ? [{ key: 'Unknown', label: 'State not known', badge: counts.get('Unknown') }] : [])]
  // sweep item 15: the Booking column shows only once some box has a current booking; a box on a vessel reads "On vessel to <port>"
  const hasBooking = boxes.some((b) => !!b.bookingRef)
  const whereOf = (b: KlBox) => b.fleetStatus === 'on_vessel'
    ? `On vessel${(b.pod || b.port) ? ` to ${portShown(b.pod || b.port)}` : ''}`
    : [b.depot, portShown(b.port)].filter(Boolean).join(', ')
  const csv = rows.map((b) => ({ Container: b.containerNo, Type: b.sizeGroup, Grade: b.grade ?? '', Built: builtText(b) ?? '', 'Age (years)': ageYears(b) ?? '', Condition: b.conditionNote ?? '', State: b.fleetStatus ? FLEET_STATUS_LABEL[b.fleetStatus] : 'Not known', Group: b.group,
    Where: whereOf(b), ...(hasBooking ? { Booking: b.bookingRef ?? '' } : {}), 'Days in state': daysInState(b, now) ?? '' }))
  const cols = hasBooking ? 9 : 8
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-body text-text'

  return (
    <div className="space-y-4">
      <PageHeader title="Fleet" subtitle={data ? `${total} boxes owned or leased in · every box is in exactly one state` : 'Loading…'}
        actions={<div className="flex gap-2"><CsvButton filename="fleet" rows={csv} label="Export" />{admin && <Link to="/fleet/balance" className="rounded-btn border border-border bg-surface px-3 py-1.5 text-fs-body font-medium text-text hover:bg-surface-head">Box balance and leasing</Link>}{admin && <Link to="/master/containers/fleet" className="rounded-btn bg-primary px-3 py-1.5 text-fs-body font-medium text-primary-ink shadow-sm hover:bg-primary-hover">Add boxes</Link>}</div>} />
      {data && !data.live && (
        <div className="rounded-card border border-border bg-chip-customs-bg px-4 py-3 text-fs-body text-chip-customs-fg">
          Box moves are not switched on yet. States below are read from the old status typed on each box; once moves are on, only depot and booking events change them.
        </div>
      )}
      {data === null && <Card className="flex h-[520px] items-center justify-center text-fs-body text-text-muted">Loading the map…</Card>}
      {data && boxes.length > 0 && <FleetMap boxes={boxes} onShowInList={showInList} />}
      {data && boxes.length > 0 && <FleetHealth boxes={boxes} active={health} onPick={showHealth} />}
      {data?.error && <p className="text-fs-body text-chip-hold-fg">Could not load the fleet: {data.error}</p>}
      <Tabs tabs={tabs} active={tab} onChange={(k) => setTab(k as Tab)} />
      {total > 0 && (
        <Card className="p-4">
          <div className="flex h-3 w-full overflow-hidden rounded-chip" aria-hidden="true">
            {[...GROUPS, 'Unknown' as const].map((g) => counts.get(g) ? <div key={g} className={BAR[g]} style={{ width: `${((counts.get(g) ?? 0) / total) * 100}%` }} /> : null)}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-fs-body text-text-2">
            {[...GROUPS, 'Unknown' as const].filter((g) => counts.get(g)).map((g) => (
              <li key={g} className="flex items-center gap-1.5"><span className={`inline-block h-2.5 w-2.5 rounded-full ${BAR[g]}`} />{g === 'Unknown' ? 'Not known' : fleetGroupLabel(g)} <span className="font-medium text-text">{counts.get(g)}</span></li>
            ))}
          </ul>
        </Card>
      )}
      <div id="fleet-list" className="flex scroll-mt-4 flex-wrap items-center gap-2">
        {health && (
          <span className="inline-flex items-center gap-1 rounded-chip border border-accent bg-accent-tint px-2 py-1 text-fs-caption font-medium text-text">
            {healthFilterLabel(health)} ({rows.length})
            <button type="button" aria-label="Clear the condition filter" className="text-text-muted hover:text-text" onClick={() => setHealth(null)}><X size={13} /></button>
          </span>
        )}
        {place && (
          <span className="inline-flex items-center gap-1 rounded-chip border border-accent bg-accent-tint px-2 py-1 text-fs-caption font-medium text-text">
            From the map: {place.label} ({place.ids.size})
            <button type="button" aria-label="Clear the map filter" className="text-text-muted hover:text-text" onClick={() => setPlace(null)}><X size={13} /></button>
          </span>
        )}
        <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Container number or booking" aria-label="Search boxes" className={`${sel} w-full pl-8`} />
        </label>
        <select className={sel} value={port} onChange={(e) => setPort(e.target.value)} aria-label="Port and depot"><option value="">Port and depot</option>{ports.map((p) => <option key={p}>{p}</option>)}</select>
        <select className={sel} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">Type</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
        <select className={sel} value={minDays} onChange={(e) => setMinDays(e.target.value)} aria-label="Days in state"><option value="">Days in state</option>{[7, 14, 30, 60].map((d) => <option key={d} value={d}>{d}+ days</option>)}</select>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-fs-body">
          <thead className="bg-surface-head text-left text-fs-caption uppercase tracking-wide text-text-muted">
            <tr><th className="px-4 py-2.5 font-medium">Container</th><th className="px-3 py-2.5 font-medium">Type</th><th className="px-3 py-2.5 font-medium">Grade</th><th className="px-3 py-2.5 font-medium">Built</th><th className="px-3 py-2.5 font-medium">State</th><th className="px-3 py-2.5 font-medium">Where</th>{hasBooking && <th className="px-3 py-2.5 font-medium">Booking</th>}<th className="px-3 py-2.5 text-right font-medium">Days in state</th><th className="px-3 py-2.5 font-medium">Next</th></tr>
          </thead>
          <tbody>
            {data === null && <tr><td colSpan={cols} className="px-4 py-6 text-center text-text-muted">Loading…</td></tr>}
            {data && rows.length === 0 && <tr><td colSpan={cols} className="px-4 py-6 text-center text-text-muted">{total === 0 ? 'No boxes in the fleet yet.' : 'No boxes match.'}</td></tr>}
            {rows.slice(0, shown).map((b) => {
              const d = daysInState(b, now)
              const late = (b.fleetStatus === 'empty_out' || b.fleetStatus === 'full_out') && d !== null && b.freeDays > 0 && d > b.freeDays
              return (
                <tr key={b.id} className="border-t border-border hover:bg-surface-head">
                  <td className="px-4 py-2.5"><Link to={`/fleet/${encodeURIComponent(b.containerNo)}`} className="font-medium text-text hover:text-accent">{displayContainerNo(b.containerNo)}</Link></td>
                  <td className="px-3 py-2.5 text-text-2">{b.sizeGroup}</td>
                  <td className="px-3 py-2.5">{b.grade ? <span className="inline-flex items-center gap-1.5 font-medium text-text"><span className="inline-block h-2 w-2 rounded-full" style={{ background: GRADE_COLOR[b.grade] }} />{b.grade}</span> : <span className="text-text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-text-2" title={hasFloorIssue(b) ? b.conditionNote ?? '' : undefined}>{builtText(b) ?? '—'}{ageYears(b) !== null && <span className="text-text-muted"> · {ageYears(b)}y</span>}{hasFloorIssue(b) && <span className="ml-1.5 rounded-chip bg-chip-customs-bg px-1 py-px text-[10px] font-medium text-chip-customs-fg">Floor</span>}</td>
                  <td className="px-3 py-2.5"><Chip variant={GROUP_CHIP[b.group]} title={b.fromOldStatus ? 'From the old status typed on the box; no move recorded yet' : undefined}>{b.fleetStatus ? FLEET_STATUS_LABEL[b.fleetStatus] : 'Not known'}</Chip></td>
                  <td className="px-3 py-2.5 text-text-2">{whereOf(b) || '—'}</td>
                  {hasBooking && <td className="px-3 py-2.5 text-text-2">{b.bookingRef ?? ''}</td>}
                  <td className={`px-3 py-2.5 text-right tabular-nums ${late ? 'font-semibold text-chip-hold-fg' : 'text-text'}`}>{d ?? '—'}</td>
                  <td className="px-3 py-2.5 text-text-2">{nextStep(b, d)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-fs-caption text-text-muted">
          <span>Showing {Math.min(shown, rows.length)} of {rows.length}{oldStatus > 0 ? ` · ${oldStatus} read from the old status until moves are recorded` : ' · states come from box moves and booking events, never typed by hand'}</span>
          {shown < rows.length && <button className="font-medium text-accent" onClick={() => setShown((n) => n + PAGE)}>Show more</button>}
        </div>
      </Card>
    </div>
  )
}
