import { supabase } from './supabaseClient'
import type { ThemeMode } from '../store/useUiStore'

/** The theme choice is kept per person in profiles.theme_pref (migration 0213). localStorage paints the first frame; this restores it after sign-in on any device.
 *  Both calls fail quietly: before the column exists the app simply remembers the choice on this device. */
export async function saveThemePref(mode: ThemeMode): Promise<void> {
  try {
    const { data } = await supabase.auth.getUser()
    if (!data.user) return
    await supabase.from('profiles').update({ theme_pref: mode }).eq('id', data.user.id)
  } catch { /* device-only until the column exists */ }
}

export async function loadThemePref(userId: string): Promise<ThemeMode | null> {
  try {
    const { data, error } = await supabase.from('profiles').select('theme_pref').eq('id', userId).maybeSingle()
    if (error) return null
    const v = (data as { theme_pref?: string | null } | null)?.theme_pref
    return v === 'light' || v === 'dark' || v === 'auto' ? v : null
  } catch { return null }
}
