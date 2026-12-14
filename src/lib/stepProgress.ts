/**
 * Siddharth 59, 60, 61, 63, 76, 77, 78, 88, 89: the one place that works out where a booking's lifecycle stands.
 * The booking header, the Lifecycle tab, the Bookings list and the Tracker all call this with the booking's own step list
 * and its live ticks, so the step count and the "Next action" are the same everywhere.
 *
 * Rules (same as the database's ff_recompute_lifecycle):
 * - Only required steps count. Optional steps are listed apart and never in the total.
 * - A step marked Not applicable (a skipped tick) leaves the total.
 * - Done = required steps with a live tick that is not skipped.
 * - Next action = the first required step, in lifecycle order, with no live tick at all.
 * - Current step = the last required step, in lifecycle order, that is done.
 */
export interface ProgStep { id: string; seq: number; name: string; optional?: boolean | null }
export interface ProgTick { skipped: boolean }

export interface StepProgress<T extends ProgStep> {
  done: number
  total: number
  optional: number
  next: T | null
  /** the next step's name without "(optional)" */
  nextName: string | null
  current: T | null
  currentName: string | null
  /** every required step is handled */
  allDone: boolean
}

/** The step name without a trailing "(optional)" or "optional". */
export const plainStepName = (name: string) => name.replace(/\s*\(optional\)\s*$/i, '').replace(/\s*optional\s*$/i, '').trim()

export function stepProgress<T extends ProgStep>(steps: readonly T[], live: ReadonlyMap<string, ProgTick>): StepProgress<T> {
  const ordered = [...steps].sort((a, b) => a.seq - b.seq)
  const required = ordered.filter((s) => !s.optional)
  const total = required.filter((s) => !live.get(s.id)?.skipped).length
  const doneList = required.filter((s) => live.has(s.id) && !live.get(s.id)!.skipped)
  const next = required.find((s) => !live.has(s.id)) ?? null
  const current = doneList.length ? doneList[doneList.length - 1] : null
  return {
    done: doneList.length,
    total,
    optional: ordered.length - required.length,
    next,
    nextName: next ? plainStepName(next.name) : null,
    current,
    currentName: current ? plainStepName(current.name) : null,
    allDone: required.length > 0 && !next,
  }
}

/** "3 of 24 steps done": 3 required steps done out of 24. The same words on the header, the Lifecycle tab, the Bookings list and the Tracker.
    Bug 34: it used to read "Step 3 of 24", which beside "Next action: Booking request received" read as if step 3 were that step. */
export const stepCount = (done: number, total: number) => `${done} of ${total || '—'} steps done`

/** What the "Next action" line and the Next step columns show. */
export const nextActionText = (p: Pick<StepProgress<ProgStep>, 'nextName' | 'allDone'>) => p.nextName ?? (p.allDone ? 'All steps done' : '—')

/** Siddharth 60: "Late" always names the step that is late. */
export const lateText = (stepName: string | null | undefined, days?: number | null) =>
  `Late on ${stepName || 'the next step'}${days ? `: nothing ticked for ${days} day${days === 1 ? '' : 's'}` : ''}`
