import { supabase } from './supabaseClient'

/** F63: Home, Invoicing and Finance count and list the same bookings (SQL 3362 and 3647, rks_unbilled). RKS, and Kinetic by the switch unbilled_one_list. */
export const UNBILLED_RULE = 'Bookings that have sailed, arrived or been delivered and have no tax invoice yet, on hold or not. One billed on a proforma stays here until the tax invoice is made.'
/** Kinetic: exports from sailing, imports from arrival; NVOCC asks for its freight and its local invoice. */
export const KL_UNBILLED_RULE = 'Exports that have sailed and imports that have arrived, until the tax invoice is made. One billed on a proforma stays here. NVOCC needs a freight and a local invoice, a cross trade only the freight invoice; freight the agent collects is not asked for. Invoices of the old ERP count as billed.'
export interface Unbilled { booking_id: string; ref: string; customer: string | null; sailed: string | null; days: number | null; proforma: boolean; kind?: 'freight' | 'nvocc'; /** Kinetic: which invoice is still to be made */ missing_part?: 'freight' | 'local' | 'both' | null }
/** "Freight invoice to make" when the other one is there; nothing when neither is (the list says so already) or it is not known. */
export const missingWord = (u: Pick<Unbilled, 'missing_part'> | undefined) => (u?.missing_part === 'freight' ? 'Freight invoice to make' : u?.missing_part === 'local' ? 'Local invoice to make' : '')
/** null when it could not be read; empty for someone who may not see invoices. */
export async function loadUnbilled(): Promise<Unbilled[] | null> {
  const { data, error } = await supabase.rpc('rks_unbilled')
  return error ? null : ((data as Unbilled[] | null) ?? [])
}
