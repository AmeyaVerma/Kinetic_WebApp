import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Ship, X } from 'lucide-react'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { supabase } from '../../../lib/supabaseClient'
import { displayContainerNo, FLEET_STATUS_LABEL } from '../../../lib/klDomain'
import type { KlBox } from '../../../pages/kinetic/klFleet'
import { SlippyMap, type MapView } from './SlippyMap'
import { useBackState } from '../../../lib/backState'
import {
  buildFleetMap, clusterPins, DEFAULT_MAP_GROUPS, MAP_GROUP_COLOR, MAP_GROUP_LABEL, MAP_GROUPS, pinRing, pinSize,
  type MapBox, type MapGroup, type PlacePin, type VesselGroup,
} from './fleetMapData'
import {
  AGE_BANDS, AGE_COLOR, AGE_LABEL, ageBand, averageAge, GRADE_COLOR, GRADE_LABEL, GRADES, gradeCounts, ringOf, ageCounts,
} from '../../../pages/kinetic/klFleetHealth'

/** What the pin rings show: the box state (default), the grade mix or the age mix (1400). */
type ColourBy = 'state' | 'grade' | 'age'
function ringFor(by: ColourBy, boxes: MapBox[], byGroup: Partial<Record<MapGroup, number>>): string {
  if (by === 'grade') { const c = gradeCounts(boxes.map((b) => ({ grade: b.grade ?? null }))); return ringOf([...GRADES.map((k) => ({ color: GRADE_COLOR[k], n: c[k] })), { color: GRADE_COLOR.none, n: c.none }]) }
  if (by === 'age') { const c = ageCounts(boxes.map((b) => ({ built: b.built ?? null, builtMonth: b.builtMonth ?? null }))); return ringOf(AGE_BANDS.map((k) => ({ color: AGE_COLOR[k], n: c[k] }))) }
  return pinRing(byGroup)
}

/**
 * Fleet map (audit row 018): where the boxes are and how many, one pin per place. A pin's ring is split by state, its size
 * grows with the count, and a ship badge counts boxes on the water heading there. Click a pin for the boxes there.
 * Counts come from the same boxes as the Fleet list below (fleetMapData), so the map and the list always agree.
 */
type Pick = { kind: 'place'; id: string } | { kind: 'cluster'; ids: string[] } | { kind: 'vessel'; key: string } | { kind: 'nomap'; label: string } | null

const toMapBox = (b: KlBox): MapBox => ({
  id: b.id, containerNo: b.containerNo, sizeGroup: b.sizeGroup, group: b.group, port: b.port, depot: b.depot, depotId: b.depotId,
  bookingRef: b.bookingRef, vessel: b.vessel, voyage: b.voyage, pod: b.pod, grade: b.grade, built: b.built, builtMonth: b.builtMonth,
})

async function loadDepotTowns(): Promise<Map<string, string>> {
  const { data } = await supabase.from('empty_depots').select('name, city').limit(2000)
  const m = new Map<string, string>()
  for (const d of (data ?? []) as { name: string | null; city: string | null }[]) {
    const k = (d.name ?? '').trim().toLowerCase()
    if (k && d.city && !m.has(k)) m.set(k, d.city)
  }
  return m
}

