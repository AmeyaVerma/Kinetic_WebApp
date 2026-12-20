import { useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react'

/** Ameya (21 Dec): the menu stays across the top at every width, so under 1280 px it sits in its own scrolling row under the bar.
 *  A dropdown in that row would be cut off by the row's scrolling, so Finance and Control open as a fixed pop-up placed under their
 *  button (and kept there while the row scrolls or the window resizes). Shared with Fedrex's menu. */
export function useMenuSpot(open: boolean, anchor: RefObject<HTMLElement | null>, width: number): CSSProperties {
  const [spot, setSpot] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden' })
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r) return
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      setSpot({ position: 'fixed', top: r.bottom + 6, left, width, maxHeight: `calc(100vh - ${Math.round(r.bottom + 16)}px)`, overflowY: 'auto' })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, anchor, width])
  return spot
}
