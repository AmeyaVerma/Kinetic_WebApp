import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { buildReport, type CrData, type Report } from '../../lib/companyReport'
import { todayIso } from './format'

/** The Company report's data (SQL 2990). undefined while loading, null when it could not be read or this person may not see it. */
export function useCompanyReport(enabled = true, /** change it to read again, for example after rates were saved */ again = 0): Report | null | undefined {
  const [data, setData] = useState<CrData | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) return
    let live = true
    void Promise.resolve(supabase.rpc('md_company_report')).then(({ data: d, error }) => { if (live) setData((was) => (error ? was ?? null : (d as CrData | null))) }, () => { if (live) setData((was) => was ?? null) }) // a later read that fails keeps what is on screen
    return () => { live = false }
  }, [enabled, again])
  return useMemo(() => (!enabled ? null : data ? buildReport(data, todayIso()) : data), [enabled, data])
}
