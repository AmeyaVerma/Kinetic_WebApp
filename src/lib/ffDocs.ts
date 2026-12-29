import { loadPrintIdentity } from './identity'
import { blankStandIns } from './containerSlots'
import { supabase } from './supabaseClient'
import { docsMissingChanged } from './docsMissing'
import { useAuthStore } from '../store/useAuthStore'
import { fmtDate, fmtDateTime } from './dates'
import { amountInWords, money } from './invoiceCalc'
import { companyKindFrom, ffRulesOn } from './company'
import { featureOn } from './features'
import { freightFromSell, type CertLine, type SellRow } from './docFiling'
import { certificateWords, containersHeading, fmt3, num, totalsOf } from './ffDocMath'
import { ROLE_LABELS } from './rbac'
import { fakeProblem, uploadProblem } from './uploadRules'
import type { FfShipment } from './types'
import type { DocKind, GenBody, GenPayload } from './docSpec'
import type { CanContainer, CanPayload, FcPayload } from './pdf/templates/RksDocuments'
import type { CompanyBlock } from './pdf/templates/docKit'

/** Every document slot on an RKS booking. Some are generated here (Generate), the rest are uploaded. */
export type SlotKey = 'MBL' | 'HBL' | 'VGM' | 'CLP' | 'SHIPPING_BILL' | 'DO' | 'CAN' | 'FREIGHT_CERT' | 'OFFLOADING_LETTER' | 'CI_PL' | 'SI' | 'MSDS' | 'AWB' | 'HBL_DRAFT' | 'DO_REQUEST' | 'JOB_ORDER'
  | 'MBL_DRAFT' | 'LEO' | 'BOOKING_COPY' | 'PRE_ALERT' | 'LINE_FREIGHT_INV' | 'LINE_LOCAL_INV' | 'CUST_FREIGHT_INV' | 'CUST_LOCAL_INV' | 'PAYMENT_PROOF'
  | 'BOOKING_REQUEST_MAIL' | 'INSURANCE_CERT' | 'COO' | 'PHYTO_CERT' | 'LC' | 'CRO_FILE' | 'STEP_FILE' | 'TDS_LETTER'
export interface SlotDef { key: SlotKey; label: string; generate?: DocKind; importOnly?: boolean; exportOnly?: boolean; internal?: boolean }
/**
 * Every document slot of the shared store (Documents tab, Lifecycle steps and Invoicing read the same rows). R5e: the Documents tab shows only the
 * slots its booking list names (docChecklist.ts). JOB_ORDER and DO_REQUEST are no longer on the list (the job order is a mail, the DO request is
 * lifecycle step 8) but their slots stay so files already uploaded keep their place. The invoice slots are filled from Invoicing.
 */
