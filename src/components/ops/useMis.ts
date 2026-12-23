import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { misOf, type Mis, type MisData } from '../../lib/misReport'
import type { Report } from '../../lib/companyReport'
import { useCompanyReport } from './useCompanyReport'

/** The MIS report's data (SQL 3150) on top of the Company report's. undefined while loading, null when either could not be read. */
export function useMis(enabled = true): { r: Report; mis: Mis } | null | undefined {
  const r = useCompanyReport(enabled)
  const [d, setD] = useState<MisData | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void Promise.resolve(supabase.rpc('mis_report_data')).then(({ data, error }) => { if (live) setD(error ? null : (data as MisData | null)) }, () => { if (live) setD(null) })
    return () => { live = false }
  }, [enabled])
  return useMemo(() => (!enabled || r === null || d === null ? null : r && d ? { r, mis: misOf(r, d) } : undefined), [enabled, r, d])
}
