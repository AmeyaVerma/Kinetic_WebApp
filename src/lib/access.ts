import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'

/**
 * Access plan A3: the keys the signed-in person holds, as the SERVER computed them (my_access()). Screens use this only to hide menus, tabs and buttons;
 * the database refuses the data and the action regardless. While "Preview as user" is on, the previewed person's keys are used instead (person_grants, Admin only).
 * An Admin holds every key. Until migration 0280 is applied the keys are the A1 copy of today's access, so the screens look the same.
 */
export interface MyAccess { can: (key: string) => boolean; /** true if the person holds any key for which the test is true */ any: (test: (key: string) => boolean) => boolean; loaded: boolean }

export function useAccess(): MyAccess {
  const user = useCurrentUser()
  const company = useAuthStore((s) => s.activeCompanyId)
  const preview = useAuthStore((s) => s.previewAs)
  const [keys, setKeys] = useState<Set<string> | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') setTick((n) => n + 1) }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  useEffect(() => {
    if (!user?.id) { setKeys(new Set()); return }
    let live = true
    void (async () => {
      if (preview) {
        const { data, error } = await supabase.rpc('person_grants', { p_user: preview.userId })
        if (!live) return
        const rows = (data as { key: string; granted: boolean; requires: string | null }[] | null) ?? []
        const on = new Set(rows.filter((r) => r.granted).map((r) => r.key))
        setKeys(error ? new Set() : new Set([...on].filter((k) => { const r = rows.find((x) => x.key === k); return !r?.requires || on.has(r.requires) })))
        return
      }
      const { data, error } = await supabase.rpc('my_access')
      if (!live) return
      if (error) { setKeys(user.role === 'admin' ? null : new Set()); return }
      setKeys(new Set(((data as { key: string }[] | null) ?? []).map((r) => r.key)))
    })()
    return () => { live = false }
  }, [user?.id, user?.role, company, preview?.userId, tick])
  const admin = !preview && user?.role === 'admin'
  return {
    loaded: keys !== null || admin,
    // Admin sees everything even before the list arrives; others see nothing until it does.
    can: (key) => (admin && keys === null) || (keys?.has(key) ?? false),
    any: (test) => (admin && keys === null) || (keys ? [...keys].some(test) : false),
  }
}