export const SLOTS: SlotDef[] = [
  { key: 'MBL', label: 'MBL' },
  { key: 'HBL', label: 'HBL' },
  { key: 'MBL_DRAFT', label: 'MBL draft' },
  { key: 'HBL_DRAFT', label: 'HBL draft', generate: 'HBL_DRAFT' },
  { key: 'SI', label: 'SI Draft from customer' },
  { key: 'VGM', label: 'VGM' },
  { key: 'CLP', label: 'CLP', importOnly: true },
  { key: 'SHIPPING_BILL', label: 'SB copy (shipping bill)' },
  { key: 'CI_PL', label: 'Invoice + packing list' },
  { key: 'AWB', label: 'Air waybill' },
  { key: 'MSDS', label: 'MSDS (hazardous cargo)' },
  { key: 'CAN', label: 'Cargo Arrival Notice', generate: 'CAN', importOnly: true },
  { key: 'DO_REQUEST', label: 'Delivery Order request (old)', importOnly: true },
  { key: 'JOB_ORDER', label: 'Job order (old)', internal: true },
  { key: 'DO', label: 'DO (delivery order)', importOnly: true },
  { key: 'FREIGHT_CERT', label: 'Freight certificate', generate: 'FREIGHT_CERT', importOnly: true },
  { key: 'OFFLOADING_LETTER', label: 'Offloading letter', importOnly: true },
  { key: 'BOOKING_COPY', label: 'Booking confirmation' },
  { key: 'LEO', label: 'LEO (let export order)', exportOnly: true },
  { key: 'PRE_ALERT', label: 'Pre-alert', exportOnly: true },
  { key: 'LINE_FREIGHT_INV', label: 'Line freight invoice' },
  { key: 'LINE_LOCAL_INV', label: 'Line local invoice' },
  { key: 'CUST_FREIGHT_INV', label: 'Freight invoice to customer' },
  { key: 'CUST_LOCAL_INV', label: 'Local invoice to customer' },
  { key: 'PAYMENT_PROOF', label: 'Payment proof' },
  { key: 'BOOKING_REQUEST_MAIL', label: 'Booking request mail' },
  { key: 'INSURANCE_CERT', label: 'Insurance certificate' },
  { key: 'COO', label: 'Certificate of origin' },
  { key: 'PHYTO_CERT', label: 'Phytosanitary / fumigation certificate' },
  { key: 'LC', label: 'Letter of credit (LC)' },
  { key: 'CRO_FILE', label: 'CRO file', exportOnly: true },
  // 1018 (RKS): any number of files kept on a lifecycle step; payload.step_code names the step. Not on the Documents tab list.
  { key: 'STEP_FILE', label: 'Step file', internal: true },
  // 1520 (change 2): the customer's TDS letter, uploaded from the Invoicing tab when they cut TDS. Not on the Documents tab list.
  { key: 'TDS_LETTER', label: 'TDS letter from customer', internal: true },
]
/** The only documents a customer may be shown on the portal (SQL 3332 refuses the rest). */
export const PORTAL_SLOTS: SlotKey[] = ['HBL', 'HBL_DRAFT', 'CAN', 'DO', 'FREIGHT_CERT', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV']
export const portalSlotOk = (key: SlotKey) => PORTAL_SLOTS.includes(key)
/** An Export booking's SI comes from the shipper, an Import booking's from the customer. */
export const slotLabel = (key: SlotKey, bookingType?: string | null) => (key === 'SI' && bookingType === 'Export' ? 'SI from shipper' : SLOTS.find((s) => s.key === key)?.label ?? key)
export const MAX_BYTES = 15 * 1024 * 1024
export const ALLOWED_TYPES = [
  'application/pdf', 'image/jpeg', 'image/png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]
const TYPE_BY_EXT: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', docx: ALLOWED_TYPES[3], xlsx: ALLOWED_TYPES[4] }
const typeOf = (f: File) => (ALLOWED_TYPES.includes(f.type) ? f.type : TYPE_BY_EXT[(f.name.split('.').pop() ?? '').toLowerCase()] ?? '')

export interface DocFile {
  id: string
  slot: SlotKey
  version: number
  kind: 'upload' | 'issued'
  status: 'Uploaded' | 'Issued' | 'Superseded'
  visible_to_portal: boolean
  approved_at: string | null
  approved_by_name: string | null
  file_name: string
  content_type: string | null
  size_bytes: number | null
  storage_path: string
  doc_number: string | null
  revision: number | null
  locked: boolean
  payload: Record<string, unknown> | null
  uploaded_by_name: string | null
  uploaded_by?: string | null
  uploaded_at: string
}

const tenantId = () => useAuthStore.getState().activeCompanyId as string

export async function listFiles(shipmentDbId: string): Promise<DocFile[]> {
  const { data } = await supabase
    .from('ff_doc_files')
    .select('id, slot, version, kind, status, visible_to_portal, approved_at, approved_by_name, file_name, content_type, size_bytes, storage_path, doc_number, revision, locked, payload, uploaded_by, uploaded_by_name, uploaded_at')
    .eq('ff_shipment_id', shipmentDbId)
    .order('version', { ascending: false })
  return (data as DocFile[]) ?? []
}

export async function signedUrl(path: string, download?: string): Promise<string | null> {
  const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(path, 120, download ? { download } : undefined)
  return data?.signedUrl ?? null
}

/**
 * Siddharth, 23 Dec: a document can hold several files and each is listed, so each shows the name it was uploaded with (the stored path keeps it),
 * not only "RKSF..._DO_v2.pdf". An issued document keeps its own name.
 */
export function fileTitle(f: Pick<DocFile, 'kind' | 'file_name' | 'storage_path' | 'payload'>): string {
  if (f.kind === 'issued') return f.file_name
  const original = (f.payload as { original_name?: string } | null)?.original_name
  const stored = /\/\d{10,}-([^/]+)$/.exec(f.storage_path ?? '')?.[1]
  return original || stored || f.file_name
}

const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)

/** What happened to several files: those that went in, and why each of the others did not. */
export interface Uploaded { done: File[]; failed: { name: string; why: string; /** this very file is on the booking already */ twin?: true }[] }
/** That in one sentence, every file named; null when all went in. */
export const uploadSaid = (r: Uploaded): string | null => {
  if (!r.failed.length) return null
  const why = r.failed.map((f) => `${f.name}: ${f.why}`), all = r.done.length + r.failed.length
  return all === 1 ? why[0] : `${r.done.length} of ${all} uploaded. Not uploaded: ${why.map((w) => w.replace(/[.\s]*$/, '.')).join(' ')}`
}
const NO_RIGHT = 'You do not have access to upload documents. Ask an Admin.'
const inWords = (m: string) => (/row-level security/i.test(m) ? NO_RIGHT : m)
const basics = (file: File) => !typeOf(file) ? 'only PDF, JPG, PNG, DOCX or XLSX files can be uploaded.' : file.size > MAX_BYTES ? 'a file can be at most 15 MB.' : uploadProblem(file)
const PAPERS = new Set<SlotKey>(['DO', 'HBL', 'MBL'])
/** A DO, HBL or MBL is read by us: a PDF nobody can open is told at once. One with a password can be opened by a person, so it goes in. */
async function brokenPdf(file: File): Promise<string | null> {
  if (typeOf(file) !== 'application/pdf') return null
  try { const { pdfLines } = await import('./blReader'); await pdfLines(await file.arrayBuffer()); return null } catch (e) {
    return (e as { name?: string } | null)?.name === 'InvalidPDFException' ? 'This is not a PDF that can be opened. Save it again and try once more.' : null
  }
}
const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer())
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i])
/** The file of these that is this very file (the same content, whatever it is called); null when none is, or it cannot be told. */
async function sameFile(file: File, there: DocFile[]): Promise<DocFile | null> {
  const mine = await bytes(file)
  for (const f of there.filter((x) => Number(x.size_bytes) === file.size)) {
    const { data } = await supabase.storage.from('ff-doc-files').download(f.storage_path)
    if (data && same(mine, await bytes(data))) return f
  }
  return null
}
class AlreadyHere extends Error {}
/** Stores each file and enters it on the booking. One that is refused does not hold up the others. */
async function storeEach(files: File[], folder: string, add: (file: File, path: string) => PromiseLike<{ error: { message: string; code?: string } | null }>, before?: (file: File, path: string) => Promise<string | null>, after?: (path: string) => Promise<void>): Promise<Uploaded> {
  const r: Uploaded = { done: [], failed: [] }
  for (const file of files) {
    let twin = false
    const path = `${folder}/${Date.now()}-${safeName(file.name)}`
    const why = await (async () => {
      const no = basics(file) ?? (await fakeProblem(file)) ?? (await before?.(file, path)) ?? null
      if (no) return no
      const up = await supabase.storage.from('ff-doc-files').upload(path, file, { contentType: typeOf(file), upsert: false })
      if (up.error) return inWords(up.error.message)
      const { error } = await add(file, path)
      if (!error) return null
      // refused by the database (it gives a code), so nothing points at the file. A lost answer has no code: the file may be on the booking and stays
      if (error.code) await supabase.storage.from('ff-doc-files').remove([path]).then(() => undefined, () => undefined)
      return inWords(error.message)
    })().catch((e) => { twin = e instanceof AlreadyHere; return e instanceof Error ? inWords(e.message) : 'The file could not be uploaded. Try again.' })
    if (why) r.failed.push({ name: file.name, why, ...(twin ? { twin } : {}) }); else { r.done.push(file); await after?.(path).catch(() => undefined) }
  }
  return r
}

