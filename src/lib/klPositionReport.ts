import { resolvePlace } from '../components/kinetic/fleet/fleetPlaces'
import { CONTAINER_OP_STATUSES, type ContainerOpStatus } from './types'

/**
 * Container position report (Kinetic): counted from the same container states as the Fleet page, so the two always agree. Nothing is typed for it.
 * The columns are the report's own. "Loaded in CFS" is not a state Fleet keeps, so that column stays empty; the page says so.
 */
export interface PositionBox { fleetStatus: string | null; sizeGroup: string; port: string | null; depot: string | null }
const COLUMN: Record<string, ContainerOpStatus> = {
  available: 'MT', empty_returned: 'MT', damaged: 'MT', hold: 'MT', empty_out: 'EXP_PICKUP', full_in: 'LOADED_IN_PORT',
  on_vessel: 'INTRANSIT', in_transshipment: 'INTRANSIT', discharged: 'IMP_LOADED', full_out: 'DO_ISSUE',
}
const GONE = new Set(['off_hire', 'total_loss', 'leased_out'])
export const POSITION_SIZES = ['20HD', '40RF'] as const
const sizeOf = (g: string): (typeof POSITION_SIZES)[number] | null => (/^20(?!R)/.test(g) ? '20HD' : /^40R/.test(g) ? '40RF' : null)

const PLACES: [string, string][] = [['nhava-sheva', 'NSA'], ['mundra', 'MUN'], ['bandar-abbas', 'BND'], ['sohar', 'SOHAR'], ['jebel-ali', 'JEA']]
/** The report's row for one container: the two depots it names, else the port. */
function rowOf(b: PositionBox): [string, string] {
  if (/star\s*marine/i.test(b.depot ?? '')) return ['star-marine', 'BND Star Marine']
  if (/al\s*marsa/i.test(b.depot ?? '')) return ['al-marsa', 'Al Marsa']
  const p = resolvePlace(b.port) ?? resolvePlace(b.depot)
  if (!p) return ['?', 'Place not known']
  return PLACES.find(([id]) => id === p.id) ?? [p.id, p.name]
}

export interface PositionRow { key: string; label: string; counts: Record<string, number>; total: number }
export interface PositionReport { rows: PositionRow[]; total: PositionRow; /** off-hire, lost or leased out */ gone: number; /** a size the report has no column for */ otherSize: number; /** no state known yet */ noState: number }

export function positionReport(boxes: PositionBox[]): PositionReport {
  const empty = (key: string, label: string): PositionRow => ({ key, label, total: 0, counts: Object.fromEntries(CONTAINER_OP_STATUSES.flatMap((s) => POSITION_SIZES.map((z) => [`${s.value}:${z}`, 0]))) })
  const fixed = [...PLACES, ['star-marine', 'BND Star Marine'], ['al-marsa', 'Al Marsa']].map(([k, l]) => empty(k, l)), more = new Map<string, PositionRow>()
  const total = empty('total', 'TOTAL')
  let gone = 0, otherSize = 0, noState = 0
  for (const b of boxes) {
    const s = b.fleetStatus ?? ''
    if (GONE.has(s)) { gone++; continue }
    const col = COLUMN[s], size = sizeOf(b.sizeGroup)
    if (!col) { noState++; continue }
    if (!size) { otherSize++; continue }
    const [key, label] = rowOf(b)
    let row = fixed.find((r) => r.key === key) ?? more.get(key)
    if (!row) { row = empty(key, label); more.set(key, row) }
    for (const r of [row, total]) { r.counts[`${col}:${size}`]++; r.total++ }
  }
  const rest = [...more.values()].sort((a, b) => Number(a.key === '?') - Number(b.key === '?') || a.label.localeCompare(b.label))
  return { rows: [...fixed, ...rest], total, gone, otherSize, noState }
}
