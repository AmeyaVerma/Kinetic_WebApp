import { create } from 'zustand'

type Theme = 'light' | 'dark'

interface UiState {
  theme: Theme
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
  setReduceMotion: (v: boolean) => void
  setCelebrationsEnabled: (v: boolean) => void
  toggleSidebar: () => void
  closeSidebar: () => void
  toggleCollapsed: () => void
}

const applyTheme = (t: Theme) => {
  document.documentElement.classList.toggle('dark', t === 'dark')
  localStorage.setItem('kl-theme', t)
}

const applyReduceMotion = (v: boolean) => {
  document.documentElement.classList.toggle('reduce-motion', v)
  localStorage.setItem('rks-reduce-motion', v ? '1' : '0')
}

const initialTheme: Theme =
  (localStorage.getItem('kl-theme') as Theme | null) ?? 'light'
applyTheme(initialTheme)

const initialReduceMotion = localStorage.getItem('rks-reduce-motion') === '1'
applyReduceMotion(initialReduceMotion)

const initialCelebrations = localStorage.getItem('rks-celebrations') !== '0'

export const useUiStore = create<UiState>((set) => ({
  theme: initialTheme,
  sidebarOpen: false,
  sidebarCollapsed: false,
  reduceMotion: initialReduceMotion,
  celebrationsEnabled: initialCelebrations,
  unsavedChanges: 0,
  setUnsavedChanges: (n) => set({ unsavedChanges: n }),
  setTheme: (t) => {
    applyTheme(t)
    set({ theme: t })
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
