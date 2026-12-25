import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { zohoLateText, type ZohoLateState } from '../../lib/zohoLate'

/** F199: a red note on Home when no hourly Zoho job has finished well for two hours. The database gives it only to Admins and to the person who works with Zoho (SQL 3413). */
export function ZohoLateNote() {
  const [late, setLate] = useState<ZohoLateState | null>(null)
  useEffect(() => {
    let live = true
    const read = () => {
      if (document.visibilityState !== 'visible') return
      void Promise.resolve(supabase.rpc('zoho_jobs_late')).then(({ data, error }) => { if (live && !error) setLate((data as ZohoLateState | null) ?? null) }, () => undefined)
    }
    read()
    const t = setInterval(read, 15 * 60_000)
    return () => { live = false; clearInterval(t) }
  }, [])
  if (!late) return null
  return (
    <div role="alert" data-testid="zoho-late" className="flex items-start gap-3 rounded-card max-md:flex-wrap border border-danger/40 bg-ers px-4 py-3 text-fs-body text-text">
      <AlertTriangle size={18} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
      <span className="min-w-0 flex-1 max-md:basis-[80%]"><b className="block font-semibold text-danger">Zoho is not being read</b>
        <span className="block text-text-2">{zohoLateText(late, Date.now())}{late.reason ? ` Zoho's answer: ${late.reason}` : ''}</span></span>
      <Link to="/finance/bank" className="ops-btn shrink-0 max-md:ml-[30px]">Open Bank</Link>
    </div>
  )
}
