import { supabase } from '../../../lib/supabaseClient'
import type { Feed } from './financeApi'
import type { ApDoc, ArDoc, Receipt } from './staffFinanceCalc'

/**
 * RKS staff Finance reads (SQL 1960). Every list comes from a server function that checks the person's Finance box and leaves out
 * sell rates, rebates, costing, GP and margins; the booking behind a Zoho document is filled in only for those who may see Zoho by
 * booking. Admin reads the same lists (and gets totals on screen).
 */
type Rec = Record<string, unknown>
const num = (v: unknown) => (v == null || v === '' ? 0 : Number(v))
const numOrNull = (v: unknown) => (v == null || v === '' ? null : Number(v))
const str = (v: unknown) => (v == null ? '' : String(v))
const strOrNull = (v: unknown) => (v == null || v === '' ? null : String(v))

function fail<T>(e: { message?: string; code?: string } | null): Feed<T> {
  const m = e?.message ?? 'The figures could not be read.'
  if (e?.code === 'PGRST202' || /could not find the function/i.test(m)) return { state: 'waiting', on: 'engine', what: 'The staff Finance lists (SQL 1960)' }
  return { state: 'error', message: m }
}

async function rows(fn: string, args: Rec): Promise<{ data: Rec[] | null; error: { message?: string; code?: string } | null }> {
  const out: Rec[] = []
  for (let i = 0; i < 20; i++) {
    const { data, error } = await supabase.rpc(fn, args).range(i * 1000, i * 1000 + 999)
    if (error) return { data: null, error }
    const page = (data as Rec[] | null) ?? []
    out.push(...page)
    if (page.length < 1000) break
  }
  return { data: out, error: null }
}
const ok = <T,>(data: T): Feed<T> => ({ state: 'ready', data, source: 'erp', asOf: new Date().toISOString() })

const toAr = (r: Rec): ArDoc => ({
  src: r.src === 'zoho' ? 'zoho' : 'erp', doc_id: str(r.doc_id), number: str(r.number), doc_kind: str(r.doc_kind), party: str(r.party),
  doc_date: strOrNull(r.doc_date), due_date: strOrNull(r.due_date), currency: str(r.currency) || 'INR', sub_total: numOrNull(r.sub_total), tax_total: numOrNull(r.tax_total),
  total: num(r.total), total_inr: num(r.total_inr), received: numOrNull(r.received), tds: numOrNull(r.tds), balance: num(r.balance), balance_inr: num(r.balance_inr),
  status: str(r.status), booking_ref: strOrNull(r.booking_ref), ff_shipment_id: strOrNull(r.ff_shipment_id),
})
const toAp = (r: Rec): ApDoc => ({
  doc_id: str(r.doc_id), number: str(r.number), reference: str(r.reference), vendor: str(r.vendor), doc_date: strOrNull(r.doc_date), due_date: strOrNull(r.due_date),
  currency: str(r.currency) || 'INR', sub_total: numOrNull(r.sub_total), tax_total: numOrNull(r.tax_total), total: num(r.total), total_inr: num(r.total_inr),
  balance: num(r.balance), balance_inr: num(r.balance_inr), status: str(r.status), booking_ref: strOrNull(r.booking_ref), ff_shipment_id: strOrNull(r.ff_shipment_id),
})
const toReceipt = (r: Rec): Receipt => ({
  id: str(r.id), received_on: str(r.received_on), invoice_no: str(r.invoice_no), party: str(r.party), invoice_date: strOrNull(r.invoice_date), currency: str(r.currency) || 'INR',
  amount: num(r.amount), tds: num(r.tds), mode: str(r.mode), reference: str(r.reference), booking_ref: strOrNull(r.booking_ref), ff_shipment_id: strOrNull(r.ff_shipment_id),
  days_to_collect: numOrNull(r.days_to_collect),
})

/** 'period' = sales register for the dates; 'open' = everything customers still owe (dates ignored). */
export async function staffAr(mode: 'period' | 'open', from: string, to: string): Promise<Feed<ArDoc[]>> {
  const r = await rows('fin_staff_ar', { p_mode: mode, p_from: from, p_to: to })
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toAr))
}
/** 'period' = purchase register (Zoho bills) for the dates; 'open' = what is owed to vendors. */
export async function staffAp(mode: 'period' | 'open', from: string, to: string): Promise<Feed<ApDoc[]>> {
  const r = await rows('fin_staff_ap', { p_mode: mode, p_from: from, p_to: to })
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toAp))
}
export async function staffReceipts(from: string, to: string): Promise<Feed<Receipt[]>> {
  const r = await rows('fin_staff_receipts', { p_from: from, p_to: to })
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toReceipt))
}

/** Open everything since this day for the 'open' lists (the server ignores the dates there). */
export const ALL_FROM = '2000-01-01'
export const ALL_TO = '2100-12-31'
