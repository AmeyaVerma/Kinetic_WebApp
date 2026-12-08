import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useAuthStore, useCurrentUser } from '../store/useAuthStore'

/**
 * R1b: the Sensitive items the signed-in person may see or change, as the SERVER computed them (my_sensitive()).
 * The screens use this only to hide menus and sections; the database refuses the data regardless.
 * While "Preview as user" is on, the previewed person's list is used instead (an Admin only; see previewAs in the auth store).
 * Until migration 0267 is applied the function is missing: then an Admin sees everything and nobody else sees any sensitive item, which matches the old rules.
 */
export interface SensitiveGrant { view: boolean; edit: boolean }
export interface MySensitive { has: (item: string) => boolean; canEdit: (item: string) => boolean; loaded: boolean }

export function useMySensitive(): MySensitive {
  const user = useCurrentUser()
  const company = useAuthStore((s) => s.activeCompanyId)
  const preview = useAuthStore((s) => s.previewAs)
  const [map, setMap] = useState<Map<string, SensitiveGrant> | null>(null)
  useEffect(() => {
    if (!user?.id) { setMap(new Map()); return }
    let live = true
    void (async () => {
      if (preview) {
        const { data } = await supabase.rpc('person_sensitive', { p_user: preview.userId })
        if (live) setMap(new Map(((data as { item: string; can_view: boolean; can_edit: boolean }[] | null) ?? []).map((r) => [r.item, { view: r.can_view, edit: r.can_edit }])))
        return
      }
      const { data, error } = await supabase.rpc('my_sensitive')
      if (!live) return
      if (error) { const admin = user.role === 'admin'; setMap(new Map(admin ? ALL.map((i) => [i, { view: true, edit: true }]) : [])); return }
      setMap(new Map(((data as { item: string; can_view: boolean; can_edit: boolean }[] | null) ?? []).map((r) => [r.item, { view: r.can_view, edit: r.can_edit }])))
    })()
    return () => { live = false }
  }, [user?.id, user?.role, company, preview?.userId])
  return {
    loaded: map !== null,
    has: (item) => map?.get(item)?.view ?? false,
    canEdit: (item) => map?.get(item)?.edit ?? false,
  }
}
const ALL = ['rates_agent', 'rates_profit', 'rates_customer', 'lifecycle_invoice_steps', 'invoicing_amounts', 'agents_agreement', 'agents_soa', 'settings_invoice_identity', 'settings_zoho', 'reports_finance', 'reports_ops', 'print_identity', 'home_fx_rate']
