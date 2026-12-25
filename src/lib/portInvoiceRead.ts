import type { Line } from './blParse.ts'
import { readLineInvoice } from './lineInvoice.ts'

/**
 * A surveyor's port invoice (owner's decision D9): containers of several parties on one paper. Reads the heading like a line's invoice, and each printed
 * row that holds a container number with its own amounts. No sample invoice had come when this was written, so it only fills the form: a person checks
 * every row, and what is not found stays empty. A paper without an amount per container is a lump sum.
 */
export interface PortRow { containerNo: string; size: string; charge: string; amount: number | null }
export interface PortRead { vendor: string | null; no: string | null; date: string | null; due: string | null; currency: string | null; taxable: number | null; gst: number | null; total: number | null; rows: PortRow[]; perContainer: boolean }

const AMOUNT = /^(?:INR|USD|RS\.?|₹|\$)?\s*(\d[\d,]*(?:\.\d{1,2})?)$/i
const up = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim()
const money = (s: string): number | null => { const m = up(s).match(AMOUNT); return m ? Number(m[1].replace(/,/g, '')) : null }
// also a number whose check digit is wrong: the row is on the paper, and the form says what is wrong with the number
const boxOf = (t: string) => [...new Set([...t.toUpperCase().matchAll(/\b([A-Z]{3}[UJZ])[\s-]?(\d{6})[\s/-]?(\d)\b/g)].map((m) => m[1] + m[2] + m[3]))]
const SIZE = /^(20|40|45)\s?'?\s?(GP|DV|DC|HC|HQ|RF|RH|OT|FR|TK|STD|FT|HD)?$/i
const NOT_MONEY = /^(SR|S)\.? ?NO|^#$|\bNO\b|\bQTY|DAYS?|DATE|SIZE|TYPE|SAC|HSN|BL\b|RATE|WEIGHT|SEAL|VESSEL|TEU/
const TAX = /\b(GST|CGST|SGST|IGST|TAX)\b/

export function readPortInvoice(lines: Line[]): PortRead {
  const head = readLineInvoice(lines)
  const heading = lines.find((l) => l.cells.length >= 3 && l.cells.some((c) => /CONTAINER|CNTR/.test(up(c.text))) && !boxOf(l.text).length)
  const cols = (heading?.cells ?? []).map((c) => ({ x: c.x, name: up(c.text) }))
  // figures are printed to the right: a cell belongs to the heading nearest to it
  const colAt = (x: number) => cols.reduce<{ x: number; name: string } | null>((b, c) => (!b || Math.abs(c.x - x) < Math.abs(b.x - x) ? c : b), null)?.name ?? ''
  const rows: PortRow[] = []
  const seen = new Set<string>()
  for (const l of lines) {
    const boxes = boxOf(l.text)
    if (boxes.length !== 1) { for (const b of boxes) if (!seen.has(b)) { seen.add(b); rows.push({ containerNo: b, size: '', charge: '', amount: null }) } continue }
    const no = boxes[0]
    const size = l.cells.map((c) => up(c.text)).find((t) => SIZE.test(t)) ?? ''
    const at = l.cells.findIndex((c) => boxOf(c.text).length > 0)
    const figures = l.cells.slice(Math.max(at, 0) + (at >= 0 ? 1 : 0)).map((c) => ({ v: money(c.text), name: colAt(c.x) })).filter((c): c is { v: number; name: string } => c.v !== null)
      .filter((c) => !(size && (c.v === 20 || c.v === 40 || c.v === 45) && !cols.length) && !(cols.length && NOT_MONEY.test(c.name) && !/AMOUNT|TOTAL|TAXABLE/.test(c.name)))
    const total = figures.filter((c) => /TAXABLE|AMOUNT|TOTAL/.test(c.name) && !TAX.test(c.name))
    const parts = figures.filter((c) => c.name && !/TAXABLE|AMOUNT|TOTAL/.test(c.name) && !TAX.test(c.name))
    const clean = (t: string) => t.replace(/\s*\((INR|USD|RS\.?)\)\s*/g, '').replace(/^CHARGES?$/, '').trim()
    seen.add(no)
    if (cols.length && parts.length > 1) for (const p of parts) rows.push({ containerNo: no, size, charge: sentence(clean(p.name)), amount: p.v })
    else {
      const f = total[0] ?? parts[0] ?? figures[figures.length - 1]
      const words = l.cells.filter((c) => !boxOf(c.text).length && money(c.text) === null && !SIZE.test(up(c.text)) && /[A-Z]{3}/.test(up(c.text))).map((c) => c.text.trim())
      rows.push({ containerNo: no, size, charge: words[words.length - 1] ?? (parts[0] ? sentence(clean(parts[0].name)) : ''), amount: f?.v ?? null })
    }
  }
  const perContainer = rows.length > 0 && rows.every((r) => r.amount !== null)
  // the sender stands at the top; a shipping line named further down is somebody's vessel or BL
  const top = lines.slice(0, 6).map((l) => l.cells[0]?.text.trim() ?? '').find((t) => /[A-Za-z]{3,}.*\s.*[A-Za-z]{2,}/.test(t) && !/\d|:|invoice|original|duplicate|gstin/i.test(t))
  return { vendor: top ?? head.vendor, no: head.no, date: head.date, due: head.due, currency: head.currency, taxable: head.taxable ?? (head.gst === null ? head.total : null), gst: head.gst, total: head.total, rows: perContainer ? rows : rows.map((r) => ({ ...r, amount: null })), perContainer }
}
const sentence = (s: string) => (s ? s[0] + s.slice(1).toLowerCase() : '')

