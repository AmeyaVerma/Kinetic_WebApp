import { supabase } from '../../../lib/supabaseClient'
import type { Feed } from './financeApi'
import { isGroupCompany, type ApDoc, type ArDoc, type Receipt } from './staffFinanceCalc'
import { useAuthStore } from '../../../store/useAuthStore'
import { companyKindOf } from '../../../lib/companyKind'
import { isFx } from './fxFinance'
import { fxAp, fxAr, fxReceipts } from '../../../lib/cfs/financeFeed'

/**
 * RKS staff Finance reads (SQL 1980). Every list comes from a server function that checks the person's Finance box and leaves out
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
  if (e?.code === 'PGRST202' || /could not find the function/i.test(m)) return { state: 'waiting', on: 'engine', what: 'The staff Finance lists (SQL 1980)' }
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
  src: /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(str(r.doc_id)) ? 'erp' : 'zoho', // SQL 4027: an invoice entered here has our own id, a Zoho bill a number
  doc_id: str(r.doc_id), number: str(r.number), reference: str(r.reference), vendor: str(r.vendor), doc_date: strOrNull(r.doc_date), due_date: strOrNull(r.due_date),
  currency: str(r.currency) || 'INR', sub_total: numOrNull(r.sub_total), tax_total: numOrNull(r.tax_total), total: num(r.total), total_inr: num(r.total_inr),
  balance: num(r.balance), balance_inr: num(r.balance_inr), status: str(r.status), booking_ref: strOrNull(r.booking_ref), ff_shipment_id: strOrNull(r.ff_shipment_id),
})
const toReceipt = (r: Rec): Receipt => ({
  id: str(r.id), received_on: str(r.received_on), invoice_no: str(r.invoice_no), party: str(r.party), invoice_date: strOrNull(r.invoice_date), currency: str(r.currency) || 'INR',
  amount: num(r.amount), tds: num(r.tds), mode: str(r.mode), reference: str(r.reference), booking_ref: strOrNull(r.booking_ref), ff_shipment_id: strOrNull(r.ff_shipment_id),
  days_to_collect: numOrNull(r.days_to_collect),
})

/** Fedrex: the same lists from its own tables, read under its own ticks. */
const fxFeed = async <T,>(run: Promise<T>): Promise<Feed<T>> => { try { return ok(await run) } catch (e) { return fail(e as { message?: string }) } }

/** 'period' = sales register for the dates; 'open' = everything customers still owe (dates ignored). */
export async function staffAr(mode: 'period' | 'open', from: string, to: string): Promise<Feed<ArDoc[]>> {
  if (isFx()) return fxFeed(fxAr(mode, from, to))
  const r = await rows('fin_staff_ar', { p_mode: mode, p_from: from, p_to: to })
  // F62: at RKS (and Kinetic, SQL 3581) what Kinetic and Fedrex owe is never part of what customers owe; Receivables names it apart (staffArWithGroup)
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toAr).filter((x) => mode === 'period' || !twoCompanies() || !isGroupCompany(x.party)))
}
const twoCompanies = () => { const s = useAuthStore.getState(); return companyKindOf(s.companies.find((c) => c.id === s.activeCompanyId)?.name) !== 'fedrex' }
/** Everything still owed, the group companies too. */
export async function staffArWithGroup(): Promise<Feed<ArDoc[]>> {
  if (isFx()) return fxFeed(fxAr('open', ALL_FROM, ALL_TO))
  const r = await rows('fin_staff_ar', { p_mode: 'open', p_from: ALL_FROM, p_to: ALL_TO })
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toAr))
}
/** 'period' = purchase register (Zoho bills) for the dates; 'open' = what is owed to vendors. */
export async function staffAp(mode: 'period' | 'open', from: string, to: string): Promise<Feed<ApDoc[]>> {
  if (isFx()) return fxFeed(fxAp(mode, from, to))
  const r = await rows('fin_staff_ap', { p_mode: mode, p_from: from, p_to: to })
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toAp))
}
export async function staffReceipts(from: string, to: string): Promise<Feed<Receipt[]>> {
  if (isFx()) return fxFeed(fxReceipts(from, to))
  const r = await rows('fin_staff_receipts', { p_from: from, p_to: to })
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toReceipt))
}

/** Open everything since this day for the 'open' lists (the server ignores the dates there). */
export const ALL_FROM = '2000-01-01'
export const ALL_TO = '2100-12-31'

/** One invoice or booking that is not in Zoho on time (SQL 2100). A purchase row is a booking that has a Tax Invoice but no Zoho bill. */
export interface ZohoLate {
  side: 'invoice' | 'purchase'
  doc_id: string
  number: string
  doc_kind: string
  party: string
  doc_date: string | null
  deadline: string | null
  days_late: number
  state: 'late' | 'due'
  booking_ref: string | null
  ff_shipment_id: string | null
  currency: string | null
  total: number | null
  total_inr: number | null
  note: string
}
const toLate = (r: Rec): ZohoLate => ({
  side: r.side === 'purchase' ? 'purchase' : 'invoice', doc_id: str(r.doc_id), number: str(r.number), doc_kind: str(r.doc_kind), party: str(r.party),
  doc_date: strOrNull(r.doc_date), deadline: strOrNull(r.deadline), days_late: num(r.days_late), state: r.state === 'late' ? 'late' : 'due',
  booking_ref: strOrNull(r.booking_ref), ff_shipment_id: strOrNull(r.ff_shipment_id), currency: strOrNull(r.currency), total: numOrNull(r.total),
  total_inr: numOrNull(r.total_inr), note: str(r.note),
})
/** One invoice Paid here with money still open in Zoho (SQL 3304, F138). */
export interface ZohoOpen { invoice_id: string; number: string; party: string; invoice_date: string | null; total: number; currency: string; paid_on: string | null; payment_ref: string; zoho_status: string; zoho_open: number; zoho_open_inr: number; booking_ref: string | null }
/** Largest first, from one rupee up. Null when this person may not see Zoho, or the SQL is not there yet. */
export async function zohoOpenButPaid(): Promise<ZohoOpen[] | null> {
  const r = await rows('zoho_open_but_paid', {})
  if (r.error) return null
  return (r.data ?? []).map((x) => ({ invoice_id: str(x.invoice_id), number: str(x.number), party: str(x.party), invoice_date: strOrNull(x.invoice_date), total: num(x.total), currency: str(x.currency) || 'INR', paid_on: strOrNull(x.paid_on),
    payment_ref: str(x.payment_ref), zoho_status: str(x.zoho_status), zoho_open: num(x.zoho_open), zoho_open_inr: num(x.zoho_open_inr), booking_ref: strOrNull(x.booking_ref) }))
}
/** Invoices not in Zoho, and billed bookings with no Zoho bill, with their deadline (15 days or the month's end, whichever first). */
export async function zohoLate(): Promise<Feed<ZohoLate[]>> {
  const r = await rows('fin_zoho_late', {})
  if (r.error && (r.error.code === 'PGRST202' || /could not find the function/i.test(r.error.message ?? ''))) return { state: 'waiting', on: 'engine', what: 'The "not in Zoho" list (SQL 2100)' }
  return r.error ? fail(r.error) : ok((r.data ?? []).map(toLate))
}
