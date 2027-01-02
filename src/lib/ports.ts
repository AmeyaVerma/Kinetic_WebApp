import { supabase } from './supabaseClient'
import { readAll } from './readAll'

/**
 * The sea port master holds every port of the official UN list (about 17,500 a company, SQL 4120 and 4121), so no page reads it whole:
 * a box asks for what is typed (findPorts), and a page that names ports asks for the ones it can need (knownPorts).
 */
export interface FoundPort { id: string; name: string; code: string | null; country: string | null; other_names: string | null; minor: boolean; pending: boolean; created_at: string; total: number }
export interface KnownPort { id: string; name: string; code: string | null; country: string | null }

/** Ports by name, code or another spelling (Genoa finds Genova): a whole name or code first, then the big ports, then the small ones. Nothing typed: the big ports by name. */
export async function findPorts(q: string, limit = 12, offset = 0): Promise<{ rows: FoundPort[]; total: number; error: string | null }> {
  const { data, error } = await supabase.rpc('sea_port_search', { p_q: q.trim(), p_limit: limit, p_offset: offset })
  const rows = (data as FoundPort[] | null) ?? []
  return { rows, total: Number(rows[0]?.total ?? 0), error: error?.message ?? null }
}

/**
 * The big ports, every port a booking uses, and the ports with these names or ids (a port just picked on a booking that is not saved yet).
 * Ask for the names and ids a page is about: a port that is missing here would be read as another one or as none.
 */
export async function knownPorts(names: (string | null | undefined)[] = [], ids: (string | null | undefined)[] = []): Promise<{ data: KnownPort[]; error: { message: string } | null }> {
  const some = (l: (string | null | undefined)[]) => [...new Set(l.map((x) => (x ?? '').trim()).filter(Boolean))]
  return readAll<KnownPort>((from, to) => supabase.rpc('sea_ports_known', { p_names: some(names), p_ids: some(ids) }).order('id').range(from, to))
}

/** The ports of one NVOCC booking: where it is received, loaded, discharged and delivered, and where each vessel calls. */
export const portsOfBooking = (b: { pol?: string | null; pod?: string | null; portOfReceipt?: string | null; finalPlaceOfDischarge?: string | null; vesselLegs?: { portId?: string | null }[] | null }) =>
  knownPorts([b.pol, b.pod, b.portOfReceipt, b.finalPlaceOfDischarge], (b.vesselLegs ?? []).map((l) => l.portId))
