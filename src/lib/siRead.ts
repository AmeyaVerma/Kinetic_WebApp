import { blockByLabel, byLabel, iso6346Ok, parseBl, weightNum, type BlField, type Line } from './blParse.ts'
import { mergeBoxes, numOf, packKind, packagesInText, countText, weightText, withPackages } from './pdf/klBlChecks.ts'
import type { BlBox, BlTextKey } from './pdf/klBlEdits'

/**
 * The customer's shipping instructions (SI) beside our BL (the owner, 26 Dec, SQL 3741). The ERP's own BL reader finds the boxes; this file says, box by box, whether the BL has the
 * same: same, differs, or could not be read. It is strict on purpose: capitals, spaces, commas and the short forms of a company's name are no difference, a changed digit always is,
 * and what was not read is never called the same. Nothing is filled in here; it only says which text a press would put on the BL. Pure, so tests run it with plain node.
 */
/** Raise by one when the reading changes: every SI is then read again. */
export const SI_READER = 3
export interface SiBox { no: string; seal: string | null; type: string | null; pkgs: string | null; gross: string | null; /** the check digit agrees */ valid: boolean; /** stands on the SI and could not be read: 'weight', 'seal', 'packages' */ unsure?: string[] }
export interface SiRead {
  shipper: string | null; consignee: string | null; notify: string | null; vessel: string | null; voyage: string | null; pol: string | null; pod: string | null; final: string | null
  goods: string | null; packages: string | null; hs: string[]; gross: string | null; net: string | null; measurement: string | null; freight: 'PREPAID' | 'COLLECT' | null; blType: string | null; boxes: SiBox[]
  receipt?: string | null; /** how they are packed: CARTONS */ kind?: string | null; marks?: string | null; freeDays?: string | null
  /** boxes that have something on the SI which could not be read for certain, by their key */ unsure?: string[]; /** parts of the file nobody read, in words: "Page 9" */ missed?: string[]
}

