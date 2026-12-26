import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { teuOfBooking, type OpsRow } from '../reports/ops/opsReportData'

/**
 * Change 6 at Kinetic (19 Dec 2026): Enquiries reuse the RKS page, tables and reports (SQL 1560, Admin only, company-scoped).
 * Kinetic's own part is the NVOCC side: an enquiry won as an NVOCC booking (public.bookings) is linked by enquiries.nvocc_booking_id
 * (SQL 1740, not applied yet), and NVOCC bookings count as bookings in the enquiry figures next to freight jobs.
 * Everything here works before 1740 is applied: the link is then left out and the screens say so.
 */

const noColumn = (m: string) => /nvocc_booking_id|column|schema cache/i.test(m)

/** Marks the enquiry Won and links the NVOCC booking. Admin only (the table refuses anyone else). */
export async function linkEnquiryToNvocc(enquiryId: string, bookingId: string, by: string | null): Promise<{ linked: boolean; error?: string }> {
  const r = await supabase.from('enquiries').update({ status: 'Won', nvocc_booking_id: bookingId, decided_by_name: by }).eq('id', enquiryId)
  if (!r.error) return { linked: true }
  if (!noColumn(r.error.message)) return { linked: false, error: r.error.message }
  // before 1740: marked Won without the link
  const w = await supabase.from('enquiries').update({ status: 'Won', decided_by_name: by }).eq('id', enquiryId)
  return w.error ? { linked: false, error: w.error.message } : { linked: false }
}

/** enquiry id -> its linked NVOCC booking (id and number). Empty before 1740 is applied. */
export async function loadNvoccLinks(enquiryIds: string[]): Promise<Map<string, { id: string; ref: string }>> {
  const out = new Map<string, { id: string; ref: string }>()
  const ids = [...new Set(enquiryIds.filter(Boolean))]
  if (!ids.length) return out
  const links: { id: string; nvocc_booking_id: string | null }[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase.from('enquiries').select('id, nvocc_booking_id').in('id', ids.slice(i, i + 200)).not('nvocc_booking_id', 'is', null)
    if (error) return out
    links.push(...((data ?? []) as { id: string; nvocc_booking_id: string | null }[]))
  }
  const bIds = [...new Set(links.map((l) => l.nvocc_booking_id).filter(Boolean))] as string[]
  const refs = new Map<string, string>()
  for (let i = 0; i < bIds.length; i += 200) {
    const { data } = await supabase.from('bookings').select('id, booking_ref').in('id', bIds.slice(i, i + 200))
    for (const b of (data ?? []) as { id: string; booking_ref: string | null }[]) refs.set(b.id, b.booking_ref ?? '')
  }
  for (const l of links) if (l.nvocc_booking_id) out.set(l.id, { id: l.nvocc_booking_id, ref: refs.get(l.nvocc_booking_id) || 'NVOCC booking' })
  return out
}

/** The item a quoted freight rate is sold under: the active Sales item for ocean freight, or freight. Null when the list has none. */
export async function freightItem(): Promise<{ id: string; name: string } | null> {
  const { data } = await supabase.from('invoice_items').select('id, name').eq('active', true).in('applies_to', ['Sales', 'Sales and Purchase']).ilike('name', '%freight%').order('name').limit(200)
  const l = (data ?? []) as { id: string; name: string }[]
  return l.find((i) => /^ocean freight( charges)?$/i.test(i.name.trim())) ?? l.find((i) => /^freight( charges)?$/i.test(i.name.trim())) ?? null
}

type Rec = Record<string, unknown>
const s = (v: unknown): string => (v == null ? '' : String(v).trim())
const day = (v: unknown): string => {
  const t = s(v)
  if (!t) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d)
}

/** Columns read. None is money. */
const COLS = 'id, booking_ref, direction, cross_trade, booking_party_id, booking_party_name, shipper, origin_agent_id, pod_agent_id, pol, pod, final_place_of_discharge, '
  + 'shipping_line, vessel_name, voyage_no, etd, eta, container_qty, container_type, container_details, booking_date, created_at, workflow_status, cancelled, voided, hbl_no, igm_no'

