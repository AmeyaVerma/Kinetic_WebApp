import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/**
 * SQL 1991 (19 Dec, Ameya: "please allow dhananjay to edit dates for the closed bookings only till monday"): true while this login holds an
 * unexpired grant to set container dates on closed bookings. Only the container dates honour it (set_ff_container_dates); the rest of a
 * closed booking stays Admin only. Before 1990 is run the call fails and this stays false.
 */
let cached: Promise<string | null> | null = null
export function useClosedDateGrant(): boolean {
  const [until, setUntil] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    cached ??= Promise.resolve(supabase.rpc('my_closed_date_grant_until')).then(({ data, error }) => (error ? null : ((data as string | null) ?? null)), () => null)
    void cached.then((u) => { if (live) setUntil(u) })
    return () => { live = false }
  }, [])
  return !!until && new Date(until).getTime() > Date.now()
}
