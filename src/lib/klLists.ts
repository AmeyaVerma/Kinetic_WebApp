import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/**
 * The lists a figure opens on the Kinetic booking pages (C5, SQL 3688): /nvocc?show=word and /freight?view=word. The database gives the bookings of a word and its
 * number from one and the same function, so a figure and the list it opens always agree.
 */
export const KL_SHOW = {
  arriving15: { title: 'Arriving, next 15 days', rule: 'Open bookings not arrived yet, with a port ETA from today to 15 days ahead.' },
  sailing15: { title: 'Sailing, next 15 days', rule: 'Open bookings not sailed yet, with an ETD from today to 15 days ahead.' },
  noeta: { title: 'No ETA', rule: 'Open bookings that have not arrived and have no ETA.' },
  nohbl: { title: 'No House BL', rule: 'Open bookings with no House BL number yet.' },
  cutoff: { title: 'Cut-offs missed or within 3 days', rule: 'Exports not sailed yet where the SI, VGM or gate cut-off has passed or is within 3 days, and the step is not done.' },
  freedays: { title: 'Free days over or ending', rule: 'Bookings with a container out whose free days are over or end within 3 days.' },
  dates: { title: 'Dates to enter', rule: 'A planned date has passed and the real one is not entered.' },
  repairs: { title: 'Repairs open', rule: 'Bookings with a container that came back damaged and is not settled yet.' },
  month: { title: 'New bookings this month', rule: 'Bookings of this month, open and closed. The booking date counts, or the day it was made.' },
  unbilled: { title: 'Unbilled', rule: 'Bookings that have sailed or arrived and still need a tax invoice.' },
  rates: { title: 'Sell, slot cost or terms missing', rule: 'Open bookings, not on hold, where the sell, the slot cost or Prepaid or Collect is not entered.' },
} as const
export type KlShow = keyof typeof KL_SHOW
export const isKlShow = (v: string | null | undefined): v is KlShow => !!v && v in KL_SHOW

/** The bookings of one word; null when it could not be read or is not for this person. */
export async function loadKlList(kind: 'nvocc' | 'freight', show: KlShow): Promise<Set<string> | null> {
  const { data, error } = await supabase.rpc('kl_list_ids', { p_kind: kind, p_show: show })
  return error || !Array.isArray(data) ? null : new Set(data as string[])
}
export type KlCounts = Partial<Record<KlShow, number>>
/** undefined while loading, null when it could not be read. */
export function useKlCounts(kind: 'nvocc' | 'freight', on: boolean, version = 0): KlCounts | null | undefined {
  const [n, setN] = useState<KlCounts | null | undefined>(undefined)
  useEffect(() => {
    if (!on) { setN(null); return }
    let live = true
    void Promise.resolve(supabase.rpc('kl_list_counts', { p_kind: kind })).then(({ data, error }) => { if (live) setN(error ? null : (data as KlCounts | null)) }, () => { if (live) setN(null) })
    return () => { live = false }
  }, [kind, on, version])
  return n
}
