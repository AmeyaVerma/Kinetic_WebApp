import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/**
 * F125: open bookings where buy, sell or the MBL freight terms are not entered (SQL 3362, rks_rates_missing). A reminder, never a stop. The
 * database gives it to Admins only, so staff learn nothing about buy. A rate left at 0 counts as not entered.
 */
export interface RatesMissing { booking_id: string; ref: string; customer: string | null; booking_type: string; eta: string | null; buy: boolean; sell: boolean; terms: boolean; missing: string[]; /** Kinetic (SQL 3648) */ kind?: 'freight' | 'nvocc' | null }
export async function loadRatesMissing(): Promise<RatesMissing[] | null> {
  const { data, error } = await supabase.rpc('rks_rates_missing')
  return error ? null : ((data as RatesMissing[] | null) ?? [])
}
/** undefined while loading, null when it could not be read or this person may not see it. */
export function useRatesMissing(on: boolean): RatesMissing[] | null | undefined {
  const [rows, setRows] = useState<RatesMissing[] | null | undefined>(on ? undefined : null)
  useEffect(() => {
    if (!on) { setRows(null); return }
    let live = true
    void loadRatesMissing().then((r) => { if (live) setRows(r) })
    return () => { live = false }
  }, [on])
  return rows
}
export const ratesCounts = (rows: RatesMissing[]) => ({ n: rows.length, buy: rows.filter((r) => r.buy).length, sell: rows.filter((r) => r.sell).length, terms: rows.filter((r) => r.terms).length })
