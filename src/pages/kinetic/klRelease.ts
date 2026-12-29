import { playDoReleased } from '../../lib/scenes'
import { supabase } from '../../lib/supabaseClient'
import type { NvNeed } from '../../lib/klWork'
import { isMissing } from './KlState'
import { sortSurrenders, type SurrenderState } from './klSurrenderRules'
import type { AgentConfirmation } from '../../components/kinetic/AgentCollected'

export { sortSurrenders, surrenderView, type SurrenderState, type SurrenderView } from './klSurrenderRules'

/**
 * P5 data for the release card (K06), BL and manifest (K14) and the DO desk (K15). The rule itself is in the database (3521, one rule for every
 * door); 1006 adds the staff request ('do_release' approval), the BL release step and the DO desk. Amounts come only for kl_sees_amounts().
 */
export async function klRpc(fn: string, args: Record<string, unknown>): Promise<{ data: unknown; error: string | null; missing: boolean }> {
  const { data, error } = await supabase.rpc(fn, args)
  if (isMissing(error)) return { data: null, error: null, missing: true }
  if (!error && fn === 'kl_issue_do') playDoReleased() // our own DO has just gone out: the truck leaves, as at RKS
  return { data, error: error ? error.message : null, missing: false }
}

// ── Release of the House BL and the DO (K06, one rule in SQL 3521) ───────────────────────────────────────────────────
export interface ReleaseRequest { id: string; status: string; requestedBy: string; requestedAt: string; reason: string; what: string; decidedBy: string | null; decidedAt: string | null; rejectReason: string | null }
/** One thing a release asks. money: an Admin can pass it with a reason; paper: nobody can. bl, do: which of the two asks it. */
export interface ReleaseRow { key: string; part: 'money' | 'paper'; bl: boolean; do: boolean; ok: boolean; pass_bl: boolean; pass_do: boolean; label: string; detail: string }
export interface ReleaseState {
  direction: string; terms: string | null; agent_collects: boolean; rows: ReleaseRow[]; bl_problem: string | null; do_problem: string | null
  confirmations: AgentConfirmation[]; passes: { what: string; reason: string; by: string; at: string }[]
  /** a DO is out: only an Admin takes a paper's mark away now */ do_out: boolean
  may_confirm: boolean; may_ask: boolean; may_pass: boolean
}
export type ReleaseDoor = 'BL' | 'DO'
/** Still missing for one door: not there, and not passed by an Admin. */
export const missingFor = (s: ReleaseState, door: ReleaseDoor) => s.rows.filter((r) => !r.ok && (door === 'DO' ? r.do && !r.pass_do : r.bl && !r.pass_bl))

export async function loadReleaseState(bookingId: string): Promise<{ state: ReleaseState | null; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_release_state', { p_booking: bookingId })
  return { state: (r.data as ReleaseState | null) ?? null, missing: r.missing, error: r.error }
}
export async function loadReleaseRequests(bookingId: string): Promise<ReleaseRequest[]> {
  const { data } = await supabase.from('approvals').select('id, status, requested_by, requested_at, payload, summary, decided_by, decided_at, reject_reason')
    .eq('entity_type', 'do_release').eq('booking_id', bookingId).order('requested_at', { ascending: false }).limit(5)
  type A = { id: string; status: string; requested_by: string; requested_at: string; payload: { reason?: string; what?: string } | null; summary: string; decided_by: string | null; decided_at: string | null; reject_reason: string | null }
  return ((data ?? []) as A[]).map((r) => ({
    id: r.id, status: r.status, requestedBy: r.requested_by, requestedAt: r.requested_at, reason: r.payload?.reason ?? r.summary, what: r.payload?.what ?? 'BL and DO',
    decidedBy: r.decided_by, decidedAt: r.decided_at, rejectReason: r.reject_reason,
  }))
}

/** Admin decides a staff request in place (the same row Approvals shows). guard_approval_decision checks who may decide. */
export async function decideRelease(id: string, approve: boolean, by: string, reason?: string, /** what the Admin looked at (BL approvals): nothing else is decided */ seen?: string): Promise<string | null> {
  const q = supabase.from('approvals')
    .update(approve
      ? { status: 'Approved', decided_by: by, decided_at: new Date().toISOString() }
      : { status: 'Rejected', decided_by: by, decided_at: new Date().toISOString(), reject_reason: reason?.trim() ?? null })
    .eq('id', id).eq('status', 'Pending')
  if (seen === undefined) { const { error } = await q; return error ? error.message : null }
  const { data, error } = await q.eq('payload->>stamp', seen).select('id')
  return error ? error.message : data?.length ? null : 'This BL was changed or decided just now. Look at it once more.'
}

