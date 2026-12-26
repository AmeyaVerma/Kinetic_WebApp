import { useEffect, useRef, useState } from 'react'
import { supabase } from './supabaseClient'

export interface Maintenance { on: boolean; message: string | null; endsAt: string | null }

/**
 * Maintenance mode (Launch kit B): asks the database every minute while the tab is on screen (F202: a hidden tab does not ask), and when the tab is shown again or the network returns, so a page that is already open
 * switches to the down page by itself, and back (with a reload) when it is switched off.
 */
export function useMaintenance(enabled: boolean): Maintenance {
  const [m, setM] = useState<Maintenance>({ on: false, message: null, endsAt: null })
  const was = useRef(false)
  useEffect(() => {
    if (!enabled) return
    let live = true
    const check = async () => {
      const { data, error } = await supabase.rpc('maintenance_status')
      if (!live || error) return
      const row = (data as { maintenance_on: boolean; message: string | null; ends_at: string | null }[] | null)?.[0]
      const on = !!row?.maintenance_on
      if (was.current && !on) { window.location.reload(); return }
      was.current = on
      const message = row?.message ?? null, endsAt = row?.ends_at ?? null
      setM((c) => (c.on === on && c.message === message && c.endsAt === endsAt ? c : { on, message, endsAt }))
    }
    void check()
    const t = setInterval(() => { if (document.visibilityState === 'visible' || was.current) void check() }, 60_000)
    const vis = () => { if (document.visibilityState === 'visible') void check() }
    document.addEventListener('visibilitychange', vis); window.addEventListener('online', vis)
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', vis) }
  }, [enabled])
  return m
}

/** Whether the server can be reached: set by failed requests (see TopProgress), cleared by a health check. */
let unreachable = false
const subs = new Set<(v: boolean) => void>()
export const setUnreachable = (v: boolean) => { if (unreachable !== v) { unreachable = v; subs.forEach((f) => f(v)) } }
export const isUnreachableNow = () => unreachable
export function useUnreachable(): boolean {
  const [v, setV] = useState(unreachable)
  useEffect(() => { subs.add(setV); return () => { subs.delete(setV) } }, [])
  return v
}
export async function serverReachable(): Promise<boolean> {
  try {
    const url = import.meta.env.VITE_SUPABASE_URL as string
    const res = await fetch(`${url}/auth/v1/health`, { headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string }, cache: 'no-store' })
    return res.status < 500
  } catch { return false }
}