const stateText = (b: KlBox | undefined) => (b?.fleetStatus ? FLEET_STATUS_LABEL[b.fleetStatus] : 'Not known')
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`

export function FleetMap({ boxes, onShowInList }: { boxes: KlBox[]; onShowInList: (ids: string[], label: string) => void }) {
  const [towns, setTowns] = useState<Map<string, string>>(new Map())
  const [type, setType] = useBackState('fleet-map.type', '')
  const [groups, setGroups] = useBackState<MapGroup[]>('fleet-map.groups', DEFAULT_MAP_GROUPS)
  const [pick, setPick] = useState<Pick>(null)
  const [colourBy, setColourBy] = useBackState<ColourBy>('fleet-map.colour', 'state')
  useEffect(() => { let live = true; void loadDepotTowns().then((m) => { if (live) setTowns(m) }); return () => { live = false } }, [])
  useEffect(() => {
    if (!pick) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPick(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pick])

  const byId = useMemo(() => new Map(boxes.map((b) => [b.id, b])), [boxes])
  const mapBoxes = useMemo(() => boxes.map(toMapBox), [boxes])
  const types = useMemo(() => [...new Set(boxes.map((b) => b.sizeGroup))].sort(), [boxes])
  const groupCount = useMemo(() => {
    const m: Partial<Record<MapGroup, number>> = {}
    for (const b of boxes) if (!type || b.sizeGroup === type) m[b.group] = (m[b.group] ?? 0) + 1
    return m
  }, [boxes, type])
  const data = useMemo(() => buildFleetMap(mapBoxes, towns, { types: type ? [type] : null, groups }), [mapBoxes, towns, type, groups])
  const all = useMemo(() => buildFleetMap(mapBoxes, towns), [mapBoxes, towns])
  const fitTo = useMemo(() => all.pins.map((p) => ({ lat: p.place.lat, lng: p.place.lng })), [all])
  const fitKey = useMemo(() => all.pins.map((p) => p.place.id).sort().join(','), [all])
  const pinById = useMemo(() => new Map(data.pins.map((p) => [p.place.id, p])), [data])
  const oldStatus = useMemo(() => boxes.filter((b) => b.fromOldStatus).length, [boxes])
  const hasHealth = useMemo(() => boxes.some((b) => b.grade), [boxes])
  const onWater = data.vessels.reduce((s, v) => s + v.boxes.length, 0)
  const notOnMap = data.notOnMap.reduce((s, n) => s + n.boxes.length, 0) + data.noPlace.length

  const toggle = (g: MapGroup) => setGroups((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]))
  const sel = 'rounded-input border border-border bg-surface px-2 py-1.5 text-fs-body text-text'

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-fs-section font-semibold text-text">Where the boxes are</h2>
          <p className="mt-0.5 text-fs-body text-text-muted">
            {plural(data.shown, 'box', 'boxes')} in {plural(data.pins.length, 'place')}
            {onWater > 0 && ` · ${onWater.toLocaleString('en-IN')} on board`}
            {notOnMap > 0 && ` · ${notOnMap.toLocaleString('en-IN')} not on the map`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasHealth && (
            <div className="inline-flex rounded-btn border border-border p-0.5" role="group" aria-label="Colour the pins by">
              <span className="px-1.5 py-1 text-fs-caption text-text-muted">Colour by</span>
              {(['state', 'grade', 'age'] as const).map((k) => (
                <button key={k} type="button" aria-pressed={colourBy === k} onClick={() => setColourBy(k)}
                  className={`rounded-btn px-2.5 py-1 text-fs-caption font-medium ${colourBy === k ? 'bg-accent text-accent-ink' : 'text-text-2 hover:bg-surface-head'}`}>
                  {k === 'state' ? 'State' : k === 'grade' ? 'Grade' : 'Age'}
                </button>
              ))}
            </div>
          )}
          <select className={sel} value={type} onChange={(e) => setType(e.target.value)} aria-label="Box type">
            <option value="">All types</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="States shown on the map">
        {MAP_GROUPS.filter((g) => groupCount[g] || groups.includes(g)).map((g) => {
          const on = groups.includes(g)
          return (
            <button key={g} type="button" aria-pressed={on} onClick={() => toggle(g)}
              className={`inline-flex items-center gap-1.5 rounded-chip border px-2.5 py-1 text-fs-caption font-medium transition-colors ${on ? 'border-border bg-surface text-text' : 'border-transparent bg-surface-head text-text-muted line-through'}`}>
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: MAP_GROUP_COLOR[g], opacity: on ? 1 : 0.4 }} />
              {MAP_GROUP_LABEL[g]} <span className="tabular-nums text-text-2">{(groupCount[g] ?? 0).toLocaleString('en-IN')}</span>
            </button>
          )
        })}
        {(groups.length !== DEFAULT_MAP_GROUPS.length || !DEFAULT_MAP_GROUPS.every((g) => groups.includes(g)) || type) && (
          <button type="button" className="px-1.5 text-fs-caption font-medium text-accent hover:underline" onClick={() => { setGroups(DEFAULT_MAP_GROUPS); setType('') }}>Reset</button>
        )}
      </div>

      {colourBy !== 'state' && (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-fs-caption text-text-2" aria-label="Ring colours">
          {(colourBy === 'grade' ? [...GRADES.map((k) => ({ k, c: GRADE_COLOR[k], l: GRADE_LABEL[k] })), { k: 'none', c: GRADE_COLOR.none, l: 'No grade' }]
            : AGE_BANDS.map((k) => ({ k, c: AGE_COLOR[k], l: AGE_LABEL[k] }))).map((x) => (
            <li key={x.k} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: x.c }} />{x.l}</li>
          ))}
          <li className="text-text-muted">Rings show the {colourBy === 'grade' ? 'grade' : 'age'} mix; the state chips above still pick which boxes are shown.</li>
        </ul>
      )}

      {oldStatus > 0 && (
        <p className="mt-3 rounded-card border border-border bg-chip-customs-bg px-3 py-2 text-fs-caption text-chip-customs-fg">
          {oldStatus === boxes.length ? 'No box has a recorded move yet, so' : `${plural(oldStatus, 'box has', 'boxes have')} no recorded move yet, so`} their state and place are read from the old status and port typed on each box. The map updates by itself once the fleet sheet is loaded and moves are recorded.
        </p>
      )}

      <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div>
          <SlippyMap fitTo={fitTo} fitKey={fitKey} height={440} ariaLabel="Map of where the boxes are" onBackground={() => setPick(null)}>
            {(view) => <Pins view={view} pins={data.pins} pick={pick} onPick={setPick} colourBy={colourBy} />}
          </SlippyMap>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-fs-caption text-text-muted">
            <li className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-full border-2 border-text-muted" />Ring split by {colourBy === 'state' ? 'state' : colourBy === 'grade' ? 'grade' : 'age'}, size by count</li>
            <li className="flex items-center gap-1.5"><Ship size={12} aria-hidden="true" />Boxes on board heading there</li>
            <li>Drag to move, + and − to zoom</li>
          </ul>
        </div>
        <SidePanel data={data} pick={pick} setPick={setPick} pinById={pinById} byId={byId} onShowInList={onShowInList} colourBy={colourBy} />
      </div>

      {(data.notOnMap.length > 0 || data.noPlace.length > 0) && (
        <div className="mt-4 border-t border-border pt-3">
          <p className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Not on map (no location set)</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {data.notOnMap.map((n) => (
              <button key={n.label} type="button" onClick={() => setPick({ kind: 'nomap', label: n.label })}
                className={`rounded-chip border px-2.5 py-1 text-fs-caption ${pick?.kind === 'nomap' && pick.label === n.label ? 'border-accent text-text' : 'border-border text-text-2 hover:bg-surface-head'}`}>
                {n.label} <span className="font-medium tabular-nums text-text">{n.boxes.length}</span>
              </button>
            ))}
            {data.noPlace.length > 0 && (
              <button type="button" onClick={() => setPick({ kind: 'nomap', label: '' })}
                className={`rounded-chip border px-2.5 py-1 text-fs-caption ${pick?.kind === 'nomap' && pick.label === '' ? 'border-accent text-text' : 'border-border text-text-2 hover:bg-surface-head'}`}>
                No place recorded <span className="font-medium tabular-nums text-text">{data.noPlace.length}</span>
              </button>
            )}
          </div>
          <p className="mt-2 text-fs-caption text-text-muted">The port or depot typed on these boxes is not one the map knows. They still count in the list below.</p>
        </div>
      )}
    </Card>
  )
}

function pinTitle(p: PlacePin): string {
  const here = p.here.length; const way = p.onTheWay.length
  const lines = [p.place.name, [here ? `${here} here` : '', way ? `${way} on the way` : ''].filter(Boolean).join(', ')]
  lines.push(Object.entries(p.byType).sort().map(([t, n]) => `${t} ${n}`).join(' · '))
  lines.push(MAP_GROUPS.filter((g) => p.byGroup[g]).map((g) => `${MAP_GROUP_LABEL[g]} ${p.byGroup[g]}`).join(' · '))
  return lines.join('\n')
}

function Pins({ view, pins, pick, onPick, colourBy }: { view: MapView; pins: PlacePin[]; pick: Pick; onPick: (p: Pick) => void; colourBy: ColourBy }) {
  const screen = pins.map((p) => ({ pin: p, ...view.project(p.place), size: pinSize(p.total) }))
  const clusters = clusterPins(screen.map((s) => ({ id: s.pin.place.id, x: s.x, y: s.y, size: s.size, count: s.pin.total })))
  const byId = new Map(screen.map((s) => [s.pin.place.id, s]))
  return (
    <>
      {clusters.map((c) => {
        if (c.x < -60 || c.y < -60 || c.x > view.width + 60 || c.y > view.height + 60) return null
        const members = c.ids.map((id) => byId.get(id)!.pin)
        const single = members.length === 1 ? members[0] : null
        const byGroup: Partial<Record<MapGroup, number>> = {}
        let way = 0
        for (const m of members) { way += m.onTheWay.length; for (const g of MAP_GROUPS) if (m.byGroup[g]) byGroup[g] = (byGroup[g] ?? 0) + (m.byGroup[g] ?? 0) }
        const onlyWater = members.every((m) => m.here.length === 0)
        const selected = single ? pick?.kind === 'place' && pick.id === single.place.id : pick?.kind === 'cluster' && pick.ids.join() === c.ids.join()
        const title = single ? pinTitle(single) : `${members.map((m) => m.place.name).join(', ')}\n${c.count} boxes. Click to see each place.`
        return (
          <div key={c.ids.join()} className="absolute" style={{ left: c.x, top: c.y, transform: 'translate(-50%, -50%)', zIndex: selected ? 30 : Math.min(20, 1 + Math.round(c.count / 20)) }}>
            <button type="button" title={title} aria-label={title.replace(/\n/g, '. ')}
              onClick={(e) => { e.stopPropagation(); if (view.wasDrag()) return; onPick(single ? { kind: 'place', id: single.place.id } : { kind: 'cluster', ids: c.ids }) }}
              onDoubleClick={(e) => { e.stopPropagation(); view.zoomAt(c.x, c.y, 2) }}
              className={`relative flex items-center justify-center rounded-full shadow-card transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-surface' : ''}`}
              style={{ width: c.size, height: c.size, background: onlyWater ? 'var(--surface)' : ringFor(colourBy, members.flatMap((m) => [...m.here, ...m.onTheWay]), byGroup), border: onlyWater ? '2px dashed var(--accent)' : undefined }}>
              <span className="flex items-center justify-center rounded-full bg-surface font-semibold tabular-nums text-text"
                style={{ width: c.size - (onlyWater ? 4 : 10), height: c.size - (onlyWater ? 4 : 10), fontSize: c.size >= 44 ? 14 : 12 }}>
                {c.count.toLocaleString('en-IN')}
              </span>
              {way > 0 && !onlyWater && (
                <span className="absolute -right-2 -top-2 inline-flex items-center gap-0.5 rounded-chip bg-accent px-1 py-px text-[10px] font-semibold text-accent-ink shadow-card">
                  <Ship size={10} aria-hidden="true" />{way}
                </span>
              )}
              {onlyWater && <Ship size={11} aria-hidden="true" className="absolute -bottom-1 rounded-full bg-surface text-accent" />}
            </button>
            {view.zoom >= 4 && (
              <span className="pointer-events-none absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded-chip bg-surface px-1.5 py-px text-[11px] font-medium text-text shadow-card">
                {single ? single.place.name : `${members.length} places`}
              </span>
            )}
          </div>
        )
      })}
    </>
  )
}

