import { supabase } from './supabaseClient'

/** SQL 3675 (Kinetic NVOCC): files moved to another document, taken off with a reason, and put back. The database holds the rule; neverMovedNv is the same rule, so that no button stands where it would refuse. */
export const NV_PLACES = ['Master BL', 'BL', 'SI', 'VGM', 'CLP', 'Shipping Bill', 'SOB', 'Offloading Letter', 'DO', 'CAN', 'Commercial Invoice + Packing List', 'Certificate of Origin', 'MSDS', 'Non-Haz Declaration'] as const
export interface NvRemoved { id: string; doc_type: string; storage_path: string | null; uploaded_by: string | null; removed_at: string; removed_by: string | null; reason: string | null }

/** An issued House BL, CRO or DO, surrender proof and invoice papers stay where they are, for everyone. */
export function neverMovedNv(type: string, path: string | null): boolean {
  if (/^(BL|HBL|HOUSE_BL)$/i.test(type)) return !/(^|[^a-z])(draft|dft)([^a-z]|$)/i.test(path ?? '')
  return /^(CRO|DO|DELIVERY_ORDER)$/i.test(type) || /surrender|OBL scan|release copy|TDS|payment/i.test(type) || (/invoice/i.test(type) && !/commercial/i.test(type))
}
/** The name it was uploaded with: the stored path keeps it after the time. */
export const nvFileName = (path: string) => (path.split('/').pop() ?? '').replace(/^\d{10,}_/, '')

export async function nvRemoved(bookingId: string): Promise<NvRemoved[]> {
  const { data } = await supabase.rpc('nv_docs_removed', { p_booking: bookingId })
  return (data as NvRemoved[] | null) ?? []
}
export const nvFileRemove = async (id: string, reason: string) => (await supabase.rpc('nv_doc_remove', { p_id: id, p_reason: reason })).error?.message ?? null
export const nvFileRestore = async (id: string) => (await supabase.rpc('nv_doc_restore', { p_id: id })).error?.message ?? null
export const nvFileMove = async (id: string, to: string) => (await supabase.rpc('nv_doc_move', { p_id: id, p_type: to, p_reason: null })).error?.message ?? null