const MORE: Partial<Record<BlField, string[]>> = {
  shipper: ['SHIPPER NAME AND ADDRESS', 'SHIPPER NAME & ADDRESS', 'CONSIGNOR'], consignee: ['CONSIGNEE NAME AND ADDRESS', 'CONSIGNEE NAME & ADDRESS'], notify_party: ['NOTIFY PARTY NAME AND ADDRESS', '1ST NOTIFY PARTY', 'FIRST NOTIFY PARTY', 'NOTIFY PARTY 1'],
  vessel: ['VESSEL / VOYAGE', 'VESSEL/VOYAGE', 'VESSEL & VOYAGE', 'VSL/VOY'], pol: ['LOAD PORT'], pod: ['PORT OF DELIVERY'], packages: ['TOTAL NO. OF PACKAGES', 'TOTAL NUMBER OF PACKAGES', 'TOTAL PKGS'],
}
const UNIT = '(KGS?|KILOS|MTS?|TONS?|TONNES)'
/** A number that reads one way only; "26.100" can be 26100 or 26.1, so it is not read. */
export function exact(text: string | null | undefined, small = false): number | null {
  const m = new RegExp(`(\\d[\\d.,]*\\d|\\d)\\s*(?:${UNIT}\\b)?`, 'i').exec(String(text ?? '')), t = m?.[1]
  if (!m || !t) return null
  const tons = /^(MTS?|TONS?|TONNES)$/i.test(m[2] ?? '')
  if (!small && !tons && /^\d{1,3}\.\d{3}$/.test(t)) return null
  const n = weightNum(t)
  return n === null ? null : Math.round(n * (tons ? 1000 : 1) * 1000) / 1000
}
const KIND = 'PACKAGES?|PKGS?|CARTONS?|CTNS?|BAGS?|BALES?|BUNDLES?|DRUMS?|PALLETS?|PIECES|PCS|ROLLS?|CASES?|BOXES|CRATES?|SACKS?|BARRELS?|COILS?|BLOCKS?|SLABS?|JUMBO BAGS?'
const count = (l: string): { n: string; kind: string } | null => { const m = new RegExp(`^\\W*(?:TOTAL\\W*)?(\\d[\\d,]*)\\s*(?:X\\s*)?(${KIND})\\b\\W*$`, 'i').exec(l); return m && { n: m[1].replace(/,/g, ''), kind: m[2] } }
/** Lines of a goods box that are not the goods: the clauses, how many containers, the weights. The count of packages and the HS codes are told apart in `goodsLines`. */
const NOT_GOODS = new RegExp(`^\\s*(\\(?\\s*(SAID TO CONTAIN|S\\.?T\\.?C\\.?)\\s*:?\\)?$|SHIPPER.{0,3}S\\b.*(LOAD|STOW|COUNT)|.*\\bCONTAINER/S$|\\d+\\s*X\\s*(20|40|45).{0,20}\\bCONTAINERS?(\\(S\\))?\\W*(SAID TO CONTAIN\\W*)?$|FREIGHT\\s*(IS\\s*)?(PREPAID|COLLECT)|(GROSS|NET|NETT|TARE)\\b.*\\d|TOTAL\\s+(NO\\.?\\s*(OF\\s*)?|NUMBER\\s+OF\\s+)?(GROSS|NETT?|WEIGHT|MEASUREMENT|VOLUME|CBM|PACKAGES|PKGS)\\b.*\\d|MEASUREMENT\\b.*\\d|[\\d.,]+\\s*(KGS?|CBM|M3|MTS?)$)`, 'i')
const CLAUSE = /\bFREE (DAYS|TIME)\b|\bDAYS FREE\b|\bCARRIER OR ITS AGENT\b|\bNOT RESPONSIBLE\b|\bCLEAN ON BOARD\b/i
const HS = /\bH\.?\s?S\.?\s?N?\.?\s*(?:CODES?|NOS?\.?|NUMBERS?)?\s*[:#.\-]*\s*(?=\d)/i, HS_ALONE = /^\W*H\.?\s?S\.?\s?N?\.?\s*(CODES?|NOS?\.?|NUMBERS?)\W*$/i, CODES = /^\W*\d{4}(?:[. ]?\d{2}){0,3}(?:[\s,;/&-]+\d{4}(?:[. ]?\d{2}){0,3})*\W*$/
/** The lines that hold HS codes: the one that says so, and the lines of nothing but codes under it. */
const hsAt = (lines: string[]): Set<number> => { const out = new Set<number>(); lines.forEach((l, i) => { if (HS.test(l) || HS_ALONE.test(l) || (out.has(i - 1) && CODES.test(l))) out.add(i) }); return out }
/** What each line of a goods box is: the goods, or something else that is compared on its own. A count that is not the number of packages ("TOTAL 55 ROLLS") belongs to the goods. */
const goodsLines = (lines: string[], packs: string | null, marks: Set<string>) => { const hs = hsAt(lines); return lines.map((l, i) => { const c = count(l); return !!l.trim() && !hs.has(i) && !CLAUSE.test(l) && !marks.has(sameKey(l)) && !(c ? packs === null || c.n === packs : NOT_GOODS.test(l)) }) }
/** Where the goods themselves stand in the BL's goods column: [first line, the line after the last]. Our own clauses end it. */
export function goodsSpan(lines: string[], packs: string | null = null, marks = new Set<string>()): [number, number] {
  const is = goodsLines(lines, packs, marks), stop = lines.findIndex((l) => CLAUSE.test(l)), end = stop < 0 ? lines.length : stop
  let a = is.findIndex((x, i) => x && i < end)
  if (a < 0) a = end
  let b = a
  for (let i = a; i < end; i++) if (is[i]) b = i + 1
  return [a, b]
}
const goodsIn = (text: string, packs: string | null, marks = new Set<string>()): string => { const l = text.split('\n'), is = goodsLines(l, packs, marks); return l.filter((_, i) => is[i]).map((x) => (packs === null ? x : x.replace(new RegExp(`^\\s*\\d[\\d,]*\\s*(?:${KIND})[^\\S\\n]+(?:OF\\s+)?`, 'i'), (m) => (/^\s*([\d,]+)/.exec(m)![1].replace(/,/g, '') === packs ? '' : m))).trim()).join('\n') }
const CODE = /\d{4}(?:[. ]?\d{2}){1,3}(?!\d)/g
const hsRest = (l: string) => l.replace(HS, ' ')
export function hsCodes(text: string): string[] {
  const out = new Set<string>(), lines = text.split('\n')
  for (const i of hsAt(lines)) for (const c of hsRest(lines[i]).matchAll(CODE)) out.add(c[0].replace(/\D/g, ''))
  return [...out]
}
/** A code of four digits, or one cut off: then the list is not whole, and it is not compared. */
const hsUnsure = (text: string) => { const lines = text.split('\n'); return [...hsAt(lines)].some((i) => /\d{4}/.test(hsRest(lines[i]).replace(CODE, ' '))) }
const freeDays = (text: string): string | null => { const m = /(\d{1,3})\s*(?:\([A-Z ]+\)\s*)?(?:DAYS?\s*FREE|FREE\s*(?:DAYS?|TIME))|FREE\s*(?:TIME|DAYS?)\W*(\d{1,3})\b/i.exec(text); return m ? String(Number(m[1] ?? m[2])) : null }

type Col = 'no' | 'seal' | 'type' | 'pkgs' | 'gross' | 'skip'
const COLS: [Col, RegExp][] = [['skip', /\bNET\b|\bTARE\b|\bVGM\b|MEASURE|CBM|\bM3\b|VOLUME/i], ['no', /CONT(AINER|R)?\b.*(NO|NUM|#)|^CONTAINERS?$|^CNTR/i], ['seal', /SEAL/i], ['pkgs', /PACK|PKG|CARTON|CTN|QTY|BAGS/i], ['gross', /GROSS|WEIGHT|\bWT\b|KGS/i], ['type', /TYPE|SIZE/i]]
const width = (t: string) => t.length * 4.5
const BOX_NO = /\b([A-Z]{3}[UJZ])[\s-]?(\d{6})[\s-]?(\d)\b/i
const heads = (l: Line) => l.cells.map((c) => ({ k: COLS.find(([, re]) => re.test(c.text))?.[0], x: c.x, mid: c.x + width(c.text) / 2, digits: /\d{4,}/.test(c.text) }))
const isHeads = (h: ReturnType<typeof heads>) => h.some((c) => c.k === 'no') && h.filter((c) => c.k).length >= 2 && !h.some((c) => c.digits)
/** Containers in a table with headings: every figure is taken from the column it stands under. */
export function boxTable(lines: Line[]): SiBox[] {
  const out: SiBox[] = []
  let cols: { k: Col; x: number; mid: number }[] = []
  for (const l of lines) {
    const no = l.cells.map((c) => BOX_NO.exec(c.text)).find(Boolean)
    if (!no) {
      const h = heads(l)
      if (isHeads(h)) cols = h.map((c) => ({ k: c.k ?? 'skip', x: c.x, mid: c.mid }))
      continue
    }
    if (cols.length < 2) continue
    const got: Partial<Record<Col, string>> = {}
    for (const c of l.cells) {
      const mid = c.x + width(c.text) / 2, at = [...cols].sort((a, b) => Math.min(Math.abs(a.x - c.x), Math.abs(a.mid - mid)) - Math.min(Math.abs(b.x - c.x), Math.abs(b.mid - mid)))[0]
      got[at.k] = got[at.k] ? `${got[at.k]} ${c.text}` : c.text
    }
    // a figure or a seal that stands there and does not read one way is said, never left out
    const id = (no[1] + no[2] + no[3]).toUpperCase(), g = exact(got.gross), p = got.pkgs ? new RegExp(`^\\s*(\\d[\\d,]*)\\s*(?:${KIND})?\\W*$`, 'i').exec(got.pkgs)?.[1] : null
    const seal = (got.seal ?? '').replace(/\s+/g, ' ').trim().toUpperCase(), sealed = /\d/.test(seal) && tight(seal).length >= 4 && seal.length <= 40
    const unsure = [seal && !sealed && 'seal', got.gross && /\d/.test(got.gross) && (!g || g > 90000) && 'weight', got.pkgs?.trim() && !p && 'packages'].filter(Boolean) as string[]
    out.push({ no: id, seal: sealed ? seal : null, type: got.type?.trim().toUpperCase() || null, pkgs: p?.replace(/,/g, '') ?? null, gross: g && g <= 90000 ? String(g) : null, valid: iso6346Ok(id), ...(unsure.length ? { unsure } : {}) })
  }
  return out
}

const HEADING = /^\W*(\d{1,2}[.)]\s*)?(SHIPPER|EXPORTER|CONSIGNOR|CONSIGNEE|(1ST |FIRST |ALSO |2ND )?NOTIFY|GOODS|CARGO|COMMODITY|PORT OF|PLACE OF|FINAL (PLACE|DESTINATION|PORT)|VESSEL|VOYAGE|CONTAINER|MARKS|DESCRIPTION|FREIGHT|B\/?L (TYPE|NO|DATE)|TYPE OF B|BOOKING|PRE.?CARRIAGE|(TOTAL )?(GROSS|NETT?) W|MEASUREMENT|H\.?S\.?N? CODE)/i
const NUMBERED = /^\W*\d{1,2}[.)]\s*\D/
/** Short and foreign lines ("B2", an Arabic name) are passed over by the reader, and a long box is cut: here they are put back, so that a box is never compared by a part of it. */
function wholeBox(t: string, front: Line[], /** the headings it can stand under */ under: string[], /** the goods go on after a weight or a code that stands between them */ through = false): string {
  const ls = t.split('\n').map((x) => x.replace(/\s+/g, ' ').trim())
  // the same words can stand in two boxes (consignee and notify party): the lines that lie together, under the right heading
  const from = (start: number) => { const at: { i: number; x: number }[] = []; for (const l of ls) for (let i = at.length ? at[at.length - 1].i + 1 : start; i < front.length; i++) { const c = front[i].cells.find((k) => k.text === l && (!at.length || Math.abs(k.x - at[0].x) < 40)); if (c) { at.push({ i, x: c.x }); break } } return at }
  const right = (at: { i: number; x: number }[]) => { for (let i = at[0].i; i >= 0; i--) for (const c of front[i].cells) if (Math.abs(c.x - at[0].x) < 40 && HEADING.test(c.text)) return under.some((h) => c.text.toUpperCase().includes(h)); return false }
  let at: { i: number; x: number }[] = [], best = Infinity
  for (let i = 0; i < front.length; i++) {
    const a = from(i)
    if (!a.length || a.length < ls.length - 1) break
    const n = (ls.length - a.length) * 1e4 + (right(a) ? 0 : 1e3) + a[a.length - 1].i - a[0].i
    if (n < best) { best = n; at = a }
    i = a[0].i
  }
  if (!at.length || at.length < ls.length - 1) return t // the first line may stand beside its heading
  const x = Math.min(...at.map((a) => a.x)), cell = (i: number) => front[i]?.cells.find((c) => Math.abs(c.x - x) < 12 && /[\p{L}\p{N}]/u.test(c.text))?.text ?? null
  const plain = (s: string) => (s.match(/[A-Za-z0-9]/g) ?? []).length >= 3, gap = (a: number, b: number) => front[a].y - front[b].y
  const first = at[0].i, last = at[at.length - 1].i, before: string[] = [], out: string[] = at.length < ls.length ? [ls[0]] : []
  for (let i = first - 1; i >= 0 && gap(i, first) <= 45; i--) { const c = cell(i); if (c === null) continue; if (plain(c) || HEADING.test(c)) break; before.unshift(c) }
  for (let i = first; i <= last; i++) { const c = at.some((a) => a.i === i) ? ls[ls.length - at.length + at.findIndex((a) => a.i === i)] : cell(i); if (c) out.push(c) }
  const cut = ls.length >= 16 || gap(first, last) > 185
  for (let i = last + 1, y = last; i < front.length && gap(y, i) <= (cut ? 45 : 20); i++) {
    const c = cell(i)
    if (c === null) continue
    const inline = through && /^\W*((TOTAL )?(GROSS|NETT?) W|MEASUREMENT|H\.?S)[^\d]*\d/i.test(c)
    if (HEADING.test(c) && !inline) break
    if (!cut && !through && plain(c)) break
    out.push(c); y = i
  }
  return [...before, ...out].join('\n')
}

/** Is the text of this box beside its heading, and not under it (a Word or Excel form saved as PDF)? The reader looks under a heading: there it finds the next box, or half of this one. */
function beside(front: Line[], /** the headings of the box */ head: RegExp): boolean {
  for (const [i, l] of front.entries()) {
    const h = l.cells.find((c) => head.test(c.text) && c.text.length < 90)
    if (!h) continue
    let right = l.cells.some((c) => c.x > h.x + 20 && !HEADING.test(c.text) && !/:\s*\S/.test(h.text))
    for (let k = i + 1; k < front.length && front[k - 1].y - front[k].y <= 45; k++) {
      const own = front[k].cells.find((c) => Math.abs(c.x - h.x) < 12)
      if (own && HEADING.test(own.text)) break
      if (own && !HEAD_REST.test(own.text) && /[\p{L}\p{N}]/u.test(own.text)) return false
      if (front[k].cells.some((c) => c.x > h.x + 20 && c.x < h.x + 260 && !HEADING.test(c.text))) right = true
    }
    return right
  }
  return false
}
/** What is left of a heading on its second line: "Notify" over "Party". */
const HEAD_REST = /^\W*(\(?(COMPLETE )?(NAME|ADDRESS|DETAILS?|PARTY|PARTIES)( (AND|&) (FULL )?ADDRESS)?\)?)\W*$/i

/** The lines right under one heading, no wider than up to the next heading beside it. `over`: a text runs past that edge; `into`: one comes in over the left edge. */
function column(front: Line[], head: RegExp): { lines: string[]; over: boolean; into: boolean; x: number; right: number } {
  const i = front.findIndex((l) => l.cells.length > 1 && l.cells.some((c) => head.test(c.text) && c.text.length < 90)), out: string[] = []
  if (i < 0) { const one = front.findIndex((l) => l.cells.some((c) => head.test(c.text) && c.text.length < 40)); if (one < 0) return { lines: [], over: false, into: false, x: 0, right: Infinity }; const x = front[one].cells.find((c) => head.test(c.text))!.x; for (let k = one + 1; k < front.length && front[k - 1].y - front[k].y <= 45; k++) { const c = front[k].cells.find((e) => Math.abs(e.x - x) < 12); if (c && HEADING.test(c.text)) break; if (c) out.push(c.text) } return { lines: out, over: false, into: false, x: 0, right: Infinity } }
  const cell = front[i].cells.find((c) => head.test(c.text) && c.text.length < 90)!, right = Math.min(...front[i].cells.filter((c) => c.x > cell.x + 5).map((c) => c.x), cell.x + 330)
  let over = false, into = false
  for (let k = i + 1, y = front[i].y; k < front.length && y - front[k].y <= 45 && front[i].y - front[k].y < 260; k++) {
    if (front[k].cells.some((c) => BOX_NO.test(c.text) && c.x < cell.x) || isHeads(heads(front[k]))) break
    const mine = front[k].cells.filter((c) => c.x >= cell.x - 12 && c.x < right - 2)
    if (mine.length && HEADING.test(mine[0].text)) break
    if (front[k].cells.some((c) => c.x < cell.x - 12 && c.x + c.text.length * 4 > cell.x + 20)) into = true
    if (!mine.length) continue
    if (mine.some((c) => c.x + c.text.length * 4 > right + 20)) over = true
    out.push(mine.map((c) => c.text).join(' ')); y = front[k].y
  }
  return { lines: out, over, into, x: cell.x, right }
}

/** Which page a line is on: the readers put every page 10,000 lower than the one before. */
export const pageOf = (l: { y: number }) => Math.max(1, Math.ceil(-l.y / 10000))
/** Reads the lines of an SI, however they were made: the text of a PDF, OCR of a scan, a Word form or an Excel sheet. */
export function readSi(lines: Line[], /** pages nobody read, in words */ left: string[] = []): SiRead {
  const { read } = parseBl(lines, MORE), front = lines.filter((l) => l.y > -20000), all = lines.map((l) => l.text).join('\n'), unsure: string[] = []
  const party = (block: string | null | undefined, one: string | null | undefined, labels: string[]) => {
    const got = (block ?? one ?? '').split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean), next = got.findIndex((l, i) => i > 0 && NUMBERED.test(l) && HEADING.test(l)) // "3. Notify Party" is the next box
    const t = got.slice(0, next < 0 ? undefined : next).join('\n')
    if (t) return wholeBox(t, front, labels)
    // "TO ORDER" on its own: the reader takes it for the heading's small print
    for (const [i, l] of front.entries()) if (l.cells.some((c) => labels.some((h) => c.text.toUpperCase().startsWith(h)))) for (const n of [l, ...front.slice(i + 1, i + 3)]) { const o = /(?:^|:\s*)(TO (?:THE )?ORDER(?: OF [A-Z ]+)?)\s*$/i.exec(n.text.trim()); if (o) return o[1].toUpperCase() }
    return null
  }
  // three texts that go on a BL: one that may belong to another box is not read, never compared and never offered
  const sure = (key: string, head: RegExp, t: string | null) => { if (!beside(front, head) && !HEAD_REST.test((t ?? '').split('\n')[0])) return t; unsure.push(key); return null }
  // the totals stand outside the table of containers: under its headings is one container's figure
  const outside = front.filter((l) => !l.cells.some((c) => BOX_NO.test(c.text)) && !isHeads(heads(l)))
  const label = (...l: string[]) => byLabel(outside, l)?.value ?? null
  // a figure that stands there but reads two ways, or two figures that disagree, is not read; and nothing else is put in its place
  const pick = (key: string, labels: string[], small = false, other: string | null = null) => {
    for (const l of labels) {
      const v = label(l)
      if (!v || !/\d/.test(v)) continue
      const all = [...v.matchAll(new RegExp(`\\d[\\d.,]*\\s*(?:${UNIT}\\b)?`, 'gi'))].map((m) => m[0]).filter((x, i) => !i || x.replace(/\D/g, '').length > 2).map((x) => exact(x, small))
      if (all[0] && all.every((n) => n === all[0])) return String(all[0])
      unsure.push(key); return null
    }
    return other
  }
  const table = new Map(boxTable(lines).map((b) => [b.no, b]))
  const boxes: SiBox[] = read.containers.map((c) => {
    const t = table.get(c.no), wt = (v?: string | null) => (v && Number(v) >= 500 ? v : null) // "26.100" reads as 26.1: not read
    // two readings that disagree are no reading
    const one = (a: string | null | undefined, b: string | null | undefined, same: (x: string, y: string) => boolean) => (a && b ? (same(a, b) ? a : null) : a ?? b ?? null)
const bad = t?.unsure ?? [], has = (k: string) => !bad.includes(k)
    // the reader's own seal is one word; the column may hold two of them
    const own = t?.seal && c.seal && tight(t.seal).includes(tight(c.seal)) ? t.seal : has('seal') ? one(t?.seal, c.seal, (a, b) => tight(a) === tight(b)) : null
    return { no: c.no, valid: c.valid !== false, seal: own, type: t?.type ?? c.type ?? null, pkgs: has('packages') ? one(t?.pkgs, t ? null : c.packages, (a, b) => a === b) : null, gross: has('weight') ? one(t?.gross, t ? null : wt(c.gross_kg), (a, b) => Number(a) === Number(b)) : null, ...(bad.length ? { unsure: bad } : {}) }
  })
  for (const b of table.values()) if (!boxes.some((x) => x.no === b.no)) boxes.push(b)
  const block = blockByLabel(front, ['DESCRIPTION OF GOODS', 'GOODS DESCRIPTION', 'DESCRIPTION OF CARGO', 'CARGO DESCRIPTION', 'COMMODITY', 'DESCRIPTION'])
  const counts = new Map(outside.flatMap((l) => l.cells).flatMap((c) => { const m = new RegExp(`^\\W*(?:TOTAL\\W*)?(\\d[\\d,]*)\\s*(?:X\\s*)?(${KIND})\\b`, 'i').exec(c.text); return m ? [[m[1].replace(/,/g, ''), m[2].toUpperCase()] as const] : [] }))
  const packs = boxes.length && boxes.every((b) => b.pkgs) ? String(boxes.reduce((a, b) => a + Number(b.pkgs), 0)) : null
  const packages = counts.size === 1 ? [...counts.keys()][0] : packs ?? (counts.size ? null : read.packages ?? null)
  if (counts.size > 1 && !packages) unsure.push('packages')
  const marksCol = column(front, /^\W*(\d{1,2}[.)]\s*)?(SHIPPING\s+)?MARKS?\b/i), marksBox = marksCol.lines
  if (marksCol.over) unsure.push('marks')
  const marks = marksBox.map((l) => l.replace(new RegExp(BOX_NO.source, 'gi'), ' ').trim()).filter((l) => /[\p{L}\p{N}]/u.test(l) && !/^\W*(N\s*[/.]?\s*M|NIL|NONE|NO MARKS?|(&|AND)?\s*(NUMBERS|NOS)\.?)\W*$/i.test(l) && !boxes.some((b) => b.seal && tight(l).includes(tight(b.seal))) && !NOT_GOODS.test(l) && !count(l)).join('\n') || null
  // a line that runs into the column from the left cannot be cut in two for certain
  const goodsCol = column(front, /DESCRIPTION|COMMODITY/i), goodsOver = goodsCol.into, rowOf = new Map(front.map((l) => { const c = l.cells.filter((k) => k.x >= goodsCol.x - 12); return [c.map((k) => k.text).join(' '), c.filter((k) => k.x < goodsCol.right - 2).map((k) => k.text).join(' ')] as const }).filter(([a, b]) => b && a !== b))
  // the reader's box can be wider than the column: the weight beside the goods is cut off again
  const alone = (t: string) => t.split('\n').map((x) => x.replace(/\s+/g, ' ').trim()).map((l) => { const whole = [...rowOf.keys()].find((k) => k.startsWith(l) && l.length > rowOf.get(k)!.length); return whole ? rowOf.get(whole)! : l }).join('\n')
  if (goodsOver) unsure.push('goods')
  const goods = goodsOver ? null : (block && goodsIn(wholeBox(alone(block), front, ['DESCRIPTION', 'GOODS', 'COMMODITY', 'CARGO'], true), packages, new Set(marks?.split('\n').map(sameKey)))) || read.commodity || null
  const hs = hsCodes(all), hsBox = label('HS CODE', 'HSN CODE', 'H.S. CODE', 'HS CODES', 'H.S.CODE')
  if (!hs.length && hsBox) hs.push(...hsCodes(`HS CODE ${hsBox}`))
  if (hsUnsure(all) || (hsBox && hsUnsure(`HS CODE ${hsBox}`))) { hs.length = 0; unsure.push('hs') }
  const type = (label('TYPE OF BL REQUIRED', 'TYPE OF BL', 'TYPE OF B/L', 'BL TYPE', 'B/L TYPE', 'BL RELEASE', 'RELEASE TYPE', 'MODE OF RELEASE', 'BL REQUIRED') ?? '').toUpperCase()
  const types = [/TELEX|SURRENDER/, /SEA ?WAY/, /EXPRESS/, /ORIGINAL/].map((re, i) => (re.test(type) ? ['Surrender', 'Seaway', 'Express', 'Original'][i] : null)).filter(Boolean)
  // "VESSEL / VOYAGE" as one heading is found for both
  const [ship, trip] = read.vessel?.includes('/') && (!read.voyage || read.voyage === read.vessel) ? [read.vessel.slice(0, read.vessel.indexOf('/')).trim(), read.vessel.slice(read.vessel.indexOf('/') + 1).trim()] : [read.vessel, read.voyage]
  const shut = /\b(KGS?|CBM|WEIGHT)\b/i
  const out: SiRead = {
    shipper: sure('shipper', /^\W*(\d{1,2}[.)]\s*)?(SHIPPER|CONSIGNOR|EXPORTER)/i, party(read.shipper_block, read.shipper, ['SHIPPER', 'CONSIGNOR', 'EXPORTER'])),
    consignee: sure('consignee', /^\W*(\d{1,2}[.)]\s*)?CONSIGNE[ED]/i, party(read.consignee_block, read.consignee, ['CONSIGNEE', 'CONSIGNED'])),
    notify: sure('notify', /^\W*(\d{1,2}[.)]\s*)?(1ST |FIRST )?NOTIFY/i, party(read.notify_block, read.notify_party, ['NOTIFY'])),
    vessel: ship && !shut.test(ship) ? ship : null, voyage: trip || null, pol: read.pol ?? null, pod: read.pod ?? null, final: read.fpod ?? null,
    goods, packages, kind: (packages && counts.get(packages)) || null, marks, freeDays: freeDays(all), hs, receipt: label('PLACE OF RECEIPT', 'PORT OF RECEIPT'),
    gross: pick('gross', ['TOTAL GROSS WEIGHT', 'GROSS WEIGHT', 'GROSS WT', 'G.W.'], false, Number(read.gross_weight_kg ?? 0) >= 500 ? read.gross_weight_kg! : null),
    net: pick('net', ['TOTAL NET WEIGHT', 'NET WEIGHT', 'NETT WEIGHT', 'NET WT', 'N.W.'], false, Number(read.net_weight_kg ?? 0) >= 500 ? read.net_weight_kg! : null),
    measurement: pick('measurement', ['TOTAL MEASUREMENT', 'MEASUREMENT', 'TOTAL VOLUME', 'VOLUME', 'CBM'], true),
    freight: read.freight_terms ? (read.freight_terms.toUpperCase() as 'PREPAID' | 'COLLECT') : null, blType: types.length === 1 ? types[0]! : null, boxes, ...(unsure.length ? { unsure } : {}),
  }
  // on the sheets after the first, what is neither a container nor in a box above is for a person: a list or a clause there is not on the BL just because nothing was said
  const known = new Set([...lines.filter((l) => pageOf(l) === 1).map((l) => tight(l.text)), ...[out.shipper, out.consignee, out.notify, out.goods, out.marks, out.pol, out.pod, out.final].flatMap((t) => (t ?? '').split('\n').map(tight))]), later = new Map<number, number>()
  for (const l of lines) if (pageOf(l) > 1 && !l.cells.some((c) => BOX_NO.test(c.text)) && !isHeads(heads(l)) && !known.has(tight(l.text)) && !/^\W*(PAGE\b.*|TOTAL\b[\s\d.,A-Z]*)$/i.test(l.text)) later.set(pageOf(l), (later.get(pageOf(l)) ?? 0) + l.text.replace(/[^\p{L}\p{N}]/gu, '').length)
  const missed = [...[...later].filter(([, n]) => n >= 25).map(([p]) => `Page ${p}`), ...left]
  return missed.length ? { ...out, missed } : out
}

