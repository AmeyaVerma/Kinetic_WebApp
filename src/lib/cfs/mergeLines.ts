/**
 * Siddharth 22 Dec: "if there are two same item lines input in an invoice, merge them" and "even if they have different rates but same
 * item name, merge them". Lines with the same item name (case and spaces ignored) become one: quantities add, the amount is the sum of the
 * line amounts, the rate shown is amount / quantity. Used on proforma and tax invoices, credit and debit notes, and Add tariff.
 */
export interface MergeLine { description: string; qty: string; rate: string; note?: string }
const key = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase()
const r2 = (n: number) => Math.round(n * 100) / 100
export function mergeSameItems<T extends MergeLine>(lines: T[]): T[] {
  const out: T[] = []
  const at = new Map<string, number>()
  for (const l of lines) {
    const k = key(l.description)
    const i = k ? at.get(k) : undefined
    if (i === undefined) { if (k) at.set(k, out.length); out.push({ ...l }); continue }
    const a = out[i]
    const qa = Number(a.qty || 0), qb = Number(l.qty || 0)
    const ra = a.rate === '' ? null : Number(a.rate), rb = l.rate === '' ? null : Number(l.rate)
    const q = qa + qb
    let rate = a.rate
    if (ra != null && rb != null) rate = q > 0 ? String(r2((qa * ra + qb * rb) / q)) : a.rate
    else if (ra == null && rb != null) rate = l.rate
    const diff = ra != null && rb != null && ra !== rb
    out[i] = { ...a, qty: String(q), rate, ...(a.note !== undefined || diff ? { note: diff ? 'merged: same item at different rates, rate is the average' : a.note } : {}) }
  }
  return out
}
