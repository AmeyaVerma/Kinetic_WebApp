import { klRpc } from '../klRelease'
import { supabase } from '../../../lib/supabaseClient'

/**
 * Kinetic portals (P01 to P04, SQL 1010). Portal users read and ask only through these functions; nothing here writes a
 * booking, a box or a BL. Every action is a request that staff accept on K21 Approvals > Portal.
 * Money: a customer sees only what they owe on their own invoices and the first detention rate printed on their CRO;
 * an agent sees only their own statement once Kinetic sent it. Nothing carries sell, buy, rebate or profit.
 */
export interface PortalMe { kind: 'customer' | 'agent'; partyName: string | null; agentName: string | null; ports: string[]; agreementRef: string | null }

/** null + missing: 1010 is not applied (or this is not a Kinetic portal login), so the older portal shows instead. */
export async function loadPortalMe(): Promise<{ me: PortalMe | null; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_portal_me', {})
  if (r.missing) return { me: null, missing: true, error: null }
  if (r.error) return { me: null, missing: false, error: r.error }
  const row = ((r.data as { kind: 'customer' | 'agent'; party_name: string | null; agent_name: string | null; ports: string[] | null; agreement_ref: string | null }[]) ?? [])[0]
  if (!row) return { me: null, missing: false, error: 'Portal users only' }
  return { me: { kind: row.kind, partyName: row.party_name, agentName: row.agent_name, ports: row.ports ?? [], agreementRef: row.agreement_ref }, missing: false, error: null }
}

export async function rows<T>(fn: string, args: Record<string, unknown> = {}): Promise<{ rows: T[]; error: string | null }> {
  const r = await klRpc(fn, args)
  if (r.missing) return { rows: [], error: 'This part of the portal is not switched on yet.' }
  return { rows: (r.data as T[]) ?? [], error: r.error }
}

export async function call(fn: string, args: Record<string, unknown>): Promise<string | null> {
  const r = await klRpc(fn, args)
  if (r.missing) return 'This part of the portal is not switched on yet.'
  return r.error
}

// ── Customer ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type NextStep = 'approve_hbl' | 'pay_for_do' | 'request_do' | null
export interface CustBooking { booking_id: string; booking_ref: string; direction: string; pol: string | null; pod: string | null; etd: string | null; eta: string | null; status: string; boxes: string | null; box_count: number; next_step: NextStep; open_requests: number }
export interface CustInvoice { invoice_id: string; booking_id: string; booking_ref: string; number: string | null; kind: string | null; invoice_date: string | null; due_date: string | null; total: number | null; currency: string; status: 'Paid' | 'Unpaid' | 'Replaced' | 'Cancelled' }
export interface BoxClock { container_no: string; size_group: string | null; clock_start: string | null; clock_end: string | null; days_used: number; /** null until Kinetic has checked the free days (SQL 3561) */ free_days: number | null; free_left: number | null; first_charge_date: string | null; rate_from_first_charge: number | null; currency: string | null }
export interface BoxWithMe { booking_id: string; booking_ref: string; container_no: string; size_group: string | null; clock_start: string | null; free_left: number | null; first_charge_date: string | null }
export interface CustBookingDetail {
  id: string; booking_ref: string; direction: string; pol: string | null; pod: string | null; /** the shipping line, when typed; never the Master BL number */ line?: string | null; vessel: string | null; voyage: string | null
  etd: string | null; eta: string | null; status: string; boxes: string | null; return_depot: string | null
  hbl: { id: string; number: string | null; lifecycle: string | null; status: string; type: string } | null
  do: { number: string; deliver_to: string; valid_till: string; boxes: string[]; issued_at: string } | null
  do_problem: string | null; do_requested: boolean; hbl_approve_pending: boolean
}
export async function loadCustomerBooking(id: string): Promise<{ b: CustBookingDetail | null; error: string | null }> {
  const r = await klRpc('kl_customer_booking', { p_booking: id })
  if (r.missing) return { b: null, error: 'This part of the portal is not switched on yet.' }
  return { b: (r.data as CustBookingDetail) ?? null, error: r.error }
}

export const NEXT_STEP_LABEL: Record<Exclude<NextStep, null>, string> = { approve_hbl: 'Approve HBL draft', pay_for_do: 'Pay to get the DO', request_do: 'Request the DO' }

