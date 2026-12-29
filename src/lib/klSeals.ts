import { supabase } from './supabaseClient'

/**
 * Seals of ours at each depot, Kinetic only (Siddharth, 28 Dec; SQL 4012). The database works the number out: the last count, plus seals sent,
 * less the containers released from the depot. With fewer seals than the CRO's containers it refuses the CRO (SQL 4036); at LOW or fewer the Admins and the M&R people are told.
 */
export const LOW = 10
export interface SealDepot { id: string; name: string; city: string | null; /** null: nobody has counted this depot yet */ seals: number | null; counted: number | null; counted_on: string | null; counted_by: string | null; added: number | null; used: number | null; last_sent: string | null }
export interface SealSheet { can_edit: boolean; depots: SealDepot[]; /** containers released with no depot on the booking */ no_depot: number }
export interface SealEntry { kind: 'count' | 'add' | 'out'; qty: number; on: string; note?: string | null; by?: string | null; container?: string; booking?: string; at: string }

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
export const loadSeals = () => call<SealSheet>('kl_seals')
export const loadSealHistory = (depot: string) => call<SealEntry[]>('kl_seal_history', { p_depot: depot })
export const saveSeals = (depot: string, kind: 'count' | 'add', qty: number, on: string | null, note: string) => call<number>('kl_seal_save', { p_depot: depot, p_kind: kind, p_qty: qty, p_on: on, p_note: note || null })

/** What the CRO form says about the depot picked; `stop` = the CRO cannot be issued on it. */
export function sealLine(d: SealDepot | undefined, /** containers of the CRO still to be picked up */ boxes: number): { text: string; stop: boolean; warn: boolean } | null {
  if (!d) return null
  if (d.seals === null) return { text: 'The seals at this depot are not counted yet. M&R types them in MNR, Seals.', stop: false, warn: true }
  if (d.seals <= 0) return { text: `No seals of ours at ${d.name}. No CRO can be issued on this depot until M&R adds seals, or choose another depot.`, stop: true, warn: true }
  const left = `${d.seals} seal${d.seals === 1 ? '' : 's'} left at this depot.`
  if (boxes > d.seals) return { text: `${left} This CRO needs ${boxes}. It cannot go out until M&R adds seals (Free days & M&R, Seals), or choose another depot.`, stop: true, warn: true }
  return { text: left, stop: false, warn: d.seals <= LOW }
}