// ── BL and manifest (K14) ───────────────────────────────────────────────────────────────────────────────────────────
export interface KlBl {
  id: string; blNumber: string | null; role: string; blType: string; printMode: string | null; status: string; lifecycle: string; version: number
  createdAt: string; bookingId: string; bookingRef: string; customer: string | null; direction: string; vessel: string | null; pod: string | null
  etd: string | null; eta: string | null; manifestKind: string | null; manifestRef: string | null; manifestDate: string | null; manifestStatus: string | null; manifestFiledBy: string | null
  /** the booking's own numbers, printed where the BL has none yet */ hblNo?: string | null; igmNo?: string | null; igmDate?: string | null
}
type RawBl = {
  id: string; bl_number: string | null; role: string; bl_type: string; print_mode: string | null; status: string; lifecycle: string | null; version: number | null
  created_at: string; booking_id: string; manifest_kind: string | null; manifest_ref: string | null; manifest_date: string | null; manifest_status: string | null; manifest_filed_by: string | null
  bookings: { hbl_no: string | null; igm_no: string | null; igm_date: string | null; booking_ref: string; booking_party_name: string | null; consignee: string | null; direction: string; vessel_name: string | null; voyage_no: string | null; pod: string | null; etd: string | null; eta: string | null; module: string } | null
}

export async function loadKlBls(): Promise<{ bls: KlBl[]; error: string | null }> {
  const { data, error } = await supabase.from('bls')
    .select('id, bl_number, role, bl_type, print_mode, status, lifecycle, version, created_at, booking_id, manifest_kind, manifest_ref, manifest_date, manifest_status, manifest_filed_by, bookings!inner(booking_ref, booking_party_name, consignee, direction, vessel_name, voyage_no, pod, etd, eta, module, hbl_no, igm_no, igm_date)')
    .eq('bookings.module', 'nvocc').order('created_at', { ascending: false }).limit(500)
  if (error) return { bls: [], error: error.message }
  const bls = ((data ?? []) as unknown as RawBl[]).filter((r) => r.bookings).map((r) => {
    const b = r.bookings!
    return {
      id: r.id, blNumber: r.bl_number, role: r.role, blType: r.bl_type, printMode: r.print_mode, status: r.status, lifecycle: r.lifecycle ?? 'Draft',
      version: r.version ?? 1, createdAt: r.created_at, bookingId: r.booking_id, bookingRef: b.booking_ref,
      customer: b.direction === 'Import' ? (b.consignee ?? b.booking_party_name) : b.booking_party_name, direction: b.direction,
      vessel: [b.vessel_name, b.voyage_no].filter(Boolean).join(' ') || null, pod: b.pod, etd: b.etd, eta: b.eta,
      manifestKind: r.manifest_kind, manifestRef: r.manifest_ref, manifestDate: r.manifest_date, manifestStatus: r.manifest_status, manifestFiledBy: r.manifest_filed_by,
      hblNo: b.hbl_no, igmNo: b.igm_no, igmDate: b.igm_date,
    }
  })
  return { bls, error: null }
}

/** Where an HBL stands, in the words of the K14 tabs. */
export type BlStage = 'draft' | 'customer' | 'change' | 'approved' | 'released' | 'cancelled'
export function blStage(b: KlBl, changeAsked: boolean): BlStage {
  if (b.status === 'Cancelled') return 'cancelled'
  if (b.status === 'Released' || b.lifecycle === 'Released') return 'released'
  if (changeAsked) return 'change'
  // a Surrender, Seaway or Express BL is out once it is issued: there is no paper to hand over
  if (b.status === 'Issued' && ['Surrender', 'Seaway', 'Express', 'RFS'].includes(b.blType ?? '')) return 'released'
  if (b.status === 'Issued' || b.lifecycle === 'Approved') return 'approved'
  if (b.lifecycle === 'Awaiting approval') return 'customer'
  return 'draft'
}
export const BL_STAGE_LABEL: Record<BlStage, string> = {
  draft: 'Draft', customer: 'With customer', change: 'Agent change asked', approved: 'Approved', released: 'Released', cancelled: 'Cancelled',
}
export function printLabel(b: KlBl): string {
  if (b.blType === 'Seaway') return 'Seaway'
  if (b.blType === 'Surrender') return 'Surrendered'
  if (b.blType === 'RFS' || b.blType === 'Express') return 'Express release'
  if (b.blType === 'Original') return b.printMode === 'Scan' ? 'Original (scan)' : 'Original 3/3'
  return 'Draft'
}

