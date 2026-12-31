import { supabase } from '../../lib/supabaseClient'
import { isMissing } from './KlState'
import { klRpc } from './klRelease'

/**
 * P7 data for K12 M&R (1008). Repair lines (repair, code, hours, who pays) are for M&R readers; amounts come back only for
 * kl_sees_amounts() (Admin or the kl.amounts.view tick), the server sends null to everyone else.
 */
export type MnrStage = 'estimate_received' | 'waiting_approval' | 'in_repair' | 'to_recover' | 'closed' | 'rejected'
export const STAGE_LABEL: Record<MnrStage, string> = {
  estimate_received: 'Estimate received', waiting_approval: 'Waiting for Admin', in_repair: 'In repair',
  to_recover: 'To recover', closed: 'Closed', rejected: 'Rejected',
}
export type ChargeTo = 'customer' | 'agent' | 'kinetic'

export interface MnrJob {
  id: string; jobNo: string; containerId: string; containerNo: string; depot: string | null; damage: string
  chargeTo: ChargeTo; chargeToName: string | null; stage: MnrStage; version: number
  bookingId: string | null; bookingRef: string | null; estimateRef: string | null; eirNo: string | null; gateInAt: string | null
  reviseNote: string | null; approvalId: string | null; repairedAt: string | null; recoveryInvoice: string | null
  closedAt: string | null; closeNote: string | null; createdAt: string
  lineCount: number; pricedLines: number; total: number | null; userTotal: number | null; currency: string | null
}
export interface MnrLine {
  id: string; lineNo: number; repair: string; code: string | null; hours: number; qty: number; responsibility: 'owner' | 'user' | 'third_party'
  amount: number | null; currency: string | null
}
export interface LineDraft { repair: string; code: string; hours: string; responsibility: 'owner' | 'user' | 'third_party' }

type BoardRow = {
  id: string; job_no: string; container_id: string; container_no: string; depot: string | null; damage: string; charge_to: ChargeTo
  charge_to_name: string | null; stage: MnrStage; version: number; booking_id: string | null; booking_ref: string | null
  estimate_ref: string | null; eir_no: string | null; gate_in_at: string | null; revise_note: string | null; approval_id: string | null
  repaired_at: string | null; recovery_invoice: string | null; closed_at: string | null; close_note: string | null; created_at: string
  line_count: number; priced_lines: number; total: number | null; user_total: number | null; currency: string | null
}

export async function loadMnrBoard(): Promise<{ jobs: MnrJob[]; missing: boolean; error: string | null }> {
  const r = await klRpc('kl_mnr_board', {})
  if (r.missing) return { jobs: [], missing: true, error: null }
  return {
    missing: false, error: r.error,
    jobs: ((r.data ?? []) as BoardRow[]).map((x) => ({
      id: x.id, jobNo: x.job_no, containerId: x.container_id, containerNo: x.container_no, depot: x.depot, damage: x.damage,
      chargeTo: x.charge_to, chargeToName: x.charge_to_name, stage: x.stage, version: x.version, bookingId: x.booking_id,
      bookingRef: x.booking_ref, estimateRef: x.estimate_ref, eirNo: x.eir_no, gateInAt: x.gate_in_at, reviseNote: x.revise_note,
      approvalId: x.approval_id, repairedAt: x.repaired_at, recoveryInvoice: x.recovery_invoice, closedAt: x.closed_at,
      closeNote: x.close_note, createdAt: x.created_at, lineCount: Number(x.line_count), pricedLines: Number(x.priced_lines),
      total: x.total === null ? null : Number(x.total), userTotal: x.user_total === null ? null : Number(x.user_total), currency: x.currency,
    })),
  }
}

export async function loadMnrLines(estimateId: string): Promise<MnrLine[]> {
  const r = await klRpc('kl_mnr_lines', { p_estimate: estimateId })
  type L = { id: string; line_no: number; repair: string; code: string | null; hours: number; qty: number; responsibility: MnrLine['responsibility']; amount: number | null; currency: string | null }
  return ((r.data ?? []) as L[]).map((l) => ({
    id: l.id, lineNo: l.line_no, repair: l.repair, code: l.code, hours: Number(l.hours), qty: Number(l.qty), responsibility: l.responsibility,
    amount: l.amount === null ? null : Number(l.amount), currency: l.currency,
  }))
}

/** Boxes an M&R job can be opened on: back at a depot (returned empty or surveyed damaged), with no open job. */
export async function loadRepairableBoxes(): Promise<{ id: string; containerNo: string; status: string; depotId: string | null }[]> {
  const { data, error } = await supabase.from('containers').select('id, container_no, fleet_status, current_depot_id')
    .in('fleet_status', ['empty_returned', 'damaged']).order('container_no').limit(500)
  if (error && !isMissing(error)) return []
  return ((data ?? []) as { id: string; container_no: string; fleet_status: string; current_depot_id: string | null }[])
    .map((c) => ({ id: c.id, containerNo: c.container_no, status: c.fleet_status, depotId: c.current_depot_id }))
}

export async function loadDepots(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase.from('empty_depots').select('id, name').order('name')
  return (data ?? []) as { id: string; name: string }[]
}

/** What is wrong with the hours of the lines, said before anything is saved. */
export function hoursProblem(lines: LineDraft[]): string | null {
  for (const l of lines) {
    const h = l.hours.trim()
    if (l.repair.trim() && h && !(/^\d+([.]\d+)?$/.test(h) && Number(h) <= 1000)) return `Hours of "${l.repair.trim()}": a number, 0 or more, for example 2.5.`
  }
  return null
}
export const linesPayload = (lines: LineDraft[]) => lines.filter((l) => l.repair.trim()).map((l) => ({
  repair: l.repair.trim(), code: l.code.trim(), hours: Number(l.hours) || 0, responsibility: l.responsibility,
}))

/** Jobs of a booking waiting for recovery, with their user lines (Admin and Accounts only). */
export async function loadToRecover(bookingId: string): Promise<{ jobNo: string; containerNo: string; damage: string; repair: string; amount: number; currency: string }[] | null> {
  const r = await klRpc('kl_mnr_to_recover', { p_booking: bookingId })
  if (r.missing || r.error) return null
  type T = { job_no: string; container_no: string; damage: string; repair: string; amount: number; currency: string }
  return ((r.data ?? []) as T[]).map((x) => ({ jobNo: x.job_no, containerNo: x.container_no, damage: x.damage, repair: x.repair, amount: Number(x.amount), currency: x.currency }))
}

/** 4075: repairs removed because they were entered by mistake. */
export interface RemovedRepair { id: string; job: string; box: string; damage: string | null; reason: string; by: string | null; at: string }
export async function loadRemovedRepairs(): Promise<RemovedRepair[]> {
  const r = await klRpc('kl_mnr_removed_list', {})
  return Array.isArray(r.data) ? r.data as RemovedRepair[] : []
}
