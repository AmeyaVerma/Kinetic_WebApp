import { useEffect, useState } from 'react'

/** How high the document beside the list can be so that its bottom edge, where Approve and Reject stand, is on the screen: the window less what is above it. */
export const roomFor = (windowHeight: number, top: number, least: number): number => Math.max(least, Math.round(windowHeight - Math.max(top, 16) - 12))

/**
 * Put on the grid that holds the list and the document. It writes --room there, again whenever something above it comes or goes, the window changes or the page is scrolled
 * (scrolled, the document takes the room the title leaves). The place is read from the page itself and not from the screen, so an entrance movement does not count.
 */
export function useRoom(least = 380) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!el) return
    const fit = () => {
      let top = 0
      for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) top += e.offsetTop
      const room = `${roomFor(window.innerHeight, top - window.scrollY, least)}px`
      if (el.style.getPropertyValue('--room') !== room) el.style.setProperty('--room', room)
    }
    fit()
    const seen = new ResizeObserver(fit)
    if (el.parentElement) { seen.observe(el.parentElement); for (const c of el.parentElement.children) if (c !== el) seen.observe(c) }
    window.addEventListener('resize', fit); window.addEventListener('scroll', fit, { passive: true })
    return () => { seen.disconnect(); window.removeEventListener('resize', fit); window.removeEventListener('scroll', fit) }
  }, [el, least])
  return setEl
}
