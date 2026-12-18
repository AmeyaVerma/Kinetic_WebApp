import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Card } from '../ui/Card'

/**
 * Part E (final decisions, GSTIN autofill): the Admin switch for the online GSTIN lookup (company_settings.gstin_lookup_on, SQL 1182).
 * Off by default. Turning it on does nothing until the gstin-lookup edge function is deployed with a GSTIN_LOOKUP_URL secret.
 * Without it, typing a GSTIN still fills the state, PAN and country offline.
 * Meant for Settings > Company (Part A owns that screen): render <GstinLookupSetting /> for an Admin at the RKS company.
 */
export function GstinLookupSetting() {
  const [on, setOn] = useState<boolean | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void supabase.from('company_settings').select('gstin_lookup_on').limit(1).maybeSingle().then(({ data, error }) => {
      setOn(error ? null : Boolean((data as { gstin_lookup_on?: boolean } | null)?.gstin_lookup_on))
    })
  }, [])
  if (on === null) return null
  const flip = async () => {
    const next = !on
    const { error } = await supabase.rpc('rks_set_gstin_lookup', { p_on: next })
    if (error) { setMsg(error.message); return }
    setOn(next); setMsg(next ? 'On. A new party\'s name, address and city fill from the GSTIN once the lookup service is set up.' : 'Off. Typing a GSTIN fills only the state, PAN and country.')
  }
  return (
    <Card className="space-y-2 p-4">
      <p className="text-sm font-semibold text-heading">GSTIN lookup</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-primary" checked={on} onChange={() => void flip()} /> Fill a new party's name and address from its GSTIN</label>
      <p className="text-xs text-muted">Needs a GST lookup service connected by the developer. Until then only the state, PAN and country fill in.</p>
      {msg && <p className="text-xs text-muted">{msg}</p>}
    </Card>
  )
}
