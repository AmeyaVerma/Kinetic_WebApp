import type { KlBox } from '../../../pages/kinetic/klFleet'
import { daysInState } from '../../../pages/kinetic/klFleet'
import { ageBand, AGE_LABEL, GRADE_LABEL, onWatch, WATCH_LABEL, type AgeBand, type Grade, type WatchKey } from '../../../pages/kinetic/klFleetHealth'

/** What a click on the Fleet health strip filters the box list by (migration 1400). */
export interface HealthFilter { grade?: Grade | 'none'; age?: AgeBand; year?: number; watch?: WatchKey }

const EMPTY_STATES = new Set(['available', 'empty_returned', 'damaged'])
export const isEmptyInDepot = (b: KlBox) => !!b.fleetStatus && EMPTY_STATES.has(b.fleetStatus)

export function matchesHealth(b: KlBox, f: HealthFilter | null, now: number): boolean {
  if (!f) return true
  if (f.grade && (b.grade ?? 'none') !== f.grade) return false
  if (f.year && b.built !== f.year) return false
  if (f.age && ageBand(b, new Date(now)) !== f.age) return false
  if (f.watch && !onWatch(f.watch, b, daysInState(b, now), isEmptyInDepot(b))) return false
  return true
}

export function healthFilterLabel(f: HealthFilter): string {
  if (f.grade) return GRADE_LABEL[f.grade]
  if (f.year) return `Built ${f.year}`
  if (f.age) return AGE_LABEL[f.age]
  if (f.watch) return WATCH_LABEL[f.watch]
  return ''
}

