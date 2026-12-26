import { supabase } from '../../../../lib/supabaseClient'
import { missingFn } from '../../../../components/portalShell/portalApi'
import { EXT, storedName, type Release } from './agentWords'

/**
 * What the agent portal reads and sends (SQL 3840 to 3844). Every call answers only for the signed-in agent's own bookings.
 * No sell, buy, profit, MBL or other agent is in any answer; the one amount is the freight this agent collects.
 */
export interface AgentCollect { state: 'To collect' | 'Collected'; on: string | null; amount: number | null; currency: string | null }
export interface AgentBooking {
  id: string; ref: string; end: 'POL' | 'POD' | 'Both'; pol: string | null; pod: string | null; final_place: string | null; vessel: string | null; voyage: string | null
  etd: string | null; eta: string | null; status: string; on_hold: boolean; bl_numbers: string[] | null; boxes: number; box_text: string | null; release: Release; collect: AgentCollect | null; closed: boolean
}
/** Freight that waits for this agent. A booking Kinetic closed is out of the list; its own page can still mark it. */
export const toCollect = (b: AgentBooking): boolean => !b.closed && b.collect?.state === 'To collect'
export interface AgentBookingBox { no: string; size: string | null; seal: string | null; state: string | null; last_move: string | null; last_at: string | null; free_left: number | null }
export interface AgentDoc { id: string; kind: 'TDR' | 'BL'; name: string; sent_at: string }
export interface AgentBookingDetail extends AgentBooking { shipper: string | null; consignee: string | null; containers: AgentBookingBox[] | null; docs: AgentDoc[] | null }
export interface AgentBox {
  id: string; no: string; size: string | null; state: string | null; port: string | null; depot: string | null; ref: string | null; consignee: string | null
  last_move: string | null; last_at: string | null; free_left: number | null; pending: boolean; not_matched: string | null
}
export interface AgentMove {
  id: string; no: string; event: string; event_at: string; depot: string | null; condition: string | null; eir_name: string | null; photos: number
  status: string; reason: string | null; sent_by: string | null; sent_at: string
}
export interface AgentTdr {
  id: string; vessel: string | null; voyage: string | null; pol: string | null; pod: string | null; sailed_on: string | null; version: number; sent_at: string; bls: number; boxes: number; doc_id: string | null
  rows: { ref: string; bl_no: string | null; boxes: number; box_text: string | null; doc_id: string | null; /** its copy comes later */ follows?: boolean }[] | null
}
export interface AgentSoa {
  id: string; month: string; version: number; file_name: string; note: string | null; status: 'Waiting' | 'Approved' | 'Changed'; sent_at: string; sent_by: string | null
  decided_at: string | null; our_file_name: string | null; our_note: string | null; doc_id: string | null; our_doc_id: string | null
}
export interface AgentRequest { id: string; kind: string; ref: string | null; summary: string | null; status: string; reason: string | null; sent_by: string | null; sent_at: string }

export const NOT_ON = 'This part of the portal is not switched on yet.'
export const say = (e: unknown, other: string): string => (e instanceof Error && e.message ? e.message : other)
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(missingFn(error.message) || error.code === 'PGRST202' ? NOT_ON : error.message)
  return data as T
}
const list = async <T>(fn: string): Promise<T[]> => (await rpc<T[] | null>(fn)) ?? []

/** on: everything. late: the agreement ended, the SOA and the messages stay open until that day. closed: nothing. null: the database does not say yet */
export interface AgentAccess { state: 'on' | 'late' | 'closed'; until: string | null }
export const loadAccess = () => rpc<AgentAccess | null>('kl_agent_access').catch((e: unknown) => { if (say(e, '') === NOT_ON) return null; throw e })
export const loadBookings = () => list<AgentBooking>('kl_agent_bookings')
export const loadBooking = (ref: string) => rpc<AgentBookingDetail | null>('kl_agent_booking', { p_ref: ref })
export const loadBoxes = () => list<AgentBox>('kl_agent_boxes')
export const loadMoves = () => list<AgentMove>('kl_agent_moves')
export const loadTdrs = () => list<AgentTdr>('kl_agent_tdrs')
export const loadSoas = () => list<AgentSoa>('kl_agent_soas')
export const loadRequests = () => list<AgentRequest>('kl_agent_requests')

export const sendCollected = (p: { ref: string; amount: number; currency: string; on: string; note: string }) =>
  rpc<unknown>('kl_agent_collect', { p_ref: p.ref, p_amount: p.amount, p_currency: p.currency, p_on: p.on, p_note: p.note.trim() || null })
export const askBooking = (payload: Record<string, unknown>) => rpc<unknown>('kl_portal_request_booking', { p_payload: payload })
export const askBlChange = (bookingId: string, note: string) => rpc<unknown>('kl_portal_request', { p_type: 'hbl_change', p_booking: bookingId, p_payload: { note }, p_entity: null })

// Files: up first, into the agent's own folder; the call then names them -------------------------------------------------
const BUCKET = 'ff-doc-files'
async function put(path: string, f: File) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, f, { contentType: f.type })
  if (error) throw new Error(`Could not upload ${f.name}: ${error.message}`)
  return { path, name: f.name, type: f.type, size: f.size }
}
async function folder(tenantId: string | null, kind: 'agent-eir' | 'agent-soa'): Promise<string> {
  const agent = await rpc<string | null>('portal_agent_id')
  if (!tenantId || !agent) throw new Error('Your login could not be read. Reload the page.')
  return `${tenantId}/${kind}/${agent}`
}

/** `id`: made once per form, so a second press after a lost answer does not send the move twice. */
export async function sendMove(tenantId: string | null, id: string, m: { no: string; event: string; at: Date; depot: string; condition: string; note: string }, eir: File | null, photos: File[]): Promise<void> {
  const files: { eir: unknown; photos: unknown[] } = { eir: null, photos: [] }
  if (eir || photos.length) {
    const dir = `${await folder(tenantId, 'agent-eir')}/${crypto.randomUUID()}`
    if (eir) files.eir = await put(`${dir}/eir_${storedName(eir)}`, eir)
    files.photos = await Promise.all(photos.map((p, i) => put(`${dir}/photo${i + 1}_${storedName(p)}`, p)))
  }
  await rpc('kl_agent_move_send', {
    p_id: id, p_container_no: m.no, p_event: m.event, p_event_at: m.at.toISOString(), p_depot_name: m.depot.trim() || null, p_condition: m.condition || null, p_files: files, p_note: m.note.trim() || null,
  })
}
export async function sendSoa(tenantId: string | null, month: string, file: File, note: string): Promise<void> {
  const id = crypto.randomUUID()
  const up = await put(`${await folder(tenantId, 'agent-soa')}/${id}.${EXT[file.type]}`, file)
  await rpc('kl_agent_soa_send', { p_id: id, p_month: month, p_path: up.path, p_file_name: file.name, p_note: note.trim() || null })
}
