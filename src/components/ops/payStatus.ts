import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'

/**
 * 1610 (RKS, Ameya 19 Dec 2026): Paid, Pending or Not invoiced for each booking, for the DSR and the Customer sheet.
 * Reads rks_booking_pay_status (a status word only, never an amount). Before SQL 1610 is on the database, or for a
 * company that is not RKS, the map stays empty and the column shows a dash.
 */
export function useBookingPayStatus(ids: string[] | undefined, on: boolean): Map<string, string> {
  const [map, setMap] = useState<Map<string, string>>(new Map())
  const key = on && ids ? [...ids].sort().join(',') : ''
  useEffect(() => {
    if (!key) { setMap(new Map()); return }
    let live = true
    const all = key.split(',')
    void (async () => {
      const next = new Map<string, string>()
      for (let i = 0; i < all.length; i += 200) {
        const { data, error } = await supabase.rpc('rks_booking_pay_status', { p_ids: all.slice(i, i + 200) })
        if (error) break
        for (const r of (data as { ff_shipment_id: string; pay_status: string }[]) ?? []) next.set(r.ff_shipment_id, r.pay_status)
      }
      if (live) setMap(next)
    })()
    return () => { live = false }
  }, [key])
  return map
}

export const payChipCls = (w: string | undefined) =>
  w === 'Paid' ? 'bg-emerald-100 text-emerald-800' : w === 'Pending' ? 'bg-amber-100 text-amber-800' : 'bg-surface-head text-text-2'