/** Uploads one or more files into a slot: each becomes a new version, none overwrites another. The good ones go in even when one is refused.
 *  F61: a line invoice is read as it comes in, as Invoicing does; what the reader noticed goes to onNotes. RKS only. */
export async function uploadMany(shipmentDbId: string, slot: SlotKey, files: File[], onNotes?: (notes: string[]) => void): Promise<Uploaded> {
  const line = ffRulesOn() && (slot === 'LINE_FREIGHT_INV' || slot === 'LINE_LOCAL_INV')
  let read: { stop?: string; save: (path: string) => Promise<string[]> } | null = null
  const r = await storeEach(files, `${tenantId()}/${shipmentDbId}/${slot}`,
    (file, path) => supabase.rpc('add_ff_doc_file', { p_ff: shipmentDbId, p_slot: slot, p_path: path, p_name: file.name, p_size: file.size, p_type: typeOf(file) }),
    async (file, path) => {
      read = null
      const bad = PAPERS.has(slot) ? await brokenPdf(file) : null
      if (bad) return bad
      const twin = await sameFile(file, (await listFiles(shipmentDbId)).filter((f) => f.slot === slot && f.kind === 'upload' && f.status !== 'Superseded')).catch(() => null)
      if (twin) throw new AlreadyHere(`this file is already here under ${slotLabel(slot)}, added by ${twin.uploaded_by_name ?? 'someone'} on ${fmtDate(twin.uploaded_at)}. It was not added again.${line ? ' If it holds two invoices, save each one as its own file.' : ''}`)
      read = line ? await import('./lineInvoiceRead').then((m) => m.readAtUpload(shipmentDbId, file)).catch(() => null) : null // reading never stops an upload
      if (read?.stop) return read.stop
      if (slot === 'TDS_LETTER') { // 28 Dec (SQL 4014): only a TDS letter goes under it
        const { checkTdsLetter, tdsScanOn } = await import('./tdsLetter')
        const a = tdsScanOn() ? await checkTdsLetter(file, path, { ff: shipmentDbId }) : null
        if (a && !a.ok) return a.why ?? 'This is not the TDS declaration.'
      }
      return null
    },
    async (path) => { const notes = (await read?.save(path)) ?? []; if (notes.length) onNotes?.(notes) })
  if (r.done.length) {
    docsMissingChanged() // 1530 (change 10): the proforma's Docs missing list reads again
    if (slot === 'DO') window.dispatchEvent(new CustomEvent('do-uploaded', { detail: { ffId: shipmentDbId, files: r.done } })) // 24 Dec: read and offered to the booking (DoCheckPrompt)
  }
  return r
}
/** The same, as an error text or null. */
export const uploadFiles = async (shipmentDbId: string, slot: SlotKey, files: File[], onNotes?: (notes: string[]) => void): Promise<string | null> => uploadSaid(await uploadMany(shipmentDbId, slot, files, onNotes))

