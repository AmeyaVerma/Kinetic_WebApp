import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/** How many open enquiries have their call due today or missed (audit F192). Admins only; the table refuses staff. */
export function useCallsDue(on: boolean): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!on) { setN(0); return }
    let live = true
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
    void Promise.resolve(supabase.from('enquiries').select('id', { count: 'exact', head: true }).eq('status', 'Open').lte('next_call_on', today)).then(({ count }) => { if (live) setN(count ?? 0) }, () => undefined)
    return () => { live = false }
  }, [on])
  return n
}
