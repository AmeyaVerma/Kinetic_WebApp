import { istDay } from './dates'
import { supabase } from './supabaseClient'
import { readAll } from './readAll'

/** One order for every bookings list: booking request date (lifecycle step 1), then creation date, then booking number. Newest first. */
export interface OrderKey { requestDate?: string | null; createdAt?: string | null; ref?: string | null }

const day = (s?: string | null) => (s ? s.slice(0, 10) : '')

export function compareNewestFirst(a: OrderKey, b: OrderKey): number {
  const ra = day(a.requestDate), rb = day(b.requestDate)
  // a booking with no request date sorts by its creation date alone (its creation day stands in)
  const ka = ra || day(a.createdAt), kb = rb || day(b.createdAt)
  if (ka !== kb) return ka < kb ? 1 : -1
  const ca = a.createdAt ?? '', cb = b.createdAt ?? ''
  if (ca !== cb) return ca < cb ? 1 : -1
  return (b.ref ?? '').localeCompare(a.ref ?? '', undefined, { numeric: true })
}

export const sortNewestFirst = <T extends OrderKey>(rows: T[]): T[] => [...rows].sort(compareNewestFirst)

/** Step 1 date ("Booking request received") for the given bookings, keyed by booking id. */
export async function loadRequestDates(ids?: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (ids && !ids.length) return out
  // every page (stability check 20 Dec): one request stops at 1000 rows whatever .limit() asks for
  const { data } = await readAll<{ ff_shipment_id: string; step_date: string }>((from, to) => {
    let q = supabase.from('ff_step_dates').select('ff_shipment_id, step_date').in('step_code', ['imp_request', 'exp_request']).not('step_date', 'is', null)
    if (ids) q = q.in('ff_shipment_id', ids.slice(0, 1000))
    return q.order('id').range(from, to)
  })
  for (const r of (data as { ff_shipment_id: string; step_date: string }[]) ?? []) out.set(r.ff_shipment_id, r.step_date)
  return out
}

/**
 * Sort by on the RKS Bookings list. "Newest" is the one order every bookings list already uses (request date, then creation date); "Oldest" is its exact reverse.
 * "Date" is the arrival date for an Import (POD ETA, else ETA) and the sailing date for an Export (POL ETD, else ETD); in the All view each row uses its own direction.
 * Upcoming dates come first, soonest first; dates already past come after them, most recent first; a booking with no date goes last. Ties fall back to newest.
 */
export type SortMode = 'newest' | 'oldest' | 'date'
export const SORT_LABEL: Record<SortMode, string> = { newest: 'Newest', oldest: 'Oldest', date: 'Arrival date / Sailing date' }
export const parseSort = (v: string | null | undefined): SortMode => (v === 'oldest' || v === 'date' ? v : 'newest')
type DateKey = OrderKey & { bookingType?: string | null; polEtd?: string | null; etd?: string | null; podEta?: string | null; eta?: string | null }
export const keyDate = (f: DateKey): string => {
  const raw = f.bookingType === 'Export' ? (f.polEtd || f.etd) : (f.podEta || f.eta)
  return raw ? String(raw).slice(0, 10) : ''
}
export function sortBookings<T extends DateKey>(rows: T[], mode: SortMode, today: string = istDay(new Date())): T[] {
  if (mode === 'newest') return [...rows].sort(compareNewestFirst)
  if (mode === 'oldest') return [...rows].sort((a, b) => compareNewestFirst(b, a))
  return [...rows].sort((a, b) => {
    const da = keyDate(a), db = keyDate(b)
    if (!da || !db) { if (da === db) return compareNewestFirst(a, b); return da ? -1 : 1 }
    const fa = da >= today, fb = db >= today
    if (fa !== fb) return fa ? -1 : 1
    if (da !== db) return fa ? (da < db ? -1 : 1) : (da < db ? 1 : -1)
    return compareNewestFirst(a, b)
  })
}

/** Typed container rows per booking, grouped by type ("40'RF" x 8, "20'GP" x 8), keyed by booking id. Containers with no type are not counted here. */
export async function loadContainerTypes(only?: string): Promise<Map<string, { t: string; n: number }[]>> {
  const out = new Map<string, { t: string; n: number }[]>()
  const { data } = await readAll<{ ff_shipment_id: string; size_type: string | null }>((from, to) => {
    let q = supabase.from('ff_containers').select('id, ff_shipment_id, size_type').not('size_type', 'is', null)
    if (only) q = q.eq('ff_shipment_id', only)
    return q.order('id').range(from, to)
  })
  const per = new Map<string, Map<string, number>>()
  for (const r of (data as { ff_shipment_id: string; size_type: string | null }[]) ?? []) {
    const t = (r.size_type ?? '').trim()
    if (!t) continue
    const m = per.get(r.ff_shipment_id) ?? new Map<string, number>()
    m.set(t, (m.get(t) ?? 0) + 1)
    per.set(r.ff_shipment_id, m)
  }
  for (const [id, m] of per) out.set(id, [...m.entries()].map(([t, n]) => ({ t, n })))
  return out
}
