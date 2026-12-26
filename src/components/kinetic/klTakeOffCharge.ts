import { supabase } from '../../lib/supabaseClient'

/**
 * Takes a rate line off by the id that stands on the screen, never by what the store holds: on a freshly opened booking the store has no charges yet, and nothing was removed without a word.
 * With a reason it is kept under Removed (SQL 3692), without one it is deleted. The error in words, or null when it is really gone.
 */
export async function takeOffCharge(id: string, why?: string): Promise<string | null> {
  if (why !== undefined) {
    const { error } = await supabase.rpc('hide_record', { p_kind: 'charge', p_id: id, p_reason: why })
    return error?.message ?? null
  }
  const { data, error } = await supabase.from('booking_charges').delete().eq('id', id).select('id')
  return error?.message ?? (data?.length ? null : 'Reload and try again.')
}
