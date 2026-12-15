import { supabase } from '../../../lib/supabaseClient'
import type { CompanyKind } from '../../../lib/company'

/**
 * RKS customer portal reads (pack R02 to R07). Everything comes through the SQL 1201/1202 functions, which name their
 * columns, so no money, MBL, carrier, line or agent field can reach the screen. Before 1201 is applied the home call
 * fails and the old portal shows instead (ExternalPortal).
 */
export interface RksHome {
  tenantId: string
  companyCode: CompanyKind
  companyName: string
  partyName: string
  portalRole: 'Admin' | 'Booker' | 'Viewer' | string
  active: number
  waiting: number
  arrivingWeek: number
}

export interface RksShipmentRow {
  id: string
  ref: string
  direction: string | null
  mode: string
  customerReference: string | null
  origin: string | null
  portOfLoading: string | null
  destination: string | null
  fpod: string | null
  etd: string | null
  eta: string | null
  workflowStatus: string | null
  lcStage: string | null
  lcClosed: boolean
  onHold: boolean
  doIssued: boolean
  hblNo: string | null
  containerType: string | null
  numberOfContainers: string | null
  createdAt: string
  hblDraftWaiting: boolean
}

export interface RksDoc { id: string; bookingRef?: string; slot: string; version: number; fileName: string; publishedAt: string }

export interface RksShipmentDetail extends Omit<RksShipmentRow, 'createdAt' | 'containerType' | 'numberOfContainers'> {
  fpodEta: string | null
  vesselName: string | null
  voyageNo: string | null
  shipper: string | null
  consignee: string | null
  notifyParty: string | null
  commodity: string | null
  packages: string | null
  packageType: string | null
  grossWeightKg: string | null
  freeDays: number
  freeUntil: string | null
  containers: { containerNo: string; sizeType: string | null; sealNo: string | null }[]
  documents: RksDoc[]
}

export interface RksInvoice {
  id: string
  invoiceNo: string | null
  docKind: string
  bookingRef: string | null
  invoiceDate: string
  dueDate: string | null
  currency: string
  amount: number
  paidAt: string | null
  hasPdf: boolean
  reportedAt: string | null
}

type Row = Record<string, unknown>
const s = (v: unknown) => (v == null ? null : String(v))
const b = (v: unknown) => v === true

function toShipment(r: Row): RksShipmentRow {
  return {
    id: String(r.id), ref: String(r.ref), direction: s(r.direction), mode: String(r.mode ?? ''), customerReference: s(r.customer_reference),
    origin: s(r.origin), portOfLoading: s(r.port_of_loading), destination: s(r.destination), fpod: s(r.fpod), etd: s(r.etd), eta: s(r.eta),
    workflowStatus: s(r.workflow_status), lcStage: s(r.lc_stage), lcClosed: b(r.lc_closed), onHold: b(r.on_hold), doIssued: b(r.do_issued),
    hblNo: s(r.hbl_no), containerType: s(r.container_type), numberOfContainers: s(r.number_of_containers), createdAt: String(r.created_at ?? ''),
    hblDraftWaiting: b(r.hbl_draft_waiting),
  }
}

/** null: not an RKS-style customer portal login, or 1201 is not applied yet. */
export async function loadRksHome(): Promise<RksHome | null> {
  const { data, error } = await supabase.rpc('rks_portal_home')
  if (error || !data) return null
  const r = data as Row
  const code = String(r.company_code ?? '')
  if (code !== 'rks' && code !== 'kinetic' && code !== 'fedrex') return null
  return {
    tenantId: String(r.tenant_id ?? ''), companyCode: code, companyName: String(r.company_name ?? ''), partyName: String(r.party_name ?? ''),
    portalRole: String(r.portal_role ?? 'Admin'), active: Number(r.active ?? 0), waiting: Number(r.waiting ?? 0), arrivingWeek: Number(r.arriving_week ?? 0),
  }
}

