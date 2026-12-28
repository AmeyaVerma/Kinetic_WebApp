import { viewingPortal } from '../../lib/portalView'
import type { DataRequest } from '../../lib/dataRequests'
import { supabase } from '../../lib/supabaseClient'
import { REQUEST_FILES_PER_MESSAGE, requestFileProblem, requestFilePath, parseFiles, type PortalFile } from '../../lib/portalFiles'
import { parseProfile, kycFilePath, type PortalProfile } from '../../lib/portalProfile'
export { REQUEST_FILES_PER_MESSAGE, REQUEST_FILE_TYPES, requestFileProblem, type PortalFile } from '../../lib/portalFiles'

/**
 * Calls every portal uses, whichever company and kind (RKS customer, Kinetic customer, Kinetic agent):
 * requests and messages (SQL 1203), notifications (0175, fed by 1207) and the portal login's own role (1204).
 * Before a file is applied its function is missing; the pages then say the feature is not switched on yet.
 */
type Row = Record<string, unknown>
const s = (v: unknown) => (v == null ? null : String(v))
const b = (v: unknown) => v === true
export const missingFn = (msg: string) => /could not find the function|does not exist|PGRST202|PGRST205/i.test(msg)

// ── Role (1204) ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** The role in the signed-in company; Admin when the call is missing (before 1204, every old login acted as Admin or Booker). */
export async function loadPortalRole(): Promise<string> {
  const { data, error } = await supabase.rpc('portal_role')
  if (error || data == null) return 'Admin'
  return String(data)
}

/** The company the portal login is signed in to (the header from 1200 decides it). Used for file paths. */
export async function loadPortalTenant(): Promise<string | null> {
  const { data, error } = await supabase.rpc('auth_tenant_id')
  return error || !data ? null : String(data)
}

// ── Requests (1203) ──────────────────────────────────────────────────────────────────────────────────────────────────
export interface PortalThread { id: string; topic: string; status: 'Open' | 'Closed'; bookingRef: string | null; updatedAt: string; lastFromPortal: boolean; messages: number }
export interface PortalThreadMessage { id: string; fromPortal: boolean; authorName: string; body: string; files: PortalFile[]; createdAt: string }

export const REQUESTS_NOT_ON = 'Requests are not switched on yet.'
export const REQUEST_FILE_BUCKET = 'portal-request-files'
export async function uploadRequestFiles(tenantId: string, threadId: string, files: File[], internal = false, tds = false): Promise<PortalFile[]> {
  if (files.length > REQUEST_FILES_PER_MESSAGE) throw new Error(`Attach up to ${REQUEST_FILES_PER_MESSAGE} files to one message.`)
  const out: PortalFile[] = []
  for (const [i, f] of files.entries()) {
    const problem = requestFileProblem(f)
    if (problem) throw new Error(problem)
    const path = requestFilePath(tenantId, threadId, f.name, internal, Date.now() + i)
    if (tds) { // 28 Dec (SQL 4014): only a TDS letter is sent as one
      const a = await (await import('../../lib/tdsLetter')).checkTdsLetter(f, path, {})
      if (!a.ok) throw new Error(`${f.name} was not sent. ${a.why ?? 'This is not the TDS declaration.'}`)
    }
    const up = await supabase.storage.from(REQUEST_FILE_BUCKET).upload(path, f, { contentType: f.type })
    if (up.error) throw new Error(`Could not upload ${f.name}: ${up.error.message}`)
    out.push({ path, name: f.name, type: f.type, size: f.size })
  }
  return out
}

/** Rule 25 (SQL 3803): notes what was opened or downloaded. Never in the way of the screen; not sent while an Admin views as the customer. */
export function notePortal(action: 'Signed in' | 'Opened shipment' | 'Opened HBL draft' | 'Downloaded', ref?: string | null) {
  if (!viewingPortal()) void Promise.resolve(supabase.rpc('portal_log', { p_action: action, p_ref: ref ?? null })).catch(() => undefined)
}

export async function openRequestFile(path: string): Promise<void> {
  const { data, error } = await supabase.storage.from(REQUEST_FILE_BUCKET).createSignedUrl(path, 120)
  if (error || !data?.signedUrl) throw new Error(error?.message ?? 'Could not open the file.')
  window.open(data.signedUrl, '_blank', 'noopener')
}

