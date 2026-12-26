import { create } from 'zustand'

/** One counter per booking: a save on any tab (Lifecycle, Container info, header) reloads the others, so they always agree. */
export const useLcVersion = create<{ v: Record<string, number>; bump: (id: string) => void }>((set) => ({
  v: {},
  bump: (id) => set((s) => ({ v: { ...s.v, [id]: (s.v[id] ?? 0) + 1 } })),
}))
export const useLcVersionOf = (id: string | undefined) => useLcVersion((s) => (id ? s.v[id] ?? 0 : 0))
