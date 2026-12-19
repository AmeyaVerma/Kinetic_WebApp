import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'

/**
 * Quote requests (19 Dec 2026, features list section 2; SQL 1800). A customer asks for a quote (portal, mail, phone); sales types
 * the SELL only, with a validity date, and sends it. Nothing is priced by the system ("no instant quotes"). Each request is also an
 * enquiry (SQL 1560), kept in step by the database. Buy rates are rate_cards (side 'buy'), which only Admins can read, so the margin
 * shows to Admins only and is never saved on the quote.
 */

export type QuoteStatus = 'New' | 'Quoted' | 'Accepted' | 'Declined' | 'Expired' | 'Booked' | 'Withdrawn'
export type QuoteSource = 'portal' | 'mail' | 'phone' | 'whatsapp' | 'visit'
export type QuoteBasis = 'box' | 'bl' | 'shipment'
export type QuoteCurrency = 'USD' | 'INR' | 'EUR' | 'AED'
export type CloseReason = 'rate' | 'no_equipment' | 'no_space' | 'customer_dropped' | 'agent_not_confirmed'

export const QUOTE_CURRENCIES: QuoteCurrency[] = ['USD', 'INR', 'EUR', 'AED']
export const BASIS_LABEL: Record<QuoteBasis, string> = { box: 'Per box', bl: 'Per BL', shipment: 'Per shipment' }
export const SOURCE_LABEL: Record<QuoteSource, string> = { portal: 'Portal', mail: 'Mail', phone: 'Phone', whatsapp: 'WhatsApp', visit: 'Visit' }
export const CLOSE_REASONS: { key: CloseReason; label: string }[] = [
  { key: 'rate', label: "Rate didn't work" },
  { key: 'no_equipment', label: 'No equipment' },
  { key: 'no_space', label: 'No space or vessel' },
  { key: 'customer_dropped', label: 'Customer dropped it' },
  { key: 'agent_not_confirmed', label: "Agent didn't confirm" },
]
export const closeLabel = (k: string | null | undefined) => CLOSE_REASONS.find((r) => r.key === k)?.label ?? ''
export const STATUS_LABEL: Record<QuoteStatus, string> = {
  New: 'Waiting for a quote', Quoted: 'Quote sent', Accepted: 'Accepted', Declined: 'Declined', Expired: 'Expired', Booked: 'Booked', Withdrawn: 'Closed',
}

export interface QuoteBoxes { type: string; n: number }
export interface QuoteLine { charge: string; basis: QuoteBasis; box: string | null; amount: number; currency: QuoteCurrency }

export interface QuoteRequest {
  id: string
  request_no: string
  received_at: string
  source: QuoteSource
  customer_party_id: string | null
  customer_name: string
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  direction: 'Export' | 'Import'
  service: 'NVOCC' | 'Forwarding'
  pol: string | null
  pod: string | null
  fpod: string | null
  containers: QuoteBoxes[]
  cargo_date: string | null
  commodity: string | null
  remarks: string | null
  status: QuoteStatus
  quote_lines: QuoteLine[]
  valid_until: string | null
  quote_note: string | null
  quote_terms: string | null
  quote_version: number
  quoted_at: string | null
  quoted_by_name: string | null
  last_sent_at: string | null
  answered_at: string | null
  decline_reason: CloseReason | null
  wanted_rate: number | null
  decline_note: string | null
  enquiry_id: string | null
  booking_kind: 'nvocc' | 'ff' | null
  booking_id: string | null
  booking_ref: string | null
  created_by_name: string | null
}

const COLS = 'id, request_no, received_at, source, customer_party_id, customer_name, contact_name, contact_email, contact_phone, direction, service, pol, pod, fpod, containers, cargo_date, commodity, remarks, status, quote_lines, valid_until, quote_note, quote_terms, quote_version, quoted_at, quoted_by_name, last_sent_at, answered_at, decline_reason, wanted_rate, decline_note, enquiry_id, booking_kind, booking_id, booking_ref, created_by_name'

export const tidyBoxes = (v: unknown): QuoteBoxes[] =>
  Array.isArray(v) ? v.map((x) => ({ type: String((x as QuoteBoxes)?.type ?? '').trim(), n: Math.max(0, Math.floor(Number((x as QuoteBoxes)?.n) || 0)) })).filter((x) => x.n > 0 && x.type) : []

export const tidyLines = (v: unknown): QuoteLine[] =>
  Array.isArray(v) ? v.map((x) => {
    const l = (x ?? {}) as Record<string, unknown>
    const basis = (['box', 'bl', 'shipment'].includes(String(l.basis)) ? l.basis : 'box') as QuoteBasis
    const currency = (QUOTE_CURRENCIES.includes(String(l.currency) as QuoteCurrency) ? l.currency : 'USD') as QuoteCurrency
    return { charge: String(l.charge ?? '').trim(), basis, box: l.box ? String(l.box) : null, amount: Number(l.amount) || 0, currency }
  }).filter((l) => l.charge) : []

