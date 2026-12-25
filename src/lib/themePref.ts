import { supabase } from './supabaseClient'
import type { ThemeMode } from '../store/useUiStore'

/** The theme choice is kept per person in profiles.theme_pref (migration 0213). localStorage paints the first frame; this restores it after sign-in on any device.
 *  Both calls fail quietly: before the column exists the app simply remembers the choice on this device. */
/** 20 Dec (Ameya: the light or dark choice made anywhere is the account's default until it is changed anywhere): a choice is marked
 *  "not saved yet" on this device until the server has it, so a reload or a lost connection right after a switch never brings the old one back. */
const PENDING_KEY = 'kl-theme-pending'
export async function saveThemePref(mode: ThemeMode): Promise<void> {
  try {
    const { data } = await supabase.auth.getUser()
    if (!data.user) return
    // marked per person, so a switch one person made is never saved to the next person who signs in on this device
    try { localStorage.setItem(PENDING_KEY, `${data.user.id}:${mode}`) } catch { /* private mode */ }
    const { error } = await supabase.from('profiles').update({ theme_pref: mode }).eq('id', data.user.id)
    if (!error) { try { if (localStorage.getItem(PENDING_KEY) === `${data.user.id}:${mode}`) localStorage.removeItem(PENDING_KEY) } catch { /* private mode */ } }
  } catch { /* kept on this device; sent again on the next visit */ }
}
function pendingChoice(userId: string): ThemeMode | null {
  try {
    const [uid, v] = (localStorage.getItem(PENDING_KEY) ?? '').split(':')
    return uid === userId && (v === 'light' || v === 'dark' || v === 'auto') ? v : null
  } catch { return null }
}

export async function loadThemePref(userId: string): Promise<ThemeMode | null> {
  try {
    const { data, error } = await supabase.from('profiles').select('theme_pref').eq('id', userId).maybeSingle()
    if (error) return null
    const v = (data as { theme_pref?: string | null } | null)?.theme_pref
    return v === 'light' || v === 'dark' || v === 'auto' ? v : null
  } catch { return null }
}

/**
 * Siddharth 45: the theme picked on the company chooser carries into the app.
 * The saved profile theme is read once per person per page load (on the chooser, or on the app for someone with one company),
 * and never after the person has picked a theme themselves on this visit: before, the app read the profile again on opening and
 * could flip the chooser's choice back because the save had not landed yet.
 */
let loadedFor: string | null = null
let pickedThisVisit = false
export function markThemePicked(): void { pickedThisVisit = true }
export function applySavedTheme(userId: string, apply: (m: ThemeMode) => void): void {
  if (pickedThisVisit || loadedFor === userId) return
  loadedFor = userId
  // a switch made here that the server never got wins, and is sent again
  const pending = pendingChoice(userId)
  if (pending) { void saveThemePref(pending); return }
  void loadThemePref(userId).then((m) => { if (m && !pickedThisVisit) apply(m) })
}

/** When this tab is shown again, the account's saved choice is read again, so a switch made on another device or tab shows here too.
 *  A switch made here that is still on its way to the server is left alone. */
export function resyncSavedTheme(userId: string, current: ThemeMode, apply: (m: ThemeMode) => void): void {
  if (pendingChoice(userId)) return
  void loadThemePref(userId).then((m) => { if (m && m !== current && !pendingChoice(userId)) apply(m) })
}
