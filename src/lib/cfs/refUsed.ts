import { supabase } from '../supabaseClient'
import { askText } from '../../components/ui/askText'
import { inr } from './core'

/** One transfer can pay more than one invoice, so the same UTR elsewhere is asked about, not refused. (Twice on one invoice or bill: the database refuses.) True = go on. */
export async function refAgainOk(side: 'in' | 'out', ref: string, mode: string): Promise<boolean> {
  const r = ref.trim(); if (!r || mode === 'Cash') return true
  const like = r.replace(/[%_\\]/g, '\\$&')
  const on: string[] = []; const add = (what: string, who: string | null | undefined, amount: number) => on.push(`${what} (${[who, `₹ ${inr(Number(amount))}`].filter(Boolean).join(', ')})`)
  if (side === 'in') {
    const [rec, adv] = await Promise.all([
      supabase.from('cfs_receipts').select('amount, invoice_id').ilike('reference', like).is('voided_at', null).is('advance_id', null).limit(4),
      supabase.from('cfs_advances').select('amount, adv_no, customer_name').ilike('reference', like).is('voided_at', null).neq('kind', 'refund').limit(4)])
    const rs = (rec.data as { amount: number; invoice_id: string }[] | null) ?? []
    const inv = rs.length ? ((await supabase.from('cfs_invoices').select('id, invoice_no, proforma_no, status, customer_name').in('id', rs.map((x) => x.invoice_id))).data as { id: string; invoice_no: string; proforma_no: string | null; status: string; customer_name: string }[] | null) ?? [] : []
    rs.forEach((x) => { const v = inv.find((y) => y.id === x.invoice_id); add(v ? (v.status === 'draft' ? v.proforma_no || v.invoice_no : v.invoice_no) : 'another invoice', v?.customer_name, x.amount) })
    ;((adv.data as { amount: number; adv_no: string; customer_name: string }[] | null) ?? []).forEach((x) => add(x.adv_no, x.customer_name, x.amount))
  } else {
    const ps = ((await supabase.from('cfs_bill_payments').select('amount, bill_id').ilike('reference', like).is('voided_at', null).limit(4)).data as { amount: number; bill_id: string }[] | null) ?? []
    const bills = ps.length ? ((await supabase.from('cfs_bills').select('id, bill_no, vendor_name').in('id', ps.map((x) => x.bill_id))).data as { id: string; bill_no: string; vendor_name: string }[] | null) ?? [] : []
    ps.forEach((x) => { const b = bills.find((y) => y.id === x.bill_id); add(b?.bill_no ?? 'another bill', b?.vendor_name, x.amount) })
  }
  if (!on.length) return true
  return (await askText(`${r} is already recorded on ${on.join(' and ')}. One transfer can pay more than one. Save it here too?`, { confirmOnly: true, okLabel: 'Yes, same transfer' })) !== null
}
