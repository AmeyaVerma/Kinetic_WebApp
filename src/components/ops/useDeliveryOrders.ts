import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import type { DoList, MyLanes } from '../../lib/deliveryOrders'
import type { Pass } from '../../lib/myWork'
import { useOpsRole } from './role'

/** Which jobs this login answers for, by the same boxes the database picks a colleague with (SQL 3380, _work_person). */
export function useMyLanes(): MyLanes & { loaded: boolean } {
  const { admin } = useOpsRole()
  const access = useAccess()
  return useMemo(() => ({
    admin, loaded: admin || access.loaded,
    documents: !admin && access.can('home.card.missing.view'), accounts: !admin && access.can('acc.receipts.use'), containers: !admin && access.can('rb.container.repairs.use'),
  }), [admin, access])
}

/** The delivery orders (SQL 3383): undefined while loading, null when this login may not read them. */
export function useDeliveryOrders(on = true): { data: DoList | null | undefined; err: string; reload: () => Promise<DoList | null> } {
  const [data, setData] = useState<DoList | null | undefined>(undefined)
  const [err, setErr] = useState('')
  const reload = useCallback(async () => {
    if (!on) { setData(null); return null }
    const { data: d, error } = await supabase.rpc('rks_delivery_orders')
    setErr(error ? error.message : '')
    setData((was) => (error ? was ?? null : (d as DoList | null) ?? null))
    return error ? null : (d as DoList | null) ?? null
  }, [on])
  useEffect(() => {
    void reload()
    const again = () => { if (document.visibilityState === 'visible') void reload() }
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [reload])
  return { data, err, reload }
}

/** Jobs passed to me and by me (SQL 3380). */
export function usePasses(on = true): { rows: Pass[] | undefined; /** they could not be read: the empty list says nothing */ failed: boolean; reload: () => Promise<void> } {
  const [failed, setFailed] = useState(false)
  const [rows, setRows] = useState<Pass[] | undefined>(undefined)
  const reload = useCallback(async () => {
    if (!on) { setRows([]); return }
    const { data, error } = await supabase.rpc('rks_my_passes')
    setFailed(!!error)
    setRows(error ? [] : (data as Pass[] | null) ?? [])
  }, [on])
  useEffect(() => {
    void reload()
    const again = () => { void reload() }
    window.addEventListener('rks-passes-changed', again)
    return () => window.removeEventListener('rks-passes-changed', again)
  }, [reload])
  return { rows, failed, reload }
}
