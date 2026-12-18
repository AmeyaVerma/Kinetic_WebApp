import type { BlSnapshot } from './blSnapshot'

/**
 * Splits a BL's cargo block across however many front sheets it needs.
 *
 * Why this is computed rather than left to the renderer: the BL is a
 * fixed-frame form. Continuation sheets repeat the whole header block
 * (consignor, consignee, notify, ports, vessel, voyage) and carry on in the
 * description area, which react-pdf's automatic flow cannot do -- it would
 * break mid-frame and leave the second sheet without a form.
 *
 * Computing it also gives a correct Y before rendering. The renderer's own
 * totalPages counts every page in the PDF, which would include the backside
 * and report "Page 1 of 3" on a two-sheet BL. Page X of Y counts FRONT
 * SHEETS ONLY (brief A4), so the count has to come from here.
 */

/**
 * Lines that fit in the cargo body of one sheet.
 *
 * The body is 250pt tall (see BlFrontSheet's vertical budget) and a 7pt line
 * occupies ~8.6pt with leading, giving ~29. Held at 26 so a wrapped
 * description line or a tall container entry cannot silently overflow the
 * frame -- an overflowing form is far worse than an extra sheet.
 */
export const CARGO_LINES_PER_SHEET = 26

export interface BlCargoPage {
  marks: string
  description: string
  /** 1-based, counting front sheets only. */
  pageNumber: number
  isLast: boolean
}

export interface BlPagination {
  pages: BlCargoPage[]
  /** The Y in "Page X of Y". Front sheets only; excludes the backside. */
  totalFrontSheets: number
}

export function paginateBlCargo(snapshot: BlSnapshot): BlPagination {
  // The container column always carries the numbers now, so it can drive
  // overflow again -- a booking with more containers than fit on one face
  // continues onto the next sheet rather than being replaced by a pointer.
  const markLines = splitLines(snapshot.marksAndNumbers)
  const descLines = splitLines(snapshot.packagesAndDescription)

  // 17 Dec: count PRINTED lines, not typed ones. A container line wraps in the
  // narrow marks column and a long consignor or consignee grows its box and
  // pushes the cargo body down; counted as typed lines, either one ran the
  // frame onto a spill page that held only the foot of the form.
  const budget = Math.max(8, CARGO_LINES_PER_SHEET - headerOverflow(snapshot))
  const markRows = markLines.map((l) => wrappedRows(l, MARKS_CHARS))
  const descRows = descLines.map((l) => wrappedRows(l, DESC_CHARS))
  const total = Math.max(markLines.length, descLines.length)

  const ranges: [number, number][] = []
  let from = 0
  while (from < total || ranges.length === 0) {
    let to = from
    let m = 0
    let d = 0
    while (to < total) {
      const nm = m + (markRows[to] ?? 0)
      const nd = d + (descRows[to] ?? 0)
      if (to > from && (nm > budget || nd > budget)) break
      m = nm
      d = nd
      to++
    }
    ranges.push([from, Math.max(to, from)])
    if (to <= from) break
    from = to
  }

  const sheets = ranges.length
  const pages: BlCargoPage[] = ranges.map(([a, b], i) => ({
    marks: markLines.slice(a, b).join('\n'),
    description: descLines.slice(a, b).join('\n'),
    pageNumber: i + 1,
    isLast: i === sheets - 1,
  }))

  return { pages, totalFrontSheets: sheets }
}

/**
 * Characters of the BL's typewriter face (Courier, 0.6 em, 7pt) that fit on one
 * printed line of each column: marks 22% and description 53% of the 557.9pt
 * frame, less the cell padding; a party box is half the frame.
 */
const MARKS_CHARS = Math.floor((0.22 * 557.9 - 6.7) / (0.6 * 7))
const DESC_CHARS = Math.floor((0.53 * 557.9 - 6.7) / (0.6 * 7))
const PARTY_CHARS = Math.floor((0.5 * 557.9 - 6.7) / (0.6 * 7))

/** Printed lines a typed line takes in a column `chars` wide (words wrap; a word wider than the column breaks). */
export function wrappedRows(line: string, chars: number): number {
  if (!line.trim()) return 1
  let rows = 1
  let used = 0
  for (const word of line.split(/\s+/).filter(Boolean)) {
    let w = word.length
    const need = used === 0 ? w : used + 1 + w
    if (need <= chars) { used = need; continue }
    if (used > 0) { rows++; used = 0 }
    while (w > chars) { rows++; w -= chars }
    used = w
  }
  return rows
}

/** Cargo lines lost on every sheet because a party box grew past its printed height (88 / 84 / 84pt: 9, 8 and 8 lines). */
function headerOverflow(s: BlSnapshot): number {
  const rows = (v: string) => splitLines(v).reduce((a, l) => a + wrappedRows(l, PARTY_CHARS), 0)
  return Math.max(0, rows(s.consignor) - 9) + Math.max(0, rows(s.consignee) - 8) + Math.max(0, rows(s.notifyAddress) - 8)
}

function splitLines(value: string): string[] {
  if (!value) return []
  return value.split('\n')
}
