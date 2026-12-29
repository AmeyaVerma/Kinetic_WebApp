import { resolvePlace, titleCasePlace, type FleetPlace } from './fleetPlaces'

/**
 * Fleet map counts (audit row 018). Pure: no database, no network, so the offline tests run it.
 * Every box comes from the same list the Fleet table shows (klFleet.loadFleet), with the same state group, so the map
 * and the list always agree. Counts are worked out here from each box's last move (or, before the fleet sheet is loaded,
 * from the old status and port typed on the box), never typed.
 *
 * Where a box is:
 *   * On the water: at its next port (the booking's port of discharge), counted as "on the way" to that place and grouped
 *     by vessel in the side list.
 *   * Anywhere else: the depot it was last moved to (its town), else the port, else the depot's town from the depot list,
 *     else the depot name. Boxes with a customer stay at the port or ICD they went out from.
 */
export type MapGroup = 'Available' | 'Out with customer' | 'Laden at port' | 'On water' | 'M&R' | 'On hold' | 'Leased out' | 'Out of fleet' | 'Unknown'
export const MAP_GROUPS: MapGroup[] = ['Available', 'Out with customer', 'Laden at port', 'On water', 'M&R', 'On hold', 'Leased out', 'Out of fleet', 'Unknown']
/** Plain words for the map legend (same groups as the Fleet tabs). */
export const MAP_GROUP_LABEL: Record<MapGroup, string> = {
  Available: 'Empty, available', 'Out with customer': 'With customer', 'Laden at port': 'Full at port', 'On water': 'On board',
  'M&R': 'In M&R', 'On hold': 'On hold', 'Leased out': 'Leased out', 'Out of fleet': 'Out of the fleet', Unknown: 'State not known',
}
/** Colours, the same as the Fleet bar: green only for a free box, yellow for full at port, blue for the water. */
export const MAP_GROUP_COLOR: Record<MapGroup, string> = {
  Available: 'var(--chip-delivered-fg)', 'Out with customer': 'var(--chip-transit-fg)', 'Laden at port': '#D9A400', 'On water': '#0284C7',
  'M&R': 'var(--chip-customs-fg)', 'On hold': 'var(--chip-hold-fg)', 'Leased out': 'var(--chip-booked-fg)', 'Out of fleet': 'var(--border)', Unknown: 'var(--text-muted)',
}
/** Shown on the map unless the user picks them: boxes off-hire or lost are not part of the working fleet. */
export const DEFAULT_MAP_GROUPS: MapGroup[] = MAP_GROUPS.filter((g) => g !== 'Out of fleet')

export interface MapBox {
  id: string
  containerNo: string
  sizeGroup: string
  group: MapGroup
  port: string | null
  depot: string | null
  /** Set only when the box's place comes from a recorded depot move (not from the old typed depot). */
  depotId: string | null
  bookingRef: string | null
  vessel: string | null
  voyage: string | null
  pod: string | null
  /** 1400: grade and build date, for colouring the map by grade or age. */
  grade?: 'A' | 'B' | 'C' | null
  built?: number | null
  builtMonth?: number | null
}

export interface PlacePin {
  place: FleetPlace
  /** Boxes physically at this place (port, ICD or its depots). */
  here: MapBox[]
  /** Boxes on the water heading to this place. */
  onTheWay: MapBox[]
  byType: Record<string, number>
  byGroup: Partial<Record<MapGroup, number>>
  /** Boxes at this place by depot (or "Port" when no depot is known). */
  byDepot: { name: string; count: number }[]
  total: number
}
export interface VesselGroup { key: string; vessel: string; voyage: string | null; nextPort: string; placeId: string | null; boxes: MapBox[] }
export interface NotOnMap { label: string; boxes: MapBox[] }
export interface FleetMapData {
  pins: PlacePin[]
  vessels: VesselGroup[]
  notOnMap: NotOnMap[]
  noPlace: MapBox[]
  /** Boxes that pass the filters (on the map, not on the map, or with no place). */
  shown: number
  /** Boxes left out by the filters. */
  hidden: number
}
export interface MapFilters { types?: string[] | null; groups?: MapGroup[] | null }

const t = (s: string | null | undefined) => (s ?? '').trim()

/** The texts that say where a box is, best first. `depotTown` maps a depot name (lower case) to its town in the depot list. */
export function placeTexts(b: MapBox, depotTown: Map<string, string>): string[] {
  const town = (d: string | null) => (d ? depotTown.get(d.trim().toLowerCase()) ?? '' : '')
  const out = b.group === 'On water'
    ? [t(b.pod), t(b.port)]
    : b.depotId ? [town(b.depot), t(b.depot), t(b.port)] : [t(b.port), t(b.depot), town(b.depot)]
  return out.filter(Boolean)
}

export interface BoxWhere { place: FleetPlace | null; text: string | null }
export function whereIs(b: MapBox, depotTown: Map<string, string>): BoxWhere {
  const texts = placeTexts(b, depotTown)
  for (const x of texts) { const p = resolvePlace(x); if (p) return { place: p, text: x } }
  return { place: null, text: texts[0] ?? null }
}

