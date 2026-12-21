import { useEffect, useRef } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { isReturning } from '../../lib/backState'

/**
 * I8: the filters a person used last time are saved for that person and put back when they return to the list.
 * Stored as a hidden saved_filters row named "__last__" (per person, per company, per screen).
 */
export function useLastFilter<T>(screen: string, value: T, apply: (v: T) => void) {
  const loaded = useRef(false)
  useEffect(() => {
    // Siddharth (21 Dec): Back (or a reload) shows the list as it was left, so the last-used filters are not laid over it
    if (isReturning()) { loaded.current = true; return }
    void Promise.resolve(supabase.from('saved_filters').select('config').eq('screen', screen).eq('name', '__last__').maybeSingle()).then(({ data }) => {
      if (data && (data as { config: unknown }).config !== null) apply((data as { config: T }).config)
      loaded.current = true
    }, () => { loaded.current = true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen])
  useEffect(() => {
    if (!loaded.current) return
    const t = setTimeout(() => { void Promise.resolve(supabase.from('saved_filters').upsert({ screen, name: '__last__', config: value }, { onConflict: 'user_id,tenant_id,screen,name' })).then(() => undefined, () => undefined) }, 800)
    return () => clearTimeout(t)
  }, [screen, value])
}
