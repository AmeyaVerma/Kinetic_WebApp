/**
 * T3 (redesign): the two lifecycle lists from the dev spec, section 7. Import has 27 steps, export 25.
 * T4 adds these to the Lifecycle steps master. Until then the screens read the current master and use this file for the role tag
 * and the group of each step, and to leave export-only steps (stuffing, SI) off an import booking.
 */
export type LcRole = 'Customer' | 'Sales' | 'Admin' | 'Operations' | 'Documentation' | 'Accounts' | 'Customer and partners'
export type LcGroup = 'Booking and documents' | 'Arrival and containers' | 'Invoicing and close'
export const LC_GROUPS: LcGroup[] = ['Booking and documents', 'Arrival and containers', 'Invoicing and close']

export interface SpecStep { n: number; name: string; role: LcRole; group: LcGroup; optional?: boolean; adminApproves?: boolean }

const B: LcGroup = 'Booking and documents'
const A: LcGroup = 'Arrival and containers'
const I: LcGroup = 'Invoicing and close'

export const IMPORT_STEPS: SpecStep[] = [
  { n: 1, name: 'Enquiry from customer', role: 'Customer', group: B },
  { n: 2, name: 'Quote shared', role: 'Sales', group: B },
  { n: 3, name: 'Booking request received', role: 'Sales', group: B },
  { n: 4, name: 'Rates set: sell, buy, rebate', role: 'Admin', group: B, adminApproves: true },
  { n: 5, name: 'Booking confirmed with line', role: 'Operations', group: B, optional: true },
  { n: 6, name: 'Pre-alert from origin agent: MBL, HBL, invoice, packing list', role: 'Customer and partners', group: B },
  { n: 7, name: 'SI checked against HBL draft', role: 'Documentation', group: B },
  { n: 8, name: 'Customer approves HBL draft', role: 'Customer', group: B },
  { n: 9, name: 'Sailed from load port', role: 'Operations', group: A },
  { n: 10, name: 'ETA confirmed and updated on the booking', role: 'Operations', group: A },
  { n: 11, name: 'Job order sent to CFS', role: 'Operations', group: A },
  { n: 12, name: 'DO request raised', role: 'Documentation', group: A },
  { n: 13, name: 'Document checklist complete', role: 'Documentation', group: A },
  { n: 14, name: 'Arrival notice (CAN) sent', role: 'Documentation', group: A },
  { n: 15, name: 'DO received from line', role: 'Documentation', group: A },
  { n: 16, name: 'CHA approaches us', role: 'Customer and partners', group: A },
  { n: 17, name: 'Discharged at port, free days start', role: 'Operations', group: A },
  { n: 18, name: 'DO released to CHA', role: 'Documentation', group: A },
  { n: 19, name: 'Port in, port out, CFS in, CFS out', role: 'Operations', group: A },
  { n: 20, name: 'Empty returned, free days clock stops', role: 'Operations', group: A },
  { n: 21, name: 'Line freight and local invoices received', role: 'Accounts', group: I },
  { n: 22, name: 'Freight invoice to customer, USD, no GST', role: 'Accounts', group: I },
  { n: 23, name: 'Local invoice to customer, INR with 18% GST', role: 'Accounts', group: I },
  { n: 24, name: 'Draft pushed to Zoho Books', role: 'Accounts', group: I },
  { n: 25, name: 'Payment received and matched', role: 'Accounts', group: I },
  { n: 26, name: 'Agent SOA for the month', role: 'Admin', group: I, adminApproves: true },
  { n: 27, name: 'Close shipment', role: 'Admin', group: I, adminApproves: true },
]

export const EXPORT_STEPS: SpecStep[] = [
  { n: 1, name: 'Enquiry from shipper', role: 'Customer', group: B },
  { n: 2, name: 'Quote shared', role: 'Sales', group: B },
  { n: 3, name: 'Booking request received', role: 'Sales', group: B },
  { n: 4, name: 'Rates set: sell, buy, rebate', role: 'Admin', group: B, adminApproves: true },
  { n: 5, name: 'Booking confirmed with line, copy to shipper', role: 'Operations', group: B },
  { n: 6, name: 'Empty container released', role: 'Operations', group: A },
  { n: 7, name: 'Stuffing done, per container', role: 'Operations', group: A },
  { n: 8, name: 'Gate in at load port before cut-off', role: 'Operations', group: A },
  { n: 9, name: 'SI draft from shipper', role: 'Customer', group: B },
  { n: 10, name: 'SI confirmed with line', role: 'Documentation', group: B, optional: true },
  { n: 11, name: 'MBL and HBL drafts received', role: 'Documentation', group: B },
  { n: 12, name: 'SI checked against HBL draft', role: 'Documentation', group: B },
  { n: 13, name: 'Customer approves HBL draft', role: 'Customer', group: B },
  { n: 14, name: 'Shipping bill and LEO by CHA', role: 'Customer and partners', group: A },
  { n: 15, name: 'On board, sailed', role: 'Operations', group: A },
  { n: 16, name: 'ETA at destination confirmed', role: 'Operations', group: A },
  { n: 17, name: 'Pre-alert to destination agent', role: 'Documentation', group: A },
  { n: 18, name: 'Line freight and local invoices received', role: 'Accounts', group: I },
  { n: 19, name: 'Freight invoice to customer, USD, no GST', role: 'Accounts', group: I },
  { n: 20, name: 'Local invoice to customer, INR with 18% GST', role: 'Accounts', group: I },
  { n: 21, name: 'Draft pushed to Zoho Books', role: 'Accounts', group: I },
  { n: 22, name: 'Payment received, before final BL on prepaid', role: 'Accounts', group: I },
  { n: 23, name: 'Final HBL released, original or telex', role: 'Documentation', group: I },
  { n: 24, name: 'Agent SOA for the month', role: 'Admin', group: I, adminApproves: true },
  { n: 25, name: 'Close shipment', role: 'Admin', group: I, adminApproves: true },
]

