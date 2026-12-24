import { useEffect, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'

/** Name reserved in saved_filters for the person's column choice on a screen. */
export const COLUMNS_NAME = '__columns__'

/** Visible columns for a screen, remembered per person (saved_filters, reserved name).
 *  `added`: columns that came later. A choice saved before them does not know them, so they show until the person takes them off. */
export function useSavedColumns(screen: string, all: string[], defaults: string[], added: string[] = []) {
  const [visible, setVisible] = useState<string[]>(defaults)
  const allRef = useRef(all)
  allRef.current = all
  const addedRef = useRef(added)

  useEffect(() => {
    if (!screen) return // no screen name: nothing saved, nothing to load
    void (async () => {
      const { data } = await supabase.from('saved_filters').select('config').eq('screen', screen).eq('name', COLUMNS_NAME).maybeSingle()
      const cfg = data?.config as { visible?: string[]; known?: string[] } | undefined
      const saved = cfg?.visible
      if (saved?.length) setVisible([...saved, ...addedRef.current.filter((k) => !saved.includes(k) && !cfg?.known?.includes(k))].filter((k) => allRef.current.includes(k)))
    })()
  }, [screen])

  const update = (next: string[]) => {
    setVisible(next)
    if (!screen) return
    void supabase
      .from('saved_filters')
      .upsert({ screen, name: COLUMNS_NAME, config: addedRef.current.length ? { visible: next, known: addedRef.current } : { visible: next } }, { onConflict: 'user_id,tenant_id,screen,name' })
      .then(() => undefined)
  }
  return [visible, update] as const
}
