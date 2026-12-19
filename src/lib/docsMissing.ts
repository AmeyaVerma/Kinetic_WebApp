import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/**
 * Change 10 of 11 (19 Dec 2026, SQL 1530): "Docs missing" before the tax invoice. One reader for every screen, so the proforma list,
 * the booking's Invoicing tab and the invoice editor say the same thing as the database that refuses the Tax Invoice.
 * missing = papers on the company's list (Settings > Documents) + the bill-to party's KYC gap when the KYC block holds it + the TDS letter
 * when the customer cut TDS. kycNote = a KYC gap that does not hold the tax invoice (KYC block switched off, or an Admin's 30 days).
 */
export interface DocsMissing { missing: string[]; docs: string[]; kyc: string | null; kycNote: string | null; tds: boolean; bookingType: string | null }

type Raw = { missing?: string[]; docs?: string[]; kyc?: string | null; kyc_note?: string | null; tds?: boolean; booking_type?: string | null } | null

const listeners = new Set<() => void>()
/** Call after a document upload, a receipt, a TDS letter or a KYC change so every open check reads again. */
export function docsMissingChanged() { listeners.forEach((f) => f()) }

export { docsMissingTarget, docsTabHref, type DocsMissingTarget } from './docsMissingTarget'

/**
 * The check for one booking (and the invoice's bill-to party). null while loading, or when it does not apply. The third argument is a
 * Kinetic NVOCC booking's id (only passed at Kinetic, and only when there is no freight job); before SQL 1750 is applied its reader is
 * not there, so this stays null and nothing shows.
 */
export function useDocsMissing(ffId: string | null | undefined, partyId?: string | null, klBookingId?: string | null) {
  const [state, setState] = useState<DocsMissing | null>(null)
  const load = useCallback(async () => {
    if (!ffId && !klBookingId) { setState(null); return }
    const { data, error } = ffId
      ? await supabase.rpc('ff_docs_missing', { p_ff: ffId, p_party: partyId ?? null })
      : await supabase.rpc('kl_docs_missing', { p_booking: klBookingId, p_party: partyId ?? null })
    const r = (error ? null : data) as Raw
    setState(r ? { missing: r.missing ?? [], docs: r.docs ?? [], kyc: r.kyc ?? null, kycNote: r.kyc_note ?? null, tds: !!r.tds, bookingType: r.booking_type ?? null } : null)
  }, [ffId, partyId, klBookingId])
  useEffect(() => { void load() }, [load])
  useEffect(() => { const f = () => void load(); listeners.add(f); return () => { listeners.delete(f) } }, [load])
  return { state, reload: load }
}

export interface DocsMissingRow { missing: string[]; kycNote: string | null }
/** For a list of invoices: the check on each open sales proforma raised on an RKS booking, and (SQL 1750) on a Kinetic NVOCC booking.
 * Other rows are not in the map; before 1750 is applied NVOCC proformas are not in it either. */
export async function docsMissingFor(invoiceIds: string[]): Promise<Map<string, DocsMissingRow>> {
  const out = new Map<string, DocsMissingRow>()
  if (!invoiceIds.length) return out
  for (let i = 0; i < invoiceIds.length; i += 200) {
    const { data } = await supabase.rpc('invoice_docs_missing_many', { p_ids: invoiceIds.slice(i, i + 200) })
    for (const r of (data as { invoice_id: string; missing: string[] | null; kyc_note: string | null }[]) ?? []) out.set(r.invoice_id, { missing: r.missing ?? [], kycNote: r.kyc_note })
  }
  return out
}

/** "Missing: MBL, HBL, IGM no." — the words the grey Create Tax Invoice button and the list show. */
export const missingText = (m: string[]) => `Missing: ${m.join(', ')}`
