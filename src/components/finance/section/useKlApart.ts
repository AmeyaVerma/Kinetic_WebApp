import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

/**
 * What the Kinetic Finance overview has to say beside its figures. For everyone: whether Zoho is connected, where its bills come from. For Admins only, as the line it
 * stands under: how many invoices of the old ERP Finance leaves out (the MIS and the Company report count them). A number of invoices, never an amount.
 */
export function useKlApart(on: boolean, admin: boolean, from: string, to: string) {
  const [v, setV] = useState<{ old: number | null; zoho: boolean | null } | undefined>(undefined)
  useEffect(() => {
    if (!on) return
    let live = true
    const old = admin ? supabase.from('invoices').select('id', { count: 'exact', head: true }).eq('type', 'AR').eq('status', 'Draft').eq('doc_kind', 'Tax Invoice').or('made_in_erp.is.null,made_in_erp.eq.false')
      .is('deleted_at', null).is('cancelled_at', null).eq('is_test', false).gte('invoice_date', from).lte('invoice_date', to) : null
    void Promise.all([old, supabase.from('zoho_connections').select('connected').maybeSingle()])
      .then(([o, z]) => { if (live) setV({ old: !o || o.error ? null : o.count, zoho: z.error ? null : !!(z.data as { connected: boolean | null } | null)?.connected }) }, () => undefined)
    return () => { live = false }
  }, [on, admin, from, to])
  return v
}