export async function loadRksShipments(): Promise<RksShipmentRow[]> {
  const { data, error } = await supabase.rpc('rks_portal_shipments')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map(toShipment)
}

export async function loadRksShipment(ref: string): Promise<RksShipmentDetail | null> {
  const { data, error } = await supabase.rpc('rks_portal_shipment', { p_ref: ref })
  if (error) throw new Error(error.message)
  if (!data) return null
  const r = data as Row
  const base = toShipment(r)
  return {
    ...base,
    fpodEta: s(r.fpod_eta), vesselName: s(r.vessel_name), voyageNo: s(r.voyage_no), shipper: s(r.shipper), consignee: s(r.consignee),
    notifyParty: s(r.notify_party), commodity: s(r.commodity), packages: s(r.packages), packageType: s(r.package_type),
    grossWeightKg: s(r.gross_weight_kg), freeDays: Number(r.free_days ?? 0), freeUntil: s(r.free_until),
    containers: ((r.containers ?? []) as Row[]).map((c) => ({ containerNo: String(c.container_no), sizeType: s(c.size_type), sealNo: s(c.seal_no) })),
    documents: ((r.documents ?? []) as Row[]).map((d) => ({ id: String(d.id), slot: String(d.slot), version: Number(d.version ?? 1), fileName: String(d.file_name ?? ''), publishedAt: String(d.published_at ?? '') })),
  }
}

export async function loadRksDocuments(): Promise<RksDoc[]> {
  const { data, error } = await supabase.rpc('rks_portal_documents')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((d) => ({ id: String(d.id), bookingRef: String(d.booking_ref ?? ''), slot: String(d.slot), version: Number(d.version ?? 1), fileName: String(d.file_name ?? ''), publishedAt: String(d.published_at ?? '') }))
}

export async function loadRksInvoices(): Promise<RksInvoice[]> {
  const { data, error } = await supabase.rpc('rks_portal_invoices')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((i) => ({
    id: String(i.id), invoiceNo: s(i.invoice_no), docKind: String(i.doc_kind ?? ''), bookingRef: s(i.booking_ref), invoiceDate: String(i.invoice_date ?? ''),
    dueDate: s(i.due_date), currency: String(i.currency ?? 'INR'), amount: Number(i.amount ?? 0), paidAt: s(i.paid_at), hasPdf: b(i.has_pdf),
    reportedAt: s(i.reported_at),
  }))
}

/** Proof files go to the private bucket from SQL 1208, under the path rks_portal_report_payment checks. */
export const PROOF_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
export const PROOF_MAX_BYTES = 10 * 1024 * 1024
export function proofPath(tenantId: string, invoiceId: string, fileName: string, now = Date.now()): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'proof'
  return `${tenantId}/payment-proofs/${invoiceId}/${now}_${safe}`
}

export async function reportPayment(invoiceId: string, paidOn: string, amount: number, reference: string, proof?: { file: File; tenantId: string }): Promise<void> {
  let path: string | null = null
  if (proof) {
    if (!PROOF_TYPES.includes(proof.file.type)) throw new Error('The proof must be a PDF or a photo (JPG, PNG or WebP).')
    if (proof.file.size > PROOF_MAX_BYTES) throw new Error('The proof file is over 10 MB.')
    path = proofPath(proof.tenantId, invoiceId, proof.file.name)
    const up = await supabase.storage.from('portal-payment-proofs').upload(path, proof.file, { contentType: proof.file.type })
    if (up.error) throw new Error(`Could not upload the proof: ${up.error.message}`)
  }
  const { error } = await supabase.rpc('rks_portal_report_payment', { p_invoice: invoiceId, p_paid_on: paidOn, p_amount: amount, p_reference: reference, p_proof_path: path })
  if (error) throw new Error(error.message)
}

/** A day as the pack shows it: "17 Dec 2026". Dates from the database are plain days, so no time zone shift. */
export function day(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function money(n: number, currency = 'INR'): string {
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n) }
  catch { return `${currency} ${n.toFixed(2)}` }
}

