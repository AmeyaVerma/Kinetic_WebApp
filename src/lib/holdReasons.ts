/**
 * Hold reasons (RKS audit F191). The last two say what became of the booking and show as their own mark in place of "On hold":
 * there is no Cancel button at RKS. A number marked "Number free to reuse" may be reused although its planned dates have passed (SQL 3325).
 */
export const HOLD_REASONS = ['Customer asked', 'Documents missing', 'Payment pending', 'Line or vessel issue', 'Customs issue']
export const RETIRED_REASONS = ['Cancelled by customer', 'Number free to reuse'] as const

export const retiredMark = (reason: string | null | undefined): (typeof RETIRED_REASONS)[number] | null =>
  RETIRED_REASONS.find((r) => String(reason ?? '').trim().toLowerCase().startsWith(r.toLowerCase())) ?? null

/** The word for a booking on hold: its own mark, else "On hold". */
export const holdWord = (reason: string | null | undefined): string => retiredMark(reason) ?? 'On hold'
/** "On hold: Payment pending", "Cancelled by customer", "Number free to reuse: Wrong booking". */
export const holdLine = (reason: string | null | undefined): string => (retiredMark(reason) ? String(reason).trim() : `On hold: ${reason?.trim() || 'no reason given'}`)

/** A booking emptied by "Clear booking for reuse" (SQL 4023): the number waits on hold and the booking has no customer. */
export const isCleared = (f: { onHold?: boolean | null; holdReason?: string | null; customerName?: string | null }): boolean =>
  !!f.onHold && retiredMark(f.holdReason) === 'Number free to reuse' && !f.customerName
