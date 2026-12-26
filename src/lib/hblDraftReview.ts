import { supabase } from './supabaseClient'
import { setPortalVisible } from './ffDocs'
import { fetchDownloadUrl } from './portalDownload'

/**
 * W3: HBL draft approval in the customer portal (migration 0650).
 * Staff send an HBL draft to the portal; the booking party's portal login approves it or asks for a correction;
 * the booking keeps who answered and when (Documents, History) and staff get a bell notification.
 * Until 0650 is applied the send still shows the draft on the portal (the old toggle) and says approval tracking is not on yet.
 */

export type ReviewStatus = 'Waiting' | 'Approved' | 'Correction' | 'Withdrawn'

export interface HblDraftReview {
  id: string
  doc_file_id: string
  version: number
  sent_at: string
  sent_by_name: string | null
  status: ReviewStatus
  decided_at: string | null
  decided_by_name: string | null
  decided_by_party: string | null
  correction: string | null
  withdrawn_at: string | null
  withdrawn_by_name: string | null
  /** SQL 3800: 'Mail' when staff ticked "Customer confirmed on mail"; recorded_by_name is who ticked. */
  decided_via?: 'Portal' | 'Mail' | null
  recorded_by_name?: string | null
}

export interface PortalHblDraft {
  id: string
  booking_ref: string
  pol: string | null
  pod: string | null
  version: number
  file_name: string
  sent_at: string
  status: ReviewStatus
  decided_at: string | null
  decided_by_name: string | null
  correction: string | null
  can_open: boolean
  can_answer: boolean
  /** Approved already, HBL not issued yet: a correction can still be asked (SQL 3802). */
  can_correct?: boolean
}

// Siddharth 70: plain words on screen (it waits for database update 0650; the number stays in the code, not on the page)
export const NEEDS_0650 = 'Tracking the customer\'s approval is not switched on yet.'

/** A function that is not in the database yet (migration not applied). */
const missing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === '42P01' || /could not find the function|does not exist/i.test(e.message ?? ''))

/** Send the HBL draft to the customer portal and open a review. Returns a message for the page. */
export async function sendHblDraftToPortal(fileId: string): Promise<{ ok: boolean; message: string }> {
  const { error } = await supabase.rpc('rks_send_hbl_draft_to_portal', { p_file: fileId })
  if (!error) return { ok: true, message: 'Sent to the customer portal. The customer can now approve it or ask for a correction. The ERP sends no email, so tell the customer yourself.' }
  if (missing(error)) {
    const err = await setPortalVisible(fileId, true)
    return err ? { ok: false, message: err } : { ok: true, message: `HBL draft is now on the customer portal. ${NEEDS_0650}` }
  }
  return { ok: false, message: error.message }
}

/** Staff: tick or untick "Customer confirmed on mail" (SQL 3800). Returns an error message, or null. */
export async function tickHblDraftMail(fileId: string, confirmed: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('rks_hbl_draft_mail_tick', { p_file: fileId, p_confirmed: confirmed })
  return !error ? null : missing(error) ? 'This tick is not switched on yet.' : error.message
}

/** Take the HBL draft off the portal; a review still waiting on it is withdrawn. */
export async function hideHblDraftFromPortal(fileId: string): Promise<{ ok: boolean; message: string }> {
  const { error } = await supabase.rpc('rks_hide_hbl_draft_from_portal', { p_file: fileId })
  if (!error) return { ok: true, message: 'HBL draft taken off the customer portal.' }
  if (missing(error)) {
    const err = await setPortalVisible(fileId, false)
    return err ? { ok: false, message: err } : { ok: true, message: 'HBL draft hidden from the customer portal.' }
  }
  return { ok: false, message: error.message }
}

/** Staff: every review of one booking, newest first. null = 0650 not applied. */
export async function listHblDraftReviews(ffId: string): Promise<HblDraftReview[] | null> {
  const { data, error } = await supabase.rpc('rks_hbl_draft_reviews', { p_ff: ffId })
  if (error) return missing(error) ? null : []
  return (data as HblDraftReview[]) ?? []
}

/** Portal: HBL drafts sent to this customer. null = 0650 not applied. */
export async function listPortalHblDrafts(): Promise<PortalHblDraft[] | null> {
  const { data, error } = await supabase.rpc('rks_portal_hbl_drafts')
  if (error) return missing(error) ? null : []
  return (data as PortalHblDraft[]) ?? []
}

/** Portal: approve, or ask for a correction (text required). Returns an error message, or null. */
export async function decidePortalHblDraft(id: string, approve: boolean, correction?: string): Promise<string | null> {
  const { error } = await supabase.rpc('rks_portal_decide_hbl_draft', { p_review: id, p_approve: approve, p_correction: approve ? null : (correction ?? '').trim() })
  return error ? error.message : null
}

/** Portal: a short-lived link to view the draft (signed by the portal-download function). */
export function portalHblDraftUrl(id: string): Promise<string> {
  return fetchDownloadUrl({ hbl_draft_review_id: id })
}
