import { iso6346Ok, type Line } from './blParse.ts'
import { invoiceDate } from './lineInvoice.ts'

/**
 * Reads a delivery order from its printed lines (Siddharth, 24 Dec: "Read the delivery order on upload. It fills DO validity, free days and containers, and warns if the DO belongs to
 * another booking"). Built on MSC's Release Order and container letter and CMA CGM's Delivery Order. What is not printed stays empty.
 */
export interface DeliveryOrder { no: string | null; issued: string | null; /** the earliest date on it, when containers differ */ valid: string | null; differ: boolean; extended: boolean; mbl: string | null; hbl: string | null; boxes: DoBox[] }
/** valid: that container's own last day */
export interface DoBox { no: string; type: string | null; valid: string | null }

const up = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim()
const DATE = String.raw`(\d{1,2}[-/.]\d{1,2}[-/.]\d{4}|\d{1,2}[- ][A-Z]{3}[- ,]+\d{4})`
export function readDeliveryOrder(lines: Line[]): DeliveryOrder {
  const L = lines.map((l) => up(l.text)), U = L.join('\n')
  const all = (re: RegExp) => [...U.matchAll(re)].map((m) => m[1])
  const valid = [...new Set([...all(new RegExp(`END OF VALIDITY\\s*:?\\s*${DATE}`, 'g')), ...all(new RegExp(`\\bVALID\\s*(?:UP ?TO|TILL|UNTIL)\\s*:?\\s*${DATE}`, 'g')), ...all(new RegExp(`\\bON OR BEFORE\\s*:?\\s*${DATE}`, 'g')), ...all(new RegExp(`\\bVALIDITY\\s*(?:DATE)?\\s*:?\\s*${DATE}`, 'g'))]
    .map(invoiceDate).filter((d): d is string => !!d))].sort()
  const tight = (s: string) => s.replace(/[^A-Z0-9]/g, '')
  const isBl = (s: string) => /^[A-Z]{1,5}[A-Z0-9/-]{5,16}$/.test(s) && /\d{4}/.test(s) && !iso6346Ok(tight(s))
  const labelled = (re: RegExp) => U.match(re)?.[1] ?? null
  let mbl = labelled(/\bMBL ?(?:NO|NUMBER)?\.?\s*:?\s*([A-Z0-9/-]{7,20})/), hbl = labelled(/\b(?:HBL|B\/L|HOUSE B\/L) ?(?:NO|NUMBER)\.?\s*:?\s*([A-Z0-9/-]{7,20})/)
  // MSC's letter: "BL: MEDUY5117617/H701583664"; its Release Order prints the two under "DOCUMENTATION NUMBER"
  const pair = U.match(/\bBL\s*:\s*([A-Z0-9]{8,20})\/([A-Z0-9-]{6,20})/)
  if (!mbl && pair) { mbl = pair[1]; hbl = hbl ?? pair[2] }
  if (!mbl) {
    const from = L.findIndex((t) => t.includes('DOCUMENTATION')), to = L.findIndex((t) => t.includes('NUMBER OF CONTAINERS'))
    const found = from < 0 ? [] : lines.slice(from, to > from ? to : from + 14).flatMap((l) => l.cells.filter((c) => c.x < 130).map((c) => up(c.text))).filter(isBl)
    mbl = found.find((t) => /^(MEDU|MSCU)/.test(t)) ?? found[0] ?? null; hbl = found.find((t) => t !== mbl) ?? null
  }
  const boxes = new Map<string, string | null>(), days = new Map<string, string>()
  let last: string[] = []
  for (const t of L) {
    // CMA CGM prints the empty return date on the container's row; MSC prints "End of Validity" under the container
    const here: string[] = [], day = invoiceDate(t.match(new RegExp(`END OF VALIDITY\\s*:?\\s*${DATE}`))?.[1] ?? null)
    if (day) for (const no of last) if (!days.has(no)) days.set(no, day)
    for (const m of t.matchAll(/\b([A-Z]{3}[UJZ])[ -]?(\d{6})[ -]?(\d)\b/g)) {
    const no = m[1] + m[2] + m[3]
    if (iso6346Ok(no) && !boxes.get(no)) boxes.set(no, t.match(/\b((?:20|40|45) ?'? ?(?:GP|DV|DC|HC|HQ|RF|OT|FR|ST))\b/)?.[1].replace(/[ ']/g, '') ?? null)
      if (iso6346Ok(no)) here.push(no)
    }
    if (here.length) { last = here; const d = here.length === 1 ? invoiceDate(t.match(new RegExp(DATE))?.[1] ?? null) : null; if (d && !days.has(here[0])) days.set(here[0], d) }
  }
  return {
    no: labelled(/\bRELEASE ORDER NO\s*:?\s*(\d{4,12})/) ?? labelled(/\bDO NO\.?\s*:?\s*([A-Z0-9/-]{5,25})/) ?? labelled(/\bDELIVERY ORDER (?:NO|NUMBER)\.?\s*:?\s*([A-Z0-9/-]{5,25})/),
    issued: invoiceDate(labelled(new RegExp(`(?:ISSUING DATE|^DATE)\\s*:?\\s*${DATE}`, 'm'))), valid: valid[0] ?? null, differ: valid.length > 1, extended: /\bEXTENDED\b/.test(U),
    mbl: mbl && isBl(mbl) ? mbl : null, hbl: hbl && isBl(hbl) ? hbl : null, boxes: [...boxes].map(([no, type]) => ({ no, type, valid: days.get(no) ?? (valid.length === 1 ? valid[0] : null) })),
  }
}
/** Two files of one release (the order and the container letter) as one. */
export function joinOrders(list: DeliveryOrder[]): DeliveryOrder | null {
  if (!list.length) return null
  const first = <T,>(f: (d: DeliveryOrder) => T | null) => list.map(f).find((x) => x !== null) ?? null
  const dates = [...new Set(list.map((d) => d.valid).filter((d): d is string => !!d))].sort(), boxes = new Map<string, DoBox>()
  for (const d of list) for (const b of d.boxes) { const x = boxes.get(b.no); boxes.set(b.no, { no: b.no, type: x?.type ?? b.type, valid: x?.valid ?? b.valid }) }
  return { no: first((d) => d.no), issued: first((d) => d.issued), valid: dates[0] ?? null, differ: dates.length > 1 || list.some((d) => d.differ), extended: list.some((d) => d.extended), mbl: first((d) => d.mbl), hbl: first((d) => d.hbl), boxes: [...boxes.values()] }
}
/**
 * Free days are not printed on a DO. A line's first release runs to the last free day, so they are the days from the discharge day to the validity date, both counted (true on every
 * booking where both were known). Not on an extended DO, and not on a move to an ICD, where the days start later.
 */
export function freeDaysFrom(d: Pick<DeliveryOrder, 'valid' | 'extended' | 'differ'>, discharged: string | null, inland: boolean): number | null {
  if (!d.valid || !discharged || d.extended || d.differ || inland) return null
  const n = Math.round((Date.parse(d.valid) - Date.parse(discharged)) / 86400000) + 1
  return n >= 1 && n <= 45 ? n : null
}
