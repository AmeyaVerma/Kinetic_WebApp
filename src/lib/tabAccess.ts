import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useCompanyKind } from './company'
import { tabDefault } from '../components/admin/AccessTab'

/**
 * The tick list the sidebar, the Home tiles and the routes read (RKS). Every tab follows it. The database also enforces it where noted in ENFORCED_TABS
 * (their data is refused when unticked); the other tabs are hidden and their routes refused here, and their tables follow as they come under the ticks.
 */
export const ENFORCED_TABS = ['accounts', 'rks_agents', 'soa', 'documents', 'lifecycle']

/** Which tab a path belongs to (null: always open, like Home). */
export function tabOfPath(path: string): string | null {
  const p = path.replace(/\/+$/, '') || '/'
  if (p === '/freight/quotations' || p.startsWith('/freight/quotations/')) return 'master'
  if (p === '/master/vendors' || p.startsWith('/master/vendors/')) return 'master'
  const rules: [string, string][] = [['/freight', 'freight'], ['/tracker', 'tracker'], ['/accounts', 'accounts'], ['/master', 'master'], ['/approvals', 'approvals'], ['/portal/customer', 'customers'], ['/agents', 'rks_agents'], ['/soa', 'soa'], ['/reports', 'reports'], ['/admin/users', 'users']]
  for (const [prefix, tab] of rules) if (p === prefix || p.startsWith(prefix + '/')) return tab
  return null
}

export type TabCheck = ((tab: string | null) => boolean) & { loaded: boolean }

export function useTabAccess(): TabCheck {
  const kind = useCompanyKind()
  const user = useCurrentUser()
  const company = useAuthStore((s) => s.activeCompanyId)
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const [grants, setGrants] = useState<Map<string, boolean>>(new Map())
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    if (kind !== 'rks' || !user?.id) { setGrants(new Map()); setLoaded(true); return }
    let live = true
    setLoaded(false)
    void supabase.from('tab_grants').select('tab, granted').eq('user_id', user.id).then(({ data }) => { if (live) { setGrants(new Map(((data as { tab: string; granted: boolean }[]) ?? []).map((g) => [g.tab, g.granted]))); setLoaded(true) } })
    return () => { live = false }
  }, [kind, user?.id, company])
  const can = (tab: string | null) => {
    if (kind !== 'rks' || !tab) return true
    if (role === 'admin') return true
    return grants.has(tab) ? (grants.get(tab) as boolean) : tabDefault(role, tab)
  }
  return Object.assign(can, { loaded })
}
