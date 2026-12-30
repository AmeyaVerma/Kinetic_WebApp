import type { Direction } from '../../lib/types'

/**
 * Which paper belongs to which step of the Lifecycle (NVOCC). Since 30 Dec (Siddharth) Documents and Lifecycle are two tabs again: the papers are made and uploaded on Documents,
 * and each step of the Lifecycle says how its paper stands; both read this list, so they always agree.
 * `item`: the paper's key in klDocItems. `make`: the document the ERP makes there. `also`: further steps of the paper, shown beside it. `tick`: the button on Documents that ticks the step once the paper is there; without one the step has its own proof or place.
 */
export type MakeType = 'cro' | 'onboard' | 'can' | 'do' | 'offloading'
export interface StepPaper { step: string; item?: string; make?: MakeType; label: string; /** making or uploading it proves the step: it is ticked with today's date */ ticks?: 'made' | 'uploaded' | 'both'; also?: string[]; tick?: string }

export const EXPORT_PAPERS: StepPaper[] = [
  { step: 'cro_issued', item: 'cro', make: 'cro', label: 'Container Release Order (CRO)' },
  { step: 'lc_vgm', item: 'vgm', label: 'VGM', ticks: 'uploaded' },
  { step: 'lc_sb_leo', item: 'sb', label: 'Shipping bill', tick: 'Mark shipping bill and LEO in' },
  { step: 'gate_in', item: 'clp', label: 'Container load plan' },
  { step: 'lc_hbl_draft_sent', item: 'hbl', label: 'House BL', also: ['lc_hbl_draft_approved', 'lc_hbl_released'] },
  { step: 'lc_onboard_sent', item: 'sob', make: 'onboard', label: 'Onboard confirmation', tick: 'Mark sent' },
]
export const IMPORT_PAPERS: StepPaper[] = [
  { step: 'lc_hbl_issued', item: 'hbl', label: 'House BL', also: ['lc_obl_received'] },
  { step: 'vessel_sailed', make: 'onboard', label: 'Onboard confirmation' },
  { step: 'lc_can_sent', item: 'can', make: 'can', label: 'Cargo arrival notice', tick: 'Mark sent' },
  { step: 'lc_freight_certificate', item: 'freight_cert', label: 'Freight certificate', ticks: 'made' },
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

/** On Documents: what the ERP makes stands first, the BL on top; then what is uploaded. */
export function documentOrder(direction: Direction, placed: { at: Map<string, StepPaper[]>; loose: StepPaper[] }): { made: StepPaper[]; uploads: StepPaper[] } {
  const all = [...[...placed.at.values()].flat(), ...placed.loose], first = direction === 'Import' ? ['hbl', 'can', 'freight_cert', 'do', 'offloading'] : ['hbl', 'cro', 'sob']
  const rank = (p: StepPaper) => { const i = first.indexOf(p.item ?? ''); return i < 0 ? 99 : i }
  const here = (p: StepPaper) => !!p.make || ['hbl', 'cro', 'freight_cert'].includes(p.item ?? '')
  return { made: all.filter(here).sort((a, b) => rank(a) - rank(b)), uploads: all.filter((p) => !here(p)) }
}
