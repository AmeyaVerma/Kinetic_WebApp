import { matchLine, type BankLine } from './bankMatch.ts'

/** Money a customer keeps with Fedrex before there is an invoice (advance, deposit) and what was given back of it (refund). SQL 3908. */
export interface Advance {
  id: string; adv_no: string; kind: 'advance' | 'deposit' | 'refund'; of_id: string | null; customer_id: string; customer_name: string; received_on: string; mode: string; reference: string; amount: number
  /** the job order a deposit is for (SQL 4073) */ job_order_id?: string | null; bank_txn_id: string | null; advice_path: string | null; note: string | null; voided_at: string | null; void_reason: string | null; created_by_name: string | null
}
export interface AdvLeft { id: string; adv_no: string; kind: 'advance' | 'deposit'; received_on: string; amount: number; left_amount: number }
export const KIND = { advance: 'Advance', deposit: 'Deposit', refund: 'Refund' } as const

const r2 = (n: number) => Math.round(n * 100) / 100

/** Each advance with what was given back, what invoices took and what is left. The database says what is left; the rest follows from it. */
export function advanceSums(rows: Advance[], left: Pick<AdvLeft, 'id' | 'left_amount'>[]) {
  const l = new Map(left.map((x) => [x.id, Number(x.left_amount)]))
  return rows.filter((a) => a.kind !== 'refund').map((a) => {
    const back = r2(rows.filter((r) => r.of_id === a.id && !r.voided_at).reduce((s, r) => s + Number(r.amount), 0))
    const rest = a.voided_at ? 0 : l.get(a.id) ?? 0
    return { a, back, left: rest, used: a.voided_at ? 0 : r2(Number(a.amount) - back - rest) }
  })
}

/** The one customer whose name stands in the bank line, or null. */
export function customerOfLine(l: BankLine, customers: { id: string; name: string }[]): string | null {
  const m = matchLine(l, customers.map((c) => ({ id: c.id, side: 'in' as const, no: '', party: c.name, due: l.free, subtotal: 0 })))
  return m && m.why.includes('name') ? m.item.id : null
}
