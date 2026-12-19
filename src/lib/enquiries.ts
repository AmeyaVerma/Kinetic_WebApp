import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'
import { teuOfType } from '../components/reports/ops/teu'

/**
 * Enquiries (RKS change 6, 19 Dec; SQL 1560). Admin only: the tables refuse every other login, so nothing here is ever shown
 * to staff. An enquiry is the pre-booking record: who asked, for which lane, which boxes, which agent, the rate we quoted,
 * and whether it was Won (and became a booking) or Lost (and why).
 */

export type EnquiryStatus = 'Open' | 'Won' | 'Lost'
export type LossReason = 'rate' | 'no_equipment' | 'no_space' | 'customer_dropped' | 'agent_not_confirmed'

export const LOSS_REASONS: { key: LossReason; label: string }[] = [
  { key: 'rate', label: "Rate didn't work" },
  { key: 'no_equipment', label: 'No equipment' },
  { key: 'no_space', label: 'No space or vessel' },
  { key: 'customer_dropped', label: 'Customer dropped it' },
  { key: 'agent_not_confirmed', label: "Agent didn't confirm" },
]
export const lossLabel = (k: string | null | undefined) => LOSS_REASONS.find((r) => r.key === k)?.label ?? ''

export interface EnquiryBoxes { type: string; n: number }

export interface Enquiry {
  id: string
  enquiry_no: string
  enquiry_date: string
  direction: 'Import' | 'Export' | null
  customer_party_id: string | null
  customer_name: string
  shipper_party_id: string | null
  shipper_name: string | null
  containers: EnquiryBoxes[]
  pol_id: string | null
  pol: string | null
  pod_id: string | null
  pod: string | null
  fpod_id: string | null
  fpod: string | null
  agent_id: string | null
  agent_name: string | null
  quoted_rate: number | null
  quoted_currency: string
  status: EnquiryStatus
  loss_reason: LossReason | null
  wanted_rate: number | null
  loss_note: string | null
  comments: string | null
  booking_id: string | null
  decided_at: string | null
  decided_by_name: string | null
  created_at: string
  created_by_name: string | null
}

const COLS = 'id, enquiry_no, enquiry_date, direction, customer_party_id, customer_name, shipper_party_id, shipper_name, containers, pol_id, pol, pod_id, pod, fpod_id, fpod, agent_id, agent_name, quoted_rate, quoted_currency, status, loss_reason, wanted_rate, loss_note, comments, booking_id, decided_at, decided_by_name, created_at, created_by_name'

/** SQL 1950 (19 Dec strategy data): source, received time, lost to and quote version. Read when the columns are there. */
const COLS_1950 = `${COLS}, source, received_at, lost_to, quote_version`
let has1950: boolean | null = null
const missingCol = (m: string | undefined) => /source|received_at|lost_to|quote_version|column|schema cache/i.test(m ?? '')
const cols = () => (has1950 === false ? COLS : COLS_1950)

const tidyBoxes = (v: unknown): EnquiryBoxes[] =>
  Array.isArray(v) ? v.map((x) => ({ type: String((x as EnquiryBoxes)?.type ?? '').trim(), n: Math.max(0, Math.floor(Number((x as EnquiryBoxes)?.n) || 0)) })).filter((x) => x.n > 0) : []

/** Every enquiry of the active company, newest first (paged, 1000 a request). Optionally one customer's only. */
export async function loadEnquiries(opts: { partyId?: string } = {}): Promise<Enquiry[]> {
  const tenant = useAuthStore.getState().activeCompanyId
  const out: Enquiry[] = []
  for (let from = 0; ; from += 1000) {
    const run = () => {
      let q = supabase.from('enquiries').select(cols())
      if (tenant) q = q.eq('tenant_id', tenant)
      if (opts.partyId) q = q.eq('customer_party_id', opts.partyId)
      return q.order('enquiry_date', { ascending: false }).order('enquiry_no', { ascending: false }).range(from, from + 999)
    }
    let { data, error } = await run()
    if (error && has1950 !== false && missingCol(error.message)) { has1950 = false; ({ data, error } = await run()) }
    else if (!error) has1950 = has1950 ?? cols() === COLS_1950
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as unknown as Enquiry[]
    out.push(...rows.map((r) => ({ ...r, containers: tidyBoxes(r.containers), quoted_rate: r.quoted_rate == null ? null : Number(r.quoted_rate), wanted_rate: r.wanted_rate == null ? null : Number(r.wanted_rate) })))
    if (rows.length < 1000) break
  }
  return out
}