// ── Agent ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface AgentBox { container_id: string; container_no: string; size_group: string | null; fleet_status: string | null; fleet_group: string | null; port: string | null; booking_id: string | null; booking_ref: string | null; consignee: string | null; last_event: string | null; last_event_at: string | null; free_left: number | null; move_pending: boolean; move_not_matched: boolean }
export interface AgentBooking { booking_id: string; booking_ref: string; direction: string; pol: string | null; pod: string | null; etd: string | null; eta: string | null; status: string; hbl_no: string | null }
export interface AgentStatement { id: string; ref: string; month: string; currency: string; status: 'sent' | 'finalised' | 'settled'; lines: number; disputed: number; pending: number; agent_collected: number; kinetic_due: number; agent_due: number; sent_at: string | null }
export interface AgentLine { line_id: string; booking_ref: string | null; side: string | null; kind: string; what: string; agent_collected: number | null; kinetic_due: number | null; agent_due: number | null; agent_says: 'pending' | 'agreed' | 'disputed'; dispute_note: string | null; dispute_at: string | null; admin_reply: string | null; replied_at: string | null }

/** The moves an agent may report, in the words the depot uses. */
export const GATE_MOVES: { key: string; label: string }[] = [
  { key: 'discharge', label: 'Discharged from vessel' },
  { key: 'gate_out_port', label: 'Gate out full (to consignee)' },
  { key: 'gate_in_depot', label: 'Gate in empty' },
  { key: 'gate_out_depot', label: 'Gate out empty (to shipper)' },
  { key: 'gate_in_port', label: 'Gate in full (at port)' },
  { key: 'survey_sound', label: 'Survey: sound' },
  { key: 'survey_damaged', label: 'Survey: damaged' },
]
export const moveLabel = (k: string | null) => GATE_MOVES.find((m) => m.key === k)?.label ?? (k ? k.replace(/_/g, ' ') : '')

/** Fleet status in the agent's words. */
export function boxState(b: AgentBox): { label: string; tone: 'transit' | 'arrived' | 'hold' | 'booked' | 'delivered' | 'customs' } {
  if (b.move_not_matched) return { label: 'Move not matched', tone: 'customs' }
  if (b.free_left !== null && b.free_left < 0 && b.fleet_status === 'full_out') return { label: 'Past free days', tone: 'hold' }
  switch (b.fleet_status) {
    case 'on_vessel': case 'in_transshipment': return { label: 'On board', tone: 'transit' }
    case 'discharged': return { label: 'Discharged', tone: 'arrived' }
    case 'full_out': return { label: 'With consignee', tone: 'transit' }
    case 'empty_out': return { label: 'With shipper', tone: 'transit' }
    case 'full_in': return { label: 'Full at port', tone: 'booked' }
    case 'empty_returned': return { label: 'Empty, to survey', tone: 'customs' }
    case 'available': return { label: 'Empty in depot', tone: 'delivered' }
    case 'damaged': return { label: 'Damaged', tone: 'hold' }
    case 'hold': return { label: 'On hold', tone: 'hold' }
    default: return { label: (b.fleet_status ?? '').replace(/_/g, ' ') || 'Unknown', tone: 'booked' }
  }
}

export const num = (v: number | null | undefined) => v == null ? '' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const inr = (cur: string, v: number | null | undefined) => v == null ? '' : `${cur === 'INR' ? '₹' : `${cur} `}${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
/** Box number as the depot prints it: KLNU 200136 5 */
export const boxNo = (n: string) => /^[A-Z]{4}\d{7}$/.test(n) ? `${n.slice(0, 4)} ${n.slice(4, 10)} ${n.slice(10)}` : n

/** Portal request kinds in plain words (what kl_portal_my_requests returns as type). */
export const REQUEST_LABEL: Record<string, string> = {
  booking: 'Booking request', si: 'Shipping instructions', vgm: 'VGM', bl_approve: 'HBL approval', bl_change: 'HBL change', hbl_change: 'HBL change',
  waiver: 'Waiver request', do_request: 'DO request', payment_proof: 'Payment proof', gate_event: 'Gate move', survey: 'Survey',
  soa_dispute: 'Statement dispute', soa_confirm: 'Statement confirmed',
}

// ── Papers ──
const TYPE_LABEL: Record<string, string> = {
  HBL_DRAFT: 'House BL draft', BL_DRAFT: 'House BL draft', INVOICE: 'Invoice', PACKING_LIST: 'Packing list',
  CRO: 'Container release order', HBL: 'House BL', MBL: 'Master BL', MANIFEST: 'Manifest', AN: 'Arrival notice',
  ARRIVAL_NOTICE: 'Arrival notice', DO: 'Delivery order', EIR: 'EIR', RO: 'Release order',
}
/** The name of a paper as people say it: ARRIVAL_NOTICE is an arrival notice. */
export const docLabel = (t: string) => TYPE_LABEL[t.toUpperCase()] ?? t.replace(/_/g, ' ')
/** Which of his invoices have a file to open (SQL 3760); null = not known, then every line keeps its button as before. */
export async function invoicesWithFile(): Promise<Set<string> | null> {
  const { data, error } = await supabase.rpc('portal_invoices_with_file')
  return error || !Array.isArray(data) ? null : new Set(data as string[])
}
