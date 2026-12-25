import type { BlSnapshot } from './blSnapshot'
import { KL_SAID_TO_CONTAIN, KL_TEXT_SIZE, KL_WRAP, klBoxLines, klMiddleLines, textWidth, wrapText } from './klBlCargo.ts'

/*
 * Where every typed value sits on the Kinetic BL, copied from Siddharth's BL KLSOHNSA000542 (21 Dec): the blank form is
 * the scanned page from that BL, and each value goes at the x and baseline the real one uses, 8.505pt between lines.
 * 21 Dec, his words "make the text look better": the values are typed in Inter (the ERP's document font) instead of the
 * old software's Courier, with names, numbers and key values in bold. Points from the bottom-left of an A4 page, as in the PDF itself.
 * Pure: no imports beyond types and klBlCargo, so tests check the positions with plain node.
 */

export const KL_PAGE = { width: 595.28, height: 841.89 }
/** The form scan's place on the page (from the real PDF: 583.65 x 792 at 0, 49.89). */
export const KL_FORM = { x: 0, y: 49.89, width: 583.65, height: 792 }
export const KL_FONT = { size: KL_TEXT_SIZE, line: 8.505 }

export interface KlText {
  x: number
  /** Baseline, points from the bottom of the page. */
  y: number
  text: string
  size?: number
  color?: string
  /** Names, numbers and key values print bold; addresses and clauses regular. */
  bold?: boolean
}

/** A box: first baseline, the lowest baseline allowed, its x and characters per line. */
interface Box {
  x: number
  top: number
  bottom: number
  /** Room for text, in points. */
  wrap: number
}

const B = {
  shipper: { x: 17.01, top: 793.02, bottom: 741, wrap: KL_WRAP.party },
  consignee: { x: 17.01, top: 715.8, bottom: 656, wrap: KL_WRAP.party },
  notify: { x: 17.01, top: 631.1, bottom: 575, wrap: KL_WRAP.party },
  agent: { x: 294.8, top: 550.5, bottom: 510, wrap: KL_WRAP.agent },
  other: { x: 17.01, top: 128, bottom: 98, wrap: KL_WRAP.other },
} satisfies Record<string, Box>

/** One-line fields: x, baseline, room in points. */
const F = {
  mtd: { x: 442.21, y: 800.1, w: 125 },
  ref: { x: 442.21, y: 783.1, w: 125 },
  preCarriage: { x: 17.01, y: 547.4, w: 138 },
  receipt: { x: 164.41, y: 547.4, w: 124 },
  vessel: { x: 17.01, y: 518.4, w: 76 },
  voyage: { x: 96.38, y: 518.4, w: 58 },
  loading: { x: 164.41, y: 518.4, w: 124 },
  discharge: { x: 17.01, y: 486, w: 138 },
  delivery: { x: 164.41, y: 486, w: 124 },
  mode: { x: 294.8, y: 486, w: 136 },
  route: { x: 445, y: 486, w: 130 },
  // The freight row prints each value centred under its label, as the labels are.
  freightTerms: { x: 91, y: 165.4, w: 150, centre: true },
  payableAt: { x: 241.6, y: 165.4, w: 115, centre: true },
  originals: { x: 373.3, y: 165.4, w: 112, centre: true },
  place: { x: 508.4, y: 165.4, w: 126, centre: true },
}

/** Cargo block: the middle column and the weights start one line above the containers, as on the real BL. */
export const KL_CARGO = { marksX: 17.01, midX: 130.39, weightX: 413.86, measX: 506, firstMid: 445.5, firstMarks: 437, lowest: 200 }
/**
 * Lines that fit: the middle column from 445.5 down to 200 = 29 (the form's "Particulars above" line is below 196),
 * containers one fewer. The cargo block, the ports, the vessel and the party boxes sit a few points lower than on the old
 * software's BL, so no value touches the form's own labels (21 Dec, "make the text look better").
 */
export const KL_MID_LINES = Math.floor((KL_CARGO.firstMid - KL_CARGO.lowest) / KL_FONT.line) + 1
export const KL_MARK_LINES = Math.floor((KL_CARGO.firstMarks - KL_CARGO.lowest) / KL_FONT.line) + 1

/**
 * Labels printed on the form that Kinetic's BL replaces (Siddharth, 21 Dec: "freight payable at ... arent needed"): a white
 * patch over the old words, then the new label centred in the same box, in the form's own label size.
 * left/right/top/bottom are the patch in points from the top-left of the page; centre is the box's centre.
 */
