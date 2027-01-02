import { supabase } from './supabaseClient'
import { fmtDate } from './dates'

/** What stands beside a booking's rates (SQL 4082, Admins only): ancillary profit, the Incentive paid mark, the line's bill above buy + rebate, and on Kinetic NVOCC the incentive and rebate per container. */
export interface LineOver { id: string; nv: boolean; ref: string | null; line: string | null; n: number; billed: number; payable: number; excess: number }
export interface IncentivePaid { id: string; amount: number; currency: string; paid_on: string; how: string; marked_by_name: string | null }
/** An issued Tax Invoice and the ocean freight on it: that final sell is locked (SQL 4099). */
export interface SellLock { currency: string; rate: number; invoice: string }
export interface RateParts {
  /** false on a server without SQL 4082: the new boxes stay away */ on: boolean
  ancillary: number | null; ancillaryCur: string; incentive: number | null; rebate: number | null
  closed: boolean; customer: string; paid: IncentivePaid | null; over: LineOver | null; locks: SellLock[]
}
export const NO_PARTS: RateParts = { on: false, ancillary: null, ancillaryCur: 'USD', incentive: null, rebate: null, closed: false, customer: '', paid: null, over: null, locks: [] }
export type BookingId = { ff: string } | { nv: string }
const args = (b: BookingId) => ('ff' in b ? { p_ff: b.ff, p_booking: null } : { p_ff: null, p_booking: b.nv })

export async function loadRateParts(b: BookingId): Promise<RateParts> {
  const col = 'ff' in b ? 'ff_shipment_id' : 'booking_id', id = 'ff' in b ? b.ff : b.nv
  const [p, paid, over, who, done, lock] = await Promise.all([
    supabase.from('booking_rate_parts').select('incentive_rate, rebate_rate, ancillary, ancillary_cur').eq(col, id).maybeSingle(),
    supabase.from('incentive_payments').select('id, amount, currency, paid_on, how, marked_by_name').eq(col, id).is('undone_at', null).maybeSingle(),
    supabase.rpc('line_over_payable', args(b)),
    'ff' in b ? supabase.from('ff_shipments').select('customer_name, closed_at').eq('id', id).maybeSingle() : supabase.from('bookings').select('booking_party_name').eq('id', id).maybeSingle(),
    'ff' in b ? null : supabase.from('booking_milestones').select('completed_at').eq('booking_id', id).eq('key', 'lc_close').not('completed_at', 'is', null).limit(1),
    supabase.rpc('sell_lock', args(b)),
  ])
  if (p.error) return NO_PARTS
  const r = p.data as { incentive_rate: number; rebate_rate: number; ancillary: number; ancillary_cur: string } | null
  const w = who.data as { customer_name?: string | null; closed_at?: string | null; booking_party_name?: string | null } | null
  const n = (v: number | undefined) => (Number(v ?? 0) > 0 ? Number(v) : null)
  return {
    on: true, ancillary: n(r?.ancillary), ancillaryCur: r?.ancillary_cur ?? 'USD', incentive: n(r?.incentive_rate), rebate: n(r?.rebate_rate),
    closed: !!w?.closed_at || !!done?.data?.length, customer: w?.customer_name || w?.booking_party_name || 'the customer',
    paid: (paid.data as IncentivePaid | null) ?? null, over: ((over.data as LineOver[] | null) ?? [])[0] ?? null,
    locks: ((lock.data as SellLock[] | null) ?? []).map((x) => ({ ...x, rate: Number(x.rate) })),
  }
}
export const saveRateParts = async (b: BookingId, p: { incentive?: number | null; rebate?: number | null; ancillary: number | null; ancillaryCur: string }) =>
  (await supabase.rpc('booking_rate_parts_save', { ...args(b), p: { incentive: p.incentive ?? 0, rebate: p.rebate ?? 0, ancillary: p.ancillary ?? 0, ancillary_cur: p.ancillaryCur } })).error?.message ?? null
export const markIncentivePaid = async (b: BookingId, on: string, how: string) => (await supabase.rpc('incentive_mark_paid', { ...args(b), p_on: on, p_how: how })).error?.message ?? null
export const undoIncentivePaid = async (id: string) => (await supabase.rpc('incentive_mark_undo', { p_id: id })).error?.message ?? null

/** The Tax Invoice that locks this final sell; null while it can still be changed. */
export const lockedBy = (locks: SellLock[], currency: string, sell: number | null | undefined): string | null => locks.find((x) => x.currency === currency && x.rate === sell)?.invoice ?? null
/** With the final sell locked, what goes to the incentive comes out of the ocean freight, and the other way round. */
export const splitLocked = (sell: number, incentive: number | null) => { const i = Math.min(Math.max(incentive ?? 0, 0), sell); return { ocean: Math.round((sell - i) * 100) / 100, incentive: i || null } }

const num = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
/** "Line's invoice is USD 1,140 per container. That is USD 36 more than buy + rebate (1,104), USD 612 on 17 containers." */
export const overText = (o: LineOver) => `Line’s invoice is USD ${num(o.billed / o.n)} per container. That is USD ${num(o.excess / o.n)} more than buy + rebate (${num(o.payable / o.n)}), USD ${num(o.excess)} on ${o.n} container${o.n === 1 ? '' : 's'}.`
export const paidText = (p: IncentivePaid) => `Paid on ${fmtDate(p.paid_on)} · ${p.how}${p.marked_by_name ? ` · marked by ${p.marked_by_name}` : ''}`
