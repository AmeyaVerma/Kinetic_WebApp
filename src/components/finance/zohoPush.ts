import { supabase } from '../../lib/supabaseClient'

/** Sends one created Tax Invoice to Zoho Books through the same function as the Zoho sync page. Returns '' on success, or the reason it was refused (kept on the invoice by 0631). */
export async function pushInvoiceToZoho(id: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { invoice_id: id, action: 'push' } })
  let text = ''
  if (error) {
    text = error.message
    try { const b = await (error as unknown as { context?: Response }).context?.json(); if (b?.error) text = b.error } catch { /* keep */ }
    if (/not found|failed to send|404/i.test(text)) text = 'Zoho is not connected yet. Nothing was sent.'
  } else if ((data as { error?: string } | null)?.error) text = String((data as { error: string }).error)
  await supabase.rpc('zoho_note_failure', { p_id: id, p_error: text }) // clears the reason on success
  return text
}