/* ── the split of a lump sum ─────────────────────────────────────────────────────────────────────────────────────────────── */
export type SplitMethod = 'container' | 'teu' | 'equal' | 'typed'
export const teuOf = (size: string) => (/^\s*20/.test(size) ? 1 : /^\s*4/.test(size) ? 2 : 0)
const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100

/** The amount shared over the rows, to the paisa: what rounding leaves goes on the last row. Null when it cannot be done (no rows, or a size missing for TEU). */
export function splitLump(total: number, rows: { size: string }[], how: 'teu' | 'equal'): number[] | null {
  if (!rows.length || !(total > 0)) return null
  const w: number[] = rows.map((r) => (how === 'equal' ? 1 : teuOf(r.size)))
  if (w.some((x) => x === 0)) return null
  const all = w.reduce((a, b) => a + b, 0)
  const out = w.map((x) => r2((total * x) / all))
  out[out.length - 1] = r2(total - out.slice(0, -1).reduce((a, b) => a + b, 0))
  return out
}

/** Our part of an invoice: our rows, and the tax in the same proportion. */
export function ourShare(rows: { amount: number | null; ours: boolean }[], taxable: number, gst: number) {
  const sum = r2(rows.reduce((s, r) => s + (r.amount ?? 0), 0)), ours = r2(rows.reduce((s, r) => s + (r.ours ? r.amount ?? 0 : 0), 0))
  const all = Math.max(sum, taxable), tax = all > 0 ? r2((gst * ours) / (Math.abs(taxable - sum) <= 1 ? sum : all)) : 0
  return { sum, ours, tax, total: r2(ours + tax), left: r2(taxable - sum) }
}

/** Rows pasted from Excel: container number, size, charge, amount, in any order; a row without a container number is another party's. */
export function pastePortRows(text: string): PortRow[] {
  return text.replace(/\r/g, '').split('\n').map((l) => l.split('\t').map((c) => c.trim())).filter((c) => c.some(Boolean)).flatMap((cells): PortRow[] => {
    const no = cells.map((c) => c.toUpperCase().replace(/[^A-Z0-9]/g, '')).find((c) => /^[A-Z]{4}\d{7}$/.test(c)) ?? ''
    const size = cells.map(up).find((c) => SIZE.test(c)) ?? ''
    const nums = cells.filter((c) => c && up(c) !== size && c.toUpperCase().replace(/[^A-Z0-9]/g, '') !== no).map(money).filter((v): v is number => v !== null)
    const charge = cells.find((c) => /[A-Za-z]{3}/.test(c) && c.toUpperCase().replace(/[^A-Z0-9]/g, '') !== no && !SIZE.test(up(c))) ?? ''
    if (!no && !nums.length) return []
    return [{ containerNo: no, size, charge, amount: nums.length ? nums[nums.length - 1] : null }]
  })
}
