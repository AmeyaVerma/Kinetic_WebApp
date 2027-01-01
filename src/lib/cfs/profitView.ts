import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { isFx } from '../../components/finance/section/fxFinance'

const asked = new Map<string, Promise<boolean>>()

/**
 * Who sees profit and loss. Siddharth, 1 Jan 2027, for Fedrex: "no profit and loss for anyone except me and capt khurana", so there the database says it (SQL 3928); another company: every Admin, as before.
 * Until the answer is there, and when it cannot be read, nothing is shown. A preview of somebody else shows none either.
 */
export function useSeesProfit(): boolean {
  const admin = useIsAdminView(), me = useCurrentUser()?.id, preview = useAuthStore((s) => s.previewAs), company = useAuthStore((s) => s.activeCompanyId), fx = isFx()
  const ask = fx && admin && !!me && !preview ? `${me}|${company}` : ''
  const [yes, setYes] = useState('')
  useEffect(() => {
    if (!ask) return
    let live = true
    let q = asked.get(ask)
    if (!q) { q = Promise.resolve(supabase.rpc('cfs_sees_profit')).then(({ data, error }) => { if (error) asked.delete(ask); return !error && data === true }, () => { asked.delete(ask); return false }); asked.set(ask, q) }
    void q.then((ok) => { if (live && ok) setYes(ask) })
    return () => { live = false }
  }, [ask])
  return fx ? !!ask && yes === ask : admin
}