export interface BlChange { id: string; blId: string; bookingId: string; approvalId: string | null; reason: string; requestedBy: string | null; requestedAt: string; changes: Record<string, { from?: unknown; to?: unknown }> }
export async function loadPendingChanges(): Promise<BlChange[]> {
  const { data, error } = await supabase.from('bl_amendments')
    .select('id, bl_id, booking_id, approval_id, reason, requested_by, requested_at, changes').eq('status', 'Pending').order('requested_at', { ascending: false }).limit(100)
  if (error) return []
  type R = { id: string; bl_id: string; booking_id: string; approval_id: string | null; reason: string; requested_by: string | null; requested_at: string; changes: Record<string, { from?: unknown; to?: unknown }> | null }
  return ((data ?? []) as R[]).map((r) => ({
    id: r.id, blId: r.bl_id, bookingId: r.booking_id, approvalId: r.approval_id, reason: r.reason, requestedBy: r.requested_by,
    requestedAt: r.requested_at, changes: r.changes ?? {},
  }))
}

// ── DO desk (K15) ───────────────────────────────────────────────────────────────────────────────────────────────────
export type DoState = 'Arriving' | 'Ready to issue' | 'Waiting payment' | 'Waiting documents' | 'Issued'
export interface DoRow {
  bookingId: string; bookingRef: string; hblNo: string | null; consignee: string | null; vessel: string | null; eta: string | null; arrivedAt: string | null
  invoiceState: 'Paid' | 'Unpaid' | 'Proforma' | 'No invoice'; unpaidTotal: number | null; unpaidCurrency: string | null; freeTill: string | null; overDays: number
  doId: string | null; doNo: string | null; doIssuedAt: string | null; doValidTill: string | null; deliverTo: string | null
  hblOk: boolean; lineDoReceived: boolean; ooc: boolean; overrideRelease: boolean; releasePending: boolean; problem: string | null; state: DoState
  /** What the DO still waits for, in short words (SQL 3521) */ waits: string[]
  /** the same rows, for whose turn it is (lib/klWork.ts) */ needs: NvNeed[]
}

