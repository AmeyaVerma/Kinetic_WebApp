import { supabase } from './supabaseClient'

/** SQL 4097: a freight certificate issued without our sign and stamp is not given out. `mine`: the reader issued it, so they can have it signed again. */
export interface LockedCert { mine: boolean; by: string | null }

/** The locked certificates of a booking, by the place of their file. Empty when the database does not know the rule yet. */
export async function lockedCerts(a: { ffId?: string | null; bookingId?: string | null }): Promise<Map<string, LockedCert>> {
  if (!a.ffId && !a.bookingId) return new Map()
  const { data, error } = await supabase.rpc('cert_locked_list', { p_ff: a.ffId ?? null, p_booking: a.ffId ? null : a.bookingId })
  return new Map(error ? [] : ((data as { path: string; mine: boolean; by_name: string | null }[] | null) ?? []).map((r) => [r.path, { mine: r.mine, by: r.by_name }]))
}
