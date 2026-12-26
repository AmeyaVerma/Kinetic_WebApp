import type { KlBoxRow } from './klBoxes'
import { supabase } from './supabaseClient'

/** Every open booking's containers, or one booking's whatever its state (SQL 3565). */
export const readKlBoxes = async (bookingId?: string): Promise<{ rows: KlBoxRow[] | null; error: string | null }> => {
  const { data, error } = await supabase.rpc('kl_mnr_boxes', bookingId ? { p_booking: bookingId } : {})
  return error ? { rows: null, error: error.message } : { rows: (data as KlBoxRow[] | null) ?? [], error: null }
}
