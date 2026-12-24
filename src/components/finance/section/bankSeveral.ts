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
export interface RowPlan { doc: OpenDoc; tds: number; amount: number; /** a gap of up to a rupee given up, no TDS */ round: number; /** still unpaid on it after this */ short: number; /** why this row cannot be saved */ bad: string }
export interface Plan { rows: RowPlan[]; total: number; tds: number; /** left on the payment after these: 0 = fits exactly, below 0 = too much */ rest: number; ok: boolean }

export const tdsOf = (d: OpenDoc, rate: number): number => Math.max(0, Math.min(round2(round2(Number(d.taxable ?? 0) * rate / 100) - Number(d.tds_done ?? 0)), Number(d.open)))

/**
 * Round-off (Siddharth, 24 Dec): customers cut TDS in whole rupees, so 2% of 3,99,075 is 7,981.50 here and 7,982 at theirs, and the money comes 0.50 short.
 * A gap of up to one rupee is taken into the TDS, so the invoice is settled exactly. Bigger gaps are left as they are; with no TDS see noTdsRoundOff.
 */
export function roundOffTds(open: number, amount: number, tds: number): number {
  const all = round2(open - amount)
  return tds > 0 && all > 0 && Math.abs(all - tds) <= 1.001 ? all : tds
}

/** Up to one rupee short on an invoice with no TDS is given up as round-off (F69, SQL 3302 does the same when it saves). Money in, INR only. */
export const noTdsRoundOff = (open: number, amount: number, tds: number): number => { const g = round2(open - amount - tds); return amount > 0 && g > 0 && g <= 1 ? g : 0 }

/**
 * The ticked rows in the list's order. An amount nobody typed is what is due on it, or what is still left of the payment when that is less.
 * Customers round the TDS on every invoice (to the nearest rupee, or up): the way that makes the payment add up is used. Any other gap of up to one
 * rupee an invoice is spread, never more than a rupee on one. What still stays unpaid is on the row as `short`, so the screen can say it before saving.
 */
export function planOf(docs: OpenDoc[], picks: Record<string, RowPick>, left: number, inr = true): Plan {
  const typedSum = docs.reduce((a, d) => a + (picks[d.id]?.typed !== undefined ? Number(picks[d.id].typed) || 0 : 0), 0)
  let free = round2(left - typedSum)
  const ticked = docs.filter((d) => picks[d.id]), auto = ticked.filter((d) => picks[d.id].typed === undefined)
  const rounds = (d: OpenDoc) => inr && !d.bill_source
  const exact = (t: number) => t, up = (t: number) => Math.ceil(t - 0.004)
  const due0 = (d: OpenDoc, how: (t: number) => number) => round2(Number(d.open) - Math.min(how(tdsOf(d, picks[d.id].rate)), Number(d.open)))
  const sumDue = (how: (t: number) => number) => round2(auto.reduce((a, d) => a + due0(d, how), 0))
  // the customer rounded the TDS on every invoice: used only when that is what makes the payment add up
  const how = [exact, Math.round, up].find((h) => sumDue(h) === free) ?? exact
  const dues = new Map(auto.map((d) => [d.id, due0(d, how)]))
  // what is left of the gap: one rupee at most on each invoice, from the last one back, those with TDS first
  let gap = round2(free - sumDue(how))
  const cut = auto.filter((d) => tdsOf(d, picks[d.id].rate) > 0), plain = auto.filter((d) => !cut.includes(d) && rounds(d))
  const takers = gap < 0 ? [...cut].reverse().concat([...plain].reverse()) : [...cut].reverse()
  if (gap !== 0 && Math.abs(gap) <= takers.length + 0.001) for (const d of takers) {
    const step = round2(Math.max(-1, Math.min(1, gap)))
    dues.set(d.id, round2(Math.min(dues.get(d.id)! + step, Number(d.open)))); gap = round2(gap - step)
    if (gap === 0) break
  }
  const rows = ticked.map((doc): RowPlan => {
    const p = picks[doc.id], open = Number(doc.open), due = dues.get(doc.id) ?? due0(doc, exact), withTds = tdsOf(doc, p.rate) > 0
    let amount = p.typed !== undefined ? round2(Number(p.typed)) : Math.max(0, round2(Math.min(due, free)))
    if (p.typed === undefined) free = round2(free - amount)
    if (!Number.isFinite(amount)) amount = 0
    const tds = withTds ? roundOffTds(open, amount, round2(open - due)) : 0
    const round = rounds(doc) ? noTdsRoundOff(open, amount, tds) : 0, short = Math.max(0, round2(open - amount - tds - round))
    return { doc, tds, amount, round, short, bad: amount <= 0 ? (p.typed === undefined ? 'Nothing of the payment is left for this one' : 'Enter an amount') : amount > round2(open - tds) + 0.005 ? 'More than is due on it' : '' }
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
