/**
 * Siddharth 22 Dec: "if there are two same item lines input in an invoice, merge them" and "even if they have different rates but same
 * item name, merge them". Lines with the same item name (case and spaces ignored) become one: quantities add, the amount is the sum of the
 * line amounts, the rate shown is amount / quantity. A line without a rate stays on its own until its rate is typed: merged, it would take the
 * rate of the other one (a 40 ft box at the 20 ft rate). Used on proforma and tax invoices, credit and debit notes, and Add tariff.
 */
export interface MergeLine { description: string; qty: string; rate: string; note?: string }
const key = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase()
/** kept to five decimals, so quantity x rate gives the exact sum of the lines again (11,166.67 x 3 would be a paisa off) */
const r5 = (n: number) => Math.round(n * 1e5) / 1e5
export function mergeSameItems<T extends MergeLine>(lines: T[]): T[] {
  const out: T[] = []
  const at = new Map<string, number>()
  for (const l of lines) {
    const k = key(l.description) && `${key(l.description)}|${l.rate === '' ? 'no rate' : ''}`
    const i = k ? at.get(k) : undefined
    if (i === undefined) { if (k) at.set(k, out.length); out.push({ ...l }); continue }
    const a = out[i]
    const qa = Number(a.qty || 0), qb = Number(l.qty || 0)
    const ra = Number(a.rate || 0), rb = Number(l.rate || 0); const q = qa + qb; const diff = ra !== rb
    const rate = diff && q > 0 ? String(r5((qa * ra + qb * rb) / q)) : a.rate
    out[i] = { ...a, qty: String(q), rate, ...(a.note !== undefined || diff ? { note: diff ? 'merged: same item at different rates, rate is the average' : a.note } : {}) }
  }
  return out
}