/** Read the booking's uploaded delivery order again and offer its dates (the pop-up of the upload). Returns why not, or null. */
export async function readDoAgain(shipmentDbId: string): Promise<string | null> {
  const list = (await listFiles(shipmentDbId)).filter((f) => f.slot === 'DO' && (/pdf$/i.test(f.content_type ?? '') || /\.pdf$/i.test(f.file_name)))
  if (!list.length) return 'No delivery order PDF is uploaded on this booking.'
  const files: File[] = []
  for (const f of list) { const { data } = await supabase.storage.from('ff-doc-files').download(f.storage_path); if (data) files.push(new File([data], fileTitle(f), { type: 'application/pdf' })) }
  if (!files.length) return 'The delivery order could not be opened. Try again.'
  window.dispatchEvent(new CustomEvent('do-uploaded', { detail: { ffId: shipmentDbId, files, again: true } }))
  return null
}

/** 1018 (RKS): add files to one lifecycle step (any number; each is kept, none replaces another). */
export const uploadStepFiles = async (shipmentDbId: string, stepCode: string, files: File[]): Promise<string | null> => uploadSaid(await storeEach(files, `${tenantId()}/${shipmentDbId}/STEP_FILE`,
  (file, path) => supabase.rpc('add_ff_step_file', { p_ff: shipmentDbId, p_step_code: stepCode, p_path: path, p_name: file.name, p_size: file.size, p_type: typeOf(file) })))

export async function deleteFile(id: string, reason: string): Promise<string | null> {
  const { error } = await supabase.rpc('delete_ff_doc_file', { p_id: id, p_reason: reason })
  return error?.message ?? null
}

// ── company details and logo ─────────────────────────────────────────────────────────────────────
export async function loadCompany(): Promise<{ block: CompanyBlock; logoUrl: string | null }> {
  const { data } = await supabase.from('company_settings').select('legal_name, corporate_address, tel, email, docs_email, website, gstin, pan, cin, registered_office, tagline, doc_logo_path, logo_path').eq('tenant_id', tenantId()).maybeSingle()
  const pid = await loadPrintIdentity()
  const r = { ...((data ?? {}) as Record<string, string | null>), invoice_address: pid.invoice_address, bank_name: pid.bank_name, bank_account: pid.bank_account, bank_ifsc: pid.bank_ifsc } as Record<string, string | null>
  const block = companyBlockOf(r, companyKindFrom(useAuthStore.getState().companies.find((c) => c.id === tenantId())) === 'kinetic')
  return { block, logoUrl: await companyLogo(r) }
}
/** The letterhead from a row of company settings: ours, or what the portal may read of them. */
export function companyBlockOf(r: Record<string, string | null>, kinetic: boolean): CompanyBlock {
  return {
    legalName: r.legal_name ?? '',
    addressLine: (r.invoice_address ?? r.corporate_address ?? '').replace(/\s*\n\s*/g, ' ').replace(/,\s*Maharashtra\s+(\d{6})/, ' $1, Maharashtra'),
    tel: r.tel ?? '',
    email: r.docs_email ?? r.email ?? '',
    website: r.website ?? '',
    gstin: r.gstin ?? '', pan: r.pan ?? '', cin: r.cin ?? '',
    registeredOffice: r.registered_office ?? r.corporate_address ?? '',
    bankName: r.bank_name ?? '', bankAccount: r.bank_account ?? '', bankIfsc: r.bank_ifsc ?? '',
    tagline: r.tagline ?? 'Your Cargo. Our Commitment.',
    nameGap: 3.5, // the name never touches the address under it
    ...(kinetic ? { mark: 'KINETIC' } : {}),
  }
}
export async function companyLogo(r: Record<string, string | null>): Promise<string | null> {
  const path = r.doc_logo_path || r.logo_path
  return path ? (await supabase.storage.from('company-assets').createSignedUrl(path, 600)).data?.signedUrl ?? null : null
}

// ── prefill ───────────────────────────────────────────────────────────────────────────────────────
interface PartyRow { id: string; legal_name: string | null; display_name: string | null; address_line: string | null; address_raw: string | null; city: string | null; state: string | null; country: string | null; iec: string | null; gstin: string | null }
export async function loadParty(id: string | null | undefined): Promise<PartyRow | null> {
  if (!id) return null
  const { data } = await supabase.from('parties').select('id, legal_name, display_name, address_line, address_raw, city, state, country, iec, gstin').eq('id', id).maybeSingle()
  return (data as PartyRow | null) ?? null
}
export const addressOf = (p: PartyRow | null) => (p ? (p.address_raw || [p.address_line, p.city, p.state, p.country].filter(Boolean).join(', ')) : '')
export const nameOf = (p: PartyRow | null, fallback?: string | null) => (p ? (p.legal_name || p.display_name || '') : fallback ?? '')

