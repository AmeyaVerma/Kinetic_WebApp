import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useCfsTenant } from './core'

/** Other billing (Siddharth, 31 Dec 2026): our own cost on a job order, taken off its margin. Admin only, in the database too (SQL 3921); on no invoice, statement or paper. */
export interface OtherBilling { id: string; job_order_id: string; spent_on: string; detail: string; paid_to: string | null; per: 'container' | 'job'; qty: number; rate: number; amount: number; paid_on: string | null; note: string | null; created_by_name: string | null }
export const otherTotal = (rows: Pick<OtherBilling, 'job_order_id' | 'amount'>[], jo?: string) => rows.filter((r) => !jo || r.job_order_id === jo).reduce((s, r) => s + Number(r.amount), 0)

/** The entries of one job order, or of every one. Not asked for at all when `on` is false (anyone but an Admin). */
export function useOtherBilling(on: boolean, jo?: string) {
  const tenant = useCfsTenant(); const [n, setN] = useState(0); const reload = useCallback(() => setN((x) => x + 1), [])
  const [s, setS] = useState<{ rows: OtherBilling[]; error: string | null }>({ rows: [], error: null })
  useEffect(() => {
    if (!on || !tenant) { setS({ rows: [], error: null }); return }
    let live = true
    let q = supabase.from('cfs_other_billing').select('id, job_order_id, spent_on, detail, paid_to, per, qty, rate, amount, paid_on, note, created_by_name').eq('tenant_id', tenant).is('removed_at', null)
    if (jo) q = q.eq('job_order_id', jo)
    void q.order('spent_on').limit(20000).then(({ data, error }) => { if (live) setS({ rows: (data as OtherBilling[] | null) ?? [], error: error ? 'Other billing could not be read, so profit here is without it. Reload the page.' : null }) })
    return () => { live = false }
  }, [on, tenant, jo, n])
  return { ...s, reload }
}
