import { create } from 'zustand'
import { markThemePicked, saveThemePref } from '../lib/themePref'

type Theme = 'light' | 'dark'
/** What the person chose: Auto follows the device. */
export type ThemeMode = 'light' | 'dark' | 'auto'

interface UiState {
  /** The theme actually showing (Auto resolved to light or dark). */
  theme: Theme
  themeMode: ThemeMode
  sidebarOpen: boolean // mobile drawer
  sidebarCollapsed: boolean // desktop collapse
  /** Spec H3.4: Reduce animations switch in user menu (off by default). */
  reduceMotion: boolean
  /** Spec H3.5: Admin Celebrations switch (confetti & stamps, on by default). */
  celebrationsEnabled: boolean
  /** Count of uncommitted edits on the open screen; a company switch warns when above zero. */
  unsavedChanges: number
  setUnsavedChanges: (n: number) => void
  setTheme: (t: Theme) => void
  /** Light, Dark or Auto. `remember` false when the value came from the saved profile, so it is not written back. */
  setThemeMode: (m: ThemeMode, remember?: boolean) => void
  setReduceMotion: (v: boolean) => void
  setCelebrationsEnabled: (v: boolean) => void
  toggleSidebar: () => void
  closeSidebar: () => void
  toggleCollapsed: () => void
}

const systemDark = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
const resolve = (m: ThemeMode): Theme => (m === 'auto' ? (systemDark() ? 'dark' : 'light') : m)
const applyTheme = (m: ThemeMode): Theme => {
  const t = resolve(m)
  document.documentElement.classList.toggle('dark', t === 'dark')
  localStorage.setItem('kl-theme', m)
  return t
}

const applyReduceMotion = (v: boolean) => {
  document.documentElement.classList.toggle('reduce-motion', v)
  localStorage.setItem('rks-reduce-motion', v ? '1' : '0')
}

const stored = localStorage.getItem('kl-theme')
const initialMode: ThemeMode = stored === 'dark' || stored === 'auto' ? stored : 'light' // Light is the default
const initialTheme: Theme = applyTheme(initialMode)

const initialReduceMotion = localStorage.getItem('rks-reduce-motion') === '1'
applyReduceMotion(initialReduceMotion)

const initialCelebrations = localStorage.getItem('rks-celebrations') !== '0'

export const useUiStore = create<UiState>((set) => ({
  theme: initialTheme,
  themeMode: initialMode,
  sidebarOpen: false,
  sidebarCollapsed: false,
  reduceMotion: initialReduceMotion,
  celebrationsEnabled: initialCelebrations,
  unsavedChanges: 0,
  setUnsavedChanges: (n) => set({ unsavedChanges: n }),
  setTheme: (t) => useUiStore.getState().setThemeMode(t),
  setThemeMode: (m, remember = true) => {
    const t = applyTheme(m)
    set({ theme: t, themeMode: m })
    if (remember) { markThemePicked(); void saveThemePref(m) }
  },
  setReduceMotion: (v) => {
    applyReduceMotion(v)
    set({ reduceMotion: v })
  },
  setCelebrationsEnabled: (v) => {
    localStorage.setItem('rks-celebrations', v ? '1' : '0')
    set({ celebrationsEnabled: v })
  },
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  closeSidebar: () => set({ sidebarOpen: false }),
  toggleCollapsed: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
}))

// Auto follows the device while the page is open
if (typeof window !== 'undefined' && window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (useUiStore.getState().themeMode === 'auto') useUiStore.getState().setThemeMode('auto', false)
  })
}