export function rowToRequest(r: Record<string, unknown>): QuoteRequest {
  const q = r as unknown as QuoteRequest
  return { ...q, containers: tidyBoxes(r.containers), quote_lines: tidyLines(r.quote_lines), wanted_rate: r.wanted_rate == null ? null : Number(r.wanted_rate), quote_version: Number(r.quote_version) || 0 }
}

/** Every request of the active company, newest first. Quotes past their date are marked Expired first. */
export async function loadQuoteRequests(): Promise<QuoteRequest[]> {
  await Promise.resolve(supabase.rpc('expire_quote_requests')).catch(() => undefined)
  const tenant = useAuthStore.getState().activeCompanyId
  const out: QuoteRequest[] = []
  for (let from = 0; ; from += 1000) {
    let q = supabase.from('quote_requests').select(COLS)
    if (tenant) q = q.eq('tenant_id', tenant)
    const { data, error } = await q.order('received_at', { ascending: false }).range(from, from + 999)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as Record<string, unknown>[]
    out.push(...rows.map(rowToRequest))
    if (rows.length < 1000) break
  }
  return out
}

export async function loadQuoteRequest(id: string): Promise<QuoteRequest | null> {
  const { data, error } = await supabase.from('quote_requests').select(COLS).eq('id', id).maybeSingle()
  return error || !data ? null : rowToRequest(data as Record<string, unknown>)
}

export async function loadQuoteTerms(): Promise<{ terms: string; days: number }> {
  const tenant = useAuthStore.getState().activeCompanyId
  let q = supabase.from('quote_settings').select('terms, default_valid_days')
  if (tenant) q = q.eq('tenant_id', tenant)
  const { data } = await q.maybeSingle()
  const d = data as { terms: string | null; default_valid_days: number | null } | null
  return { terms: d?.terms ?? '', days: d?.default_valid_days ?? 14 }
}

export async function saveQuoteTerms(terms: string, days: number, by: string | null): Promise<string | null> {
  const tenant = useAuthStore.getState().activeCompanyId
  const { error } = await supabase.from('quote_settings').upsert({ ...(tenant ? { tenant_id: tenant } : {}), terms: terms.trim() || null, default_valid_days: days, updated_by_name: by, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id' })
  return error ? error.message : null
}

const rpcErr = async (p: PromiseLike<{ error: { message: string } | null }>) => { const { error } = await p; return error ? error.message : null }
export const sendQuote = (id: string, lines: QuoteLine[], validUntil: string, note: string) =>
  rpcErr(supabase.rpc('quote_request_send', { p_id: id, p_lines: lines.map((l) => ({ ...l, amount: String(round2(l.amount)) })), p_valid_until: validUntil, p_note: note || null }))
export const closeRequest = (id: string, reason: CloseReason, note: string) => rpcErr(supabase.rpc('quote_request_close', { p_id: id, p_reason: reason, p_note: note || null }))
export const reopenRequest = (id: string) => rpcErr(supabase.rpc('quote_request_reopen', { p_id: id }))
export const answerForCustomer = (id: string, accept: boolean, reason?: CloseReason, wanted?: number | null, note?: string) =>
  rpcErr(supabase.rpc('quote_request_answer', { p_id: id, p_accept: accept, p_reason: reason ?? null, p_wanted: wanted ?? null, p_note: note || null }))
export const markBooked = (id: string, kind: 'nvocc' | 'ff', bookingId: string | null, ref: string) =>
  rpcErr(supabase.rpc('quote_request_booked', { p_id: id, p_kind: kind, p_booking_id: bookingId, p_ref: ref }))

// ── pure helpers (tests/quotes) ─────────────────────────────────────────────────────────────────────

export const round2 = (n: number) => Math.round(n * 100) / 100
export const boxesLabel = (b: QuoteBoxes[]) => b.map((c) => `${c.n} × ${c.type}`).join(', ')
export const boxCount = (b: QuoteBoxes[]) => b.reduce((a, c) => a + c.n, 0)
export const laneLabel = (q: Pick<QuoteRequest, 'pol' | 'pod' | 'fpod'>) => `${q.pol || '?'} → ${q.pod || '?'}${q.fpod && q.fpod !== q.pod ? ` → ${q.fpod}` : ''}`

/** How many of a line's unit the shipment has: per box counts the boxes of its type (or all boxes when no type), else 1. */
export function unitsOf(l: Pick<QuoteLine, 'basis' | 'box'>, boxes: QuoteBoxes[]): number {
  if (l.basis !== 'box') return 1
  return l.box ? boxes.filter((b) => b.type === l.box).reduce((a, b) => a + b.n, 0) : boxCount(boxes)
}

/** The total per currency for the whole shipment. */
export function totalsByCurrency(lines: QuoteLine[], boxes: QuoteBoxes[]): { currency: QuoteCurrency; amount: number }[] {
  const m = new Map<QuoteCurrency, number>()
  for (const l of lines) m.set(l.currency, round2((m.get(l.currency) ?? 0) + l.amount * unitsOf(l, boxes)))
  return QUOTE_CURRENCIES.filter((c) => m.has(c)).map((c) => ({ currency: c, amount: m.get(c)! }))
}

/** Same rule as the database (quote_freight_of): the first per-box line whose charge says freight, else the first per-box line. */
export function freightOf(lines: QuoteLine[]): QuoteLine | null {
  const box = lines.filter((l) => l.basis === 'box')
  return box.find((l) => /freight/i.test(l.charge)) ?? box[0] ?? null
}

/** Problems that stop a send, in plain words; empty when the quote can go. */
export function quoteProblems(lines: QuoteLine[], validUntil: string, today: string): string[] {
  const out: string[] = []
  if (!lines.length) out.push('at least one charge')
  if (lines.some((l) => !l.charge.trim())) out.push('a name for every charge')
  if (lines.some((l) => !(l.amount > 0))) out.push('an amount above 0 on every line')
  if (!validUntil) out.push('a valid until date')
  else if (validUntil < today) out.push('a valid until date from today on')
  return out
}

/** Minutes between two times, or from `from` to now. */
export const minutesBetween = (from: string, to?: string | null) => Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 60000))

