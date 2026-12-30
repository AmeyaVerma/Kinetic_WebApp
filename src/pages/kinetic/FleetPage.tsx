import { useExportAll } from '../../lib/exportAll'
import { useViewCount } from '../../components/list/SaveView'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Search, X } from 'lucide-react'
import { PageHeader } from '../../components/ui/PageHeader'
import { Tabs } from '../../components/ui/Tabs'
import { Card } from '../../components/ui/Card'
import { Chip } from '../../components/ui/Chip'
import { Button } from '../../components/ui/Button'
import { AddBoxes } from '../../components/kinetic/fleet/AddBoxes'
import { CsvButton } from '../../components/ui/CsvButton'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { displayContainerNo, FLEET_STATUS_LABEL, fleetGroupLabel } from '../../lib/klDomain'
import { loadFleet, daysInState, GROUPS, GROUP_CHIP, portAndDepotDiffer, type KlBox } from './klFleet'
import { FleetMap } from '../../components/kinetic/fleet/FleetMap'
import { FleetHealth } from '../../components/kinetic/fleet/FleetHealth'
import { healthFilterLabel, matchesHealth, type HealthFilter } from '../../components/kinetic/fleet/fleetHealthFilter'
import { ageYears, asGrade, builtText, GRADE_COLOR, hasFloorIssue } from './klFleetHealth'
import { portShown } from '../../lib/portDisplay'
import { useUrlParam } from '../../lib/useUrlState'
import { useInTab } from '../../components/ui/inTab'
import { lateBoxes } from '../../lib/klFigures'
import { readKlBoxes } from '../../lib/klBoxesRead'
import { useBackState, useCameBack } from '../../lib/backState'

/**
 * K08 Fleet: every box in exactly one state. States come from depot moves and booking events (1002), never typed.
 * Row 018: a map on top shows where the boxes are and how many; it reads the same boxes as the list, so the two agree.
 * A box with no recorded move yet takes its state from the old status typed on it (until the fleet sheet is loaded).
 */
/** the same colours as the map (MAP_GROUP_COLOR) */
const BAR: Record<string, string> = {
  Available: 'bg-chip-delivered-fg', 'Out with customer': 'bg-chip-transit-fg', 'Laden at port': 'bg-[#D9A400]', 'On water': 'bg-[#0284C7]',
  'M&R': 'bg-chip-customs-fg', 'On hold': 'bg-chip-hold-fg', 'Leased out': 'bg-chip-booked-fg', 'Out of fleet': 'bg-border', Unknown: 'bg-surface-head',
}
type Tab = 'all' | (typeof GROUPS)[number] | 'Unknown'
const PAGE = 50