export async function loadDoBoard(): Promise<{ rows: DoRow[]; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_do_board', {})
  if (r.missing) return { rows: [], missing: true, error: null }
  if (r.error) return { rows: [], missing: false, error: r.error }
  type R = {
    booking_id: string; booking_ref: string; hbl_no: string | null; consignee: string | null; vessel: string | null; eta: string | null; arrived_at: string | null
    invoice_state: DoRow['invoiceState']; unpaid_total: number | null; unpaid_currency: string | null; free_till: string | null; over_days: number | null
    do_id: string | null; do_no: string | null; do_issued_at: string | null; do_valid_till: string | null; deliver_to: string | null
    hbl_ok: boolean; line_do_received: boolean; ooc: boolean; override_release: boolean; release_pending: boolean; problem: string | null; state: DoState; missing?: { key: string; part: 'money' | 'paper'; ok: boolean; passed: boolean; label: string }[] | null
  }
  const rows = ((r.data ?? []) as R[]).map((x) => ({
    bookingId: x.booking_id, bookingRef: x.booking_ref, hblNo: x.hbl_no, consignee: x.consignee, vessel: x.vessel, eta: x.eta, arrivedAt: x.arrived_at,
    invoiceState: x.invoice_state, unpaidTotal: x.unpaid_total === null ? null : Number(x.unpaid_total), unpaidCurrency: x.unpaid_currency,
    freeTill: x.free_till, overDays: Number(x.over_days ?? 0), doId: x.do_id, doNo: x.do_no, doIssuedAt: x.do_issued_at, doValidTill: x.do_valid_till,
    deliverTo: x.deliver_to, hblOk: !!x.hbl_ok, lineDoReceived: !!x.line_do_received, ooc: !!x.ooc, overrideRelease: !!x.override_release,
    releasePending: !!x.release_pending, problem: x.problem, state: x.state, waits: (x.missing ?? []).filter((m) => !m.ok && !m.passed).map((m) => m.label),
    needs: (x.missing ?? []).filter((m) => !m.ok).map((m) => ({ key: m.key, part: m.part, bl: false, do: true, pass_bl: false, pass_do: m.passed, label: m.label })),
  }))
  rows.sort((a, b) => (a.eta ?? '').localeCompare(b.eta ?? '') || a.bookingRef.localeCompare(b.bookingRef))
  // sweep item 19: a finished booking (closed, empty returned, cancelled) is not "Arriving"; a blank consignee falls back to the
  // booking's own consignee, and a blank arrival date to the first "Vessel arrived" (or "Discharged") box date on the booking
  const ids = rows.map((x) => x.bookingId)
  if (ids.length) {
    const [st, bk, marks, closed] = await Promise.all([
      supabase.rpc('kl_booking_statuses', { p_ids: ids }),
      supabase.from('bookings').select('id, consignee, cancelled, voided').in('id', ids),
      supabase.from('container_activity_marks').select('booking_id, key, completed_at').in('booking_id', ids).in('key', ['vessel_arrived', 'discharge']).not('completed_at', 'is', null),
      supabase.from('booking_milestones').select('booking_id').eq('key', 'lc_close').not('completed_at', 'is', null).in('booking_id', ids),
    ])
    const status = new Map(((st.data ?? []) as { booking_id: string; status: string }[]).map((x) => [x.booking_id, x.status]))
    const book = new Map(((bk.data ?? []) as { id: string; consignee: string | null; cancelled: boolean | null; voided: boolean | null }[]).map((x) => [x.id, x]))
    const done = new Set(((closed.data ?? []) as { booking_id: string }[]).map((x) => x.booking_id))
    const arrived = new Map<string, { key: string; at: string }>()
    for (const m of (marks.data ?? []) as { booking_id: string; key: string; completed_at: string }[]) {
      const o = arrived.get(m.booking_id)
      // the vessel's arrival wins over discharge; within one key the earliest box date
      if (!o || (m.key === 'vessel_arrived' && o.key !== 'vessel_arrived') || (m.key === o.key && m.completed_at < o.at)) arrived.set(m.booking_id, { key: m.key, at: m.completed_at })
    }
    const FINISHED = new Set(['Closed', 'Empty returned', 'Cancelled', 'Void', 'Voided'])
    const kept = rows.filter((x) => {
      if (x.state !== 'Arriving') return true
      const b = book.get(x.bookingId)
      return !(done.has(x.bookingId) || FINISHED.has(status.get(x.bookingId) ?? '') || b?.cancelled || b?.voided)
    }).map((x) => ({
      ...x,
      consignee: x.consignee || book.get(x.bookingId)?.consignee?.trim() || null,
      arrivedAt: x.arrivedAt || arrived.get(x.bookingId)?.at || null,
    }))
    return { rows: kept, missing: false, error: null }
  }
  return { rows, missing: false, error: null }
}

export interface KlDo { id: string; doNo: string; toTerminal: string | null; deliverTo: string; validTill: string; boxes: string[]; issuedAt: string; issuedBy: string | null; emptyDepot: string | null }
export async function loadDo(bookingId: string): Promise<KlDo | null> {
  const { data, error } = await supabase.from('kl_delivery_orders')
    .select('id, do_no, to_terminal, deliver_to, valid_till, boxes, issued_at, issued_by, empty_depots(name)')
    .eq('booking_id', bookingId).is('voided_at', null).maybeSingle()
  if (error || !data) return null
  const d = data as unknown as { id: string; do_no: string; to_terminal: string | null; deliver_to: string; valid_till: string; boxes: string[] | null; issued_at: string; issued_by: string | null; empty_depots: { name: string } | null }
  return { id: d.id, doNo: d.do_no, toTerminal: d.to_terminal, deliverTo: d.deliver_to, validTill: d.valid_till, boxes: d.boxes ?? [], issuedAt: d.issued_at, issuedBy: d.issued_by, emptyDepot: d.empty_depots?.name ?? null }
}

