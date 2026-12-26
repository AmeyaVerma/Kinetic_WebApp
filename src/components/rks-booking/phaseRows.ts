import { PHASE_NAMES, type StepLike } from './lifecycleSpec'

/** Short names for a phone, where eight full names do not fit under the water. */
const SHORT: Record<'Import' | 'Export', string[]> = {
  Import: ['Book', 'Docs', 'Sail', 'Arr.', 'DO', 'Out', 'Bill', 'Close'],
  Export: ['Book', 'Boxes', 'Docs', 'Gate', 'Sail', 'BL', 'Bill', 'Close'],
}
/** Billing runs alongside the other phases, so it never holds the ship back. */
export const BILLING = 7

export interface PhaseRow { n: number; name: string; short: string; done: number; total: number }

/** Each of the 8 phases with its own done and total (required steps only; skipped counts as done, as everywhere else). */
export function phaseRows(s: { steps: StepLike[]; live: { has(id: string): boolean } }, type: 'Import' | 'Export'): PhaseRow[] {
  const rows: PhaseRow[] = PHASE_NAMES[type].map((name, i) => ({ n: i + 1, name, short: SHORT[type][i], done: 0, total: 0 }))
  for (const x of s.steps) {
    if (x.optional || x.phase == null || x.phase < 1 || x.phase > 8) continue
    const r = rows[x.phase - 1]
    r.total += 1
    if (s.live.has(x.id)) r.done += 1
  }
  return rows
}

/** The phase the booking is in: the first one not finished, Billing left out. -1 when every phase is done. */
export const currentPhase = (rows: PhaseRow[]): number => rows.findIndex((r) => r.n !== BILLING && r.total > 0 && r.done < r.total)

/** Where the ship sits, 0 to 1: the current phase, plus how far into it. */
export function voyageFraction(rows: PhaseRow[]): number {
  const i = currentPhase(rows)
  return i < 0 ? 1 : (i + rows[i].done / rows[i].total) / rows.length
}
