import { supabase } from './supabaseClient'
import type { Approval } from './types'

/**
 * Approvals whose effect is carried out by a database function (BUG-003). The
 * function runs FIRST; only if it succeeds is the approval recorded as decided on
 * screen and in the queue. A refusal comes back as a message for the person
 * deciding and the approval stays Pending, so the screen can never say Approved
 * for a change that did not happen.
 *
 * Returns null when the approval has no server step (the store handles it).
 */
export async function runServerDecision(a: Approval, decision: 'Approved' | 'Rejected', reason?: string): Promise<{ error: string } | null> {
  const approve = decision === 'Approved'
  const pl = (a.payload ?? {}) as Record<string, unknown>
  let call: { fn: string; args: Record<string, unknown> } | null = null

  // P9 (SQL 1010): every Kinetic portal request, and a booking request raised from the Kinetic portal, is decided by one function
  if (isKlPortal(a)) call = { fn: 'kl_decide_portal_request', args: { p_approval: a.id, p_accept: approve, p_reason: approve ? null : reason ?? null } }
  else if (a.entityType === 'master_change' && approve) call = { fn: 'apply_master_change', args: { p_approval: a.id } }
  else if (a.entityType === 'agent_charges') call = { fn: 'decide_agent_charge_change', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'master_addition') call = { fn: 'decide_master_addition', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'booking_close') call = { fn: 'decide_booking_close', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'booking_reopen') call = { fn: 'decide_booking_reopen', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'invoice_identity') call = { fn: 'decide_invoice_identity', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'soa_reopen') call = { fn: 'decide_soa_reopen', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'statement_reopen') call = { fn: 'decide_statement_reopen', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'soa_no_carry') call = { fn: 'decide_soa_no_carry', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  else if (a.entityType === 'booking_change' && approve) call = { fn: 'approve_booking_change', args: { p_approval: a.id } }
  else if (a.entityType === 'booking_hold' && approve) call = { fn: 'approve_booking_hold', args: { p_approval: a.id } }
  else if (a.entityType === 'booking_resume' && approve) call = { fn: 'approve_booking_resume', args: { p_approval: a.id } }
  else if (a.entityType === 'booking_reuse' && approve) call = { fn: 'approve_booking_reuse', args: { p_approval: a.id } }
  else if (a.entityType === 'booking_delete' && approve) call = { fn: 'approve_booking_delete', args: { p_approval: a.id } }
  else if (a.entityType === 'credit_note' && approve) call = { fn: 'apply_invoice_change', args: { p_approval: a.id } }
  else if (a.entityType === 'amendment_request' && typeof pl.bookingAmendmentId === 'string') {
    call = { fn: 'decide_booking_amendment', args: { p_amendment: pl.bookingAmendmentId, p_approve: approve, p_reason: approve ? null : reason } }
  } else if (a.entityType === 'portal_account' && typeof pl.loginRequestId === 'string') {
    call = { fn: 'decide_login_request', args: { p_request: pl.loginRequestId, p_approve: approve, p_reason: approve ? null : reason } }
  } else if (a.entityType === 'quotation_margin' && typeof pl.quotationId === 'string') {
    call = { fn: 'decide_quotation_margin', args: { p_id: pl.quotationId, p_approve: approve, p_reason: approve ? null : reason } }
  } else if (a.entityType === 'identity_change' && typeof pl.identityChangeId === 'string') {
    call = { fn: 'decide_identity_change', args: { p_id: pl.identityChangeId, p_approve: approve, p_reason: approve ? null : reason } }
  } else if (a.entityType === 'credit_hold' && typeof pl.creditHoldId === 'string') {
    call = { fn: 'decide_credit_hold', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  } else if (a.entityType === 'discount' && typeof pl.invoiceDiscountId === 'string') {
    call = { fn: 'decide_invoice_discount', args: { p_approval: a.id, p_approve: approve, p_reason: approve ? null : reason } }
  } else if (a.entityType === 'discount' && typeof pl.discountFfId === 'string') {
    call = { fn: 'decide_discount', args: { p_approval: a.id, p_approve: approve, p_reason: approve ? null : reason } }
  } else if (a.entityType === 'invoice_release' && typeof pl.invoiceReleaseId === 'string') {
    call = { fn: 'decide_invoice_release', args: { p_approval: a.id, p_approve: approve, p_reason: reason ?? null } }
  } else if (a.entityType === 'repair_estimate' && typeof pl.job === 'string' && a.entityId) {
    // Kinetic M&R (1008): the job moves with the decision; approving needs every line amount entered
    call = { fn: 'kl_mnr_decide', args: { p_estimate: a.entityId, p_decision: approve ? 'approve' : 'reject', p_reason: approve ? null : reason ?? null } }
  } else if (a.entityType === 'vendor_bill_variance' && typeof pl.vendorBillId === 'string' && pl.purchaseInvoice === true) {
    call = { fn: 'decide_purchase_invoice', args: { p_bill: pl.vendorBillId, p_approve: approve, p_reason: approve ? null : reason } }
  } else if (a.entityType === 'vendor_bill_variance' && typeof pl.vendorBillId === 'string') {
    call = { fn: 'decide_vendor_bill_variance', args: { p_bill: pl.vendorBillId, p_approve: approve, p_reason: approve ? null : reason } }
  }
  if (!call) return null
  const { error } = await supabase.rpc(call.fn, call.args)
  return error ? { error: error.message } : null
}

/** A Kinetic portal request (SQL 1010). */
function isKlPortal(a: Approval): boolean {
  return a.entityType.startsWith('portal_') && a.entityType !== 'portal_account' || (a.entityType === 'booking_request' && (a.payload as Record<string, unknown> | null)?.kl_portal === true)
}

/** True when this approval's decision has a server step. */
export function hasServerDecision(a: Approval, decision: 'Approved' | 'Rejected'): boolean {
  const pl = (a.payload ?? {}) as Record<string, unknown>
  if (a.entityType === 'agent_charges' || a.entityType === 'master_addition' || a.entityType === 'invoice_identity' || a.entityType === 'booking_close' || a.entityType === 'booking_reopen' || a.entityType === 'soa_reopen' || a.entityType === 'statement_reopen' || a.entityType === 'soa_no_carry') return true
  if ((a.entityType === 'master_change' || a.entityType === 'credit_note' || a.entityType === 'booking_delete' || a.entityType === 'booking_change' || a.entityType === 'booking_resume' || a.entityType === 'booking_hold' || a.entityType === 'booking_reuse') && decision === 'Approved') return true
  if (isKlPortal(a)) return true
  return (
    (a.entityType === 'amendment_request' && typeof pl.bookingAmendmentId === 'string') ||
    (a.entityType === 'portal_account' && typeof pl.loginRequestId === 'string') ||
    (a.entityType === 'quotation_margin' && typeof pl.quotationId === 'string') ||
    (a.entityType === 'vendor_bill_variance' && typeof pl.vendorBillId === 'string') ||
    (a.entityType === 'identity_change' && typeof pl.identityChangeId === 'string') ||
    (a.entityType === 'credit_hold' && typeof pl.creditHoldId === 'string') ||
    (a.entityType === 'discount' && (typeof pl.discountFfId === 'string' || typeof pl.invoiceDiscountId === 'string')) ||
    (a.entityType === 'invoice_release' && typeof pl.invoiceReleaseId === 'string') ||
    (a.entityType === 'repair_estimate' && typeof pl.job === 'string' && !!a.entityId)
  )
}

/** Releasing a credit hold or an invoice needs the person to say why, so approving asks for a reason too. */
export function needsApproveReason(a: Approval): boolean {
  const pl = (a.payload ?? {}) as Record<string, unknown>
  return (a.entityType === 'credit_hold' && typeof pl.creditHoldId === 'string') || (a.entityType === 'invoice_release' && typeof pl.invoiceReleaseId === 'string')
}