export async function loadThreads(): Promise<PortalThread[]> {
  const { data, error } = await supabase.rpc('portal_threads_list')
  if (error) throw new Error(missingFn(error.message) ? REQUESTS_NOT_ON : error.message)
  return ((data ?? []) as Row[]).map((t) => ({
    id: String(t.id), topic: String(t.topic ?? ''), status: t.status === 'Closed' ? 'Closed' : 'Open', bookingRef: s(t.booking_ref),
    updatedAt: String(t.updated_at ?? ''), lastFromPortal: b(t.last_from_portal), messages: Number(t.messages ?? 0),
  }))
}
export async function loadThreadMessages(threadId: string): Promise<PortalThreadMessage[]> {
  const { data, error } = await supabase.rpc('portal_thread_messages_list', { p_thread: threadId })
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((m) => ({
    id: String(m.id), fromPortal: b(m.from_portal), authorName: String(m.author_name ?? ''), body: String(m.body ?? ''),
    files: parseFiles(m.files), createdAt: String(m.created_at ?? ''),
  }))
}
/** Files go up first under a new thread id, then the thread is made with that id. */
export async function newThread(tenantId: string, ref: string, topic: string, body: string, files: File[] = []): Promise<string> {
  const id = crypto.randomUUID()
  const uploaded = files.length ? await uploadRequestFiles(tenantId, id, files) : []
  const { data, error } = await supabase.rpc('portal_new_thread', { p_ref: ref || null, p_topic: topic, p_body: body, p_files: uploaded, p_id: id })
  if (error) throw new Error(missingFn(error.message) ? REQUESTS_NOT_ON : error.message)
  return String(data)
}
export async function replyThread(tenantId: string, threadId: string, body: string, files: File[] = []): Promise<void> {
  // an answer to our asking for the TDS declaration: only that is taken
  const tds = files.length > 0 && /^TDS (declaration|certificate|letter)/i.test((await loadDocAsks().catch(() => [])).find((a) => a.threadId === threadId && a.status === 'Open')?.docType ?? '')
  const uploaded = files.length ? await uploadRequestFiles(tenantId, threadId, files, false, tds) : []
  const { error } = await supabase.rpc('portal_reply', { p_thread: threadId, p_body: body, p_files: uploaded })
  if (error) throw new Error(error.message)
}

// ── Documents asked from the portal (1213) ───────────────────────────────────────────────────────────────────────────
/** Open: nothing sent yet. Sent: the portal replied with a file and staff have not checked it. Done: staff marked it received. */
export interface DocAsk { id: string; threadId: string; docType: string; ref: string | null; dueOn: string | null; status: 'Open' | 'Sent' | 'Done'; createdAt: string; /** an SI as the customer typed it (Kinetic) */ form: Record<string, unknown> | null }
export const SI_PAPER = 'Shipping instructions (SI)'
export const openAsks = (asks: DocAsk[]) => asks.filter((a) => a.status === 'Open')
/** Before 1213 the call is missing; the page then simply shows no asks. */
export async function loadDocAsks(): Promise<DocAsk[]> {
  const { data, error } = await supabase.rpc('portal_my_doc_asks')
  if (error) { if (missingFn(error.message)) return []; throw new Error(error.message) }
  return ((data ?? []) as Row[]).map((a) => ({
    id: String(a.id), threadId: String(a.thread_id), docType: String(a.doc_type ?? ''), ref: s(a.ref), dueOn: s(a.due_on),
    status: a.status === 'Done' ? 'Done' : a.status === 'Sent' ? 'Sent' : 'Open', createdAt: String(a.created_at ?? ''), form: (a.form ?? null) as DocAsk['form'],
  }))
}

// ── Notifications (0175 table; rows for portal logins come from 1207) ──────────────────────────────────────────────────
export interface PortalNotice { id: string; type: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }
export async function loadNotices(): Promise<PortalNotice[]> {
  const { data, error } = await supabase.from('notifications').select('id, type, title, body, link, read_at, created_at').order('created_at', { ascending: false }).limit(200)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((n) => ({ id: String(n.id), type: String(n.type ?? ''), title: String(n.title ?? ''), body: s(n.body), link: s(n.link), readAt: s(n.read_at), createdAt: String(n.created_at ?? '') }))
}
/** How many are unread, for the bell. 0 when it cannot be read: a missing count must never block the page. */
export async function countUnreadNotices(): Promise<number> {
  if (viewingPortal()) return 0 // they would be the Admin's own
  const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
  return error ? 0 : count ?? 0
}
/** Sent after notices are marked read, so the bell counts again. */
export const NOTICES_READ = 'portal-notices-read'
/** Marks only the given notices, so notices from another company the same person uses stay unread. */
export async function markNoticesRead(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const { error } = await supabase.rpc('notifications_mark_read', { p_ids: ids })
  if (error) throw new Error(error.message)
  window.dispatchEvent(new Event(NOTICES_READ))
}

