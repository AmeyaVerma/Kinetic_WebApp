import { alike, billLines, type BuyDoc, type SaleDoc } from './invoiceMatch.ts'

/**
 * Any two invoices of one booking against one another, charge by charge (January change 8). Before GST, in rupees at each invoice's own rate; a charge pairs by its words, as in
 * the cross-check of the whole booking. A sale against a purchase gives the margin; two of the same side give the difference.
 */
export interface PairSide { lines: { name: string; inr: number | null; in?: string }[] }
export interface PairRow { name: string; a: number | null; b: number | null; /** a charge in another currency with no rate to turn it with */ aIn?: string; bIn?: string }
export interface Pair { rows: PairRow[]; a: number | null; b: number | null }
const r2 = (n: number) => Math.round(n * 100) / 100
const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })

export const saleSide = (s: SaleDoc): PairSide => ({ lines: s.lines.map((l) => ({ name: l.name, inr: l.inr })) })
/** null when nothing on the uploaded invoice is read yet */
export function buySide(b: BuyDoc): PairSide | null {
  const bl = billLines(b)
  if (!bl.lines.length) return b.currency === 'INR' && b.taxable !== null ? { lines: [{ name: 'Total of the invoice, charges not read', inr: b.taxable }] } : null
  return { lines: [...bl.lines.map((c) => ({ name: c.name, inr: c.inr, in: c.inr === null ? `${c.cur} ${num(c.qty * c.rate)}` : undefined })), ...(bl.left ? [{ name: 'Other charges, not read one by one', inr: bl.left }] : [])] }
}

export function compareTwo(a: PairSide, b: PairSide): Pair {
  const rows: PairRow[] = []
  const put = (side: 'a' | 'b', l: PairSide['lines'][number], r: PairRow) => {
    if (l.inr === null) r[side === 'a' ? 'aIn' : 'bIn'] = l.in
    else r[side] = r2((r[side] ?? 0) + l.inr)
  }
  const same = (x: string, y: string) => x.trim().toUpperCase() === y.trim().toUpperCase()
  for (const l of a.lines) { let r = rows.find((x) => same(x.name, l.name)); if (!r) { r = { name: l.name, a: null, b: null }; rows.push(r) } put('a', l, r) }
  const first = rows.length
  for (const l of b.lines) {
    const best = rows.map((r, i) => ({ r, p: same(r.name, l.name) ? 2 : i < first ? alike(r.name, l.name) : 0 })).filter((x) => x.p > 0).sort((x, y) => y.p - x.p)[0]
    let r = best?.r
    if (!r) { r = { name: l.name, a: null, b: null }; rows.push(r) }
    put('b', l, r)
  }
  const total = (s: PairSide) => (s.lines.some((l) => l.inr === null) ? null : r2(s.lines.reduce((x, l) => x + (l.inr ?? 0), 0)))
  return { rows, a: total(a), b: total(b) }
}
