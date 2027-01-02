import { supabase } from './supabaseClient'

/** SQL 4064: is a freight certificate on the booking, which invoice has its charge, and what this customer paid last time (only for people who make invoices). */
export interface CertCharge { made: boolean; on: string | null; last: { rate: number; currency: string; no: string; on: string } | null; /** SQL 4094, RKS: a freight invoice is sent or issued on the booking. `must`: to this customer, and this would be its first local invoice */ freight?: { no: string | null; must: boolean | null } | null }

/** null: nothing to say (another company, or the database does not have it yet). */
export async function certCharge(a: { ffId?: string | null; bookingId?: string | null; partyId?: string | null; invoiceId?: string | null }): Promise<CertCharge | null> {
  const { data, error } = await supabase.rpc('cert_charge_state', { p_ff: a.ffId ?? null, p_booking: a.ffId ? null : a.bookingId ?? null, p_party: a.partyId ?? null, p_invoice: a.invoiceId ?? null })
  const d = error ? null : (data as CertCharge | null)
  return d && { ...d, last: d.last && { ...d.last, rate: Number(d.last.rate) } }
}
