import { supabase } from './supabaseClient'

/** SQL 4074: the USD 250 for correcting a House BL the customer had confirmed (siddharth, 30 Dec). The same words count as in the database. */
export const BL_FEE_USD = 250
export const isBlFeeLine = (name: string | null | undefined): boolean => /amendment/i.test(name ?? '') && !/\b(m\.?bl|master|shipping bill|sb|igm|be)\b/i.test(name ?? '')

/** What is still on no other invoice of the booking, in USD. 0: nothing to say. */
export async function blFeeLeft(bookingId: string, invoiceId: string | null): Promise<number> {
  const { data, error } = await supabase.rpc('kl_bl_fee_state', { p_booking: bookingId, p_invoice: invoiceId })
  return error ? 0 : Number((data as { left?: number } | null)?.left ?? 0)
}
