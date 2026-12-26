import { supabase } from './supabaseClient'

/** F63: Home, Invoicing and Finance count and list the same bookings (SQL 3362, rks_unbilled). RKS only. */
export const UNBILLED_RULE = 'Bookings that have sailed, arrived or been delivered and have no tax invoice yet, on hold or not. One billed on a proforma stays here until the tax invoice is made.'
export interface Unbilled { booking_id: string; ref: string; customer: string | null; sailed: string | null; days: number | null; proforma: boolean; /** Kinetic: which business, and which of our invoices is not made yet */ kind?: 'freight' | 'nvocc'; missing_part?: 'freight' | 'local' | 'both' | null }
/** null when it could not be read; empty for someone who may not see invoices. */
export async function loadUnbilled(): Promise<Unbilled[] | null> {
  const { data, error } = await supabase.rpc('rks_unbilled')
  return error ? null : ((data as Unbilled[] | null) ?? [])
}