function BoxList({ ids, byId, extra }: { ids: string[]; byId: Map<string, KlBox>; extra?: (b: KlBox) => ReactNode }) {
  const [n, setN] = useState(40)
  const list = ids.map((id) => byId.get(id)).filter((b): b is KlBox => !!b)
  return (
    <div>
      <ul className="divide-y divide-border rounded-card border border-border">
        {list.slice(0, n).map((b) => (
          <li key={b.id} className="flex items-center justify-between gap-2 px-3 py-1.5 text-fs-body">
            <div className="min-w-0">
              <Link to={`/fleet/${encodeURIComponent(b.containerNo)}`} className="font-medium text-text hover:text-accent">{displayContainerNo(b.containerNo)}</Link>
              <p className="truncate text-fs-caption text-text-muted">{[b.sizeGroup, stateText(b), b.bookingRef, extra?.(b)].filter(Boolean).join(' · ')}</p>
            </div>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: MAP_GROUP_COLOR[b.group] }} title={MAP_GROUP_LABEL[b.group]} />
          </li>
        ))}
      </ul>
      {list.length > n && <button type="button" className="mt-1.5 text-fs-caption font-medium text-accent hover:underline" onClick={() => setN((x) => x + 80)}>Show {Math.min(80, list.length - n)} more of {list.length}</button>}
    </div>
  )
}

