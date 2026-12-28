import { supabase } from './supabaseClient'
import { fmtDate } from './dates'
import { money } from './invoiceCalc'

/**
 * kr/062: the payments that already carry a reference (UTR, cheque number). One transfer may rightly pay several invoices, so this is only said beside the box,
 * never a stop. The database stops one thing only: the same payment sent twice within minutes (SQL 4028).
 */
export interface SameRef { count: number; rows: { invoiceId: string; no: string; party: string; amount: number; on: string }[] }

export async function loadSameRef(ref: string): Promise<SameRef | null> {
  // case does not matter, as in the database; the wildcards of a search are taken as they are typed
  const q = supabase.from('invoice_receipts').select('invoice_id, amount, received_on, invoices(erp_ref, invoice_no, party_name)', { count: 'exact' }).is('voided_at', null)
  const { data, count, error } = await (/[*%_\\]/.test(ref) ? q.eq('reference', ref) : q.ilike('reference', ref)).order('created_at', { ascending: false }).limit(3)
  if (error) return null
  type Row = { invoice_id: string; amount: number; received_on: string; invoices: { erp_ref: string | null; invoice_no: string | null; party_name: string | null } | null }
  return { count: count ?? 0, rows: ((data ?? []) as unknown as Row[]).map((r) => ({ invoiceId: r.invoice_id, no: r.invoices?.erp_ref ?? r.invoices?.invoice_no ?? 'another invoice', party: r.invoices?.party_name ?? '', amount: Number(r.amount), on: r.received_on })) }
}

/** "Also on PF2627-0012 (TEST PARTY, 4,000.00, 21/12/2026). Fine if one transfer paid both." The customer is named only when it is another one. */
export function sameRefWords(s: SameRef, here: { invoiceId: string; party: string }): string {
  const norm = (v: string) => v.trim().toLowerCase()
  const own = s.rows.filter((r) => r.invoiceId === here.invoiceId), rest = s.rows.filter((r) => r.invoiceId !== here.invoiceId)
  const one = (r: SameRef['rows'][number]) => `${r.no} (${[norm(r.party) !== norm(here.party) && r.party, money(r.amount), fmtDate(r.on)].filter(Boolean).join(', ')})`
  const more = s.count - s.rows.length
  const out: string[] = []
  if (own.length) out.push(`This reference is on this invoice already (${own.map((r) => `${money(r.amount)}, ${fmtDate(r.on)}`).join('; ')}). Check that it is not the same payment.`)
  if (rest.length) out.push(`Also on ${rest.map(one).join(', ')}${more > 0 ? ` and ${more} more` : ''}. Fine if one transfer paid ${s.count > 1 ? 'them all' : 'both'}.`)
  return out.join(' ')
}

/** A bank transfer's UTR has 12 to 22 letters and digits; under 10 something is most likely missing. */
export const refLooksShort = (ref: string): boolean => { const n = ref.replace(/[^A-Za-z0-9]/g, '').length; return n > 0 && n < 10 }