/** `over`: days past its free days, from the container clock (E8), the count Free days & M&R shows; never from the old free days typed on the container. */
export function nextStep(b: Pick<KlBox, 'fleetStatus' | 'bookingRef'>, over = 0): string {
  if (over > 0) return `${over} ${over === 1 ? 'day' : 'days'} past free days`
  switch (b.fleetStatus) {
    case 'available': return b.bookingRef ? 'Allocated' : 'Ready to allocate'
    case 'empty_out': case 'full_out': return 'With customer'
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

interface FleetPick { tab: string; q: string; port: string; type: string; minDays: string; place: { ids: Set<string> } | null; health: HealthFilter | null; late: Map<string, number> | null; apart: boolean }
function fleetRows(boxes: KlBox[], f: FleetPick, now: number): KlBox[] {
  const s = f.q.trim().toUpperCase().replace(/\s+/g, '')
  const md = f.minDays ? Number(f.minDays) : null
  return boxes.filter((b) => (!f.place || f.place.ids.has(b.id)) && (f.tab === 'all' || b.group === f.tab)
    && (!s || b.containerNo.toUpperCase().includes(s) || (b.bookingRef ?? '').toUpperCase().includes(s))
    && (!f.port || b.port === f.port) && (!f.type || b.sizeGroup === f.type)
    && (md === null || (daysInState(b, now) ?? -1) >= md) && matchesHealth(b, f.health, now) && (!f.late || f.late.has(b.containerNo)) && (!f.apart || portAndDepotDiffer(b)))
}

/** My Views: how many containers a saved view of the fleet list holds now. */
export async function countFleetView({ search, kept }: { search: string; kept: Record<string, unknown> }): Promise<number | null> {
  const p = new URLSearchParams(search), str = (k: string) => String(kept[k] ?? ''), lateOnly = kept['fleet-page.late'] === true, place = kept['fleet-page.place'] as { ids: string[] } | null | undefined
  const [d, late] = await Promise.all([loadFleet(), lateOnly ? readKlBoxes() : null])
  if (d.error || (late && !late.rows)) return null
  return fleetRows(d.boxes, { tab: p.get('tab') ?? 'all', q: str('kl-fleet.q'), port: str('kl-fleet.port'), type: str('kl-fleet.type'), minDays: str('kl-fleet.minDays'),
    place: place ? { ids: new Set(place.ids) } : null, health: (kept['fleet-page.health'] as HealthFilter | null | undefined) ?? null, late: late?.rows ? lateBoxes(late.rows) : null, apart: kept['fleet-page.apart'] === true }, Date.now()).length
}

export function FleetPage() {
  const admin = useIsAdminView()
  const [data, setData] = useState<{ boxes: KlBox[]; live: boolean; error: string | null } | null>(null)
  // Ameya (19 Dec): the open tab stays in the address, so a reload keeps it (?sub= when shown inside a merged page's own ?tab=)
  const [tab, setTab] = useUrlParam<Tab>(useInTab() ? 'sub' : 'tab', 'all')
  const [q, setQ] = useBackState('kl-fleet.q', '')
  const [port, setPort] = useBackState('kl-fleet.port', '')
  const [type, setType] = useBackState('kl-fleet.type', '')
  const [minDays, setMinDays] = useBackState('kl-fleet.minDays', '')
  const [shown, setShown] = useBackState('kl-fleet.shown', PAGE)
  const [kept, setPlace] = useBackState<{ ids: string[]; label: string } | null>('fleet-page.place', null)
  const place = useMemo(() => (kept ? { ids: new Set(kept.ids), label: kept.label } : null), [kept])
  const [health, setHealth] = useBackState<HealthFilter | null>('fleet-page.health', null)
  useEffect(() => { let live = true; void loadFleet().then((r) => { if (live) setData(r) }); return () => { live = false } }, [])

  // E8: which containers are late comes from the container clock (kl_mnr_boxes), the same rows as Free days & M&R and Everything
  const [late, setLate] = useState<Map<string, number> | null>(null)
  useEffect(() => { let live = true; void readKlBoxes().then((r) => { if (live && r.rows) setLate(lateBoxes(r.rows)) }); return () => { live = false } }, [])
  // E6: Everything opens this list on a port, a grade or the late ones, by the address
  const [params] = useSearchParams()
  const [lateOnly, setLateOnly] = useBackState('fleet-page.late', () => params.get('late') === '1')
  const [apart, setApart] = useBackState('fleet-page.apart', false)
  const whole = useExportAll()
  const [adding, setAdding] = useState(false), [added, setAdded] = useState(0)
  const asked = useRef(false), back = useCameBack()
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    const p = params.get('port'), g = params.get('grade')
    if ((!p && !g && !lateOnly) || back) return // come back to: what was left on screen stands
    setPort(p ?? ''); setQ(''); setType(''); setMinDays('')
    if (g === 'none' || asGrade(g)) setHealth({ grade: g === 'none' ? 'none' : asGrade(g)! })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const boxes = useMemo(() => data?.boxes ?? [], [data])
  const lateN = useMemo(() => (late ? boxes.filter((b) => late.has(b.containerNo)).length : 0), [boxes, late])
  const apartN = useMemo(() => boxes.filter(portAndDepotDiffer).length, [boxes])
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const b of boxes) m.set(b.group, (m.get(b.group) ?? 0) + 1)
    return m
  }, [boxes])
  const ports = useMemo(() => [...new Set(boxes.map((b) => b.port).filter(Boolean) as string[])].sort(), [boxes])
  const types = useMemo(() => [...new Set(boxes.map((b) => b.sizeGroup))].sort(), [boxes])
  const now = useMemo(() => Date.now(), [])
  const rows = useMemo(() => fleetRows(boxes, { tab, q, port, type, minDays, place, health, late: lateOnly ? late ?? new Map() : null, apart }, now), [boxes, tab, q, port, type, minDays, now, place, health, lateOnly, late, apart])
  useViewCount(data ? rows.length : null)
  // a changed filter starts the list at its first rows; the first run is the page coming back (Back keeps how far it was opened)
  const firstFilter = useRef(true)
  useEffect(() => { if (firstFilter.current) { firstFilter.current = false; return } setShown(PAGE) }, [tab, q, port, type, minDays, place, health, lateOnly, apart]) // eslint-disable-line react-hooks/exhaustive-deps
  const oldStatus = useMemo(() => boxes.filter((b) => b.fromOldStatus).length, [boxes])
  const showInList = (ids: string[], label: string) => {
    setPlace({ ids, label }); setHealth(null); setTab('all'); setQ(''); setPort(''); setType(''); setMinDays('')
    requestAnimationFrame(() => document.getElementById('fleet-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }
  const showHealth = (f: HealthFilter) => {
    const same = JSON.stringify(f) === JSON.stringify(health)
    setHealth(same ? null : f); setPlace(null); setTab('all'); setQ(''); setPort(''); setType(''); setMinDays('')
    if (!same) requestAnimationFrame(() => document.getElementById('fleet-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // opened on a port, a grade, a state or the late ones: start at the list, not at the map
  const toList = useRef(['port', 'grade', 'late', 'tab'].some((k) => params.has(k)))
  useEffect(() => { if (!data || !toList.current) return; toList.current = false; requestAnimationFrame(() => document.getElementById('fleet-list')?.scrollIntoView({ block: 'start' })) }, [data])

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
        actions={<div className="flex gap-2"><CsvButton filename="fleet" rows={csv} label="Export" />{admin && <Link to="/fleet/balance" className="rounded-btn border border-border bg-surface px-3 py-1.5 text-fs-body font-medium text-text hover:bg-surface-head">Box balance and leasing</Link>}{admin && <Link to="/master/containers/fleet" className="rounded-btn border border-border bg-surface px-3 py-1.5 text-fs-body font-medium text-text hover:bg-surface-head">Container master</Link>}{admin && <Button onClick={() => { setAdded(0); setAdding(true) }}>Add boxes</Button>}</div>} />
      {added > 0 && <p role="status" className="rounded-card bg-chip-delivered-bg px-4 py-3 text-fs-body text-chip-delivered-fg">{added === 1 ? '1 box' : `${added} boxes`} added to the fleet, available now.</p>}
      {adding && <AddBoxes boxes={boxes} onClose={() => setAdding(false)} onAdded={(n) => { setAdding(false); setAdded(n); void loadFleet().then(setData) }} />}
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
        {lateN > 0 && (
          <button type="button" aria-pressed={lateOnly} data-testid="fleet-late" onClick={() => setLateOnly((v) => !v)} className={`min-h-8 rounded-chip border px-2.5 py-1 text-fs-caption font-medium ${lateOnly ? 'border-accent bg-accent-tint text-text' : 'border-border bg-surface text-chip-hold-fg'}`}>Past their free days: {lateN}</button>
        )}
        {(apartN > 0 || apart) && (
          <button type="button" aria-pressed={apart} data-testid="fleet-apart" title="The depot stands at another port than the one written on the box. Check with the depot which is right." onClick={() => setApart((v) => !v)} className={`min-h-8 rounded-chip border px-2.5 py-1 text-fs-caption font-medium ${apart ? 'border-accent bg-accent-tint text-text' : 'border-border bg-surface text-warning'}`}>Port and depot disagree: {apartN}</button>
        )}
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
            {rows.slice(0, whole ? rows.length : shown).map((b) => {
              const d = daysInState(b, now)
              const over = late?.get(b.containerNo) ?? 0
              return (
                <tr key={b.id} className="border-t border-border hover:bg-surface-head">
                  <td className="px-4 py-2.5"><Link to={`/fleet/${encodeURIComponent(b.containerNo)}`} className="font-medium text-text hover:text-accent">{displayContainerNo(b.containerNo)}</Link></td>
                  <td className="px-3 py-2.5 text-text-2">{b.sizeGroup}</td>
                  <td className="px-3 py-2.5">{b.grade ? <span className="inline-flex items-center gap-1.5 font-medium text-text"><span className="inline-block h-2 w-2 rounded-full" style={{ background: GRADE_COLOR[b.grade] }} />{b.grade}</span> : <span className="text-text-muted">—</span>}</td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-text-2" title={hasFloorIssue(b) ? b.conditionNote ?? '' : undefined}>{builtText(b) ?? '—'}{ageYears(b) !== null && <span className="text-text-muted"> · {ageYears(b)}y</span>}{hasFloorIssue(b) && <span className="ml-1.5 rounded-chip bg-chip-customs-bg px-1 py-px text-[10px] font-medium text-chip-customs-fg">Floor</span>}</td>
                  <td className="px-3 py-2.5"><Chip variant={GROUP_CHIP[b.group]} title={b.fromOldStatus ? 'From the old status typed on the box; no move recorded yet' : undefined}>{b.fleetStatus ? FLEET_STATUS_LABEL[b.fleetStatus] : 'Not known'}</Chip></td>
                  <td className="px-3 py-2.5 text-text-2">{whereOf(b) || '—'}</td>
                  {hasBooking && <td className="px-3 py-2.5 text-text-2">{b.bookingRef ?? ''}</td>}
                  <td className={`px-3 py-2.5 text-right tabular-nums ${over > 0 ? 'font-semibold text-chip-hold-fg' : 'text-text'}`}>{d ?? '—'}</td>
                  <td className="px-3 py-2.5 text-text-2">{nextStep(b, over)}</td>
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
