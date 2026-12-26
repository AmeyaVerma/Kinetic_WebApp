/**
 * Siddharth 59, 60, 61, 63, 76, 77, 78, 88, 89: the one place that works out where a booking's lifecycle stands.
 * The booking header, the Lifecycle tab, the Bookings list and the Tracker all call this with the booking's own step list
 * and its live ticks, so the step count and the "Next action" are the same everywhere.
 *
 * Rules (same as the database's ff_recompute_lifecycle):
 * - Only required steps count. Optional steps are listed apart and never in the total.
 * - A step marked Not applicable (a skipped tick) leaves the total.
 * - Done = required steps with a live tick that is not skipped.
 * - Next action = the first required step, in lifecycle order, with no live tick at all. On a list with phases (SQL 2215) it is
 *   taken by phase instead: see phasedNext.
 * - Current step = the last required step, in lifecycle order, that is done.
 */
export interface ProgStep { id: string; seq: number; name: string; optional?: boolean | null; phase?: number | null; is_closing?: boolean | null }

/** SQL 2215 (Ameya 20 Dec, 8 phases): Billing runs alongside the other phases; Close is the last. Same numbers as ff_lc_next_step. */
export const BILLING_PHASE = 7
export const CLOSE_PHASE = 8

/** Each step's phase in list order. A step with no phase of its own (one added later in the master) takes the phase of the step before it. */
export function stepPhases<T extends ProgStep>(ordered: readonly T[]): Map<string, number> {
  const out = new Map<string, number>()
  let last = 0
  for (const s of ordered) { if (s.phase != null) last = Math.max(last, Number(s.phase)); out.set(s.id, s.phase != null ? Number(s.phase) : last || 1) }
  return out
}
export const hasPhases = (steps: readonly ProgStep[]) => steps.some((s) => s.phase != null)

/**
 * SQL 2215: the next step by phase. The furthest phase reached (any tick outside Billing and Close) decides where the booking stands;
 * the next step is the first open required step in that phase or a later one, then Billing, then Close shipment, then a step left open
 * in an earlier phase. A booking that has arrived no longer shows "Booking request received". Same rule as ff_lc_next_step.
 */
export function phasedNext<T extends ProgStep>(ordered: readonly T[], live: ReadonlyMap<string, ProgTick>): T | null {
  const ph = stepPhases(ordered)
  const reached = ordered.filter((s) => (ph.get(s.id) ?? 1) < BILLING_PHASE && live.has(s.id) && !live.get(s.id)!.skipped).map((s) => ph.get(s.id) ?? 1)
  const cur = reached.length ? Math.max(...reached) : Math.min(...ordered.map((s) => ph.get(s.id) ?? 1))
  const rank = (s: T) => { const p = ph.get(s.id) ?? 1; return s.is_closing || p >= CLOSE_PHASE ? 3 : p === BILLING_PHASE ? 2 : p >= cur ? 1 : 4 }
  const open = ordered.filter((s) => !s.optional && !live.has(s.id))
  return open.reduce<T | null>((best, s) => (!best || rank(s) < rank(best) ? s : best), null)
}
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
  // SQL 2215: a list with phases (RKS) takes the next step by phase; a list without (Kinetic) keeps the first open required step
  const next = hasPhases(ordered) ? phasedNext(ordered, live) : required.find((s) => !live.has(s.id)) ?? null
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

/** A booking an Admin closed from its page, or that closed by itself, has no tick on "Close shipment": the closing itself stands for it, so the count, the next step and the phase say closed. */
export function closeAsTick<S extends { id: string; is_closing?: boolean | null }, T>(steps: S[], ticks: Map<string, T>, closedAt: string | null | undefined, tick: (step: S, on: string) => T): void {
  if (!closedAt) return
  for (const s of steps) if (s.is_closing && !ticks.has(s.id)) ticks.set(s.id, tick(s, new Date(new Date(closedAt).getTime() + 330 * 60000).toISOString().slice(0, 10)))
}
