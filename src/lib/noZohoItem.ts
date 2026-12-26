import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useCompanyKind } from './company'

/** RKS (audit F134, SQL 3314): which of these charges have no item in Zoho Books. Asked while the proforma is made, so it is not found after the tax invoice. */
/** item: the charge the line came from. A line renamed on the invoice still goes out as its own charge. */
export function useNoZohoItem(lines: { name: string; item: string | null }[]): Set<string> {
  const rks = useCompanyKind() !== 'fedrex' // Kinetic: the database answers nothing until its Zoho items are in (SQL 3523)
  const [set, setSet] = useState<Set<string>>(new Set())
  const key = [...new Set(lines.filter((l) => l.name.trim()).map((l) => `${l.name.trim()}\t${l.item ?? ''}`))].sort().join('\n')
  useEffect(() => {
    if (!rks || !key) { setSet(new Set()); return }
    let live = true
    const t = setTimeout(() => void Promise.resolve(supabase.rpc('rks_no_zoho_item', { p_names: key.split('\n').map((x) => x.split('\t')[0]), p_items: key.split('\n').map((x) => x.split('\t')[1] || null) })).then(({ data, error }) => {
      if (live) setSet(new Set(error || !Array.isArray(data) ? [] : (data as string[])))
    }, () => undefined), 300)
    return () => { live = false; clearTimeout(t) }
  }, [rks, key])
  return set
}
export const NO_ZOHO = 'No Zoho item'
export const NO_ZOHO_WHY = 'Zoho Books has no item with this name. Add one there with the same name, or the invoice cannot be linked to Zoho later.'
