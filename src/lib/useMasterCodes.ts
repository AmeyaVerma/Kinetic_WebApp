import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { INCOTERMS } from './ff'

/** F5 (J12): the Incoterms a picker offers come from the Incoterms master (active rows). Until it loads, or if it is empty, the built-in list is used. */
export function useIncoterms(): string[] {
  const [codes, setCodes] = useState<string[]>([...INCOTERMS])
  useEffect(() => {
    let live = true
    void supabase.from('master_incoterms').select('code').eq('active', true).order('code').then(({ data }) => {
      const list = ((data as { code: string }[] | null) ?? []).map((r) => r.code).filter(Boolean)
      if (live && list.length) setCodes(list)
    })
    return () => { live = false }
  }, [])
  return codes
}
