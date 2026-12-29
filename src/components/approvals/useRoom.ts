import { useEffect, useState } from 'react'

/**
 * How high the document beside the list can be so that its bottom edge, where Approve and Reject stand, is on the screen: the window less what is above it. With almost nothing left (many cards
 * above it) the page is scrolled to it anyway, and it takes the whole window.
 */
export const roomFor = (windowHeight: number, top: number, least: number): number => {
  const left = windowHeight - Math.max(top, 16) - 12
  return Math.max(least, Math.round(left < least / 3 ? windowHeight - 28 : left))
}
/** Scrolled, it takes the room the title leaves, but never more than the lists beside it: the page must not grow longer while it is being scrolled. */
export const roomScrolled = (windowHeight: number, top: number, scrolled: number, beside: number, least: number): number =>
  Math.max(roomFor(windowHeight, top, least), Math.min(roomFor(windowHeight, top - scrolled, least), beside))

/**
 * Put on the grid that holds the list and the document (the last in it). It writes --room there, again whenever something above it comes or goes, the window changes or the page is scrolled.
 * The place is read from the page itself and not from the screen, so an entrance movement does not count. longList: the lists beside it are not held to --room and can be longer than the window.
 */
export function useRoom(longList = false, least = 380) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!el) return
    const fit = () => {
      let top = 0
      for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) top += e.offsetTop
      const beside = longList && el.children.length > 1 ? (el.firstElementChild as HTMLElement).offsetHeight : 0
      const room = `${roomScrolled(window.innerHeight, top, window.scrollY, beside, least)}px`
      if (el.style.getPropertyValue('--room') !== room) el.style.setProperty('--room', room)
    }
    fit()
    const seen = new ResizeObserver(fit)
    if (el.parentElement) { seen.observe(el.parentElement); for (const c of el.parentElement.children) if (c !== el) seen.observe(c) }
    window.addEventListener('resize', fit); window.addEventListener('scroll', fit, { passive: true })
    return () => { seen.disconnect(); window.removeEventListener('resize', fit); window.removeEventListener('scroll', fit) }
  }, [el, longList, least])
  return setEl
}