// ── Company profile, KYC, people, email settings and saved parties (1207, 1209) ────────────────────────────────────────
export const PROFILE_NOT_ON = 'The company profile is not switched on yet.'
export const KYC_BUCKET = 'party-documents'

export async function loadProfile(): Promise<PortalProfile> {
  const { data, error } = await supabase.rpc('portal_profile')
  if (error) throw new Error(missingFn(error.message) ? PROFILE_NOT_ON : error.message)
  return parseProfile(data)
}

/** The file goes up to <party>/portal/ first; the paper is recorded only once the file is there. A failed record removes the file. */
export async function addKycPaper(partyId: string, file: File, name: string, kind: string, expiresOn: string): Promise<void> {
  const bad = requestFileProblem(file)
  if (bad) throw new Error(bad)
  const path = kycFilePath(partyId, file.name)
  const { error: upErr } = await supabase.storage.from(KYC_BUCKET).upload(path, file, { contentType: file.type || undefined })
  if (upErr) throw new Error(upErr.message)
  const { error } = await supabase.rpc('portal_kyc_add', { p_path: path, p_name: name, p_kind: kind || null, p_expires: expiresOn || null })
  if (error) {
    await supabase.storage.from(KYC_BUCKET).remove([path])
    throw new Error(missingFn(error.message) ? PROFILE_NOT_ON : error.message)
  }
}
export async function openKycPaper(path: string): Promise<void> {
  const { data, error } = await supabase.storage.from(KYC_BUCKET).createSignedUrl(path, 120)
  if (error || !data?.signedUrl) throw new Error(error?.message ?? 'Could not open the file.')
  window.open(data.signedUrl, '_blank', 'noopener')
}

export async function invitePerson(name: string, email: string, role: string): Promise<void> {
  const { error } = await supabase.rpc('portal_invite', { p_name: name, p_email: email, p_role: role })
  if (error) throw new Error(missingFn(error.message) ? PROFILE_NOT_ON : error.message)
}

export interface EmailPref { type: string; label: string; email: boolean }
export async function loadEmailPrefs(): Promise<EmailPref[]> {
  const { data, error } = await supabase.rpc('portal_email_prefs')
  if (error) throw new Error(missingFn(error.message) ? 'Email settings are not switched on yet.' : error.message)
  return ((data ?? []) as Row[]).map((p) => ({ type: String(p.type), label: String(p.label ?? p.type), email: b(p.email) }))
}
export async function setEmailPref(type: string, email: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_portal_email_pref', { p_type: type, p_email: email })
  if (error) throw new Error(error.message)
}

/** kr/023: requests to see, correct or delete what the company keeps about this person (SQL 4008). Null: not on this database yet. */
export async function loadDataRequests(): Promise<DataRequest[] | null> {
  const { data, error } = await supabase.from('data_requests').select('*').order('no', { ascending: false })
  return error ? null : ((data ?? []) as DataRequest[])
}
export async function askDataRequest(kind: DataRequest['kind'], body: string): Promise<{ no: number; due_on: string }> {
  const { data, error } = await supabase.rpc('portal_data_request', { p_kind: kind, p_body: body })
  if (error) throw new Error(error.message)
  return data as { no: number; due_on: string }
}

export interface SavedParty { id: string; role: string; name: string; address: string | null; contact: string | null; email: string | null; phone: string | null; taxId: string | null }
export const SAVED_PARTY_ROLES = ['Shipper', 'Consignee', 'Notify party'] as const
export async function loadSavedParties(): Promise<SavedParty[]> {
  const { data, error } = await supabase.rpc('portal_saved_parties_list')
  if (error) throw new Error(missingFn(error.message) ? PROFILE_NOT_ON : error.message)
  return ((data ?? []) as Row[]).map((p) => ({ id: String(p.id), role: String(p.role), name: String(p.name ?? ''), address: s(p.address), contact: s(p.contact), email: s(p.email), phone: s(p.phone), taxId: s(p.tax_id) }))
}
export async function saveSavedParty(p: Omit<SavedParty, 'id'> & { id: string | null }): Promise<void> {
  const { error } = await supabase.rpc('portal_saved_party_save', {
    p_id: p.id, p_role: p.role, p_name: p.name, p_address: p.address ?? '', p_contact: p.contact ?? '', p_email: p.email ?? '', p_phone: p.phone ?? '', p_tax_id: p.taxId ?? '',
  })
  if (error) throw new Error(error.message)
}
export async function deleteSavedParty(id: string): Promise<void> {
  const { error } = await supabase.rpc('portal_saved_party_delete', { p_id: id })
  if (error) throw new Error(error.message)
}
