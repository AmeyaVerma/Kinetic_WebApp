import { create } from 'zustand'

/** A container date, free days, a Customs hold or a closing was saved somewhere: every list and booking card that shows them reads again. */
export const useBoxesChanged = create<{ v: number; bump: (bookingId?: string) => void }>((set) => ({ v: 0, bump: () => set((s) => ({ v: s.v + 1 })) }))
