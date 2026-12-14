import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

export interface LineBookingNoUse { id: string; ref: string; stage: string; created_at: string }

/**
 * Part E (final decisions, SQL 1183): other bookings of this company that already carry this line booking number (closed and cancelled
 * ones included). Warns only: 0710 already refuses a repeat among ongoing bookings. Empty until 1183 is applied.
 * `exclude` is the booking being edited (its database id), so it never warns about itself.
 */
export function useLineBookingNoClash(value: string | null | undefined, exclude?: string | null): LineBookingNoUse[] {
  const [rows, setRows] = useState<LineBookingNoUse[]>([])
  const v = (value ?? '').trim()
  useEffect(() => {
    if (v.length < 3) { setRows([]); return }
    let live = true
    const t = setTimeout(() => {
      void Promise.resolve(supabase.rpc('rks_line_booking_no_used', { p_no: v, p_exclude: exclude ?? null })).then(({ data, error }) => {
        if (live) setRows(error ? [] : ((data as LineBookingNoUse[] | null) ?? []))
      }, () => { if (live) setRows([]) })
    }, 400)
    return () => { live = false; clearTimeout(t) }
  }, [v, exclude])
  return rows
}
