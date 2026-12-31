import { istDay } from './dates.ts'

/**
 * How every list with a POD ETA opens (Siddharth, 31 Dec: "make sure all LISTS are made POD ETA wise by default"). The next arrival stands first, then the
 * later ones; what has already arrived comes after, the latest arrival first; no ETA goes last. Any other order the person picks still works.
 * Lists of work still open after arrival (delivery orders, BL pending) use etaAsc instead: the one that arrived longest ago is the most pressing.
 */
type Day = string | null | undefined
export function compareEta(a: Day, b: Day, today: string = istDay(new Date())): number {
  const x = istDay(a), y = istDay(b)
  if (!x || !y) return x === y ? 0 : x ? -1 : 1
  const nx = x >= today, ny = y >= today
  if (nx !== ny) return nx ? -1 : 1
  return nx ? x.localeCompare(y) : y.localeCompare(x)
}
/** Sorted by compareEta; rows with the same day keep the order they came in. */
export function byEta<T>(rows: readonly T[], eta: (r: T) => Day, today: string = istDay(new Date())): T[] {
  return [...rows].sort((a, b) => compareEta(eta(a), eta(b), today))
}
/** The earliest ETA first, no ETA last. */
export const etaAsc = (a: Day, b: Day): number => (istDay(a) || '9999').localeCompare(istDay(b) || '9999')
/** A sort kept with a saved view from before 31 Dec: "Newest first" was the default then, not a choice, so the list opens by POD ETA. */
export const keptSort = <S extends string>(v: { sort?: S; picked?: boolean }): S | undefined => (v.sort === 'newest' && !v.picked ? undefined : v.sort)