export const specFor = (type: string | null | undefined): SpecStep[] => (type === 'Import' ? IMPORT_STEPS : type === 'Export' ? EXPORT_STEPS : [])

/** Role and group of each step code in today's master (0272). New T4 codes fall back on owner_role and the step's place in the list. */
const CODE_META: Record<string, { role: LcRole; group: LcGroup }> = {
  imp_request: { role: 'Sales', group: B },
  imp_booking_confirmed: { role: 'Operations', group: B },
  imp_bl_draft: { role: 'Documentation', group: B },
  imp_bl_confirm: { role: 'Customer', group: B },
  // 0732 (12 Dec, Siddharth 19 + 20): two new import booking steps, and Stuffing done opens Arrival and containers
  imp_bl_final: { role: 'Documentation', group: B },
  imp_freight_cert: { role: 'Documentation', group: B },
  imp_stuffing: { role: 'Operations', group: A },
  imp_on_board: { role: 'Operations', group: A },
  imp_pol_eta: { role: 'Operations', group: A },
  imp_job_order: { role: 'Operations', group: A },
  // RKS change 11 (19 Dec, SQL 1590): optional, ticked from Bookings > BL pending
  imp_obl_received: { role: 'Documentation', group: A },
  // SQL 2130 (Ameya, 19 Dec): optional; while ticked the booking shows as on hold by agent on Home and Bookings > Release BL / on hold
  imp_agent_hold: { role: 'Documentation', group: A },
  // SQL 2420 (Ameya, 21 Dec): Filed on Odex, due 11 days before ETA at POD; the Home and Bookings Odex card waits on it
  imp_odex_filing: { role: 'Documentation', group: A },
  imp_odex: { role: 'Documentation', group: A },
  imp_arrival_notice: { role: 'Documentation', group: A },
  imp_do_received: { role: 'Documentation', group: A },
  imp_cha: { role: 'Customer and partners', group: A },
  imp_discharged: { role: 'Operations', group: A },
  // final decisions 14 Dec (SQL 1121): only on bookings whose FPOD differs from POD; free days count from it there
  imp_fpod_arrived: { role: 'Operations', group: A },
  imp_do_release_cha: { role: 'Documentation', group: A },
  imp_port_in: { role: 'Operations', group: A },
  imp_port_out: { role: 'Operations', group: A },
  imp_cfs_in: { role: 'Operations', group: A },
  imp_cfs_out: { role: 'Operations', group: A },
  imp_empty_drop: { role: 'Operations', group: A },
  imp_line_freight_inv: { role: 'Accounts', group: I },
  imp_line_local_inv: { role: 'Accounts', group: I },
  imp_cust_freight_inv: { role: 'Accounts', group: I },
  imp_cust_local_inv: { role: 'Accounts', group: I },
  imp_payment: { role: 'Accounts', group: I },
  imp_close: { role: 'Admin', group: I },
  exp_request: { role: 'Sales', group: B },
  exp_line_confirmed: { role: 'Operations', group: B },
  exp_etd_vessel: { role: 'Operations', group: B },
  exp_empty_pickup: { role: 'Operations', group: A },
  exp_stuffing: { role: 'Operations', group: A },
  exp_sb: { role: 'Customer and partners', group: A },
  exp_si: { role: 'Customer', group: B },
  exp_vgm: { role: 'Documentation', group: B },
  exp_bl_draft: { role: 'Documentation', group: B },
  exp_bl_approved: { role: 'Customer', group: B },
  exp_gate_in: { role: 'Operations', group: A },
  exp_leo: { role: 'Customer and partners', group: A },
  exp_sailed: { role: 'Operations', group: A },
  exp_bl_released: { role: 'Documentation', group: I },
  // Siddharth, 21 Dec (SQL 2432): the customer releases the BL after it is issued; open exports without it show on Home
  exp_cust_bl_released: { role: 'Customer', group: I },
  exp_pre_alert: { role: 'Documentation', group: A },
  exp_line_freight_inv: { role: 'Accounts', group: I },
  exp_line_local_inv: { role: 'Accounts', group: I },
  exp_freight_invoice: { role: 'Accounts', group: I },
  exp_local_invoice: { role: 'Accounts', group: I },
  exp_payment: { role: 'Accounts', group: I },
  exp_empty_return: { role: 'Operations', group: A },
  exp_close: { role: 'Admin', group: I },
}

