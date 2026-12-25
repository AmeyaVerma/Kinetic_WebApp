import { round2 } from './bankMatchText'

/** One bank payment over several invoices or bills (SQL 3210). Kept apart from the screen so tests/finance/bank-several.test.mjs can check the sums. */
export interface OpenDoc {
  id: string; doc_no: string; kind: string; party: string | null; date: string | null; booking_ref: string | null; count?: string | null; size?: string | null; type?: string | null
  /** still to be paid on it */ open: number
  /** money in: the taxable amount TDS is cut on, the TDS already recorded, and whether the declaration is in */ taxable?: number | null; tds_done?: number | null; letter_in?: boolean
  /** money out */ bill_source?: 'erp' | 'zoho'; bill_ref?: string; settled?: boolean
}
/** What the person did on one row: `rate` TDS %, `typed` their own amount. */
export interface RowPick { rate: number; typed?: string }
export interface RowPlan { doc: OpenDoc; tds: number; amount: number; /** why this row cannot be saved */ bad: string }
export interface Plan { rows: RowPlan[]; total: number; tds: number; /** left on the payment after these: 0 = fits exactly, below 0 = too much */ rest: number; ok: boolean }

export const tdsOf = (d: OpenDoc, rate: number): number => Math.max(0, Math.min(round2(round2(Number(d.taxable ?? 0) * rate / 100) - Number(d.tds_done ?? 0)), Number(d.open)))

/**
 * Round-off (Siddharth, 24 Dec): customers cut TDS in whole rupees, so 2% of 3,99,075 is 7,981.50 here and 7,982 at theirs, and the money comes 0.50 short.
 * A gap of up to one rupee is taken into the TDS, so the invoice is settled exactly. Bigger gaps, and payments with no TDS, are left as they are.
 */
export function roundOffTds(open: number, amount: number, tds: number): number {
  const all = round2(open - amount)
  return tds > 0 && all > 0 && Math.abs(all - tds) <= 1.001 ? all : tds
}

/** The ticked rows in the list's order. An amount nobody typed is what is due on it, or what is still left of the payment when that is less. */
export function planOf(docs: OpenDoc[], picks: Record<string, RowPick>, left: number): Plan {
  const typedSum = docs.reduce((a, d) => a + (picks[d.id]?.typed !== undefined ? Number(picks[d.id].typed) || 0 : 0), 0)
  let free = round2(left - typedSum)
  const ticked = docs.filter((d) => picks[d.id]), auto = ticked.filter((d) => picks[d.id].typed === undefined)
  const due0 = (d: OpenDoc, whole: boolean) => { const t = tdsOf(d, picks[d.id].rate); return round2(Number(d.open) - (whole ? Math.min(Math.round(t), Number(d.open)) : t)) }
  const sumDue = (whole: boolean) => round2(auto.reduce((a, d) => a + due0(d, whole), 0))
  // the customer rounded the TDS on every invoice: used only when that is what makes the payment add up
  const whole = sumDue(false) !== free && sumDue(true) === free
  const lastTds = auto.filter((d) => tdsOf(d, picks[d.id].rate) > 0).at(-1)?.id, extra = round2(free - sumDue(whole))
  const rows = ticked.map((doc): RowPlan => {
    const p = picks[doc.id]
    let due = due0(doc, whole)
    if (p.typed === undefined && doc.id === lastTds && extra !== 0 && Math.abs(extra) <= 1.001) due = round2(Math.min(due + extra, Number(doc.open)))
    let amount = p.typed !== undefined ? round2(Number(p.typed)) : Math.max(0, round2(Math.min(due, free)))
    if (p.typed === undefined) free = round2(free - amount)
    if (!Number.isFinite(amount)) amount = 0
    const tds = roundOffTds(Number(doc.open), amount, round2(Number(doc.open) - due))
    due = round2(Number(doc.open) - tds)
    return { doc, tds, amount, bad: amount <= 0 ? (p.typed === undefined ? 'Nothing of the payment is left for this one' : 'Enter an amount') : amount > due + 0.005 ? 'More than is due on it' : '' }
  })
  const total = round2(rows.reduce((a, r) => a + r.amount, 0)), rest = round2(left - total)
  return { rows, total, tds: round2(rows.reduce((a, r) => a + r.tds, 0)), rest, ok: rows.length > 0 && rows.every((r) => !r.bad) && rest >= -0.005 }
}

/** The payment is short of the ticked balances by just the 2% TDS on them: the customer cut TDS on all of them. */
export function fitsWithTds(docs: OpenDoc[], picks: Record<string, RowPick>, left: number, rate = 2): boolean {
  const t = docs.filter((d) => picks[d.id])
  if (!t.length || t.some((d) => picks[d.id].rate || picks[d.id].typed !== undefined)) return false
  const full = t.reduce((a, d) => a + Number(d.open), 0), cut = t.reduce((a, d) => a + tdsOf(d, rate), 0)
  return cut > 0 && full - left > 1 && Math.abs(full - cut - left) <= Math.max(1, t.length)
}