export const KL_RELABEL = [
  { patch: { left: 176.5, right: 304.5, top: 657, bottom: 669.5 }, centre: 240.25, top: 659.2, text: 'Shipped on Board Date' },
  // "you can add the sheet no.s instead of other particulars" (21 Dec). Left-aligned, as the old label was.
  { patch: { left: 10.5, right: 108, top: 692.8, bottom: 705.5 }, left: 12.6, top: 694.1, text: 'Sheet No.' },
] as { patch: { left: number; right: number; top: number; bottom: number }; centre?: number; left?: number; top: number; text: string }[]

/**
 * Seaway and Express BLs are not documents of title (Siddharth, 21 Dec: "Make sure you have Seaway BL option and Express BL
 * option"). Each says so in the Sheet No. box, under the sheet number, in the usual trade wording.
 */
export const KL_NON_NEGOTIABLE: Partial<Record<string, string>> = {
  Seaway:
    'NON-NEGOTIABLE SEA WAYBILL. NO ORIGINAL BILL OF LADING HAS BEEN ISSUED. GOODS WILL BE DELIVERED TO THE NAMED CONSIGNEE ON PROOF OF IDENTITY, WITHOUT SURRENDER OF THIS DOCUMENT.',
  Express:
    'EXPRESS RELEASE. NON-NEGOTIABLE. NO ORIGINAL BILL OF LADING HAS BEEN ISSUED. GOODS WILL BE RELEASED TO THE NAMED CONSIGNEE WITHOUT SURRENDER OF ANY ORIGINAL BILL OF LADING.',
}

/** Number of Original MTD(s) on a Seaway or Express BL: none were issued. */
export const KL_NO_ORIGINALS = 'ZERO (0)'

/** The red label at the top right ("DRAFT BL"), 15pt, at the real BL's spot. */
export const KL_LABEL = { x: 428.03, y: 827.47, size: 15, color: '#FF0000' }

/**
 * Lines of a box at 7pt, or at a smaller size when they do not fit, so nothing ever prints over the next box.
 * Returns the size and line gap used.
 */
function boxTexts(box: Box, text: string, boldFirst = false, allBold = false): KlText[] {
  if (!(text ?? '').trim()) return []
  const room = box.top - box.bottom
  let size = KL_FONT.size
  let gap = KL_FONT.line
  let fitted = wrapText(text, box.wrap, size, allBold)
  while ((fitted.length - 1) * gap > room && size > 4.5) {
    size -= 0.25
    gap = size * (KL_FONT.line / KL_FONT.size)
    fitted = wrapText(text, box.wrap, size, allBold)
  }
  return fitted.map((t, i) => ({
    x: box.x,
    y: box.top - i * gap,
    text: t,
    ...(size !== KL_FONT.size ? { size } : {}),
    ...(allBold || (boldFirst && i === 0) ? { bold: true } : {}),
  }))
}

function one(f: { x: number; y: number; w: number; centre?: boolean }, text: string | null | undefined, bold = true): KlText[] {
  const t = (text ?? '').trim()
  if (!t) return []
  // A value wider than its box prints smaller rather than over the next box.
  const wide = textWidth(t, KL_FONT.size, bold)
  const size = wide > f.w ? Math.max(4.5, (KL_FONT.size * f.w) / wide) : KL_FONT.size
  // Centred values: x is the centre of the box.
  const x = f.centre ? +(f.x - textWidth(t, size, bold) / 2).toFixed(2) : f.x
  return [{ x, y: f.y, text: t, bold, ...(size !== KL_FONT.size ? { size } : {}) }]
}

/** The gap between the place and the date of issue. */
const KL_PLACE_DATE_GAP = 14

/**
 * Place and date of issue (Siddharth, 21 Dec: "place will be first and in the same line after some space will be date of
 * issue"): the place, a gap, then the date, the pair centred in the box. A draft has the place alone.
 */
function placeAndDate(text: string | null | undefined): KlText[] {
  const t = (text ?? '').trim()
  const m = t.match(/^(.*\S)\s+(\d{2}-\d{2}-\d{4})$/)
  if (!m) return one(F.place, t)
  const [place, date] = [m[1], m[2]]
  let size: number = KL_FONT.size
  const width = (z: number) => textWidth(place, z, true) + textWidth(date, z, true) + KL_PLACE_DATE_GAP * (z / KL_FONT.size)
  if (width(size) > F.place.w) size = Math.max(4.5, (KL_FONT.size * F.place.w) / width(KL_FONT.size))
  const left = +(F.place.x - width(size) / 2).toFixed(2)
  const dateX = +(left + textWidth(place, size, true) + KL_PLACE_DATE_GAP * (size / KL_FONT.size)).toFixed(2)
  const z = size !== KL_FONT.size ? { size } : {}
  return [
    { x: left, y: F.place.y, text: place, bold: true, ...z },
    { x: dateX, y: F.place.y, text: date, bold: true, ...z },
  ]
}

