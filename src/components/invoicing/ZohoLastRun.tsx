import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

/** One line: when the Zoho check last ran (RKS Invoicing, bug 42). Nothing is shown when the person may not see the check. */
export function ZohoLastRun() {
  const [t, setT] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.rpc('zoho_check_summary')).then(({ data, error }) => {
      if (!live) return
      if (error) { setT(undefined); return }
      const s = data as { ran?: boolean; ran_at?: string } | null
      setT(s?.ran && s.ran_at ? s.ran_at : null)
    })
    return () => { live = false }
  }, [])
  if (t === undefined) return null
  return <p className="text-[11px] text-muted">Zoho check last run: {t ? fmtDateTime(t) : 'not run yet (the ERP-to-Zoho matching check; the Home page runs it)'}</p>
}
