import { supabase } from './supabaseClient'

/**
 * What a portal login is allowed to be.
 *
 * Until now the portal decided whose shipments to show by comparing the
 * booking party's *name* to a `scopeName` field on the signed-in user — a
 * field nothing ever populated. The portal therefore matched nothing real
 * and fell back to showing seeded demo rows held in the browser.
 *
 * The identity now comes from `portal_accounts`, and more importantly the
 * *scoping* no longer happens here at all: row-level security decides what
 * the queries below return. This module only needs to know who you are so
 * the page can say so; if it got that wrong, the database would still not
 * hand over anybody else's rows.
 */

export interface PortalIdentity {
  kind: 'customer' | 'agent'
  partyId: string
  partyName: string
  /** Role inside their own company (REQ-117, SQL 1204): Admin, Operations, Accounts, Gate moves, Viewer; Booker is the old Operations. */
  portalRole: string
  /** The company this login belongs to (tenants.portal_code: rks, kinetic, fedrex); null when it cannot be read. */
  company: string | null
}

/** The statement of account on the older portal page: a customer's, and never at RKS (owner, 26 Dec 2026), whatever address the page is opened on. */
export const offersStatement = (who: Pick<PortalIdentity, 'kind' | 'company'> | null): boolean => who?.kind === 'customer' && !!who.company && who.company !== 'rks'

/** SQL 2820 fences `parties` from portal logins, so the embedded party name comes back empty; portal_profile() has it. */
async function profileName(): Promise<string | null> {
  const { data, error } = await supabase.rpc('portal_profile')
  if (error || !data) return null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c = (data as any).company ?? data
  return c?.displayName || c?.legalName || c?.name || null
}

export async function loadPortalIdentity(): Promise<PortalIdentity | null> {
  const { data, error } = await supabase
    .from('portal_accounts')
    .select('kind, party_id, agent_id, portal_role, parties(legal_name, display_name), agents(name), tenants(portal_code)')
    .maybeSingle()
  if (error || !data) return null
  // A portal login speaks for a PARTY (customer) or an AGENT -- v2 moved
  // agents into their own master, so an agent login has no party at all.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const party = (data as any).parties
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const agent = (data as any).agents
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    kind: (data as any).kind,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    partyId: (data as any).party_id ?? (data as any).agent_id,
    partyName: agent?.name || party?.display_name || party?.legal_name || (await profileName()) || 'your account',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    portalRole: (data as any).portal_role ?? 'Admin',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    company: (data as any).tenants?.portal_code ?? null,
  }
}

export interface PortalBooking {
  id: string
  bookingRef: string
  direction: 'Export' | 'Import'
  pol: string | null
  pod: string | null
  vesselName: string | null
  voyageNo: string | null
  etd: string | null
  eta: string | null
  containerQty: number | null
  commodity: string | null
  cancelled: boolean
}

export interface PortalMilestone {
  bookingId: string
  key: string
  completedAt: string | null
}

export interface PortalDocument {
  id: string
  bookingId: string
  docType: string
  status: string
  /** Only from the old direct read; the portal_my_documents function (SQL 2820) gives hasFile instead. */
  storagePath: string | null
  hasFile: boolean
  uploadedAt: string | null
}

export interface PortalInvoice {
  id: string
  hasPdf: boolean
  hasReceipt: boolean
  invoiceNo: string
  invoiceDate: string | null
  dueDate: string | null
  totalInr: number
  /** The invoice's own amount in its own currency. total_inr holds 0 for a
      USD invoice, so showing it would read as a free invoice. */
  amount: number
  currency: string
  status: string
  docKind: string | null
  published: boolean
}

/**
 * Everything the portal shows, in one pass.
 *
 * Security audit 22 Dec, H3 (SQL 2820): a portal login can no longer read bookings, milestones, documents or
 * invoices straight from the tables (those rows carry MBL, shipping line, hold reasons and internal notes). It
 * reads them through the portal_my_* functions, which return named columns only and check party, agent and
 * company themselves. No `.eq()` on a party here either: the database decides whose rows come back.
 *
 * Until 2820 is applied the functions are missing, and each read falls back to the old direct select, so the
 * page shows exactly as before.
 */
const missingFn = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function|does not exist|schema cache/i.test(e.message ?? ''))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Res = { data: any; error: { code?: string; message?: string } | null }
async function viaRpc(fn: string, fallback: () => PromiseLike<Res>): Promise<Res> {
  const r = (await supabase.rpc(fn)) as Res
  return missingFn(r.error) ? await fallback() : r
}

export async function loadPortalData() {
  const [bookingsRes, milestonesRes, documentsRes, invoicesRes] = await Promise.all([
    viaRpc('portal_my_bookings', () => supabase
      .from('bookings')
      .select(
        'id, booking_ref, direction, pol, pod, vessel_name, voyage_no, etd, eta, container_qty, commodity, cancelled',
      )
      .order('created_at', { ascending: false })),
    viaRpc('portal_my_milestones', () => supabase.from('booking_milestones').select('booking_id, key, completed_at')),
    viaRpc('portal_my_documents', () => supabase
      .from('booking_documents')
      .select('id, booking_id, doc_type, status, storage_path, uploaded_at')
      .order('uploaded_at', { ascending: false })),
    viaRpc('portal_my_invoices', () => supabase
      .from('invoices')
      .select('id, invoice_no, invoice_date, due_date, total_inr, subtotal, grand_total, currency, status, doc_kind, published_to_portal, pdf_path, receipt_path, paid_at')
      .order('invoice_date', { ascending: false })),
  ])

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bookings: PortalBooking[] = ((bookingsRes.data as any[]) ?? []).map((r) => ({
    id: r.id,
    bookingRef: r.booking_ref,
    direction: r.direction,
    pol: r.pol,
    pod: r.pod,
    vesselName: r.vessel_name,
    voyageNo: r.voyage_no,
    etd: r.etd,
    eta: r.eta,
    containerQty: r.container_qty,
    commodity: r.commodity,
    cancelled: !!r.cancelled,
  }))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const milestones: PortalMilestone[] = ((milestonesRes.data as any[]) ?? []).map((r) => ({
    bookingId: r.booking_id,
    key: r.key,
    completedAt: r.completed_at,
  }))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const documents: PortalDocument[] = ((documentsRes.data as any[]) ?? []).map((r) => ({
    id: r.id,
    bookingId: r.booking_id,
    docType: r.doc_type,
    status: r.status,
    storagePath: r.storage_path ?? null,
    hasFile: r.has_file ?? !!r.storage_path,
    uploadedAt: r.uploaded_at,
  }))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const invoices: PortalInvoice[] = ((invoicesRes.data as any[]) ?? []).map((r) => ({
    id: r.id,
    hasPdf: r.has_pdf ?? !!r.pdf_path,
    hasReceipt: (r.has_receipt ?? !!r.receipt_path) && !!r.paid_at,
    invoiceNo: r.invoice_no,
    invoiceDate: r.invoice_date,
    dueDate: r.due_date,
    totalInr: Number(r.total_inr ?? 0),
    amount: Number(r.grand_total ?? r.subtotal ?? r.total_inr ?? 0), // what is owed: the total including tax, in the invoice's currency
    currency: r.currency ?? 'INR',
    published: !!r.published_to_portal,
    status: r.status,
    docKind: r.doc_kind,
  }))

  return { bookings, milestones, documents, invoices }
}
