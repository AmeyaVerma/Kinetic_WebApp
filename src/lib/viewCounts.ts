/**
 * The number beside a saved view, counted now with the list's own rule (the same function the page filters with), without opening the page.
 * A list with no counter here gives null: its view shows the number it had when it was last open.
 */
export interface CountedView { path: string; search: string; kept: Record<string, unknown> }
type Counter = (v: CountedView) => Promise<number | null>

const COUNTERS: Record<string, () => Promise<Counter>> = {
  '/freight': () => import('../components/ops/OpsBookings').then((m) => m.countBookingsView),
  '/nvocc': () => import('../pages/NvoccPage').then((m) => m.countNvoccView),
  '/fleet': () => import('../pages/kinetic/FleetPage').then((m) => m.countFleetView),
}
export async function countView(v: CountedView): Promise<number | null> {
  const get = COUNTERS[v.path]
  return get ? (await get())(v) : null
}
