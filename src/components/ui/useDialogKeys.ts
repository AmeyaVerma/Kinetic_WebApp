import { useEffect, type RefObject } from 'react'

const CAN = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'
/**
 * Keyboard rules for a pop-up: the first box takes the focus, Tab stays inside, and closing gives the focus back to what opened it.
 * `inside` is any element in the pop-up; the pop-up is the role="dialog" around it. Escape is the pop-up's own job (Modal).
 */
export function useDialogKeys(inside: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null, box = inside.current?.closest<HTMLElement>('[role="dialog"]')
    if (!box) return
    const list = () => [...box.querySelectorAll<HTMLElement>(CAN)].filter((e) => e.tabIndex >= 0 && e.getClientRects().length > 0)
    const first = inside.current?.querySelector<HTMLElement>('[data-first]') ?? list().find((e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName)) ?? list()[0]
    first?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const l = list(), a = document.activeElement as HTMLElement | null
      if (!l.length) return
      if (!box.contains(a) || (e.shiftKey ? a === l[0] : a === l[l.length - 1])) { e.preventDefault(); (e.shiftKey ? l[l.length - 1] : l[0]).focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); if (opener && document.contains(opener)) opener.focus({ preventScroll: true }) }
  }, [open, inside])
}