function Counts({ boxes }: { boxes: { sizeGroup: string; group: MapGroup }[] }) {
  const types = [...new Set(boxes.map((b) => b.sizeGroup))].sort()
  const gs = MAP_GROUPS.filter((g) => boxes.some((b) => b.group === g))
  if (!boxes.length) return null
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-fs-caption">
        <thead className="text-left text-text-muted"><tr><th className="py-1 pr-2 font-medium">State</th>{types.map((t) => <th key={t} className="px-1.5 py-1 text-right font-medium">{t}</th>)}<th className="py-1 pl-1.5 text-right font-medium">All</th></tr></thead>
        <tbody>
          {gs.map((g) => (
            <tr key={g} className="border-t border-border">
              <td className="py-1 pr-2 text-text"><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: MAP_GROUP_COLOR[g] }} />{MAP_GROUP_LABEL[g]}</td>
              {types.map((t) => <td key={t} className="px-1.5 py-1 text-right tabular-nums text-text">{boxes.filter((b) => b.group === g && b.sizeGroup === t).length || ''}</td>)}
              <td className="py-1 pl-1.5 text-right font-medium tabular-nums text-text">{boxes.filter((b) => b.group === g).length}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function PanelHead({ title, sub, onClose }: { title: string; sub?: string; onClose: () => void }) {
  return (
    <div className="mb-2 flex items-start justify-between gap-2">
      <div className="min-w-0"><p className="text-fs-section font-semibold text-text">{title}</p>{sub && <p className="text-fs-caption text-text-muted">{sub}</p>}</div>
      <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className="rounded-btn p-1 text-text-muted hover:bg-surface-head hover:text-text"><X size={15} /></button>
    </div>
  )
}

function HealthLine({ boxes }: { boxes: MapBox[] }) {
  const graded = boxes.filter((b) => b.grade)
  if (!graded.length) return null
  const g = gradeCounts(boxes.map((b) => ({ grade: b.grade ?? null })))
  const avg = averageAge(boxes.map((b) => ({ built: b.built ?? null, builtMonth: b.builtMonth ?? null })))
  const old = boxes.filter((b) => ageBand({ built: b.built ?? null, builtMonth: b.builtMonth ?? null }) === 'over20').length
  return (
    <div className="mt-3">
      <p className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Condition and age</p>
      <div className="mt-1 flex h-2 w-full overflow-hidden rounded-chip" aria-hidden="true">
        {[...GRADES, 'none' as const].map((k) => g[k] ? <div key={k} style={{ width: `${(g[k] / boxes.length) * 100}%`, background: GRADE_COLOR[k] }} /> : null)}
      </div>
      <p className="mt-1 text-fs-caption text-text-2">
        {GRADES.filter((k) => g[k]).map((k) => `${k} ${g[k]}`).join(' · ')}{g.none ? ` · no grade ${g.none}` : ''}
        {avg !== null ? ` · average age ${avg} years` : ''}{old ? ` · ${old} over 20 years` : ''}
      </p>
    </div>
  )
}

function SidePanel({ data, pick, setPick, pinById, byId, onShowInList, colourBy }: {
  data: ReturnType<typeof buildFleetMap>; pick: Pick; setPick: (p: Pick) => void; pinById: Map<string, PlacePin>; byId: Map<string, KlBox>
  onShowInList: (ids: string[], label: string) => void; colourBy: ColourBy
}) {
  const wrap = 'max-h-[480px] overflow-y-auto rounded-card border border-border p-3 lg:max-h-[470px]'
  const showBtn = (ids: string[], label: string) => (
    <button type="button" className="rounded-btn border border-border px-2.5 py-1 text-fs-caption font-medium text-text hover:bg-surface-head" onClick={() => onShowInList(ids, label)}>Show in the list</button>
  )

  if (pick?.kind === 'place') {
    const p = pinById.get(pick.id)
    if (!p) return <div className={wrap}><PanelHead title="Nothing here now" sub="The filters hide every box at this place." onClose={() => setPick(null)} /></div>
    const ids = [...p.here, ...p.onTheWay].map((b) => b.id)
    return (
      <div className={wrap}>
        <PanelHead title={p.place.name} sub={`${p.place.kind === 'icd' ? 'ICD' : p.place.kind === 'port' ? 'Port' : 'Town'}, ${p.place.country} · ${plural(p.here.length, 'box', 'boxes')} here${p.onTheWay.length ? `, ${p.onTheWay.length} on the way` : ''}`} onClose={() => setPick(null)} />
        <Counts boxes={[...p.here, ...p.onTheWay]} />
        <HealthLine boxes={[...p.here, ...p.onTheWay]} />
        {p.byDepot.length > 0 && p.here.length > 0 && (
          <div className="mt-3">
            <p className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Depot recorded on the box</p>
            <ul className="mt-1 space-y-0.5 text-fs-caption">{p.byDepot.map((d) => <li key={d.name} className="flex justify-between gap-2 text-text-2"><span className="truncate">{d.name}</span><span className="tabular-nums text-text">{d.count}</span></li>)}</ul>
          </div>
        )}
        <div className="my-3 flex flex-wrap gap-2">{showBtn(ids, p.place.name)}</div>
        <BoxList ids={ids} byId={byId} />
      </div>
    )
  }
  if (pick?.kind === 'cluster') {
    const members = pick.ids.map((id) => pinById.get(id)).filter((p): p is PlacePin => !!p)
    return (
      <div className={wrap}>
        <PanelHead title={`${members.length} places close together`} sub="Pick one, or zoom in to see them apart." onClose={() => setPick(null)} />
        <ul className="space-y-1">{members.map((m) => (
          <li key={m.place.id}><button type="button" onClick={() => setPick({ kind: 'place', id: m.place.id })} className="flex w-full items-center justify-between rounded-btn px-2 py-1.5 text-left text-fs-body text-text hover:bg-surface-head">
            <span>{m.place.name}</span><span className="tabular-nums text-text-2">{m.total}</span></button></li>
        ))}</ul>
      </div>
    )
  }
  if (pick?.kind === 'vessel') {
    const v = data.vessels.find((x) => x.key === pick.key)
    if (!v) return <div className={wrap}><PanelHead title="Nothing here now" sub="The filters hide these boxes." onClose={() => setPick(null)} /></div>
    return (
      <div className={wrap}>
        <PanelHead title={v.vessel} sub={`${v.voyage ? `Voyage ${v.voyage} · ` : ''}heading to ${v.nextPort} · ${plural(v.boxes.length, 'box', 'boxes')}`} onClose={() => setPick(null)} />
        <Counts boxes={v.boxes} />
        <HealthLine boxes={v.boxes} />
        <div className="my-3 flex flex-wrap gap-2">
          {showBtn(v.boxes.map((b) => b.id), `${v.vessel} to ${v.nextPort}`)}
          {v.placeId && pinById.has(v.placeId) && <button type="button" className="rounded-btn border border-border px-2.5 py-1 text-fs-caption font-medium text-text hover:bg-surface-head" onClick={() => setPick({ kind: 'place', id: v.placeId! })}>Open {v.nextPort}</button>}
        </div>
        <BoxList ids={v.boxes.map((b) => b.id)} byId={byId} />
      </div>
    )
  }
  if (pick?.kind === 'nomap') {
    const list = pick.label === '' ? data.noPlace : data.notOnMap.find((n) => n.label === pick.label)?.boxes ?? []
    const title = pick.label === '' ? 'No place recorded' : pick.label
    return (
      <div className={wrap}>
        <PanelHead title={title} sub={pick.label === '' ? 'No port or depot is typed on these boxes.' : 'The map does not know where this is yet.'} onClose={() => setPick(null)} />
        <Counts boxes={list} />
        <div className="my-3">{showBtn(list.map((b) => b.id), title)}</div>
        <BoxList ids={list.map((b) => b.id)} byId={byId} />
      </div>
    )
  }

  return (
    <div className={wrap}>
      <p className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">Places</p>
      {data.pins.length === 0 ? <p className="mt-1 text-fs-body text-text-muted">No box matches the filters.</p> : (
        <ul className="mt-1 space-y-0.5">{data.pins.map((p) => (
          <li key={p.place.id}><button type="button" onClick={() => setPick({ kind: 'place', id: p.place.id })} className="flex w-full items-center justify-between gap-2 rounded-btn px-2 py-1 text-left text-fs-body text-text hover:bg-surface-head">
            <span className="flex min-w-0 items-center gap-2"><span className="h-3 w-3 shrink-0 rounded-full" style={{ background: ringFor(colourBy, [...p.here, ...p.onTheWay], p.byGroup) }} /><span className="truncate">{p.place.name}</span></span>
            <span className="shrink-0 tabular-nums text-text-2">{p.here.length}{p.onTheWay.length > 0 && <span className="ml-1 inline-flex items-center gap-0.5 text-accent"><Ship size={11} aria-hidden="true" />{p.onTheWay.length}</span>}</span>
          </button></li>
        ))}</ul>
      )}
      {data.vessels.length > 0 && <VesselList vessels={data.vessels} onPick={(key) => setPick({ kind: 'vessel', key })} />}
      <p className="mt-3 text-fs-caption text-text-muted">Click a pin or a name to see its boxes.</p>
    </div>
  )
}

function VesselList({ vessels, onPick }: { vessels: VesselGroup[]; onPick: (key: string) => void }) {
  return (
    <>
      <p className="mt-4 text-fs-caption font-semibold uppercase tracking-wide text-text-muted">On board</p>
      <ul className="mt-1 space-y-0.5">{vessels.map((v) => (
        <li key={v.key}><button type="button" onClick={() => onPick(v.key)} className="flex w-full items-center justify-between gap-2 rounded-btn px-2 py-1 text-left text-fs-body hover:bg-surface-head">
          <span className="min-w-0"><span className="block truncate text-text">{v.vessel}{v.voyage ? ` ${v.voyage}` : ''}</span><span className="block truncate text-fs-caption text-text-muted">to {v.nextPort}</span></span>
          <Chip variant="transit">{v.boxes.length}</Chip>
        </button></li>
      ))}</ul>
    </>
  )
}
