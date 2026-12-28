import { dropNumbers, iso6346, ruleOf, sortType, typeLabel, type DropType, type Sorted } from './dropSort.ts'
import type { Line } from './blParse'

/**
 * A paper that does not look like what it is filed as. Only told or asked, never a stop: a reading can be wrong, the person has the paper in hand.
 * Plain rules, no database, so tests/documents/papers.test.mjs runs them as they are.
 */
const whole = (t: DropType): DropType => (t === 'HBL_DRAFT' ? 'HBL' : t === 'MBL_DRAFT' ? 'MBL' : t)
/** The type it reads as, when that is certain and another one than chosen. A draft and its final are the same paper here (the draft rule asks for itself). */
export const readsAs = (chosen: DropType, sorted: Sorted): DropType | null => (sorted.sure && whole(sorted.sure) !== whole(chosen) ? sorted.sure : null)

/** An NVOCC paper just filed: another kind of paper, another booking's number, or none of this booking's containers. */
export function nvPaperNote(name: string, lines: Line[], docType: string, own: { ref: string; boxes: string[] }): string | null {
  const nos = dropNumbers(name, lines), sure = sortType(name, lines, { blNo: nos.find((n) => n.kind === 'bl')?.no ?? null }).sure
  if (sure && ruleOf(sure).nv !== docType) return `This reads as ${typeLabel(sure)}, not ${docType}. Check it is the right file.`
  const other = nos.find((n) => n.kind === 'ref' && /^KL/.test(n.no) && n.no !== own.ref.toUpperCase())
  if (other && !nos.some((n) => n.no === own.ref.toUpperCase())) return `This paper names ${other.no}, not ${own.ref}. Check it is of this booking.`
  return noneShared(nos.filter((n) => n.kind === 'container').map((n) => n.no), own.boxes) ? 'None of the containers on this paper is on this booking. Check it is of this booking.' : null
}

const tight = (v: string | null | undefined) => (v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const noneShared = (a: string[], b: string[]) => { const x = a.map(tight).filter(iso6346), y = new Set(b.map(tight).filter(iso6346)); return x.length > 0 && y.size > 0 && !x.some((n) => y.has(n)) }
/** Why the BL on file seems to be of another booking: its own number or its containers. Null when it fits or nothing can be told. */
export function strangeBl(slot: 'MBL' | 'HBL', read: { no: string | null | undefined; text: string | null | undefined; boxes: string[] } | null | undefined, own: { no: string | null | undefined; boxes: string[] }): string | null {
  if (!read) return null
  const has = tight(read.no), want = tight(own.no), text = tight(read.text)
  // the number stands somewhere on the paper: it is ours, whatever box it was read from
  if (want && want.length >= 6 && has && has !== want && !has.includes(want) && !want.includes(has) && !text.includes(want)) return `The ${slot} on file is number ${read.no}, and this booking's ${slot} is ${own.no}.`
  if (noneShared(read.boxes, own.boxes)) return `None of the containers on the ${slot} is on this booking.`
  return null
}
