import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { simpleInvoicingPath } from '../components/layout/nav'

/** How many invoices wait for the signed-in person: undefined while loading, null when it could not be read. 0, with nothing asked, until the app
    has the Invoice approvals page. Read again when the tab is shown. */
export function useInvoicesToApprove(on: boolean): number | null | undefined {
  const ready = on && simpleInvoicingPath() === '/invoice-approvals'
  const [n, setN] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    if (!ready) return
    let live = true
    const read = () => {
      if (document.visibilityState !== 'visible') return
      void Promise.resolve(supabase.rpc('rks_invoice_approval_count')).then(({ data, error }) => { if (live) setN(error ? null : Number(data ?? 0)) }, () => { if (live) setN(null) })
    }
    read()
    document.addEventListener('visibilitychange', read)
    return () => { live = false; document.removeEventListener('visibilitychange', read) }
  }, [ready])
  return ready ? n : 0
}
