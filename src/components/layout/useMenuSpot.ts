import { useLayoutEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'

export interface MenuSpot { style: CSSProperties; layer: HTMLElement | null }

/** Ameya (21 Dec): the menu stays across the top at every width, so under 1280 px it sits in its own scrolling row under the bar.
 *  A dropdown in that row would be cut off by the row's scrolling, so Finance and Control open as a fixed pop-up placed under their
 *  button (and kept there while the row scrolls or the window resizes). Shared with Fedrex's menu.
 *
 *  Siddharth (22 Dec, "menu drop down not working in mobile"): `fixed` alone is not enough on an iPhone. Safari there cuts even a fixed
 *  pop-up to the box of the sideways-scrolling row it sits in, so only the top edge of Finance showed. While the row scrolls, `layer` is
 *  the bar itself, and the pop-up is drawn there, outside the row (inMenuLayer). On a computer the row doesn't scroll and nothing moves. */
export function useMenuSpot(open: boolean, anchor: RefObject<HTMLElement | null>, width: number): MenuSpot {
  const [spot, setSpot] = useState<MenuSpot>({ style: { position: 'fixed', visibility: 'hidden' }, layer: null })
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const btn = anchor.current
      if (!btn) return
      const r = btn.getBoundingClientRect()
      const row = btn.closest('nav')
      const scrolls = !!row && getComputedStyle(row).overflowX !== 'visible'
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      // innerHeight, not 100vh: on a phone 100vh counts the strip behind the browser's own bar, which would hide the last item
      setSpot({
        style: { position: 'fixed', top: r.bottom + 6, left, width, maxHeight: Math.max(0, window.innerHeight - Math.round(r.bottom + 16)), overflowY: 'auto' },
        layer: scrolls ? btn.closest('header') : null,
      })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open, anchor, width])
  return spot
}

/** Draws a menu's pop-up in the layer useMenuSpot picked, or in place when there is none. Give useDismiss the pop-up's own ref too:
 *  in the layer it is no longer inside the button's box, so a tap on an item would otherwise count as a tap outside. */
export const inMenuLayer = (layer: HTMLElement | null, menu: ReactNode): ReactNode => (layer ? createPortal(menu, layer) : menu)
