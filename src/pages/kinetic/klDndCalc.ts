/**
 * D&D slab calculation for Kinetic (no database, no network: safe to run in offline tests).
 *
 * Rules decided for audit row 017 (17 Dec, assumed yes, Ameya can change them):
 *   * Free days follow the booking defaults: 5 at origin (export), 14 at destination (import), unless the booking,
 *     its CRO or a customer agreement says otherwise. The tariff carries the same defaults (SQL 1351).
 *   * Slabs count from the end of the box's free days, for imports too: the first chargeable day is billed at the
 *     1st week rate (K-F69). Approved waiver days are added on top of the free days and never restart the slabs.
 *   * Days are calendar days with the start day counted, as the database clock (kl_box_clock) counts them.
 *
 * The old rule (import slabs counted on the tariff's standard free days, so 14 free days started at the 2nd week rate)
 * is still available as `slabsFrom: 'tariff_free_days'`, the same switch as Settings > NVOCC rules.
 */
export const DND_DEFAULT_FREE_DAYS = { Export: 5, Import: 14 } as const
export type DndDirection = 'Export' | 'Import'
export type SlabsFrom = 'free_days_end' | 'tariff_free_days'

export interface DndSlab { fromDay: number; toDay: number | null; rate20: number | null; rate40: number | null }

export interface DndChargeInput {
  slabs: DndSlab[]
  /** Free days that apply to the box (booking, CRO, agreement or tariff), without waived days. */
  freeDays: number
  /** Approved waiver days, added on top of the free days. */
  waivedDays?: number
  /** Calendar days the box has been on the clock, start day counted. */
  daysUsed: number
  size: '20' | '40'
  direction?: DndDirection
  slabsFrom?: SlabsFrom
  /** The tariff's own free days; used only with slabsFrom 'tariff_free_days' on imports. */
  tariffFreeDays?: number
}

export interface DndChargeLine { slab: number; fromDay: number; toDay: number | null; days: number; rate: number | null; amount: number | null }
export interface DndCharge {
  chargeableDays: number
  /** Slab day the first chargeable day is billed at (1 = 1st week rate), or null when nothing is chargeable. */
  firstSlabDay: number | null
  lines: DndChargeLine[]
  /** Total, or null when a day falls in a slab whose rate is not filled yet. */
  amount: number | null
  missingRate: boolean
}

/** Days counted before slab day 1. */
export function dndSlabBase(i: Pick<DndChargeInput, 'freeDays' | 'direction' | 'slabsFrom' | 'tariffFreeDays'>): number {
  if ((i.slabsFrom ?? 'free_days_end') === 'tariff_free_days' && i.direction === 'Import' && i.tariffFreeDays !== undefined) {
    return Math.min(i.freeDays, i.tariffFreeDays)
  }
  return i.freeDays
}

const rateOf = (s: DndSlab, size: '20' | '40'): number | null => {
  const v = size === '40' ? s.rate40 : s.rate20
  return v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v)
}

/** Works out the chargeable days and the amount of one box, slab by slab. */
export function dndCharge(i: DndChargeInput): DndCharge {
  const free = Math.max(0, i.freeDays) + Math.max(0, i.waivedDays ?? 0)
  const base = dndSlabBase(i)
  const slabs = [...i.slabs].sort((a, b) => a.fromDay - b.fromDay)
  const lines = new Map<number, DndChargeLine>()
  let chargeable = 0
  let firstSlabDay: number | null = null
  let missing = false
  for (let d = free + 1; d <= i.daysUsed; d++) {
    const n = d - base
    if (n < 1) continue
    chargeable++
    if (firstSlabDay === null) firstSlabDay = n
    const k = slabs.findIndex((s) => s.fromDay <= n && (s.toDay === null || s.toDay >= n))
    const s = k >= 0 ? slabs[k] : null
    const rate = s ? rateOf(s, i.size) : null
    if (rate === null) missing = true
    const line = lines.get(k) ?? { slab: k, fromDay: s?.fromDay ?? n, toDay: s?.toDay ?? null, days: 0, rate, amount: rate === null ? null : 0 }
    line.days++
    if (line.amount !== null && rate !== null) line.amount += rate
    lines.set(k, line)
  }
  const list = [...lines.values()].sort((a, b) => a.fromDay - b.fromDay)
  const amount = missing ? null : list.reduce((t, l) => t + (l.amount ?? 0), 0)
  return { chargeableDays: chargeable, firstSlabDay, lines: list, amount, missingRate: missing }
}

/** "1st week", "2nd week" ... and "5th week on" for the last, open slab. */
export function slabName(i: number, last: boolean): string {
  const ord = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'][i] ?? `${i + 1}th`
  return last ? `${ord} week on` : `${ord} week`
}

/** "Days 1 to 7" / "Day 29 on" for a slab, counted after the free days. */
export function slabDays(s: Pick<DndSlab, 'fromDay' | 'toDay'>): string {
  if (s.toDay === null) return `Day ${s.fromDay} on`
  if (s.toDay === s.fromDay) return `Day ${s.fromDay}`
  return `Days ${s.fromDay} to ${s.toDay}`
}

/** A rate cell: the number, or "To be filled" when the rate is empty. */
export function rateText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return 'To be filled'
  return Number(v).toLocaleString('en-IN')
}
