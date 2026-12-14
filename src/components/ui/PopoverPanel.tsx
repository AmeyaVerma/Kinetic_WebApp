import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useDismiss } from '../../lib/useDismiss'

/**
 * The panel a toolbar button opens (Columns, Saved filters, ...). Put it inside a `relative` wrapper next to the button.
 * Phone (under 768 px): a bottom sheet, full width, rounded top, scrim, at most 70% of the screen high, scrolls inside, with a Done button.
 * Desktop / tablet: a dropdown under the button that flips to the other side when it would run off the screen.
 */
export function PopoverPanel({ onClose, children, className = '', title }: { onClose: () => void; children: ReactNode; className?: string; title?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [side, setSide] = useState<'right' | 'left'>('right')
  // 51: closes on Esc and on a click outside the button and panel (its wrapper); no invisible layer on desktop
  const scope = useRef({ get current() { return ref.current?.parentElement ?? null } }).current as RefObject<HTMLElement | null>
  useDismiss(true, onClose, scope)

  // desktop: anchored to the button's right edge; if that pushes the panel past the left edge of the screen, anchor to its left edge instead
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || window.innerWidth < 768) return
    const r = el.getBoundingClientRect()
    if (r.left < 8) setSide('left')
    else if (r.right > window.innerWidth - 8) setSide('right')
  }, [])

  // Bug list 13 Dec #2 (retest): on desktop the panel sits above a list's sticky header (z-20), so every choice can be clicked.
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40 md:hidden" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-label={title}
        className={`z-50 rounded-btn border border-line bg-surface shadow-card md:absolute md:z-40 md:mt-2 ${side === 'right' ? 'md:right-0' : 'md:left-0'} max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:flex max-md:max-h-[70vh] max-md:flex-col max-md:rounded-b-none max-md:rounded-t-card max-md:pb-[env(safe-area-inset-bottom)] ${className}`}
      >
        <div className="max-md:min-h-0 max-md:flex-1 max-md:overflow-y-auto">{children}</div>
        <div className="border-t border-line p-3 md:hidden">
          <button type="button" onClick={onClose} className="h-11 w-full rounded-btn bg-primary text-sm font-semibold text-white">Done</button>
        </div>
      </div>
    </>
  )
}
