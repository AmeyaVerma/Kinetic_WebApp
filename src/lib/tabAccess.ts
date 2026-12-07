import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'
import { useFfKind } from './company'
import { tabDefault } from '../components/admin/AccessTab'

/**
 * The tick list the sidebar and the Home tiles read (RKS). The database enforces the same list: an unticked tab's data is refused.
 * Only the tabs the server already enforces are hidden by a tick so far; the rest follow as their tables are brought under the ticks.
 */
export const ENFORCED_TABS = ['accounts', 'rks_agents', 'soa', 'documents', 'lifecycle']
const KEY_OF_MODULE: Record<string, string> = { accounts: 'accounts', rks_agents: 'rks_agents', soa: 'soa', documents: 'documents', lifecycle: 'lifecycle' }

export function useTabAccess(): (module: string) => boolean {
  const kind = useFfKind()
  const user = useCurrentUser()
  const company = useAuthStore((s) => s.activeCompanyId)
  const previewId = useAuthStore((s) => s.previewAs?.userId)
  const role = String(useAuthStore((s) => s.viewAsRole) ?? user?.role ?? '')
  const [grants, setGrants] = useState<Map<string, boolean>>(new Map())
  useEffect(() => {
    if (kind !== 'rks' || !user?.id) { setGrants(new Map()); return }
    let live = true
    void supabase.from('tab_grants').select('tab, granted').eq('user_id', previewId ?? user.id).then(({ data }) => { if (live) setGrants(new Map(((data as { tab: string; granted: boolean }[]) ?? []).map((g) => [g.tab, g.granted]))) })
    return () => { live = false }
  }, [kind, user?.id, company, previewId])
  return (module: string) => {
    const tab = KEY_OF_MODULE[module]
    if (kind !== 'rks' || !tab || !ENFORCED_TABS.includes(tab)) return true
    if (role === 'admin') return true
    return grants.has(tab) ? (grants.get(tab) as boolean) : tabDefault(role, tab)
  }
}

/**
 * 7 Dec (Phase 32): whether the signed-in person may change a module (has_tab_edit, 0234). The server refuses every change without it;
 * this only lets a page say "view only" up front. True outside RKS and until the answer arrives.
 */
export function useTabEdit(tab: string): boolean {
  const kind = useFfKind()
  const user = useCurrentUser()
  const [ok, setOk] = useState(true)
  useEffect(() => {
    if (kind !== 'rks' || !user?.id) { setOk(true); return }
    let live = true
    void supabase.rpc('has_tab_edit', { p_tab: tab }).then(({ data, error }) => { if (live) setOk(error ? true : data !== false) })
    return () => { live = false }
  }, [kind, user?.id, tab])
  return ok
}