/** An SI the customer typed as a form on the portal (SQL 3822): every box is known, so nothing is read or guessed. What the form does not ask stays empty. */
export function siFromForm(form: Record<string, unknown>): SiRead {
  const t = (k: string) => String(form[k] ?? '').trim() || null, num = (k: string) => { const n = Number((t(k) ?? '').replace(/,/g, '')); return n > 0 ? String(n) : null }
  const packages = num('packages'), said = t('marks'), marks = said && !/^\W*(N\s*[/.]?\s*M|NIL|NONE|NO MARKS?)\W*$/i.test(said) ? said : null, goods = t('cargo_description') ?? '', code = t('hs_code')
  const text = [goods, code && `HS CODE ${code}`].filter(Boolean).join('\n'), bad = hsUnsure(text)
  return { shipper: t('shipper'), consignee: t('consignee'), notify: t('notify_party'), vessel: null, voyage: null, pol: null, pod: null, final: null, goods: goodsIn(goods, packages, new Set(marks?.split('\n').map(sameKey))) || null,
    packages, kind: t('package_type')?.toUpperCase() ?? null, marks, hs: bad ? [] : hsCodes(text), gross: num('gross_weight_kg'), net: num('net_weight_kg'), measurement: num('measurement_m3'), freight: null, blType: null, boxes: [], freeDays: freeDays(goods), ...(bad ? { unsure: ['hs'] } : {}) }
}

