import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** RKS glass design (20 Dec): the page's title, buttons and key figures sit in the gradient hero at the top of the layout.
 *  Layout gives the hero's slot here; outside RKS (or before the slot exists) everything renders in place as before. */
export const HeroSlotContext = createContext<HTMLElement | null>(null)
export const useHeroSlot = () => useContext(HeroSlotContext)

/** Puts its children in the hero when there is one (RKS), else renders them where they are. */
export function InHero({ children, fallback = true }: { children: ReactNode; fallback?: boolean }) {
  const slot = useHeroSlot()
  if (slot) return createPortal(children, slot)
  return fallback ? <>{children}</> : null
}
