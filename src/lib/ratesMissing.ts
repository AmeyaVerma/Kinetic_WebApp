import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/**
 * F125: open bookings where buy, sell or the MBL freight terms are not entered (SQL 3362 and 3648, rks_rates_missing). A reminder, never a stop. The
 * database gives it to Admins only, so staff learn nothing about buy. A rate left at 0 counts as not entered.
 */
export interface RatesMissing { booking_id: string; ref: string; customer: string | null; booking_type: string; eta: string | null; buy: boolean; sell: boolean; terms: boolean; missing: string[]; /** NVOCC (Kinetic, SQL 3648): buy means slot cost */ kind?: 'freight' | 'nvocc' }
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
export const ratesCounts = (rows: RatesMissing[]) => ({ n: rows.length, nv: rows.filter((r) => r.kind === 'nvocc').length, slot: rows.filter((r) => r.buy && r.kind === 'nvocc').length, buy: rows.filter((r) => r.buy && r.kind !== 'nvocc').length, sell: rows.filter((r) => r.sell).length, terms: rows.filter((r) => r.terms).length })
/** Where the rates of a booking are typed: its Rates tab in Freight, its charges and slot cost in NVOCC. */
export const ratesHref = (r: RatesMissing) => (r.kind === 'nvocc' ? `/nvocc/${encodeURIComponent(r.ref)}?tab=rates` : `/freight/${r.booking_id}?tab=rates`)