const tight = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
const SHORT: Record<string, string> = { PRIVATE: 'PVT', LIMITED: 'LTD', COMPANY: 'CO', CORPORATION: 'CORP', INCORPORATED: 'INC' }
/** The text without what makes no difference. Between two digits a mark is kept: _ for a point, a slash or a hyphen, \u0001 for a comma or a new line, \u0002 for a space. Letters of every script count. */
const bare = (s: string): string => s.toUpperCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/&/g, ' AND ').replace(/\(\s*P\s*\)(?=\s*(LTD|LIMITED)\b)|\bP\.?(?=\s+(LTD|LIMITED)\b)/g, ' PVT ').replace(/\bLIMITED\s+LIABILITY\s+COMPANY\b/g, 'LLC').replace(/\b([A-Z])\.(?=[A-Z]\b)/g, '$1')
  .replace(/(?<![\d.,])\d{1,3}(?:,\d{2,3})*,\d{3}(?![\d,])/g, (m) => m.replace(/,/g, '')).replace(/(\d)\s*([./\\-])\s*(?=\d)/g, '$1_').replace(/(\d)[^\p{L}\p{N}_]+(?=\d)/gu, (m, d: string) => d + (/[,;\n]/.test(m) ? '\u0001' : '\u0002'))
  .replace(/[^\p{L}\p{N}_\u0001\u0002]+/gu, ' ').trim().split(' ').map((w) => SHORT[w] ?? w).join('')
