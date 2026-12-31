import { supabase } from '../supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import type { ApDoc, ArDoc, Receipt } from '../../components/finance/section/staffFinanceCalc'
import { useCfsUi } from './core'
import { creditByInvoice, billCounts, SMALL, type DueNote } from './money'
import { toApDoc, toArDoc, toNoteDoc, toReceiptRow, type FxBill, type FxInv, type FxNote, type FxReceipt } from './financeRows'

/**
 * Fedrex 025: what the RKS Finance screens read, from Fedrex's own invoices, notes, bills and receipts (row level security gives each person what their ticks allow).
 * The CFS chosen at the top counts here too. The rules of what is owed are the ones of lib/cfs/money.ts, as on every other Fedrex page.
 */
/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
async function all<T>(table: string, cols: string, more: (q: any) => any = (q) => q): Promise<T[]> {
  const tenant = useAuthStore.getState().activeCompanyId, out: T[] = []
  for (let i = 0; i < 40; i++) {
    const { data, error } = await more(supabase.from(table).select(cols).eq('tenant_id', tenant)).order('id').range(i * 1000, i * 1000 + 999)
    if (error) throw new Error(error.message)
    out.push(...((data as T[] | null) ?? []))
    if ((data?.length ?? 0) < 1000) break
  }
  return out
}
const keep = (code: string | null) => { const c = useCfsUi.getState().cfs; return c === 'all' || !code || code === c }
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

export const fxInvoices = () => all<FxInv>('cfs_invoices', 'id, invoice_no, invoice_date, partner_code, customer_name, subtotal, cgst, sgst, igst, gst_mode, total, paid_amount, status, job_order_id', (q) => q.eq('status', 'issued').is('deleted_at', null)).then((r) => r.filter((x) => keep(x.partner_code)))
export const fxNotes = () => all<FxNote>('cfs_notes', 'id, kind, note_no, note_date, invoice_id, bill_id, amount, gst, cgst, sgst, igst, total, status', (q) => q.eq('status', 'approved').not('invoice_id', 'is', null))
export const fxBills = () => all<FxBill>('cfs_bills', 'id, bill_no, bill_date, due_date, vendor_name, partner_code, subtotal, gst, total, paid_amount, net_payable, tds_amount, job_order_id, zoho_ref, status').then((r) => r.filter((x) => keep(x.partner_code)))
const jobs = async () => new Map((await all<{ id: string; jo_no: string }>('cfs_job_orders', 'id, jo_no')).map((j) => [j.id, j.jo_no]))

export async function fxAr(mode: 'period' | 'open', from: string, to: string): Promise<ArDoc[]> {
  const [inv, notes, jo] = await Promise.all([fxInvoices(), fxNotes(), jobs()]), credits = creditByInvoice(notes as DueNote[]), t = today()
  const rows = inv.map((i) => toArDoc(i, credits, jo, t))
  if (mode === 'open') return rows.filter((r) => r.balance >= SMALL)
  const of = new Map(inv.map((i) => [i.id, i]))
  return [...rows, ...notes.flatMap((n) => { const i = of.get(n.invoice_id ?? ''); return i ? [toNoteDoc(n, i, jo)] : [] })].filter((r) => !!r.doc_date && r.doc_date >= from && r.doc_date <= to)
}
export async function fxAp(mode: 'period' | 'open', from: string, to: string): Promise<ApDoc[]> {
  const [bills, jo] = await Promise.all([fxBills(), jobs()]), t = today()
  const rows = bills.filter(billCounts).map((b) => toApDoc(b, jo, t))
  return mode === 'open' ? rows.filter((r) => r.balance >= SMALL) : rows.filter((r) => !!r.doc_date && r.doc_date >= from && r.doc_date <= to)
}
export async function fxReceipts(from: string, to: string): Promise<Receipt[]> {
  const [rc, inv, jo] = await Promise.all([
    all<FxReceipt>('cfs_receipts', 'id, invoice_id, received_on, mode, reference, amount, tds_amount, bank_txn_id, advance_id', (q) => q.is('voided_at', null).gte('received_on', from).lte('received_on', to)),
    all<FxInv>('cfs_invoices', 'id, invoice_no, invoice_date, partner_code, customer_name, status, job_order_id', (q) => q.neq('status', 'cancelled').is('deleted_at', null)), jobs()])
  const of = new Map(inv.filter((i) => keep(i.partner_code)).map((i) => [i.id, i]))
  return rc.flatMap((r) => { const i = of.get(r.invoice_id); return i ? [toReceiptRow(r, i, jo)] : [] })
}
