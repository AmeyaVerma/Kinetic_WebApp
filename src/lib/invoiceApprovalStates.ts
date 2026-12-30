import { supabase } from './supabaseClient'

/** RKS invoice approvals (SQL 2660): the plain reader, apart from the screens' hooks, so the invoice PDF can use it too. */
export type ApprovalKind = 'Proforma' | 'Tax Invoice' | 'Credit Note' | 'Debit Note'
export interface ApprovalPerson { step: number; name: string; decision: 'Approved' | 'Rejected' | null; comment: string | null; at: string | null; /** SQL 4044: who gave it, when it was given for this approver */ by?: string | null }
export interface ApprovalRequest {
  id: string; invoice_id: string; doc_kind: ApprovalKind; status: 'Waiting' | 'Approved' | 'Rejected' | 'Changed' | 'Withdrawn'; step: number
  /** what the approver opened: the database refuses a decision on anything else */
  seen: string
  ref: string | null; party: string | null; currency: string; total: number; invoice_date: string | null; ff_id: string | null; booking: string | null
  sent_by: string | null; sent_by_me: boolean; sent_note: string | null; sent_at: string; closed_at: string | null
  final: boolean; final_error: string | null; for_me: boolean; latest: boolean; people: ApprovalPerson[]
  /** SQL 2840: the Final Checker (Capt. Khurana) while the two checkers are not done: may read and comment, not decide. */
  can_comment?: boolean; /** SQL 2930: he approved it ahead; final by itself once both checkers approve */ pre_at?: string | null; comments?: { name: string; comment: string; at: string }[]
  /** SQL 3313: this person may take it back to change it, also once approved; it was sent before, so what changed can be shown; the Final Checker's name while a stand-in decides for him (admins) */
  may_take_back?: boolean; resent?: boolean; stand_in_for?: string | null
  /** SQL 4044: the approvers this person may decide for now, by step (Siddharth only) */
  may_for?: number[] | null
}
/** What the approvals screen needs to know of a request, whatever is approved: an invoice, or a House BL (lib/blApprovals.ts). */
export type ApprovalBase = Pick<ApprovalRequest, 'id' | 'status' | 'seen' | 'ref' | 'party' | 'booking' | 'sent_by' | 'sent_by_me' | 'sent_note' | 'sent_at' | 'closed_at' | 'for_me' | 'latest' | 'people' | 'pre_at' | 'comments' | 'resent'>
/** hold: this document may not go out as it stands. needs_final: it needs the approvals before it can be made final. */
export interface ApprovalState { invoice_id: string; hold: boolean; needs_final: boolean; request: ApprovalRequest | null }
export async function approvalStates(ids: string[]): Promise<Map<string, ApprovalState>> {
  if (!ids.length) return new Map()
  const { data, error } = await supabase.rpc('rks_invoice_approval_states', { p_ids: ids })
  if (error || !Array.isArray(data)) return new Map()
  return new Map((data as ApprovalState[]).map((s) => [s.invoice_id, s]))
}
/** The status of the latest request; null when it was never sent, undefined when it could not be read. */
export const askedOf = (m: Map<string, ApprovalState>, id: string): string | null | undefined => (m.has(id) ? m.get(id)?.request?.status ?? null : undefined)
