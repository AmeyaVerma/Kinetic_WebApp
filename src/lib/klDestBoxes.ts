import type { KlBoxRow } from './klBoxes'

/**
 * Kinetic Home, "Containers at destination" (Siddharth, 2 Jan 2027: "Add NVOCC boxes"): our own NVOCC boxes counted in the same four groups as the
 * freight containers beside them. A box is at destination once it has a Discharged (or Port in) date and is not back; its days are those of the
 * destination clock ("t", lib/klFreeDays) as MNR tracking shows them, so each figure opens the list that holds it. Boxes of open bookings only, no amounts.
 */
export interface DestPart { key: 'in' | 'soon' | 'over' | 'back'; label: string; value: number; tone: 'a' | 'b' | 'danger' | 'muted'; to: string }
export interface NvDest { parts: DestPart[]; /** at destination with no free days set, so no last day can be counted */ noFree: number }
type Row = Pick<KlBoxRow, 'no' | 'back' | 'clock' | 'left' | 'd'>

const LIST = '/free-days?tab=tracking'
export function nvDest(rows: Row[]): NvDest {
  const boxes = rows.filter((r) => !!r.no)
  const here = boxes.filter((r) => !r.back && !!(r.d?.discharge || r.d?.port_in))
  const left = (r: Row) => (r.clock === 't' && r.left !== null && r.left !== undefined ? r.left : null)
  const n = (test: (days: number) => boolean) => here.filter((r) => { const d = left(r); return d !== null && test(d) }).length
  return {
    parts: [
      { key: 'in', label: 'Inside free days', value: n((d) => d > 3), tone: 'a', to: LIST },
      { key: 'soon', label: 'Ending in 3 days', value: n((d) => d >= 0 && d <= 3), tone: 'b', to: `${LIST}&nf=soon` },
      { key: 'over', label: 'Over free days', value: n((d) => d < 0), tone: 'danger', to: `${LIST}&nf=over` },
      { key: 'back', label: 'Empty returned', value: boxes.filter((r) => r.back).length, tone: 'muted', to: `${LIST}&nf=back` },
    ],
    noFree: here.filter((r) => left(r) === null).length,
  }
}
