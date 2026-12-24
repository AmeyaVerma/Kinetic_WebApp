import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useCompanyKind } from './company'

/** RKS (audit F134, SQL 3314): which of these charges have no item in Zoho Books. Asked while the proforma is made, so it is not found after the tax invoice. */
export function useNoZohoItem(names: string[]): Set<string> {
  const rks = useCompanyKind() === 'rks'
  const [set, setSet] = useState<Set<string>>(new Set())
  const key = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort().join('\n')
  useEffect(() => {
    if (!rks || !key) { setSet(new Set()); return }
    let live = true
    const t = setTimeout(() => void Promise.resolve(supabase.rpc('rks_no_zoho_item', { p_names: key.split('\n') })).then(({ data, error }) => {
      if (live) setSet(new Set(error || !Array.isArray(data) ? [] : (data as string[])))
    }, () => undefined), 300)
    return () => { live = false; clearTimeout(t) }
  }, [rks, key])
  return set
}
export const NO_ZOHO = 'No Zoho item'
export const NO_ZOHO_WHY = 'Zoho Books has no item with this name. Add one there with the same name, or the invoice cannot be linked to Zoho later.'
