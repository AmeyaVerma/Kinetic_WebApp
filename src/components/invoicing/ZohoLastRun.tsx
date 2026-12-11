import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

/** One line: when the Zoho check last ran (RKS Invoicing, bug 42). Nothing is shown when the person may not see the check. */
export function ZohoLastRun() {
  const [t, setT] = useState<string | null | undefined>(undefined)
  const [push, setPush] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.rpc('zoho_check_summary')).then(({ data, error }) => {
      if (!live) return
      if (error) { setT(undefined); return }
      const s = data as { ran?: boolean; ran_at?: string } | null
      setT(s?.ran && s.ran_at ? s.ran_at : null)
    })
    // S10: the last time an invoice was sent to Zoho, so the line is not "not run yet" when sends have happened
    void Promise.resolve(supabase.from('invoices').select('zoho_push_attempt').not('zoho_push_attempt', 'is', null).order('zoho_push_attempt', { ascending: false }).limit(1)).then(({ data }) => {
      if (live) setPush(((data as { zoho_push_attempt: string }[] | null) ?? [])[0]?.zoho_push_attempt ?? null)
    })
    return () => { live = false }
  }, [])
  if (t === undefined && !push) return null
  return <p className="text-[11px] text-muted">Zoho last sent: {push ? fmtDateTime(push) : 'nothing sent yet'} · check last run: {t ? fmtDateTime(t) : 'not run yet'}</p>
}