/**
 * A continuation sheet (Siddharth, 21 Dec: "you dont need to add all the details again, just the content and the bl no").
 * A plain page drawn by the template: title, the BL number, and the cargo table with the form's four columns, then the
 * As Agent box where the signature lands. Points from the bottom of the page.
 */
export const KL_CONT = {
  title: 820,
  blNo: { x: 17.01, y: 792 },
  frame: { left: 6.5, right: 578, top: 775, bottom: 70 },
  /** Column borders, the same as the form's cargo block. */
  cols: [126, 391.6, 504],
  headBottom: 750,
  /** The cargo table ends here; the As Agent box is below it. */
  tableBottom: 150,
  firstLine: 739,
  lowest: 160,
}
/** Lines in a continuation sheet's columns. */
export const KL_CONT_LINES = Math.floor((KL_CONT.firstLine - KL_CONT.lowest) / KL_FONT.line) + 1

export interface KlSheet {
  texts: KlText[]
  /** 1-based, front sheets only. */
  sheet: number
  sheets: number
  /** The first sheet is the BL form; the others are continuation sheets with only the cargo and the BL number. */
  kind: 'form' | 'continuation'
}

/** Split whole container blocks into sheets, `cap(i)` lines on sheet i. */
function splitBlocks(blocks: string[][], cap: (i: number) => number): string[][] {
  const out: string[][] = [[]]
  for (const b of blocks) {
    const cur = out[out.length - 1]
    const need = (cur.length ? 1 : 0) + b.length
    if (cur.length && cur.length + need > cap(out.length - 1)) out.push([...b])
    else cur.push(...(cur.length ? [''] : []), ...b)
  }
  return out
}

/** Split lines into sheets, `cap(i)` lines on sheet i. */
function splitLines(lines: string[], cap: (i: number) => number): string[][] {
  const out: string[][] = []
  for (let i = 0; i < Math.max(lines.length, 1); ) {
    const room = cap(out.length)
    out.push(lines.slice(i, i + room))
    i += room
  }
  return out
}

