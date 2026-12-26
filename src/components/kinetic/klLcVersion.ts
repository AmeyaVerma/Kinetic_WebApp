import { create } from 'zustand'

/** One counter per booking: a save on any tab (Lifecycle, Container info, header) reloads the others, so they always agree. */
export const useLcVersion = create<{ v: Record<string, number>; bump: (id: string) => void }>((set) => ({
  v: {},
  bump: (id) => set((s) => ({ v: { ...s.v, [id]: (s.v[id] ?? 0) + 1 } })),
}))
/** Close booking pressed at the top of the booking: the Lifecycle opens its closing card, again on every press. */
export const useCloseAsked = create<{ id: string | null; ask: (id: string | null) => void }>((set) => ({ id: null, ask: (id) => set({ id }) }))
export const useLcVersionOf = (id: string | undefined) => useLcVersion((s) => (id ? s.v[id] ?? 0 : 0))
