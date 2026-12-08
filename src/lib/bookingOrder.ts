import { supabase } from './supabaseClient'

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
  let q = supabase.from('ff_step_dates').select('ff_shipment_id, step_date').in('step_code', ['imp_request', 'exp_request']).not('step_date', 'is', null)
  if (ids) { if (!ids.length) return out; q = q.in('ff_shipment_id', ids.slice(0, 1000)) }
  const { data } = await q.limit(20000)
  for (const r of (data as { ff_shipment_id: string; step_date: string }[]) ?? []) out.set(r.ff_shipment_id, r.step_date)
  return out
}
