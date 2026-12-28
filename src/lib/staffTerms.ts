import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

export interface StaffTermsAsk { id: string; body: string; changed: boolean }

/** kr/028: what this person has to accept before the ERP opens, or null. Asked once for each company and page load; the database keeps the answer. When it cannot be asked the ERP opens. */
export function useStaffTerms(company: string | null | undefined, on: boolean): [StaffTermsAsk | null, () => void] {
  const [ask, setAsk] = useState<StaffTermsAsk | null>(null)
  useEffect(() => {
    setAsk(null)
    if (!on || !company) return
    let gone = false
    void Promise.resolve(supabase.rpc('staff_terms_status')).then(({ data }) => {
      const d = data as (StaffTermsAsk & { ask: boolean }) | null
      if (!gone && d?.ask) setAsk({ id: d.id, body: d.body, changed: d.changed })
    }, () => undefined)
    return () => { gone = true }
  }, [company, on])
  return [ask, () => setAsk(null)]
}
