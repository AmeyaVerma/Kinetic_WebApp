import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'

/**
 * One plain line about Zoho on RKS Invoicing and a booking's Invoicing tab (bug 42; #99 reworded).
 * Says when an invoice was last sent to Zoho. The internal "check last run" wording is gone: the Zoho sync tab
 * shows the connection check itself. Nothing is shown to a person who may not read invoices' Zoho fields.
 */
export function ZohoLastRun() {
  const [push, setPush] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.from('invoices').select('zoho_push_attempt').not('zoho_push_attempt', 'is', null).order('zoho_push_attempt', { ascending: false }).limit(1)).then(({ data, error }) => {
      if (!live) return
      if (error) { setPush(undefined); return }
      setPush(((data as { zoho_push_attempt: string }[] | null) ?? [])[0]?.zoho_push_attempt ?? null)
    })
    return () => { live = false }
  }, [])
  if (push === undefined) return null
  return <p className="text-[11px] text-muted">{push ? `Last invoice sent to Zoho on ${fmtDateTime(push)}` : 'No invoice has been sent to Zoho yet'}</p>
}