export interface ContainerRow { id: string; /** Blank until the number is known (12 Dec). */ container_no: string | null; size_type: string | null; seal_no: string | null; custom_seal_no?: string | null; empty_yard_name?: string | null; packages: string | null; gross_weight_kg: number | null; net_weight_kg: number | null; vgm_kg?: number | null; tare_kg?: number | null; description: string | null }
export async function loadContainers(shipmentDbId: string): Promise<ContainerRow[]> {
  const { data } = await supabase.from('ff_containers').select('id, container_no, size_type, seal_no, custom_seal_no, empty_yard_name, packages, gross_weight_kg, net_weight_kg, vgm_kg, tare_kg, description').eq('ff_shipment_id', shipmentDbId).order('created_at').order('id')
  return blankStandIns((data as ContainerRow[]) ?? [])
}

/** How the booking itself counts the free days: the last day, and whether from the discharge port or the final port. */
async function freeClock(shipmentDbId: string): Promise<{ started?: boolean; ends_on?: string; from?: 'POD' | 'FPOD' } | null> {
  const { data } = await supabase.rpc('ff_free_days', { p_ff: shipmentDbId })
  return (data as { started?: boolean; ends_on?: string; from?: 'POD' | 'FPOD' } | null) ?? null
}

/** The date a lifecycle step shows (earliest container date, else the booking date), read by step code from the step dates. */
async function stepDate(shipmentDbId: string, code: 'imp_discharged' | 'exp_sailed' | 'imp_on_board'): Promise<string | null> {
  const { data } = await supabase.rpc('ff_step_eff', { p_ff: shipmentDbId })
  return ((data as { step_code: string; eff: string | null }[] | null) ?? []).find((r) => r.step_code === code)?.eff ?? null
}

const titleCase = (s: string) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase())
const addDays = (iso: string, d: number) => { const t = new Date(iso.slice(0, 10) + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10) }
/** The calendar day in India: a date-only value as it is, a timestamp converted (a UTC slice lost a day for midnight-IST dates). */
const datePart = (v: string | null | undefined) => {
  if (!v) return ''
  const s = String(v)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

/** The days text and the end of free time follow the number of days and the discharge date, so editing the days on the form updates both. */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
/** "27/11/2026", "27-Nov-2026" or "2026-11-27" to an ISO day; '' when it is none of them, or no day of the calendar (45/13/2026). */
export function isoFromTyped(v: string | null | undefined): string {
  const s = (v ?? '').trim()
  const w = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ,]*(\d{4})$/), d = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/)
  const mi = w ? MONTHS.indexOf(w[2].toLowerCase()) + 1 : d ? Number(d[2]) : 0, p = w ?? d
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : p && mi ? `${p[3]}-${String(mi).padStart(2, '0')}-${p[1].padStart(2, '0')}` : ''
  const t = iso ? new Date(iso + 'T00:00:00Z') : null
  return t && !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : ''
}

/** What the free days are counted from: the discharge, or the arrival at the final port. */
const fromText = (p: { free_from?: string }) => p.free_from || 'discharge'
export function deriveFreeTime<T extends { free_from?: string; free_days_n?: string; discharge_iso?: string; eta_pod?: string; free_time_est?: boolean; free_days: string; free_time_ends: string }>(p: T): T {
  const n = p.free_days_n !== undefined && p.free_days_n.trim() !== '' ? Number(p.free_days_n) : NaN
  if (!Number.isFinite(n) || n < 0) return { ...p, free_days: 'To be advised', free_time_ends: '' }
  // Until a discharge is recorded the POD ETA typed on the form stands in for it, so typing the ETA alone is enough.
  const base = p.free_time_est && !(p.free_from && p.discharge_iso) && isoFromTyped(p.eta_pod) ? isoFromTyped(p.eta_pod) : p.discharge_iso
  const ends = base ? addDays(base, n - 1) : ''
  return { ...p, free_days: `${n} days from ${fromText(p)}`, free_time_ends: ends ? fmtDate(ends) : '' }
}

function userBlock() {
  const s = useAuthStore.getState()
  const me = s.profile
  const co = s.companies.find((c) => c.id === s.activeCompanyId)
  return `${me?.name?.trim() || ROLE_LABELS[(me?.role ?? 'documentation') as keyof typeof ROLE_LABELS] || me?.role || ''}, ${co?.name ?? 'RKS Global Logistics'}`
}

export const shipmentTypeOf = (mode: string) => (mode === 'Sea FCL' ? 'FCL/FCL · Port to port' : mode === 'Sea LCL' ? 'LCL/LCL · Port to port' : mode)