/** Two texts are the same when only capitals, spaces, commas or the short form of PRIVATE LIMITED and the like tell them apart. What stands between two digits stays. */
export const sameKey = (s: string): string => bare(s).replace(/[\u0001\u0002]/g, '')
/** The same, and the figures are cut the same way: "400 001" is 400001, but "1 23" is not "12 3", and "1, 23" is not 123. */
export function sameText(a: string, b: string): boolean {
  if (sameKey(a) !== sameKey(b)) return false
  const cuts = (s: string) => { const out = new Map<number, string>(); let n = 0; for (const c of bare(s)) if (c === '\u0001' || c === '\u0002') out.set(n, c); else n++; return out }
  const x = cuts(a), y = cuts(b), k = sameKey(a)
  for (const m of k.matchAll(/\d+/g)) {
    const of = (c: Map<number, string>) => [...c].filter(([i]) => i > m.index && i < m.index + m[0].length), p = of(x), q = of(y)
    const only = (s: [number, string][], o: Map<number, string>) => s.filter(([i]) => !o.has(i))
    const l = only(p, y), r = only(q, x)
    if ((l.length && r.length) || [...l, ...r].some(([, c]) => c === '\u0001')) return false
  }
  return true
}
const COUNTRY = new Set(['INDIA', 'UAE', 'UNITEDARABEMIRATES', 'OMAN', 'QATAR', 'KUWAIT', 'BAHRAIN', 'SAUDIARABIA', 'KSA', 'IRAQ', 'IRAN', 'EGYPT', 'TURKEY', 'TURKIYE', 'CHINA', 'PRCHINA', 'HONGKONG', 'SINGAPORE', 'MALAYSIA', 'THAILAND', 'VIETNAM', 'INDONESIA', 'PHILIPPINES', 'JAPAN', 'KOREA', 'SOUTHKOREA', 'TAIWAN', 'BANGLADESH', 'SRILANKA', 'PAKISTAN', 'NEPAL', 'KENYA', 'TANZANIA', 'UGANDA', 'SOUTHAFRICA', 'MOZAMBIQUE', 'NIGERIA', 'GHANA', 'DJIBOUTI', 'SUDAN', 'JORDAN', 'ISRAEL', 'LEBANON', 'ITALY', 'SPAIN', 'PORTUGAL', 'FRANCE', 'GERMANY', 'NETHERLANDS', 'BELGIUM', 'GREECE', 'POLAND', 'UK', 'UNITEDKINGDOM', 'USA', 'UNITEDSTATES', 'CANADA', 'MEXICO', 'BRAZIL', 'ARGENTINA', 'CHILE', 'AUSTRALIA', 'NEWZEALAND', 'RUSSIA', 'UKRAINE', 'ROMANIA', 'MOROCCO', 'ALGERIA', 'TUNISIA', 'LIBYA', 'YEMEN', 'MAURITIUS', 'MALDIVES', 'MYANMAR', 'CAMBODIA'])
/** The same port, also when one of the two adds its country: "JEBEL ALI, UAE". */
export function samePort(a: string, b: string): boolean {
  const k = sameKey(a), l = sameKey(b)
  if (k === l) return true
  const [long, short] = k.length > l.length ? [k, l] : [l, k]
  return !!short && long.startsWith(short) && COUNTRY.has(long.slice(short.length))
}
const typeKey = (t: string) => { const k = t.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/FT|FEET/, ''); return k.replace(/(HQ|HIGHCUBE)/, 'HC').replace(/(GP|DV|DC|ST|STD|DRY|HD)$/, 'GP').replace(/^(45G1)$/, '40HC').replace(/^(22G1)$/, '20GP').replace(/^(42G1)$/, '40GP') }

