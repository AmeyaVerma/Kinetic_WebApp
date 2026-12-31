import type { ApDoc, ArDoc, Receipt } from '../../components/finance/section/staffFinanceCalc'
import { billDue, invoiceDue, noteTotal, SMALL } from './money.ts'

/** Fedrex rows in the shape of the RKS Finance screens. Plain arithmetic, no database: tests/cfs/finance-rows.test.mjs. */
export interface FxInv { id: string; invoice_no: string; invoice_date: string; partner_code: string | null; customer_name: string | null; subtotal: number; cgst: number; sgst: number; igst: number; gst_mode: string; total: number; paid_amount: number; status: string; job_order_id: string | null }
export interface FxNote { id: string; kind: 'credit' | 'debit'; note_no: string; note_date: string; invoice_id: string | null; bill_id: string | null; amount: number | null; gst: number | null; cgst: number | null; sgst: number | null; igst: number | null; total: number | null; status: string }
export interface FxBill { id: string; bill_no: string; bill_date: string; due_date: string | null; vendor_name: string | null; partner_code: string | null; subtotal: number | null; gst: number | null; total: number; paid_amount: number; net_payable: number | null; tds_amount: number | null; job_order_id: string | null; zoho_ref: string | null; status: string | null }
export interface FxReceipt { id: string; invoice_id: string; received_on: string; mode: string | null; reference: string | null; amount: number; tds_amount: number | null; bank_txn_id: string | null; advance_id: string | null }

const n = (v: unknown) => Number(v ?? 0) || 0
type Jobs = Map<string, string>
const base = (jo: string | null, jobs: Jobs) => ({ currency: 'INR', booking_ref: jo ? jobs.get(jo) ?? null : null, ff_shipment_id: jo })
/** An invoice has no due date at Fedrex: it is payable on its own date. */
const word = (due: number, paid: number, late: boolean) => (due < SMALL ? 'Paid' : late ? 'Overdue' : paid > 0 ? 'Part paid' : 'Open')

export function toArDoc(i: FxInv, credits: Map<string, number>, jobs: Jobs, today: string): ArDoc {
  const bal = invoiceDue({ ...i, total: n(i.total), paid_amount: n(i.paid_amount) }, credits), due = bal < SMALL ? 0 : bal
  return { ...base(i.job_order_id, jobs), src: 'erp', doc_id: i.id, number: i.invoice_no, doc_kind: 'Tax Invoice', party: i.customer_name ?? '', cfs: i.partner_code, doc_date: i.invoice_date, due_date: null,
    sub_total: n(i.subtotal), tax_total: n(i.cgst) + n(i.sgst) + n(i.igst), total: n(i.total), total_inr: n(i.total), received: n(i.paid_amount), tds: null, balance: due, balance_inr: due, status: word(due, n(i.paid_amount), i.invoice_date < today) }
}
/** An approved note on an invoice: a credit note takes away, a debit note adds, in the month of the note. Its own balance is in the invoice's. */
export function toNoteDoc(x: FxNote, i: FxInv, jobs: Jobs): ArDoc {
  const s = x.kind === 'credit' ? -1 : 1, t = s * noteTotal(x)
  return { ...base(i.job_order_id, jobs), src: 'erp', doc_id: i.id, number: x.note_no, doc_kind: x.kind === 'credit' ? 'Credit Note' : 'Debit Note', party: i.customer_name ?? '', cfs: i.partner_code, doc_date: x.note_date, due_date: null,
    sub_total: s * n(x.amount), tax_total: s * n(x.gst), total: t, total_inr: t, received: null, tds: null, balance: 0, balance_inr: 0, status: 'Approved' }
}
export function toApDoc(b: FxBill, jobs: Jobs, today: string): ApDoc {
  const bal = billDue({ ...b, total: n(b.total), paid_amount: n(b.paid_amount) }), due = bal < SMALL ? 0 : bal
  return { ...base(b.job_order_id, jobs), src: 'erp', doc_id: b.id, number: b.bill_no, reference: b.zoho_ref ?? '', vendor: b.vendor_name ?? '', cfs: b.partner_code, doc_date: b.bill_date, due_date: b.due_date,
    sub_total: n(b.subtotal), tax_total: n(b.gst), total: n(b.total), total_inr: n(b.total), tds: n(b.tds_amount), paid: n(b.paid_amount), balance: due, balance_inr: due, status: word(due, n(b.paid_amount), (b.due_date ?? b.bill_date) < today) }
}
const days = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000)
export const toReceiptRow = (r: FxReceipt, i: FxInv, jobs: Jobs): Receipt => ({
  ...base(i.job_order_id, jobs), id: r.id, invoice_id: i.id, received_on: r.received_on, invoice_no: i.invoice_no, party: i.customer_name ?? '', invoice_date: i.invoice_date, amount: n(r.amount), tds: n(r.tds_amount),
  mode: r.advance_id ? 'From an advance' : r.mode ?? '', reference: r.reference ?? '', days_to_collect: Math.max(0, days(i.invoice_date, r.received_on)), // paid on the proforma, before the tax invoice: 0 days
})