/**
 * Kinetic NVOCC bookings of the active company in the Reports row shape, so the enquiry figures (party page Enquiries tab, Reports
 * Enquiries tab) count them as bookings beside the freight jobs. Test, voided and cancelled bookings are left out. The agent is the
 * POD agent on an export and the origin agent on an import (the same reading as Convert to NVOCC booking). No agent lag: NVOCC
 * bookings keep no booking request / confirmed dates.
 */
export async function loadKlNvoccOpsRows(): Promise<OpsRow[]> {
  const tenant = useAuthStore.getState().activeCompanyId
  const recs: Rec[] = []
  for (let from = 0; ; from += 1000) {
    let q = supabase.from('bookings').select(COLS).eq('module', 'nvocc').or('is_test.is.null,is_test.eq.false')
    if (tenant) q = q.eq('tenant_id', tenant)
    const { data, error } = await q.order('id').range(from, from + 999)
    if (error) throw new Error(error.message)
    const chunk = (data ?? []) as unknown as Rec[]
    recs.push(...chunk)
    if (chunk.length < 1000) break
  }
  const live = recs.filter((r) => r.cancelled !== true && r.voided !== true && s(r.workflow_status) !== 'Cancelled')
  const agentIds = [...new Set(live.flatMap((r) => [s(r.origin_agent_id), s(r.pod_agent_id)]).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))]
  const agentName = new Map<string, string>()
  for (let i = 0; i < agentIds.length; i += 200) {
    const { data } = await supabase.from('agents').select('id, name').in('id', agentIds.slice(i, i + 200))
    for (const a of (data ?? []) as { id: string; name: string | null }[]) agentName.set(a.id, a.name ?? '')
  }
  return live.map((r) => {
    const types = new Map<string, number>()
    for (const c of Array.isArray(r.container_details) ? r.container_details as Rec[] : []) { const t = s(c?.containerType); if (t) types.set(t, (types.get(t) ?? 0) + 1) }
    const t = teuOfBooking({ rows: [...types].map(([tt, n]) => ({ t: tt, n })), count: s(r.container_qty), size: '', type: s(r.container_type) })
    const direction: OpsRow['direction'] = r.direction === 'Import' ? 'Import' : r.direction === 'Export' ? 'Export' : ''
    const date = day(r.booking_date) || day(r.created_at)
    const pol = s(r.pol), pod = s(r.pod)
    const agent = agentName.get(s(direction === 'Import' ? r.origin_agent_id : r.pod_agent_id)) ?? ''
    return {
      id: s(r.id), ref: s(r.booking_ref), direction, mode: 'NVOCC',
      customer: s(r.booking_party_name), consignee: '', shipper: s(r.shipper), agent, pol, pod, fpod: s(r.final_place_of_discharge),
      polCountry: '', podCountry: '', fpodCountry: '', lane: `${pol || '—'} → ${pod || '—'}`,
      line: s(r.shipping_line), vessel: [s(r.vessel_name), s(r.voyage_no)].filter(Boolean).join(' '), freightTerms: '',
      status: s(r.workflow_status) || 'Open', handling: 'Active', lifecycle: 'Not started', lcDone: 0, lcTotal: 0, lastStep: '',
      date, month: date.slice(0, 7), etd: day(r.etd), eta: day(r.eta), arrived: '', cfs: '', cha: '', igmNo: s(r.igm_no), hblNo: s(r.hbl_no),
      ...t, typesLabel: [...types].sort((a, b) => b[1] - a[1]).map(([tt, n]) => `${n} × ${tt}`).join(', '),
      dsrBookingConfirmed: '', dsrSiConfirmed: '', dsrBlConfirm: '', dsrOnBoard: '', dsrPortOut: '', dsrEmptyDropoff: '',
      created: day(r.created_at), customerId: s(r.booking_party_id), agentLagDays: null,
    }
  })
}
