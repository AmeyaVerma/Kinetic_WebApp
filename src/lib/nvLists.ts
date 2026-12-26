import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'
import { useFeature } from './features'

/**
 * Which NVOCC bookings stand behind /nvocc?show=<word>, from the function that page itself asks (kl_list_ids, SQL 3688, switch booking_lists), so a figure on a Home always
 * equals the list it opens. undefined while loading; a word that could not be read is missing, and the caller then goes by the rule in lib/klFigures.ts.
 */
export type NvWord = 'arriving15' | 'sailing15' | 'nohbl'
const WORDS: NvWord[] = ['arriving15', 'sailing15', 'nohbl']
export type NvLists = Partial<Record<NvWord, Set<string>>>
export function useNvLists(): NvLists | undefined {
  const on = useFeature('booking_lists')
  const [got, setGot] = useState<NvLists | undefined>(undefined)
  useEffect(() => {
    if (!on) return
    let live = true
    const ask = (w: NvWord) => Promise.resolve(supabase.rpc('kl_list_ids', { p_kind: 'nvocc', p_show: w })).then(({ data, error }) => (error || !Array.isArray(data) ? null : new Set(data as string[])), () => null)
    void Promise.all(WORDS.map(ask)).then((l) => { if (live) setGot(Object.fromEntries(WORDS.map((w, i) => [w, l[i]] as const).filter(([, s]) => s)) as NvLists) })
    return () => { live = false }
  }, [on])
  return on ? got : NONE
}
const NONE: NvLists = {}
