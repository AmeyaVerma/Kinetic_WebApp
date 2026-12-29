import { create } from 'zustand'

/** A container date, free days, a Customs hold or a closing was saved somewhere: every list and booking card that shows them reads again. */
export const useBoxesChanged = create<{ v: number; bump: (bookingId?: string) => void }>((set) => ({ v: 0, bump: () => set((s) => ({ v: s.v + 1 })) }))

/** "Enter dates" was pressed on this booking's page: the Container dates card comes into view with that date chosen. `n` grows with each press, also when the tab is open already. */
export const useDatesAsked = create<{ n: number; at: number; step: string | null; ask: (step: string | null) => void; done: () => void }>((set) => ({ n: 0, at: 0, step: null, ask: (step) => set((s) => ({ n: s.n + 1, at: Date.now(), step })), done: () => set({ n: 0, step: null }) }))
