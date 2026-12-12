import { supabase } from './supabaseClient'

export type FfBookingMoney = { id: string; sell_amount: number | null; quoted_sell: number | null; sales_owner_id: string | null }

/** Admin-only money of one booking (0831: sell, quoted sell and sales owner are hidden from staff in the database).
 *  Falls back to the plain table read while 0831 is not applied yet. */
export async function ffBookingMoney(id: string): Promise<FfBookingMoney | null> {
  const r = await supabase.rpc('ff_booking_money', { p_ids: [id] })
  if (!r.error) return ((r.data as FfBookingMoney[] | null) ?? [])[0] ?? null
  const t = await supabase.from('ff_shipments').select('id, sell_amount, quoted_sell, sales_owner_id').eq('id', id).maybeSingle()
  return (t.data as FfBookingMoney | null) ?? null
}
