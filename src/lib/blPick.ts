/**
 * Which uploaded files the BL check reads on a booking (19 Dec, Ameya):
 *   "make it run on HBL and MBL drafts too, so it starts checking those and then when it is finalised it can check it too"
 *   "when we have SI draft, that means only HBL will be uploaded, so check the HBL against the SI draft"
 * The HBL side is the final HBL, else the newest HBL draft. The other side is the final MBL, else the newest MBL draft, else the SI.
 * Drafts and the SI are checked the same way, but only a final HBL with a final MBL (or with the SI) fills the booking (plan.fillable).
 */
export const BL_FILE_SLOTS = ['HBL', 'HBL_DRAFT', 'MBL', 'MBL_DRAFT', 'SI'] as const
export type BlFileSlot = (typeof BL_FILE_SLOTS)[number]
type F = { slot: string; status?: string | null; version: number }

export interface BlPick<T extends F> { HBL?: T; MBL?: T; against: 'MBL' | 'SI'; finals: { HBL: boolean; MBL: boolean } }

const newest = <T extends F>(files: T[], slot: string): T | undefined =>
  files.filter((x) => x.slot === slot && x.status !== 'Superseded').sort((a, b) => b.version - a.version)[0]

export function pickBl<T extends F>(files: T[]): BlPick<T> {
  const hf = newest(files, 'HBL'); const hd = newest(files, 'HBL_DRAFT')
  const mf = newest(files, 'MBL'); const md = newest(files, 'MBL_DRAFT'); const si = newest(files, 'SI')
  return { HBL: hf ?? hd, MBL: mf ?? md ?? si, against: !mf && !md && si ? 'SI' : 'MBL', finals: { HBL: !!hf, MBL: !!mf } }
}

/** The kind a file is checked as: an HBL draft as an HBL, an MBL draft as an MBL (SQL 1621 saves it so). */
export const kindOf = (slot: string): 'HBL' | 'MBL' | 'SI' => (slot === 'HBL_DRAFT' ? 'HBL' : slot === 'MBL_DRAFT' ? 'MBL' : (slot as 'HBL' | 'MBL' | 'SI'))
/** How a file is named in a line to a person: HBL, HBL draft, MBL, MBL draft, SI. */
export const slotWord = (slot: string): string => slot.replace('_DRAFT', ' draft')
/** The pair, for a line: "HBL draft against SI". */
export const pairWord = (p: BlPick<F>): string => `${p.HBL ? slotWord(p.HBL.slot) : 'HBL'} against ${p.MBL ? slotWord(p.MBL.slot) : 'MBL'}`
