/** Credit and debit notes: the lines of the invoice they are raised against, and what is left to credit. Free of the database, so tests/invoice/noteLines.test.mjs can run it. */
import type { EditorLine } from './invoiceCalc'

/** A line of the invoice as it is kept. */
export interface KeptLine {
  item_id: string | null; particulars: string; sac_code: string | null; narration: string | null; qty: number | string; uom: string | null; currency: string
  ex_rate: number | string; rate: number | string; discount: number | string | null; discount_pct: number | string | null; amount: number | string | null
  gst_rate: number | string | null; taxable_amount: number | string | null; inr_amount: number | string | null
}
export interface NoteLine extends Omit<EditorLine, 'key'> { /** before tax, in the currency of the invoice */ charged: number; /** of that, credited by issued credit notes */ credited: number }

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const nameOf = (s: string) => s.trim().replace(/\s+/g, ' ').toUpperCase()

/** Before tax, per charge name. Two lines of the same charge count together. */
export function perCharge(lines: { particulars: string; taxable_amount: number | string | null }[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const l of lines) m.set(nameOf(l.particulars), r2((m.get(nameOf(l.particulars)) ?? 0) + Number(l.taxable_amount ?? 0)))
  return m
}

/** The invoice's lines as starting lines for a note. `fx`: each line keeps its own currency and its rate in rupees (RKS and Kinetic). */
export function linesForNote(lines: KeptLine[], credited: Map<string, number>, inv: { currency: string; fx_rate: number | null }, o: { fx: boolean; pct: boolean }): NoteLine[] {
  const left = new Map(credited)
  return lines.map((l) => {
    const ex = Number(l.ex_rate), amount = Number(l.amount ?? 0), discount = Number(l.discount ?? 0), charged = r2(Number(l.taxable_amount ?? 0))
    // an old line has no rupee figure; its rate is the one from line to invoice (see InvoiceEditor)
    const rate = !o.fx || l.inr_amount != null ? ex : l.currency === 'INR' ? 1 : l.currency === inv.currency ? Number(inv.fx_rate) || 0 : ex
    // what was credited on a charge is taken from its first line, then the next
    const was = Math.min(charged, left.get(nameOf(l.particulars)) ?? 0)
    left.set(nameOf(l.particulars), r2((left.get(nameOf(l.particulars)) ?? 0) - was))
    return {
      itemId: l.item_id, name: l.particulars, sac: l.sac_code, narration: l.narration ?? '', qty: Number(l.qty), uom: l.uom ?? 'NOS', currency: l.currency,
      exRate: o.fx && l.currency !== 'INR' && rate <= 1 ? 0 : rate, rate: Number(l.rate), discount,
      ...(o.pct ? { discountPct: l.discount_pct != null ? Number(l.discount_pct) : amount > 0 ? r2((discount / amount) * 100) : 0 } : {}),
      gstRate: Number(l.gst_rate ?? 0), source: 'typed' as const, validTo: null, charged, credited: r2(was),
    }
  })
}

/** Charges on the note that are more than what the invoice still has for them. Only a word beside the lines: the database refuses only more than the whole invoice. */
export function overCharged(note: { name: string; taxable: number }[], invoice: { name: string; charged: number; credited: number }[]): { name: string; taxable: number; left: number }[] {
  const have = new Map<string, number>()
  for (const l of invoice) have.set(nameOf(l.name), r2((have.get(nameOf(l.name)) ?? 0) + l.charged - l.credited))
  const mine = new Map<string, { name: string; taxable: number }>()
  for (const l of note) { const k = nameOf(l.name); mine.set(k, { name: l.name, taxable: r2((mine.get(k)?.taxable ?? 0) + l.taxable) }) }
  return [...mine.entries()].filter(([k, l]) => have.has(k) && l.taxable > (have.get(k) as number) + 0.005).map(([k, l]) => ({ ...l, left: Math.max(0, have.get(k) as number) }))
}
