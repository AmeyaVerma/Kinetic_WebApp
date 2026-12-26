import type { MnrBox } from './rksMnr'
import { isIcd } from './finalPlace.ts'
import { pendencyRows, samePlace, type PendStatus } from './rksPendency'
import { teuOfBooking, teuOfType } from '../components/reports/ops/teu'

/**
 * MNR TEU totals (Siddharth, 22 Dec: "total teus for Nhava Sheva and for ICD"). Import containers of open bookings, the same bookings, places
 * and stages as the pendency report (rks_mnr_boxes, lib/rksPendency.ts), counted in TEU (20 ft = 1, 40 and 45 ft = 2, lib teu.ts).
 *  - Nhava Sheva: the booking ends at Nhava Sheva (no FPOD, or the FPOD is the port itself).
 *  - ICD: the booking goes on to another final place after its port of discharge.
 *  - Onward ports: the booking goes on to another port, such as Hazira, which is not an ICD (Siddharth, 25 Dec).
 *  - Other ports: ends at a port that is not Nhava Sheva. In neither total, and not shown on the page (he asked for the two only).
 * Containers booked but not added to the booking yet count too, on their own line, by the size on the booking. One with no size anywhere is
 * reported as `unsized`, never guessed.
 */
export type TeuStage = PendStatus | 'notadded'
export const TEU_STAGES: TeuStage[] = ['notadded', 'arrive', 'podonly', 'atfinal', 'out', 'back']
export interface TeuGroup { teu: number; containers: number; n20: number; n40: number; unsized: number; by: Record<TeuStage, number>; places: { name: string; teu: number }[] }

const isNhavaSheva = (name: string | null | undefined) => /nhava\s*sheva|jawaharlal\s*nehru|\bjnpt\b|innsa/i.test(name ?? '')
const empty = (): TeuGroup => ({ teu: 0, containers: 0, n20: 0, n40: 0, unsized: 0, by: { notadded: 0, arrive: 0, podonly: 0, atfinal: 0, out: 0, back: 0 }, places: [] })

export function portTeu(boxes: MnrBox[], today: string): { nhava: TeuGroup; icd: TeuGroup; onward: TeuGroup; other: TeuGroup } {
  const out = { nhava: empty(), icd: empty(), onward: empty(), other: empty() }
  const status = new Map(pendencyRows(boxes, today).map((r) => [r.containerId, r.status]))
  const by = new Map<string, MnrBox[]>()
  for (const b of boxes) if (b.booking_type === 'Import') by.set(b.ff_id, [...(by.get(b.ff_id) ?? []), b])
  for (const rows of by.values()) {
    const f = rows[0]
    const same = samePlace(f.pod, f.fpod, f.pod_port_id, f.fpod_port_id)
    const g = !same ? (isIcd(f.fpod) ? out.icd : out.onward) : isNhavaSheva(f.pod) ? out.nhava : out.other
    const name = ((same ? f.pod : f.fpod) ?? '').trim() || 'Port not set'
    const own = `${f.booking_size ?? ''} ${f.booking_ctype ?? ''}`
    const add = (stage: TeuStage, n: number, teu: number) => {
      g.containers += n
      if (teu === 1) g.n20 += n; else if (teu === 2) g.n40 += n; else { g.unsized += n; return }
      g.teu += n * teu; g.by[stage] += n * teu
      const p = g.places.find((x) => x.name === name)
      if (p) p.teu += n * teu; else g.places.push({ name, teu: n * teu })
    }
    const list = rows.filter((b) => b.container_id)
    for (const b of list) add(status.get(b.container_id!) ?? 'arrive', 1, teuOfType(b.size_type) || teuOfType(own))
    const booked = teuOfBooking({ rows: [], count: f.booking_containers, size: f.booking_size, type: f.booking_ctype }).containers
    if (booked > list.length) add('notadded', booked - list.length, teuOfType(own))
  }
  for (const g of Object.values(out)) g.places.sort((a, b) => b.teu - a.teu || a.name.localeCompare(b.name))
  return out
}
