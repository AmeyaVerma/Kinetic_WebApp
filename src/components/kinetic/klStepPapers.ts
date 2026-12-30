import type { Direction } from '../../lib/types'

/**
 * Which paper stands on which step of the one Lifecycle tab (Siddharth, 28 Dec: Documents and Lifecycle merged, NVOCC only).
 * `item`: the paper's key in klDocItems. `make`: the document the ERP makes there. A paper whose step this booking does not have stands under Papers and money.
 */
export type MakeType = 'cro' | 'onboard' | 'can' | 'do' | 'offloading'
export interface StepPaper { step: string; item?: string; make?: MakeType; label: string; /** making or uploading it proves the step: it is ticked with today's date */ ticks?: 'made' | 'uploaded' | 'both' }

export const EXPORT_PAPERS: StepPaper[] = [
  { step: 'cro_issued', item: 'cro', make: 'cro', label: 'Container Release Order (CRO)' },
  { step: 'lc_vgm', item: 'vgm', label: 'VGM', ticks: 'uploaded' },
  { step: 'lc_sb_leo', item: 'sb', label: 'Shipping bill' },
  { step: 'gate_in', item: 'clp', label: 'Container load plan' },
  { step: 'lc_hbl_draft_sent', item: 'hbl', label: 'House BL' },
  { step: 'lc_onboard_sent', item: 'sob', make: 'onboard', label: 'Onboard confirmation' },
]
export const IMPORT_PAPERS: StepPaper[] = [
  { step: 'lc_hbl_issued', item: 'hbl', label: 'House BL' },
  { step: 'vessel_sailed', make: 'onboard', label: 'Onboard confirmation' },
  { step: 'lc_can_sent', item: 'can', make: 'can', label: 'Cargo arrival notice' },
  { step: 'lc_can_sent', item: 'freight_cert', label: 'Freight certificate' },
  { step: 'lc_do_released', item: 'do', make: 'do', label: 'Delivery order' },
  { step: 'lc_offloading_letter', item: 'offloading', make: 'offloading', label: 'Off-loading letter', ticks: 'both' },
]

/** The papers of a booking set out over its steps; `loose` have no step of their own on it. Every needed paper and every document that can be made comes out exactly once. */
export function placePapers(direction: Direction, stepKeys: string[], itemKeys: string[]): { at: Map<string, StepPaper[]>; loose: StepPaper[] } {
  const all = direction === 'Import' ? IMPORT_PAPERS : EXPORT_PAPERS
  const at = new Map<string, StepPaper[]>(), loose: StepPaper[] = []
  for (const p0 of all) {
    const p = p0.item && !itemKeys.includes(p0.item) ? { ...p0, item: undefined } : p0
    if (!p.item && !p.make) continue // a cross trade has no Indian shipping bill
    if (stepKeys.includes(p.step)) at.set(p.step, [...(at.get(p.step) ?? []), p]); else loose.push(p)
  }
  for (const k of itemKeys) if (!all.some((p) => p.item === k)) loose.push({ step: '', item: k, label: '' })
  return { at, loose }
}
