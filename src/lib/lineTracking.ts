import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/** 11 Dec (Track button): the shipping line's tracking page, from the Lines master "Tracking link" (use <BL_NO> where the number goes).
 *  Returns a function: (line name, MBL number) -> address, or null when the line has no link or the booking has no MBL. */
export function useLineTracking(): (lineName: string | null | undefined, mbl: string | null | undefined) => string | null {
  const [byName, setByName] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    let live = true
    void supabase.from('lines').select('name, tracking_url_template').not('tracking_url_template', 'is', null).then(({ data, error }) => {
      if (!live || error) return
      const m = new Map<string, string>()
      for (const r of (data as { name: string; tracking_url_template: string }[]) ?? []) if (/^https?:\/\//i.test(r.tracking_url_template)) m.set(r.name.trim().toLowerCase(), r.tracking_url_template)
      setByName(m)
    })
    return () => { live = false }
  }, [])
  return (lineName, mbl) => {
    const t = lineName ? byName.get(lineName.trim().toLowerCase()) : undefined
    const n = (mbl ?? '').trim()
    return t && n ? t.replace(/<BL_NO>/gi, encodeURIComponent(n)) : null
  }
}
