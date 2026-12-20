import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { useDismiss } from '../../lib/useDismiss'
import { placePopover } from '../../lib/popoverPlace'

/**
 * The panel a toolbar button opens (Columns, Saved filters, the bookings filters, ...). Put it inside a `relative` wrapper next to the button.
 * Phone (under 768 px): a bottom sheet, full width, rounded top, scrim, at most 70% of the screen high, scrolls inside, with a Done button.
 * Desktop / tablet: a dropdown under the button, placed against the window (position fixed), so a card or list around the toolbar
 * can never cut it off. It lines up with the button's right edge when that fits, else its left edge, else slides until it fits;
 * it opens above the button when there is no room below, scrolls inside when the window is short, and follows the button on scroll.
 *
 * Bug 15 Dec (Chitra, RKS): the Customer filter's list was cut off on the left. It hung off the button's right edge into the space
 * left of the bookings card, and the card (overflow hidden) clipped it; the old check only looked at the window's edge.
 */
const DESKTOP = 768
const PLACED = ['left', 'top', 'maxHeight', 'maxWidth'] as const

/** How far the element's own transform (its open animation) moves it right now. */
function ownShift(el: HTMLElement): { x: number; y: number } {
  const t = getComputedStyle(el).transform
  if (!t || t === 'none' || typeof DOMMatrixReadOnly === 'undefined') return { x: 0, y: 0 }
  try { const m = new DOMMatrixReadOnly(t); return { x: m.m41, y: m.m42 } } catch { return { x: 0, y: 0 } }
}

export function PopoverPanel({ onClose, children, className = '', title }: { onClose: () => void; children: ReactNode; className?: string; title?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  // 51: closes on Esc and on a click outside the button and panel (its wrapper); no invisible layer on desktop
  const scope = useRef({ get current() { return ref.current?.parentElement ?? null } }).current as RefObject<HTMLElement | null>
  useDismiss(true, onClose, scope)

  // Placed by hand (not through React's style prop) before the first paint, and again on scroll, resize or a change in the list.
  useLayoutEffect(() => {
    const el = ref.current
    const anchor = el?.parentElement
    if (!el || !anchor) return
    let frame = 0
    const place = () => {
      for (const k of PLACED) el.style[k] = ''
      if (window.innerWidth < DESKTOP) return // the bottom sheet's own classes place it
      const p = placePopover(anchor.getBoundingClientRect(), { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight })
      el.style.maxHeight = `${p.maxHeight}px`
      el.style.maxWidth = `${p.maxWidth}px`
      el.style.left = `${p.left}px`
      el.style.top = `${p.top}px`
      // a transformed parent (an entry animation, say) moves where `fixed` measures from: take any such offset back out
      // (the panel's own drop-in moves it too while it plays: that part is left out of the measure, else it would stick)
      const box = el.getBoundingClientRect()
      const own = ownShift(el)
      const r = { left: box.left - own.x, top: box.top - own.y }
      if (Math.abs(r.left - p.left) > 0.5 || Math.abs(r.top - p.top) > 0.5) {
        el.style.left = `${2 * p.left - r.left}px`
        el.style.top = `${2 * p.top - r.top}px`
      }
    }
    place()
    const again = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place) }
    window.addEventListener('resize', again)
    window.addEventListener('scroll', again, true) // the page or any list scrolling moves the button
    const seen = new ResizeObserver(again) // typing in the search shortens the list
    if (body.current) seen.observe(body.current)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', again)
      window.removeEventListener('scroll', again, true)
      seen.disconnect()
    }
  }, [])

  // Bug list 13 Dec #2 (retest): on desktop the panel sits above a list's sticky header (z-20), so every choice can be clicked.
  return (
    <>
      <div className="m-fade fixed inset-0 z-40 bg-black/40 md:hidden" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-label={title}
        className={`m-pp fixed z-50 rounded-btn border border-line bg-surface shadow-card md:z-40 md:overflow-y-auto max-md:inset-x-0 max-md:bottom-0 max-md:flex max-md:max-h-[70vh] max-md:flex-col max-md:rounded-b-none max-md:rounded-t-card max-md:pb-[env(safe-area-inset-bottom)] ${className}`}
      >
        <div ref={body} className="max-md:min-h-0 max-md:flex-1 max-md:overflow-y-auto">{children}</div>
        <div className="border-t border-line p-3 md:hidden">
          <button type="button" onClick={onClose} className="h-11 w-full rounded-btn bg-primary text-sm font-semibold text-white">Done</button>
        </div>
      </div>
    </>
  )
}
