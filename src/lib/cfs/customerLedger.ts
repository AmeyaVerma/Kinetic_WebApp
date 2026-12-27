import { billedNet, creditByInvoice, invoiceDue, noteTotal, overpaid, type DueNote } from './money.ts'
import type { LedgerEntry } from '../partyLedger.ts'

/** A Fedrex customer's ledger, the RKS way (lib/partyLedger): debit = the customer owes more, credit = the customer paid. Pure maths, no database. */
export interface LInv { id: string; invoice_no: string; proforma_no?: string | null; invoice_date: string; status: string; total: number; paid_amount: number; deleted_at?: string | null }
export interface LNote extends DueNote { note_no: string; note_date: string }
export interface LRc { invoice_id: string; received_on: string; mode: string; reference: string | null; amount: number; tds_amount: number; advance_id?: string | null; voided_at: string | null }
export interface LAdv { id: string; adv_no: string; kind: 'advance' | 'deposit' | 'refund'; of_id: string | null; received_on: string; mode: string; reference: string; amount: number; voided_at: string | null }
export type FxEntry = LedgerEntry & { /** what the line is called on screen */ label: string; /** invoice it opens */ inv?: string }

const r2 = (n: number) => Math.round(n * 100) / 100
const sum = <T,>(a: T[], f: (x: T) => number) => r2(a.reduce((s, x) => s + f(x), 0))

/**
 * The lines, and what the balance is made of. An advance is a credit on the day the money came in; an invoice paid from it later adds no second credit.
 * A proforma is no debt yet, so money paid on it stands as credit until the tax invoice is issued. Money on a cancelled invoice is still the customer's.
 */
export function customerLedger(invs: LInv[], notes: LNote[], receipts: LRc[], advances: LAdv[]) {
  const on = new Map(invs.map((i) => [i.id, i])); const off = (i: LInv) => i.status === 'cancelled' || !!i.deleted_at
  const issued = invs.filter((i) => i.status === 'issued' && !off(i)); const isIssued = new Set(issued.map((i) => i.id))
  const live = receipts.filter((r) => !r.voided_at && on.has(r.invoice_id)); const adv = advances.filter((a) => !a.voided_at)
  const okNotes = notes.filter((n) => n.status === 'approved' && n.invoice_id && isIssued.has(n.invoice_id)); const credits = creditByInvoice(okNotes)
  const noOf = (i: LInv) => (i.status === 'draft' ? i.proforma_no || i.invoice_no : i.invoice_no)
  const e: FxEntry[] = []
  for (const i of issued) e.push({ date: i.invoice_date, kind: 'Sales invoice', label: 'Tax invoice', ref: i.invoice_no, debit: Number(i.total), credit: 0, inv: i.id })
  for (const n of okNotes) { const t = noteTotal(n); const cn = n.kind === 'credit'; e.push({ date: n.note_date, kind: cn ? 'Credit note' : 'Debit note', label: cn ? 'Credit note' : 'Debit note', ref: n.note_no, note: `on ${on.get(n.invoice_id!)!.invoice_no}`, debit: cn ? 0 : t, credit: cn ? t : 0, inv: n.invoice_id! }) }
  for (const r of live) {
    const i = on.get(r.invoice_id)!; const gone = off(i); const what = gone ? `${noOf(i)}, cancelled` : i.status === 'draft' ? `proforma ${noOf(i)}` : noOf(i)
    if (!r.advance_id) e.push({ date: r.received_on, kind: 'Receipt', label: 'Payment', ref: r.reference || r.mode, note: `${r.mode}, for ${what}`, debit: 0, credit: Number(r.amount), inv: i.id })
    if (Number(r.tds_amount) > 0 && !gone) e.push({ date: r.received_on, kind: 'Receipt', label: 'TDS deducted', ref: noOf(i), note: `TDS on ${what}`, debit: 0, credit: Number(r.tds_amount), inv: i.id })
  }
  for (const a of adv) {
    if (a.kind === 'refund') e.push({ date: a.received_on, kind: 'Payment made', label: 'Given back', ref: a.adv_no, note: `${a.mode} ${a.reference}`, debit: Number(a.amount), credit: 0 })
    else e.push({ date: a.received_on, kind: 'Advance received', label: a.kind === 'deposit' ? 'Deposit' : 'Advance', ref: a.adv_no, note: `${a.mode} ${a.reference}`, debit: 0, credit: Number(a.amount) })
  }
  const held = r2(sum(adv, (a) => (a.kind === 'refund' ? -1 : 1) * Number(a.amount)) - sum(live.filter((r) => r.advance_id && on.get(r.invoice_id)!.status !== 'cancelled'), (r) => Number(r.amount)))
  const owes = sum(issued, (i) => invoiceDue(i, credits))
  const proforma = sum(live.filter((r) => { const i = on.get(r.invoice_id)!; return i.status === 'draft' && !off(i) }), (r) => Number(r.amount) + Number(r.tds_amount))
  const extra = r2(sum(issued, (i) => (billedNet(i, credits) < 0 ? Number(i.paid_amount) - billedNet(i, credits) : overpaid(i, credits))) + sum(live.filter((r) => !r.advance_id && off(on.get(r.invoice_id)!)), (r) => Number(r.amount)))
  return { entries: e, owes, held, proforma, extra, net: r2(owes - held - proforma - extra) }
}
