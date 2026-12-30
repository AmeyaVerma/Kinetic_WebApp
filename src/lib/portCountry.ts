import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/** The country of each sea port in the master, by id. Empty until it is read. */
export function usePortCountries(ids: (string | null | undefined)[]): Record<string, string> {
  const [at, setAt] = useState<Record<string, string>>({})
  const key = [...new Set(ids.filter((x): x is string => !!x))].sort().join(',')
  useEffect(() => {
    if (!key) return
    let live = true
    void Promise.resolve(supabase.from('sea_ports').select('id, country').in('id', key.split(','))).then(({ data }) => {
      if (live && data) setAt((m) => ({ ...m, ...Object.fromEntries((data as { id: string; country: string | null }[]).map((r) => [r.id, r.country ?? ''])) }))
    }, () => undefined)
    return () => { live = false }
  }, [key])
  return at
}
