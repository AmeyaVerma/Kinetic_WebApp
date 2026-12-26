import { supabase } from './supabaseClient'

/** Issued credit notes against these invoices, added up per invoice: what the customer no longer owes (used with balanceOf on RKS; SQL 3351 does the same in the database). */
export async function creditsAgainst(ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!ids.length) return out
  const { data } = await supabase.from('invoices').select('against_invoice_id, grand_total, total_inr, status').in('against_invoice_id', ids).eq('doc_kind', 'Credit Note').not('locked_at', 'is', null).is('deleted_at', null)
  for (const n of (data as { against_invoice_id: string; grand_total: number | null; total_inr: number | null; status: string | null }[] | null) ?? []) {
    if (n.status === 'Cancelled' || n.status === 'Void') continue
    out.set(n.against_invoice_id, (out.get(n.against_invoice_id) ?? 0) + Number(n.grand_total ?? n.total_inr ?? 0))
  }
  return out
}
