import { supabase } from './supabaseClient'
import { freeForCustomer } from './klFreeDays'
import type { Booking } from './types'
import type { DepotRecord, LiveCro, ResolvedMasters } from './pdf/opDocSnapshot'

/**
 * Everything beside the booking that its papers print: the depots, surveyor and CHA it points at, the CRO that is out, the day the first
 * container arrived and the last free day of each container. One reader for the document maker and the DO desk, so both print the same.
 * Throws when something could not be read: a paper is never made from half a reading.
 */
const fail = () => new Error('The booking could not be read just now. Try again.')

async function row<T>(table: string, id?: string | null): Promise<T | null> {
  if (!id) return null
  const { data, error } = await supabase.from(table).select('*').eq('id', id).maybeSingle()
  if (error) throw fail()
  return (data as T | null) ?? null
}
type Depot = DepotRecord & { id: string; merged_into?: string | null }
/** the depot as it is now: one that was merged into another prints as that one */
async function depotNow(id?: string | null): Promise<Depot | null> {
  let d = await row<Depot>('empty_depots', id)
  for (let n = 0; d?.merged_into && n < 10; n++) { const to = await row<Depot>('empty_depots', d.merged_into); if (!to) break; d = to }
  return d
}
type CroRow = { cro_no: string | null; version: number | null; qty: number | null; size_group: string | null; depot_id: string | null; valid_until: string | null; released_to: string | null; free_days: number | null; status: string | null; voided_at: string | null }

/** The CRO that is out: not void, the newest version. null when none is issued. */
export async function loadLiveCro(bookingId: string): Promise<LiveCro | null> {
  const { data, error } = await supabase.from('cro_documents').select('cro_no, version, qty, size_group, depot_id, valid_until, released_to, free_days, status, voided_at').eq('booking_id', bookingId).order('version', { ascending: false })
  if (error) { if (error.code === 'PGRST205' || error.code === '42P01') return null; throw fail() }
  const c = ((data ?? []) as CroRow[]).find((x) => !x.voided_at && x.status !== 'Void' && x.status !== 'Cancelled')
  if (!c) return null
  return { no: c.cro_no ?? '', version: Number(c.version ?? 1), qty: Number(c.qty ?? 0), sizeGroup: c.size_group ?? '', validUntil: c.valid_until, releasedTo: c.released_to ?? '', freeDays: c.free_days, depot: await depotNow(c.depot_id) }
}

export async function loadOpMasters(booking: Booking): Promise<ResolvedMasters> {
  const nvocc = booking.module === 'nvocc' && !!booking.dbId, inbound = nvocc && booking.direction === 'Import'
  const [depot, returnDepot, surveyor, cha, cro, marks, clock] = await Promise.all([
    row<DepotRecord>('empty_depots', booking.depotId), row<DepotRecord>('empty_depots', booking.returnDepotId),
    row<NonNullable<ResolvedMasters['surveyor']>>('surveyors', booking.surveyorRefId), row<{ name: string }>('chas', booking.chaId),
    nvocc ? loadLiveCro(booking.dbId!) : null,
    inbound ? supabase.from('container_activity_marks').select('completed_at').eq('booking_id', booking.dbId!).in('key', ['vessel_arrived', 'discharge']).not('completed_at', 'is', null).order('completed_at').limit(1) : null,
    // the last free day is told only when somebody has checked or set the free days
    inbound && freeForCustomer(booking, 't', null, true) ? supabase.rpc('kl_box_clock', { p_booking: booking.dbId }) : null,
  ])
  if (marks?.error || clock?.error) throw fail()
  const lastFree: Record<string, string> = {}
  for (const x of (clock?.data ?? []) as { container_no: string; first_charge_date: string | null }[]) {
    if (x.first_charge_date) lastFree[x.container_no.toUpperCase()] = new Date(Date.parse(x.first_charge_date.slice(0, 10)) - 86400000).toISOString().slice(0, 10)
  }
  return { depot, returnDepot, surveyor, cha, cro, arrivedOn: ((marks?.data ?? []) as { completed_at: string }[])[0]?.completed_at ?? null, lastFree }
}