/** The CAN issue form's starting values: everything comes from the booking and can be corrected before issue. */
export async function buildCanPayload(f: FfShipment): Promise<Omit<CanPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>> {
  const [consignee, containers, stepped, clock] = await Promise.all([loadParty(f.consigneePartyId ?? f.bookingPartyId), f.dbId ? loadContainers(f.dbId) : Promise.resolve([]), f.dbId ? stepDate(f.dbId, 'imp_discharged') : Promise.resolve(null), f.dbId ? freeClock(f.dbId) : Promise.resolve(null)])
  // once the booking counts the free days, the notice says the same last day as the booking
  const discharged = f.freeDays && clock?.started && clock.ends_on ? addDays(clock.ends_on, 1 - f.freeDays) : clock?.from === 'FPOD' ? null : stepped, toFinal = clock?.from === 'FPOD' && !!f.fpod
  const cname = nameOf(consignee, f.consignee || f.customerName)
  const days = f.freeDays ?? null
  // Free time ends = discharge date + free days - 1. Until a discharge is recorded the POD ETA stands in for it, marked (est.).
  const base = discharged ?? datePart((toFinal && f.fpodEta) || f.podEta)
  const est = !discharged
  const ends = base && days !== null ? addDays(base, days - 1) : ''
  const cs: CanContainer[] = containers.map((c) => ({
    no: c.container_no ?? '', size: c.size_type ?? '', seal: c.seal_no ?? '',
    description: c.description || f.commodity || '', packages: c.packages ?? '',
    gross: c.gross_weight_kg !== null ? fmt3(Number(c.gross_weight_kg)) : '', net: c.net_weight_kg !== null ? fmt3(Number(c.net_weight_kg)) : '',
  }))
  return {
    job_no: f.ref,
    consignee_name: cname,
    consignee_address: addressOf(consignee),
    consignee_ids: [consignee?.iec && `IEC ${consignee.iec}`, consignee?.gstin && `GSTIN ${consignee.gstin}`].filter(Boolean).join(' · '),
    notify: !f.notifyParty || f.notifyParty === f.consignee || f.notifyParty === cname ? 'SAME AS CONSIGNEE' : f.notifyParty,
    shipper: f.shipper ?? '',
    cha: f.chaName ?? '',
    eta_pod: f.podEta ? fmtDate(f.podEta) : '',
    vessel_voyage: [f.vesselName, f.voyageNo].filter(Boolean).join(' / '),
    igm: f.igmNo ? `${f.igmNo}${f.igmDate ? ` / ${fmtDate(f.igmDate)}` : ''}` : 'To be advised',
    igm_item: f.igmItemNo || 'To be advised',
    free_days_n: days !== null ? String(days) : '',
    discharge_iso: toFinal && est && !f.fpodEta ? '' : base, // without a date for the final port the ETA on the form stands in
    free_from: toFinal ? `arrival at ${f.fpod}` : undefined,
    free_days: days !== null ? `${days} days from ${toFinal ? `arrival at ${f.fpod}` : 'discharge'}` : 'To be advised',
    free_time_ends: ends ? fmtDate(ends) : '',
    free_time_est: est,
    cfs: f.cfsName || f.terminal || 'To be advised',
    empty_yard: f.emptyContainerYardOrigin || 'As per DO',
    pol: f.portOfLoading || f.origin || '',
    etd_pol: f.polEtd ? fmtDate(f.polEtd) : '',
    pod: f.destination || '',
    place_of_delivery: f.fpod || f.destination || '',
    hbl_no: f.hblNo || '',
    mbl_line: `${f.mblNo || '—'} / ${f.lineName || '—'}`,
    shipment_type: shipmentTypeOf(f.mode),
    hbl_terms: f.hblFreightTerms || '',
    containers: cs,
    totals: totalsOf(cs),
  }
}

const routeOf = (f: FfShipment) => `${titleCase(f.portOfLoading || f.origin || '')} to ${titleCase(f.destination || '')}`
/** F59 (SQL 3401; Kinetic freight too, SQL 3674): an import certificate's freight from the sell rate the Admins entered. The database sends the sell only, never the buy. `other` = a sell that is not in USD. */
export async function certFreight(f: FfShipment): Promise<{ lines: CertLine[]; other: string | null }> {
  if (!f.dbId || !featureOn('freight_certificate')) return { lines: [], other: null }
  const { data } = await supabase.rpc('ff_cert_freight', { p_ff: f.dbId })
  const rows = (data as SellRow[] | null) ?? []
  return { lines: freightFromSell(rows, routeOf(f)), other: rows.find((r) => r.currency !== 'USD')?.currency ?? null }
}

