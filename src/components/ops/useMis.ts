import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { misOf, type Mis, type MisData } from '../../lib/misReport'
import type { Report } from '../../lib/companyReport'

/** The MIS figures (SQL 3581) on top of a Company report already read. undefined while loading, null when they could not be read. */
export function useMis(r: Report): Mis | null | undefined {
  const [d, setD] = useState<MisData | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.rpc('mis_report_data')).then(({ data, error }) => { if (live) setD(error ? null : (data as MisData | null)) }, () => { if (live) setD(null) })
    return () => { live = false }
  }, [])
  return useMemo(() => (d ? misOf(r, d) : d), [r, d])
}
