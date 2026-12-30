import { supabase } from './supabaseClient'
import { fmtDate, istDay } from './dates'
import type { Booking } from './types'
import { boxSize, certificateWords, containersHeading } from './ffDocMath'
import type { FcPayload } from './pdf/templates/RksDocuments'

/**
 * SQL 4062: the freight certificate of a Kinetic NVOCC import, made in the RKS window (IssueDocumentDialog). The freight is the Sell the Admins entered and nothing else:
 * the window shows it locked and the database compares it again on Issue.
 */
export type CertBody = Omit<FcPayload, 'number' | 'issue_date' | 'issued_by' | 'issued_at' | 'revision' | 'revision_label' | 'company'>
export interface CertAnswer { problem?: string; lines?: { qty: number; per_box: boolean; rate: number; amount: number }[]; amount?: number; currency?: string; terms?: string | null; note?: string | null }
export interface CertState { number: string; revision: number; existing: boolean; prior: Record<string, unknown> | null; draft: { payload: Record<string, unknown>; saved_by_name: string | null; saved_at: string } | null }

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const title = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())
/** A party typed on the booking: the first line is the name, the rest the address. */
export const partyOf = (t: string | null | undefined) => { const [name = '', ...rest] = String(t ?? '').split('\n').map((x) => x.trim()).filter(Boolean); return { name, address: rest.join(', ') } }

export function certLines(a: CertAnswer, pol: string, pod: string, sizes: string[]): FcPayload['freight'] {
  const one = new Set(sizes.filter(Boolean)), basis = one.size === 1 ? `Per ${[...one][0].replace(/\s*[A-Za-z]+$/, '')} container` : 'Per container'
  return (a.lines ?? []).map((l) => ({ description: `Ocean freight, ${title(pol)} to ${title(pod)}`, basis: l.per_box ? basis : 'Per shipment', qty: String(Number(l.qty)), currency: 'USD', rate: money(Number(l.rate)), amount: money(Number(l.amount)) }))
}

export async function certFreightOf(bookingDbId: string): Promise<CertAnswer> {
  const { data, error } = await supabase.rpc('kl_cert_freight', { p_booking: bookingDbId })
  return error ? { problem: error.message } : ((data as CertAnswer | null) ?? { problem: 'The freight could not be read just now. Try again.' })
}
export async function certState(bookingDbId: string): Promise<CertState> {
  const { data, error } = await supabase.rpc('kl_cert_state', { p_booking: bookingDbId })
  if (error || !data) throw new Error(error?.message ?? 'The certificate could not be opened just now. Try again.')
  return data as CertState
}
export const certDraft = async (bookingDbId: string, body: Record<string, unknown> | null) => (await supabase.rpc('kl_cert_draft', { p_booking: bookingDbId, p_payload: body })).error?.message ?? null

const GONE = ['swapped', 'unallocated', 'removed_from_booking']
/** The certificate as the booking has it now. */
export async function certBody(booking: Booking, a: CertAnswer): Promise<CertBody> {
  const id = booking.dbId!
  const [{ data: b }, { data: bl }, { data: boxes }] = await Promise.all([
    supabase.from('bookings').select('shipper, consignee, vessel_name, voyage_no, pol, pod, commodity, hbl_no, mbl_no, hbl_date, shipped_on_board, etd, container_nos, container_type').eq('id', id).maybeSingle(),
    supabase.from('bls').select('bl_number').eq('booking_id', id).eq('role', 'House').in('status', ['Issued', 'Released']).order('created_at').limit(1).maybeSingle(),
    supabase.from('booking_containers').select('size_group, release_reason, containers(container_no)').eq('booking_id', id).order('allocated_at').order('id'),
  ])
  if (!b) throw new Error('The booking could not be read just now. Try again.')
  const r = b as unknown as Record<string, string | null> & { container_nos: string[] | null }
  let cs = ((boxes as unknown as { size_group: string | null; release_reason: string | null; containers: { container_no: string | null } | null }[] | null) ?? [])
    .filter((c) => !GONE.includes(c.release_reason ?? '')).map((c) => ({ no: c.containers?.container_no ?? '', size: boxSize(c.size_group) }))
  if (!cs.length) cs = (r.container_nos ?? []).filter(Boolean).map((no) => ({ no, size: boxSize(r.container_type) }))
  const s = partyOf(r.shipper), c = partyOf(r.consignee), today = istDay(new Date())
  // shipped on board and the BL date are the ETD at the port of loading; a day still to come is a plan and stays blank
  const day = [r.shipped_on_board, r.etd, r.hbl_date].map((d) => d?.slice(0, 10)).find((d) => d && d <= today)
  const freight = a.problem ? [] : certLines(a, r.pol ?? '', r.pod ?? '', cs.map((x) => x.size)), total = a.problem ? 0 : Number(a.amount ?? 0)
  const { amountInWords } = await import('./invoiceCalc')
  return {
    job_no: booking.bookingRef ?? booking.id, shipper_name: s.name, shipper_address: s.address, consignee_name: c.name, consignee_address: c.address,
    bl_no: (bl as { bl_number: string | null } | null)?.bl_number ?? r.hbl_no ?? r.mbl_no ?? '', bl_date: day ? fmtDate(day) : '', vessel_voyage: [r.vessel_name, r.voyage_no].filter(Boolean).join(' / '),
    pol: r.pol ?? '', pod: r.pod ?? '', goods: r.commodity ?? '', containers: cs, containers_heading: containersHeading(cs), freight, terms: a.terms ?? '',
    total: money(total), currency: 'USD', words: total > 0 ? certificateWords(amountInWords(total, 'USD')) : '',
  }
}

/** Keeps the PDF and takes the number in one go; the database gives the number back when anything is wrong. */
export async function certIssue(booking: Booking, payload: FcPayload, blob: Blob): Promise<{ number: string } | { error: string }> {
  const name = `${(booking.bookingRef ?? booking.id).replace(/[^A-Za-z0-9]+/g, '-')}_FREIGHT_CERT_v${payload.revision + 1}.pdf`, path = `${booking.dbId}/freight_cert/${Date.now()}-${name}`
  const up = await supabase.storage.from('generated-documents').upload(path, blob, { contentType: 'application/pdf', upsert: false })
  if (up.error) return { error: `The file could not be saved: ${up.error.message}` }
  const { data, error } = await supabase.rpc('kl_cert_issue', { p_booking: booking.dbId, p_expected: payload.number, p_revision: payload.revision, p_payload: payload, p_path: path, p_name: name })
  return error ? { error: error.message } : { number: String(data) }
}