export async function buildFcPayload(f: FfShipment): Promise<Omit<FcPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>> {
  const [shipper, consignee, containers, onBoard, rates] = await Promise.all([
    loadParty(f.shipperPartyId), loadParty(f.consigneePartyId ?? f.bookingPartyId),
    f.dbId ? loadContainers(f.dbId) : Promise.resolve([]),
    f.dbId ? stepDate(f.dbId, f.bookingType === 'Import' ? 'imp_on_board' : 'exp_sailed') : Promise.resolve(null),
    f.dbId ? supabase.from('ff_rate_lines').select('item_name, quantity, unit, currency, sell_rate, amount').eq('ff_shipment_id', f.dbId).ilike('item_name', '%ocean freight%') : Promise.resolve({ data: [] }),
  ])
  const cs = containers.map((c) => ({ no: c.container_no ?? '', size: c.size_type ?? '' }))
  const sizes = new Set(cs.map((c) => c.size.trim()).filter(Boolean))
  const freight = (((rates as { data: { item_name: string; quantity: number; unit: string; currency: string; sell_rate: number; amount: number }[] | null }).data) ?? []).filter((r) => r.currency === 'USD' && (!featureOn('freight_certificate') || Number(r.sell_rate) > 0)).map((r) => ({ // never a line of 0; the Freight Certificate is always in USD (C8): an ocean freight line in another currency does not appear on it
    description: `Ocean freight, ${titleCase(f.portOfLoading || f.origin || '')} to ${titleCase(f.destination || '')}`,
    // "Per 20' container": the size without its type letters (GP, HC ...)
    basis: sizes.size === 1 ? `Per ${Array.from(sizes)[0].replace(/\s*[A-Za-z]{2}$/, '')} container` : r.unit ? `Per ${r.unit.toLowerCase()}` : 'Per container',
    qty: String(r.quantity), currency: r.currency, rate: money(Number(r.sell_rate)), amount: money(Number(r.amount)),
  }))
  if (!freight.length) freight.push(...(await certFreight(f)).lines)
  const cur = 'USD'
  const total = freight.reduce((a, r) => a + num(r.amount), 0)
  // a day still to come is a plan, not "shipped on board": it stays blank and the window says so
  const blDate = f.blDate || (onBoard && onBoard <= datePart(new Date().toISOString()) ? onBoard : '')
  return {
    job_no: f.ref,
    shipper_name: nameOf(shipper, f.shipper), shipper_address: addressOf(shipper),
    consignee_name: nameOf(consignee, f.consignee || f.customerName), consignee_address: addressOf(consignee),
    bl_no: f.hblNo || f.mblNo || '',
    bl_date: blDate ? fmtDate(blDate) : '',
    vessel_voyage: [f.vesselName, f.voyageNo].filter(Boolean).join(' / '),
    pol: f.portOfLoading || f.origin || '', pod: f.destination || '',
    goods: f.commodity || '',
    containers: cs,
    containers_heading: containersHeading(cs),
    freight,
    terms: f.mblFreightTerms || f.hblFreightTerms || '',
    total: money(total), currency: cur,
    words: total > 0 ? certificateWords(amountInWords(total, cur)) : '',
  }
}

/** Recompute the parts of a payload that depend on other parts after the form edits them. */
export function refreshFc(p: Omit<FcPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>) {
  const total = p.freight.reduce((a, r) => a + num(r.amount), 0)
  return { ...p, containers_heading: containersHeading(p.containers), total: money(total), currency: 'USD', words: total > 0 ? certificateWords(amountInWords(total, 'USD')) : '' }
}

// ── issuing ───────────────────────────────────────────────────────────────────────────────────────
export interface NumberState { number: string; revision: number; existing: boolean }
/** What the next issue of this document would carry: the number (new, or the existing one when revising) and the revision. */
export async function numberState(f: FfShipment, kind: DocKind): Promise<NumberState> {
  const { data } = await supabase.from('ff_doc_files').select('doc_number, revision').eq('ff_shipment_id', f.dbId as string).eq('slot', kind).eq('kind', 'issued').is('deleted_at', null).order('revision', { ascending: false }).limit(1)
  const prev = (data as { doc_number: string; revision: number }[] | null)?.[0]
  if (prev) return { number: prev.doc_number, revision: prev.revision + 1, existing: true }
  const { data: no } = await supabase.rpc('ff_doc_number_preview', { p_kind: kind })
  return { number: String(no ?? ''), revision: 0, existing: false }
}

/** The values of the latest issued version of a document (a revision starts from them, so what was corrected at first issue is not lost). */
export async function lastIssuedBody(f: FfShipment, kind: DocKind): Promise<Record<string, unknown> | null> {
  const { data } = await supabase.from('ff_doc_files').select('payload').eq('ff_shipment_id', f.dbId as string).eq('slot', kind).eq('kind', 'issued').order('revision', { ascending: false }).limit(1)
  const p = (data as { payload: Record<string, unknown> | null }[] | null)?.[0]?.payload
  if (!p) return null
  const { number, issue_date, issued_by, issued_at, revision, revision_label, company, ...body } = p as Record<string, unknown>
  void number; void issue_date; void issued_by; void issued_at; void revision; void revision_label; void company
  return body
}

export const revisionLabel = (r: number) => (r === 0 ? 'Original' : `Revision ${r}`)

