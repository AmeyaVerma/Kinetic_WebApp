import { istDay } from '../../../lib/dates'
import { toSheetRow, type SheetRow } from './sheetRows'
import { supabase } from '../../../lib/supabaseClient'
import type { CompanyKind } from '../../../lib/company'
import { day, paidState, withBalance, type SiForm, type StatementLine, type RksBox } from './rksPortalCalc'
export { day, money, whole, withBalance, boxLine, type StatementLine, type RksBox } from './rksPortalCalc'

/**
 * RKS customer portal reads (pack R02 to R07). Everything comes through the SQL 1201/1202 functions, which name their
 * columns, so no MBL number, cost or agent field can reach the screen. The shipping line shows (Siddharth, 25 Dec: "Line only"). Amounts go only to Admin
 * and Accounts logins (SQL 3332). When the home call fails, ExternalPortal
 * says so and offers Try again; the old portal is never shown to these customers.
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
  /** The rules of docs/RKS_PORTAL_RULES.md are on for this company (Kinetic: SQL 3830). RKS always follows them. */
  portalRules: boolean
}

export interface RksShipmentRow {
  /** 'nvocc': a Kinetic table booking; everything else is freight */
  kind: 'ff' | 'nvocc'
  /** the status word of a table booking, from its boxes */
  statusText: string | null
  /** the hold in the customer's words */
  holdLine: string | null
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

/** An Original House BL is on the portal as the scan copy only; the customer collects the paper one from us (Siddharth, 26 Dec 2026). The name is ours: "<BL no>_ORIGINAL...pdf". */
export const isOriginalScan = (d: { slot: string; fileName: string }): boolean => d.slot === 'HBL' && /_ORIGINAL[_.]/.test(d.fileName)
export interface RksDoc { id: string; bookingRef?: string; slot: string; version: number; fileName: string; publishedAt: string }

export interface RksShipmentDetail extends Omit<RksShipmentRow, 'createdAt' | 'containerType' | 'numberOfContainers'> {
  fpodEta: string | null
  lineName: string | null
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
  canRequestDo: boolean
  /** The BL is not issued and the booking is open (SQL 3823). */
  canSendSi: boolean
  doRequested: boolean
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
  /** Paid, and nobody knows when */
  noPaidDate: boolean
  hasPdf: boolean
  /** Set while our Finance is still checking the payment the customer told us about. */
  reportedAt: string | null
  /** What is left to pay: part payments, TDS and credit notes taken off (SQL 3800). */
  balance: number
  /** Can go in a Pay now. */
  payable: boolean
  reported: { on: string | null; amount: number | null; reference: string | null } | null
}

type Row = Record<string, unknown>
const s = (v: unknown) => (v == null ? null : String(v))
/** a container that has no number yet */
const NO_NUMBER = 'No number yet'
const b = (v: unknown) => v === true

function toShipment(r: Row): RksShipmentRow {
  return {
    id: String(r.id), ref: String(r.ref), direction: s(r.direction), mode: String(r.mode ?? ''), customerReference: s(r.customer_reference),
    origin: s(r.origin), portOfLoading: s(r.port_of_loading), destination: s(r.destination), fpod: s(r.fpod), etd: s(r.etd), eta: s(r.eta),
    workflowStatus: s(r.workflow_status), lcStage: s(r.lc_stage), lcClosed: b(r.lc_closed), onHold: b(r.on_hold), holdLine: s(r.hold_line), doIssued: b(r.do_issued),
    hblNo: s(r.hbl_no), containerType: s(r.container_type), numberOfContainers: s(r.number_of_containers), createdAt: String(r.created_at ?? ''),
    hblDraftWaiting: b(r.hbl_draft_waiting), kind: r.kind === 'nvocc' ? 'nvocc' : 'ff', statusText: s(r.status_text),
  }
}

/** null: this login has no home on the new portal. A call that fails throws, so nobody takes it for that. */
export async function loadRksHome(): Promise<RksHome | null> {
  const { data, error } = await supabase.rpc('rks_portal_home')
  if (error) throw new Error(error.message)
  if (!data) return null
  const r = data as Row
  const code = String(r.company_code ?? '')
  if (code !== 'rks' && code !== 'kinetic' && code !== 'fedrex') return null
  return {
    tenantId: String(r.tenant_id ?? ''), companyCode: code, companyName: String(r.company_name ?? ''), partyName: String(r.party_name ?? ''),
    portalRole: String(r.portal_role ?? 'Admin'), active: Number(r.active ?? 0), waiting: Number(r.waiting ?? 0), arrivingWeek: Number(r.arriving_week ?? 0),
    portalRules: code === 'rks' || b(r.portal_rules),
  }
}

export async function loadRksShipments(): Promise<RksShipmentRow[]> {
  const { data, error } = await supabase.rpc('rks_portal_shipments')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map(toShipment)
}

/** The customer sheet for the home page. null before SQL 3804 is on the database: the home page keeps its short list. */
export async function loadRksSheet(): Promise<SheetRow[] | null> {
  const { data, error } = await supabase.rpc('rks_portal_sheet')
  if (error && notThere(error)) return null
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map(toSheetRow)
}

export async function loadRksShipment(ref: string): Promise<RksShipmentDetail | null> {
  const { data, error } = await supabase.rpc('rks_portal_shipment', { p_ref: ref })
  if (error) throw new Error(error.message)
  if (!data) return null
  const r = data as Row
  const base = toShipment(r)
  return {
    ...base,
    fpodEta: s(r.fpod_eta), lineName: s(r.line_name), vesselName: s(r.vessel_name), voyageNo: s(r.voyage_no), shipper: s(r.shipper), consignee: s(r.consignee),
    notifyParty: s(r.notify_party), commodity: s(r.commodity), packages: s(r.packages), packageType: s(r.package_type),
    grossWeightKg: s(r.gross_weight_kg), freeDays: Number(r.free_days ?? 0), freeUntil: s(r.free_until),
    canRequestDo: b(r.can_request_do), canSendSi: b(r.can_send_si), doRequested: b(r.do_requested),
    containers: ((r.containers ?? []) as Row[]).map((c) => ({ containerNo: s(c.container_no) ?? NO_NUMBER, sizeType: s(c.size_type), sealNo: s(c.seal_no) })),
    documents: ((r.documents ?? []) as Row[]).map((d) => ({ id: String(d.id), slot: String(d.slot), version: Number(d.version ?? 1), fileName: String(d.file_name ?? ''), publishedAt: String(d.published_at ?? '') })),
  }
}

/** The customer wants the delivery order. Staff issue and send it; payment is checked then. */
export async function requestDo(ref: string): Promise<void> {
  const { error } = await supabase.rpc('kl_portal_request_do', { p_ref: ref })
  if (error) throw new Error(notThere(error) ? 'This is not switched on yet. Please send us a message.' : error.message)
}

/** The shipping instructions as a form. Staff check them before anything goes on the booking. */
export async function sendSi(ref: string, form: SiForm): Promise<void> {
  const { error } = await supabase.rpc('kl_portal_send_si', { p_ref: ref, p_form: form, p_id: crypto.randomUUID() })
  if (error) throw new Error(notThere(error) ? 'This is not switched on yet. Please send us a message.' : error.message)
}

export async function loadRksDocuments(): Promise<RksDoc[]> {
  const { data, error } = await supabase.rpc('rks_portal_documents')
  if (error) throw new Error(error.message)
  return ((data ?? []) as Row[]).map((d) => ({ id: String(d.id), bookingRef: String(d.booking_ref ?? ''), slot: String(d.slot), version: Number(d.version ?? 1), fileName: String(d.file_name ?? ''), publishedAt: String(d.published_at ?? '') }))
}

const notThere = (e: { code?: string; message?: string }) => e.code === 'PGRST202' || /could not find the function/i.test(e.message ?? '')

export async function loadRksInvoices(kinetic: boolean): Promise<RksInvoice[]> {
  const [{ data, error }, pay] = await Promise.all([supabase.rpc('rks_portal_invoices'), supabase.rpc('rks_portal_payable')])
  if (error) throw new Error(error.message)
  // before SQL 3800 the list still shows, without Pay now
  if (pay.error && !notThere(pay.error)) throw new Error(pay.error.message)
  const left = new Map(((pay.data ?? []) as Row[]).map((p) => [String(p.id), p]))
  return ((data ?? []) as Row[]).map((i) => {
    const p = left.get(String(i.id)), amount = Number(i.amount ?? 0)
    return {
      id: String(i.id), invoiceNo: s(i.invoice_no), docKind: String(i.doc_kind ?? ''), bookingRef: s(i.booking_ref), invoiceDate: String(i.invoice_date ?? ''),
      dueDate: s(i.due_date), currency: String(i.currency ?? 'INR'), amount, ...paidState({ paidAt: s(i.paid_at), settledOn: s(p?.settled_on), balance: p ? Number(p.balance ?? 0) : null, docKind: String(i.doc_kind ?? ''), invoiceDate: String(i.invoice_date ?? '') }, kinetic), hasPdf: b(i.has_pdf),
      reportedAt: p && !b(p.report_open) ? null : s(i.reported_at), balance: p ? Number(p.balance ?? 0) : i.paid_at ? 0 : amount, payable: b(p?.payable),
      reported: p && b(p.report_open) ? { on: s(p.reported_on), amount: p.reported_amount == null ? null : Number(p.reported_amount), reference: s(p.reported_reference) } : null,
    }
  })
}

/** Our bank details as saved in Settings, the same ones printed on the invoice (SQL 3800). Never written in this code. */
export interface RksBank { beneficiary: string; bank: string; account: string; code: string | null; codeLabel: 'IFSC' | 'SWIFT' }
export async function loadRksBank(currency: string): Promise<RksBank | null> {
  const { data, error } = await supabase.rpc('rks_portal_bank')
  if (error) throw new Error(error.message)
  const r = (data ?? {}) as Row
  const usd = currency === 'USD'
  const k = (usd ? r.usd : currency === 'INR' ? r.inr : null) as Row | null
  if (!k?.account) return null
  return { beneficiary: String(r.beneficiary ?? ''), bank: String(k.bank ?? ''), account: String(k.account), code: s(usd ? k.swift : k.ifsc), codeLabel: usd ? 'SWIFT' : 'IFSC' }
}

/** Proof files go to the private bucket from SQL 1208, under the path rks_portal_report_payment checks. */
export const PROOF_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
export const PROOF_MAX_BYTES = 10 * 1024 * 1024
export function proofPath(tenantId: string, invoiceId: string, fileName: string, now = Date.now()): string {
  const safe = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'proof'
  return `${tenantId}/payment-proofs/${invoiceId}/${now}_${safe}`
}

/** One transfer with one UTR for one or several invoices. It only tells our Finance; nothing is marked paid. */
export async function reportPayments(items: { invoice: string; amount: number }[], paidOn: string, reference: string, proof?: { file: File; tenantId: string }): Promise<void> {
  let path: string | null = null
  if (proof) {
    if (!PROOF_TYPES.includes(proof.file.type)) throw new Error('The proof must be a PDF or a photo (JPG or PNG).')
    if (proof.file.size > PROOF_MAX_BYTES) throw new Error('The proof file is over 10 MB.')
    path = proofPath(proof.tenantId, items[0].invoice, proof.file.name)
    const up = await supabase.storage.from('portal-payment-proofs').upload(path, proof.file, { contentType: proof.file.type })
    if (up.error) throw new Error(`Could not upload the proof: ${up.error.message}`)
  }
  const { error } = await supabase.rpc('rks_portal_report_payments', { p_items: items, p_paid_on: paidOn, p_reference: reference, p_proof_path: path })
  if (error) throw new Error(error.message)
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

// SQL 1620 (features 19 Dec, section 4): receipts, customer statement and detention running per box ------------------
/** What we received on the customer's invoices: portal_receipts(), SQL 3800. */
export interface RksReceipt {
  id: string; receiptNo: string | null; invoiceNo: string | null; bookingRef: string | null; receivedOn: string; currency: string
  amount: number; tdsAmount: number; mode: string | null; reference: string | null
}

/** null when it could not be read (or before SQL 3800): the page then shows no tab, and never says that nothing was received. */
export async function loadRksReceipts(): Promise<RksReceipt[] | null> {
  const { data, error } = await supabase.rpc('portal_receipts')
  if (error) return null
  return ((data ?? []) as Row[]).map((r) => ({
    id: String(r.id ?? r.receipt_id), receiptNo: s(r.receipt_no), invoiceNo: s(r.invoice_no), bookingRef: s(r.booking_ref),
    receivedOn: String(r.received_on ?? r.receipt_date ?? r.date ?? ''), currency: String(r.currency ?? 'INR'), amount: Number(r.amount ?? 0),
    tdsAmount: Number(r.tds_amount ?? 0), mode: s(r.mode), reference: s(r.reference ?? r.utr),
  }))
}

export interface StatementCompany { legalName: string; address: string; tel: string; email: string; website: string; gstin: string; pan: string; cin: string; registeredOffice: string; tagline: string }
export interface RksStatement {
  party: string; gstin: string | null; company: string; companyBlock: StatementCompany
  from: string; to: string; opening: number; lines: StatementLine[]; totalDebit: number; totalCredit: number; closing: number
}

export async function loadRksStatement(from: string, to: string): Promise<RksStatement | null> {
  const { data, error } = await supabase.rpc('rks_portal_statement', { p_from: from, p_to: to })
  if (error) throw new Error(error.message)
  if (!data) return null
  const r = data as Row
  const cb = (r.company_block ?? {}) as Row
  const t = (k: string) => String(cb[k] ?? '')
  const opening = Number(r.opening ?? 0)
  const base = ((r.rows ?? []) as Row[]).map((x) => ({
    date: String(x.date ?? ''), kind: String(x.kind ?? ''), ref: String(x.ref ?? ''), booking: s(x.booking), currency: String(x.currency ?? 'INR'),
    amount: Number(x.amount ?? 0), debit: Number(x.debit ?? 0), credit: Number(x.credit ?? 0),
  }))
  const run = withBalance(opening, base)
  return {
    party: String(r.party ?? ''), gstin: s(r.gstin), company: String(r.company ?? ''),
    companyBlock: { legalName: t('legal_name') || String(r.company ?? ''), address: t('address').replace(/\s*\n\s*/g, ' '), tel: t('tel'), email: t('email'), website: t('website'),
      gstin: t('gstin'), pan: t('pan'), cin: t('cin'), registeredOffice: t('registered_office') || t('address'), tagline: t('tagline') },
    from: String(r.from ?? from), to: String(r.to ?? to), opening, ...run,
  }
}

export async function loadRksDetention(): Promise<RksBox[]> {
  const { data, error } = await supabase.rpc('rks_portal_detention')
  if (error) throw new Error(error.message)
  const n = (v: unknown) => (v == null ? null : Number(v))
  return ((data ?? []) as Row[]).map((r) => ({
    ref: String(r.ref), containerNo: s(r.container_no) ?? NO_NUMBER, sizeType: s(r.size_type), dischargedOn: s(r.discharged_on), returnedOn: s(r.returned_on),
    freeDays: n(r.free_days), freeEndsOn: s(r.free_ends_on), daysUsed: n(r.days_used), daysLeft: n(r.days_left), overDays: Number(r.over_days ?? 0),
    amount: n(r.amount), currency: s(r.currency), risk: String(r.risk ?? ''),
  }))
}

/** Statement as an Excel book (same writer as the staff ledger). */
export async function statementExcel(st: RksStatement): Promise<Blob> {
  const { writeWorkbook } = await import('../../../lib/xlsxBook')
  const f2 = (n: number) => (n ? n.toFixed(2) : '')
  const drcr = (n: number) => (n > 0 ? 'Dr' : n < 0 ? 'Cr' : '')
  return writeWorkbook([{ name: 'Statement', columns: ['Date', 'Type', 'Reference', 'Booking', 'Currency', 'Amount', 'Debit (INR)', 'Credit (INR)', 'Balance (INR)', 'Dr/Cr'], rows: [
    { level: 0, cells: ['', '', 'Opening balance', '', '', '', '', '', Math.abs(st.opening).toFixed(2), drcr(st.opening)] },
    ...st.lines.map((l) => ({ level: 0, cells: [l.date, l.kind, l.ref, l.booking ?? '', l.currency, l.amount.toFixed(2), f2(l.debit), f2(l.credit), Math.abs(l.balance).toFixed(2), drcr(l.balance)] })),
    { level: 0, cells: ['', '', 'Closing balance', '', '', '', st.totalDebit.toFixed(2), st.totalCredit.toFixed(2), Math.abs(st.closing).toFixed(2), drcr(st.closing)] },
  ] }])
}

/** Statement as a PDF: the staff ledger layout, titled and worded for the customer. No logo (the portal cannot read the company's asset bucket). */
export async function statementPdf(st: RksStatement): Promise<Blob> {
  const [{ pdf: render }, { createElement }, { PartyLedgerDocument }, { loadInvoiceFonts }] = await Promise.all([
    import('@react-pdf/renderer'), import('react'), import('../../../lib/pdf/templates/PartyLedgerDocument'), import('../../../lib/pdf/templates/InvoiceDocument'),
  ])
  const fonts = await loadInvoiceFonts()
  const c = st.companyBlock
  const amt = (n: number) => (n ? new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n) : '')
  const drcr = (n: number) => `${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n))} ${n > 0 ? 'Dr' : n < 0 ? 'Cr' : ''}`.trim()
  const short = c.legalName || st.company
  const payload = {
    company: { legalName: c.legalName || st.company, addressLine: c.address, tel: c.tel, email: c.email, website: c.website, gstin: c.gstin, pan: c.pan, cin: c.cin,
      registeredOffice: c.registeredOffice, bankName: '', bankAccount: '', bankIfsc: '', tagline: c.tagline },
    party: st.party, gstin: st.gstin ?? '', treatment: '', source: '', from: day(st.from), to: day(st.to), generatedOn: day(istDay(new Date())),
    opening: drcr(st.opening), closing: drcr(st.closing),
    closingMeaning: st.closing > 0 ? `You owe ${short} ${drcr(st.closing).replace(' Dr', '')}.` : st.closing < 0 ? `${short} holds ${drcr(st.closing).replace(' Cr', '')} of yours.` : 'Nothing is due.',
    totalDebit: amt(st.totalDebit), totalCredit: amt(st.totalCredit),
    rows: st.lines.map((l) => [day(l.date), l.kind, l.ref, [l.booking, l.currency !== 'INR' ? `${l.currency} ${l.amount.toFixed(2)}` : null].filter(Boolean).join(' · '), amt(l.debit), amt(l.credit), drcr(l.balance)]),
    title: 'STATEMENT OF ACCOUNT', refs: [['Customer', st.party], ['GSTIN', st.gstin || '-'], ['Period', `${day(st.from)} to ${day(st.to)}`]] as [string, string][],
    drCrNote: 'Dr means you owe us; Cr means we hold money of yours. Only invoices we have sent you are listed.', footerRight: 'Computer-generated statement',
  }
  return render(createElement(PartyLedgerDocument, { f: fonts, logo: null, p: payload }) as never).toBlob()
}

// Requests and notifications moved to src/components/portalShell/portalApi.ts (shared by every portal).
