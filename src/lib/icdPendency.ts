import type { MnrBox } from './rksMnr'
import { pendencyCounts, pendencyRows, type RouteCount } from './rksPendency'

/** RKS Home "ICD pendency" card (Ameya, 21 Dec): the ICD routes of Reports > MNR > Pendency, with the containers at the port and not yet at the ICD. */
export interface IcdPendency { atPort: number; longest: number | null; routes: (RouteCount & { longest: number | null })[] }

/** Pure: the ICD routes only, the containers at the port and not yet at the ICD, and the longest wait (days since port in). */
export function icdPendencyOf(boxes: MnrBox[], today: string): IcdPendency {
  const rows = pendencyRows(boxes, today).filter((r) => !r.same)
  const waits = (route: string | null) => rows.filter((r) => r.status === 'podonly' && (route === null || r.route === route)).map((r) => r.days ?? 0)
  const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null)
  const routes = pendencyCounts(rows).routes.filter((c) => c.by.podonly + c.by.atfinal + c.by.arrive > 0).map((c) => ({ ...c, longest: max(waits(c.route)) }))
  const all = waits(null)
  return { atPort: all.length, longest: max(all), routes }
}