export function commonFields(ns: NumberState, company: CompanyBlock) {
  const now = new Date()
  return {
    number: ns.number, revision: ns.revision, revision_label: revisionLabel(ns.revision), company,
    issue_date: fmtDate(now), issued_by: userBlock(), issued_at: fmtDateTime(now).replace(' IST', ''),
  }
}

/** Builds the PDF in the browser from a payload. */
export async function renderPdf(kind: DocKind, payload: CanPayload | FcPayload | GenPayload, logoUrl: string | null): Promise<Blob> {
  const [{ pdf }, { createElement }, { CanDocument, FreightCertDocument, GenericDocument }, { loadInvoiceFonts }] = await Promise.all([
    import('@react-pdf/renderer'), import('react'), import('./pdf/templates/RksDocuments'), import('./pdf/templates/InvoiceDocument'),
  ])
  const fonts = await loadInvoiceFonts()
  if (kind === 'CAN') {
    // the container table repeats its column headings at the top of each further page
    const { withRepeatedHeadings } = await import('./pdf/templates/docKit')
    return withRepeatedHeadings((lay) => pdf(createElement(CanDocument, { p: payload as CanPayload, f: fonts, logo: logoUrl, lay }) as never).toBlob())
  }
  if (kind === 'FREIGHT_CERT') return pdf(createElement(FreightCertDocument, { p: payload as FcPayload, f: fonts, logo: logoUrl }) as never).toBlob()
  const { specOfGeneric } = await import('./docSpec')
  return pdf(createElement(GenericDocument, { spec: specOfGeneric(payload as GenPayload), f: fonts, logo: logoUrl }) as never).toBlob()
}

/** Stores the PDF and takes the number in one go (the database function rolls the number back if anything fails). */
export async function issueDocument(f: FfShipment, kind: DocKind, payload: CanPayload | FcPayload | GenPayload, blob: Blob): Promise<{ number: string } | { error: string }> {
  const slotFolder = kind
  // file name: booking no. + document type + version
  const fileName = `${f.ref.replace(/[^A-Za-z0-9]+/g, '-')}_${kind}_v${payload.revision + 1}.pdf`
  const path = `${tenantId()}/${f.dbId}/${slotFolder}/${Date.now()}-${fileName}`
  const up = await supabase.storage.from('ff-doc-files').upload(path, blob, { contentType: 'application/pdf', upsert: false })
  if (up.error) return { error: up.error.message }
  const { data, error } = await supabase.rpc('issue_ff_document', {
    p_ff: f.dbId, p_kind: kind, p_expected: payload.number, p_revision: payload.revision, p_payload: payload, p_path: path, p_name: fileName, p_size: blob.size,
  })
  if (error) return { error: error.message }
  return { number: String(data) }
}

export { containersHeading, totalsOf }

// ── drafts, approval, portal flag ────────────────────────────────────────────────────────────────
export async function loadDraft(shipmentDbId: string, kind: DocKind): Promise<{ payload: Record<string, unknown>; saved_by_name: string | null; saved_at: string } | null> {
  const { data } = await supabase.from('ff_doc_drafts').select('payload, saved_by_name, saved_at').eq('ff_shipment_id', shipmentDbId).eq('slot', kind).maybeSingle()
  return (data as { payload: Record<string, unknown>; saved_by_name: string | null; saved_at: string } | null) ?? null
}
export async function listDraftKinds(shipmentDbId: string): Promise<Record<string, string>> {
  const { data } = await supabase.from('ff_doc_drafts').select('slot, saved_at').eq('ff_shipment_id', shipmentDbId)
  return Object.fromEntries(((data as { slot: string; saved_at: string }[]) ?? []).map((r) => [r.slot, r.saved_at]))
}
export async function saveDraft(shipmentDbId: string, kind: DocKind, body: Record<string, unknown>): Promise<string | null> {
  const { error } = await supabase.rpc('save_ff_doc_draft', { p_ff: shipmentDbId, p_kind: kind, p_payload: body })
  return error?.message ?? null
}
export async function discardDraft(shipmentDbId: string, kind: DocKind): Promise<string | null> {
  const { error } = await supabase.rpc('discard_ff_doc_draft', { p_ff: shipmentDbId, p_kind: kind })
  return error?.message ?? null
}
export async function setPortalVisible(id: string, visible: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('set_ff_doc_portal', { p_id: id, p_visible: visible })
  return error?.message ?? null
}
/** Portal rule 19: slots whose invoice file the customer does not see now, though it was sent, and why (SQL 3803). */
export async function papersHeld(shipmentDbId: string): Promise<Record<string, string>> {
  const { data } = await supabase.rpc('staff_portal_papers_held', { p_ff: shipmentDbId })
  return Object.fromEntries(((data as { slot: string; why: string }[] | null) ?? []).map((r) => [r.slot, r.why]))
}
export async function approveFile(id: string, approved: boolean): Promise<string | null> {
  const { error } = await supabase.rpc('approve_ff_doc_file', { p_id: id, p_approved: approved })
  return error?.message ?? null
}
export type { GenBody }