/** "35 min", "4 h 10 min", "2 d 3 h". */
export function durationLabel(min: number): string {
  if (min < 60) return `${min} min`
  if (min < 24 * 60) { const h = Math.floor(min / 60); const m = min % 60; return m ? `${h} h ${m} min` : `${h} h` }
  const d = Math.floor(min / 1440); const h = Math.floor((min % 1440) / 60)
  return h ? `${d} d ${h} h` : `${d} d`
}

/** Reply time per salesperson: requests quoted, average and slowest minutes from received to first quote. */
export function replyTimes(rows: Pick<QuoteRequest, 'received_at' | 'quoted_at' | 'quoted_by_name'>[]): { name: string; quoted: number; avgMin: number; maxMin: number }[] {
  const m = new Map<string, number[]>()
  for (const r of rows) {
    if (!r.quoted_at) continue
    const name = r.quoted_by_name || 'Not recorded'
    m.set(name, [...(m.get(name) ?? []), minutesBetween(r.received_at, r.quoted_at)])
  }
  return [...m.entries()].map(([name, xs]) => ({ name, quoted: xs.length, avgMin: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length), maxMin: Math.max(...xs) }))
    .sort((a, b) => a.avgMin - b.avgMin)
}

/** Buy rates on file that fit a lane and box type today (reference only, Admins). Port names match loosely, either way round. */
export interface BuyRate { id: string; vendor_name: string | null; origin: string | null; destination: string | null; equipment: string | null; charge_code: string | null; rate: number; currency: string; valid_from: string | null; valid_to: string | null }
const portKey = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '')
const portFits = (a: string | null | undefined, b: string | null | undefined) => { const x = portKey(a), y = portKey(b); return !!x && !!y && (x.includes(y) || y.includes(x)) }
export function matchBuyRates(rates: BuyRate[], pol: string | null, pod: string | null, box: string | null, today: string): BuyRate[] {
  return rates.filter((r) => portFits(r.origin, pol) && portFits(r.destination, pod)
    && (!box || !r.equipment || r.equipment.toUpperCase() === box.toUpperCase())
    && (!r.valid_from || r.valid_from <= today) && (!r.valid_to || r.valid_to >= today))
    .sort((a, b) => a.rate - b.rate)
}

// ── Convert to booking ───────────────────────────────────────────────────────────────────────────────

/** The NVOCC New booking form's draft payload (kind 'nvocc'), filled from an accepted request; quoteRequestId links the booking back. */
export function nvoccDraftFrom(q: QuoteRequest): Record<string, unknown> {
  const pick = (name: string | null) => ({ id: null, name: name ?? '' })
  return {
    kind: 'nvocc', quoteRequestId: q.id,
    form: {
      direction: q.direction, customer: { id: q.customer_party_id, name: q.customer_name },
      loading: pick(q.pol), destination: pick(q.pod), fpod: pick(q.fpod && q.fpod !== q.pod ? q.fpod : null),
      boxes: q.containers.map((c) => ({ type: c.type, count: String(c.n) })), commodity: q.commodity ?? '',
    },
  }
}

/** The freight New booking form's draft payload (same keys as NewBooking's form), filled from the request; enquiryId marks its enquiry Won on Confirm. */
export function freightDraftFrom(q: QuoteRequest): Record<string, unknown> {
  const pick = (name: string | null) => ({ id: null, name: name ?? '' })
  const cons = q.containers.flatMap((c) => Array.from({ length: Math.min(99, c.n) }, () => ({ type: c.type, no: '' })))
  return {
    bookingType: q.direction, mode: 'Sea FCL', customer: { id: q.customer_party_id, name: q.customer_name },
    loading: pick(q.pol), destination: pick(q.pod), fpod: pick(q.fpod),
    commodity: q.commodity ?? '', cons, notes: `From quote request ${q.request_no}.`, enquiryId: q.enquiry_id ?? '', quoteRequestId: q.id,
  }
}