/** One enquiry by id (Admin only; null when it is not there or cannot be read). */
export async function loadEnquiry(id: string): Promise<Enquiry | null> {
  let { data, error } = await supabase.from('enquiries').select(cols()).eq('id', id).maybeSingle()
  if (error && has1950 !== false && missingCol(error.message)) { has1950 = false; ({ data, error } = await supabase.from('enquiries').select(COLS).eq('id', id).maybeSingle()) }
  if (error || !data) return null
  const r = data as unknown as Enquiry
  return { ...r, containers: tidyBoxes(r.containers), quoted_rate: r.quoted_rate == null ? null : Number(r.quoted_rate), wanted_rate: r.wanted_rate == null ? null : Number(r.wanted_rate) }
}

/** Boxes and TEU of an enquiry. A type whose size cannot be read counts as a box, not as TEU. */
export function boxesOf(e: Pick<Enquiry, 'containers'>): { boxes: number; teu: number } {
  let boxes = 0, teu = 0
  for (const c of e.containers) { boxes += c.n; teu += (teuOfType(c.type) ?? 0) * c.n }
  return { boxes, teu }
}
export const boxesLabel = (e: Pick<Enquiry, 'containers'>) => e.containers.map((c) => `${c.n} × ${c.type || '?'}`).join(', ')
export const laneOf = (e: Pick<Enquiry, 'pol' | 'pod'>) => `${e.pol || '—'} → ${e.pod || '—'}`

/** Customer capacity (boxes a month, all forwarders), Admin only (party_sales_profile). */
export async function loadCapacity(partyIds?: string[]): Promise<Map<string, number | null>> {
  const tenant = useAuthStore.getState().activeCompanyId
  let q = supabase.from('party_sales_profile').select('party_id, monthly_capacity_boxes')
  if (tenant) q = q.eq('tenant_id', tenant)
  if (partyIds?.length) q = q.in('party_id', partyIds)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  return new Map(((data ?? []) as { party_id: string; monthly_capacity_boxes: number | null }[]).map((r) => [r.party_id, r.monthly_capacity_boxes]))
}

export async function saveCapacity(partyId: string, boxes: number | null, by: string | null): Promise<string | null> {
  const { error } = await supabase.from('party_sales_profile').upsert({ party_id: partyId, monthly_capacity_boxes: boxes, updated_by_name: by, updated_at: new Date().toISOString() }, { onConflict: 'party_id' })
  return error ? error.message : null
}

/**
 * Convert to booking: the New booking form's draft payload, filled from the enquiry (same keys as NewBooking's form).
 * enquiryId travels with it so the booking, once confirmed, is linked back and the enquiry marked Won.
 */
export function bookingDraftFrom(e: Enquiry): Record<string, unknown> {
  const pick = (id: string | null, name: string | null) => ({ id: id ?? null, name: name ?? '' })
  const cons = e.containers.flatMap((c) => Array.from({ length: Math.min(99, c.n) }, () => ({ type: c.type, no: '' })))
  const note = [`From enquiry ${e.enquiry_no}.`, e.shipper_name ? `Shipper: ${e.shipper_name}.` : '', e.comments ?? ''].filter(Boolean).join(' ')
  return {
    bookingType: e.direction, mode: 'Sea FCL', customer: pick(e.customer_party_id, e.customer_name), agent: pick(e.agent_id, e.agent_name),
    loading: pick(e.pol_id, e.pol), destination: pick(e.pod_id, e.pod), fpod: pick(e.fpod_id, e.fpod),
    cons, notes: note, enquiryId: e.id,
  }
}

/** Days between two YYYY-MM-DD dates (b - a), or null. */
export function daysBetween(a: string, b: string): number | null {
  if (!a || !b) return null
  const d = (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000
  return Number.isFinite(d) && d >= 0 ? Math.round(d) : null
}

export const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : '—')
