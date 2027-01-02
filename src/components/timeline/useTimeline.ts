import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { isKineticCompany, isRksCompany } from '../../lib/company'

export type Which = { ff?: string | null; booking?: string | null }
const CHANGED = 'booking-timeline'
export const timelineChanged = () => window.dispatchEvent(new Event(CHANGED))

/** One of the two reading functions: the whole timeline (Admins) or the changes only (the Lifecycle). undefined while it loads, null when it could not be read. */
export function useTimeline<T>(fn: 'booking_timeline' | 'timeline_changes', { ff = null, booking = null }: Which, on: boolean, again?: unknown): T | null | undefined {
  const id = ff ?? booking, [got, setGot] = useState<{ id: string; v: T | null }>()
  const read = useCallback(() => {
    if (!on || !id || !(isRksCompany() || isKineticCompany())) return () => undefined
    let live = true
    void Promise.resolve(fn === 'booking_timeline' ? supabase.rpc('booking_timeline', { p_ff: ff, p_booking: booking }) : supabase.rpc('timeline_changes', { p_ff: ff, p_booking: booking })).then(({ data, error }) => { if (live) setGot({ id, v: error ? null : (data as T) }) }, () => { if (live) setGot({ id, v: null }) })
    return () => { live = false }
  }, [fn, ff, booking, id, on])
  useEffect(read, [read, again])
  useEffect(() => { const f = () => { read() }; window.addEventListener(CHANGED, f); return () => window.removeEventListener(CHANGED, f) }, [read])
  return got && got.id === id ? got.v : undefined
}