/** 15 days after the date or the last day of its month, whichever comes first: the day it is due in Zoho (the RKS rule of SQL 2100). */
export function zohoDeadline(day: string): string {
  const a = new Date(Date.parse(day + 'T00:00:00Z') + 15 * 86_400_000).toISOString().slice(0, 10)
  const b = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).toISOString().slice(0, 10)
  return a < b ? a : b
}

export interface GstMonth { month: string; cgst: number; sgst: number; igst: number; input: number; net: number }
/** GST by month: on tax invoices and approved notes in the month of the paper, less GST on approved bills. An old note without its split follows its invoice. */
export function gstByMonth(inv: FxInv[], notes: FxNote[], bills: FxBill[]): GstMonth[] {
  const m = new Map<string, GstMonth>(), of = new Map(inv.map((i) => [i.id, i]))
  const at = (d: string) => { const k = d.slice(0, 7); let x = m.get(k); if (!x) m.set(k, x = { month: k, cgst: 0, sgst: 0, igst: 0, input: 0, net: 0 }); return x }
  for (const i of inv) { const x = at(i.invoice_date); x.cgst += n(i.cgst); x.sgst += n(i.sgst); x.igst += n(i.igst) }
  for (const c of notes) {
    const i = of.get(c.invoice_id ?? ''); if (!i) continue
    const s = c.kind === 'credit' ? -1 : 1, x = at(c.note_date), old = !(c.cgst || c.sgst || c.igst), g = n(c.gst)
    x.cgst += s * (old ? (i.gst_mode === 'intra' ? g / 2 : 0) : n(c.cgst)); x.sgst += s * (old ? (i.gst_mode === 'intra' ? g / 2 : 0) : n(c.sgst)); x.igst += s * (old ? (i.gst_mode === 'inter' ? g : 0) : n(c.igst))
  }
  for (const b of bills) at(b.bill_date).input += n(b.gst)
  const r = (v: number) => Math.round(v * 100) / 100
  return [...m.values()].map((x) => ({ month: x.month, cgst: r(x.cgst), sgst: r(x.sgst), igst: r(x.igst), input: r(x.input), net: r(x.cgst + x.sgst + x.igst - x.input) })).sort((a, b) => b.month.localeCompare(a.month))
}

export interface JobMoney { id: string; no: string; customer: string; cfs: string | null; billed: number; bills: number; other: number; profit: number }
/** What each job order made between two days, finished or not: billed less approved credit notes, less bills and other billing. */
export function jobMoney(o: { inv: FxInv[]; notes: FxNote[]; bills: FxBill[]; other: { job_order_id: string; spent_on: string; amount: number }[]; jobs: { id: string; jo_no: string; customer_name: string | null; partner_code: string | null }[] }, from: string, to: string): { rows: JobMoney[]; loose: { billed: number; bills: number } } {
  const info = new Map(o.jobs.map((j) => [j.id, j])), m = new Map<string, JobMoney>(), loose = { billed: 0, bills: 0 }, inn = (d: string) => d >= from && d <= to, inv = new Map(o.inv.map((i) => [i.id, i]))
  const add = (jo: string | null, k: 'billed' | 'bills' | 'other', v: number) => {
    if (!jo) { loose[k === 'billed' ? 'billed' : 'bills'] += v; return }
    const j = info.get(jo), x = m.get(jo) ?? { id: jo, no: j?.jo_no ?? '', customer: j?.customer_name ?? '', cfs: j?.partner_code ?? null, billed: 0, bills: 0, other: 0, profit: 0 }
    x[k] += v; x.profit = x.billed - x.bills - x.other; m.set(jo, x)
  }
  for (const i of o.inv) if (inn(i.invoice_date)) add(i.job_order_id, 'billed', n(i.subtotal))
  for (const c of o.notes) { const i = inv.get(c.invoice_id ?? ''); if (i && inn(c.note_date)) add(i.job_order_id, 'billed', (c.kind === 'credit' ? -1 : 1) * n(c.amount)) }
  for (const b of o.bills) if (inn(b.bill_date)) add(b.job_order_id, 'bills', n(b.subtotal))
  for (const x of o.other) if (inn(x.spent_on)) add(x.job_order_id, 'other', n(x.amount))
  return { rows: [...m.values()].sort((a, b) => b.profit - a.profit), loose }
}
