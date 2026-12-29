import { supabase } from './supabaseClient'

/** NVOCC bookings per party and per agent (kl_nvocc_master_counts, SQL 4041), for the master lists that read freight bookings only. */
export interface NvCount { total: number; fy: number; open: number; last: string | null }
export interface NvParty extends NvCount { imp: boolean; exp: boolean }
export interface NvAgent extends NvCount { boxes: number; teu: number }
export interface NvCounts { parties: Map<string, NvParty>; agents: Map<string, NvAgent> }
export const NO_NV: NvCounts = { parties: new Map(), agents: new Map() }

/** Empty when the company has no NVOCC, the person may not read those bookings, or the database is not that far yet: the lists then count freight as before. */
export async function loadNvoccCounts(): Promise<NvCounts> {
  try {
    const { data, error } = await supabase.rpc('kl_nvocc_master_counts')
    if (error || !data) return NO_NV
    const d = data as { parties?: (NvParty & { id: string })[]; agents?: (NvAgent & { id: string })[] }
    return { parties: new Map((d.parties ?? []).map((x) => [x.id, x])), agents: new Map((d.agents ?? []).map((x) => [x.id, x])) }
  } catch { return NO_NV }
}
/** The later of two days or timestamps; empty ones lose. */
export const laterDay = (a: string | null | undefined, b: string | null | undefined): string | null => ((a ?? '').slice(0, 10) >= (b ?? '').slice(0, 10) ? a : b) || null