const inc = <K extends string>(m: Partial<Record<K, number>>, k: K) => { m[k] = (m[k] ?? 0) + 1 }

/** Groups the boxes by place for the map. Filters: box types (sizeGroup) and state groups; empty or null means all. */
export function buildFleetMap(boxes: MapBox[], depotTown: Map<string, string>, f: MapFilters = {}): FleetMapData {
  const types = f.types && f.types.length ? new Set(f.types) : null
  const groups = new Set<MapGroup>(f.groups && f.groups.length ? f.groups : DEFAULT_MAP_GROUPS)
  const pins = new Map<string, PlacePin>()
  const vessels = new Map<string, VesselGroup>()
  const notOnMap = new Map<string, NotOnMap>()
  const noPlace: MapBox[] = []
  let shown = 0
  let hidden = 0
  for (const b of boxes) {
    if ((types && !types.has(b.sizeGroup)) || !groups.has(b.group)) { hidden++; continue }
    shown++
    const w = whereIs(b, depotTown)
    if (b.group === 'On water') {
      const vessel = t(b.vessel) || 'Vessel not recorded'
      const next = w.place?.name ?? (w.text ? titleCasePlace(w.text) : 'Next port not recorded')
      const key = `${vessel}|${t(b.voyage)}|${next}`
      const v = vessels.get(key) ?? { key, vessel, voyage: t(b.voyage) || null, nextPort: next, placeId: w.place?.id ?? null, boxes: [] }
      v.boxes.push(b)
      vessels.set(key, v)
    }
    if (!w.place) {
      if (!w.text) { noPlace.push(b); continue }
      const label = titleCasePlace(w.text)
      const k = label.toLowerCase()
      const n = notOnMap.get(k) ?? { label, boxes: [] }
      n.boxes.push(b)
      notOnMap.set(k, n)
      continue
    }
    const pin = pins.get(w.place.id) ?? { place: w.place, here: [], onTheWay: [], byType: {}, byGroup: {}, byDepot: [], total: 0 }
    if (b.group === 'On water') pin.onTheWay.push(b)
    else pin.here.push(b)
    inc(pin.byType, b.sizeGroup)
    inc(pin.byGroup, b.group)
    pin.total++
    pins.set(w.place.id, pin)
  }
  for (const pin of pins.values()) {
    const d = new Map<string, number>()
    for (const b of pin.here) {
      const name = b.depot ? titleCasePlace(b.depot) : 'Depot not recorded'
      d.set(name, (d.get(name) ?? 0) + 1)
    }
    pin.byDepot = [...d.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }
  return {
    pins: [...pins.values()].sort((a, b) => b.total - a.total || a.place.name.localeCompare(b.place.name)),
    vessels: [...vessels.values()].sort((a, b) => b.boxes.length - a.boxes.length || a.vessel.localeCompare(b.vessel)),
    notOnMap: [...notOnMap.values()].sort((a, b) => b.boxes.length - a.boxes.length || a.label.localeCompare(b.label)),
    noPlace, shown, hidden,
  }
}

/** Pin size in pixels (diameter) for a box count: grows with the square root so a big depot does not hide the rest. */
export function pinSize(count: number): number {
  return Math.round(Math.min(64, 26 + Math.sqrt(Math.max(0, count)) * 3.6))
}

/** A conic-gradient ring for a pin, one slice per state group, in the legend order. */
export function pinRing(byGroup: Partial<Record<MapGroup, number>>): string {
  const total = MAP_GROUPS.reduce((s, g) => s + (byGroup[g] ?? 0), 0)
  if (!total) return 'var(--border)'
  let at = 0
  const parts: string[] = []
  for (const g of MAP_GROUPS) {
    const n = byGroup[g] ?? 0
    if (!n) continue
    const from = (at / total) * 100
    at += n
    parts.push(`${MAP_GROUP_COLOR[g]} ${from.toFixed(2)}% ${((at / total) * 100).toFixed(2)}%`)
  }
  return `conic-gradient(${parts.join(', ')})`
}

/**
 * Screen clusters: pins whose circles would overlap at the current zoom are drawn as one, with the places listed when it is
 * clicked. Greedy, biggest first, so the busiest place keeps its own spot. Input x / y are screen pixels.
 */
export interface ScreenPin { id: string; x: number; y: number; size: number; count: number }
export interface Cluster { x: number; y: number; size: number; count: number; ids: string[] }
export function clusterPins(pins: ScreenPin[], overlap = 0.8): Cluster[] {
  const out: Cluster[] = []
  for (const p of [...pins].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))) {
    const hit = out.find((c) => Math.hypot(c.x - p.x, c.y - p.y) < ((c.size + p.size) / 2) * overlap)
    if (hit) { hit.ids.push(p.id); hit.count += p.count; hit.size = pinSize(hit.count) }
    else out.push({ x: p.x, y: p.y, size: p.size, count: p.count, ids: [p.id] })
  }
  return out
}
