import { supabase } from './supabaseClient'
import { gstStateName } from './invoiceCalc'
import { gstinProblem } from './gstin'

/** What a GSTIN carries by itself, with no lookup: the state (its first two digits), the PAN (characters 3-12) and India. */
export function gstinOffline(gstin: string): { state: string | null; pan: string; country: string } | null {
  const g = gstin.trim().toUpperCase()
  if (g.length !== 15 || gstinProblem(g)) return null
  return { state: gstStateName(g.slice(0, 2)), pan: g.slice(2, 12), country: 'India' }
}

export interface GstinDetails { legal_name: string; trade_name: string | null; address: string | null; city: string | null; state: string | null; postal_code: string | null; status: string | null }

/**
 * Part E (final decisions): legal name and address for a GSTIN, from the gstin-lookup edge function. It answers only when the company has
 * switched the lookup on (1182) and a lookup service is set on the function; otherwise (or before it is deployed) this returns null and the
 * form keeps what gstinOffline gives.
 */
export async function lookupGstin(gstin: string): Promise<GstinDetails | null> {
  const g = gstin.trim().toUpperCase()
  if (!gstinOffline(g)) return null
  try {
    const { data, error } = await supabase.functions.invoke('gstin-lookup', { body: { gstin: g } })
    if (error || !data || !(data as { found?: boolean }).found) return null
    return data as GstinDetails
  } catch { return null }
}

/** Part E (1181): another party of this company that already has this GSTIN or IEC. Empty until 1181 is applied. */
export interface IdClash { id: string; name: string; code: string | null; gstin: string | null; iec: string | null; reason: string }
export async function partyIdClash(gstin: string, iec: string, excludeId?: string): Promise<IdClash[]> {
  const g = gstin.trim(); const i = iec.trim()
  if (g.length < 10 && i.length < 10) return []
  const { data, error } = await supabase.rpc('rks_party_id_clash', { p_gstin: g, p_iec: i, p_exclude: excludeId ?? null })
  return error ? [] : ((data as IdClash[] | null) ?? [])
}