/** One IGM line per HBL, as a CSV the surveyor can load. The ICEGATE flat file layout is a placeholder (question in KINETIC_NOTES). */
export function igmRows(bls: KlBl[]): Record<string, string>[] {
  return bls.map((b, i) => ({
    'Line no': String(i + 1), 'HBL no': b.blNumber || b.hblNo || '', Booking: b.bookingRef, Consignee: b.customer ?? '', Vessel: b.vessel ?? '', 'Port of discharge': b.pod ?? '',
    'Line IGM no': b.manifestRef || b.igmNo || '', 'IGM date': (b.manifestRef ? b.manifestDate : b.igmDate) ?? '',
  }))
}

// ── BL release control and surrender tracker (2460) ─────────────────────────────────────────────────────────────────
/**
 * What holds signing an Original or stamping a Surrender BL (2460 bl_sign_problem). Before 2460 runs, falls back to main's
 * release_blocked_reason, which is what the signing panel asked until now.
 */
export async function loadSignProblem(bookingId: string, blNumber: string): Promise<string | null> {
  const r = await klRpc('bl_sign_problem', { p_booking: bookingId, p_bl_number: blNumber })
  if (!r.missing) return r.error ?? ((r.data as string | null) ?? null)
  const { data, error } = await supabase.rpc('release_blocked_reason', { p_booking: bookingId, p_ff: null })
  return error ? error.message : ((data as string | null) ?? null)
}

export interface SurrenderRow {
  blId: string; blNumber: string | null; blType: string; blStatus: string; issuedAt: string | null; bookingId: string; bookingRef: string
  direction: string; customer: string | null; pol: string | null; pod: string | null; vessel: string | null; etd: string | null; eta: string | null
  podAgent: string | null; surrenderedAt: string | null; how: string; oblReturnedBy: string | null
  sentAt: string | null; sentBy: string | null; sentNote: string | null; confirmedAt: string | null; confirmedBy: string | null; confirmedNote: string | null
  doNo: string | null; problem: string | null; state: SurrenderState
}

export async function loadSurrenderBoard(): Promise<{ rows: SurrenderRow[]; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_surrender_board', {})
  if (r.missing) return { rows: [], missing: true, error: null }
  if (r.error) return { rows: [], missing: false, error: r.error }
  type R = {
    bl_id: string; bl_number: string | null; bl_type: string; bl_status: string; issued_at: string | null; booking_id: string; booking_ref: string
    direction: string; customer: string | null; pol: string | null; pod: string | null; vessel: string | null; etd: string | null; eta: string | null
    pod_agent: string | null; surrendered_at: string | null; how: string; obl_returned_by: string | null; sent_at: string | null; sent_by: string | null
    sent_note: string | null; confirmed_at: string | null; confirmed_by: string | null; confirmed_note: string | null; do_no: string | null
    problem: string | null; state: SurrenderState
  }
  const rows = ((r.data ?? []) as R[]).map((x) => ({
    blId: x.bl_id, blNumber: x.bl_number, blType: x.bl_type, blStatus: x.bl_status, issuedAt: x.issued_at, bookingId: x.booking_id,
    bookingRef: x.booking_ref, direction: x.direction, customer: x.customer, pol: x.pol, pod: x.pod, vessel: x.vessel, etd: x.etd, eta: x.eta,
    podAgent: x.pod_agent, surrenderedAt: x.surrendered_at, how: x.how, oblReturnedBy: x.obl_returned_by, sentAt: x.sent_at, sentBy: x.sent_by,
    sentNote: x.sent_note, confirmedAt: x.confirmed_at, confirmedBy: x.confirmed_by, confirmedNote: x.confirmed_note, doNo: x.do_no,
    problem: x.problem, state: x.state,
  }))
  return { rows: sortSurrenders(rows), missing: false, error: null }
}

export async function setSurrenderStep(blId: string, step: 'obl_returned' | 'sent' | 'confirmed', done: boolean, note?: string): Promise<string | null> {
  return (await klRpc('kl_set_surrender_step', { p_bl: blId, p_step: step, p_done: done, p_note: note?.trim() || null })).error
}
