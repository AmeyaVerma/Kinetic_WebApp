import type { Approval, ApprovalEntityType } from './types'

/**
 * K8 (Kinetic): the Approvals page has five blocks, every request type sits in exactly one, and one function says how many requests are
 * waiting for THIS person to decide, so the block tab, Home, the sidebar badge, the top bar and the bell can never disagree.
 * RKS keeps its own tabs; nothing here is read for RKS.
 */
export type BlockKey = 'all' | 'money' | 'documentation' | 'mnr' | 'portal'
export const BLOCKS: { key: BlockKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'money', label: 'Money' },
  { key: 'documentation', label: 'Documentation' },
  { key: 'mnr', label: 'M&R' }, // repair estimates (M&R); MNR is box tracking
  { key: 'portal', label: 'Portal' },
]

const MONEY: string[] = ['booking_costing', 'invoice', 'mark_as_paid', 'credit_note', 'invoice_note', 'invoice_release', 'invoice_identity', 'vendor_bill_variance', 'detention_waiver_early', 'dnd_waiver', 'do_release', 'agent_charges', 'soa_reopen', 'statement_reopen', 'soa_no_carry', 'credit_hold', 'discount',
  // P9: a portal waiver or statement dispute is about money, so it sits here and is never bulk-approved
  'portal_waiver', 'portal_soa_dispute']
const MNR: string[] = ['repair_estimate']
const PORTAL: string[] = ['portal_account', 'booking_request', 'document_request',
  // P9 (SQL 1010): what customers and agents ask for on the Kinetic portal
  'portal_si', 'portal_vgm', 'portal_bl_approve', 'portal_bl_change', 'portal_waiver', 'portal_do_request', 'portal_payment_proof', 'portal_gate_event', 'portal_survey', 'portal_soa_dispute', 'portal_soa_confirm', 'portal_hbl_change']

/** Removed from the queue for good (the rules no longer allow them). Old rows stay in the database. */
export const HIDDEN_TYPES: string[] = ['booking_delete', 'quotation_margin']
/** Kept as a record; nobody decides them (staff cannot cost, only an Admin enters costing). */
export const RECORD_ONLY: string[] = ['booking_costing']
/** Money types are never bulk-approved: every decision is one request at a time. */
export const isMoneyType = (t: string) => MONEY.includes(t)
/** Types that always need a different Admin from the requester. */
export const SECOND_ADMIN: string[] = ['agent_charges', 'soa_reopen', 'statement_reopen', 'soa_no_carry']

export function blockOf(t: ApprovalEntityType | string): Exclude<BlockKey, 'all'> {
  if (MONEY.includes(t)) return 'money'
  if (MNR.includes(t)) return 'mnr'
  if (PORTAL.includes(t)) return 'portal'
  return 'documentation' // BL edits and amendments, booking field edits, FF edits, party documents, name/tax/bank, master changes, everything else
}

export const visibleApprovals = (all: Approval[]) => all.filter((a) => !HIDDEN_TYPES.includes(a.entityType))

/** The one count: pending, decidable, and not one this person raised and may not decide themselves. */
export function waitingForMe(all: Approval[], who: { name: string; canDecide: boolean; realAdmin: boolean }): Approval[] {
  if (!who.canDecide) return []
  const me = who.name.trim().toLowerCase()
  return visibleApprovals(all).filter((a) => a.status === 'Pending' && !RECORD_ONLY.includes(a.entityType)
    && !(me && a.requestedBy.trim().toLowerCase() === me && !(who.realAdmin && !SECOND_ADMIN.includes(a.entityType))))
}