/** The words of a text, and whether the other side has them too: so that the eye finds "WAREHOUSE 9" at once. */
export function wordsAgainst(a: string, b: string): { word: string; other: boolean }[] {
  const has = new Set(b.split(/[\s,]+/).map(sameKey))
  return a.split(/\s+/).filter(Boolean).map((word) => ({ word, other: !!b.trim() && !has.has(sameKey(word)) }))
}
export type SiState = 'same' | 'differs' | 'unread'
/** What one press puts on the BL, through the maker's own typing. */
export type SiUse = { text: BlTextKey; value: string } | { boxes: BlBox[] } | { type: string }
export interface SiItem { key: string; name: string; state: SiState; si: string; bl: string; use?: SiUse; /** changed on the booking, not on the BL */ booking?: boolean }
export interface BlSide { val: (k: BlTextKey) => string; boxes: BlBox[]; blType: string; freightTerms: string | null | undefined }

const said = (n: string | null) => (n ? weightText(Number(n)) : '')
export function compareSi(si: SiRead, bl: BlSide): SiItem[] {
  const out: SiItem[] = [], unsure = new Set(si.unsure ?? [])
  const add = (key: string, name: string, s: string | null | undefined, b: string, same: (a: string, b: string) => boolean, more: Partial<SiItem> = {}) => {
    if (!s && !b.trim() && !unsure.has(key)) return // neither says anything
    out.push({ key, name, state: !s ? 'unread' : b.trim() && same(s, b) ? 'same' : 'differs', si: s ?? '', bl: b, ...(s ? more : {}) })
  }
  const put = (k: BlTextKey, value: string | null | undefined): Partial<SiItem> => (value ? { use: { text: k, value } } : {})
  const n = (a: string, b: string) => numOf(a) !== null && numOf(a) === numOf(b)
  add('shipper', 'Shipper', si.shipper, bl.val('consignor'), sameText, put('consignor', si.shipper))
  add('consignee', 'Consignee', si.consignee, bl.val('consignee'), sameText, put('consignee', si.consignee))
  const asConsignee = !!si.notify && /^\s*SAME AS (THE )?CONSIGNEE\W*$/i.test(si.notify)
  add('notify', 'Notify party', si.notify, bl.val('notifyAddress'), (a, b) => sameText(a, b) || (asConsignee && sameText(bl.val('consignee'), b)), put('notifyAddress', si.notify))
  if (si.vessel) {
    // without a voyage on the SI only the ship is compared, and it is called so
    const v = si.voyage ? `${si.vessel} / ${si.voyage}` : si.vessel, b = bl.val('vesselVoyage')
    add('vessel', si.voyage ? 'Vessel and voyage' : 'Vessel', v, b, (a) => sameText(a, si.voyage ? b : b.split('/')[0]), put('vesselVoyage', si.voyage ? v : `${si.vessel}${b.includes('/') ? ` / ${b.split('/').slice(1).join('/').trim()}` : ''}`))
  }
  if (si.receipt) add('receipt', 'Port of receipt', si.receipt, bl.val('portOfReceipt'), samePort, put('portOfReceipt', si.receipt))
  add('pol', 'Port of loading', si.pol, bl.val('portOfLoading'), samePort, put('portOfLoading', si.pol))
  add('pod', 'Port of discharge', si.pod, bl.val('portOfDischarge'), samePort, put('portOfDischarge', si.pod))
  if (si.final) add('final', 'Final port of delivery', si.final, bl.val('finalPort') || bl.val('portOfDischarge'), samePort, put('finalPort', si.final))
  boxItems(si, bl.boxes, out)
  const desc = bl.val('description'), typed = packagesInText(desc), sum = bl.boxes.reduce((a, b) => a + (numOf(b.pkgs) ?? 0), 0), packs = typed ?? (sum || null), ourKind = typed === null ? null : packKind(desc), kinds = !!si.kind && !!ourKind
  const says = (v: number, k: string | null | undefined) => `${countText(v)}${kinds && k ? ` ${k.toUpperCase()}` : ''}`
  add('packages', 'Packages', si.packages && says(Number(si.packages), si.kind), packs === null ? '' : says(packs, ourKind), () => Number(si.packages) === packs && (!kinds || kindKey(si.kind!) === kindKey(ourKind!)),
    typed !== null && si.packages ? put('description', withPackages(desc, Number(si.packages), kinds && kindKey(si.kind!) !== kindKey(ourKind!) ? si.kind : null)) : {})
  const lines = desc.split('\n'), ours = typed === null ? null : String(typed), marks = new Set((si.marks ?? '').split('\n').filter(Boolean).map(sameKey)), [a, b] = goodsSpan(lines, ours, marks)
  // what is not the goods between them (the count, the codes) stays, after the new text
  const is = goodsLines(lines, ours, marks), kept = lines.slice(a, b).filter((l, i) => l.trim() && !is[a + i])
  add('goods', 'Description of goods', si.goods, goodsIn(lines.slice(0, b).join('\n'), ours, marks), sameText, si.goods ? put('description', [...lines.slice(0, a), ...si.goods.split('\n'), ...kept, ...lines.slice(b)].join('\n')) : {})
  if (si.marks && !unsure.has('marks')) { const on = si.marks.split('\n').filter((m) => lines.some((l) => sameText(l, m))); add('marks', 'Marks and numbers', si.marks, on.join('\n'), sameText, put('description', [...lines.slice(0, b), ...si.marks.split('\n').filter((m) => !on.includes(m)), ...lines.slice(b)].join('\n'))) }
  else if (unsure.has('marks')) add('marks', 'Marks and numbers', null, '', sameText)
  const codes = hsCodes(desc), hsSame = () => [...si.hs].sort().join() === [...codes].sort().join(), hsIs = hsAt(lines)
  const at = lines.findIndex((_, i) => hsIs.has(i)), rest = lines.filter((_, i) => !hsIs.has(i)), hsNew = si.hs.map((h) => `HS CODE- ${h}`), to = at < 0 ? b : at
  add('hs', 'HS code', si.hs.join(', ') || null, codes.join(', '), hsSame, put('description', [...rest.slice(0, to), ...hsNew, ...rest.slice(to)].join('\n')))
  add('gross', 'Gross weight', said(si.gross) || null, bl.val('grossWeight'), n, put('grossWeight', said(si.gross)))
  add('net', 'Net weight', said(si.net) || null, bl.val('netWeight'), n, put('netWeight', said(si.net)))
  add('measurement', 'Measurement', si.measurement, bl.val('measurement'), n, put('measurement', si.measurement))
  if (si.freeDays) { const f = freeDays(desc); add('freedays', 'Free days', si.freeDays, f ?? '', n, f ? put('description', lines.map((l) => (freeDays(l) === f ? l.replace(f, si.freeDays!) : l)).join('\n')) : {}) }
  add('freight', 'Freight terms', si.freight, (bl.freightTerms ?? '').toUpperCase(), sameText, { booking: true })
  if (si.blType || bl.blType !== 'Draft') add('type', 'BL type', si.blType, bl.blType === 'Draft' ? 'Not chosen' : bl.blType, sameText, si.blType ? { use: { type: si.blType } } : {})
  if (si.missed?.length) out.push({ key: 'pages', name: `${si.missed.join(', ')} of the SI`, state: 'unread', si: '', bl: '' })
  return out
}
/* ---- the whole SI at once (siddharth, 30 Dec: "we upload the SI draft from the customer in a BL after we generate a bl, and details are taken from it, our clauses and everything are still there") */
/** What an SI may fill, in the order it is put in: the count of packages first, as the goods are found by it. The ship, the ports, the free days, the BL type and the freight terms are ours and stay. */
const FILLS = ['shipper', 'consignee', 'notify', 'packages', 'goods', 'marks', 'hs', 'gross', 'net', 'measurement']
export interface SiFillRow { key: string; name: string; /** on the BL now */ now: string; /** on the SI */ si: string }
export interface SiFilled { texts: Partial<Record<BlTextKey, string>>; boxes: BlBox[] | null; rows: SiFillRow[] }
/** Weights and packages of the containers both sides have, and a seal where the BL has none. A container or a seal that differs is a question, so it is never put in by itself. */
function fillBoxes(si: SiRead, ours: BlBox[], skip: ReadonlySet<string>): { boxes: BlBox[]; row: SiFillRow } | null {
  const now: string[] = [], to: string[] = []
  const boxes = ours.map((b) => {
    const s = si.boxes.find((x) => x.valid && x.no === tight(b.no)), p: Partial<BlBox> = {}, was: string[] = [], is: string[] = []
    if (!s || skip.has(`box:${s.no}`)) return b
    if (s.seal && !b.seal.trim()) { p.seal = s.seal; was.push('no seal'); is.push(`seal ${s.seal}`) }
    if (s.gross && Number(s.gross) !== numOf(b.gross)) { p.gross = Number(s.gross).toFixed(3); was.push(b.gross ? `${weightText(numOf(b.gross) ?? 0)} kg` : 'no weight'); is.push(`${weightText(Number(s.gross))} kg`) }
    if (s.pkgs && Number(s.pkgs) !== numOf(b.pkgs)) { p.pkgs = s.pkgs; was.push(b.pkgs ? `${b.pkgs} packages` : 'no packages'); is.push(`${s.pkgs} packages`) }
    if (!is.length) return b
    now.push(`${b.no}: ${was.join(', ')}`); to.push(`${b.no}: ${is.join(', ')}`)
    return { ...b, ...p }
  })
  return to.length ? { boxes, row: { key: 'boxes', name: `Containers (${to.length})`, now: now.join('\n'), si: to.join('\n') } } : null
}
/** The customer's details of the SI on the BL, one after the other, so that the lines of the goods column which are ours (the count of containers, SAID TO CONTAIN, the free days, the clauses) stay
 *  word for word. `skip`: what the person does not want, or has said is correct as it is. Only what was read for certain is put in. */