/** Every front sheet of a Kinetic BL, with each typed value placed as on the real BL. */
export function klBlSheets(s: BlSnapshot, opts: { label: string; originals: string }): KlSheet[] {
  const k = s.kl
  const boxes = k ? klBoxLines(k) : [s.marksAndNumbers.split('\n').filter(Boolean)]
  const mid = k ? klMiddleLines(k) : wrapText(s.packagesAndDescription, KL_WRAP.goods)

  // Sheet 1 is the form; each later sheet is a continuation page with far more room. The middle column keeps one line for
  // CONTINUED ON NEXT SHEET, and a continuation opens with two lines saying which sheet of which BL it follows on from.
  const markSheets = splitBlocks(boxes, (i) => (i === 0 ? KL_MARK_LINES : KL_CONT_LINES - 2))
  const midSheets = splitLines(mid, (i) => (i === 0 ? KL_MID_LINES - 1 : KL_CONT_LINES - 3))
  const sheets = Math.max(markSheets.length, midSheets.length)
  const strong = new Set([...(k?.header ?? []), ...(k?.goods ?? []), ...(k?.hs ?? [])])
  // An edited goods column: every line is the cargo's own, bold, but for the fixed wording and the clauses.
  const plain = new Set([...KL_SAID_TO_CONTAIN, ...(k?.clauses ?? [])])
  const isStrong = (l: string) => (k?.middle ? !plain.has(l) : strong.has(l))
  /** The cargo columns of a sheet: container blocks on the left (number line bold), goods and clauses in the middle. */
  const cargo = (n: number, marksY: number, midY: number, lowest: number): KlText[] => {
    const t: KlText[] = []
    const marks = [...(n > 0 ? ['', ''] : []), ...(markSheets[n] ?? [])]
    marks.forEach((l, i) => l && t.push({ x: KL_CARGO.marksX, y: marksY - i * KL_FONT.line, text: l, ...(i === 0 || marks[i - 1] === '' ? { bold: true } : {}) }))
    const m = [...(n > 0 ? ['CONTINUED FROM SHEET ' + n + ' OF BL ' + s.blNumber, ''] : []), ...(midSheets[n] ?? [])]
    m.forEach((l, i) => l && t.push({ x: KL_CARGO.midX, y: midY - i * KL_FONT.line, text: l, ...(isStrong(l) || (n > 0 && i === 0) ? { bold: true } : {}) }))
    if (n < sheets - 1) t.push({ x: KL_CARGO.midX, y: lowest, text: 'CONTINUED ON NEXT SHEET', bold: true })
    return t
  }
  const label = { x: KL_LABEL.x, y: KL_LABEL.y, text: opts.label, size: KL_LABEL.size, color: KL_LABEL.color, bold: true }

  const out: KlSheet[] = []
  for (let n = 0; n < sheets; n++) {
    if (n > 0) {
      out.push({
        kind: 'continuation',
        sheet: n + 1,
        sheets,
        texts: [
          label,
          { x: 12, y: 827.47, text: 'CONTINUATION SHEET ' + (n + 1) + ' OF ' + sheets, size: 9, color: KL_LABEL.color, bold: true },
          { x: KL_CONT.blNo.x, y: KL_CONT.blNo.y, text: 'MTD NUMBER: ' + s.blNumber, size: 9, bold: true },
          ...cargo(n, KL_CONT.firstLine, KL_CONT.firstLine, KL_CONT.lowest),
          { x: 262, y: 36, text: 'SHEET ' + (n + 1) + ' OF ' + sheets, bold: true },
        ],
      })
      continue
    }
    const t: KlText[] = [
      label,
      ...one(F.mtd, s.blNumber),
      ...one(F.ref, s.shipmentReference),
      ...boxTexts(B.shipper, s.consignor, true),
      ...boxTexts(B.consignee, s.consignee, true),
      ...boxTexts(B.notify, s.notifyAddress, true),
      ...one(F.preCarriage, s.preCarriageBy),
      ...one(F.receipt, s.portOfReceipt),
      ...boxTexts(B.agent, s.deliveryAgent, true),
      ...one(F.vessel, s.oceanVessel),
      ...one(F.voyage, s.voyageNo),
      ...one(F.loading, s.portOfLoading),
      ...one(F.discharge, s.portOfDischarge),
      ...one(F.delivery, s.finalPortOfDelivery),
      ...one(F.mode, s.modeOfTransport),
      ...one(F.route, s.routeOrTransshipment),
      ...one(F.freightTerms, (s.freightTerms ?? '').toUpperCase()),
      // The form's Freight Payable at box is relabelled Shipped on Board Date on Kinetic BLs (21 Dec); see KL_RELABEL.
      ...one(F.payableAt, s.kl ? s.shippedOnBoardDate : (s.freightPayableAt ?? '').toUpperCase()),
      ...one(F.originals, opts.originals),
      ...placeAndDate(s.placeAndDateOfIssue),
      // Kinetic: the Other Particulars box is the Sheet No. box (21 Dec).
      ...(s.kl
        ? KL_NON_NEGOTIABLE[s.blType]
          ? boxTexts(B.other, 'SHEET 1 OF ' + sheets + '\n' + KL_NON_NEGOTIABLE[s.blType], false, true)
          : one({ x: B.other.x, y: B.other.top, w: 300 }, 'SHEET 1 OF ' + sheets)
        : boxTexts(B.other, s.otherParticulars)),
      ...cargo(0, KL_CARGO.firstMarks, KL_CARGO.firstMid, KL_CARGO.lowest),
    ]
    // Totals once, on the first sheet, as on the real BL.
    const w: string[] = []
    if (s.grossWeightKgs) w.push('GROSS WEIGHT', s.grossWeightKgs)
    if (s.netWeightKgs) w.push('NET WEIGHT', s.netWeightKgs)
    w.forEach((l, i) => t.push({ x: KL_CARGO.weightX, y: KL_CARGO.firstMid - i * KL_FONT.line, text: l, ...(i % 2 ? { bold: true } : {}) }))
    if (s.measurementM3) t.push({ x: KL_CARGO.measX, y: KL_CARGO.firstMid, text: s.measurementM3, bold: true })
    // Sheet 1 states its number in its Sheet No. box; continuation sheets say so at the top.
    out.push({ kind: 'form', texts: t, sheet: 1, sheets })
  }
  return out
}