/** Export-only steps that today's import list still carries (issue: "Import bookings list export steps"). Never shown on an import. */
const EXPORT_ONLY_ON_IMPORT = /stuff|(^|_)si(_|$)|\bsi draft\b|\bsi confirmed\b|shipping instruction/i

export interface StepLike {
  id: string
  name: string
  code?: string | null
  direction?: string
  seq: number
  optional?: boolean
  active?: boolean
  is_closing?: boolean
  owner_role?: string | null
  invoicing?: boolean
  /** SQL 2215: 1 to 8 on RKS's lists; none on Kinetic's (old three groups there) */
  phase?: number | null
}

/**
 * SQL 2215 (Ameya 20 Dec: "proceed with the 8 phases thingy, just dont remove any steps"): RKS's steps in 8 phases, in time order.
 * The phase number is on each step in the master; these are the names shown. Billing runs alongside the other phases.
 */
export const PHASE_NAMES: Record<'Import' | 'Export', string[]> = {
  Import: ['Booking', 'Documents', 'Sailing', 'Arrival', 'DO and CHA', 'Containers out', 'Billing', 'Close'],
  Export: ['Booking', 'Containers', 'Documents', 'Customs and gate-in', 'Sailing', 'BL release', 'Billing', 'Close'],
}
export const phaseName = (type: string | null | undefined, n: number) => PHASE_NAMES[type === 'Export' ? 'Export' : 'Import'][n - 1] ?? `Phase ${n}`

/** This booking's own list: its direction only, and on an import no SI step (Stuffing done is shown since 12 Dec). */
/**
 * F43 + F60 (Siddharth): screen names and places that differ from the master. "Containers discharged at FPOD" reads "Discharged at POD";
 * the sailing step reads "On board / sailed" and, on an import, comes at the end of the sailing block (after POL ETA confirmed).
 * The master rows are unchanged; only what the screens show.
 */
const DISPLAY_NAME: Record<string, string> = { imp_discharged: 'Port in', imp_on_board: 'On board / sailed', exp_sailed: 'On board / sailed' }
const DISPLAY_SEQ: Record<string, number> = { imp_on_board: 65 }
export const stepDisplayName = (code: string | null | undefined, name: string) => (code && DISPLAY_NAME[code]) || name

export function ownSteps<T extends StepLike>(steps: T[], type: string | null | undefined): T[] {
  return steps
    .filter((s) => !s.direction || !type || s.direction === type)
    // 12 Dec (Siddharth 20): imports do show "Stuffing done" (imp_stuffing); the other export-only steps stay off
    .filter((s) => type !== 'Import' || s.code === 'imp_stuffing' || !(EXPORT_ONLY_ON_IMPORT.test(s.code ?? '') || EXPORT_ONLY_ON_IMPORT.test(s.name)))
    // SQL 2215: a step with a phase (RKS) is already named and placed in the master ("Containers discharged at POD", On board after POL ETA)
    .map((s) => (s.phase == null && s.code && (DISPLAY_NAME[s.code] || DISPLAY_SEQ[s.code]) ? { ...s, name: stepDisplayName(s.code, s.name), seq: DISPLAY_SEQ[s.code] ?? s.seq } : s))
    .sort((a, b) => a.seq - b.seq)
}

const ROLES: LcRole[] = ['Customer', 'Sales', 'Admin', 'Operations', 'Documentation', 'Accounts', 'Customer and partners']
export function stepRole(s: StepLike): LcRole {
  if (s.is_closing) return 'Admin'
  const owner = ROLES.find((r) => r.toLowerCase() === String(s.owner_role ?? '').toLowerCase())
  return (s.code && CODE_META[s.code]?.role) || owner || (s.invoicing ? 'Accounts' : 'Operations')
}
export function stepGroup(s: StepLike, index: number, count: number): LcGroup {
  if (s.code && CODE_META[s.code]) return CODE_META[s.code].group
  if (s.is_closing || s.invoicing) return I
  return index < count / 3 ? B : index < (count * 2) / 3 ? A : I
}
/** The step name without a trailing "(optional)", so the word is shown once (issue: "(optional)optional"). */
export const cleanStepName = (name: string) => name.replace(/\s*\(optional\)\s*$/i, '').replace(/\s*optional\s*$/i, '').trim()

/** Next action everywhere: the first unticked required step of this booking's own list. */
export function nextOpenStep<T extends StepLike>(steps: T[], type: string | null | undefined, done: Set<string>): T | null {
  return ownSteps(steps, type).filter((s) => s.active !== false && !s.optional).find((s) => !done.has(s.id)) ?? null
}
