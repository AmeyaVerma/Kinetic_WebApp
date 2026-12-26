import { supabase } from './supabaseClient'

/**
 * The customer's PDF of an ERP invoice on the RKS portal (SQL 3471). The ERP builds invoice PDFs in the staff browser, so the copy is saved from there:
 * on "Send to customer", after the Tax Invoice is made, and whenever staff open the booking's Invoicing tab and the saved copy no longer matches the invoice.
 * Returns the ids still without a copy. Before SQL 3471 there is nothing to save, so it returns none.
 */
export async function keepPortalPdfs(ids: string[]): Promise<string[]> {
  if (!ids.length) return []
  const { data, error } = await supabase.rpc('rks_portal_pdf_wanted', { p_ids: ids })
  if (error) return []
  const wanted = (data as { invoice_id: string; path: string }[] | null) ?? []
  if (!wanted.length) return []
  const { buildInvoicePdf } = await import('../components/invoicing/InvoicePdfButton')
  const failed: string[] = []
  for (const w of wanted) {
    try {
      const { blob } = await buildInvoicePdf(w.invoice_id)
      const up = await supabase.storage.from('booking-documents').upload(w.path, blob, { contentType: 'application/pdf', upsert: false })
      // "already exists": saved a moment ago, only the note on the invoice is missing
      if (up.error && !/exists|duplicate/i.test(up.error.message)) throw up.error
      const { data: kept, error: e } = await supabase.rpc('rks_portal_pdf_keep', { p_invoice: w.invoice_id, p_path: w.path })
      if (e || !kept) failed.push(w.invoice_id)
    } catch { failed.push(w.invoice_id) }
  }
  return failed
}
