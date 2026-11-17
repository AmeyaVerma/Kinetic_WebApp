import { useEffect, useState } from 'react'
import { supabase } from './supabaseClient'

/**
 * REQ-055: dropdown values that used to be typed into the code, read from the
 * `option_lists` table (seeded with the same values; an Admin edits them in Settings).
 *
 * Each list has a fallback, which is exactly today's values, so a screen never opens
 * with an empty dropdown (the table not applied yet, offline, or a read refused).
 */
export interface OptionItem {
  value: string
  label: string
}

export const OPTION_LIST_DEFAULTS: Record<string, OptionItem[]> = {
  mnr_damage_codes: [
    { value: 'DT', label: 'Dent' },
    { value: 'CU', label: 'Cut / puncture' },
    { value: 'BR', label: 'Broken component' },
    { value: 'CO', label: 'Corrosion' },
    { value: 'BW', label: 'Bowed / warped' },
    { value: 'GC', label: 'Gasket / seal damage' },
  ],
  mnr_panels: ['Front panel', 'Rear panel', 'Left side', 'Right side', 'Roof', 'Floor', 'Doors', 'Corner castings'].map((v) => ({ value: v, label: v })),
  leave_types: ['Casual', 'Sick', 'Earned', 'Loss of Pay'].map((v) => ({ value: v, label: v })),
  quotation_modes: ['Sea FCL', 'Sea LCL', 'Air', 'Road', 'Multimodal'].map((v) => ({ value: v, label: v })),
  vendor_roles: ['Carrier', 'Customs', 'Trucking', 'Warehousing', 'Insurance'].map((v) => ({ value: v, label: v })),
}

export const OPTION_LIST_TITLES: Record<string, string> = {
  mnr_damage_codes: 'MNR damage codes',
  mnr_panels: 'MNR panels / zones',
  leave_types: 'Leave types',
  quotation_modes: 'Quotation modes',
  vendor_roles: 'Vendor roles',
}

const cache = new Map<string, OptionItem[]>()

/** Active values of a list, in order. Returns the fallback until (or unless) the table answers. */
export function useOptionList(key: string): OptionItem[] {
  const [items, setItems] = useState<OptionItem[]>(cache.get(key) ?? OPTION_LIST_DEFAULTS[key] ?? [])
  useEffect(() => {
    let live = true
    void (async () => {
      const { data, error } = await supabase
        .from('option_lists')
        .select('value, label')
        .eq('list_key', key)
        .eq('active', true)
        .order('sort')
        .order('label')
      if (!live || error || !data || data.length === 0) return
      cache.set(key, data as OptionItem[])
      setItems(data as OptionItem[])
    })()
    return () => {
      live = false
    }
  }, [key])
  return items
}

export function clearOptionListCache(key?: string) {
  if (key) cache.delete(key)
  else cache.clear()
}
