import { supabase } from './supabaseClient'

/**
 * What is missing before a booking's BL or CRO may be issued (costing, depot,
 * cargo-class details), or null when it is clear. The same rule runs in the
 * database as a trigger (migration 0131), so skipping this check cannot get a
 * document out; it only lets the screen say why before anything is stored.
 */
export async function bookingIssueProblem(bookingDbId: string, kind: 'BL' | 'CRO'): Promise<string | null> {
  const { data, error } = await supabase.rpc('booking_issue_problem', { p_booking: bookingDbId, p_for: kind })
  if (error) return error.message
  return (data as string | null) ?? null
}
