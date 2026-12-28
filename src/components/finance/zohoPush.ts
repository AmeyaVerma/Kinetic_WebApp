import { supabase } from '../../lib/supabaseClient'

/**
 * One send to Zoho. When a charge has no Zoho item in the ERP's copy of Zoho's list, the list is read again from Zoho (it may have been added there just
 * now, SQL 3230) and the invoice is sent once more. The refusal comes before anything reaches Zoho, so this can never make two invoices.
 *
 * SQL 3303 (F58): Zoho may already hold this invoice, made there by hand. It is then linked, not created again; if Zoho's copy differs, that is the answer.
 */
export async function invokeZohoPush(id: string): Promise<{ data: { message?: string; queued?: boolean } | null; error: Error | null }> {
  const had = await supabase.rpc('zoho_link_existing', { p_id: id })
  if (had.data) return { data: had.data as { message?: string }, error: null }
  if (had.error && had.error.code !== 'PGRST202') return { data: null, error: new Error(had.error.message) } // PGRST202: 3303 is not on this database
  const push = () => supabase.functions.invoke('zoho-invoice', { body: { invoice_id: id, action: 'push' } })
  const first = await push()
  if (!first.error) return first
  let why = ''
  try { why = String((await (first.error as unknown as { context?: Response }).context?.clone().json())?.error ?? '') } catch { /* no reason given */ }
  if (!/have no Zoho item yet/.test(why)) return first
  const { error } = await supabase.functions.invoke('zoho-items', { body: {} })
  return error ? first : push()
}

/** kr/022: the pushes that wait because Zoho does not answer (SQL 4007), and since when. They go by themselves when Zoho is back. */
export async function readZohoQueue(tenant: string | null | undefined): Promise<{ waiting: Set<string>; since: string | null }> {
  let q = supabase.from('zoho_push_queue').select('ref_id')
  let h = supabase.from('zoho_health').select('down_since').not('down_since', 'is', null)
  if (tenant) { q = q.eq('tenant_id', tenant); h = h.eq('tenant_id', tenant) }
  const [a, b] = await Promise.all([q, h.limit(1)])
  return { waiting: new Set(((a.data as { ref_id: string }[] | null) ?? []).map((x) => x.ref_id)), since: (b.data as { down_since: string }[] | null)?.[0]?.down_since ?? null }
}

/** Sends one created Tax Invoice to Zoho Books through the same function as the Zoho sync page. Returns '' on success, or the reason it was not sent: refused (kept on the invoice by 0631), or waiting for Zoho (kr/022). */
export async function pushInvoiceToZoho(id: string): Promise<string> {
  const { data, error } = await invokeZohoPush(id)
  let text = ''
  if (error) {
    text = error.message
    try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
    if (/not found|failed to send|404/i.test(text)) text = 'Zoho is not connected yet. Nothing was sent.'
  } else if ((data as { error?: string } | null)?.error) text = String((data as { error: string }).error)
  await supabase.rpc('zoho_note_failure', { p_id: id, p_error: text }) // clears the reason on success
  return text || (data?.queued ? String(data.message ?? '') : '')
}