export function route(r: { portOfLoading: string | null; origin: string | null; destination: string | null; fpod?: string | null }): string {
  const from = r.portOfLoading || r.origin || '—'
  const to = r.fpod || r.destination || '—'
  return `${from} → ${to}`
}

/** CSV of the visible columns only (R03 Export list). */
export function shipmentsCsv(rows: { ref: string; customerReference: string | null; route: string; mode: string; status: string; etd: string; eta: string }[]): string {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const head = ['Booking', 'Your ref', 'Route', 'Mode', 'Status', 'ETD', 'ETA']
  return [head, ...rows.map((r) => [r.ref, r.customerReference ?? '', r.route, r.mode, r.status, r.etd, r.eta])].map((l) => l.map(esc).join(',')).join('\n')
}

// ── Requests (pack R08, SQL 1203) ────────────────────────────────────────────────────────────────────────────────────
export interface RksThread { id: string; topic: string; status: 'Open' | 'Closed'; bookingRef: string | null; updatedAt: string; lastFromPortal: boolean; messages: number }
export interface RksThreadMessage { id: string; fromPortal: boolean; authorName: string; body: string; createdAt: string }

/** Before 1203 is applied the call is missing; the page then says requests are not switched on yet. */
export const NOT_ON_YET = 'Requests are not switched on yet.'
const missingFn = (msg: string) => /could not find the function|does not exist|PGRST202/i.test(msg)

export async function loadRksThreads(): Promise<RksThread[]> {
  const { data, error } = await supabase.rpc('rks_portal_threads')
  if (error) throw new Error(missingFn(error.message) ? NOT_ON_YET : error.message)
  return ((data ?? []) as Row[]).map((t) => ({
    id: String(t.id), topic: String(t.topic ?? ''), status: t.status === 'Closed' ? 'Closed' : 'Open', bookingRef: s(t.booking_ref),
    updatedAt: String(t.updated_at ?? ''), lastFromPortal: b(t.last_from_portal), messages: Number(t.messages ?? 0),
  }))
}
export async function loadRksThreadMessages(threadId: string): Promise<RksThreadMessage[]> {
  const { data, error } = await supabase.rpc('rks_portal_thread_messages', { p_thread: threadId })
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((m) => ({ id: String(m.id), fromPortal: b(m.from_portal), authorName: String(m.author_name ?? ''), body: String(m.body ?? ''), createdAt: String(m.created_at ?? '') }))
}
export async function newRksThread(ref: string, topic: string, body: string): Promise<string> {
  const { data, error } = await supabase.rpc('rks_portal_new_thread', { p_ref: ref || null, p_topic: topic, p_body: body })
  if (error) throw new Error(missingFn(error.message) ? NOT_ON_YET : error.message)
  return String(data)
}
export async function replyRksThread(threadId: string, body: string): Promise<void> {
  const { error } = await supabase.rpc('rks_portal_reply', { p_thread: threadId, p_body: body })
  if (error) throw new Error(error.message)
}

// ── Notifications (pack R10; table and mark-read from SQL 0175, own rows in the signed-in company only) ──────────────
export interface PortalNotice { id: string; type: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string }
export async function loadNotices(): Promise<PortalNotice[]> {
  const { data, error } = await supabase.from('notifications').select('id, type, title, body, link, read_at, created_at').order('created_at', { ascending: false }).limit(200)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((n) => ({ id: String(n.id), type: String(n.type ?? ''), title: String(n.title ?? ''), body: s(n.body), link: s(n.link), readAt: s(n.read_at), createdAt: String(n.created_at ?? '') }))
}
/** Marks only the given notices, so notices from another company the same person uses stay unread. */
export async function markNoticesRead(ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const { error } = await supabase.rpc('notifications_mark_read', { p_ids: ids })
  if (error) throw new Error(error.message)
}
