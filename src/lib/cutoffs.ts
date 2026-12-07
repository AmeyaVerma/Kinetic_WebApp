import type { Booking, MilestoneEntry } from './types'

/**
 * K9: a cut-off is "missed" when its time has passed and the step it protects is not done. Once the vessel has sailed nothing is flagged.
 *   Gate / CY cut-off  -> containers gate-in
 *   SI cut-off         -> 1st print received (shipping instructions in)
 *   VGM cut-off        -> every numbered container has a declared VGM
 */
export interface MissedCutoff { label: string; at: string }

export function missedCutoffs(b: Booking, entries: MilestoneEntry[], vgmDeclaredAll: boolean | null, now: number = Date.now()): MissedCutoff[] {
  const done = (key: string) => entries.some((e) => e.key === key && e.completedAt)
  if (done('vessel_sailed')) return []
  const past = (v: string | null | undefined) => !!v && new Date(v).getTime() < now
  const out: MissedCutoff[] = []
  if (past(b.plannedGateClose) && !done('gate_in')) out.push({ label: 'Gate cut-off', at: b.plannedGateClose as string })
  if (past(b.plannedCyCutoff) && !done('gate_in')) out.push({ label: 'CY cut-off', at: b.plannedCyCutoff as string })
  if (past(b.plannedSiCutoff) && !done('first_print_received')) out.push({ label: 'SI cut-off', at: b.plannedSiCutoff as string })
  if (past(b.plannedVgmCutoff) && vgmDeclaredAll === false) out.push({ label: 'VGM cut-off', at: b.plannedVgmCutoff as string })
  return out
}
