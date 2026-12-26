import { useEffect, useState } from 'react'
import { useAuthStore } from '../store/useAuthStore'
import { useCompanyKind } from './company'
import { supabase } from './supabaseClient'

export const ZOHO_OFF = 'Zoho is not connected'
/** True when the open company is Kinetic and Zoho Books is not connected: then nothing can be "in Zoho", and no list may say that all of it is. False until it is known, and at RKS and Fedrex. */
export function useNoZoho(): boolean {
  const kin = useCompanyKind() === 'kinetic', company = useAuthStore((s) => s.activeCompanyId), [off, setOff] = useState(false)
  useEffect(() => {
    setOff(false)
    if (!kin) return
    let live = true
    void Promise.resolve(supabase.rpc('kl_zoho_state')).then(({ data, error }) => { const z = (data as { connected: boolean }[] | null)?.[0]; if (live && !error && z) setOff(!z.connected) }, () => undefined)
    return () => { live = false }
  }, [kin, company])
  return off
}
