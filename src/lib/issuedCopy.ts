import { supabase } from './supabaseClient'
import type { InvoiceSnapshot } from './pdf/invoiceSnapshot'

/**
 * The saved PDF of an issued RKS invoice or note (audit F136, SQL 3316). It is kept once, by the first person who can make tax invoices and opens it, and is what
 * everyone opens from then on. When it cannot be read, or SQL 3316 is not there, the PDF is built as before.
 */
const BUCKET = 'issued-invoices'
export interface IssuedCopy { path: string | null; snap: InvoiceSnapshot }

export async function issuedCopy(id: string): Promise<IssuedCopy | null> {
  const { data, error } = await supabase.from('issued_invoice_copies').select('path, snap').eq('invoice_id', id).maybeSingle()
  return error || !data ? null : (data as unknown as IssuedCopy)
}
export async function issuedFile(path: string): Promise<Blob | null> {
  const { data, error } = await supabase.storage.from(BUCKET).download(path)
  return error || !data || !data.size ? null : data
}

/** Keeps the PDF just built. Quiet on purpose: somebody without the right, or an old database, simply does not keep it. */
export async function keepIssued(id: string, tenantId: string | null, blob: Blob, snap: InvoiceSnapshot): Promise<void> {
  if (!tenantId) return
  try {
    const path = `${tenantId}/${id}/${Date.now()}.pdf`
    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'application/pdf', upsert: false })
    if (up.error) return
    await supabase.rpc('issued_invoice_keep', { p_invoice: id, p_path: path, p_snap: { ...snap, company: { ...snap.company, logoUrl: null } } })
  } catch { /* built and shown all the same */ }
}