export function fillFromSi(si: SiRead, bl: BlSide, skip: ReadonlySet<string> = new Set()): SiFilled {
  const texts: Partial<Record<BlTextKey, string>> = {}, rows: SiFillRow[] = [], val = (k: BlTextKey) => texts[k] ?? bl.val(k)
  for (const key of FILLS) {
    if (skip.has(key)) continue
    const i = compareSi(si, { ...bl, val }).find((x) => x.key === key)
    if (i?.state !== 'differs') continue
    if (i.use && 'text' in i.use) texts[i.use.text] = i.use.value
    else if (key === 'packages' && si.packages) { // no count stands on the BL yet: it goes right above the goods
      const lines = val('description').split('\n'), [a] = goodsSpan(lines)
      texts.description = [...lines.slice(0, a), `${countText(Number(si.packages))} ${(si.kind ?? 'PACKAGES').toUpperCase()}`, ...lines.slice(a)].join('\n')
    } else continue
    rows.push({ key, name: i.name, now: i.bl, si: i.si })
  }
  const b = skip.has('boxes') ? null : fillBoxes(si, bl.boxes, skip)
  if (b) rows.push(b.row)
  return { texts, boxes: b?.boxes ?? null, rows }
}

/** CTNS is CARTONS, PKGS is PACKAGES. */
const kindKey = (k: string) => k.toUpperCase().replace(/\s+/g, ' ').trim().replace(/^PKG/, 'PACKAGE').replace(/^CTN/, 'CARTON').replace(/^PCS$/, 'PIECE').replace(/ES$/, 'E').replace(/^BOXE?$/, 'BOX').replace(/S$/, '')

/** The containers: one line when all of them agree, else one line for each that does not. */
function boxItems(si: SiRead, ours: BlBox[], out: SiItem[]) {
  const mine = ours.filter((b) => b.no.trim()), good = si.boxes.filter((b) => b.valid), key = (no: string) => tight(no)
  const list = (n: number) => `${n} container${n === 1 ? '' : 's'}`
  if (!good.length) { out.push({ key: 'boxes', name: 'Containers and seals', state: 'unread', si: '', bl: list(mine.length) }); return }
  const items: SiItem[] = []
  for (const s of si.boxes) {
    const name = `Container ${s.no}`, k = `box:${s.no}`, b = mine.find((x) => key(x.no) === s.no)
    const says = [s.type, s.seal && `seal ${s.seal}`, s.gross && `${weightText(Number(s.gross))} kg`, s.pkgs && `${s.pkgs} packages`].filter(Boolean).join(', ')
    if (!s.valid) { items.push({ key: k, name, state: 'unread', si: s.no, bl: '' }); continue }
    if (!b) { items.push({ key: k, name, state: 'differs', si: says || 'On the SI', bl: '', use: { boxes: mergeBoxes(ours, [{ no: s.no, sizeType: s.type ?? '', seal: s.seal ?? '', gross: s.gross ? Number(s.gross).toFixed(3) : '', pkgs: s.pkgs ?? '' }]) } }); continue }
    const bad: [string, string, Partial<BlBox>][] = []
    if (s.seal && tight(s.seal) !== tight(b.seal)) bad.push([`seal ${s.seal}`, b.seal ? `seal ${b.seal}` : 'no seal', { seal: s.seal }])
    if (s.type && typeKey(s.type) !== typeKey(b.sizeType)) bad.push([s.type, b.sizeType || 'no type', { sizeType: s.type }])
    if (s.gross && Number(s.gross) !== numOf(b.gross)) bad.push([`${weightText(Number(s.gross))} kg`, b.gross ? `${weightText(numOf(b.gross) ?? 0)} kg` : 'no weight', { gross: Number(s.gross).toFixed(3) }])
    if (s.pkgs && Number(s.pkgs) !== numOf(b.pkgs)) bad.push([`${s.pkgs} packages`, b.pkgs ? `${b.pkgs} packages` : 'no packages', { pkgs: s.pkgs }])
    if (bad.length) items.push({ key: k, name, state: 'differs', si: bad.map((x) => x[0]).join(', '), bl: bad.map((x) => x[1]).join(', '), use: { boxes: ours.map((x) => (x === b ? Object.assign({ ...x }, ...bad.map((y) => y[2])) : x)) } })
    const not = [!s.seal && 'seal', ...(s.unsure ?? []).filter((u) => u !== 'seal')].filter(Boolean)
    if (not.length) items.push({ key: bad.length ? `${k}:look` : k, name: `${name}, ${not.join(' and ')}`, state: 'unread', si: '', bl: b.seal })
  }
  for (const b of mine) if (!si.boxes.some((s) => s.no === key(b.no))) items.push({ key: `box:${key(b.no).slice(0, 20)}`, name: `Container ${b.no}`, state: 'differs', si: 'Not on the SI', bl: [b.sizeType, b.seal && `seal ${b.seal}`].filter(Boolean).join(', ') || 'On the BL' })
  if (!items.length) out.push({ key: 'boxes', name: 'Containers and seals', state: 'same', si: list(good.length), bl: list(mine.length) })
  else out.push(...items)
}

export interface SiMark { bl_id: string; box: string; si: string; bl: string; word: string; by: string | null; at: string }
/** "Correct as it is" counts only while both sides still say what they said then. */
export const markOf = (i: SiItem, blId: string, marks: SiMark[]): SiMark | undefined => marks.find((m) => m.bl_id === blId && m.box === i.key && m.si === i.si && m.bl === i.bl)
/** What still differs, what was looked at and is right, and what could not be read. */
export function siSum(items: SiItem[], blId: string, marks: SiMark[]) {
  const differs = items.filter((i) => i.state === 'differs')
  return { open: differs.filter((i) => !markOf(i, blId, marks)), settled: differs.filter((i) => markOf(i, blId, marks)), unread: items.filter((i) => i.state === 'unread'), same: items.filter((i) => i.state === 'same') }
}
export type SiSum = ReturnType<typeof siSum>
/** "3 differences with the SI: Shipper, Gross weight, Net weight" */
export function siLine(s: SiSum): string {
  const names = (l: SiItem[]) => { const n = l.map((i) => i.name); return n.length > 5 ? `${n.slice(0, 4).join(', ')} and ${n.length - 4} more` : n.join(', ') }
  const unread = s.unread.length ? ` Could not be read, please look: ${names(s.unread)}.` : ''
  if (s.open.length) return `${s.open.length} difference${s.open.length === 1 ? '' : 's'} with the SI: ${names(s.open)}.${unread}`
  if (!s.same.length && !s.settled.length) return `The SI could not be read. Compare it by eye.`
  return `${s.settled.length ? 'Nothing else differs from the SI' : 'Nothing differs from the SI'}.${unread}`
}
